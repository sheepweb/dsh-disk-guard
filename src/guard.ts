/**
 * Write-path classifier: decides whether one write target belongs to the
 * project or is a system / desktop / download / temporary junk location. Pure
 * local reasoning; it writes nothing and reaches no network.
 * @module @deepseek-ai/dsh-disk-guard/guard
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { dshHomePath, dshPath, resolveDshHome } from '@deepseek-ai/dsh-home-paths'
import {
  canonicalPath,
  compareKey,
  driveOf,
  expandEnv,
  expandUser,
  homeDir,
  isAbsolutePath,
  isInside,
  resolvePath,
  systemDrive,
  validateProjectRoot,
  TMP_DIRNAME,
} from './paths.ts'
import type { ShellDialect } from './paths.ts'

/** One junk directory together with its canonical location. */
interface JunkEntry {
  raw: string
  canonical: string
}

/**
 * Memoized junk and reserved directory lists for repeated classifications in
 * one interception pass. The lazily built fields are filled on first use.
 */
interface EvalContext {
  junkEntries?: JunkEntry[]
  nestedEntries?: string[]
  exceptionEntries?: string[]
}

const NO_PROJECT_ROOT = 'no project root; destination needs an explicit user request'
const NO_PROJECT_ROOT_RELATIVE = 'relative path without a known project root'
const REMOTE_RELATIVE = 'remote project; relative path resolves on the remote host'
const REMOTE_ABSOLUTE = 'remote project; destination is not a denied junk path'
const REMOTE_BLOCKED = 'remote (SSH) project: no project root check, only desktop/downloads/temp junk paths are blocked'

/**
 * Options that bound one classification.
 */
export interface ClassifyOptions {
  /** Whether the user named this destination in the current turn. */
  explicit?: boolean | undefined
  /** Additional allowed roots; junk and invalid roots are ignored. */
  extraRoots?: readonly string[] | undefined
  /** Shell dialect the path was written for. */
  shell?: ShellDialect | undefined
  /** Whether the write targets a remote (SSH) environment instead of this machine. */
  remote?: boolean | undefined
  /** Remote working directory reported by the environment target, when it names one. */
  remoteRoot?: string | undefined
}

/**
 * Verdict of one classification.
 */
export interface ClassifyResult {
  /** The resolved target path. */
  path: string
  /** The project root used for the decision, or null when none was available. */
  projectRoot: string | null
  /** Whether the write is allowed. */
  allowed: boolean
  /** Why the write was allowed or refused. */
  reasons: string[]
}

/**
 * Resolve the DSH home directories that hold rebuildable or diagnostic data.
 * @returns absolute paths of the DSH junk roots.
 */
function dshJunkRoots(): string[] {
  return [dshPath('cache'), dshPath('state'), dshPath('backup'), dshHomePath('logs')]
}

/**
 * DSH home directories that may never act as an allowed exception root.
 * @returns absolute paths of the DSH data directories.
 */
function dshDataDirs(): string[] {
  return [resolveDshHome(), dshPath('config'), dshPath('data'), dshPath('state'), dshPath('cache'), dshPath('backup')]
}

/**
 * Resolve a list of paths, drop empties, and remove case-folded duplicates.
 * @param items - candidate paths.
 * @returns the unique resolved paths.
 */
function uniquePaths(items: readonly (string | null | undefined)[]): string[] {
  const unique: string[] = []
  const seen = new Set<string>()
  for (const item of items) {
    if (item === null || item === undefined || item === '') continue
    const resolved = resolvePath(item)
    const key = compareKey(resolved)
    if (seen.has(key)) continue
    seen.add(key)
    unique.push(resolved)
  }
  return unique
}

/**
 * Read the XDG user directory map, if the host has one.
 * @param home - absolute home directory.
 * @returns lowercase XDG key to absolute directory.
 */
function readXdgUserDirs(home: string): Record<string, string> {
  const file = path.join(home, '.config', 'user-dirs.dirs')
  const out: Record<string, string> = {}
  let text = ''
  try {
    const stat = fs.statSync(file)
    if (!stat.isFile() || stat.size > 64 * 1024) return out
    text = fs.readFileSync(file, 'utf8')
  } catch {
    return out
  }
  for (const line of text.split(/\r?\n/)) {
    const match = /^XDG_([A-Z_]+)_DIR="?([^"]+)"?/.exec(line)
    if (match === null) continue
    const key = (match[1] ?? '').toLowerCase()
    let value = expandEnv(match[2] ?? '')
    if (value.startsWith('$HOME')) value = home + value.slice(5)
    out[key] = value
  }
  return out
}

