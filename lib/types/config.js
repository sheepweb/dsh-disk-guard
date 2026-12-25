/**
 * Config value helpers shared by the tools and the interception pipeline.
 * @module @deepseek-ai/dsh-disk-guard/config
 */
import path from 'node:path';
import { DEFAULT_DRAFT_DIR } from "./paths.js";
/**
 * Read one Config field: a volatile reference from the Host loader, or the
 * plain value a direct `ctx.plugin` call passes in tests.
 * @param field - configured field.
 * @param fallback - default used when the field is absent or undefined.
 * @returns the current value.
 */
function readField(field, fallback) {
    if (field === undefined)
        return fallback;
    if (typeof field === 'object' && field !== null && typeof field.get === 'function') {
        const value = field.get();
        return value === undefined ? fallback : value;
    }
    return field;
}
/**
 * Resolve every Config field into plain values.
 * @param config - plugin config as `apply` received it.
 * @returns the resolved values.
 */
export function resolveConfig(config) {
    return {
        guardWrite: readField(config.guardWrite, true),
        guardShell: readField(config.guardShell, true),
        guardDelete: readField(config.guardDelete, true),
        deleteAllowTemp: readField(config.deleteAllowTemp, true),
        deleteAllowRoots: readField(config.deleteAllowRoots, ''),
        draftDir: readField(config.draftDir, DEFAULT_DRAFT_DIR),
        extraAllowed: readField(config.extraAllowed, ''),
        healthEveryDays: readField(config.healthEveryDays, 30),
        healthMinMB: readField(config.healthMinMB, 100),
        trashDir: readField(config.trashDir, ''),
        trashRetentionDays: readField(config.trashRetentionDays, 30),
    };
}
/**
 * Split a configured path list on newlines and semicolons.
 * @param raw - configured text.
 * @returns the trimmed, non-empty entries.
 */
export function pathList(raw) {
    if (raw === undefined || raw.trim() === '')
        return [];
    return raw.split(/[\r\n;]+/).map(item => item.trim()).filter(item => item !== '');
}
/**
 * Clamp a configured number into range, falling back when it is not finite.
 * @param raw - configured value.
 * @param fallback - default used when the value is missing or invalid.
 * @param min - lower bound.
 * @param max - upper bound.
 * @returns the bounded value.
 */
export function clampNumber(raw, fallback, min, max) {
    const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback;
    return Math.min(max, Math.max(min, value));
}
/**
 * The configured draft folder, falling back to the default when the value would
 * leave the project (absolute path or `..`).
 * @param configured - configured `draftDir`.
 * @returns a project-relative directory name.
 */
export function draftName(configured) {
    const rel = (configured ?? '').trim();
    if (rel === '')
        return DEFAULT_DRAFT_DIR;
    const normalized = path.normalize(rel);
    if (path.isAbsolute(normalized) || normalized === '..' || normalized.startsWith(`..${path.sep}`))
        return DEFAULT_DRAFT_DIR;
    return normalized;
}
/**
 * Whether a configured `draftDir` was rejected because it is absolute or
 * escapes the project root, so the default `Temp/draft` is used instead.
 * @param configured - configured `draftDir`.
 * @returns whether the value fell back to the default.
 */
export function draftDirFellBack(configured) {
    const rel = (configured ?? '').trim();
    if (rel === '')
        return false;
    const normalized = path.normalize(rel);
    return path.isAbsolute(normalized) || normalized === '..' || normalized.startsWith(`..${path.sep}`);
}
//# sourceMappingURL=config.js.map