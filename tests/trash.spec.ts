import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { toTrash, trashUsage } from '../src/trash.ts'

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
})
