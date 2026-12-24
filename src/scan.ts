/**
 * Three read-only scans: sweep candidates for the end-of-task cleanup, the
 * hidden-directory health check, and the duplicate-tool-cache inspection.
 * Nothing here deletes; callers hand chosen paths to `trash.ts`.
 * @module @deepseek-ai/dsh-disk-guard/scan
 */

import fs from 'node:fs'
import path from 'node:path'
import { dshHomePath, dshPath } from '@deepseek-ai/dsh-home-paths'
import {
  childSizes,
  draftDir,
  exists,
  homeDir,
  humanSize,
  isDirectory,
  isInside,
  measure,
  realLocation,
  resolvePath,
} from './paths.ts'
import { trashUsage } from './trash.ts'

const WIN = process.platform === 'win32'
const DARWIN = process.platform === 'darwin'

/** Sweep candidate kinds. */
export const SWEEP_KINDS = ['draft', 'caches', 'logs'] as const
/** One sweep candidate kind. */
export type SweepKind = (typeof SWEEP_KINDS)[number]

/** Health check scopes: the project, the home directory, the DSH home, or all of them. */
export const HEALTH_SCOPES = ['project', 'home', 'app', 'all'] as const
/** One health check scope. */
export type HealthScope = (typeof HEALTH_SCOPES)[number]

/** Well-known rebuildable cache directories matched at any depth under the project root. */
const PROJECT_CACHE_DIRS = [
  '.pytest_cache',
  '.mypy_cache',
  '.ruff_cache',
  '.turbo',
  '.nyc_output',
  '.parcel-cache',
  '.eslintcache',
  '.stylelintcache',
  '.gradle',
  '.tox',
  '.nox',
  'coverage',
  'htmlcov',
  'target/debug',
  'target/release',
  '.next/cache',
  'node_modules/.cache',
  'node_modules/.vite',
  '.venv/.cache',
]

const PROJECT_JUNK_FILE = /\.(?:log|tmp|temp|bak|orig|rej|dmp|stackdump|heapsnapshot|etl)$/i
const MAX_SWEEP_DEPTH = 4
const MAX_SWEEP_ITEMS = 400

/** One sweep candidate. */
export interface SweepItem {
  path: string
  label: string
  kind: string
  /** Whether the whole item can be cleared without asking per file. */
  safe: boolean
  bytes: number
  files: number
}

/** Result of a sweep scan. */
export interface SweepResult {
  items: SweepItem[]
  totalBytes: number
  draftDir: string | null
  truncated: boolean
}

/** Options for {@link scanSweep}. */
export interface SweepOptions {
  include?: readonly string[] | undefined
  draftName?: string | undefined
  budgetMs?: number | undefined
}

/** One health check entry. */
export interface HealthEntry {
  path: string
  label: string
  note: string
  bytes: number
  partial: boolean
}

/** Result of a health scan. */
export interface HealthResult {
  entries: HealthEntry[]
  totalBytes: number
  scanned: number
  truncated: boolean
  trash: { root: string; bytes: number; text: string }
  minSizeMB: number
}

/** Options for {@link scanHealth}. */
export interface HealthOptions {
  projectRoot?: string | null | undefined
  scope?: string | undefined
  top?: number | undefined
  minSizeMB?: number | undefined
  budgetMs?: number | undefined
  trashRoot?: string | undefined
}

/** One dependency directory found under the project root. */
export interface DepDuplicate {
  path: string
  name: string
  relative: string
  bytes: number
}

/** One shared cache location. */
export interface SharedLocation {
  key: string
  path: string
  bytes: number
  exists: boolean
}

/** Result of the dependency scan. */
export interface DepsResult {
  locations: SharedLocation[]
  duplicates: DepDuplicate[]
  nodeModules: DepDuplicate[]
  venvs: DepDuplicate[]
  suggestions: string[]
  totalDuplicateBytes: number
}

/** Options for {@link scanDeps}. */
export interface DepsOptions {
  projectRoot?: string | null | undefined
  budgetMs?: number | undefined
}

/** A directory or file encountered by {@link walkDirs}. */
interface WalkEntry {
  path: string
  name: string
  level: number
  kind: 'dir' | 'file'
}

/** Options for {@link walkDirs}. */
interface WalkOptions {
  depth?: number
  deadline?: number
  visit?: (entry: WalkEntry) => Promise<void> | void
}

/**
 * Walk a project tree breadth-first to a bounded depth, skipping symbolic links
 * and the usual dependency directories.
 * @param root - directory to walk.
 * @param options - depth bound, deadline, and per-entry visitor.
 */
