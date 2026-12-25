/** Staged disk-guard row settings using the shared Plugins form model. */
import {
  SettingsFormModel,
  settingsNumberField,
  settingsTextField,
  type SettingsFieldSpec,
  type SettingsFieldState,
  type SettingsFormActions,
  type SettingsFormScope,
  type SettingsFormShell,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SnapshotStore } from '@deepseek-ai/dsh-client-store'

/** The volatile fields of the disk-guard row's Config. */
export interface DiskGuardSettings {
  guardWrite?: boolean
  guardShell?: boolean
  guardDelete?: boolean
  deleteAllowTemp?: boolean
  deleteAllowRoots?: string
  draftDir?: string
  tempDir?: string
  extraAllowed?: string
  healthEveryDays?: number
  healthMinMB?: number
  trashDir?: string
  trashRetentionDays?: number
}

/** Current drafts and the shared form status. */
export interface DiskGuardFormState extends SettingsFormShell {
  guardWrite: SettingsFieldState
  guardShell: SettingsFieldState
  guardDelete: SettingsFieldState
  deleteAllowTemp: SettingsFieldState
  deleteAllowRoots: SettingsFieldState
  draftDir: SettingsFieldState
  tempDir: SettingsFieldState
  extraAllowed: SettingsFieldState
  healthEveryDays: SettingsFieldState
  healthMinMB: SettingsFieldState
  trashDir: SettingsFieldState
  trashRetentionDays: SettingsFieldState
}

/** Registration-side form observable and edit callbacks. */
export interface DiskGuardFormInjected extends SettingsFormActions {
  hooks: { diskGuardForm: SnapshotStore<DiskGuardFormState> }
}

/**
 * A switch field: the draft text is `true` or `false`.
 * @param field - field name inside the namespace section.
 * @returns the field's conversion spec.
 */
function settingsBooleanField(field: string): SettingsFieldSpec {
  return {
    field,
    format: value => value === true ? 'true' : 'false',
    parse: text => text === 'true'
      ? { kind: 'set', value: true }
      : text === 'false' ? { kind: 'set', value: false } : undefined,
  }
}

/** Stages every disk-guard field until the reader saves the form. */
export class DiskGuardForm {
  private readonly form: SettingsFormModel<DiskGuardSettings>
  private readonly state: SnapshotStore<DiskGuardFormState>

  /** @param scope - Host-backed configuration form of the disk-guard row. */
  constructor(scope: SettingsFormScope<DiskGuardSettings>) {
    this.form = new SettingsFormModel(scope, [
      settingsBooleanField('guardWrite'),
      settingsBooleanField('guardShell'),
      settingsBooleanField('guardDelete'),
      settingsBooleanField('deleteAllowTemp'),
      settingsTextField('deleteAllowRoots'),
      settingsTextField('draftDir'),
      settingsTextField('tempDir'),
      settingsTextField('extraAllowed'),
      settingsNumberField('healthEveryDays'),
      settingsNumberField('healthMinMB'),
      settingsTextField('trashDir'),
      settingsNumberField('trashRetentionDays'),
    ])
    this.state = this.form.bind(() => ({
      ...this.form.shell(),
      guardWrite: this.form.field('guardWrite'),
      guardShell: this.form.field('guardShell'),
      guardDelete: this.form.field('guardDelete'),
      deleteAllowTemp: this.form.field('deleteAllowTemp'),
      deleteAllowRoots: this.form.field('deleteAllowRoots'),
      draftDir: this.form.field('draftDir'),
      tempDir: this.form.field('tempDir'),
      extraAllowed: this.form.field('extraAllowed'),
      healthEveryDays: this.form.field('healthEveryDays'),
      healthMinMB: this.form.field('healthMinMB'),
      trashDir: this.form.field('trashDir'),
      trashRetentionDays: this.form.field('trashRetentionDays'),
    }))
  }

  /**
   * Build the registration face for the row page.
   * @returns draft observable and shared edit/save actions.
   */
  inject(): DiskGuardFormInjected {
    return { hooks: { diskGuardForm: this.state }, ...this.form.actions() }
  }

  /** Release the accepted-value subscription. */
  dispose(): void {
    this.form.dispose()
  }
}
