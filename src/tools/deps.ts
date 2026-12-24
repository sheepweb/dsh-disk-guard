/**
 * The `deps` tool: report where the shared caches live and whether the project
 * installed dependencies more than once. Read-only.
 * @module @deepseek-ai/dsh-disk-guard/tools/deps
 */

import type { Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { humanSize } from '../paths.ts'
import { scanDeps } from '../scan.ts'
import { resolveToolRoot } from './common.ts'

const DUPLICATE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    path: { type: 'string', required: true },
    name: { type: 'string', required: true },
    relative: { type: 'string', required: true },
    bytes: { type: 'number', required: true },
  },
} as const

const LOCATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    key: { type: 'string', required: true },
    path: { type: 'string', required: true },
    bytes: { type: 'number', required: true },
    exists: { type: 'boolean', required: true },
  },
} as const

const DEPS_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    totalDuplicateBytes: { type: 'number', required: true },
    duplicates: { type: 'array', required: true, items: DUPLICATE_SCHEMA },
    locations: { type: 'array', required: true, items: LOCATION_SCHEMA },
    suggestions: { type: 'array', required: true, items: { type: 'string' } },
  },
} as const

/** The canonical value the `deps` tool returns. */
interface DepsValue {
  totalDuplicateBytes: number
  duplicates: readonly { path: string; name: string; relative: string; bytes: number }[]
  locations: readonly { key: string; path: string; bytes: number; exists: boolean }[]
  suggestions: readonly string[]
}

/**
 * Render the dependency report as text.
 * @param value - the deps value.
 * @returns the report text.
 */
function depsText(value: DepsValue): string {
  const lines = [
    'ok=true',
    `项目依赖目录合计: ${humanSize(value.totalDuplicateBytes)}（${value.duplicates.length} 处）`,
    '',
    '共享缓存位置：',
  ]
  for (const item of value.locations) {
    const size = item.exists ? humanSize(item.bytes) : '未使用'
    lines.push(`- ${size.padStart(10)}  ${item.key}  ${item.path}`)
  }
  if (value.duplicates.length > 0) {
    lines.push('', '项目内依赖目录：')
    for (const item of value.duplicates) lines.push(`- ${humanSize(item.bytes).padStart(10)}  ${item.relative}`)
  }
  lines.push('')
  if (value.suggestions.length > 0) {
    lines.push('只装一份的建议：')
    for (const item of value.suggestions) lines.push(`- ${item}`)
  } else {
    lines.push('没发现明显重复：依赖与缓存已经是单份。')
  }
  lines.push('', '这是只读体检；要清哪一份，先用 health 看清单，再让用户确认。')
  return lines.join('\n')
}

/**
 * Register the `deps` tool.
 * @param ctx - plugin context.
 */
export function registerDepsTool(ctx: Context): void {
  ctx.tools.register(defineTool({
    name: 'deps',
    description: 'Tooling-installed-once check: report where the shared caches (npm, pnpm, pip, uv, HuggingFace, cargo, go, gradle) live and how large they are, plus duplicate node_modules and virtual environments inside the project, with concrete consolidation advice. Read-only.',
    parameters: {
      root: { type: 'string', description: 'Explicit project root override.' },
    },
    output: {
      schema: DEPS_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: depsText(value) }],
    },
    async execute(args, exec) {
      const resolvedRoot = resolveToolRoot(ctx, args.root, exec)
      const projectRoot = resolvedRoot.ok ? resolvedRoot.projectRoot : null
      const result = await scanDeps({ projectRoot, budgetMs: 6_000 })
      return {
        totalDuplicateBytes: result.totalDuplicateBytes,
        duplicates: result.duplicates,
        locations: result.locations,
        suggestions: result.suggestions,
      }
    },
  }))
}