async function walkDirs(root: string, options: WalkOptions = {}): Promise<void> {
  const depth = options.depth ?? MAX_SWEEP_DEPTH
  const deadline = options.deadline ?? Number.POSITIVE_INFINITY
  const skip = new Set(['.git', 'node_modules', '.hg', '.svn'])
  const stack: { dir: string; level: number }[] = [{ dir: resolvePath(root), level: 0 }]
  while (stack.length > 0 && Date.now() < deadline) {
    const current = stack.pop()
    if (current === undefined) break
    let entries: fs.Dirent[]
    try {
      entries = await fs.promises.readdir(current.dir, { withFileTypes: true })
    } catch (error) {
      void error // unreadable directories are skipped, not fatal
      continue
    }
    for (const entry of entries) {
      const target = path.join(current.dir, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        const visited: WalkEntry = { path: target, name: entry.name, level: current.level, kind: 'dir' }
        await options.visit?.(visited)
        if (current.level + 1 < depth && !skip.has(entry.name)) stack.push({ dir: target, level: current.level + 1 })
        continue
      }
      if (entry.isFile()) {
        await options.visit?.({ path: target, name: entry.name, level: current.level, kind: 'file' })
      }
    }
  }
}

/**
 * Scan a project for cleanup candidates: the draft folder, whitelisted cache
 * directories, and stray log or temp files. Candidates whose real location
 * escapes the project through a symbolic link are never listed.
 * @param projectRoot - absolute project root.
 * @param options - kinds to include, draft folder name, and scan budget.
 * @returns the candidates, largest first.
 */
export async function scanSweep(projectRoot: string, options: SweepOptions = {}): Promise<SweepResult> {
  const include = new Set(options.include ?? SWEEP_KINDS)
  const deadline = Date.now() + (options.budgetMs ?? 4_000)
  const root = resolvePath(projectRoot)
  const realRoot = realLocation(root)
  const inProject = (target: string): boolean => isInside(realLocation(target, { follow: false }), realRoot)
  const draft = draftDir(root, options.draftName)
  const items: SweepItem[] = []

  if (include.has('draft') && draft.ok && exists(draft.dir) && inProject(draft.dir)) {
    const measured = await measure(draft.dir, { deadline })
    items.push({
      path: draft.dir,
      label: '草稿夹（整个目录可清空）',
      kind: 'draft',
      safe: true,
      bytes: measured.bytes,
      files: measured.files,
    })
  }

  if (include.has('caches')) {
    for (const rel of PROJECT_CACHE_DIRS) {
      const target = path.join(root, ...rel.split('/'))
      if (!exists(target) || !inProject(target)) continue
      const measured = await measure(target, { deadline })
      if (measured.bytes <= 0) continue
      items.push({
        path: target,
        label: `缓存 ${rel}`,
        kind: 'cache',
        safe: true,
        bytes: measured.bytes,
        files: measured.files,
      })
    }
    await walkDirs(root, {
      depth: MAX_SWEEP_DEPTH,
      deadline,
      visit: async (entry) => {
        if (items.length >= MAX_SWEEP_ITEMS) return
        if (entry.kind !== 'dir') return
        if (!['__pycache__', '.cache', '.sass-cache'].includes(entry.name)) return
        if (items.some(item => isInside(entry.path, item.path))) return
        const measured = await measure(entry.path, { deadline })
        if (measured.bytes <= 0) return
        items.push({
          path: entry.path,
          label: `缓存 ${entry.name}`,
          kind: 'cache',
          safe: true,
          bytes: measured.bytes,
          files: measured.files,
        })
      },
    })
  }

  if (include.has('logs')) {
    await walkDirs(root, {
      depth: MAX_SWEEP_DEPTH,
      deadline,
      visit: async (entry) => {
        if (items.length >= MAX_SWEEP_ITEMS) return
        if (entry.kind !== 'file' || !PROJECT_JUNK_FILE.test(entry.name)) return
        if (items.some(item => isInside(entry.path, item.path))) return
        let stat: fs.Stats
        try {
          stat = await fs.promises.stat(entry.path)
        } catch (error) {
          void error // vanished between listing and stat
          return
        }
        items.push({
          path: entry.path,
          label: '散落的日志 / 临时文件',
          kind: 'log',
          safe: false,
          bytes: stat.size,
          files: 1,
        })
      },
    })
  }

  items.sort((a, b) => b.bytes - a.bytes)
  const totalBytes = items.reduce((sum, item) => sum + item.bytes, 0)
  return { items, totalBytes, draftDir: draft.ok ? draft.dir : null, truncated: items.length >= MAX_SWEEP_ITEMS }
}

/**
 * Hidden directories under the home directory that tend to grow without bound.
 * @returns absolute paths with Chinese labels.
 */
