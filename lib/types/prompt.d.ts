/**
 * The two prompt contributions of the plugin: the stable rule section and the
 * per-session runtime context with the project paths and the checkup status.
 * @module @deepseek-ai/dsh-disk-guard/prompt
 */
/** Stable name of the rule section. */
export declare const RULES_SECTION_NAME = "disk-guard:rules";
/** Stable name of the project-path context. */
export declare const PATHS_CONTEXT_NAME = "disk-guard:paths";
/**
 * Section order: after the tool guidance (`TOOLS_SDK`, 5000) and before the
 * deliverable references (9000), so disk rules read with the other tool policy.
 */
export declare const RULES_SECTION_ORDER = 5200;
/** Context order: after the harness-supplied context positions (220). */
export declare const PATHS_CONTEXT_ORDER = 300;
/** Replacement notice shown when the rule section text changes. */
export declare const RULES_REPLACEMENT = "The disk-guard rules below replace the earlier disk-guard rule section.";
/** Retirement notice shown when the plugin unloads. */
export declare const RULES_RETIREMENT = "The disk-guard plugin was unloaded; its disk hygiene rules no longer apply.";
/**
 * Build the merged rules text: the five disk rules from the old disk-diet
 * plugin and the project junk-file discipline from the old file guard.
 * @param healthEveryDays - configured checkup interval in days.
 * @param tempDir - scratch directory name relative to the project root.
 * @returns the section text.
 */
export declare function rulesText(healthEveryDays: number, tempDir?: string): string;
/** Per-session facts the path context renders. */
export interface PathsContextInput {
    /** Absolute project root of the session, or null when no session is attached. */
    projectRoot: string | null;
    /** Absolute project Temp directory. */
    temp: string | null;
    /** Absolute draft folder. */
    draft: string | null;
    /** Checkup status when a health runs before and the interval elapsed. */
    checkup: {
        days: number;
        everyDays: number;
    } | null;
    /** Warning line when the configured draftDir was rejected and fell back. */
    draftWarning?: string | null;
}
/**
 * Render the runtime context that names the project paths and, when due, asks
 * the model to remind the user about the health checkup.
 * @param input - per-session facts.
 * @returns the context text, or an empty string when no session is attached.
 */
export declare function pathsContextText(input: PathsContextInput): string;
//# sourceMappingURL=prompt.d.ts.map