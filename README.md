---
description: "Disk hygiene guard: five disk rules plus project Temp discipline, enforced by write and delete interception and shipped as an optional bundle; for users and maintainers choosing, configuring, or debugging the plugin."
kind: "package-reference"
---

# @deepseek-ai/dsh-disk-guard

English | [中文](README.zh.md)

## Summary

Use this package to keep agent scratch files inside the current project's Temp folder and to send deletions to the trash. An optional bundle, it registers nine tools, a system-prompt rule section, a per-session path context, a `tools/pre-execute` guard that denies off-limits writes and direct deletions, and the `disk-guard` skill. While the profile enables the disk-guard row, the plugin injects the merged rules once and every refusal names the tool or folder that fixes the call. Defaults stay in the Config schema and the bundle selects no shipped profile.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
- [Dev Note](#dev-note)

-----

<a id="use-this-package"></a>
## Use this package

Mount the plugin by enabling the optional disk-guard bundle in Settings → Plugins, or by adding its row to a profile patch:

```yaml
- id: disk-guard
  name: '@deepseek-ai/dsh-disk-guard'
```

Outside the DSHU monorepo, install the package from GitHub into a profile with `dsh plugin add github:sheepweb/dsh-disk-guard`. The first install asks for the pnpm `allowBuilds` permission so the `prepare` script can build `lib/index.js` from `src`.

The shipped profiles do not select it. Nothing else needs wiring: the plugin injects `tools`, `systemPrompt`, and `workingDirectory`, and the Config schema supplies every default.

### Compatibility

The package declares peer ranges for both the official DSH tags (`0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-alpha.1`) and the DSHU fork (`deepseek-harness-uncensored`, `0.3.0-rc.4`). Upstream DSH renamed the tool-call target field to `exec.host`; DSHU keeps `exec.environment`. The guard reads whichever field the host sets, so a remote call is detected on either runtime. The standalone repository ships `pnpm run check:dsh-versions`, which typechecks and tests the package against each official tag.

### When to choose it

Choose it when an agent writes test output, logs, dumps, or scratch scripts and they must not land on the desktop, in Downloads, in the system temp directory, or on the system drive of a project stored on another volume; and when a deletion should be recoverable. Avoid it when the workspace itself lives in a directory the rules treat as junk, because every write outside the project root there is refused until `extraAllowed` or `deleteAllowRoots` names it.

### What you get

Nine model-facing tools: `project_root` and `tmp_layout` report the project root and `<project>/Temp/{tests,scripts,cache,out}`; `check_path` classifies one destination; `temp_env` renders TMP, TEMP, and cache assignments for powershell, cmd, bash, or json; `draft_dir` creates the draft folder; `sweep` lists cleanup candidates and moves the named ones to the trash; `trash` moves paths to the system trash; `health` lists the largest hidden directories; and `deps` reports shared caches and duplicate dependency directories. The rules that send the model to these tools arrive as a system-prompt section plus a runtime context naming the session's paths, and the merged `disk-guard` skill carries the full discipline on demand.

The `tools/pre-execute` guard refuses, before the tool runs: `write`, `edit`, `apply_patch`, mutating `str_replace_editor` commands, and `rename_file` destinations that fall outside the project root or inside a junk directory; shell writes detected in `bash` and `pwsh` commands; and direct deletions from `bash`, `pwsh`, and `remove_file` that leave the project Temp, the draft folder, and `deleteAllowRoots`. `trash` and an explicitly requested agent-config path remain available.

### Configuration

| Field | Default | Meaning |
| --- | --- | --- |
| `guardWrite` | `true` | Reject file-tool writes outside the project or into a junk directory. |
| `guardShell` | `true` | Reject obvious shell write targets that leave the project. |
| `guardDelete` | `true` | Reject direct deletions outside the allowed roots. |
| `deleteAllowTemp` | `true` | Allow direct deletion inside the project Temp and draft folder. |
| `deleteAllowRoots` | `''` | Extra roots where direct deletion is allowed; one absolute path per line or `;`-separated. |
| `draftDir` | `Temp/draft` | Draft folder relative to the project root. |
| `extraAllowed` | `''` | Extra roots where writes are allowed; one absolute path per line or `;`-separated. |
| `healthEveryDays` | `30` | Health checkup interval in days (1–365). |
| `healthMinMB` | `100` | Minimum directory size the health check reports, in MB. |
| `trashDir` | `''` | Fallback trash directory; empty selects `$DSH_HOME/data/disk-guard/trash`. |

The former EnsoCode plugins named two of these differently: fileguard's `enforce` is now `guardWrite`, and `allowSessionTemp` is not ported because the DSH host has no such session temp directory. The rest keep their names.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

The plugin is one function plugin whose entry exports only `name`, `inject`, `Config`, and `apply`. `apply` registers the tools, installs the interception listeners, registers the skill, and contributes the prompt section and context; everything lives on the plugin fiber and disappears on HMR reload or disposal.

### Classification order

`classify` canonicalizes the target (following symbolic links through the nearest existing ancestor) and decides in this order: inside the project root — allowed; inside an `extraAllowed` root — allowed; inside an agent-config exception (`~/.pi/agent`, `~/.claude/skills`, `~/.agents/skills`, `$DSH_HOME/config`, `$DSH_HOME/skills`, `$DSH_HOME/profiles`) — allowed only when the user named the path in the current turn; otherwise refused with the reasons that matched, including a different volume, the system volume, or a junk directory. Junk roots cover the user media directories (XDG user dirs included), the system temp directory, the system trees of each platform, and the DSH home's `state`, `cache`, `backup`, and `logs`. A project root validation refuses only filesystem roots, the home directory, the DSH home family, and the shared agent config roots.

### Interception pipeline

`tools/pre-execute` evaluates shell calls first: parsed deletions from `findDeletes` are judged against the direct-delete roots, then `shellTargets` collects redirection, `tee`, downloader, copy/move, and PowerShell write destinations and classifies each one (relative targets resolve against the call's `workdir`, else the project root). File tools are judged by `fileToolTargets`, which reads `file_path`-style arguments and the file headers of a patch. `remove_file` follows the delete rule. A refusal is `{ kind: 'deny', reason }`; the reason names the tool or folder that succeeds. The session's latest user message is remembered from `session/event` (`user/message` with source `user`) and bounded to 200 sessions, which is what makes the explicit-path exception work. A call bound to a remote environment (`exec.environment` set) skips the project-root rules and keeps the junk-directory denial.

### Trash and state

`trash` sends paths to the Windows Recycle Bin through PowerShell and the VisualBasic file API, moves them into `~/.Trash` on macOS, tries `gio trash` then the XDG trash on Linux, and falls back to a timestamped folder under the fallback trash root when the platform trash refuses a path. Cross-volume moves are refused rather than copied. Guards reject filesystem roots, drive roots, top-level system directories, and the home, project, DSH home, and trash directories by filesystem identity. The checkup state (`lastHealthAt`) lives in `$DSH_HOME/state/disk-guard/checkup.json`, cached for a minute; a successful `health` run records it and the path context adds one reminder line while the configured interval has elapsed.

### Source map

| File | Responsibility |
| --- | --- |
| [`src/index.ts`](src/index.ts) | Entry: `name`, `inject`, `Config`, `apply`. |
| [`src/guard.ts`](src/guard.ts) | Junk roots, write classification, Temp layout, env assignments. |
| [`src/paths.ts`](src/paths.ts) | Path primitives, project-root validation, size measurement. |
| [`src/delete.ts`](src/delete.ts) | Static direct-deletion parsing for bash and PowerShell. |
| [`src/shell-targets.ts`](src/shell-targets.ts) | Write-target extraction from shell text and file-tool arguments. |
| [`src/trash.ts`](src/trash.ts) | Platform trash adapters and the fallback trash directory. |
| [`src/scan.ts`](src/scan.ts) | Sweep, health, and dependency scans. |
| [`src/intercept.ts`](src/intercept.ts) | The merged `tools/pre-execute` policy. |
| [`src/prompt.ts`](src/prompt.ts) | Rule section text and path context text. |
| [`src/state.ts`](src/state.ts) | Checkup state file and due verdict. |
| [`src/skills.ts`](src/skills.ts) | The merged `disk-guard` skill. |
| [`src/tools/`](src/tools/) | The nine `defineTool` registrations. |

</details>

-----

<a id="further-exploration"></a>
## Further Exploration

- [Tool catalog](../../../docs/tool-catalog.md#deepseek-aidsh-disk-guard) — the nine model-facing schemas this package registers.
- [Config catalog](../../../docs/config-catalog.md#deepseek-aidsh-disk-guard) — the generated reference for every Config field.
- [Tools package](../../core/tools/README.md) — the registry, `defineTool`, and the `tools/pre-execute` extension point.

-----

<a id="model-experience"></a>
## Model Experience

### System prompt rule section

#### What the model sees

Every assembly carries the stable section `disk-guard:rules` with the merged five disk rules and the project junk-file discipline. The text below shows the section with the default 30-day checkup interval.

##### Disk guard rules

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

#### Token effect

One fixed section of roughly 700 characters stays in the request prefix while the bundle is enabled; it changes only when the configured checkup interval changes.

#### KV Cache effect

The section sits after the tool guidance and before the deliverable references, so it is part of the reusable prefix and stays stable across steps; a config change re-sends only this section.

### Project path context

#### What the model sees

Each assembly for a session carries the dynamic context `disk-guard:paths` naming the projected `projectRoot`, the `temp` and `draft` folders, and — once `healthEveryDays` elapsed since the last `health` run — one reminder line that asks the model to remind the user.

#### Token effect

Roughly 80–200 characters per request, growing by one reminder line while a checkup is due; the context is not retained as history.

#### KV Cache effect

Runtime context is a per-request snapshot appended with the user context; it does not alter the system prefix's cached entries.

### Tool schemas

#### What the model sees

The model receives the nine tool definitions the [tool catalog](../../../docs/tool-catalog.md#deepseek-aidsh-disk-guard) lists: `project_root`, `tmp_layout`, `check_path`, `temp_env`, `draft_dir`, `sweep`, `trash`, `health`, and `deps`, each with the parameters and description shown there. Tool results carry the structured canonical value and the Chinese report text the tools always printed.

#### Token effect

Tool declarations remain in the tool section of every request while the row is enabled; each result is one short report, and `sweep` or `health` listings can be several hundred characters.

#### KV Cache effect

The tool declarations join the existing tool block ahead of the request prefix and are stable across steps; results append after the prefix.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

These limits define when the guard is a poor fit. They are current package constraints, not a task backlog.

- **Static heuristics only** — shell parsing recognizes common deletion and write forms; an unfamiliar command shape passes through, and the sandbox and approval layers remain the enforcing boundary.
- **No settings card yet** — configuration is edited through the profile patch; a client settings page over `plugins.row.config` is deferred.
- **No host notification** — the monthly checkup is a prompt-context reminder instead of a system notification; scheduling a `ctx.schedule` task is out of scope.
- **Remote environments keep only junk rules** — a call bound to an SSH environment skips the project-root comparison because this host cannot canonicalize the remote path.
- **Windows trash depends on PowerShell** — when PowerShell or the VisualBasic file API is unavailable the path lands in the fallback trash directory instead of the Recycle Bin.
- **Fallback trash has no expiry** — the plugin moves files there but never empties it; `health` reports its size for manual cleanup.
- **The draft folder must stay inside the project** — `draftDir` values that are absolute or escape the root fall back to `Temp/draft` without warning.

<a id="dev-note"></a>
### Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

This package merges the EnsoCode plugins `enso.diskdiet` and `enso.fileguard` into one DSH plugin so that one row carries both the frozen-scratch-area discipline and the deletion/trash discipline. The source plugins stay in the workspace root as the EnsoCode versions; only this package is maintained for DSH.

</details>
