/**
 * Registers the nine disk-guard tools on a context's tool registry.
 * @module @deepseek-ai/dsh-disk-guard/tools
 */
import { registerDepsTool } from "./deps.js";
import { registerDraftTool } from "./draft.js";
import { registerFsInfoTools } from "./fs-info.js";
import { registerHealthTool } from "./health.js";
import { registerSweepTool } from "./sweep.js";
import { registerTrashTool } from "./trash.js";
/**
 * Register every disk-guard tool. Registrations belong to the plugin fiber and
 * are removed when it is disposed.
 * @param ctx - plugin context with the tool registry.
 * @param config - plugin config.
 */
export function registerTools(ctx, config) {
    registerFsInfoTools(ctx, config);
    registerDraftTool(ctx, config);
    registerSweepTool(ctx, config);
    registerTrashTool(ctx, config);
    registerHealthTool(ctx, config);
    registerDepsTool(ctx);
}
//# sourceMappingURL=index.js.map