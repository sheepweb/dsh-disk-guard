/**
 * Path primitives shared by the disk-guard tools and the write/delete guards:
 * expansion, canonicalization, containment, project-root validation, and
 * deadline-bounded size measurement. Nothing here writes except {@link ensureDir}.
 * @module @deepseek-ai/dsh-disk-guard/paths
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { dshHomePath, dshPath, resolveDshHome } from '@deepseek-ai/dsh-home-paths'

/** Directory name of the project-local scratch area. */
export const TMP_DIRNAME = 'Temp'

/** Default draft folder, relative to the project root. */
export const DEFAULT_DRAFT_DIR = path.join(TMP_DIRNAME, 'draft')

/** Entry ceiling of one recursive size measurement. */
export const MAX_SCAN_ENTRIES = 40_000

const WIN = process.platform === 'win32'
const DARWIN = process.platform === 'darwin'
const CASE_INSENSITIVE = WIN || DARWIN
const LSTAT_BATCH = 64

/**
 * Shell dialect a path came from; they disagree about Windows drive aliases.
 */
export type ShellDialect = 'bash' | 'powershell'

/** Outcome of validating a candidate project root. */
export type RootResult =
  | { ok: true; projectRoot: string }
  | { ok: false; error: string }

/** Outcome of resolving the draft folder under a project root. */
export type DraftResult =
  | { ok: true; dir: string; relative: string }
  | { ok: false; error: string }

/** Result of one recursive directory measurement. */
export interface MeasureResult {
  bytes: number
  entries: number
  files: number
  dirs: number
  partial: boolean
  missing: boolean
}

/** One direct child of a directory with its measured size. */
export interface ChildSize {
  name: string
  path: string
  bytes: number
  kind: 'file' | 'dir'
  partial: boolean
}

/**
 * Read the errno code of a caught failure without trusting its shape.
 * @param error - caught value.
 * @returns the `code` field when it is a string.
 */
function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

/**
 * Read one environment variable, falling back to a case-insensitive scan on Windows.
 * @param name - variable name.
 * @returns the value, or undefined when unset.
 */
function lookupEnv(name: string): string | undefined {
  const direct = process.env[name]
  if (direct !== undefined) return direct
  if (WIN) {
    const lower = name.toLowerCase()
    for (const key of Object.keys(process.env)) {
      if (key.toLowerCase() === lower) return process.env[key]
    }
  }
  return undefined
}

/**
 * Expand `%VAR%`, `$env:VAR`, `${VAR}`, and `$VAR` references from the process environment.
 * @param input - raw text.
 * @returns text with every resolvable reference replaced.
 */
export function expandEnv(input: string): string {
  let out = input
  const replaceName = (name: string, original: string): string => {
    const value = lookupEnv(name)
    return value === undefined ? original : value
  }
  if (WIN) out = out.replace(/%([^%]+)%/g, (all: string, name: string) => replaceName(name, all))
  out = out.replace(/\$env:([a-z_][a-z0-9_]*)/gi, (all: string, name: string) => replaceName(name, all))
  out = out.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (all: string, name: string) => replaceName(name, all))
  out = out.replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (all: string, name: string) => replaceName(name, all))
  return out
}

/**
 * Expand a leading `~` to the user's home directory after environment expansion.
 * @param input - raw path.
 * @returns the expanded path.
 */
export function expandUser(input: string): string {
  const raw = expandEnv(input.trim())
  if (raw === '') return raw
  if (raw === '~') return os.homedir()
  if (raw.startsWith('~/') || raw.startsWith('~\\')) return path.join(os.homedir(), raw.slice(2))
  return raw
}

/**
 * Test whether a path is absolute under this platform or one of its shell dialects.
 * @param target - candidate path.
 * @returns whether it is absolute.
 */
export function isAbsolutePath(target: string): boolean {
  if (target === '') return false
  if (path.isAbsolute(target)) return true
  if (WIN && /^[a-zA-Z]:[\\/]/.test(target)) return true
  return target.startsWith('\\\\') || target.startsWith('//')
}

/**
 * Translate a Git Bash or MSYS drive alias (`/j/...`, `/mnt/j/...`, `/cygdrive/j/...`)
 * to a Windows drive path. win32 `path.resolve` would otherwise place it on the
 * process's current drive. PowerShell paths are never translated.
 * @param input - expanded path text.
 * @param shell - shell dialect the path was written for.
 * @returns the translated path.
 */
