/** Locale bundles for the disk-guard settings page. */
import type { SettingsFormLabels } from '@deepseek-ai/dsh-client-ui-primitives/client';
/** Dictionary namespace owned by this plugin. */
export declare const NS = "settings.diskGuard";
/** Locale keys the page renders. */
export type DiskGuardLocaleKey = 'title' | 'summary' | 'guardWrite' | 'guardWriteHint' | 'guardShell' | 'guardShellHint' | 'guardDelete' | 'guardDeleteHint' | 'deleteAllowTemp' | 'deleteAllowTempHint' | 'deleteAllowRoots' | 'deleteAllowRootsHint' | 'tempDir' | 'tempDirHint' | 'draftDir' | 'draftDirHint' | 'extraAllowed' | 'extraAllowedHint' | 'healthEveryDays' | 'healthEveryDaysHint' | 'healthMinMB' | 'healthMinMBHint' | 'trashDir' | 'trashDirHint' | 'trashRetentionDays' | 'trashRetentionDaysHint' | 'overridden' | 'reset' | 'readOnly' | 'unavailable' | 'save' | 'saving' | 'saveFailed' | 'invalidNumber';
/** English copy. */
export declare const en: Record<DiskGuardLocaleKey, string>;
/** Simplified Chinese copy. */
export declare const zh: Record<DiskGuardLocaleKey, string>;
/**
 * The form frame's copy, read from this page's dictionary.
 * @param t - the page's locale reader.
 * @returns the labels the shared settings form renders.
 */
export declare function formLabels(t: (key: DiskGuardLocaleKey) => string): SettingsFormLabels;
//# sourceMappingURL=locales.d.ts.map