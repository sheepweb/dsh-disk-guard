/**
 * Cross-platform "move to the trash": the Windows Recycle Bin, the macOS
 * Trash, `gio trash` or the XDG trash on Linux, and a plugin-owned recoverable
 * directory as the last resort. Nothing here deletes a file permanently.
 * @module @deepseek-ai/dsh-disk-guard/trash
 */

import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { dshPath } from '@deepseek-ai/dsh-home-paths'
import { exists, homeDir, humanSize, measure, resolvePath } from './paths.ts'

const POWERSHELL_TIMEOUT_MS = 60_000
const MAX_NAME_TRIES = 1_000
/** Milliseconds between the Windows FILETIME epoch (1601-01-01) and the Unix epoch. */
const FILETIME_EPOCH_OFFSET_MS = 11_644_473_600_000

/**
 * PowerShell snippet that sends each path in `$env:DSH_GUARD_TRASH_PATHS`
 * (JSON array) to the Recycle Bin. Tabs separate the output columns.
 */
const PS_SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  'Add-Type -AssemblyName Microsoft.VisualBasic',
  '$sep = [char]9',
  '$items = $env:DSH_GUARD_TRASH_PATHS | ConvertFrom-Json',
  'foreach ($item in $items) {',
  '  try {',
  '    if ([System.IO.Directory]::Exists($item)) {',
  "      [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($item, 'OnlyErrorDialogs', 'SendToRecycleBin')",
  '    } elseif ([System.IO.File]::Exists($item)) {',
  "      [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($item, 'OnlyErrorDialogs', 'SendToRecycleBin')",
  '    } else {',
  '      Write-Output ("missing" + $sep + $item)',
  '      continue',
  '    }',
  '    Write-Output ("ok" + $sep + $item)',
  '  } catch {',
  '    Write-Output ("fail" + $sep + $item + $sep + $_.Exception.Message)',
  '  }',
  '}',
].join('\n')

/** Outcome of moving one path to the trash. */
export interface TrashResult {
  path: string
  ok: boolean
  /** How the path was removed: `recycle-bin`, `gio-trash`, `xdg-trash`, `finder-trash`, `plugin-trash`, `missing`, `dry-run`. */
  method: string
  /** Destination inside the trash, when the platform reported one. */
  destination: string
  /** Failure text; empty on success. */
  error: string
  /** Measured size in bytes (dry runs only; zero otherwise). */
  size: number
}

/** Options for {@link toTrash}; `platform` and `trashRoot` exist for tests. */
export interface TrashOptions {
  dryRun?: boolean | undefined
  platform?: NodeJS.Platform | undefined
  trashRoot?: string | undefined
}

interface RunResult {
  ok: boolean
  stdout: string
  stderr: string
}

/**
 * Run a child process to completion, collecting stdout and stderr.
 * @param bin - executable name.
 * @param args - arguments.
 * @param options - extra environment and a kill timeout.
 * @returns whether it exited zero and what it printed.
 */
function run(bin: string, args: readonly string[], options: { env?: Record<string, string>; timeout?: number } = {}): Promise<RunResult> {
  return new Promise((resolve) => {
    let child: ReturnType<typeof spawn>
    try {
      child = spawn(bin, [...args], {
        env: options.env === undefined ? undefined : { ...process.env, ...options.env },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      resolve({ ok: false, stdout: '', stderr: String(error) })
      return
    }
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      try {
        child.kill()
      } catch (error) {
        void error // already exited; nothing to stop
      }
    }, options.timeout ?? POWERSHELL_TIMEOUT_MS)
    timer.unref()
    child.stdout?.on('data', (chunk: Buffer | string) => {
      stdout += String(chunk)
    })
    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderr += String(chunk)
    })
    child.on('error', (error: Error) => {
      clearTimeout(timer)
      resolve({ ok: false, stdout, stderr: error.message })
    })
    child.on('close', (code: number | null) => {
      clearTimeout(timer)
      resolve({ ok: code === 0, stdout, stderr })
    })
  })
}

