/** The disk-guard row page on the Plugins page: the write and delete rules and their limits. */
import { useId } from 'react'
import type { CSSProperties } from 'react'
import { SettingsForm, SettingsValueField, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SettingsFieldState } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type { DiskGuardFormInjected } from './disk-guard-form.ts'
import { formLabels, type DiskGuardLocaleKey } from './locales.ts'
import type { NS } from './locales.ts'

const rowStyle: CSSProperties = {
  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 24, padding: '12px 0',
}
const textStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }
const titleStyle: CSSProperties = {
  fontSize: 13, fontWeight: 500, lineHeight: 1.5, color: 'var(--dsw-alias-label-primary)',
}
const descriptionStyle: CSSProperties = {
  margin: 0, fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)',
}

/** Props the renderer binds for the disk-guard row page. */
export type DiskGuardCardProps =
  PropsRuntime<'plugins.row.config'>
  & PropsLocale<typeof NS>
  & InjectFace<DiskGuardFormInjected>

/** One boolean rule rendered as a switch row. */
function SwitchRow(props: {
  readonly field: string
  readonly value: SettingsFieldState
  readonly label: string
  readonly description: string
  readonly disabled: boolean
  readonly edit: (field: string, text: string) => void
}) {
  const id = useId()
  return (
    <div style={rowStyle}>
      <div style={textStyle}>
        <label style={titleStyle} htmlFor={id}>{props.label}</label>
        <p style={descriptionStyle}>{props.description}</p>
      </div>
      <Switch
        checked={props.value.text === 'true'}
        disabled={props.disabled}
        label={props.label}
        onChange={(next) => { props.edit(props.field, next ? 'true' : 'false') }}
      />
    </div>
  )
}

/** One staged text or number field rendered through the shared value control. */
function ValueRow(props: {
  readonly field: string
  readonly value: SettingsFieldState
  readonly label: string
  readonly hint: string
  readonly numeric: boolean
  readonly disabled: boolean
  readonly t: (key: DiskGuardLocaleKey) => string
  readonly edit: (field: string, text: string) => void
  readonly reset: (field: string) => void
}) {
  const id = useId()
  return (
    <SettingsValueField
      id={id}
      label={props.label}
      hint={props.hint}
      overriddenLabel={props.t('overridden')}
      resetLabel={props.t('reset')}
      invalidLabel={props.t('invalidNumber')}
      numeric={props.numeric}
      disabled={props.disabled}
      text={props.value.text}
      overridden={props.value.overridden}
      invalid={props.value.invalid}
      onEdit={(text) => { props.edit(props.field, text) }}
      onReset={() => { props.reset(props.field) }}
    />
  )
}

/**
 * Render the disk-guard row's configuration: four switches and the path, size,
 * and retention limits. The summary view names the page.
 * @param props - the Plugins page view, the staged form, and its actions.
 * @returns the row page's form, or the summary line.
 */
export function DiskGuardCard(props: DiskGuardCardProps) {
  const { t } = props
  const state = props.useDiskGuardForm(value => value)
  if (props.view === 'summary') return t('summary')
  const disabled = !state.writable || state.saving
  return (
    <SettingsForm labels={formLabels(t)} state={state} onSave={props.save} onDiscard={props.discard}>
      <SwitchRow field="guardWrite" value={state.guardWrite} label={t('guardWrite')} description={t('guardWriteHint')}
        disabled={disabled} edit={props.edit} />
      <SwitchRow field="guardShell" value={state.guardShell} label={t('guardShell')} description={t('guardShellHint')}
        disabled={disabled} edit={props.edit} />
      <SwitchRow field="guardDelete" value={state.guardDelete} label={t('guardDelete')} description={t('guardDeleteHint')}
        disabled={disabled} edit={props.edit} />
      <SwitchRow field="deleteAllowTemp" value={state.deleteAllowTemp} label={t('deleteAllowTemp')}
        description={t('deleteAllowTempHint')} disabled={disabled} edit={props.edit} />
      <ValueRow field="extraAllowed" value={state.extraAllowed} label={t('extraAllowed')} hint={t('extraAllowedHint')}
        numeric={false} disabled={disabled} t={t} edit={props.edit} reset={props.resetField} />
      <ValueRow field="deleteAllowRoots" value={state.deleteAllowRoots} label={t('deleteAllowRoots')}
        hint={t('deleteAllowRootsHint')} numeric={false} disabled={disabled} t={t} edit={props.edit} reset={props.resetField} />
      <ValueRow field="tempDir" value={state.tempDir} label={t('tempDir')} hint={t('tempDirHint')}
        numeric={false} disabled={disabled} t={t} edit={props.edit} reset={props.resetField} />
      <ValueRow field="draftDir" value={state.draftDir} label={t('draftDir')} hint={t('draftDirHint')}
        numeric={false} disabled={disabled} t={t} edit={props.edit} reset={props.resetField} />
      <ValueRow field="trashDir" value={state.trashDir} label={t('trashDir')} hint={t('trashDirHint')}
        numeric={false} disabled={disabled} t={t} edit={props.edit} reset={props.resetField} />
      <ValueRow field="healthEveryDays" value={state.healthEveryDays} label={t('healthEveryDays')}
        hint={t('healthEveryDaysHint')} numeric disabled={disabled} t={t} edit={props.edit} reset={props.resetField} />
      <ValueRow field="healthMinMB" value={state.healthMinMB} label={t('healthMinMB')} hint={t('healthMinMBHint')}
        numeric disabled={disabled} t={t} edit={props.edit} reset={props.resetField} />
      <ValueRow field="trashRetentionDays" value={state.trashRetentionDays} label={t('trashRetentionDays')}
        hint={t('trashRetentionDaysHint')} numeric disabled={disabled} t={t} edit={props.edit} reset={props.resetField} />
    </SettingsForm>
  )
}
