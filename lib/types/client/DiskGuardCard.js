import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
/** The disk-guard row page on the Plugins page: the write and delete rules and their limits. */
import { useId } from 'react';
import { SettingsForm, SettingsValueField, Switch } from '@deepseek-ai/dsh-client-ui-primitives/client';
import { formLabels } from "./locales.js";
const rowStyle = {
    display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 24, padding: '12px 0',
};
const textStyle = { display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 };
const titleStyle = {
    fontSize: 13, fontWeight: 500, lineHeight: 1.5, color: 'var(--dsw-alias-label-primary)',
};
const descriptionStyle = {
    margin: 0, fontSize: 12, lineHeight: '18px', color: 'var(--dsw-alias-label-secondary)',
};
/** One boolean rule rendered as a switch row. */
function SwitchRow(props) {
    const id = useId();
    return (_jsxs("div", { style: rowStyle, children: [_jsxs("div", { style: textStyle, children: [_jsx("label", { style: titleStyle, htmlFor: id, children: props.label }), _jsx("p", { style: descriptionStyle, children: props.description })] }), _jsx(Switch, { checked: props.value.text === 'true', disabled: props.disabled, label: props.label, onChange: (next) => { props.edit(props.field, next ? 'true' : 'false'); } })] }));
}
/** One staged text or number field rendered through the shared value control. */
function ValueRow(props) {
    const id = useId();
    return (_jsx(SettingsValueField, { id: id, label: props.label, hint: props.hint, overriddenLabel: props.t('overridden'), resetLabel: props.t('reset'), invalidLabel: props.t('invalidNumber'), numeric: props.numeric, disabled: props.disabled, text: props.value.text, overridden: props.value.overridden, invalid: props.value.invalid, onEdit: (text) => { props.edit(props.field, text); }, onReset: () => { props.reset(props.field); } }));
}
/**
 * Render the disk-guard row's configuration: four switches and the path, size,
 * and retention limits. The summary view names the page.
 * @param props - the Plugins page view, the staged form, and its actions.
 * @returns the row page's form, or the summary line.
 */
export function DiskGuardCard(props) {
    const { t } = props;
    const state = props.useDiskGuardForm(value => value);
    if (props.view === 'summary')
        return t('summary');
    const disabled = !state.writable || state.saving;
    return (_jsxs(SettingsForm, { labels: formLabels(t), state: state, onSave: props.save, onDiscard: props.discard, children: [_jsx(SwitchRow, { field: "guardWrite", value: state.guardWrite, label: t('guardWrite'), description: t('guardWriteHint'), disabled: disabled, edit: props.edit }), _jsx(SwitchRow, { field: "guardShell", value: state.guardShell, label: t('guardShell'), description: t('guardShellHint'), disabled: disabled, edit: props.edit }), _jsx(SwitchRow, { field: "guardDelete", value: state.guardDelete, label: t('guardDelete'), description: t('guardDeleteHint'), disabled: disabled, edit: props.edit }), _jsx(SwitchRow, { field: "deleteAllowTemp", value: state.deleteAllowTemp, label: t('deleteAllowTemp'), description: t('deleteAllowTempHint'), disabled: disabled, edit: props.edit }), _jsx(ValueRow, { field: "extraAllowed", value: state.extraAllowed, label: t('extraAllowed'), hint: t('extraAllowedHint'), numeric: false, disabled: disabled, t: t, edit: props.edit, reset: props.resetField }), _jsx(ValueRow, { field: "deleteAllowRoots", value: state.deleteAllowRoots, label: t('deleteAllowRoots'), hint: t('deleteAllowRootsHint'), numeric: false, disabled: disabled, t: t, edit: props.edit, reset: props.resetField }), _jsx(ValueRow, { field: "tempDir", value: state.tempDir, label: t('tempDir'), hint: t('tempDirHint'), numeric: false, disabled: disabled, t: t, edit: props.edit, reset: props.resetField }), _jsx(ValueRow, { field: "draftDir", value: state.draftDir, label: t('draftDir'), hint: t('draftDirHint'), numeric: false, disabled: disabled, t: t, edit: props.edit, reset: props.resetField }), _jsx(ValueRow, { field: "trashDir", value: state.trashDir, label: t('trashDir'), hint: t('trashDirHint'), numeric: false, disabled: disabled, t: t, edit: props.edit, reset: props.resetField }), _jsx(ValueRow, { field: "healthEveryDays", value: state.healthEveryDays, label: t('healthEveryDays'), hint: t('healthEveryDaysHint'), numeric: true, disabled: disabled, t: t, edit: props.edit, reset: props.resetField }), _jsx(ValueRow, { field: "healthMinMB", value: state.healthMinMB, label: t('healthMinMB'), hint: t('healthMinMBHint'), numeric: true, disabled: disabled, t: t, edit: props.edit, reset: props.resetField }), _jsx(ValueRow, { field: "trashRetentionDays", value: state.trashRetentionDays, label: t('trashRetentionDays'), hint: t('trashRetentionDaysHint'), numeric: true, disabled: disabled, t: t, edit: props.edit, reset: props.resetField })] }));
}
//# sourceMappingURL=DiskGuardCard.js.map