const USER_MEDIA_XDG: Readonly<Record<string, string>> = {
  Desktop: 'desktop',
  Downloads: 'download',
  Documents: 'documents',
  Pictures: 'pictures',
  Music: 'music',
  Videos: 'videos',
  Movies: 'videos',
}

/**
 * The user's media directories (desktop, downloads, documents, and friends).
 * @param home - absolute home directory.
 * @returns absolute media directories.
 */
function userMediaRoots(home: string): string[] {
  const xdg = readXdgUserDirs(home)
  const roots = Object.entries(USER_MEDIA_XDG).map(([name, xdgKey]) => xdg[xdgKey] ?? path.join(home, name))
  roots.push(path.join(home, 'OneDrive', 'Desktop'))
  roots.push(path.join(home, 'OneDrive', 'Documents'))
  roots.push(path.join(home, 'OneDrive', 'Downloads'))
  const pub = process.env.PUBLIC
  if (pub !== undefined && pub !== '') {
    roots.push(path.join(pub, 'Desktop'))
    roots.push(path.join(pub, 'Documents'))
    roots.push(path.join(pub, 'Downloads'))
  }
  return roots
}

/**
 * Windows system directories that must never receive project junk.
 * @returns absolute paths; empty on other platforms.
 */
function windowsSystemRoots(): (string | undefined)[] {
  if (!process.platform.startsWith('win')) return []
  const systemRoot = process.env.SystemRoot ?? process.env.windir
  const driveRoot = process.platform === 'win32' ? `${systemDrive()}\\` : ''
  const localAppData = process.env.LOCALAPPDATA
  return [
    process.env.TEMP,
    process.env.TMP,
    process.env.TMPDIR,
    localAppData === undefined || localAppData === '' ? undefined : path.join(localAppData, 'Temp'),
    systemRoot === undefined ? undefined : path.join(systemRoot, 'Temp'),
    systemRoot,
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.ProgramW6432,
    process.env.ProgramData,
    driveRoot === '' ? undefined : path.join(driveRoot, 'Temp'),
    driveRoot === '' ? undefined : path.join(driveRoot, 'Windows'),
  ]
}

/**
 * POSIX system directories that must never receive project junk.
 * @returns absolute paths; empty on Windows.
 */
function posixSystemRoots(): string[] {
  if (process.platform.startsWith('win')) return []
  return [
    '/tmp',
    '/var/tmp',
    '/var/cache',
    '/var/log',
    '/private/tmp',
    '/private/var/tmp',
    '/usr',
    '/bin',
    '/sbin',
    '/etc',
    '/opt',
    '/System',
    '/Library',
    '/Applications',
  ]
}

/**
 * Every directory that counts as a junk destination: media folders, system
 * temp, system trees, and the DSH home's own diagnostic directories.
 * @returns unique absolute junk roots.
 */
export function junkRoots(): string[] {
  const home = homeDir()
  const roots: (string | undefined)[] = [
    ...userMediaRoots(home),
    os.tmpdir(),
    path.join(home, 'AppData', 'Local', 'Temp'),
    path.join(home, 'Library', 'Caches'),
    path.join(home, 'Library', 'Logs'),
    path.join(home, '.cache'),
    process.env.XDG_CACHE_HOME,
    ...dshJunkRoots(),
    ...windowsSystemRoots(),
    ...posixSystemRoots(),
    process.env.TEMP,
    process.env.TMP,
    process.env.TMPDIR,
  ]
  return uniquePaths(roots)
}

/**
 * Build the canonical junk-directory list for one evaluation context.
 * @param context - memoized context receiving the list.
 * @returns canonical junk directories.
 */
function junkEntriesOf(context: EvalContext): JunkEntry[] {
  if (context.junkEntries !== undefined) return context.junkEntries
  const entries: JunkEntry[] = []
  for (const raw of junkRoots()) {
    const info = canonicalPath(raw)
    if (info.ok) entries.push({ raw, canonical: info.path })
  }
  context.junkEntries = entries
  return entries
}

/**
 * Directories whose subtrees are reserved: no write and no project root may
 * land inside them.
 * @param context - memoized context receiving the list.
 * @returns canonical reserved directories.
 */