function homeTargets(): { path: string; label: string }[] {
  const home = homeDir()
  const list: [string, string][] = [
    ['.npm', 'npm 缓存'],
    ['.cache', '通用缓存（pip / uv / huggingface / playwright…）'],
    ['.cargo/registry', 'Cargo 依赖源'],
    ['.rustup', 'Rust 工具链'],
    ['.gradle', 'Gradle 缓存'],
    ['.m2', 'Maven 本地仓库'],
    ['.conda', 'Conda 包缓存'],
    ['.ollama', '本地模型'],
    ['.pnpm-store', 'pnpm 全局 store'],
    ['.yarn/cache', 'Yarn 缓存'],
    ['.nuget', 'NuGet 缓存'],
    ['.vscode/extensions', 'VS Code 扩展'],
    ['.local/share/Trash', '用户回收站'],
    ['.local/share/pnpm/store', 'pnpm store'],
    ['.docker', 'Docker 数据'],
    ['.lmstudio', 'LM Studio 模型'],
  ]
  if (WIN) {
    if ((process.env.LOCALAPPDATA ?? '') !== '') {
      list.push(
        ['AppData/Local/pip/Cache', 'pip 缓存'],
        ['AppData/Local/npm-cache', 'npm 缓存'],
        ['AppData/Local/pnpm-cache', 'pnpm 缓存'],
        ['AppData/Local/uv', 'uv 缓存'],
        ['AppData/Local/Yarn', 'Yarn 缓存'],
        ['AppData/Local/Docker', 'Docker 数据'],
        ['AppData/Local/Google/Chrome/User Data', 'Chrome 用户数据'],
        ['AppData/Local/Microsoft/Edge/User Data', 'Edge 用户数据'],
        ['AppData/Local/Temp', '系统临时目录'],
      )
    }
  } else if (DARWIN) {
    list.push(
      ['Library/Caches', 'macOS 应用缓存'],
      ['Library/Logs', 'macOS 日志'],
      ['Library/Containers/com.docker.docker', 'Docker 数据'],
      ['Library/Application Support/Code', 'VS Code 数据'],
    )
  }
  return list.map(([rel, label]) => ({ path: path.join(home, ...rel.split('/')), label }))
}

/**
 * The DSH home data directories worth reporting, whose loss resets logs, caches, or sessions.
 * @returns absolute paths with Chinese labels.
 */
function appTargets(): { path: string; label: string }[] {
  return [
    { path: dshPath('state'), label: 'DSH 状态 / 日志' },
    { path: dshPath('cache'), label: 'DSH 缓存' },
    { path: dshPath('backup'), label: 'DSH 备份' },
    { path: dshHomePath('logs'), label: 'DSH 日志' },
    { path: path.join(homeDir(), '.pi'), label: 'Agent 运行时数据（会话 / 图片）' },
  ]
}

/**
 * List the largest hidden directories for a human to review. Never deletes.
 * @param options - scope, thresholds, top count, budget, and trash root.
 * @returns the sorted entries within the top count.
 */
export async function scanHealth(options: HealthOptions = {}): Promise<HealthResult> {
  const deadline = Date.now() + (options.budgetMs ?? 6_000)
  const minSizeMB = options.minSizeMB ?? 100
  const minBytes = Math.max(0, minSizeMB) * 1024 * 1024
  const top = Math.max(1, Math.min(50, options.top ?? 15))
  const scope = options.scope ?? 'all'
  const entries: HealthEntry[] = []

  const push = async (target: string, label: string, note: string): Promise<void> => {
    if (Date.now() >= deadline) return
    if (!isDirectory(target)) return
    const measured = await measure(target, { deadline })
    if (measured.bytes < minBytes) return
    entries.push({ path: target, label, note, bytes: measured.bytes, partial: measured.partial })
  }

  if ((scope === 'project' || scope === 'all') && options.projectRoot !== null && options.projectRoot !== undefined) {
    const root = resolvePath(options.projectRoot)
    for (const item of (await childSizes(root, { deadline })).slice(0, 20)) {
      if (item.bytes < minBytes) continue
      entries.push({
        path: item.path,
        label: `项目内 ${item.name}`,
        note: item.name === 'node_modules' || item.name === '.venv' || item.name === 'venv'
          ? '依赖目录：可在多个项目间共享一份（见 deps）'
          : '项目内大目录，确认后再清',
        bytes: item.bytes,
        partial: item.partial,
      })
    }
  }

  if (scope === 'home' || scope === 'all') {
    for (const item of homeTargets()) await push(item.path, item.label, '隐藏缓存：先确认没有正在跑的任务再清')
  }

  if (scope === 'app' || scope === 'all') {
    for (const item of appTargets()) await push(item.path, item.label, '应用自己的数据：删之前确认没有要保留的会话')
  }

  const usage = await trashUsage(options.trashRoot)
  entries.sort((a, b) => b.bytes - a.bytes)
  const picked = entries.slice(0, top)
  return {
    entries: picked,
    totalBytes: picked.reduce((sum, item) => sum + item.bytes, 0),
    scanned: entries.length,
    truncated: entries.length > picked.length,
    trash: usage,
    minSizeMB,
  }
}

