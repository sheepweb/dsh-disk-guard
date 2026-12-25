window.__ModuleLoader__.load({id:`@deepseek-ai/dsh-disk-guard`,factory:require=>{var module={exports:{}};var exports=module.exports;
Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
let react_jsx_runtime = require("react/jsx-runtime");
let react = require("react");
let _deepseek_ai_dsh_client_ui_primitives_client = require("@deepseek-ai/dsh-client-ui-primitives/client");
// lib/types/client/locales.js
/** Locale bundles for the disk-guard settings page. */
/** Dictionary namespace owned by this plugin. */
const NS = "settings.diskGuard";
/** English copy. */
const en = {
	title: "Disk Guard",
	summary: "Keep scratch files inside the project Temp and send deletions to the trash.",
	guardWrite: "Block file-tool writes",
	guardWriteHint: "Refuse writes outside the project root or into a junk directory.",
	guardShell: "Block shell write targets",
	guardShellHint: "Refuse obvious shell write destinations that leave the project.",
	guardDelete: "Block direct deletions",
	guardDeleteHint: "Refuse direct deletions outside the project Temp and the allowed roots.",
	deleteAllowTemp: "Allow deletion inside the project Temp",
	deleteAllowTempHint: "Let the model clear files inside the project Temp and the draft folder directly.",
	deleteAllowRoots: "Extra roots for direct deletion",
	deleteAllowRootsHint: "One absolute path per line, or separated by semicolons.",
	tempDir: "Scratch directory name",
	tempDirHint: "Relative to the project root; empty selects Temp.",
	draftDir: "Draft folder",
	draftDirHint: "Relative to the project root; empty selects <tempDir>/draft.",
	extraAllowed: "Extra roots for writes",
	extraAllowedHint: "One absolute path per line, or separated by semicolons.",
	healthEveryDays: "Health checkup interval (days)",
	healthEveryDaysHint: "Days between hidden-directory checkups, 1 to 365.",
	healthMinMB: "Health size threshold (MB)",
	healthMinMBHint: "Only directories at or above this size are reported.",
	trashDir: "Fallback trash directory",
	trashDirHint: "Empty selects $DSH_HOME/data/disk-guard/trash.",
	trashRetentionDays: "Fallback trash retention (days)",
	trashRetentionDaysHint: "Batches older than this are pruned by health; 0 keeps them forever.",
	overridden: "Overridden",
	reset: "Reset to default",
	readOnly: "This deployment stores settings read-only.",
	unavailable: "This plugin is not loaded, so it cannot be configured right now.",
	save: "Save",
	saving: "Saving…",
	saveFailed: "The deployment did not accept these values; they were left for you to correct.",
	invalidNumber: "Enter a number, or leave blank to use the default."
};
/** Simplified Chinese copy. */
const zh = {
	title: "磁盘纪律",
	summary: "过程文件留在项目 Temp 内，删除一律先进回收站。",
	guardWrite: "拦截文件工具写入",
	guardWriteHint: "拒绝写到项目根之外或垃圾目录里的目标。",
	guardShell: "拦截命令写入目标",
	guardShellHint: "拒绝明显越出项目的 shell 写入目标。",
	guardDelete: "拦截直接删除",
	guardDeleteHint: "拒绝项目 Temp 与白名单之外的直接删除。",
	deleteAllowTemp: "允许在项目 Temp 内直接删除",
	deleteAllowTempHint: "允许模型直接清空项目 Temp 与草稿夹里的文件。",
	deleteAllowRoots: "额外允许直接删除的根",
	deleteAllowRootsHint: "每行一个绝对路径，或用分号分隔。",
	tempDir: "暂存目录名",
	tempDirHint: "相对项目根；留空用 Temp。",
	draftDir: "草稿夹",
	draftDirHint: "相对项目根；留空用 <tempDir>/draft。",
	extraAllowed: "额外允许写入的根",
	extraAllowedHint: "每行一个绝对路径，或用分号分隔。",
	healthEveryDays: "体检间隔（天）",
	healthEveryDaysHint: "两次隐藏目录体检之间的天数，1 到 365。",
	healthMinMB: "体检体积阈值（MB）",
	healthMinMBHint: "只报告不小于这个体积的目录。",
	trashDir: "兜底回收站目录",
	trashDirHint: "留空则用 $DSH_HOME/data/disk-guard/trash。",
	trashRetentionDays: "兜底回收站保留天数",
	trashRetentionDaysHint: "超过这个天数的批次由 health 清理；0 表示永久保留。",
	overridden: "已覆盖",
	reset: "恢复默认",
	readOnly: "本部署的设置为只读。",
	unavailable: "该插件当前未加载，暂时无法配置。",
	save: "保存",
	saving: "保存中…",
	saveFailed: "本部署没有接受这些值，已保留供你修改。",
	invalidNumber: "请填数字；留空表示使用默认值。"
};
/**
* The form frame's copy, read from this page's dictionary.
* @param t - the page's locale reader.
* @returns the labels the shared settings form renders.
*/
function formLabels(t) {
	return {
		unavailable: t("unavailable"),
		readOnly: t("readOnly"),
		saveFailed: t("saveFailed"),
		save: t("save"),
		saving: t("saving")
	};
}
// lib/types/client/DiskGuardCard.js
/** The disk-guard row page on the Plugins page: the write and delete rules and their limits. */
const rowStyle = {
	display: "flex",
	alignItems: "center",
	justifyContent: "space-between",
	gap: 24,
	padding: "12px 0"
};
const textStyle = {
	display: "flex",
	flexDirection: "column",
	gap: 4,
	minWidth: 0
};
const titleStyle = {
	fontSize: 13,
	fontWeight: 500,
	lineHeight: 1.5,
	color: "var(--dsw-alias-label-primary)"
};
const descriptionStyle = {
	margin: 0,
	fontSize: 12,
	lineHeight: "18px",
	color: "var(--dsw-alias-label-secondary)"
};
/** One boolean rule rendered as a switch row. */
function SwitchRow(props) {
	const id = (0, react.useId)();
	return (0, react_jsx_runtime.jsxs)("div", {
		style: rowStyle,
		children: [(0, react_jsx_runtime.jsxs)("div", {
			style: textStyle,
			children: [(0, react_jsx_runtime.jsx)("label", {
				style: titleStyle,
				htmlFor: id,
				children: props.label
			}), (0, react_jsx_runtime.jsx)("p", {
				style: descriptionStyle,
				children: props.description
			})]
		}), (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives_client.Switch, {
			checked: props.value.text === "true",
			disabled: props.disabled,
			label: props.label,
			onChange: (next) => {
				props.edit(props.field, next ? "true" : "false");
			}
		})]
	});
}
/** One staged text or number field rendered through the shared value control. */
function ValueRow(props) {
	const id = (0, react.useId)();
	return (0, react_jsx_runtime.jsx)(_deepseek_ai_dsh_client_ui_primitives_client.SettingsValueField, {
		id,
		label: props.label,
		hint: props.hint,
		overriddenLabel: props.t("overridden"),
		resetLabel: props.t("reset"),
		invalidLabel: props.t("invalidNumber"),
		numeric: props.numeric,
		disabled: props.disabled,
		text: props.value.text,
		overridden: props.value.overridden,
		invalid: props.value.invalid,
		onEdit: (text) => {
			props.edit(props.field, text);
		},
		onReset: () => {
			props.reset(props.field);
		}
	});
}
/**
* Render the disk-guard row's configuration: four switches and the path, size,
* and retention limits. The summary view names the page.
* @param props - the Plugins page view, the staged form, and its actions.
* @returns the row page's form, or the summary line.
*/
function DiskGuardCard(props) {
	const { t } = props;
	const state = props.useDiskGuardForm((value) => value);
	if (props.view === "summary") return t("summary");
	const disabled = !state.writable || state.saving;
	return (0, react_jsx_runtime.jsxs)(_deepseek_ai_dsh_client_ui_primitives_client.SettingsForm, {
		labels: formLabels(t),
		state,
		onSave: props.save,
		onDiscard: props.discard,
		children: [
			(0, react_jsx_runtime.jsx)(SwitchRow, {
				field: "guardWrite",
				value: state.guardWrite,
				label: t("guardWrite"),
				description: t("guardWriteHint"),
				disabled,
				edit: props.edit
			}),
			(0, react_jsx_runtime.jsx)(SwitchRow, {
				field: "guardShell",
				value: state.guardShell,
				label: t("guardShell"),
				description: t("guardShellHint"),
				disabled,
				edit: props.edit
			}),
			(0, react_jsx_runtime.jsx)(SwitchRow, {
				field: "guardDelete",
				value: state.guardDelete,
				label: t("guardDelete"),
				description: t("guardDeleteHint"),
				disabled,
				edit: props.edit
			}),
			(0, react_jsx_runtime.jsx)(SwitchRow, {
				field: "deleteAllowTemp",
				value: state.deleteAllowTemp,
				label: t("deleteAllowTemp"),
				description: t("deleteAllowTempHint"),
				disabled,
				edit: props.edit
			}),
			(0, react_jsx_runtime.jsx)(ValueRow, {
				field: "extraAllowed",
				value: state.extraAllowed,
				label: t("extraAllowed"),
				hint: t("extraAllowedHint"),
				numeric: false,
				disabled,
				t,
				edit: props.edit,
				reset: props.resetField
			}),
			(0, react_jsx_runtime.jsx)(ValueRow, {
				field: "deleteAllowRoots",
				value: state.deleteAllowRoots,
				label: t("deleteAllowRoots"),
				hint: t("deleteAllowRootsHint"),
				numeric: false,
				disabled,
				t,
				edit: props.edit,
				reset: props.resetField
			}),
			(0, react_jsx_runtime.jsx)(ValueRow, {
				field: "tempDir",
				value: state.tempDir,
				label: t("tempDir"),
				hint: t("tempDirHint"),
				numeric: false,
				disabled,
				t,
				edit: props.edit,
				reset: props.resetField
			}),
			(0, react_jsx_runtime.jsx)(ValueRow, {
				field: "draftDir",
				value: state.draftDir,
				label: t("draftDir"),
				hint: t("draftDirHint"),
				numeric: false,
				disabled,
				t,
				edit: props.edit,
				reset: props.resetField
			}),
			(0, react_jsx_runtime.jsx)(ValueRow, {
				field: "trashDir",
				value: state.trashDir,
				label: t("trashDir"),
				hint: t("trashDirHint"),
				numeric: false,
				disabled,
				t,
				edit: props.edit,
				reset: props.resetField
			}),
			(0, react_jsx_runtime.jsx)(ValueRow, {
				field: "healthEveryDays",
				value: state.healthEveryDays,
				label: t("healthEveryDays"),
				hint: t("healthEveryDaysHint"),
				numeric: true,
				disabled,
				t,
				edit: props.edit,
				reset: props.resetField
			}),
			(0, react_jsx_runtime.jsx)(ValueRow, {
				field: "healthMinMB",
				value: state.healthMinMB,
				label: t("healthMinMB"),
				hint: t("healthMinMBHint"),
				numeric: true,
				disabled,
				t,
				edit: props.edit,
				reset: props.resetField
			}),
			(0, react_jsx_runtime.jsx)(ValueRow, {
				field: "trashRetentionDays",
				value: state.trashRetentionDays,
				label: t("trashRetentionDays"),
				hint: t("trashRetentionDaysHint"),
				numeric: true,
				disabled,
				t,
				edit: props.edit,
				reset: props.resetField
			})
		]
	});
}
// lib/types/client/disk-guard-form.js
/** Staged disk-guard row settings using the shared Plugins form model. */
/**
* A switch field: the draft text is `true` or `false`.
* @param field - field name inside the namespace section.
* @returns the field's conversion spec.
*/
function settingsBooleanField(field) {
	return {
		field,
		format: (value) => value === true ? "true" : "false",
		parse: (text) => text === "true" ? {
			kind: "set",
			value: true
		} : text === "false" ? {
			kind: "set",
			value: false
		} : void 0
	};
}
/** Stages every disk-guard field until the reader saves the form. */
var DiskGuardForm = class {
	form;
	state;
	/** @param scope - Host-backed configuration form of the disk-guard row. */
	constructor(scope) {
		this.form = new _deepseek_ai_dsh_client_ui_primitives_client.SettingsFormModel(scope, [
			settingsBooleanField("guardWrite"),
			settingsBooleanField("guardShell"),
			settingsBooleanField("guardDelete"),
			settingsBooleanField("deleteAllowTemp"),
			(0, _deepseek_ai_dsh_client_ui_primitives_client.settingsTextField)("deleteAllowRoots"),
			(0, _deepseek_ai_dsh_client_ui_primitives_client.settingsTextField)("draftDir"),
			(0, _deepseek_ai_dsh_client_ui_primitives_client.settingsTextField)("tempDir"),
			(0, _deepseek_ai_dsh_client_ui_primitives_client.settingsTextField)("extraAllowed"),
			(0, _deepseek_ai_dsh_client_ui_primitives_client.settingsNumberField)("healthEveryDays"),
			(0, _deepseek_ai_dsh_client_ui_primitives_client.settingsNumberField)("healthMinMB"),
			(0, _deepseek_ai_dsh_client_ui_primitives_client.settingsTextField)("trashDir"),
			(0, _deepseek_ai_dsh_client_ui_primitives_client.settingsNumberField)("trashRetentionDays")
		]);
		this.state = this.form.bind(() => ({
			...this.form.shell(),
			guardWrite: this.form.field("guardWrite"),
			guardShell: this.form.field("guardShell"),
			guardDelete: this.form.field("guardDelete"),
			deleteAllowTemp: this.form.field("deleteAllowTemp"),
			deleteAllowRoots: this.form.field("deleteAllowRoots"),
			draftDir: this.form.field("draftDir"),
			tempDir: this.form.field("tempDir"),
			extraAllowed: this.form.field("extraAllowed"),
			healthEveryDays: this.form.field("healthEveryDays"),
			healthMinMB: this.form.field("healthMinMB"),
			trashDir: this.form.field("trashDir"),
			trashRetentionDays: this.form.field("trashRetentionDays")
		}));
	}
	/**
	* Build the registration face for the row page.
	* @returns draft observable and shared edit/save actions.
	*/
	inject() {
		return {
			hooks: { diskGuardForm: this.state },
			...this.form.actions()
		};
	}
	/** Release the accepted-value subscription. */
	dispose() {
		this.form.dispose();
	}
};
// lib/types/client/index.js
/**
* The disk-guard settings page, browser half: registers the row's configuration
* form on the Plugins page. The settings namespace is the row id the bundle's
* patch declares, so the page exists exactly while that row is active.
*/
/** Row id the bundle's patch declares; the settings namespace is the same id. */
const ROW_ID = "disk-guard";
/** Key of the Plugins page's row-configuration slot entry. */
const ROW_CONFIG_KEY = `@deepseek-ai/dsh-disk-guard#${ROW_ID}`;
/** Required services (cordis fiber inject). */
const inject = [
	"slots",
	"locale",
	"configForms"
];
/**
* Mount the disk-guard row's settings page.
* @param ctx - the browser plugin context.
*/
function apply(ctx) {
	ctx.effect(() => ctx.locale.register(NS, {
		zh,
		en
	}), "disk-guard: dictionaries");
	const form = new DiskGuardForm(ctx.configForms.get(ROW_ID));
	ctx.effect(() => () => {
		form.dispose();
	}, "disk-guard: settings form");
	ctx.slots.inject("plugins.row.config", () => ctx.slots.register({
		name: "plugins.row.config",
		key: ROW_CONFIG_KEY,
		locale: NS,
		inject: () => form.inject()
	}, DiskGuardCard));
}
exports.ROW_CONFIG_KEY = ROW_CONFIG_KEY;
exports.ROW_ID = ROW_ID;
exports.apply = apply;
exports.inject = inject;

return module.exports}});
