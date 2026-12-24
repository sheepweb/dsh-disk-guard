/**
 * Cross-platform "move to the trash": the Windows Recycle Bin, the macOS
 * Trash, `gio trash` or the XDG trash on Linux, and a plugin-owned recoverable
 * directory as the last resort. Nothing here deletes a file permanently.
 * @module @deepseek-ai/dsh-disk-guard/trash
 */
/** Outcome of moving one path to the trash. */
export interface TrashResult {
    path: string;
    ok: boolean;
    /** How the path was removed: `recycle-bin`, `gio-trash`, `xdg-trash`, `finder-trash`, `plugin-trash`, `missing`, `dry-run`. */
    method: string;
    /** Destination inside the trash, when the platform reported one. */
    destination: string;
    /** Failure text; empty on success. */
    error: string;
    /** Measured size in bytes (dry runs only; zero otherwise). */
    size: number;
}
/** Options for {@link toTrash}; `platform` and `trashRoot` exist for tests. */
export interface TrashOptions {
    dryRun?: boolean | undefined;
    platform?: NodeJS.Platform | undefined;
    trashRoot?: string | undefined;
}
/**
 * The plugin-owned recoverable trash directory used when the platform trash is unavailable.
 * @param rootOverride - configured `trashDir`, when set.
 * @returns the absolute trash root.
 */
export declare function fallbackTrashRoot(rootOverride?: string): string;
/**
 * Build the `$I` metadata record that makes a `$R` entry restorable from the
 * Windows Recycle Bin: version 2 header, original size, deletion FILETIME, and
 * the original absolute path as UTF-16LE.
 * @param originalPath - absolute path the entry came from.
 * @param size - original size in bytes; zero for directories.
 * @param deletedAt - deletion time in epoch milliseconds.
 * @returns the `$I` file content.
 */
export declare function recycleBinRecord(originalPath: string, size: number, deletedAt: number): Buffer;
/**
 * Move paths into the trash. Paths that do not exist report `missing`; when the
 * platform trash refuses a path it falls back to the plugin-owned directory.
 * @param targets - paths to move.
 * @param options - dry run, platform override, and fallback trash root.
 * @returns one result per input path.
 */
export declare function toTrash(targets: readonly string[], options?: TrashOptions): Promise<TrashResult[]>;
/**
 * Report how much space the fallback trash currently occupies.
 * @param rootOverride - configured `trashDir`, when set.
 * @returns the root, its byte count, and a human-readable size.
 */
export declare function trashUsage(rootOverride?: string): Promise<{
    root: string;
    bytes: number;
    text: string;
}>;
/** Outcome of pruning expired fallback-trash batches. */
export interface TrashPruneResult {
    /** Number of batch directories removed. */
    batches: number;
    /** Bytes freed by the removal. */
    bytes: number;
    /** Human-readable freed size. */
    freed: string;
}
/**
 * Remove fallback-trash batches older than the retention window. Only the
 * plugin's own `YYYYMMDD-HHMMSS` batch directories under the fallback trash
 * root are considered; the system Recycle Bin and the XDG trash are never touched.
 * @param rootOverride - configured `trashDir`, when set.
 * @param retentionDays - days to keep a batch; zero or less disables pruning.
 * @param now - current epoch milliseconds.
 * @returns how many batches and bytes were freed.
 */
export declare function pruneFallbackTrash(rootOverride: string | undefined, retentionDays: number, now?: number): Promise<TrashPruneResult>;
/** The platform identifier this process runs on. */
export declare const TRASH_PLATFORM: string;
//# sourceMappingURL=trash.d.ts.map