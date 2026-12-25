/**
 * The `health` tool: list the largest hidden directories for the user to
 * review. Read-only; the successful run records `lastHealthAt`.
 * @module @deepseek-ai/dsh-disk-guard/tools/health
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { clampNumber, resolveConfig } from '../config.ts'
import type { Config } from '../index.ts'
import { humanSize } from '../paths.ts'
import { scanHealth } from '../scan.ts'
import type { HealthScope } from '../scan.ts'
import { writeState } from '../state.ts'
import { pruneFallbackTrash } from '../trash.ts'
import { resolveToolRoot, trashRootOverride } from './common.ts'

const HEALTH_ENTRY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    path: { type: 'string', required: true },
    label: { type: 'string', required: true },
    note: { type: 'string', required: true },
    bytes: { type: 'number', required: true },
    partial: { type: 'boolean', required: true },
  },
} as const

const TRASH_USAGE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    root: { type: 'string', required: true },
    bytes: { type: 'number', required: true },
    text: { type: 'string', required: true },
  },
} as const

const TRASH_PRUNED_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    batches: { type: 'number', required: true },
    bytes: { type: 'number', required: true },
    freed: { type: 'string', required: true },
  },
} as const

const HEALTH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    scope: { type: 'string', required: true },
    minSizeMB: { type: 'number', required: true },
    totalBytes: { type: 'number', required: true },
    scanned: { type: 'number', required: true },
    truncated: { type: 'boolean', required: true },
    entries: { type: 'array', required: true, items: HEALTH_ENTRY_SCHEMA },
    trash: { ...TRASH_USAGE_SCHEMA, required: true },
    pruned: { ...TRASH_PRUNED_SCHEMA, required: true },
  },
} as const

/** The canonical value the `health` tool returns. */
interface HealthValue {
  scope: string
  minSizeMB: number
  totalBytes: number
  scanned: number
  truncated: boolean
  entries: readonly { path: string; label: string; note: string; bytes: number; partial: boolean }[]
  trash: { root: string; bytes: number; text: string }
  pruned: { batches: number; bytes: number; freed: string }
}

/**
 * Render the health listing as text.
 * @param value - the health value.
 * @returns the report text.
 */
function healthText(value: HealthValue): string {
  const lines = [
    'ok=true',
    `scope: ${value.scope}`,
    `阈值: ≥${value.minSizeMB} MB`,
    `合计: ${humanSize(value.totalBytes)}（列出 ${value.entries.length} 项，命中 ${value.scanned} 项）`,
    `插件兜底回收站: ${value.trash.root}（${value.trash.text}）`,
  ]
  if (value.pruned.batches > 0) {
    lines.push(`已清理过期兜底回收站批次: ${value.pruned.batches} 个（释放 ${value.pruned.freed}）`)
  }
  lines.push('')
  for (const item of value.entries) {
    lines.push(`- ${humanSize(item.bytes)}  ${item.label}  ${item.path}`)
    if (item.note !== '') lines.push(`    ${item.note}`)
  }
  if (value.entries.length === 0) lines.push('（没有超过阈值的目录，磁盘挺干净）')
  if (value.truncated) lines.push('（还有更多，调大 top 或缩小 scope 再看）')
  lines.push('', '这是体检清单：把清单交给用户确认，别自己动手删。用户点头后用 trash 工具。')
  return lines.join('\n')
}

/**
 * Register the `health` tool.
 * @param ctx - plugin context.
 * @param config - plugin config.
 */
export function registerHealthTool(ctx: Context, config: Config): void {
  ctx.tools.register(defineTool({
    name: 'health',
    description: 'Hidden-directory health check: list the large directories (inside the project, home caches, DSH home data) sorted by size. Read-only for user data; the only removal is the plugin\'s own fallback-trash batches older than trashRetentionDays. Hand the listing to the user for confirmation.',
    parameters: {
      root: { type: 'string', description: 'Explicit project root override.' },
      scope: {
        type: 'string',
        enum: ['project', 'home', 'app', 'all'],
        description: 'Default all: inside the project, home caches, and the DSH home data directories.',
      },
      top: { type: 'number', description: 'How many entries to list; default 15, at most 50.' },
      minSizeMB: { type: 'number', description: 'Only report directories at or above this size in MB; default from config (100).' },
    },
    output: {
      schema: HEALTH_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: healthText(value) }],
    },
    async execute(args, exec) {
      const requested: HealthScope = args.scope ?? 'all'
      const resolvedRoot = resolveToolRoot(ctx, args.root, exec)
      const projectRoot = resolvedRoot.ok ? resolvedRoot.projectRoot : null
      const values = resolveConfig(config)
      const minSizeMB = args.minSizeMB ?? clampNumber(values.healthMinMB, 100, 0, 1_000_000)
      const result = await scanHealth({
        projectRoot,
        scope: requested,
        top: args.top,
        minSizeMB,
        budgetMs: 8_000,
        trashRoot: trashRootOverride(values.trashDir),
      })
      const pruned = await pruneFallbackTrash(trashRootOverride(values.trashDir), clampNumber(values.trashRetentionDays, 30, 0, 3_650))
      writeState({ lastHealthAt: Date.now() })
      return {
        scope: requested,
        minSizeMB: result.minSizeMB,
        totalBytes: result.totalBytes,
        scanned: result.scanned,
        truncated: result.truncated,
        entries: result.entries,
        trash: result.trash,
        pruned,
      }
    },
  }))
}
