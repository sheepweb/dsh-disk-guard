/**
 * The merged `tools/pre-execute` policy: refuse direct deletions outside the
 * allowed roots, and refuse file writes or shell write targets that land in a
 * junk directory instead of the project Temp. Also remembers each session's
 * latest user message so an explicitly named path can be allowed.
 * @module @deepseek-ai/dsh-disk-guard/intercept
 */

import os from 'node:os'
import path from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { extractTextContent } from '@deepseek-ai/dsh-llm/message'
import type { Session } from '@deepseek-ai/dsh-session'
import type { PreToolDecision, ToolExecution } from '@deepseek-ai/dsh-tools'
import { draftName, pathList, resolveConfig, tempName } from './config.ts'
import type { GuardConfig } from './config.ts'
import { findDeletes } from './delete.ts'
import type { DeleteAction } from './delete.ts'
import { classify, tmpLayout } from './guard.ts'
import type { ClassifyResult } from './guard.ts'
import type { Config } from './index.ts'
import { draftDir, expandUser, isAbsolutePath, isInside, realLocation, resolvePath } from './paths.ts'
import { cleanToken, fileToolTargets, shellTargets } from './shell-targets.ts'

const SHELL_TOOLS: ReadonlySet<string> = new Set(['bash', 'pwsh'])
const PROMPT_LIMIT = 64 * 1024
const PROMPT_SESSIONS = 200

/** Outcome of judging one deletion action. */
interface DeleteVerdict {
  outside: string[]
  unresolved: string[]
}

/** What the call evaluation needs from the tool environment. */
interface GuardRun {
  config: GuardConfig
  projectRoot: string | null
  remote: boolean
  /** Remote working directory reported by the environment target, when it names one. */
  remoteRoot: string | null
  /** The calling session's latest user text, used for explicit-user mentions. */
  promptText: string | undefined
}

/**
 * Narrow an unknown tool argument value to a plain record.
 * @param value - tool arguments.
 * @returns the record, or an empty one.
 */
function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {}
}

/**
 * Read the first non-empty string field of a shell tool's arguments.
 * @param input - tool arguments.
 * @returns the command text, or an empty string.
 */
function shellCommand(input: Readonly<Record<string, unknown>>): string {
  for (const key of ['command', 'cmd', 'script']) {
    const value = input[key]
    if (typeof value === 'string' && value.trim() !== '') return value
  }
  return ''
}

/**
 * Read a string argument.
 * @param input - tool arguments.
 * @param key - property name.
 * @returns the trimmed string, or an empty string.
 */
function stringAt(input: Readonly<Record<string, unknown>>, key: string): string {
  const value = input[key]
  return typeof value === 'string' ? value.trim() : ''
}

/**
 * Roots where a direct deletion is allowed: the project Temp and draft folder
 * (while `deleteAllowTemp` is on) plus configured `deleteAllowRoots`.
 * @param config - plugin config.
 * @param projectRoot - session project root, or null.
 * @returns absolute allowed roots.
 */
function directDeleteRoots(config: GuardConfig, projectRoot: string | null): string[] {
  const roots: string[] = []
  if (config.deleteAllowTemp && projectRoot !== null) {
    const realProject = realLocation(projectRoot)
    const temp = tempName(config.tempDir)
    const draft = draftDir(projectRoot, draftName(config.draftDir, temp))
    const candidates = [path.join(resolvePath(projectRoot), temp), draft.ok ? draft.dir : null]
    for (const candidate of candidates) {
      if (candidate !== null && isInside(realLocation(candidate), realProject)) roots.push(candidate)
    }
  }
  for (const item of pathList(config.deleteAllowRoots)) roots.push(resolvePath(item))
  return roots
}

/**
 * Judge one deletion action against the allowed roots.
 * @param projectRoot - session project root, or null.
 * @param deletion - parsed deletion action.
 * @param config - plugin config.
 * @returns the offending targets, or null when every target is allowed.
 */
