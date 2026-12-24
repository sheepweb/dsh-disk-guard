/**
 * Registers the nine disk-guard tools on a context's tool registry.
 * @module @deepseek-ai/dsh-disk-guard/tools
 */
import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../index.ts';
/**
 * Register every disk-guard tool. Registrations belong to the plugin fiber and
 * are removed when it is disposed.
 * @param ctx - plugin context with the tool registry.
 * @param config - plugin config.
 */
export declare function registerTools(ctx: Context, config: Config): void;
//# sourceMappingURL=index.d.ts.map