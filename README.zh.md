# dsh-disk-guard

[English](README.md) | 中文

一个 [DSH](https://github.com/deepseek-ai/deepseek-harness) 插件：让 agent 的过程文件留在当前项目内，并让删除可还原。

它作为一个可选组合包提供：九个工具、一个系统提示词规则节、一个按会话渲染的路径上下文、一个挂在 `tools/pre-execute` 上的写入/删除拦截，以及 `disk-guard` skill。默认关闭——只有当某个 profile 启用 `disk-guard` 这一行时才会生效。

## 它做什么

- **过程文件留在项目内。** 测试、日志、转储、截图和半成品脚本只写 `PROJECT/Temp/{tests,scripts,cache,out}`，不落在桌面、下载、系统临时目录，也不落在项目位于其他卷时的系统盘。
- **删除可还原。** `trash` 走 Windows 回收站、macOS 废纸篓或 Linux XDG 回收站，最后兜底到带时间戳的目录。项目 Temp 之外的直接删除会在执行前被拒绝。
- **磁盘保持整洁。** `draft_dir` 给每个任务一个草稿夹，`sweep` 列出清理候选并且只移动用户点名的路径，`health` 报告最大的隐藏目录，`deps` 找出共享缓存和重复的依赖树。
- **模型知道规矩。** 系统提示词规则节承载五条硬盘规矩与项目垃圾文件纪律，运行上下文给出本会话的项目根与 Temp 目录，`disk-guard` skill 按需提供完整文本。

## 安装

### DSHU 桌面端或 CLI

打开 **设置 → 插件**，找到 **Disk Guard** 并启用。DSHU 随附该组合包，但默认关闭。

这一行有自己的设置页：打开组合包详情页，在 disk-guard 这一行点 **配置**。Config 的每个字段都是 volatile 设置，保存后改动直接生效，不需要重载。

### 任意 DSH profile，从 GitHub 安装

```sh
dsh plugin add github:sheepweb/dsh-disk-guard
```

仓库随源码一起提交了构建好的 `lib/index.js`，所以安装过程不执行构建脚本，也不需要 pnpm 的 `allowBuilds` 授权。

### 手动 profile patch

```yaml
- id: disk-guard
  name: '@deepseek-ai/dsh-disk-guard'
```

其余无需接线：插件注入 `tools`、`systemPrompt` 与 `workingDirectory`，Config schema 提供全部默认值。每个字段都是 volatile 设置：可以在该行的设置页里改，也可以在 profile patch 里写。

### 更新插件

从 GitHub 安装时，它是一条 pnpm Git 依赖，锁在安装那一刻解析出的 commit 上。插件页只给 registry 包列出可用版本并提供一键更新（钉死完整 commit 的 Git spec 也能更新，但入口在可选的插件市场页里），所以普通的 GitHub 安装要更新只能卸载再装。三种更省事的做法：

- **本地检出（开发/自用）**：装一次工作副本即可 —— `dsh plugin add link:/path/to/dsh-disk-guard`，或在安装框里填绝对路径。pnpm 会给它建符号链接，之后 `pnpm run build` 加重启应用（或 HMR 重载）就生效，不必再重装。
- **在 profile 里原地更新**：关掉应用后执行 `pnpm --dir <profile> update @deepseek-ai/dsh-disk-guard`（或 `pnpm add github:sheepweb/dsh-disk-guard`）。pnpm 会重新解析 Git spec 到最新 commit 并改写 lockfile，不需要先卸载。
- **发布到 npm**：registry 安装会在插件页列出各版本，**更新到 x.y.z** 一键走宿主的更新流程（先卸载、再安装，失败回滚）。

## 工具

| 工具 | 用途 |
| --- | --- |
| `project_root` | 报出项目根及其暂存目录布局（目录名由 `tempDir` 设置，缺省 `Temp`）。 |
| `tmp_layout` | 报出推荐的 `PROJECT/<tempDir>/{tests,scripts,cache,out}` 目录，不创建任何文件。 |
| `check_path` | 给一个写入落点分类。看 `allowed`，不要看 `ok`：`ok` 只表示分类跑完了。 |
| `temp_env` | 为 powershell、cmd、bash 或 json 渲染 TMP、TEMP 与缓存赋值脚本。 |
| `draft_dir` | 返回（并缺省创建）该任务的草稿夹。 |
| `sweep` | 列出清理候选；`apply=true` 并在 `paths` 里点名后，只把这些项移入回收站。 |
| `trash` | 把文件或目录移入系统回收站，绝不永久删除。 |
| `health` | 为定期体检列出最大的隐藏目录，并清理超过 `trashRetentionDays` 的兜底回收站批次。 |
| `deps` | 报告共享缓存与重复的 `node_modules` / 虚拟环境，只读。 |

## 配置

| 字段 | 缺省 | 含义 |
| --- | --- | --- |
| `guardWrite` | `true` | 拒绝文件工具往项目外或垃圾目录写入。 |
| `guardShell` | `true` | 拒绝明显越出项目的 shell 写入目标。 |
| `guardDelete` | `true` | 拒绝白名单之外的直接删除。 |
| `deleteAllowTemp` | `true` | 允许在项目 Temp 与草稿夹内直接删除。 |
| `deleteAllowRoots` | `''` | 额外允许直接删除的根；每行一个绝对路径，或用 `;` 分隔。 |
| `tempDir` | `Temp` | 相对项目根的暂存目录名；`Temp` 不合项目习惯时可改名。 |
| `draftDir` | `<tempDir>/draft` | 相对项目根的草稿夹。 |
| `extraAllowed` | `''` | 额外允许写入的根；每行一个绝对路径，或用 `;` 分隔。 |
| `healthEveryDays` | `30` | 体检间隔天数（1–365）。 |
| `healthMinMB` | `100` | 体检报告的最小目录体积（MB）。 |
| `trashDir` | `''` | 兜底回收站目录；留空则用 `$DSH_HOME/data/disk-guard/trash`。 |
| `trashRetentionDays` | `30` | 兜底回收站批次保留天数，到期后由 `health` 清理；`0` 表示永久保留。 |

在 profile patch 的 `disk-guard` 行上设置它们，例如：

```yaml
- id: disk-guard
  name: '@deepseek-ai/dsh-disk-guard'
  config:
    healthEveryDays: 30
    extraAllowed: |
      D:/data/shared
```

### 从 EnsoCode 迁移

本包合并的两个 EnsoCode 插件有两个设置改了名：fileguard 的 `enforce` 现在是 `guardWrite`；`allowSessionTemp` 未移植，因为 DSH 宿主没有会话临时目录。其余名称不变。

## 兼容性

| 运行时 | 版本 | 说明 |
| --- | --- | --- |
| 官方 DSH | `0.3.0-rc.4`、`0.3.0-rc.5`、`0.4.0-alpha.1` | peer 范围 `>=0.3.0-rc.4 <0.5.0`；cordis `^4.2.1` 或 `^4.2.2-alpha.3`。 |
| DSHU 分支（`deepseek-harness-uncensored`） | `0.3.0-rc.5` | 内核 `0.3.0-rc.5`；用 `dsh plugin add` 安装。 |

上游 DSH 把工具调用的目标字段改名为 `exec.host`，DSHU 保留 `exec.environment`。guard 读取宿主实际设置的那个字段，因此在两种运行时都能识别远端环境的调用。`pnpm run check:dsh-versions` 会对每个官方 tag 做类型检查与测试。

## 工作原理

- **分类。** 目标路径先规范化（沿最近的已存在祖先跟随符号链接），落在项目根内、`extraAllowed` 根内，或落在用户本轮点名的 agent 配置例外（`~/.pi/agent`、`~/.claude/skills`、`~/.agents/skills`、`$DSH_HOME/config`、`$DSH_HOME/skills`、`$DSH_HOME/profiles`）里时放行。其余情况拒绝，并给出命中的原因：跨卷、系统卷或垃圾目录。
- **拦截。** `tools/pre-execute` 先判 shell 删除，再判 shell 写入目标（重定向、`tee`、下载器、复制/移动、PowerShell 写入），然后判文件工具（`write`、`edit`、`apply_patch`、会改文件的 `str_replace_editor`、`rename_file`）与 `remove_file`。拒绝是 `{ kind: 'deny', reason }`，原因里点名能成功的那件工具或那个目录。
- **回收站与状态。** `trash` 拒绝文件系统根、盘符根、系统顶级目录，以及家目录、项目根、DSH 主目录和回收站目录本身。体检时间戳在 `$DSH_HOME/state/disk-guard/checkup.json`；`health` 成功后写入它，超过配置间隔后路径上下文会追加一行提醒。

## 限制

- **只做静态启发式** — shell 解析认常见的删除与写入写法，包括嵌套 shell（`sh -c`、`pwsh -Command`、`cmd /c`）、`xargs`、`find -exec`，以及调用删除 API 的解释器单行脚本；不认识的命令形态仍会放行，真正的强制边界仍是 sandbox 与审批层。
- **没有宿主通知** — 定期体检是提示词上下文提醒，而非系统通知。
- **远端环境在报告工作目录时可用** — 环境目标带 `cwd` 时，其下的路径算作项目根，远端系统目录与媒体目录会被拒绝；没有报告目录时只保留垃圾规则。
- **Windows 无 PowerShell 时的回收站** — PowerShell 或 VisualBasic 文件 API 不可用时，直接写回收站的 `$I`/`$R` 条目；回收站写不进时路径落进兜底回收站目录。
- **兜底回收站按配置保留** — `health` 清理超过 `trashRetentionDays`（缺省 30 天）的批次；`0` 表示永久保留，`health` 仍会报告其大小。
- **暂存目录与草稿夹必须留在项目内** — 绝对路径或逃出项目根的 `tempDir`、`draftDir` 会分别退回 `Temp` 与 `<tempDir>/draft`，并在路径上下文与 `draft_dir` 输出里给出配置警告。

## 开发

```sh
pnpm install
pnpm run typecheck
pnpm test
pnpm run build
pnpm run check:dsh-versions   # 官方 0.3.0-rc.4、0.3.0-rc.5、0.4.0-alpha.1
```

`lib/` 是提交进仓库的构建产物，这样 git 安装无需构建步骤。改完 `src/` 后跑 `pnpm run build`，并把 `lib/` 与源码一起提交。构建产出两个包：Host 用的 `lib/index.js` 和浏览器半侧（这一行的设置页）用的 `lib/client.js`，后者包成页面模块加载器要的 lazy-CJS 工厂格式。

插件入口是 [`src/index.ts`](src/index.ts)，只导出 `name`、`inject`、`Config` 与 `apply`。`apply` 里注册的一切都挂在插件 fiber 上，重载时自动撤销。

| 文件 | 职责 |
| --- | --- |
| [`src/guard.ts`](src/guard.ts) | 垃圾根、写入分类、Temp 布局、环境变量赋值。 |
| [`src/paths.ts`](src/paths.ts) | 路径原语、项目根校验、体积测量。 |
| [`src/delete.ts`](src/delete.ts) | bash 与 PowerShell 的直接删除静态解析。 |
| [`src/shell-targets.ts`](src/shell-targets.ts) | 从 shell 文本与文件工具参数里提取写入目标。 |
| [`src/trash.ts`](src/trash.ts) | 各平台回收站适配与兜底回收站目录。 |
| [`src/scan.ts`](src/scan.ts) | sweep、health 与依赖扫描。 |
| [`src/intercept.ts`](src/intercept.ts) | 合并后的 `tools/pre-execute` 策略。 |
| [`src/prompt.ts`](src/prompt.ts) | 规则节文本与路径上下文文本。 |
| [`src/state.ts`](src/state.ts) | 体检状态文件与到期判定。 |
| [`src/skills.ts`](src/skills.ts) | 合并后的 `disk-guard` skill。 |
| [`src/tools/`](src/tools/) | 九个 `defineTool` 注册。 |
| [`src/client/`](src/client/) | 浏览器半侧：`DiskGuardCard` 与注册进 `plugins.row.config` 的暂存表单。 |

## 许可

MIT

## 友情链接

- [LINUX DO](https://linux.do)
