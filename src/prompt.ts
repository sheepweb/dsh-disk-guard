/**
 * The two prompt contributions of the plugin: the stable rule section and the
 * per-session runtime context with the project paths and the checkup status.
 * @module @deepseek-ai/dsh-disk-guard/prompt
 */

/** Stable name of the rule section. */
export const RULES_SECTION_NAME = 'disk-guard:rules'
/** Stable name of the project-path context. */
export const PATHS_CONTEXT_NAME = 'disk-guard:paths'
/**
 * Section order: after the tool guidance (`TOOLS_SDK`, 5000) and before the
 * deliverable references (9000), so disk rules read with the other tool policy.
 */
export const RULES_SECTION_ORDER = 5200
/** Context order: after the harness-supplied context positions (220). */
export const PATHS_CONTEXT_ORDER = 300

/** Replacement notice shown when the rule section text changes. */
export const RULES_REPLACEMENT = 'The disk-guard rules below replace the earlier disk-guard rule section.'
/** Retirement notice shown when the plugin unloads. */
export const RULES_RETIREMENT = 'The disk-guard plugin was unloaded; its disk hygiene rules no longer apply.'

/**
 * Build the merged rules text: the five disk rules from the old disk-diet
 * plugin and the project junk-file discipline from the old file guard.
 * @param healthEveryDays - configured checkup interval in days.
 * @param tempDir - scratch directory name relative to the project root.
 * @returns the section text.
 */
export function rulesText(healthEveryDays: number, tempDir: string = 'Temp'): string {
  return [
    '[Disk guard] 硬盘纪律（插件 disk-guard 每轮注入，优先于默认习惯）',
    '1. 工具包只装一份：能公用的依赖 / 缓存只留一份，放固定位置，所有项目调用同一份，不要每个项目重装一遍。查重先用 deps。',
    '2. 干完活必须验收收尾：确认成果没问题后，把本轮的过程文件清掉。用 sweep 先列清单给用户看，用户点头后 apply=true 并在 paths 里点名要清的路径。',
    `3. 开工前先建草稿文件夹：过程文件（临时脚本、测试截图、转储、半成品、日志）只写 <project>/${tempDir}/draft，不要和正式文件混在一起。用 draft_dir 拿路径并建目录。`,
    `4. 每 ${healthEveryDays} 天给隐藏文件夹体检一次：用 health 列清单交用户人工确认，不要自己删应用数据。`,
    '5. 删除一律先进回收站：不要用 rm / del / Remove-Item / git clean 直接删，改用 trash。只有草稿夹里的过程文件可以直接清空。',
    '',
    '[Disk guard] 项目垃圾文件纪律',
    `- 垃圾只待在当前项目的 ${tempDir}：测试、临时、草稿、日志、缓存、转储、截图产物只写 <project>/${tempDir}/{tests,scripts,cache,out}。`,
    '- 禁止写：桌面、下载、文档、图片、音乐、视频、系统临时目录（%TEMP%、/tmp、/var/tmp、%LOCALAPPDATA%\\Temp）、Windows、Program Files、ProgramData、/usr、/etc、/opt、/Applications、DSH 主目录（$DSH_HOME，缺省 ~/.dsh-uncensored）的 logs / cache / state / backup。',
    '- 项目不在系统盘时，不要往系统盘写任何项目产物；正式源码留在项目树里，不要塞进 Temp。',
    `- 写盘前用 check_path 判断路径；allowed=false 必须换到 <project>/${tempDir}/{tests,scripts,cache,out}，不要原样重试。`,
    '- 跑会读 TMP/TEMP/缓存变量的工具前，先取 temp_env，并在该 shell 里应用。',
    '- 用户本轮明确点名的绝对路径可以写；桌面、下载、文档和系统临时目录仍然不行。完整规则见 skill `disk-guard`。',
  ].join('\n')
}

/** Per-session facts the path context renders. */
export interface PathsContextInput {
  /** Absolute project root of the session, or null when no session is attached. */
  projectRoot: string | null
  /** Absolute project Temp directory. */
  temp: string | null
  /** Absolute draft folder. */
  draft: string | null
  /** Checkup status when a health runs before and the interval elapsed. */
  checkup: { days: number; everyDays: number } | null
  /** Warning line when the configured draftDir was rejected and fell back. */
  draftWarning?: string | null
}

/**
 * Render the runtime context that names the project paths and, when due, asks
 * the model to remind the user about the health checkup.
 * @param input - per-session facts.
 * @returns the context text, or an empty string when no session is attached.
 */
export function pathsContextText(input: PathsContextInput): string {
  if (input.projectRoot === null) return ''
  const lines = [
    '[Disk guard] 当前项目路径',
    `projectRoot: ${input.projectRoot}`,
    `temp: ${input.temp ?? '<project>/Temp'}（一次性文件放这里：tests / scripts / cache / out）`,
    `draft: ${input.draft ?? '<project>/Temp/draft'}`,
  ]
  if (input.draftWarning !== undefined && input.draftWarning !== null && input.draftWarning !== '') {
    lines.push(`配置警告: ${input.draftWarning}`)
  }
  if (input.checkup !== null) {
    lines.push(
      `体检提醒: 距上次体检已 ${input.checkup.days} 天，超过设定的 ${input.checkup.everyDays} 天。在合适的时候提醒用户做一次隐藏目录体检（用 health 工具列清单，交用户确认后再清理）。`,
    )
  }
  return lines.join('\n')
}