function nestedReservedEntries(context: EvalContext): string[] {
  if (context.nestedEntries !== undefined) return context.nestedEntries
  const home = homeDir()
  const nested = uniquePaths([
    os.tmpdir(),
    path.join(home, 'AppData', 'Local', 'Temp'),
    process.env.TEMP,
    process.env.TMP,
    process.env.TMPDIR,
    process.env.SystemRoot,
    process.env.windir,
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.ProgramW6432,
    process.env.ProgramData,
    ...dshDataDirs(),
    ...(process.platform.startsWith('win') ? [] : posixSystemRoots()),
  ])
  const entries: string[] = []
  for (const root of nested) {
    const info = canonicalPath(root)
    if (info.ok) entries.push(info.path)
  }
  context.nestedEntries = entries
  return entries
}

/**
 * Test whether a path is a filesystem root.
 * @param target - path to test.
 * @returns whether it is a drive or filesystem root.
 */
function isFilesystemRoot(target: string): boolean {
  const resolved = resolvePath(target)
  return compareKey(resolved) === compareKey(path.parse(resolved).root)
}

/**
 * Test whether a path ends in a directory literally named `Temp`.
 * @param target - path to test.
 * @returns whether the final segment is `Temp`.
 */
function isTempDumpName(target: string): boolean {
  return path.basename(resolvePath(target)).toLowerCase() === TMP_DIRNAME.toLowerCase()
}

/**
 * Test whether a path is a reserved directory: a filesystem root, a `Temp`
 * directory, the home, the DSH home, an agent config directory, a junk root,
 * or anything inside a reserved system tree.
 * @param target - path to test.
 * @param context - evaluation context; a fresh one is built when omitted.
 * @returns whether the directory is reserved.
 */
export function isReservedRoot(target: string, context: EvalContext = {}): boolean {
  const home = homeDir()
  const resolved = resolvePath(target)
  if (isFilesystemRoot(resolved) || isTempDumpName(resolved)) return true
  const infoTarget = canonicalPath(resolved)
  const canonicalTarget = infoTarget.ok ? infoTarget.path : resolved
  const exact = uniquePaths([
    home,
    ...dshDataDirs(),
    path.join(home, '.pi'),
    path.join(home, '.claude'),
    path.join(home, '.agents'),
    path.join(home, 'AppData'),
    path.join(home, 'AppData', 'Local'),
    path.join(home, 'AppData', 'Roaming'),
    path.join(home, 'AppData', 'LocalLow'),
    process.env.LOCALAPPDATA,
    process.env.APPDATA,
  ])
  if (exact.some((item) => {
    const info = canonicalPath(item)
    const compared = info.ok ? info.path : item
    return compareKey(compared) === compareKey(canonicalTarget)
  })) return true
  if (junkEntriesOf(context).some(entry => compareKey(entry.canonical) === compareKey(canonicalTarget))) return true
  return nestedReservedEntries(context).some(root =>
    compareKey(root) === compareKey(canonicalTarget) || isInside(canonicalTarget, root))
}

/**
 * Validate an extra allowed root: absolute, canonicalizable, and not inside a junk directory.
 * @param input - configured root.
 * @param context - evaluation context.
 * @returns the resolved root, or null when it is not safe to allow.
 */
export function safeAllowedRoot(input: string, context: EvalContext = {}): string | null {
  const expanded = expandUser(input)
  if (!isAbsolutePath(expanded)) return null
  const resolved = resolvePath(expanded)
  const info = canonicalPath(resolved)
  if (!info.ok || isFilesystemRoot(info.path)) return null
  const blocked = junkEntriesOf(context).some(entry => isInside(info.path, entry.canonical))
  return blocked ? null : resolved
}

/**
 * Agent-owned configuration paths that only an explicit user request may target.
 * @param context - memoized context receiving the list.
 * @returns absolute exception directories.
 */
function allowedExceptions(context: EvalContext): string[] {
  if (context.exceptionEntries !== undefined) return context.exceptionEntries
  const home = homeDir()
  const entries = uniquePaths([
    path.join(home, '.pi', 'agent'),
    path.join(home, '.claude', 'skills'),
    path.join(home, '.agents', 'skills'),
    dshPath('config'),
    dshHomePath('skills'),
    dshHomePath('profiles'),
  ])
  context.exceptionEntries = entries
  return entries
}

/**
 * Canonicalize a root and test whether a target lies inside it.
 * @param target - canonical target path.
 * @param root - root directory.
 * @returns whether target is inside root.
 */
function safeRelativeTo(target: string, root: string): boolean {
  const info = canonicalPath(root)
  return info.ok && isInside(target, info.path)
}