/**
 * Test whether a path is free; only a definite ENOENT counts as free, so an
 * unreadable destination is treated as occupied and never overwritten.
 * @param target - candidate path.
 * @returns whether nothing occupies it.
 */
function vacant(target: string): boolean {
  try {
    fs.lstatSync(target)
    return false
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error ? (error as { code?: unknown }).code : undefined
    return code === 'ENOENT'
  }
}

/**
 * Pick a free name inside a directory, appending ` (n)` before the extension.
 * @param dir - destination directory.
 * @param name - original base name.
 * @returns a free path, or null when none is found.
 */
function uniqueName(dir: string, name: string): string | null {
  const ext = path.extname(name)
  const stem = ext === '' ? name : name.slice(0, -ext.length)
  for (let index = 0; index < MAX_NAME_TRIES; index += 1) {
    const candidate = path.join(dir, index === 0 ? name : `${stem} (${index})${ext}`)
    if (vacant(candidate)) return candidate
  }
  return null
}

/**
 * Rename a path into a trash directory on the same volume. Cross-volume moves
 * (EXDEV) are refused rather than copied: a large directory would copy for a
 * long time and pull another volume's data onto this one.
 * @param target - path to move.
 * @param dir - trash directory.
 * @returns the move outcome.
 */
function moveInto(target: string, dir: string): { ok: true; destination: string } | { ok: false; error: string } {
  try {
    fs.mkdirSync(dir, { recursive: true })
    const destination = uniqueName(dir, path.basename(target))
    if (destination === null) return { ok: false, error: `no free name in ${dir}` }
    fs.renameSync(target, destination)
    return { ok: true, destination }
  } catch (error) {
    const code = typeof error === 'object' && error !== null && 'code' in error ? (error as { code?: unknown }).code : undefined
    if (code === 'EXDEV') {
      return { ok: false, error: 'target is on another volume; move it to the trash manually' }
    }
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
}

/**
 * Timestamp used to name one fallback-trash batch.
 * @returns `YYYYMMDD-HHMMSS` in local time.
 */
function stamp(): string {
  const now = new Date()
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

/**
 * The plugin-owned recoverable trash directory used when the platform trash is unavailable.
 * @param rootOverride - configured `trashDir`, when set.
 * @returns the absolute trash root.
 */
export function fallbackTrashRoot(rootOverride?: string): string {
  return rootOverride !== undefined && rootOverride.trim() !== ''
    ? resolvePath(rootOverride)
    : dshPath('data', 'disk-guard', 'trash')
}

/**
 * Write an XDG `.trashinfo` record so desktop environments can restore a moved path.
 * @param infoDir - the XDG trash `info` directory.
 * @param name - trash entry name.
 * @param target - original absolute path.
 */
function writeTrashInfo(infoDir: string, name: string, target: string): void {
  try {
    fs.mkdirSync(infoDir, { recursive: true })
    const body = [
      '[Trash Info]',
      `Path=${encodeURI(resolvePath(target)).replace(/#/g, '%23')}`,
      `DeletionDate=${new Date().toISOString().replace(/\.\d+Z$/, '')}`,
      '',
    ].join('\n')
    fs.writeFileSync(path.join(infoDir, `${name}.trashinfo`), body, 'utf8')
  } catch (error) {
    void error // the restore record is best effort; the path is already in the trash
  }
}

/**
 * Build the `$I` metadata record that makes a `$R` entry restorable from the
 * Windows Recycle Bin: version 2 header, original size, deletion FILETIME, and
 * the original absolute path as UTF-16LE.
 * @param originalPath - absolute path the entry came from.
 * @param size - original size in bytes; zero for directories.
 * @param deletedAt - deletion time in epoch milliseconds.
 * @returns the `$I` file content.
 */
export function recycleBinRecord(originalPath: string, size: number, deletedAt: number): Buffer {
  const header = Buffer.alloc(24)
  header.writeBigUInt64LE(2n, 0)
  header.writeBigUInt64LE(BigInt(Math.max(0, Math.trunc(size))), 8)
  header.writeBigUInt64LE(BigInt(deletedAt + FILETIME_EPOCH_OFFSET_MS) * 10_000n, 16)
  return Buffer.concat([header, Buffer.from(`${originalPath}\0`, 'utf16le')])
}

/**
 * Read the current user's security identifier, which names the per-user
 * Recycle Bin directory on each drive.
 * @returns the SID, or null when `whoami` cannot report it.
 */
async function windowsSid(): Promise<string | null> {
  const result = await run('whoami.exe', ['/user', '/fo', 'csv', '/nh'], { timeout: 10_000 })
  if (!result.ok) return null
  const match = /"(S-\d-(?:\d+-)+\d+)"/.exec(result.stdout)
  return match?.[1] ?? null
}

/**
 * Write the `$I` record and move the path to its `$R` partner inside the
 * drive's Recycle Bin. This is the same layout the Explorer uses, so the entry
 * is restorable without PowerShell or the VisualBasic file API.
 * @param target - absolute path on the drive.
 * @param binDir - the user's Recycle Bin directory on that drive.
 * @returns the destination, or an error text.
 */
function moveToRecycleBin(target: string, binDir: string): { ok: true; destination: string } | { ok: false; error: string } {
  let stat: fs.Stats
  try {
    stat = fs.lstatSync(target)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) }
  }
  const size = stat.isFile() ? stat.size : 0
  for (let attempt = 0; attempt < MAX_NAME_TRIES; attempt += 1) {
    const id = randomBytes(4).toString('hex').toUpperCase()
    const info = path.join(binDir, `$I${id}`)
    const data = path.join(binDir, `$R${id}`)
    if (!vacant(info) || !vacant(data)) continue
    try {
      fs.writeFileSync(info, recycleBinRecord(target, size, Date.now()), { flag: 'wx' })
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
    try {
      fs.renameSync(target, data)
      return { ok: true, destination: data }
    } catch (error) {
      try {
        fs.unlinkSync(info)
      } catch (cleanup) {
        void cleanup // the orphan record only confuses the Recycle Bin listing
      }
      return { ok: false, error: error instanceof Error ? error.message : String(error) }
    }
  }
  return { ok: false, error: 'no free Recycle Bin name' }
}

/**
 * Send paths to the Windows Recycle Bin without PowerShell, by writing the
 * `$I` metadata record and moving the path to its `$R` partner.
 * @param targets - absolute paths.
 * @returns one result per target.
 */
async function windowsTrashNative(targets: readonly string[]): Promise<TrashResult[]> {
  const sid = await windowsSid()
  if (sid === null) {
    return targets.map(target => ({ path: target, ok: false, method: 'recycle-bin', destination: '', error: 'user SID unavailable', size: 0 }))
  }
  const bins = new Map<string, string | null>()
  const binFor = (target: string): string | null => {
    const root = path.parse(target).root
    if (root === '' || root === path.sep) return null
    if (!bins.has(root)) {
      const candidate = path.join(root, '$Recycle.Bin', sid)
      try {
        fs.accessSync(candidate, fs.constants.W_OK)
        bins.set(root, candidate)
      } catch (error) {
        void error // no accessible Recycle Bin on this drive
        bins.set(root, null)
      }
    }
    return bins.get(root) ?? null
  }
  return targets.map((target) => {
    const binDir = binFor(target)
    if (binDir === null) {
      return { path: target, ok: false, method: 'recycle-bin', destination: '', error: 'no Recycle Bin on this drive', size: 0 }
    }
    const moved = moveToRecycleBin(target, binDir)
    return moved.ok
      ? { path: target, ok: true, method: 'recycle-bin', destination: moved.destination, error: '', size: 0 }
      : { path: target, ok: false, method: 'recycle-bin', destination: '', error: moved.error, size: 0 }
  })
}

/**
 * Send paths to the Windows Recycle Bin through the VisualBasic file API.
 * @param targets - absolute paths.
 * @returns one result per target.
 */
async function windowsTrash(targets: readonly string[]): Promise<TrashResult[]> {
  const result = await run(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_SCRIPT],
    { env: { DSH_GUARD_TRASH_PATHS: JSON.stringify(targets) } },
  )
  if (!result.ok && result.stdout === '') {
    const error = result.stderr.trim() || 'powershell failed'
    return targets.map(target => ({ path: target, ok: false, method: 'recycle-bin', destination: '', error, size: 0 }))
  }
  const lines = result.stdout.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
  return targets.map((target) => {
    const line = lines.find(item => item.endsWith(target) || item.includes(target))
    if (line === undefined) {
      return { path: target, ok: false, method: 'recycle-bin', destination: '', error: result.stderr.trim() || 'no output', size: 0 }
    }
    if (line.startsWith('ok\t')) return { path: target, ok: true, method: 'recycle-bin', destination: '', error: '', size: 0 }
    if (line.startsWith('missing\t')) return { path: target, ok: true, method: 'missing', destination: '', error: '', size: 0 }
    const parts = line.split('\t')
    return { path: target, ok: false, method: 'recycle-bin', destination: '', error: parts[2] ?? 'recycle bin refused', size: 0 }
  })
}