function classifyDelete(projectRoot: string | null, deletion: DeleteAction, config: GuardConfig): DeleteVerdict | null {
  const allowed = directDeleteRoots(config, projectRoot).map(root => realLocation(root))
  const base = projectRoot ?? process.cwd()
  const targets = deletion.targets.length > 0
    ? deletion.targets
    : deletion.unresolved.length > 0 ? [] : ['.']
  const unresolved: string[] = [...deletion.unresolved]
  const outside: string[] = []
  for (const target of targets) {
    if (/[$%*?]/.test(target)) {
      unresolved.push(target)
      continue
    }
    const resolved = path.isAbsolute(target) ? resolvePath(target) : resolvePath(target, base)
    const real = realLocation(resolved, { follow: false })
    if (allowed.some(root => isInside(real, root))) continue
    outside.push(resolved)
  }
  if (unresolved.length === 0 && outside.length === 0) return null
  return { outside, unresolved }
}

/**
 * The model-facing refusal for a direct-deletion command.
 * @param projectRoot - session project root, or null.
 * @param deletion - parsed deletion action.
 * @param verdict - offending targets.
 * @param config - plugin config.
 * @returns the refusal text.
 */
function deleteReason(projectRoot: string | null, deletion: DeleteAction, verdict: DeleteVerdict, config: GuardConfig): string {
  const temp = tempName(config.tempDir)
  const draft = projectRoot === null ? null : draftDir(projectRoot, draftName(config.draftDir, temp))
  const draftPath = draft?.ok ? draft.dir : `<project>/${temp}/draft`
  const where = verdict.outside.length > 0
    ? verdict.outside.map(item => path.basename(item) || item).join('、')
    : verdict.unresolved.join('、')
  return [
    `C盘瘦身：拒绝直接删除（${deletion.kind}${deletion.recursive ? ' 递归' : ''} → ${where}）。`,
    '删除一律先进回收站。改用 trash 工具（paths 传目标路径），误删可还原。',
    `只有草稿夹 ${draftPath} 里的过程文件可以直接清空；真要直接删，请让用户把路径加进设置 deleteAllowRoots，或由用户关掉 guardDelete。`,
    '如果这条命令其实只是在搜索 rm、unlink 这些字样，并不删除，把搜索模式用单引号包起来，或拆成多次 grep。',
  ].join('')
}

/**
 * The model-facing refusal for one write-guard verdict.
 * @param result - classification verdict.
 * @param label - what was being written.
 * @param remote - whether the call targets a remote environment.
 * @param tempDir - scratch directory name relative to the project root.
 * @returns the refusal text.
 */
function writeDenyReason(result: ClassifyResult, label: string, remote: boolean, configuredTemp: string): string {
  const tempDir = tempName(configuredTemp)
  const layout = result.projectRoot === null ? null : tmpLayout(result.projectRoot, tempDir)
  const where = layout === null ? `<project>/${tempDir}/` : `${layout.tmp}/{tests,scripts,cache,out}`
  const reasons = result.reasons.length > 0 ? result.reasons.join('；') : 'outside project root'
  const advice = layout !== null
    ? `改写到 ${where} 后重试；一次性文件用完即可删除，正式产物留在项目树里。`
    : remote
      ? `这是远端环境，只拦桌面、下载、系统临时目录这类垃圾目录。换一个不在这些目录里的落点（例如项目里的 ${tempDir}/），不要原样重试。`
      : '没有可核实的项目根：先进入一个会话工作目录，或请用户点名一个具体的绝对路径。'
  return [
    `C盘防垃圾：拒绝写入 ${label}（${result.path}）。`,
    `原因：${reasons}。`,
    advice,
  ].join('')
}

/**
 * The model-facing refusal for a file-removal tool outside the allowed roots.
 * @param target - path the call would delete.
 * @param projectRoot - session project root, or null.
 * @param config - plugin config.
 * @returns the refusal text.
 */
function removeDenyReason(target: string, projectRoot: string | null, config: GuardConfig): string {
  const temp = tempName(config.tempDir)
  const draft = projectRoot === null ? null : draftDir(projectRoot, draftName(config.draftDir, temp))
  const draftPath = draft?.ok ? draft.dir : `<project>/${temp}/draft`
  return [
    `C盘瘦身：拒绝直接删除文件 ${target}。`,
    '删除一律先进回收站。改用 trash 工具（paths 传目标路径），误删可还原。',
    `只有草稿夹 ${draftPath} 里的过程文件可以直接删；真要直接删，请让用户把路径加进设置 deleteAllowRoots，或由用户关掉 guardDelete。`,
  ].join('')
}

/**
 * Lowercase a path for user-mention matching.
 * @param value - path text.
 * @returns forward-slash, lowercase, trailing-slash-free text.
 */
