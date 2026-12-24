/**
 * Recognize direct-deletion actions in shell command text. The analysis is
 * static: targets it cannot resolve are reported as `unresolved` so the caller
 * can decide whether to refuse the command.
 * @module @deepseek-ai/dsh-disk-guard/delete
 */
/**
 * One deletion action found in a command.
 */
export interface DeleteAction {
    /** Command family: `rm`, `del`, `remove-item`, `git-clean`, `find-delete`, and friends. */
    kind: string;
    /** Targets the action removes; `.` for `git clean -f` and `find -delete` without roots. */
    targets: string[];
    /** Whether the action recurses. */
    recursive: boolean;
    /** Targets that could not be resolved statically (wildcards, variables). */
    unresolved: string[];
    /** The command segment the action came from. */
    text: string;
}
/**
 * Parse every direct-deletion action in a command.
 * @param command - shell command text.
 * @returns the deletion actions, each with its originating segment.
 */
export declare function findDeletes(command: string): DeleteAction[];
//# sourceMappingURL=delete.d.ts.map