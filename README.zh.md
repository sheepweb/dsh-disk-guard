---
description: "磁盘纪律 guard：五条硬盘规矩加项目 Temp 垃圾文件纪律，由写入与删除拦截强制执行，作为随附可选组合包发布；供选择、配置或排查此插件的用户与维护者阅读。"
kind: "package-reference"
---

# @deepseek-ai/dsh-disk-guard

[English](README.md) | 中文

## 概述

本包让 agent（智能体）把过程文件只写进当前项目的 Temp 目录，并让删除先进回收站。作为可选组合包，它注册九个工具、一个系统提示词规则节、一个按会话渲染的路径上下文、一个在 `tools/pre-execute` 上拒绝越界写入与直接删除的 guard，以及 `disk-guard` skill。只要 profile 启用了 disk-guard 这一行，插件就注入合并后的规则，且每次拒绝都点名能解决这次调用的工具或目录。默认值全在 Config schema 里，随附 profile 都不选它。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [进一步探索](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延期工作](#known-limitations-and-deferred-work)
- [开发备注](#dev-note)

-----

<a id="use-this-package"></a>
## 使用本包

在设置的插件页启用随附的 disk-guard 可选组合包即可挂载，或在 profile patch 里加上它这一行：

```yaml
- id: disk-guard
  name: '@deepseek-ai/dsh-disk-guard'
```

在 DSHU 仓库之外，可以用 `dsh plugin add github:sheepweb/dsh-disk-guard` 把本包从 GitHub 装进 profile。首次安装会要求 pnpm 的 `allowBuilds` 授权，让 `prepare` 脚本从 `src` 构建出 `lib/index.js`。

随附 profile 都不选它。其余无需接线：插件注入 `tools`、`systemPrompt` 与 `workingDirectory`，Config schema 提供全部默认值。

### 兼容性

本包声明的 peer 范围同时覆盖官方 DSH 标签（`0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-alpha.1`）与 DSHU 分支（`deepseek-harness-uncensored`，`0.3.0-rc.4`）。上游 DSH 把工具调用的目标字段改名为 `exec.host`，DSHU 保留 `exec.environment`；guard 读取宿主实际设置的那个字段，因此在两种运行时都能识别远端调用。独立仓库提供 `pnpm run check:dsh-versions`，会对每个官方标签做类型检查与测试。

### 何时选择

当 agent 写的测试输出、日志、转储或草稿脚本不能落在桌面、下载、系统临时目录，也不能在项目位于其他卷时落进系统盘，且删除应当可还原时，选择它。当工作区本身就位于规则视为垃圾的目录里时避免使用，因为在那里项目根之外的每次写入都会被拒绝，直到 `extraAllowed` 或 `deleteAllowRoots` 点名该目录。

### 你会得到什么

九个面向模型的工具：`project_root` 与 `tmp_layout` 报出项目根和 `<project>/Temp/{tests,scripts,cache,out}`；`check_path` 给一个落点分类；`temp_env` 为 powershell、cmd、bash 或 json 渲染 TMP、TEMP 与缓存赋值脚本；`draft_dir` 建草稿夹；`sweep` 列清理候选并把点名的项移入回收站；`trash` 把路径移入系统回收站；`health` 列出最大的隐藏目录；`deps` 报告共享缓存与重复的依赖目录。引导模型使用这些工具的规矩由系统提示词规则节与给出会话路径的运行上下文送达，合并后的 `disk-guard` skill 按需承载完整纪律。

`tools/pre-execute` guard 在工具运行前拒绝：落在项目根之外或垃圾目录里的 `write`、`edit`、`apply_patch`、写类 `str_replace_editor` 命令与 `rename_file` 目标；在 `bash` 与 `pwsh` 命令里识别出的 shell 写入目标；以及越出项目 Temp、草稿夹与 `deleteAllowRoots` 的 `bash`、`pwsh` 与 `remove_file` 直接删除。`trash` 和用户明确要求的 Agent 配置路径保持可用。

### 配置

| 字段 | 默认值 | 含义 |
| --- | --- | --- |
| `guardWrite` | `true` | 拒绝项目外或垃圾目录里的文件工具写入。 |
| `guardShell` | `true` | 拒绝明显离开项目的 shell 写入目标。 |
| `guardDelete` | `true` | 拒绝允许根之外（白名单外）的直接删除。 |
| `deleteAllowTemp` | `true` | 允许直接删除项目 Temp 与草稿夹里的文件。 |
| `deleteAllowRoots` | `''` | 允许直接删除的额外根；每行一个绝对路径或用 `;` 分隔。 |
| `draftDir` | `Temp/draft` | 相对项目根的草稿夹。 |
| `extraAllowed` | `''` | 允许写入的额外根；每行一个绝对路径或用 `;` 分隔。 |
| `healthEveryDays` | `30` | 隐藏目录体检间隔天数（1–365）。 |
| `healthMinMB` | `100` | 体检报告的最小目录体积，单位 MB。 |
| `trashDir` | `''` | 兜底回收站目录；留空选 `$DSH_HOME/data/disk-guard/trash`。 |

原 EnsoCode 插件有两个键名与此不同：fileguard 的 `enforce` 现在叫 `guardWrite`；`allowSessionTemp` 不移植，因为 DSH 宿主没有这样的会话临时目录。其余键名保持不变。

-----

<a id="understand-the-implementation"></a>
## 理解实现

<details>
<summary>实现内部细节——点击展开</summary>

本插件是一个函数插件，入口只导出 `name`、`inject`、`Config` 与 `apply`。`apply` 注册工具、装上拦截监听、注册 skill，并贡献提示词规则节与上下文；所有注册都在插件 fiber 上，HMR 重载或释放时自动消失。

### 分类顺序

`classify` 先把目标规范化（经最近的存在祖先跟随符号链接），再依次判断：在项目根内——允许；在 `extraAllowed` 根内——允许；在 Agent 配置例外（`~/.pi/agent`、`~/.claude/skills`、`~/.agents/skills`、`$DSH_HOME/config`、`$DSH_HOME/skills`、`$DSH_HOME/profiles`）内——只有本轮用户点名该路径时才允许；其余一律拒绝，并给出命中的理由：不同卷、系统卷，或垃圾目录。垃圾根覆盖用户媒体目录（含 XDG user dirs）、系统临时目录、各平台的系统目录树，以及 DSH 主目录的 `state`、`cache`、`backup` 与 `logs`。项目根校验只拒绝文件系统根、家目录、DSH 主目录一族与共享 Agent 配置根。

### 拦截流水线

`tools/pre-execute` 先看 shell 调用：`findDeletes` 解析出的删除动作按直接删除白名单判定，随后 `shellTargets` 收集重定向、`tee`、下载器、复制移动与 PowerShell 写命令的目标并逐个分类（相对目标按调用的 `workdir`，否则按项目根解析）。文件工具由 `fileToolTargets` 判定，它读 `file_path` 一类参数与 patch 的文件头。`remove_file` 走删除规则。拒绝是 `{ kind: 'deny', reason }`，理由点名能成功的工具或目录。会话最近一条用户消息从 `session/event`（来源为 `user` 的 `user/message`）记住，上限 200 个会话，这正是显式路径例外生效的依据。绑定到远端环境的调用（设置了 `exec.environment`）跳过项目根规则，保留垃圾目录拒绝。

### 回收站与状态

`trash` 在 Windows 通过 PowerShell 与 VisualBasic 文件 API 送入回收站，在 macOS 移入 `~/.Trash`，在 Linux 先试 `gio trash` 再走 XDG 回收站，平台回收站拒绝某条路径时退回兜底回收站根下的时间戳目录。跨卷移动被拒绝而不是复制。守卫按文件系统身份拒绝文件系统根、盘符根、顶级系统目录，以及家目录、项目根、DSH 主目录与回收站目录本身。体检状态（`lastHealthAt`）存在 `$DSH_HOME/state/disk-guard/checkup.json`，缓存一分钟；`health` 成功运行会记录它，而配置的间隔已过期时路径上下文会追加一行提醒。

### 源码地图

| 文件 | 职责 |
| --- | --- |
| [`src/index.ts`](src/index.ts) | 入口：`name`、`inject`、`Config`、`apply`。 |
| [`src/guard.ts`](src/guard.ts) | 垃圾根、写入分类、Temp 布局、环境变量赋值。 |
| [`src/paths.ts`](src/paths.ts) | 路径原语、项目根校验、体积统计。 |
| [`src/delete.ts`](src/delete.ts) | bash 与 PowerShell 的直接删除静态解析。 |
| [`src/shell-targets.ts`](src/shell-targets.ts) | 从 shell 文本与文件工具参数里抽取写入目标。 |
| [`src/trash.ts`](src/trash.ts) | 平台回收站适配器与兜底回收站目录。 |
| [`src/scan.ts`](src/scan.ts) | 收尾、体检与依赖扫描。 |
| [`src/intercept.ts`](src/intercept.ts) | 合并后的 `tools/pre-execute` 策略。 |
| [`src/prompt.ts`](src/prompt.ts) | 规则节文本与路径上下文文本。 |
| [`src/state.ts`](src/state.ts) | 体检状态文件与到期判定。 |
| [`src/skills.ts`](src/skills.ts) | 合并后的 `disk-guard` skill。 |
| [`src/tools/`](src/tools/) | 九个 `defineTool` 注册。 |

</details>

-----

<a id="further-exploration"></a>
## 进一步探索

- [工具目录](../../../docs/tool-catalog.zh.md#deepseek-aidsh-disk-guard) — 本包注册的九个面向模型 schema。
- [配置目录](../../../docs/config-catalog.zh.md#deepseek-aidsh-disk-guard) — 每个 Config 字段的生成式参考。
- [工具包](../../core/tools/README.zh.md) — 注册表、`defineTool` 与 `tools/pre-execute` 扩展点。

-----

<a id="model-experience"></a>
## 模型体验

### 系统提示词规则节

#### 模型看到什么

每次装配都带着稳定节 `disk-guard:rules`，内容为合并后的五条硬盘规矩与项目垃圾文件纪律。下面按默认 30 天体检间隔展示该节正文。

##### 磁盘纪律规则

```markdown
[Disk guard] 硬盘纪律（插件 disk-guard 每轮注入，优先于默认习惯）
1. 工具包只装一份：能公用的依赖 / 缓存只留一份，放固定位置，所有项目调用同一份，不要每个项目重装一遍。查重先用 deps。
2. 干完活必须验收收尾：确认成果没问题后，把本轮的过程文件清掉。用 sweep 先列清单给用户看，用户点头后 apply=true 并在 paths 里点名要清的路径。
3. 开工前先建草稿文件夹：过程文件（临时脚本、测试截图、转储、半成品、日志）只写 <project>/Temp/draft，不要和正式文件混在一起。用 draft_dir 拿路径并建目录。
4. 每 30 天给隐藏文件夹体检一次：用 health 列清单交用户人工确认，不要自己删应用数据。
5. 删除一律先进回收站：不要用 rm / del / Remove-Item / git clean 直接删，改用 trash。只有草稿夹里的过程文件可以直接清空。

[Disk guard] 项目垃圾文件纪律
- 垃圾只待在当前项目的 Temp：测试、临时、草稿、日志、缓存、转储、截图产物只写 <project>/Temp/{tests,scripts,cache,out}。
- 禁止写：桌面、下载、文档、图片、音乐、视频、系统临时目录（%TEMP%、/tmp、/var/tmp、%LOCALAPPDATA%\Temp）、Windows、Program Files、ProgramData、/usr、/etc、/opt、/Applications、DSH 主目录（$DSH_HOME，缺省 ~/.dsh-uncensored）的 logs / cache / state / backup。
- 项目不在系统盘时，不要往系统盘写任何项目产物；正式源码留在项目树里，不要塞进 Temp。
- 写盘前用 check_path 判断路径；allowed=false 必须换到 <project>/Temp/{tests,scripts,cache,out}，不要原样重试。
- 跑会读 TMP/TEMP/缓存变量的工具前，先取 temp_env，并在该 shell 里应用。
- 用户本轮明确点名的绝对路径可以写；桌面、下载、文档和系统临时目录仍然不行。完整规则见 skill `disk-guard`。
```

#### Token 影响

组合包启用期间，约 700 字符的固定节留在请求前缀里；只有配置的体检间隔改变时它才变化。

#### KV Cache 影响

该节位于工具指引之后、交付物引用之前，属于可复用前缀，跨步骤保持稳定；改配置只重发这一节。

### 项目路径上下文

#### 模型看到什么

每个会话的每次装配都带着动态上下文 `disk-guard:paths`，列出投影的 `projectRoot`、`temp` 与 `draft` 目录；当距上次 `health` 运行已超过 `healthEveryDays` 时，再加一行提醒模型告知用户的体检行。

#### Token 影响

每次请求约 80–200 字符，体检到期时多一行提醒；该上下文不作为历史保留。

#### KV Cache 影响

运行上下文是随用户上下文追加的每次请求快照，不改变系统前缀里的缓存条目。

### 工具 schema

#### 模型看到什么

模型收到[工具目录](../../../docs/tool-catalog.zh.md#deepseek-aidsh-disk-guard)列出的九个工具定义：`project_root`、`tmp_layout`、`check_path`、`temp_env`、`draft_dir`、`sweep`、`trash`、`health` 与 `deps`，参数与描述与目录一致。工具结果携带结构化规范值，以及这些工具一直输出的中文报告文本。

#### Token 影响

该行启用期间，工具声明留在每次请求的工具区；每次结果是一份短报告，`sweep` 或 `health` 的清单可能达到数百字符。

#### KV Cache 影响

工具声明并入现有工具块，位于请求前缀之前且跨步骤稳定；结果追加在前缀之后。

## 已知限制与延期工作

<a id="known-limitations-and-deferred-work"></a>

这些限制说明 guard 在哪些情况下不合适。它们是当前包的约束，不是任务清单。

- **只做静态启发式** — shell 解析只认常见的删除与写入写法；不认识的命令形态会放行，真正的强制边界仍是 sandbox 与审批层。
- **暂无设置卡片** — 配置通过 profile patch 编辑；基于 `plugins.row.config` 的客户端设置页延期。
- **没有宿主通知** — 每月体检改为提示词上下文提醒，而非系统通知；用 `ctx.schedule` 排任务不在范围内。
- **远端环境只保留垃圾规则** — 绑定 SSH 环境的调用跳过项目根比较，因为本机无法规范化远端路径。
- **Windows 回收站依赖 PowerShell** — PowerShell 或 VisualBasic 文件 API 不可用时，路径落进兜底回收站目录而不是回收站。
- **兜底回收站不会过期清理** — 插件把文件移进去但从不清空；`health` 报告其大小供手动清理。
- **草稿夹必须留在项目内** — 绝对路径或逃出项目根的 `draftDir` 会静默退回 `Temp/draft`。

<a id="dev-note"></a>
### 开发备注

<details>
<summary>维护者工作上下文——点击展开</summary>

本包把 EnsoCode 插件 `enso.diskdiet` 与 `enso.fileguard` 合并成一个 DSH 插件，让一行同时承载过程文件纪律与删除/回收站纪律。两个源插件留在工作区根目录作为 EnsoCode 版本；DSH 只维护本包。

</details>
