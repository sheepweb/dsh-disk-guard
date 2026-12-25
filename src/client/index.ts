/**
 * The disk-guard settings page, browser half: registers the row's configuration
 * form on the Plugins page. The settings namespace is the row id the bundle's
 * patch declares, so the page exists exactly while that row is active.
 */

// Type-only: pulls the locale plugin's Context merge (ctx.locale).
import type {} from '@deepseek-ai/dsh-client-locale/client'
// Type-only: the ctx.configForms Context merge. Cross-plugin collaboration
// goes through the service, never a value import (client bundle purity gate).
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
// Type-only: the Plugins page's SlotMap merge (the 'plugins.row.config' entry).
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { Context as ClientContext } from '@deepseek-ai/cordis'
import { DiskGuardCard } from './DiskGuardCard.tsx'
import { DiskGuardForm } from './disk-guard-form.ts'
import { NS, en, zh, type DiskGuardLocaleKey } from './locales.ts'

export type { DiskGuardCardProps } from './DiskGuardCard.tsx'
export type { DiskGuardFormInjected, DiskGuardFormState, DiskGuardSettings } from './disk-guard-form.ts'
export type { DiskGuardLocaleKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Disk guard settings page copy. */
    'settings.diskGuard': DiskGuardLocaleKey
  }
}

/** Row id the bundle's patch declares; the settings namespace is the same id. */
export const ROW_ID = 'disk-guard'
/** Key of the Plugins page's row-configuration slot entry. */
export const ROW_CONFIG_KEY = `@deepseek-ai/dsh-disk-guard#${ROW_ID}`

/** Required services (cordis fiber inject). */
export const inject = ['slots', 'locale', 'configForms']

/**
 * Mount the disk-guard row's settings page.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'disk-guard: dictionaries')
  const form = new DiskGuardForm(ctx.configForms.get(ROW_ID))
  ctx.effect(() => () => { form.dispose() }, 'disk-guard: settings form')
  ctx.slots.inject('plugins.row.config', () => ctx.slots.register({
    name: 'plugins.row.config', key: ROW_CONFIG_KEY, locale: NS, inject: () => form.inject(),
  }, DiskGuardCard))
}
