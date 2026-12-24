/**
 * Registers the nine disk-guard tools on a context's tool registry.
 * @module @deepseek-ai/dsh-disk-guard/tools
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Config } from '../index.ts'
import { registerDepsTool } from './deps.ts'
import { registerDraftTool } from './draft.ts'
import { registerFsInfoTools } from './fs-info.ts'
import { registerHealthTool } from './health.ts'
import { registerSweepTool } from './sweep.ts'
import { registerTrashTool } from './trash.ts'

/**
 * Register every disk-guard tool. Registrations belong to the plugin fiber and
 * are removed when it is disposed.
 * @param ctx - plugin context with the tool registry.
 * @param config - plugin config.
 */
export function registerTools(ctx: Context, config: Config): void {
  registerFsInfoTools(ctx, config)
  registerDraftTool(ctx, config)
  registerSweepTool(ctx, config)
  registerTrashTool(ctx, config)
  registerHealthTool(ctx, config)
  registerDepsTool(ctx)
}