/**
 * The project-local scratch layout under a project root.
 * @param projectRoot - absolute project root.
 * @param tempDir - scratch directory name relative to the root (default `Temp`).
 * @returns the Temp directory and its four subdirectories.
 */
export function tmpLayout(
  projectRoot: string,
  tempDir: string = TMP_DIRNAME,
): { tmp: string; tests: string; scripts: string; cache: string; out: string } {
  const tmp = path.join(resolvePath(projectRoot), tempDir)
  return {
    tmp,
    tests: path.join(tmp, 'tests'),
    scripts: path.join(tmp, 'scripts'),
    cache: path.join(tmp, 'cache'),
    out: path.join(tmp, 'out'),
  }
}

/**
 * Environment assignments that redirect temp files and tool caches into the project Temp.
 * @param options - project root and scratch directory name.
 * @returns variable name to value.
 */
export function envAssignments(options: { projectRoot: string; tempDir?: string }): Record<string, string> {
  const layout = tmpLayout(options.projectRoot, options.tempDir)
  const ephemeral = layout.tmp
  const cache = layout.cache
  return {
    TMP: ephemeral,
    TEMP: ephemeral,
    TMPDIR: ephemeral,
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONPYCACHEPREFIX: path.join(ephemeral, 'pycache'),
    PIP_CACHE_DIR: path.join(cache, 'pip'),
    UV_CACHE_DIR: path.join(cache, 'uv'),
    npm_config_cache: path.join(cache, 'npm'),
    npm_config_tmp: ephemeral,
    GOCACHE: path.join(cache, 'go'),
    GOTMPDIR: ephemeral,
    XDG_CACHE_HOME: cache,
    CARGO_TARGET_DIR: path.join(layout.tmp, 'target'),
    HF_HOME: path.join(cache, 'huggingface'),
  }
}

/**
 * The default env script dialect for this platform.
 * @returns `powershell` on Windows, `bash` elsewhere.
 */
export function defaultShell(): 'powershell' | 'bash' {
  return process.platform === 'win32' ? 'powershell' : 'bash'
}

/**
 * The env script dialect accepted by {@link formatEnv}.
 */
export type EnvDialect = 'powershell' | 'cmd' | 'bash' | 'json'

/**
 * Quote one value for bash.
 * @param value - arbitrary text.
 * @returns a single-quoted literal.
 */
function bashQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`
}

/**
 * Quote one value for PowerShell.
 * @param value - arbitrary text.
 * @returns a single-quoted literal.
 */
function powershellQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`
}

/**
 * Render environment assignments as a script for one shell dialect.
 * @param mapping - variable name to value; names must be identifier-like.
 * @param shell - target dialect; defaults to {@link defaultShell}.
 * @returns the script text.
 */
export function formatEnv(mapping: Readonly<Record<string, string>>, shell?: EnvDialect): string {
  const dialect = shell ?? defaultShell()
  const entries = Object.entries(mapping)
  for (const [key] of entries) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw new Error(`invalid environment variable name: ${key}`)
  }
  if (dialect === 'json') return `${JSON.stringify(mapping, null, 2)}\n`
  if (dialect === 'powershell') {
    return `${entries.map(([key, value]) => `$env:${key} = ${powershellQuote(value)}`).join('\n')}\n`
  }
  if (dialect === 'cmd') {
    for (const [, value] of entries) {
      if (/["%!\0\r\n]/.test(value)) {
        throw new Error('cmd env assignments cannot contain double quotes, percent signs, exclamation marks, or control characters')
      }
    }
    return `${entries.map(([key, value]) => `set "${key}=${value}"`).join('\r\n')}\r\n`
  }
  return `${entries.map(([key, value]) => `export ${key}=${bashQuote(value)}`).join('\n')}\n`
}

/**
 * Decide one absolute target against the root, extras, exceptions, and junk lists.
 * @param target - absolute target path.
 * @param root - canonical project root, or null when no root is available.
 * @param extras - validated extra allowed roots.
 * @param explicit - whether the user named this destination.
 * @param context - evaluation context.
 * @param remote - whether the write targets a remote environment.
 * @returns the verdict.
 */