function win32DrivePath(input: string, shell?: ShellDialect): string {
  if (!WIN || shell === 'powershell') return input
  if (!input.startsWith('/') || input.startsWith('//') || input.includes('\\')) return input
  const match = shell === 'bash'
    ? /^\/([a-z])\/(.+)$/i.exec(path.posix.normalize(input))
    : /^\/(?:mnt\/|cygdrive\/)?([a-z])\/(.+)$/i.exec(input)
  if (match === null) return input
  const drive = match[1] ?? ''
  const rest = match[2] ?? ''
  return `${drive.toUpperCase()}:\\${rest.replace(/\//g, '\\')}`
}

/**
 * Resolve a path against an optional base, honoring the caller's shell dialect.
 * @param input - raw path.
 * @param base - base directory for relative paths.
 * @param shell - shell dialect the path was written for.
 * @returns the absolute, normalized path.
 */
export function resolvePath(input: string, base?: string, shell?: ShellDialect): string {
  const expanded = win32DrivePath(expandUser(input), shell)
  try {
    if (base !== undefined && expanded !== '' && !isAbsolutePath(expanded)) return path.resolve(resolvePath(base), expanded)
    return path.resolve(expanded)
  } catch {
    return path.resolve(input)
  }
}

/**
 * Normalize a path into a comparison key; case-folded on Windows and macOS.
 * @param target - path text.
 * @returns the comparison key.
 */
export function compareKey(target: string): string {
  const normalized = path.normalize(target || '')
  return CASE_INSENSITIVE ? normalized.toLowerCase() : normalized
}

/**
 * Test whether a target path lies at or below a root directory.
 * @param target - candidate path.
 * @param root - directory that should contain it.
 * @returns whether target is inside root.
 */
export function isInside(target: string, root: string): boolean {
  if (target === '' || root === '') return false
  const resolvedTarget = resolvePath(target)
  const resolvedRoot = resolvePath(root)
  const rel = path.relative(resolvedRoot, resolvedTarget)
  if (rel === '') return true
  if (path.isAbsolute(rel)) return false
  const prefix = `..${path.sep}`
  if (rel === '..' || rel.startsWith(prefix)) return false
  if (CASE_INSENSITIVE) {
    const relCi = path.relative(compareKey(resolvedRoot), compareKey(resolvedTarget))
    if (relCi === '') return true
    if (path.isAbsolute(relCi) || relCi === '..' || relCi.startsWith(prefix)) return false
  }
  return true
}

/**
 * Resolve an existing path through its symbolic links.
 * @param target - path to resolve.
 * @returns the real path, or null when it does not exist.
 */
export function realPath(target: string): string | null {
  try {
    return fs.realpathSync(resolvePath(target))
  } catch {
    return null
  }
}

/**
 * Resolve the real location of a path that may not exist yet: the existing
 * ancestor's symbolic links are followed and the missing tail is appended.
 * @param target - path to resolve.
 * @param options - `follow: false` keeps the last segment unresolved, so a link is judged as the link itself.
 * @returns the real location.
 */
export function realLocation(target: string, options: { follow?: boolean } = {}): string {
  const resolved = resolvePath(target)
  if (options.follow !== false) {
    const real = realPath(resolved)
    if (real !== null) return real
  }
  let head = path.dirname(resolved)
  let tail = path.basename(resolved)
  for (;;) {
    const real = realPath(head)
    if (real !== null) return path.join(real, tail)
    const parent = path.dirname(head)
    if (parent === head) return resolved
    tail = path.join(path.basename(head), tail)
    head = parent
  }
}

/** Outcome of canonicalizing a path that may not exist yet. */
export type CanonicalResult =
  | { ok: true; path: string; hadSymlink: boolean }
  | { ok: false }

/**
 * Canonicalize a path by walking up to the nearest existing ancestor and
 * following its symbolic links, then appending the missing tail.
 * @param target - path to canonicalize.
 * @returns the canonical path, or `{ ok: false }` when an ancestor cannot be inspected.
 */
export function canonicalPath(target: string): CanonicalResult {
  const resolved = resolvePath(target)
  let current = resolved
  const tail: string[] = []
  for (;;) {
    let stat: fs.Stats
    try {
      stat = fs.lstatSync(current)
    } catch (error) {
      const code = errorCode(error)
      if (code !== 'ENOENT' && code !== 'ENOTDIR') return { ok: false }
      const parent = path.dirname(current)
      if (parent === current) return { ok: false }
      tail.unshift(path.basename(current))
      current = parent
      continue
    }
    let real: string
    try {
      real = fs.realpathSync(current)
    } catch {
      return { ok: false }
    }
    return {
      ok: true,
      path: path.resolve(real, ...tail),
      hadSymlink: stat.isSymbolicLink() || compareKey(real) !== compareKey(current),
    }
  }
}

