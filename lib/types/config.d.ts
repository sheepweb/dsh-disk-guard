/**
 * Config value helpers shared by the tools and the interception pipeline.
 * @module @deepseek-ai/dsh-disk-guard/config
 */
import type { Config } from './index.ts';
/**
 * Plain values of every Config field, captured once per operation. The Host
 * passes volatile references to `apply`; this snapshot is what one tool call
 * or one interception reads, so a settings change never tears a decision.
 */
export interface GuardConfig {
    guardWrite: boolean;
    guardShell: boolean;
    guardDelete: boolean;
    deleteAllowTemp: boolean;
    deleteAllowRoots: string;
    draftDir: string;
    extraAllowed: string;
    healthEveryDays: number;
    healthMinMB: number;
    trashDir: string;
    trashRetentionDays: number;
}
/**
 * Resolve every Config field into plain values.
 * @param config - plugin config as `apply` received it.
 * @returns the resolved values.
 */
export declare function resolveConfig(config: Config): GuardConfig;
/**
 * Split a configured path list on newlines and semicolons.
 * @param raw - configured text.
 * @returns the trimmed, non-empty entries.
 */
export declare function pathList(raw: string | undefined): string[];
/**
 * Clamp a configured number into range, falling back when it is not finite.
 * @param raw - configured value.
 * @param fallback - default used when the value is missing or invalid.
 * @param min - lower bound.
 * @param max - upper bound.
 * @returns the bounded value.
 */
export declare function clampNumber(raw: number | undefined, fallback: number, min: number, max: number): number;
/**
 * The configured draft folder, falling back to the default when the value would
 * leave the project (absolute path or `..`).
 * @param configured - configured `draftDir`.
 * @returns a project-relative directory name.
 */
export declare function draftName(configured: string | undefined): string;
/**
 * Whether a configured `draftDir` was rejected because it is absolute or
 * escapes the project root, so the default `Temp/draft` is used instead.
 * @param configured - configured `draftDir`.
 * @returns whether the value fell back to the default.
 */
export declare function draftDirFellBack(configured: string | undefined): boolean;
//# sourceMappingURL=config.d.ts.map