/**
 * Send paths to the XDG trash: `gio trash` when available, then a direct move into `~/.local/share/Trash`.
 * @param targets - absolute paths.
 * @returns one result per target.
 */
async function linuxTrash(targets: readonly string[]): Promise<TrashResult[]> {
  const results: TrashResult[] = []
  const dataHome = process.env.XDG_DATA_HOME ?? path.join(homeDir(), '.local', 'share')
  for (const target of targets) {
    const viaGio = await run('gio', ['trash', '--', target], { timeout: 20_000 })
    if (viaGio.ok) {
      results.push({ path: target, ok: true, method: 'gio-trash', destination: '', error: '', size: 0 })
      continue
    }
    const filesDir = path.join(dataHome, 'Trash', 'files')
    const infoDir = path.join(dataHome, 'Trash', 'info')
    const moved = moveInto(target, filesDir)
    if (moved.ok) {
      writeTrashInfo(infoDir, path.basename(moved.destination), target)
      results.push({ path: target, ok: true, method: 'xdg-trash', destination: moved.destination, error: '', size: 0 })
      continue
    }
    results.push({ path: target, ok: false, method: 'xdg-trash', destination: '', error: moved.error || viaGio.stderr.trim(), size: 0 })
  }
  return results
}

/**
 * Move paths into the macOS `~/.Trash` directory.
 * @param targets - absolute paths.
 * @returns one result per target.
 */