function normalizeForMatch(value: string): string {
  return value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

/**
 * Test whether a normalized path is too broad to count as a user mention
 * (empty, a drive, a share, or the home directory itself).
 * @param normalized - normalized path.
 * @returns whether it is broad.
 */
function isBroadRoot(normalized: string): boolean {
  if (normalized === '' || normalized === '.' || normalized === '/' || normalized === '~') return true
  if (/^[a-z]:$/.test(normalized)) return true
  if (/^\/\/[^/]+(?:\/[^/]+)?$/.test(normalized)) return true
  const homeNorm = normalizeForMatch(os.homedir())
  return homeNorm !== '' && normalized === homeNorm
}

/**
 * Test whether a normalized path appears in text as a whole path token.
 * @param haystack - normalized lowercase text.
 * @param needle - normalized lowercase path.
 * @returns whether it appears bounded by non-path characters.
 */
function containsPathToken(haystack: string, needle: string): boolean {
  if (needle === '') return false
  let from = 0
  for (;;) {
    const idx = haystack.indexOf(needle, from)
    if (idx === -1) return false
    const before = idx > 0 ? haystack[idx - 1] ?? '' : ''
    const after = idx + needle.length < haystack.length ? haystack[idx + needle.length] ?? '' : ''
    const leftOk = before === '' || !/[a-z0-9_.\-/]/.test(before)
    const rightOk = after === '' || after === '/' || !/[a-z0-9_-]/.test(after)
    if (leftOk && rightOk) return true
    from = idx + 1
  }
}

/**
 * Comparable spellings of a path: its normalized form and its `~` form.
 * @param rawPath - path text.
 * @returns normalized variants that are not broad roots.
 */
function pathVariants(rawPath: string): string[] {
  const out: string[] = []
  const norm = normalizeForMatch(rawPath)
  if (!isBroadRoot(norm)) out.push(norm)
  const homeNorm = normalizeForMatch(os.homedir())
  if (homeNorm !== '' && norm.startsWith(`${homeNorm}/`)) {
    const tilde = `~${norm.slice(homeNorm.length)}`
    if (!isBroadRoot(tilde)) out.push(tilde)
  }
  return out
}

/**
 * Test whether the remembered user text named this target or its directory.
 * @param text - the session's latest user message.
 * @param target - candidate absolute path.
 * @returns whether the user named it.
 */
function mentionedByText(text: string | undefined, target: string): boolean {
  if (text === undefined || target === '') return false
  const haystack = text.replace(/\\/g, '/').toLowerCase()
  const expanded = expandUser(target)
  const candidates = new Set([
    ...pathVariants(target),
    ...pathVariants(expanded),
    ...pathVariants(path.dirname(expanded)),
  ])
  for (const item of candidates) {
    if (containsPathToken(haystack, item)) return true
  }
  return false
}

/**
 * Classify one target list as writes, returning the first refusal.
 * @param run - guard inputs for this call.
 * @param targets - destination paths.
 * @param shell - shell dialect for path resolution.
 * @param label - what was being written, for the refusal text.
 * @returns the refusal text, or null when every target is allowed.
 */
function checkWrites(
  run: GuardRun,
  targets: readonly string[],
  shell: 'bash' | 'powershell' | undefined,
  label: string,
): string | null {
  for (const target of targets) {
    const result = classify(target, run.remote ? null : run.projectRoot, {
      explicit: mentionedByText(run.promptText, target),
      extraRoots: pathList(run.config.extraAllowed),
      shell,
      remote: run.remote,
      remoteRoot: run.remoteRoot ?? undefined,
    })
    if (!result.allowed) return writeDenyReason(result, label, run.remote, run.config.tempDir)
  }
  return null
}

/**
 * Evaluate one tool call against the write and delete guards.
 * @param exec - the pending tool execution.
 * @param run - guard inputs for this call.
 * @returns the refusal text, or null when the call may proceed.
 */
export function evaluateCall(exec: ToolExecution, run: GuardRun): string | null {
  const name = exec.name
  const input = asRecord(exec.arguments)
  const config = run.config
  const resolvedRoot = run.remote ? null : run.projectRoot

  if (SHELL_TOOLS.has(name)) {
    const command = shellCommand(input)
    if (command === '') return null
    const shell = name === 'pwsh' ? 'powershell' : 'bash'
    if (config.guardDelete) {
      for (const deletion of findDeletes(command)) {
        const verdict = classifyDelete(resolvedRoot, deletion, config)
        if (verdict !== null) return deleteReason(resolvedRoot, deletion, verdict, config)
      }
    }
    if (config.guardShell) {
      const targets = shellTargets(command)
      if (targets.length === 0) return null
      if (run.remote) return checkWrites(run, targets, shell, `${name} 命令的写入目标`)
      const workdir = stringAt(input, 'workdir')
      const base = workdir === '' ? resolvedRoot ?? undefined : resolvePath(workdir, resolvedRoot ?? undefined)
      const absolutized = targets.map(target =>
        isAbsolutePath(expandUser(target)) ? target : resolvePath(target, base, shell))
      return checkWrites(run, absolutized, shell, `${name} 命令的写入目标`)
    }
    return null
  }

  if (name === 'remove_file') {
    if (!config.guardDelete) return null
    const target = cleanToken(stringAt(input, 'file_path'))
    if (target === '') return null
    const deletion: DeleteAction = { kind: 'remove_file', targets: [target], recursive: false, unresolved: [], text: name }
    const verdict = classifyDelete(resolvedRoot, deletion, config)
    if (verdict === null) return null
    const resolvedTarget = path.isAbsolute(target) ? resolvePath(target) : resolvePath(target, resolvedRoot ?? process.cwd())
    return removeDenyReason(resolvedTarget, resolvedRoot, config)
  }

  if (!config.guardWrite) return null

  if (name === 'str_replace_editor') {
    if (stringAt(input, 'command') === 'view') return null
    const target = stringAt(input, 'path')
    if (target === '') return null
    return checkWrites(run, [target], undefined, `工具 ${name} 的目标`)
  }

  if (name === 'rename_file') {
    const target = stringAt(input, 'destination_path')
    if (target === '') return null
    return checkWrites(run, [target], undefined, `工具 ${name} 的目标`)
  }

  if (name === 'write' || name === 'edit' || name === 'apply_patch') {
    const targets = fileToolTargets(name, input)
    if (targets.length === 0) return null
    return checkWrites(run, targets, undefined, `工具 ${name} 的目标`)
  }

  return null
}

/**
 * The root a call's write guard checks against: the session's working directory
 * or the deployment default when the call belongs to no session.
 * @param ctx - plugin context with the working-directory service.
 * @param session - the calling session, when any.
 * @returns the absolute project root.
 */
function sessionRoot(ctx: Context, session: Session | undefined): string {
  if (session === undefined) return ctx.workingDirectory.defaultDirectory
  return ctx.workingDirectory.get(session)
}

/**
 * Install the interception pipeline: remember user messages, then deny
 * off-limits writes and direct deletions before a tool runs.
 * @param ctx - plugin context.
 * @param config - plugin config.
 */
export function installIntercept(ctx: Context, config: Config): void {
  const prompts = new Map<Session, string>()
  ctx.on('session/event', (session, event) => {
    if (event.type !== 'user/message') return
    if (event.data.source.kind !== 'user') return
    const text = extractTextContent(event.data.content)
    if (text.trim() === '') return
    prompts.set(session, text.slice(0, PROMPT_LIMIT))
    if (prompts.size > PROMPT_SESSIONS) {
      const oldest = prompts.keys().next().value
      if (oldest !== undefined) prompts.delete(oldest)
    }
  })
  ctx.on('session/disposed', (session) => {
    prompts.delete(session)
  })
  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    const session = exec.agent?.session
    // DSHU carries the target as `environment`; upstream DSH renamed it to `host`.
    const target = exec as {
      readonly environment?: { readonly cwd?: unknown }
      readonly host?: { readonly cwd?: unknown }
    }
    const remote = target.environment !== undefined || target.host !== undefined
    const cwd = target.environment?.cwd ?? target.host?.cwd
    const remoteRoot = typeof cwd === 'string' && cwd.trim() !== '' ? cwd.trim() : null
    const root = remote ? null : sessionRoot(ctx, session)
    const refusal = evaluateCall(exec, {
      config: resolveConfig(config),
      projectRoot: root,
      remote,
      remoteRoot,
      promptText: session === undefined ? undefined : prompts.get(session),
    })
    if (refusal !== null) return { kind: 'deny', reason: refusal }
    return next()
  })
}
