/**
 * The merged `disk-guard` skill: the five disk rules and the project junk-file
 * discipline in one document, registered in memory with `ctx.skills.register()`.
 * @module @deepseek-ai/dsh-disk-guard/skills
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-skill'

/** Kebab-case name the skill is addressed by. */
export const SKILL_NAME = 'disk-guard'

/** Routing description shown in the skill catalog. */
export const SKILL_DESCRIPTION =
  '硬盘纪律：过程文件只写当前项目的 Temp，越界写入会被拒绝，删除一律先进回收站；取草稿夹、收尾清理、隐藏目录体检、依赖只装一份。'

/** Complete skill body. */
export const SKILL_CONTENT: string = [
  '# 磁盘纪律（disk-guard）',
  '',
  '防止 AI 干活时把过程垃圾堆到系统盘、桌面和下载，也防止一抖手把文件永久删掉。插件强制约束行为：越界写入与直接删除会被宿主拒绝，不是建议。',
  '',
  '工具：',
  '',
  '- `project_root` — 解析当前会话的项目根与暂存目录布局（目录名缺省 `Temp`，可用配置 `tempDir` 改）；也可传 `root` 覆盖。',
  '- `tmp_layout` — 推荐的 `<project>/<tempDir>/{tests,scripts,cache,out}`（缺省 `Temp`），不创建文件。',
  '- `check_path` — 判断一次写入是否允许，看 `allowed`（`ok` 只表示分类成功）。',
  '- `temp_env` — 把 TMP / TEMP 与各类缓存关进项目 Temp 的环境变量脚本（powershell / cmd / bash / json）。',
  '- `draft_dir` — 取/建当前项目的草稿夹（缺省 `<project>/<tempDir>/draft`）。',
  '- `sweep` — 收尾清理：列过程文件；用户看过清单后 `apply=true` 加 `paths` 点名，才移入回收站。',
  '- `trash` — 移入系统回收站（可还原），代替 `rm` / `del` / `Remove-Item` / `git clean`。',
  '- `health` — 隐藏目录体检，只出清单，交用户人工确认。',
  '- `deps` — 共享缓存与重复依赖体检，给「只装一份」的方案。',
  '',
  '## 1. 工具包只装一份',
  '',
  '每开一个新项目就重装一整套依赖，几个 G 在硬盘里躺三份，纯属浪费。',
  '',
  '- 能公用的依赖 / 缓存只留一份，放固定位置，所有项目调用同一份。',
  '- 优先用共享 store：pnpm store、`PIP_CACHE_DIR`、`UV_CACHE_DIR`、`HF_HOME`、`CARGO_HOME`、`GOCACHE`。',
  '- monorepo 用 workspace，别让每个子包各装一份 `node_modules`。',
  '- 不要用 `npm install -g` / `pip install --user` 把东西装到系统盘；用项目 venv 或 `node_modules`。',
  '- 先跑 `deps` 看现状，再动手。',
  '',
  '## 2. 干完活必须验收收尾',
  '',
  'AI 干活会冒出一堆中间件、试跑的半成品、一沓测试截图。活干完了，这些还堆在那儿。',
  '',
  '- 确认成果没问题之后，专门收一次尾。',
  '- 先 `sweep` 看清单（默认只列，不动手），把清单给用户过目；用户点头后用 `apply=true`，`paths` 里写用户同意清理的路径（照抄清单里的路径）。不给 `paths` 什么都不动。',
  '- 收尾要在「成果已验证」之后做，别把还在用的中间产物清掉。',
  '',
  '## 3. 开工前先建草稿文件夹',
  '',
  '临时脚本、测试截图跟正式文件混在一起，到最后分不清哪个能删。',
  '',
  '- 开工前先调 `draft_dir`，把路径记下来。',
  '- 所有过程性文件（一次性脚本、转储、日志、截图、半成品）统统丢进去。',
  '- 清理时整目录清空就行，不用一个个判断。正式源码留在项目树里，不要塞进草稿夹。',
  '',
  '## 4. 每月给隐藏文件夹体检',
  '',
  'AI 软件爱往隐藏目录里藏东西：聊天记录、项目副本、生成过的图片、包缓存。',
  '',
  '- 每月跑一次 `health`，拿一张按体积排序的清单。',
  '- 清单交给用户人工过目，用户确认没用了再决定清哪块。',
  '- **不要自己删应用数据**（DSH 主目录的 `state` / `cache` / `backup`、`~/.pi`、浏览器数据）。删错会让软件报错甚至崩掉。',
  '- 超过设定天数没体检时，系统提示词的环境上下文里会出现一行体检提醒；看到就在合适时机提醒用户。',
  '',
  '## 5. 删除一律先进回收站',
  '',
  '怕的就是手一抖，重要文件删了还找不回来。',
  '',
  '- 所有删除走 `trash`，不要 `rm` / `rm -rf` / `del` / `Remove-Item` / `git clean -fdx` / `find -delete` / `shred`。',
  '- 插件会拦住这些命令（以及越界的 `remove_file`），让你改用 `trash`。',
  '- 唯一例外：草稿夹（`<project>/Temp`）里的过程文件可以直接清，因为那里本来就是可牺牲的。',
  '- 回收站会自然过期清空，过了一个月还没人还原，就说明确实不要了。',
  '- 需要还原时告诉用户去系统回收站；插件兜底目录在设置 `trashDir`，缺省 `$DSH_HOME/data/disk-guard/trash`。',
  '',
  '## 6. 垃圾文件只待在项目的 Temp',
  '',
  '1. 先解析项目根（`project_root` 或环境上下文里的 projectRoot），再把测试 / 临时 / 草稿 / 脚本 / 垃圾文件只写到该根目录下的 `Temp`。',
  '2. 优先倾倒场：`<project>/<tempDir>/`（缺省 `Temp`，可用配置 `tempDir` 改名；含 `tests`、`scripts`、`cache`、`out`）。',
  '3. 不要写到其他卷。项目在 `D:` / `/data` / 其他盘时，不要在系统盘创建这些文件。',
  '4. 即使项目本身在系统盘，也只待在该项目文件夹内。不要溢到桌面、下载、文档、图片、系统临时目录、`%LOCALAPPDATA%\\Temp`。',
  '5. 不要把操作系统临时目录、DSH 主目录（`$DSH_HOME`，缺省 `~/.dsh-uncensored`）的 `state` / `cache` / `logs` / `backup`、`~/.cache` 当作项目文件的倾倒场。',
  '6. 优先用相对项目根的路径。工具需要绝对路径时，从项目根生成。',
  '7. 用户要求保留的正式源码放进项目树，不要放进 `Temp`。一次性文件放 `Temp`，用完可删。',
  '',
  '插件开着时，`write` / `edit` / `apply_patch` / `str_replace_editor`（写类命令）/ `rename_file`（目标）的路径越界会被直接拒绝，`bash` / `pwsh` 里明显往垃圾目录重定向、写文件、复制移动也会被拒。被拒后不要原样重试，换到项目的 `Temp`。',
  '',
  '## 文件该写到哪',
  '',
  '| 类型 | 目标 |',
  '| --- | --- |',
  '| 用户要求保留的源码 | 工作区内的 `src/`、`tests/`、`scripts/` 等 |',
  '| 一次性脚本、转储、日志、截图 | `<project>/Temp/scripts`、`<project>/Temp/out` |',
  '| 项目本地缓存 / pytest basetemp | `<project>/Temp/cache`、`<project>/Temp/tests` |',
  '',
  '跑会认临时 / 缓存环境变量的工具前，先调 `temp_env` 并在该 shell 里应用。默认方言：Windows 用 PowerShell，其他系统用 bash。写之前用 `check_path` 检查；`allowed=false` 就必须改路径。',
  '',
  '## 拒绝路径清单',
  '',
  '所有位置都在当前机器上解析，不要写死盘符或用户名。除非当前项目根本身就在该路径里，下列位置一律禁止当垃圾倾倒场：',
  '',
  '- 与项目根不同的卷，尤其是项目不在系统盘时的操作系统盘；',
  '- 系统临时目录：`os.tmpdir()`、`%TEMP%`、`%TMP%`、`%TMPDIR%`、`/tmp`、`/var/tmp`、`/private/tmp`；',
  '- 用户媒体目录：桌面、下载、文档、图片、音乐、视频、电影（`~/…` 以及 XDG user-dirs）；',
  '- Windows：`%LOCALAPPDATA%\\Temp`、`%SystemRoot%`、`%ProgramFiles%`、`%ProgramFiles(x86)%`、`%ProgramData%`、`%SystemDrive%\\Temp`；',
  '- macOS：`/System`、`/Library`、`/Applications`、`~/Library/Caches`、`~/Library/Logs`；',
  '- Linux：`/usr`、`/bin`、`/sbin`、`/etc`、`/opt`、`/var/cache`、`/var/log`、`~/.cache`；',
  '- DSH 主目录的 `logs`、`state`、`cache`、`backup`。',
  '',
  '不要用系统临时目录，改写到这里：一次性文件、项目本地缓存和一次性测试都写 `<project>/Temp`（`tests`、`scripts`、`cache`、`out`）。`temp_env` 会给出一整套脚本（TMP / TEMP / TMPDIR、Python 的 `PYTHONPYCACHEPREFIX` 与 `PIP_CACHE_DIR`、`UV_CACHE_DIR`、npm / pnpm、Go、Rust、Hugging Face）。pytest 用 `--basetemp Temp/tests/pytest`。',
  '',
  '不能当项目根：名为 `Temp` 的倾倒目录、桌面 / 下载本身、用户主目录、AppData、系统临时目录、Windows / Program Files、DSH 主目录、`~/.pi`、`~/.claude`、`~/.agents`。',
  '',
  '## 例外',
  '',
  '仅在用户明确要求时允许：',
  '',
  '- 编辑用户级 Agent 配置，例如 `~/.pi/agent/AGENTS.md`；',
  '- 在 `~/.claude/skills`、`~/.agents/skills` 安装 skill；',
  '- 改 DSH 的 `config` 目录、`skills` 目录或 `profiles` 目录；',
  '- 用户本轮点名的绝对路径或其他卷。`explicit=true` 只是模型自称，工具无法核实；桌面、下载、文档和系统临时目录仍然禁止。',
  '',
  '仍然拒绝：把测试、草稿脚本或垃圾文件倒到桌面、下载、文档或系统临时目录，就算图方便也不行。只读访问仍须遵循宿主权限和用户授权；本 skill 只限制项目产物的写入，不授予新的文件访问权限。',
  '',
  '## 边界',
  '',
  '- 这不是磁盘清理工具本身：它约束行为、出清单、把删除变可逆，不会替用户判断哪些文件「没用」。',
  '- 不是操作系统沙箱、ACL 或备份。拦截是静态启发式，认不出来的命令会放行；真正的强制仍是 DSH 的 sandbox 与审批。',
  '- 体检不删用户数据（只清理兜底回收站里过期的批次）；任何实际清理都要用户确认。',
  '- 插件自己的兜底回收站也会占空间：`health` 会报告它的大小，并按 `trashRetentionDays`（缺省 30 天）清掉过期的批次。',
].join('\n')

/**
 * Register the merged skill when the composition provides a skill registry.
 * @param ctx - plugin context.
 */
export function installSkill(ctx: Context): void {
  ctx.inject(['skills'], (child) => {
    child.skills.register({
      name: SKILL_NAME,
      description: SKILL_DESCRIPTION,
      source: 'runtime',
      content: SKILL_CONTENT,
    })
  })
}
