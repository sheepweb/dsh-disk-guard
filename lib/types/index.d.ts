/**
 * Disk guard: one plugin that carries the five disk rules and the project
 * junk-file discipline of the former EnsoCode plugins `enso.diskdiet` and
 * `enso.fileguard`. It registers nine tools, a prompt rule section with a
 * per-session path context, a `tools/pre-execute` write/delete guard, and the
 * `disk-guard` skill. Opt-in bundle; every default lives in the Config schema.
 * @module @deepseek-ai/dsh-disk-guard
 */
import type { Context, Volatile } from '@deepseek-ai/cordis';
import z from '@deepseek-ai/schemastery';
/** Cordis plugin name. */
export declare const name = "disk-guard";
/** Services the plugin needs: the tool registry, the prompt, and the session directory. */
export declare const inject: string[];
/**
 * Plugin configuration. Every field is optional; the schema supplies the default.
 */
export interface Config {
    /** Reject file-tool writes whose target is outside the project or inside a junk directory (default true). */
    guardWrite?: Volatile<boolean>;
    /** Reject shell commands whose obvious write targets leave the project (default true). */
    guardShell?: Volatile<boolean>;
    /** Reject direct deletions outside the project Temp, the draft folder, and deleteAllowRoots (default true). */
    guardDelete?: Volatile<boolean>;
    /** Allow direct deletion inside the project Temp and draft folder (default true). */
    deleteAllowTemp?: Volatile<boolean>;
    /** Extra roots where direct deletion is allowed: one absolute path per line, or separated by semicolons. */
    deleteAllowRoots?: Volatile<string>;
    /** Draft folder relative to the project root (default `<tempDir>/draft`). */
    draftDir?: Volatile<string>;
    /** Scratch directory name relative to the project root (default `Temp`). */
    tempDir?: Volatile<string>;
    /** Extra roots where writes are allowed: one absolute path per line, or separated by semicolons. */
    extraAllowed?: Volatile<string>;
    /** Health checkup interval in days (1–365, default 30). */
    healthEveryDays?: Volatile<number>;
    /** Minimum directory size the health check reports, in MB (default 100). */
    healthMinMB?: Volatile<number>;
    /** Fallback trash directory used when the platform trash is unavailable; empty selects `$DSH_HOME/data/disk-guard/trash`. */
    trashDir?: Volatile<string>;
    /** Days a fallback-trash batch is kept before a health run removes it; 0 keeps batches forever (default 30). */
    trashRetentionDays?: Volatile<number>;
}
/** Input shape of {@link Config}: the plain values a profile patch writes. */
export interface ConfigInput {
    guardWrite?: boolean;
    guardShell?: boolean;
    guardDelete?: boolean;
    deleteAllowTemp?: boolean;
    deleteAllowRoots?: string;
    draftDir?: string;
    tempDir?: string;
    extraAllowed?: string;
    healthEveryDays?: number;
    healthMinMB?: number;
    trashDir?: string;
    trashRetentionDays?: number;
}
/** Schemastery schema for {@link Config}; volatile fields are live settings. */
export declare const Config: z<ConfigInput, Config>;
/**
 * Mount the disk guard: tools, interception, prompt contributions, and the skill.
 * @param ctx - plugin context.
 * @param config - validated plugin config.
 */
export declare function apply(ctx: Context, config: Config): void;
//# sourceMappingURL=index.d.ts.map