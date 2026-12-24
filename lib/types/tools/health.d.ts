/**
 * The `health` tool: list the largest hidden directories for the user to
 * review. Read-only; the successful run records `lastHealthAt`.
 * @module @deepseek-ai/dsh-disk-guard/tools/health
 */
import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../index.ts';
/**
 * Register the `health` tool.
 * @param ctx - plugin context.
 * @param config - plugin config.
 */
export declare function registerHealthTool(ctx: Context, config: Config): void;
//# sourceMappingURL=health.d.ts.map