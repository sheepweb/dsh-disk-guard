/**
 * Helpers shared by the disk-guard tool registrations: project-root resolution
 * from the tool execution, the Temp layout text, and trash-root override reads.
 * @module @deepseek-ai/dsh-disk-guard/tools/common
 */
import type { Context } from '@deepseek-ai/cordis';
import type { ToolRunContext } from '@deepseek-ai/dsh-tools';
import type { RootResult } from '../paths.ts';
/** Most paths one trash or sweep call may move. */
export declare const MAX_TRASH_BATCH = 200;
/**
 * The absolute directory a tool call operates in: its session's working
 * directory, or the deployment default when the call belongs to no session.
 * @param ctx - plugin context with the working-directory service.
 * @param exec - the tool execution.
 * @returns the absolute root.
 */
export declare function sessionRoot(ctx: Context, exec: ToolRunContext): string;
/**
 * Resolve and validate the project root of a tool call.
 * @param ctx - plugin context.
 * @param override - the call's optional `root` argument.
 * @param exec - the tool execution.
 * @returns the validated root or the reason it is unavailable.
 */
export declare function resolveToolRoot(ctx: Context, override: unknown, exec: ToolRunContext): RootResult;
/**
 * Resolve the project root or fail the call with `ToolContextUnavailableError`.
 * @param ctx - plugin context.
 * @param override - the call's optional `root` argument.
 * @param exec - the tool execution.
 * @returns the validated project root.
 */
export declare function requireRoot(ctx: Context, override: unknown, exec: ToolRunContext): string;
/**
 * Render the Temp layout lines shared by `project_root` and `tmp_layout`.
 * @param projectRoot - absolute project root.
 * @param layout - Temp directories.
 * @returns the multi-line layout text.
 */
export declare function layoutText(projectRoot: string, layout: {
    tmp: string;
    tests: string;
    scripts: string;
    cache: string;
    out: string;
}): string;
/**
 * The configured fallback trash directory, when one is set.
 * @param trashDir - configured `trashDir`.
 * @returns the resolved trash root, or undefined to use the DSH home default.
 */
export declare function trashRootOverride(trashDir: string | undefined): string | undefined;
//# sourceMappingURL=common.d.ts.map