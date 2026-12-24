import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { pruneFallbackTrash, recycleBinRecord, toTrash, trashUsage } from '../src/trash.ts'

const dirs: string[] = []

async function scratch(name: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), `dsh-disk-guard-${name}-`))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

describe('toTrash', () => {
  it('reports a dry run with the measured size and moves nothing', async () => {
    const dir = await scratch('dry')
    const file = path.join(dir, 'a.txt')
    await writeFile(file, 'hello')
    const [item] = await toTrash([file], { dryRun: true })
    expect(item).toMatchObject({ ok: true, method: 'dry-run', path: file, size: 5 })
    expect(await readdir(dir)).toEqual(['a.txt'])
  })

  it('reports missing paths without failing', async () => {
    const dir = await scratch('miss')
    const file = path.join(dir, 'gone.txt')
    expect(await toTrash([file])).toEqual([
      { path: file, ok: true, method: 'missing', destination: '', error: '', size: 0 },
    ])
  })

  it('falls back to the plugin trash directory when the platform trash is unavailable', async () => {
    const dir = await scratch('fallback')
    const trashRoot = path.join(dir, 'trash')
    const first = path.join(dir, 'one', 'same.txt')
    const second = path.join(dir, 'two', 'same.txt')
    await mkdir(path.dirname(first), { recursive: true })
    await mkdir(path.dirname(second), { recursive: true })
    await writeFile(first, 'a')
    await writeFile(second, 'b')
    const results = await toTrash([first, second], { platform: 'aix', trashRoot })
    expect(results.map(item => [item.ok, item.method])).toEqual([
      [true, 'plugin-trash'],
      [true, 'plugin-trash'],
    ])
    expect(new Set(results.map(item => item.destination)).size).toBe(2)
    expect(results[0]?.destination.startsWith(path.join(trashRoot))).toBe(true)
    expect(await trashUsage(trashRoot)).toMatchObject({ root: trashRoot, bytes: 2 })
  })

  it('writes a version 2 Recycle Bin $I record with the original path', () => {
    const record = recycleBinRecord('C:\\Users\\gary\\a.txt', 1234, Date.UTC(2026, 0, 1))
    expect(record.readBigUInt64LE(0)).toBe(2n)
    expect(record.readBigUInt64LE(8)).toBe(1234n)
    // 2026-01-01T00:00:00Z in FILETIME units (100 ns since 1601-01-01).
    expect(record.readBigUInt64LE(16)).toBe((BigInt(Date.UTC(2026, 0, 1)) + 11_644_473_600_000n) * 10_000n)
    expect(record.subarray(24).toString('utf16le')).toBe('C:\\Users\\gary\\a.txt\0')
  })

  it('prunes only fallback-trash batches older than the retention window', async () => {
    const dir = await scratch('prune')
    const trashRoot = path.join(dir, 'trash')
    const oldBatch = path.join(trashRoot, '20200101-000000')
    const newBatch = path.join(trashRoot, '20990101-000000')
    await mkdir(oldBatch, { recursive: true })
    await mkdir(newBatch, { recursive: true })
    await writeFile(path.join(oldBatch, 'a.txt'), 'old')
    await writeFile(path.join(newBatch, 'b.txt'), 'new')
    const past = new Date(Date.now() - 90 * 86_400_000)
    await utimes(oldBatch, past, past)
    const pruned = await pruneFallbackTrash(trashRoot, 30)
    expect(pruned).toMatchObject({ batches: 1, bytes: 3 })
    expect(await readdir(trashRoot)).toEqual(['20990101-000000'])
    expect(await pruneFallbackTrash(trashRoot, 0)).toMatchObject({ batches: 0, bytes: 0 })
  })
})
