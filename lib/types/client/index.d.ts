/**
 * The disk-guard settings page, browser half: registers the row's configuration
 * form on the Plugins page. The settings namespace is the row id the bundle's
 * patch declares, so the page exists exactly while that row is active.
 */
import type { Context as ClientContext } from '@deepseek-ai/cordis';
import { type DiskGuardLocaleKey } from './locales.ts';
export type { DiskGuardCardProps } from './DiskGuardCard.tsx';
export type { DiskGuardFormInjected, DiskGuardFormState, DiskGuardSettings } from './disk-guard-form.ts';
export type { DiskGuardLocaleKey } from './locales.ts';
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
    interface LocaleNamespaceMap {
        /** Disk guard settings page copy. */
        'settings.diskGuard': DiskGuardLocaleKey;
    }
}
/** Row id the bundle's patch declares; the settings namespace is the same id. */
export declare const ROW_ID = "disk-guard";
/** Key of the Plugins page's row-configuration slot entry. */
export declare const ROW_CONFIG_KEY = "@deepseek-ai/dsh-disk-guard#disk-guard";
/** Required services (cordis fiber inject). */
export declare const inject: string[];
/**
 * Mount the disk-guard row's settings page.
 * @param ctx - the browser plugin context.
 */
export declare function apply(ctx: ClientContext): void;
//# sourceMappingURL=index.d.ts.map