/**
 * Identify the drive of a path.
 * @param target - path text.
 * @returns `c:`-style drive, `unc`, `/`, or an empty string.
 */
export function driveOf(target: string): string {
  const resolved = resolvePath(target)
  const root = path.parse(resolved).root.replace(/\\/g, '/').toLowerCase()
  if (root !== '' && /^[a-z]:/.test(root)) return root.slice(0, 2)
  if (resolved.startsWith('\\\\') || resolved.startsWith('//')) return 'unc'
  if (root === '/') return '/'
  return ''
}

/**
 * Read the Windows system drive letter.
 * @returns `c:`-style drive, or an empty string on other platforms.
 */
export function systemDrive(): string {
  if (!WIN) return ''
  const raw = process.env.SystemDrive ?? 'C:'
  return `${raw.replace(/[:\\]/g, '').slice(0, 1).toLowerCase()}:`
}

/**
 * Resolve the user's home directory.
 * @returns the absolute home path.
 */
export function homeDir(): string {
  return resolvePath(os.homedir())
}

/**
 * Test whether a path exists, without following a final symbolic link.
 * @param target - path to test.
 * @returns whether it exists.
 */
export function exists(target: string): boolean {
  try {
    fs.lstatSync(target)
    return true
  } catch {
    return false
  }
}

/**
 * Test whether a path is an existing directory.
 * @param target - path to test.
 * @returns whether it is a directory.
 */
export function isDirectory(target: string): boolean {
  try {
    return fs.statSync(target).isDirectory()
  } catch {
    return false
  }
}

/**
 * Create a directory and its parents.
 * @param target - directory to create.
 * @returns the same path.
 */
export function ensureDir(target: string): string {
  fs.mkdirSync(target, { recursive: true })
  return target
}

/**
 * Render a byte count for people.
 * @param bytes - size in bytes.
 * @returns a short human-readable size.
 */
export function humanSize(bytes: number): string {
  const value = bytes
  if (!Number.isFinite(value) || value <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let index = 0
  let size = value
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024
    index += 1
  }
  const digits = size >= 100 || index === 0 ? 0 : size >= 10 ? 1 : 2
  return `${size.toFixed(digits)} ${units[index] ?? 'B'}`
}

/**
 * Recursively measure a path without following symbolic links, stopping at the
 * entry ceiling or deadline and reporting `partial` when cut short.
 * @param target - path to measure.
 * @param options - entry ceiling and deadline in epoch milliseconds.
 * @returns the measurement.
 */
export async function measure(
  target: string,
  options: { maxEntries?: number; deadline?: number } = {},
): Promise<MeasureResult> {
  const maxEntries = options.maxEntries ?? MAX_SCAN_ENTRIES
  const deadline = options.deadline ?? Number.POSITIVE_INFINITY
  const result: MeasureResult = { bytes: 0, entries: 0, files: 0, dirs: 0, partial: false, missing: false }
  const stack: string[] = [resolvePath(target)]
  while (stack.length > 0) {
    if (result.entries >= maxEntries || Date.now() > deadline) {
      result.partial = true
      break
    }
    const batch = stack.splice(-LSTAT_BATCH)
    const stats = await Promise.all(batch.map(async (item) => {
      try {
        return await fs.promises.lstat(item)
      } catch {
        return null
      }
    }))
    for (let index = 0; index < batch.length; index += 1) {
      const stat = stats[index]
      const item = batch[index]
      if (stat === null || stat === undefined || item === undefined) {
        result.missing = true
        continue
      }
      if (stat.isSymbolicLink()) {
        result.entries += 1
        continue
      }
      if (stat.isFile()) {
        result.bytes += stat.size
        result.files += 1
        result.entries += 1
        continue
      }
      if (!stat.isDirectory()) continue
      result.dirs += 1
      let names: string[]
      try {
        names = await fs.promises.readdir(item)
      } catch {
        names = []
      }
      for (const name of names) stack.push(path.join(item, name))
    }
  }
  return result
}

