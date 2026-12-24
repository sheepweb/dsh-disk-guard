import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { scanDeps, scanHealth, scanSweep } from '../src/scan.ts'

const dirs: string[] = []

async function scratch(name: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), `dsh-disk-guard-${name}-`))
  dirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

describe('scanSweep', () => {
  it('classifies the draft folder, caches, and stray logs', async () => {
    const root = await scratch('sweep')
    await mkdir(path.join(root, 'Temp', 'draft', 'sub'), { recursive: true })
    await writeFile(path.join(root, 'Temp', 'draft', 'sub', 'f.txt'), 'x'.repeat(10))
    await mkdir(path.join(root, '.pytest_cache'), { recursive: true })
    await writeFile(path.join(root, '.pytest_cache', 'README.md'), 'y'.repeat(20))
    await writeFile(path.join(root, 'app.log'), 'z'.repeat(30))
    const result = await scanSweep(root, { budgetMs: 4_000 })
    const byKind = new Map(result.items.map(item => [item.kind, item]))
    expect([...byKind.keys()].sort()).toEqual(['cache', 'draft', 'log'])
    expect(byKind.get('draft')).toMatchObject({ safe: true, bytes: 10 })
    expect(byKind.get('log')).toMatchObject({ safe: false, bytes: 30 })
    expect(result.totalBytes).toBe(60)
    expect(result.draftDir).toBe(path.join(root, 'Temp', 'draft'))
  })
})

describe('scanDeps', () => {
  it('finds duplicate dependency directories under the project', async () => {
    const root = await scratch('deps')
    const cacheEnv: Record<string, string> = {
      npm_config_cache: path.join(root, 'no-npm-cache'),
      PNPM_STORE_DIR: path.join(root, 'no-pnpm-store'),
      PIP_CACHE_DIR: path.join(root, 'no-pip-cache'),
      UV_CACHE_DIR: path.join(root, 'no-uv-cache'),
      HF_HOME: path.join(root, 'no-hf-home'),
      CARGO_HOME: path.join(root, 'no-cargo-home'),
      GOCACHE: path.join(root, 'no-go-cache'),
      GRADLE_USER_HOME: path.join(root, 'no-gradle-home'),
    }
    const previous = Object.fromEntries(Object.keys(cacheEnv).map(key => [key, process.env[key]]))
    Object.assign(process.env, cacheEnv)
    try {
      await mkdir(path.join(root, 'packages', 'a', 'node_modules'), { recursive: true })
      await writeFile(path.join(root, 'packages', 'a', 'node_modules', 'x.js'), '12345')
      await mkdir(path.join(root, 'packages', 'b', 'node_modules'), { recursive: true })
      await writeFile(path.join(root, 'packages', 'b', 'node_modules', 'y.js'), '123')
      const result = await scanDeps({ projectRoot: root, budgetMs: 3_000 })
      expect(result.nodeModules.map(item => item.relative).sort()).toEqual([
        path.join('packages', 'a', 'node_modules'),
        path.join('packages', 'b', 'node_modules'),
      ])
      expect(result.suggestions.join(' ')).toContain('node_modules')
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) Reflect.deleteProperty(process.env, key)
        else process.env[key] = value
      }
    }
  })
})

describe('scanHealth', () => {
  it('lists the largest project directory above the threshold', async () => {
    const root = await scratch('health')
    await mkdir(path.join(root, 'node_modules', 'pkg'), { recursive: true })
    await writeFile(path.join(root, 'node_modules', 'pkg', 'index.js'), 'x'.repeat(2048))
    const trashRoot = path.join(root, 'trash')
    const result = await scanHealth({ projectRoot: root, scope: 'project', minSizeMB: 0, top: 5, trashRoot })
    expect(result.entries[0]?.label).toBe('项目内 node_modules')
    expect(result.entries[0]?.bytes).toBe(2048)
    expect(result.trash.root).toBe(trashRoot)
  })
})