/**
 * The shared cache and package-store locations that decide whether tooling is installed once.
 * @returns one entry per cache family.
 */
function sharedLocations(): { key: string; path: string }[] {
  const env = process.env
  const home = homeDir()
  const localAppData = env.LOCALAPPDATA ?? home
  return [
    { key: 'npm 缓存', path: env.npm_config_cache ?? path.join(WIN ? localAppData : home, WIN ? 'npm-cache' : '.npm') },
    { key: 'pnpm store', path: env.PNPM_STORE_DIR ?? path.join(home, WIN ? 'AppData/Local/pnpm' : '.local/share/pnpm/store') },
    { key: 'pip 缓存', path: env.PIP_CACHE_DIR ?? path.join(WIN ? localAppData : home, WIN ? 'pip/Cache' : '.cache/pip') },
    { key: 'uv 缓存', path: env.UV_CACHE_DIR ?? path.join(WIN ? localAppData : home, WIN ? 'uv' : '.cache/uv') },
    { key: 'HuggingFace', path: env.HF_HOME ?? path.join(home, '.cache/huggingface') },
    { key: 'Cargo', path: env.CARGO_HOME ?? path.join(home, '.cargo') },
    { key: 'Go', path: env.GOCACHE ?? path.join(home, WIN ? 'AppData/Local/go-build' : '.cache/go-build') },
    { key: 'Gradle', path: env.GRADLE_USER_HOME ?? path.join(home, '.gradle') },
  ]
}

/**
 * Measure shared caches and duplicate dependency directories under the project.
 * @param options - project root and scan budget.
 * @returns measurements and concrete consolidation suggestions.
 */
export async function scanDeps(options: DepsOptions = {}): Promise<DepsResult> {
  const deadline = Date.now() + (options.budgetMs ?? 5_000)
  const root = options.projectRoot === null || options.projectRoot === undefined ? null : resolvePath(options.projectRoot)
  const locations: SharedLocation[] = []
  for (const item of sharedLocations()) {
    const target = resolvePath(item.path)
    const measured = isDirectory(target)
      ? await measure(target, { deadline, maxEntries: 20_000 })
      : { bytes: 0, files: 0 }
    locations.push({ key: item.key, path: target, bytes: measured.bytes, exists: measured.bytes > 0 })
  }

  const duplicates: DepDuplicate[] = []
  if (root !== null) {
    await walkDirs(root, {
      depth: 4,
      deadline,
      visit: async (entry) => {
        if (entry.kind !== 'dir') return
        if (!['node_modules', '.venv', 'venv', 'env', '.conda'].includes(entry.name)) return
        const measured = await measure(entry.path, { deadline, maxEntries: 20_000 })
        if (measured.bytes <= 0) return
        duplicates.push({
          path: entry.path,
          name: entry.name,
          relative: path.relative(root, entry.path) || entry.name,
          bytes: measured.bytes,
        })
      },
    })
  }
  duplicates.sort((a, b) => b.bytes - a.bytes)
  const nodeModules = duplicates.filter(item => item.name === 'node_modules')
  const venvs = duplicates.filter(item => item.name !== 'node_modules')
  const suggestions: string[] = []
  if (nodeModules.length > 1) {
    suggestions.push(
      `项目里有 ${nodeModules.length} 份 node_modules（合计 ${humanSize(
        nodeModules.reduce((sum, item) => sum + item.bytes, 0),
      )}）：改成 workspace + pnpm，store 共用一份，其余目录只留软链接。`,
    )
  }
  if (venvs.length > 1) {
    suggestions.push('项目里有多个虚拟环境：只保留一个，其余删除；包缓存统一走 PIP_CACHE_DIR / UV_CACHE_DIR。')
  }
  const scattered = locations.filter(item => item.exists && item.bytes > 0)
  if (scattered.length >= 3) {
    suggestions.push(
      `共享缓存分散在 ${scattered.length} 处：把 npm / pnpm / pip / uv / HF 都指到同一个非系统盘目录（temp_env 能给现成脚本）。`,
    )
  }
  return {
    locations,
    duplicates: duplicates.slice(0, 20),
    nodeModules,
    venvs,
    suggestions,
    totalDuplicateBytes: duplicates.reduce((sum, item) => sum + item.bytes, 0),
  }
}
