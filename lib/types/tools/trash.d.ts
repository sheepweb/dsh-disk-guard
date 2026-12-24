/**
 * The `trash` tool: move files and directories to the system trash, refusing
 * anchors such as the home directory, the project root, and the DSH home.
 * @module @deepseek-ai/dsh-disk-guard/tools/trash
 */
import type { Context } from '@deepseek-ai/cordis';
import type { Config } from '../index.ts';
/**
 * Register the `trash` tool.
 * @param ctx - plugin context.
 * @param config - plugin config.
 */
export declare function registerTrashTool(ctx: Context, config: Config): void;
//# sourceMappingURL=trash.d.ts.map