function judgeAbsolute(
  target: string,
  root: string | null,
  extras: readonly string[],
  explicit: boolean,
  context: EvalContext,
  remote: boolean,
): ClassifyResult {
  const targetInfo = canonicalPath(target)
  if (!targetInfo.ok) {
    return { path: target, projectRoot: root, allowed: false, reasons: ['path could not be safely canonicalized'] }
  }

  const canonicalTarget = targetInfo.path
  let canonicalRoot: string | null = null

  if (root !== null) {
    const rootInfo = canonicalPath(root)
    if (!rootInfo.ok) {
      return { path: target, projectRoot: root, allowed: false, reasons: ['project root could not be canonicalized'] }
    }
    canonicalRoot = rootInfo.path
    if (isInside(canonicalTarget, canonicalRoot)) {
      return { path: target, projectRoot: root, allowed: true, reasons: ['inside project root'] }
    }
  }

  for (const extra of extras) {
    if (safeRelativeTo(canonicalTarget, extra)) {
      return { path: target, projectRoot: root, allowed: true, reasons: [`inside allowed root ${extra}`] }
    }
  }

  if (allowedExceptions(context).some(exception => safeRelativeTo(canonicalTarget, exception))) {
    return {
      path: target,
      projectRoot: root,
      allowed: explicit,
      reasons: explicit
        ? ['agent-home exception']
        : ['outside project root', 'home-config path needs an explicit user request'],
    }
  }

  const reasons: string[] = root === null ? [] : ['outside project root']
  const targetDrive = driveOf(canonicalTarget)
  const rootDrive = canonicalRoot === null ? '' : driveOf(canonicalRoot)
  const osDrive = systemDrive()

  if (targetDrive !== '' && rootDrive !== '' && targetDrive !== rootDrive) {
    reasons.push(`different volume ${targetDrive} vs project ${rootDrive}`)
    if (osDrive !== '' && targetDrive === osDrive) reasons.push('system volume is blocked for project junk')
  }

  for (const entry of junkEntriesOf(context)) {
    if (isInside(canonicalTarget, entry.canonical)) {
      reasons.push(`system/user junk path ${entry.raw}`)
      break
    }
  }

  const blockedByPolicy = reasons.some(reason =>
    reason.startsWith('system/user junk path') || reason.includes('system volume is blocked'))

  if (root === null && !blockedByPolicy) {
    if (remote) return { path: target, projectRoot: null, allowed: true, reasons: [REMOTE_ABSOLUTE, ...reasons] }
    return {
      path: target,
      projectRoot: null,
      allowed: explicit,
      reasons: explicit
        ? ['explicit destination named by the user; no project root', ...reasons]
        : [NO_PROJECT_ROOT, ...reasons],
    }
  }

  if (explicit && !blockedByPolicy) {
    return { path: target, projectRoot: root, allowed: true, reasons: ['explicit destination named by the user', ...reasons] }
  }

  return { path: target, projectRoot: root, allowed: false, reasons }
}

/**
 * Classify one write destination. With a project root, relative paths resolve
 * against it and everything inside it is allowed. Without a root, relative
 * paths are refused; in remote mode relative paths resolve on the remote host
 * and only junk destinations are refused.
 * @param inputPath - raw destination.
 * @param projectRoot - validated project root, or null.
 * @param options - explicit flag, extra allowed roots, shell dialect, and remote mode.
 * @returns the verdict.
 */
export function classify(inputPath: string, projectRoot: string | null, options: ClassifyOptions = {}): ClassifyResult {
  const context: EvalContext = {}
  const extras = (options.extraRoots ?? [])
    .map(item => safeAllowedRoot(item, context))
    .filter((item): item is string => item !== null)
  const remote = options.remote === true
  const explicit = options.explicit === true
  const raw = inputPath
  const remoteRoot = typeof options.remoteRoot === 'string' && options.remoteRoot.trim() !== ''
    ? options.remoteRoot.trim()
    : null

  if (remote && remoteRoot !== null) return classifyRemote(raw, remoteRoot)

  if (projectRoot === null || projectRoot === '') {
    if (remote && !isAbsolutePath(expandUser(raw))) {
      return { path: raw, projectRoot: null, allowed: true, reasons: [REMOTE_RELATIVE] }
    }
    const target = resolvePath(raw, process.cwd(), options.shell)
    if (!isAbsolutePath(expandUser(raw))) {
      return { path: target, projectRoot: null, allowed: false, reasons: [NO_PROJECT_ROOT_RELATIVE] }
    }
    const verdict = judgeAbsolute(target, null, extras, explicit, context, remote)
    if (remote && !verdict.allowed) verdict.reasons.unshift(REMOTE_BLOCKED)
    return verdict
  }

  const rootPolicy = validateProjectRoot(projectRoot)
  if (!rootPolicy.ok) {
    const fallbackRoot = resolvePath(projectRoot)
    const target = resolvePath(raw, fallbackRoot, options.shell)
    return { path: target, projectRoot: fallbackRoot, allowed: false, reasons: [rootPolicy.error] }
  }

  const effectiveRoot = rootPolicy.projectRoot
  const target = resolvePath(raw, effectiveRoot, options.shell)
  return judgeAbsolute(target, effectiveRoot, extras, explicit, context, false)
}

