/**
 * Path primitives shared by the disk-guard tools and the write/delete guards:
 * expansion, canonicalization, containment, project-root validation, and
 * deadline-bounded size measurement. Nothing here writes except {@link ensureDir}.
 * @module @deepseek-ai/dsh-disk-guard/paths
 */
/** Directory name of the project-local scratch area. */
export declare const TMP_DIRNAME = "Temp";
/** Default draft folder, relative to the project root. */
export declare const DEFAULT_DRAFT_DIR: string;
/** Entry ceiling of one recursive size measurement. */
export declare const MAX_SCAN_ENTRIES = 40000;
/**
 * Shell dialect a path came from; they disagree about Windows drive aliases.
 */
export type ShellDialect = 'bash' | 'powershell';
/** Outcome of validating a candidate project root. */
export type RootResult = {
    ok: true;
    projectRoot: string;
} | {
    ok: false;
    error: string;
};
/** Outcome of resolving the draft folder under a project root. */
export type DraftResult = {
    ok: true;
    dir: string;
    relative: string;
} | {
    ok: false;
    error: string;
};
/** Result of one recursive directory measurement. */
export interface MeasureResult {
    bytes: number;
    entries: number;
    files: number;
    dirs: number;
    partial: boolean;
    missing: boolean;
}
/** One direct child of a directory with its measured size. */
export interface ChildSize {
    name: string;
    path: string;
    bytes: number;
    kind: 'file' | 'dir';
    partial: boolean;
}
/**
 * Expand `%VAR%`, `$env:VAR`, `${VAR}`, and `$VAR` references from the process environment.
 * @param input - raw text.
 * @returns text with every resolvable reference replaced.
 */
export declare function expandEnv(input: string): string;
/**
 * Expand a leading `~` to the user's home directory after environment expansion.
 * @param input - raw path.
 * @returns the expanded path.
 */
export declare function expandUser(input: string): string;
/**
 * Test whether a path is absolute under this platform or one of its shell dialects.
 * @param target - candidate path.
 * @returns whether it is absolute.
 */
export declare function isAbsolutePath(target: string): boolean;
/**
 * Resolve a path against an optional base, honoring the caller's shell dialect.
 * @param input - raw path.
 * @param base - base directory for relative paths.
 * @param shell - shell dialect the path was written for.
 * @returns the absolute, normalized path.
 */
export declare function resolvePath(input: string, base?: string, shell?: ShellDialect): string;
/**
 * Normalize a path into a comparison key; case-folded on Windows and macOS.
 * @param target - path text.
 * @returns the comparison key.
 */
export declare function compareKey(target: string): string;
/**
 * Test whether a target path lies at or below a root directory.
 * @param target - candidate path.
 * @param root - directory that should contain it.
 * @returns whether target is inside root.
 */
export declare function isInside(target: string, root: string): boolean;
/**
 * Resolve an existing path through its symbolic links.
 * @param target - path to resolve.
 * @returns the real path, or null when it does not exist.
 */
export declare function realPath(target: string): string | null;
/**
 * Resolve the real location of a path that may not exist yet: the existing
 * ancestor's symbolic links are followed and the missing tail is appended.
 * @param target - path to resolve.
 * @param options - `follow: false` keeps the last segment unresolved, so a link is judged as the link itself.
 * @returns the real location.
 */
export declare function realLocation(target: string, options?: {
    follow?: boolean;
}): string;
/** Outcome of canonicalizing a path that may not exist yet. */
export type CanonicalResult = {
    ok: true;
    path: string;
    hadSymlink: boolean;
} | {
    ok: false;
};
/**
 * Canonicalize a path by walking up to the nearest existing ancestor and
 * following its symbolic links, then appending the missing tail.
 * @param target - path to canonicalize.
 * @returns the canonical path, or `{ ok: false }` when an ancestor cannot be inspected.
 */
export declare function canonicalPath(target: string): CanonicalResult;
/**
 * Identify the drive of a path.
 * @param target - path text.
 * @returns `c:`-style drive, `unc`, `/`, or an empty string.
 */
export declare function driveOf(target: string): string;
/**
 * Read the Windows system drive letter.
 * @returns `c:`-style drive, or an empty string on other platforms.
 */
export declare function systemDrive(): string;
/**
 * Resolve the user's home directory.
 * @returns the absolute home path.
 */
export declare function homeDir(): string;
/**
 * Test whether a path exists, without following a final symbolic link.
 * @param target - path to test.
 * @returns whether it exists.
 */
export declare function exists(target: string): boolean;
/**
 * Test whether a path is an existing directory.
 * @param target - path to test.
 * @returns whether it is a directory.
 */
export declare function isDirectory(target: string): boolean;
/**
 * Create a directory and its parents.
 * @param target - directory to create.
 * @returns the same path.
 */
export declare function ensureDir(target: string): string;
/**
 * Render a byte count for people.
 * @param bytes - size in bytes.
 * @returns a short human-readable size.
 */
export declare function humanSize(bytes: number): string;
/**
 * Recursively measure a path without following symbolic links, stopping at the
 * entry ceiling or deadline and reporting `partial` when cut short.
 * @param target - path to measure.
 * @param options - entry ceiling and deadline in epoch milliseconds.
 * @returns the measurement.
 */
export declare function measure(target: string, options?: {
    maxEntries?: number;
    deadline?: number;
}): Promise<MeasureResult>;
/**
 * List the direct children of a directory with their sizes, largest first.
 * @param dir - directory to inspect.
 * @param options - deadline and entry ceiling forwarded to {@link measure}.
 * @returns the children sorted by descending size.
 */
export declare function childSizes(dir: string, options?: {
    deadline?: number;
    maxEntries?: number;
}): Promise<ChildSize[]>;
/**
 * The DSH home and its top-level categories: reserved, never a project root or a junk dump.
 * @returns absolute reserved directories.
 */
export declare function dshHomeRoots(): string[];
/**
 * Shared agent configuration roots: reserved for the same reason as {@link dshHomeRoots}.
 * @returns absolute reserved directories.
 */
export declare function agentConfigRoots(): string[];
/**
 * Validate a candidate project root: absolute, existing directory, not a
 * filesystem root, and not the home, DSH home, or shared agent config directory.
 * @param input - candidate directory.
 * @returns the canonical project root or the reason it was refused.
 */
export declare function validateProjectRoot(input: string): RootResult;
/**
 * Resolve the project root from an explicit override or the session workspace.
 * @param options - explicit `root` argument and the session's working directory.
 * @returns the validated project root or the reason it is unavailable.
 */
export declare function resolveProjectRoot(options: {
    explicit?: string | undefined;
    workspace?: string | null | undefined;
}): RootResult;
/**
 * Resolve the draft folder under a project root. The configured name must stay
 * inside the project: absolute paths and `..` escapes are refused.
 * @param projectRoot - validated project root.
 * @param name - configured relative draft folder.
 * @returns the draft directory or the reason it was refused.
 */
export declare function draftDir(projectRoot: string, name?: string): DraftResult;
//# sourceMappingURL=paths.d.ts.map