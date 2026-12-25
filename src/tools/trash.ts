/**
 * The `trash` tool: move files and directories to the system trash, refusing
 * anchors such as the home directory, the project root, and the DSH home.
 * @module @deepseek-ai/dsh-disk-guard/tools/trash
 */

import fs from 'node:fs'
import path from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools'
import { resolveConfig } from '../config.ts'
import type { Config } from '../index.ts'
import { dshHomeRoots, exists, homeDir, resolvePath } from '../paths.ts'
import { fallbackTrashRoot, toTrash } from '../trash.ts'
import { MAX_TRASH_BATCH, resolveToolRoot, trashRootOverride } from './common.ts'

const TRASH_ITEM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    path: { type: 'string', required: true },
    ok: { type: 'boolean', required: true },
    method: { type: 'string', required: true },
    destination: { type: 'string', required: true },
    error: { type: 'string', required: true },
  },
} as const

const REFUSED_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    path: { type: 'string', required: true },
    error: { type: 'string', required: true },
  },
} as const

const TRASH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    ok: { type: 'boolean', required: true },
    dryRun: { type: 'boolean', required: true },
    results: { type: 'array', required: true, items: TRASH_ITEM_SCHEMA },
    refused: { type: 'array', required: true, items: REFUSED_SCHEMA },
  },
} as const

/** One refused target with its reason. */
interface Refused {
  path: string
  error: string
}

/**
 * Filesystem identity of a path (device and inode), so case, Unicode spelling,
 * 8.3 short names, and `..` cannot dodge the anchor comparison.
 * @param target - absolute path.
 * @param follow - whether to follow a final symbolic link.
 * @returns the identity key, or null when the path cannot be stat'ed.
 */
function entryKey(target: string, follow: boolean): string | null {
  try {
    const stat = follow ? fs.statSync(target) : fs.lstatSync(target)
    return stat.ino === 0 ? null : `${stat.dev}:${stat.ino}`
  } catch (error) {
    void error // missing paths have no identity; they are refused elsewhere
    return null
  }
}

/**
 * Identities of directories that must never be moved to the trash: the home
 * directory, the DSH home family, the fallback trash itself, the project root,
 * and every ancestor of each.
 * @param projectRoot - the session project root, when known.
 * @param trashRoot - the configured fallback trash root.
 * @returns the guarded identity keys.
 */
function guardedKeys(projectRoot: string | null, trashRoot: string): Set<string> {
  const keys = new Set<string>()
  const home = homeDir()
  const anchors = [
    home,
    path.join(home, '.Trash'),
    ...dshHomeRoots(),
    trashRoot,
    projectRoot ?? '',
  ]
  for (const anchor of anchors) {
    if (anchor === '') continue
    let current = resolvePath(anchor)
    for (;;) {
      const key = entryKey(current, true)
      if (key !== null) keys.add(key)
      const parent = path.dirname(current)
      if (parent === current) break
      current = parent
    }
  }
  return keys
}

/**
 * Decide whether a target must not be moved to the trash.
 * @param target - resolved absolute path.
 * @param guarded - guarded identity keys.
 * @returns the refusal reason, or null when the target is acceptable.
 */
function refuseTrash(target: string, guarded: ReadonlySet<string>): string | null {
  if (target === '') return 'empty path'
  const { root } = path.parse(target)
  if (target === root) return 'refuse to trash a filesystem root'
  const normalized = target.replace(/[\\/]+$/, '')
  if (/^[A-Za-z]:$/.test(normalized)) return 'refuse to trash a drive root'
  if (path.dirname(target) === root) return 'refuse to trash a top-level system directory'
  const key = entryKey(target, false)
  if (key !== null && guarded.has(key)) {
    return 'refuse to trash the home / project / DSH home / trash directory or one of their parents'
  }
  const home = resolvePath(process.env.USERPROFILE ?? process.env.HOME ?? '')
  if (home !== '' && normalized.toLowerCase() === home.toLowerCase()) return 'refuse to trash the home directory'
  return null
}

