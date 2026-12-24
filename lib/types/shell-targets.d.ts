/**
 * Extract write targets from file-tool arguments and from shell command text:
 * redirections, `tee`, downloaders, copy/move destinations, and the creators
 * that write into a named path.
 * @module @deepseek-ai/dsh-disk-guard/shell-targets
 */
/**
 * Strip one pair of matching surrounding quotes and trim.
 * @param raw - raw token text.
 * @returns the cleaned token.
 */
export declare function cleanToken(raw: string): string;
/**
 * Test whether a token names a filesystem destination rather than a URL,
 * variable, or bare word.
 * @param token - cleaned token.
 * @returns whether it looks like a path.
 */
export declare function looksLikePath(token: string): boolean;
/**
 * Extract every filesystem target a shell command is clearly writing to.
 * @param command - shell command text.
 * @returns the destination tokens in command order.
 */
export declare function shellTargets(command: string): string[];
/**
 * Collect every target path a file tool call writes to.
 * `apply_patch` yields the files named in its patch text; other tools yield
 * `path`-like arguments and item paths inside `edits` or `files` arrays.
 * @param toolName - tool name.
 * @param input - tool arguments.
 * @returns the unique targets in argument order.
 */
export declare function fileToolTargets(toolName: string, input: Readonly<Record<string, unknown>>): string[];
//# sourceMappingURL=shell-targets.d.ts.map