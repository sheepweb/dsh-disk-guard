/**
 * Write-path classifier: decides whether one write target belongs to the
 * project or is a system / desktop / download / temporary junk location. Pure
 * local reasoning; it writes nothing and reaches no network.
 * @module @deepseek-ai/dsh-disk-guard/guard
 */
import type { ShellDialect } from './paths.ts';
/** One junk directory together with its canonical location. */
interface JunkEntry {
    raw: string;
    canonical: string;
}
/**
 * Memoized junk and reserved directory lists for repeated classifications in
 * one interception pass. The lazily built fields are filled on first use.
 */
interface EvalContext {
    junkEntries?: JunkEntry[];
    nestedEntries?: string[];
    exceptionEntries?: string[];
}
/**
 * Options that bound one classification.
 */
export interface ClassifyOptions {
    /** Whether the user named this destination in the current turn. */
    explicit?: boolean | undefined;
    /** Additional allowed roots; junk and invalid roots are ignored. */
    extraRoots?: readonly string[] | undefined;
    /** Shell dialect the path was written for. */
    shell?: ShellDialect | undefined;
    /** Whether the write targets a remote (SSH) environment instead of this machine. */
    remote?: boolean | undefined;
    /** Remote working directory reported by the environment target, when it names one. */
    remoteRoot?: string | undefined;
}
/**
 * Verdict of one classification.
 */
export interface ClassifyResult {
    /** The resolved target path. */
    path: string;
    /** The project root used for the decision, or null when none was available. */
    projectRoot: string | null;
    /** Whether the write is allowed. */
    allowed: boolean;
    /** Why the write was allowed or refused. */
    reasons: string[];
}
/**
 * Every directory that counts as a junk destination: media folders, system
 * temp, system trees, and the DSH home's own diagnostic directories.
 * @returns unique absolute junk roots.
 */
export declare function junkRoots(): string[];
/**
 * Test whether a path is a reserved directory: a filesystem root, a `Temp`
 * directory, the home, the DSH home, an agent config directory, a junk root,
 * or anything inside a reserved system tree.
 * @param target - path to test.
 * @param context - evaluation context; a fresh one is built when omitted.
 * @returns whether the directory is reserved.
 */
export declare function isReservedRoot(target: string, context?: EvalContext): boolean;
/**
 * Validate an extra allowed root: absolute, canonicalizable, and not inside a junk directory.
 * @param input - configured root.
 * @param context - evaluation context.
 * @returns the resolved root, or null when it is not safe to allow.
 */
export declare function safeAllowedRoot(input: string, context?: EvalContext): string | null;
/**
 * The project-local scratch layout under a project root.
 * @param projectRoot - absolute project root.
 * @param tempDir - scratch directory name relative to the root (default `Temp`).
 * @returns the Temp directory and its four subdirectories.
 */
export declare function tmpLayout(projectRoot: string, tempDir?: string): {
    tmp: string;
    tests: string;
    scripts: string;
    cache: string;
    out: string;
};
/**
 * Environment assignments that redirect temp files and tool caches into the project Temp.
 * @param options - project root and scratch directory name.
 * @returns variable name to value.
 */
export declare function envAssignments(options: {
    projectRoot: string;
    tempDir?: string;
}): Record<string, string>;
/**
 * The default env script dialect for this platform.
 * @returns `powershell` on Windows, `bash` elsewhere.
 */
export declare function defaultShell(): 'powershell' | 'bash';
/**
 * The env script dialect accepted by {@link formatEnv}.
 */
export type EnvDialect = 'powershell' | 'cmd' | 'bash' | 'json';
/**
 * Render environment assignments as a script for one shell dialect.
 * @param mapping - variable name to value; names must be identifier-like.
 * @param shell - target dialect; defaults to {@link defaultShell}.
 * @returns the script text.
 */
export declare function formatEnv(mapping: Readonly<Record<string, string>>, shell?: EnvDialect): string;
/**
 * Classify one write destination. With a project root, relative paths resolve
 * against it and everything inside it is allowed. Without a root, relative
 * paths are refused; in remote mode relative paths resolve on the remote host
 * and only junk destinations are refused.
 * @param inputPath - raw destination.
 * @param projectRoot - validated project root, or null.
 * @param options - explicit flag, extra allowed roots, shell dialect, and remote mode.
 * @returns the verdict.
 */
export declare function classify(inputPath: string, projectRoot: string | null, options?: ClassifyOptions): ClassifyResult;
export {};
//# sourceMappingURL=guard.d.ts.map