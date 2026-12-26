# dsh-disk-guard

English | [中文](README.zh.md)

A [DSH](https://github.com/deepseek-ai/deepseek-harness) plugin that keeps an agent's scratch work inside the current project and makes deletions recoverable.

It ships as one optional bundle: nine tools, a system-prompt rule section, a per-session path context, a write/delete guard on `tools/pre-execute`, and the `disk-guard` skill. It is off by default — nothing changes until a profile enables the `disk-guard` row.

## What it does

- **Scratch stays inside the project.** Tests, logs, dumps, screenshots, and half-finished scripts belong in `PROJECT/Temp/{tests,scripts,cache,out}` — not on the desktop, in Downloads, in the system temp directory, or on the system drive of a project stored on another volume.
- **Deletions are recoverable.** `trash` uses the Windows Recycle Bin, the macOS Trash, or the Linux XDG trash, with a timestamped fallback folder. Direct deletions outside the project Temp are refused before they run.
- **The disk stays tidy.** `draft_dir` gives each task a scratch folder, `sweep` lists cleanup candidates and moves only the paths the user named, `health` reports the largest hidden directories, and `deps` finds shared caches and duplicate dependency trees.
- **The model knows the rules.** A system-prompt section carries the five disk rules and the project junk-file discipline, a runtime context names the session's project root and Temp folders, and the `disk-guard` skill holds the full text on demand.

## Install

### DSHU desktop or CLI

Open **Settings → Plugins**, find **Disk Guard**, and turn it on. DSHU ships the bundle but leaves it off by default.

The row has its own settings page: open the bundle's detail page and choose **Configure** on the disk-guard row. Every Config field is a volatile setting, so a saved change applies live without a reload.

### Any DSH profile, from GitHub

```sh
dsh plugin add github:sheepweb/dsh-disk-guard
```

The repository ships the built `lib/index.js` alongside `src`, so the install runs no build script and needs no pnpm `allowBuilds` permission.

### Manual profile patch

```yaml
- id: disk-guard
  name: '@deepseek-ai/dsh-disk-guard'
```

Nothing else needs wiring: the plugin injects `tools`, `systemPrompt`, and `workingDirectory`, and the Config schema supplies every default. Every field is volatile: edit it on the row's settings page, or write it in the profile patch.

### Updating

A GitHub install is a pnpm Git dependency locked to the commit resolved when it was installed. The Plugins page lists versions and offers a one-click update only for registry packages (Git specs pinned to a full commit can update too, but that entry lives in the optional plugin-market tab), so a plain GitHub install is refreshed by uninstalling and installing again. Shorter paths:

- **Local checkout (development).** Install the working copy once — `dsh plugin add link:/path/to/dsh-disk-guard`, or the absolute path in the install dialog. pnpm symlinks the package, so `pnpm run build` plus an app restart (or an HMR reload) applies the change; no reinstall after that.
- **In place from the profile.** With the app closed, run `pnpm --dir <profile> update @deepseek-ai/dsh-disk-guard` (or `pnpm add github:sheepweb/dsh-disk-guard`). pnpm re-resolves the Git specifier to the latest commit and rewrites the lockfile without removing the package.
- **Publish to npm.** A registry install is listed with its versions, and **Update to x.y.z** runs the host's update flow (remove, install, roll back on failure) in one click.

## Tools

| Tool | Purpose |
| --- | --- |
| `project_root` | Reports the project root and its scratch layout (folder name set by `tempDir`, default `Temp`). |
| `tmp_layout` | Reports the recommended `PROJECT/<tempDir>/{tests,scripts,cache,out}` folders without creating anything. |
| `check_path` | Classifies one write destination. Read `allowed`, not `ok`: `ok` only says the classification ran. |
| `temp_env` | Renders TMP, TEMP, and cache assignments for powershell, cmd, bash, or json. |
| `draft_dir` | Returns, and by default creates, the task's draft folder. |
| `sweep` | Lists cleanup candidates; with `apply=true` and named `paths`, moves only those to the trash. |
| `trash` | Moves files or folders to the system trash; never deletes permanently. |
| `health` | Lists the largest hidden directories for a periodic checkup, and prunes fallback-trash batches past `trashRetentionDays`. |
| `deps` | Reports shared caches and duplicate `node_modules` / virtualenv folders; read-only. |

## Configuration

| Field | Default | Meaning |
| --- | --- | --- |
| `guardWrite` | `true` | Reject file-tool writes outside the project or into a junk directory. |
| `guardShell` | `true` | Reject obvious shell write targets that leave the project. |
| `guardDelete` | `true` | Reject direct deletions outside the allowed roots. |
| `deleteAllowTemp` | `true` | Allow direct deletion inside the project Temp and draft folder. |
| `deleteAllowRoots` | `''` | Extra roots where direct deletion is allowed; one absolute path per line or `;`-separated. |
| `tempDir` | `Temp` | Scratch directory name relative to the project root; rename it when `Temp` does not fit the project. |
| `draftDir` | `<tempDir>/draft` | Draft folder relative to the project root. |
| `extraAllowed` | `''` | Extra roots where writes are allowed; one absolute path per line or `;`-separated. |
| `healthEveryDays` | `30` | Health checkup interval in days (1–365). |
| `healthMinMB` | `100` | Minimum directory size the health check reports, in MB. |
| `trashDir` | `''` | Fallback trash directory; empty selects `$DSH_HOME/data/disk-guard/trash`. |
| `trashRetentionDays` | `30` | Days a fallback-trash batch is kept before a `health` run removes it; `0` keeps batches forever. |

Set them on the `disk-guard` row of a profile patch, for example:

```yaml
- id: disk-guard
  name: '@deepseek-ai/dsh-disk-guard'
  config:
    healthEveryDays: 30
    extraAllowed: |
      D:/data/shared
```

### Coming from EnsoCode

The two EnsoCode plugins this package merges named two settings differently: fileguard's `enforce` is now `guardWrite`, and `allowSessionTemp` is not ported because the DSH host has no session temp directory. Every other name is unchanged.

## Compatibility

| Runtime | Versions | Notes |
| --- | --- | --- |
| Official DSH | `0.3.0-rc.4`, `0.3.0-rc.5`, `0.4.0-alpha.1` | Peer range `>=0.3.0-rc.4 <0.5.0`; cordis `^4.2.1` or `^4.2.2-alpha.3`. |
| DSHU fork (`deepseek-harness-uncensored`) | `0.3.0-rc.5` | Kernel `0.3.0-rc.5`; install with `dsh plugin add`. |

Upstream DSH renamed the tool-call target field to `exec.host`; DSHU keeps `exec.environment`. The guard reads whichever field the host sets, so a call bound to a remote environment is detected on both runtimes. `pnpm run check:dsh-versions` typechecks and tests this package against each official tag.

## How it works

- **Classification.** A target is canonicalized (following symlinks through the nearest existing ancestor) and allowed when it is inside the project root, inside an `extraAllowed` root, or inside an agent-config exception (`~/.pi/agent`, `~/.claude/skills`, `~/.agents/skills`, `$DSH_HOME/config`, `$DSH_HOME/skills`, `$DSH_HOME/profiles`) that the user named in the current turn. Everything else is refused with the reasons that matched: a different volume, the system volume, or a junk directory.
- **Interception.** `tools/pre-execute` judges shell deletions first, then shell write destinations (redirection, `tee`, downloaders, copy/move, PowerShell writes), then file tools (`write`, `edit`, `apply_patch`, mutating `str_replace_editor`, `rename_file`) and `remove_file`. A refusal is `{ kind: 'deny', reason }`, and the reason names the tool or folder that would succeed.
- **Trash and state.** `trash` refuses filesystem roots, drive roots, top-level system directories, and the home, project, DSH home, and trash directories themselves. The checkup timestamp lives in `$DSH_HOME/state/disk-guard/checkup.json`; a successful `health` run records it, and the path context adds one reminder line once the configured interval has elapsed.

## Limitations

- **Static heuristics only** — shell parsing recognizes common deletion and write forms, including nested shells (`sh -c`, `pwsh -Command`, `cmd /c`), `xargs`, `find -exec`, and interpreter one-liners that call a delete API; an unfamiliar command shape still passes through, and the sandbox and approval layers remain the enforcing boundary.
- **No host notification** — the periodic checkup is a prompt-context reminder rather than a system notification.
- **Remote environments with a reported working directory** — when the environment target names a `cwd`, paths under it count as the project root and the remote system and media directories are refused; without a reported directory only junk rules apply.
- **Windows trash without PowerShell** — the Recycle Bin is written directly (`$I`/`$R` entries) when PowerShell or the VisualBasic file API is unavailable; when the Recycle Bin cannot be written the path lands in the fallback trash directory.
- **Fallback trash retention is opt-in by value** — `health` prunes fallback-trash batches older than `trashRetentionDays` (default 30); `0` keeps them forever and `health` still reports their size.
- **Scratch and draft folders must stay inside the project** — `tempDir` and `draftDir` values that are absolute or escape the root fall back to `Temp` and `<tempDir>/draft`, and the fallback shows as a configuration warning in the path context and in `draft_dir` output.

## Development

```sh
pnpm install
pnpm run typecheck
pnpm test
pnpm run build
pnpm run check:dsh-versions   # official 0.3.0-rc.4, 0.3.0-rc.5, 0.4.0-alpha.1
```

`lib/` is committed so that git installs need no build step. After changing `src/`, run `pnpm run build` and commit `lib/` together with the source. The build emits two bundles: `lib/index.js` for the Host and `lib/client.js` for the browser half (the row's settings page), the latter wrapped as a lazy-CJS factory for the page's module loader.

The plugin entry is [`src/index.ts`](src/index.ts); it exports only `name`, `inject`, `Config`, and `apply`. Everything registered in `apply` lives on the plugin fiber and disappears on reload.

| File | Responsibility |
| --- | --- |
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
| [`src/client/`](src/client/) | The browser half: `DiskGuardCard` and the staged form registered into `plugins.row.config`. |

## License

MIT

## Links

- [LINUX DO](https://linux.do)