function macTrash(targets: readonly string[]): TrashResult[] {
  const trash = path.join(homeDir(), '.Trash')
  return targets.map((target) => {
    const moved = moveInto(target, trash)
    return moved.ok
      ? { path: target, ok: true, method: 'finder-trash', destination: moved.destination, error: '', size: 0 }
      : { path: target, ok: false, method: 'finder-trash', destination: '', error: moved.error, size: 0 }
  })
}

/**
 * Move paths into one timestamped directory under the fallback trash root.
 * @param targets - absolute paths.
 * @param rootOverride - configured `trashDir`, when set.
 * @returns one result per target.
 */
function fallbackTrash(targets: readonly string[], rootOverride?: string): TrashResult[] {
  const dir = path.join(fallbackTrashRoot(rootOverride), stamp())
  return targets.map((target) => {
    const moved = moveInto(target, dir)
    return moved.ok
      ? { path: target, ok: true, method: 'plugin-trash', destination: moved.destination, error: '', size: 0 }
      : { path: target, ok: false, method: 'plugin-trash', destination: '', error: moved.error, size: 0 }
  })
}

/**
 * Move paths into the trash. Paths that do not exist report `missing`; when the
 * platform trash refuses a path it falls back to the plugin-owned directory.
 * @param targets - paths to move.
 * @param options - dry run, platform override, and fallback trash root.
 * @returns one result per input path.
 */