/** Path flavor of a remote host: `path.posix` or `path.win32`. */
type RemotePathStyle = typeof path.posix

/**
 * Pick the path flavor of a remote working directory: Windows when it starts
 * with a drive or a UNC prefix, POSIX otherwise.
 * @param root - remote working directory.
 * @returns `path.win32` or `path.posix`.
 */
function remoteStyle(root: string): RemotePathStyle {
  return /^[a-zA-Z]:[\\/]/.test(root) || root.startsWith('\\\\') ? path.win32 : path.posix
}

/**
 * Whether a remote path is absolute under the given flavor.
 * @param value - path text.
 * @param style - path flavor of the remote host.
 * @returns whether it is absolute.
 */
function remoteAbsolute(value: string, style: RemotePathStyle): boolean {
  return style === path.win32 ? /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith('\\\\') : value.startsWith('/')
}

/**
 * String-level containment test for a remote path: no local filesystem access,
 * because the path names a directory on another host.
 * @param target - normalized remote target.
 * @param root - normalized remote root.
 * @param style - path flavor of the remote host.
 * @returns whether target lies at or below root.
 */
function remoteInside(target: string, root: string, style: RemotePathStyle): boolean {
  const rel = style.relative(root, target)
  if (rel === '') return true
  if (style.isAbsolute(rel)) return false
  return rel !== '..' && !rel.startsWith(`..${style.sep}`)
}

/**
 * Classify a write inside a remote environment that reported its working
 * directory: paths under that directory are allowed, junk directories stay
 * refused, and the rest passes because this host cannot canonicalize a remote path.
 * @param raw - raw destination text.
 * @param remoteRoot - remote working directory.
 * @returns the verdict.
 */
function classifyRemote(raw: string, remoteRoot: string): ClassifyResult {
  const style = remoteStyle(remoteRoot)
  const root = style.resolve(remoteRoot)
  const target = remoteAbsolute(raw, style) ? style.normalize(raw) : style.resolve(root, raw)
  if (remoteInside(target, root, style)) {
    return { path: target, projectRoot: root, allowed: true, reasons: ['inside remote project root'] }
  }
  for (const junk of remoteJunkRoots(root, style)) {
    if (remoteInside(target, junk, style)) {
      return { path: target, projectRoot: root, allowed: false, reasons: [`system/user junk path ${junk}`, REMOTE_BLOCKED] }
    }
  }
  return { path: target, projectRoot: root, allowed: true, reasons: [REMOTE_ABSOLUTE, 'outside remote project root'] }
}

/**
 * Junk directories of the remote host, derived from its working directory:
 * the system temp and system trees, plus the user media folders of the home
 * directory that contains the project. This host cannot read the remote
 * platform's own directory settings, so the list is a name-based approximation.
 * @param root - normalized remote working directory.
 * @param style - path flavor of the remote host.
 * @returns normalized remote junk roots.
 */
function remoteJunkRoots(root: string, style: RemotePathStyle): string[] {
  const roots: string[] = []
  const push = (value: string): void => { roots.push(style.resolve(value)) }
  if (style === path.win32) {
    const drive = /^([a-zA-Z]:)/.exec(root)?.[1] ?? 'C:'
    push(`${drive}\\Windows`)
    push(`${drive}\\Program Files`)
    push(`${drive}\\Program Files (x86)`)
    push(`${drive}\\ProgramData`)
    const home = /^([a-zA-Z]:\\Users\\[^\\]+)/.exec(root)?.[1]
    if (home !== undefined) {
      for (const name of ['Desktop', 'Downloads', 'Documents', 'Pictures', 'Music', 'Videos']) push(`${home}\\${name}`)
    }
    return roots
  }
  push('/tmp')
  push('/var/tmp')
  push('/usr')
  push('/etc')
  push('/opt')
  push('/Applications')
  const home = /^(\/home\/[^/]+|\/Users\/[^/]+)/.exec(root)?.[1]
  if (home !== undefined) {
    for (const name of ['Desktop', 'Downloads', 'Documents', 'Pictures', 'Music', 'Videos']) push(`${home}/${name}`)
  }
  return roots
}
