/**
 * The merged `tools/pre-execute` policy: refuse direct deletions outside the
 * allowed roots, and refuse file writes or shell write targets that land in a
 * junk directory instead of the project Temp. Also remembers each session's
 * latest user message so an explicitly named path can be allowed.
 * @module @deepseek-ai/dsh-disk-guard/intercept
 */
import type { Context } from '@deepseek-ai/cordis';
import type { ToolExecution } from '@deepseek-ai/dsh-tools';
import type { GuardConfig } from './config.ts';
import type { Config } from './index.ts';
/** What the call evaluation needs from the tool environment. */
interface GuardRun {
    config: GuardConfig;
    projectRoot: string | null;
    remote: boolean;
    /** Remote working directory reported by the environment target, when it names one. */
    remoteRoot: string | null;
    /** The calling session's latest user text, used for explicit-user mentions. */
    promptText: string | undefined;
}
/**
 * Evaluate one tool call against the write and delete guards.
 * @param exec - the pending tool execution.
 * @param run - guard inputs for this call.
 * @returns the refusal text, or null when the call may proceed.
 */
export declare function evaluateCall(exec: ToolExecution, run: GuardRun): string | null;
/**
 * Install the interception pipeline: remember user messages, then deny
 * off-limits writes and direct deletions before a tool runs.
 * @param ctx - plugin context.
 * @param config - plugin config.
 */
export declare function installIntercept(ctx: Context, config: Config): void;
export {};
//# sourceMappingURL=intercept.d.ts.map