export async function toTrash(targets: readonly string[], options: TrashOptions = {}): Promise<TrashResult[]> {
  const platform = options.platform ?? process.platform
  const list = targets.map(item => resolvePath(item)).filter(item => item !== '')
  if (list.length === 0) return []
  if (options.dryRun === true) {
    const deadline = Date.now() + 3_000
    const planned: TrashResult[] = []
    for (const target of list) {
      const measured = await measure(target, { deadline })
      planned.push({ path: target, ok: true, method: 'dry-run', destination: '', error: '', size: measured.bytes })
    }
    return planned
  }
  const live = list.filter(target => exists(target))
  const missing: TrashResult[] = list
    .filter(target => !exists(target))
    .map(target => ({ path: target, ok: true, method: 'missing', destination: '', error: '', size: 0 }))
  if (live.length === 0) return missing

  let handled: TrashResult[]
  if (platform === 'win32') {
    handled = await windowsTrash(live)
    const refused = handled.filter(item => !item.ok).map(item => item.path)
    if (refused.length > 0) {
      const native = await windowsTrashNative(refused)
      const byPath = new Map(native.map(item => [item.path, item]))
      handled = handled.map(item => byPath.get(item.path) ?? item)
    }
  } else if (platform === 'darwin') handled = macTrash(live)
  else if (platform === 'linux') handled = await linuxTrash(live)
  else {
    handled = live.map(target => ({ path: target, ok: false, method: 'unsupported', destination: '', error: 'unsupported platform', size: 0 }))
  }

  const retry = handled.filter(item => !item.ok).map(item => item.path)
  if (retry.length > 0) {
    const salvaged = fallbackTrash(retry, options.trashRoot)
    const byPath = new Map(salvaged.map(item => [item.path, item]))
    handled = handled.map(item => byPath.get(item.path) ?? item)
  }
  return [...handled, ...missing]
}

/**
 * Report how much space the fallback trash currently occupies.
 * @param rootOverride - configured `trashDir`, when set.
 * @returns the root, its byte count, and a human-readable size.
 */
export async function trashUsage(rootOverride?: string): Promise<{ root: string; bytes: number; text: string }> {
  const root = fallbackTrashRoot(rootOverride)
  const measured = await measure(root, { deadline: Date.now() + 3_000 })
  return { root, bytes: measured.bytes, text: humanSize(measured.bytes) }
}

/** Outcome of pruning expired fallback-trash batches. */
export interface TrashPruneResult {
  /** Number of batch directories removed. */
  batches: number
  /** Bytes freed by the removal. */
  bytes: number
  /** Human-readable freed size. */
  freed: string
}

/**
 * Remove fallback-trash batches older than the retention window. Only the
 * plugin's own `YYYYMMDD-HHMMSS` batch directories under the fallback trash
 * root are considered; the system Recycle Bin and the XDG trash are never touched.
 * @param rootOverride - configured `trashDir`, when set.
 * @param retentionDays - days to keep a batch; zero or less disables pruning.
 * @param now - current epoch milliseconds.
 * @returns how many batches and bytes were freed.
 */
export async function pruneFallbackTrash(
  rootOverride: string | undefined,
  retentionDays: number,
  now: number = Date.now(),
): Promise<TrashPruneResult> {
  if (!(retentionDays > 0)) return { batches: 0, bytes: 0, freed: humanSize(0) }
  const root = fallbackTrashRoot(rootOverride)
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch (error) {
    void error // no fallback trash yet
    return { batches: 0, bytes: 0, freed: humanSize(0) }
  }
  const cutoff = now - retentionDays * 86_400_000
  let batches = 0
  let bytes = 0
  for (const entry of entries) {
    if (!entry.isDirectory() || !/^\d{8}-\d{6}$/.test(entry.name)) continue
    const dir = path.join(root, entry.name)
    let stat: fs.Stats
    try {
      stat = fs.statSync(dir)
    } catch (error) {
      void error // removed concurrently
      continue
    }
    if (stat.mtimeMs > cutoff) continue
    const measured = await measure(dir, { deadline: Date.now() + 2_000 })
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch (error) {
      void error // a locked entry stays for the next run
      continue
    }
    batches += 1
    bytes += measured.bytes
  }
  return { batches, bytes, freed: humanSize(bytes) }
}

/** The platform identifier this process runs on. */
export const TRASH_PLATFORM: string = os.platform()