/** The canonical value the `trash` tool returns. */
interface TrashValue {
  ok: boolean
  dryRun: boolean
  results: readonly { path: string; ok: boolean; method: string; destination: string; error: string }[]
  refused: readonly Refused[]
}

/**
 * Render the trash outcome as text.
 * @param value - the tool value.
 * @returns the report text.
 */
function trashText(value: TrashValue): string {
  const lines = [`ok=${value.ok ? 'true' : 'false'}`, value.dryRun ? 'mode: 干跑，什么都没动' : 'mode: 已移入回收站', '']
  for (const item of value.results) {
    const destination = item.destination === '' ? '' : ` → ${item.destination}`
    const error = item.error === '' ? '' : `  ${item.error}`
    lines.push(`- ${item.ok ? 'ok' : 'fail'} ${item.method}  ${item.path}${destination}${error}`)
  }
  for (const item of value.refused) lines.push(`- fail refused  ${item.path}  ${item.error}`)
  if (!value.dryRun && value.ok) lines.push('', '需要还原时去系统回收站（插件兜底目录见设置 trashDir）。')
  return lines.join('\n')
}

/**
 * Register the `trash` tool.
 * @param ctx - plugin context.
 * @param config - plugin config.
 */
export function registerTrashTool(ctx: Context, config: Config): void {
  ctx.tools.register(defineTool({
    name: 'trash',
    description: 'Move files or directories to the system trash (Windows Recycle Bin, macOS Trash, Linux XDG trash, and a plugin-owned recoverable folder as the last resort). Never deletes permanently. Use this instead of rm, del, Remove-Item, or git clean.',
    parameters: {
      paths: { type: 'array', items: { type: 'string' }, description: 'Paths to move to the trash: absolute, or relative to the project root. At most 200 per call.' },
      path: { type: 'string', description: 'Single-path shorthand for paths: [path].' },
      root: { type: 'string', description: 'Explicit project root override used to resolve relative paths.' },
      dryRun: { type: 'boolean', description: 'Default false. True reports what would move without touching anything.' },
    },
    output: {
      schema: TRASH_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: trashText(value) }],
    },
    async execute(args, exec) {
      const raw = Array.isArray(args.paths) ? args.paths : typeof args.path === 'string' ? [args.path] : []
      const paths = raw.map(item => item.trim()).filter(item => item !== '')
      if (paths.length === 0) throw new ToolArgsError(['paths is required'])
      if (paths.length > MAX_TRASH_BATCH) throw new ToolArgsError([`at most ${MAX_TRASH_BATCH} paths per call`])
      const resolvedRoot = resolveToolRoot(ctx, args.root, exec)
      const projectRoot = resolvedRoot.ok ? resolvedRoot.projectRoot : null
      const values = resolveConfig(config)
      const trashRoot = fallbackTrashRoot(trashRootOverride(values.trashDir))
      const guarded = guardedKeys(projectRoot, trashRoot)
      const refused: Refused[] = []
      const accepted: string[] = []
      for (const item of paths) {
        const target = projectRoot !== null && !path.isAbsolute(item) ? resolvePath(item, projectRoot) : resolvePath(item)
        const reason = refuseTrash(target, guarded)
        if (reason !== null) {
          refused.push({ path: target, error: reason })
          continue
        }
        if (!exists(target)) {
          refused.push({ path: target, error: 'nothing to trash (missing or empty)' })
          continue
        }
        accepted.push(target)
      }
      const dryRun = args.dryRun === true
      const results = await toTrash(accepted, { dryRun, trashRoot: trashRootOverride(values.trashDir) })
      const failed = [...refused, ...results.filter(item => !item.ok)]
      return {
        ok: failed.length === 0,
        dryRun,
        results: results.map(item => ({
          path: item.path,
          ok: item.ok,
          method: item.method,
          destination: item.destination,
          error: item.error,
        })),
        refused,
      }
    },
  }))
}