/**
 * List the direct children of a directory with their sizes, largest first.
 * @param dir - directory to inspect.
 * @param options - deadline and entry ceiling forwarded to {@link measure}.
 * @returns the children sorted by descending size.
 */
export async function childSizes(
  dir: string,
  options: { deadline?: number; maxEntries?: number } = {},
): Promise<ChildSize[]> {
  const resolved = resolvePath(dir)
  let names: string[]
  try {
    names = await fs.promises.readdir(resolved)
  } catch {
    return []
  }
  const items: ChildSize[] = []
  for (const name of names) {
    const target = path.join(resolved, name)
    let stat: fs.Stats
    try {
      stat = await fs.promises.lstat(target)
    } catch {
      continue
    }
    if (stat.isSymbolicLink()) continue
    if (stat.isFile()) {
      items.push({ name, path: target, bytes: stat.size, kind: 'file', partial: false })
      continue
    }
    if (!stat.isDirectory()) continue
    const measured = await measure(target, options)
    items.push({ name, path: target, bytes: measured.bytes, kind: 'dir', partial: measured.partial })
  }
  return items.sort((a, b) => b.bytes - a.bytes)
}

/**
 * The DSH home and its top-level categories: reserved, never a project root or a junk dump.
 * @returns absolute reserved directories.
 */
export function dshHomeRoots(): string[] {
  return [
    resolveDshHome(),
    dshHomePath('logs'),
    dshPath('config'),
    dshPath('data'),
    dshPath('state'),
    dshPath('cache'),
    dshPath('backup'),
  ]
}

/**
 * Shared agent configuration roots: reserved for the same reason as {@link dshHomeRoots}.
 * @returns absolute reserved directories.
 */
export function agentConfigRoots(): string[] {
  const home = homeDir()
  return [path.join(home, '.pi'), path.join(home, '.claude'), path.join(home, '.agents')]
}

/**
 * Validate a candidate project root: absolute, existing directory, not a
 * filesystem root, and not the home, DSH home, or shared agent config directory.
 * @param input - candidate directory.
 * @returns the canonical project root or the reason it was refused.
 */
export function validateProjectRoot(input: string): RootResult {
  const expanded = expandUser(input)
  if (!isAbsolutePath(expanded)) return { ok: false, error: 'project root must be an absolute path' }
  const resolved = resolvePath(expanded)
  const real = realPath(resolved)
  if (real === null) return { ok: false, error: 'project root does not exist' }
  if (!isDirectory(real)) return { ok: false, error: 'project root is not a directory' }
  if (compareKey(real) === compareKey(path.parse(real).root)) {
    return { ok: false, error: 'project root cannot be a filesystem root' }
  }
  for (const reserved of [homeDir(), ...dshHomeRoots(), ...agentConfigRoots()]) {
    if (compareKey(real) === compareKey(reserved)) {
      return { ok: false, error: 'project root cannot be the home, DSH home, or agent config directory' }
    }
  }
  return { ok: true, projectRoot: real }
}

/**
 * Resolve the project root from an explicit override or the session workspace.
 * @param options - explicit `root` argument and the session's working directory.
 * @returns the validated project root or the reason it is unavailable.
 */
export function resolveProjectRoot(options: { explicit?: string | undefined; workspace?: string | null | undefined }): RootResult {
  const candidate = options.explicit ?? (options.workspace ?? undefined)
  if (candidate === undefined || candidate === '') {
    return { ok: false, error: 'project root unavailable; pass root or run inside a session with a working directory' }
  }
  return validateProjectRoot(candidate)
}

/**
 * Resolve the draft folder under a project root. The configured name must stay
 * inside the project: absolute paths and `..` escapes are refused.
 * @param projectRoot - validated project root.
 * @param name - configured relative draft folder.
 * @returns the draft directory or the reason it was refused.
 */
export function draftDir(projectRoot: string, name: string = DEFAULT_DRAFT_DIR): DraftResult {
  const rel = name.trim() === '' ? DEFAULT_DRAFT_DIR : name.trim()
  const normalized = path.normalize(rel)
  if (path.isAbsolute(normalized) || normalized === '..' || normalized.startsWith(`..${path.sep}`)) {
    return { ok: false, error: `draft dir must stay inside the project: ${rel}` }
  }
  const target = path.join(resolvePath(projectRoot), normalized)
  if (!isInside(target, projectRoot) || isInside(projectRoot, target)) {
    return { ok: false, error: `draft dir escapes the project: ${rel}` }
  }
  return { ok: true, dir: target, relative: normalized }
}
