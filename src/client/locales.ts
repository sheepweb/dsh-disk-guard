/** Locale bundles for the disk-guard settings page. */

import type { SettingsFormLabels } from '@deepseek-ai/dsh-client-ui-primitives/client'

/** Dictionary namespace owned by this plugin. */
export const NS = 'settings.diskGuard'

/** Locale keys the page renders. */
export type DiskGuardLocaleKey =
  | 'title' | 'summary'
  | 'guardWrite' | 'guardWriteHint'
  | 'guardShell' | 'guardShellHint'
  | 'guardDelete' | 'guardDeleteHint'
  | 'deleteAllowTemp' | 'deleteAllowTempHint'
  | 'deleteAllowRoots' | 'deleteAllowRootsHint'
  | 'tempDir' | 'tempDirHint'
  | 'draftDir' | 'draftDirHint'
  | 'extraAllowed' | 'extraAllowedHint'
  | 'healthEveryDays' | 'healthEveryDaysHint'
  | 'healthMinMB' | 'healthMinMBHint'
  | 'trashDir' | 'trashDirHint'
  | 'trashRetentionDays' | 'trashRetentionDaysHint'
  | 'overridden' | 'reset' | 'readOnly' | 'unavailable'
  | 'save' | 'saving' | 'saveFailed' | 'invalidNumber'

/** English copy. */
export const en: Record<DiskGuardLocaleKey, string> = {
  title: 'Disk Guard',
  summary: 'Keep scratch files inside the project Temp and send deletions to the trash.',
  guardWrite: 'Block file-tool writes',
  guardWriteHint: 'Refuse writes outside the project root or into a junk directory.',
  guardShell: 'Block shell write targets',
  guardShellHint: 'Refuse obvious shell write destinations that leave the project.',
  guardDelete: 'Block direct deletions',
  guardDeleteHint: 'Refuse direct deletions outside the project Temp and the allowed roots.',
  deleteAllowTemp: 'Allow deletion inside the project Temp',
  deleteAllowTempHint: 'Let the model clear files inside the project Temp and the draft folder directly.',
  deleteAllowRoots: 'Extra roots for direct deletion',
  deleteAllowRootsHint: 'One absolute path per line, or separated by semicolons.',
  tempDir: 'Scratch directory name',
  tempDirHint: 'Relative to the project root; empty selects Temp.',
  draftDir: 'Draft folder',
  draftDirHint: 'Relative to the project root; empty selects <tempDir>/draft.',
  extraAllowed: 'Extra roots for writes',
  extraAllowedHint: 'One absolute path per line, or separated by semicolons.',
  healthEveryDays: 'Health checkup interval (days)',
  healthEveryDaysHint: 'Days between hidden-directory checkups, 1 to 365.',
  healthMinMB: 'Health size threshold (MB)',
  healthMinMBHint: 'Only directories at or above this size are reported.',
  trashDir: 'Fallback trash directory',
  trashDirHint: 'Empty selects $DSH_HOME/data/disk-guard/trash.',
  trashRetentionDays: 'Fallback trash retention (days)',
  trashRetentionDaysHint: 'Batches older than this are pruned by health; 0 keeps them forever.',
  overridden: 'Overridden',
  reset: 'Reset to default',
  readOnly: 'This deployment stores settings read-only.',
  unavailable: 'This plugin is not loaded, so it cannot be configured right now.',
  save: 'Save',
  saving: 'Saving…',
  saveFailed: 'The deployment did not accept these values; they were left for you to correct.',
  invalidNumber: 'Enter a number, or leave blank to use the default.',
}

/** Simplified Chinese copy. */
export const zh: Record<DiskGuardLocaleKey, string> = {
  title: '磁盘纪律',
  summary: '过程文件留在项目 Temp 内，删除一律先进回收站。',
  guardWrite: '拦截文件工具写入',
  guardWriteHint: '拒绝写到项目根之外或垃圾目录里的目标。',
  guardShell: '拦截命令写入目标',
  guardShellHint: '拒绝明显越出项目的 shell 写入目标。',
  guardDelete: '拦截直接删除',
  guardDeleteHint: '拒绝项目 Temp 与白名单之外的直接删除。',
  deleteAllowTemp: '允许在项目 Temp 内直接删除',
  deleteAllowTempHint: '允许模型直接清空项目 Temp 与草稿夹里的文件。',
  deleteAllowRoots: '额外允许直接删除的根',
  deleteAllowRootsHint: '每行一个绝对路径，或用分号分隔。',
  tempDir: '暂存目录名',
  tempDirHint: '相对项目根；留空用 Temp。',
  draftDir: '草稿夹',
  draftDirHint: '相对项目根；留空用 <tempDir>/draft。',
  extraAllowed: '额外允许写入的根',
  extraAllowedHint: '每行一个绝对路径，或用分号分隔。',
  healthEveryDays: '体检间隔（天）',
  healthEveryDaysHint: '两次隐藏目录体检之间的天数，1 到 365。',
  healthMinMB: '体检体积阈值（MB）',
  healthMinMBHint: '只报告不小于这个体积的目录。',
  trashDir: '兜底回收站目录',
  trashDirHint: '留空则用 $DSH_HOME/data/disk-guard/trash。',
  trashRetentionDays: '兜底回收站保留天数',
  trashRetentionDaysHint: '超过这个天数的批次由 health 清理；0 表示永久保留。',
  overridden: '已覆盖',
  reset: '恢复默认',
  readOnly: '本部署的设置为只读。',
  unavailable: '该插件当前未加载，暂时无法配置。',
  save: '保存',
  saving: '保存中…',
  saveFailed: '本部署没有接受这些值，已保留供你修改。',
  invalidNumber: '请填数字；留空表示使用默认值。',
}

/**
 * The form frame's copy, read from this page's dictionary.
 * @param t - the page's locale reader.
 * @returns the labels the shared settings form renders.
 */
export function formLabels(t: (key: DiskGuardLocaleKey) => string): SettingsFormLabels {
  return {
    unavailable: t('unavailable'),
    readOnly: t('readOnly'),
    saveFailed: t('saveFailed'),
    save: t('save'),
    saving: t('saving'),
  }
}
