/**
 * Helpers shared by the disk-guard tool registrations: project-root resolution
 * from the tool execution, the Temp layout text, and trash-root override reads.
 * @module @deepseek-ai/dsh-disk-guard/tools/common
 */

import type { Context } from '@deepseek-ai/cordis'
import { ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type { ToolRunContext } from '@deepseek-ai/dsh-tools'
import { resolveProjectRoot, resolvePath } from '../paths.ts'
import type { RootResult } from '../paths.ts'

/** Most paths one trash or sweep call may move. */
export const MAX_TRASH_BATCH = 200

/**
 * The absolute directory a tool call operates in: its session's working
 * directory, or the deployment default when the call belongs to no session.
 * @param ctx - plugin context with the working-directory service.
 * @param exec - the tool execution.
 * @returns the absolute root.
 */
export function sessionRoot(ctx: Context, exec: ToolRunContext): string {
  const session = exec.agent?.session
  if (session === undefined) return ctx.workingDirectory.defaultDirectory
  return ctx.workingDirectory.get(session)
}

/**
 * Resolve and validate the project root of a tool call.
 * @param ctx - plugin context.
 * @param override - the call's optional `root` argument.
 * @param exec - the tool execution.
 * @returns the validated root or the reason it is unavailable.
 */
export function resolveToolRoot(ctx: Context, override: unknown, exec: ToolRunContext): RootResult {
  const explicit = typeof override === 'string' && override.trim() !== '' ? override.trim() : undefined
  return resolveProjectRoot({ explicit, workspace: sessionRoot(ctx, exec) })
}

/**
 * Resolve the project root or fail the call with `ToolContextUnavailableError`.
 * @param ctx - plugin context.
 * @param override - the call's optional `root` argument.
 * @param exec - the tool execution.
 * @returns the validated project root.
 */
export function requireRoot(ctx: Context, override: unknown, exec: ToolRunContext): string {
  const resolved = resolveToolRoot(ctx, override, exec)
  if (!resolved.ok) throw new ToolContextUnavailableError(resolved.error)
  return resolved.projectRoot
}

/**
 * Render the Temp layout lines shared by `project_root` and `tmp_layout`.
 * @param projectRoot - absolute project root.
 * @param layout - Temp directories.
 * @returns the multi-line layout text.
 */
export function layoutText(
  projectRoot: string,
  layout: { tmp: string; tests: string; scripts: string; cache: string; out: string },
): string {
  return [
    `projectRoot: ${projectRoot}`,
    `tmp: ${layout.tmp}`,
    `tests: ${layout.tests}`,
    `scripts: ${layout.scripts}`,
    `cache: ${layout.cache}`,
    `out: ${layout.out}`,
  ].join('\n')
}

/**
 * The configured fallback trash directory, when one is set.
 * @param trashDir - configured `trashDir`.
 * @returns the resolved trash root, or undefined to use the DSH home default.
 */
export function trashRootOverride(trashDir: string | undefined): string | undefined {
  const raw = (trashDir ?? '').trim()
  return raw === '' ? undefined : resolvePath(raw)
}
