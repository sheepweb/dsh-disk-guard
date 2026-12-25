/**
 * The disk-guard settings page, browser half: registers the row's configuration
 * form on the Plugins page. The settings namespace is the row id the bundle's
 * patch declares, so the page exists exactly while that row is active.
 */
import { DiskGuardCard } from "./DiskGuardCard.js";
import { DiskGuardForm } from "./disk-guard-form.js";
import { NS, en, zh } from "./locales.js";
/** Row id the bundle's patch declares; the settings namespace is the same id. */
export const ROW_ID = 'disk-guard';
/** Key of the Plugins page's row-configuration slot entry. */
export const ROW_CONFIG_KEY = `@deepseek-ai/dsh-disk-guard#${ROW_ID}`;
/** Required services (cordis fiber inject). */
export const inject = ['slots', 'locale', 'configForms'];
/**
 * Mount the disk-guard row's settings page.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx) {
    ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'disk-guard: dictionaries');
    const form = new DiskGuardForm(ctx.configForms.get(ROW_ID));
    ctx.effect(() => () => { form.dispose(); }, 'disk-guard: settings form');
    ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
        name: 'plugins.row.config', key: ROW_CONFIG_KEY, locale: NS, inject: () => form.inject(),
    }, DiskGuardCard));
}
//# sourceMappingURL=index.js.map