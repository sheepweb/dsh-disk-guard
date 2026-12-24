import { mkdir, mkdtemp, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { classify, envAssignments, formatEnv, tmpLayout } from '../src/guard.ts'
import { draftDir, homeDir, humanSize, validateProjectRoot } from '../src/paths.ts'

const tempDirs: string[] = []

async function scratch(name: string): Promise<string> {
  const dir = await realpath(await mkdtemp(path.join(tmpdir(), `dsh-disk-guard-${name}-`)))
  tempDirs.push(dir)
  return dir
}

afterAll(async () => {
  for (const dir of tempDirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

describe('classify', () => {
  it('allows writes inside the project root, including the project Temp', async () => {
    const root = await scratch('proj')
    await mkdir(path.join(root, 'Temp', 'draft'), { recursive: true })
    expect(classify(path.join(root, 'src', 'a.ts'), root)).toMatchObject({ allowed: true, reasons: ['inside project root'] })
    expect(classify('Temp/draft/out.txt', root)).toMatchObject({ allowed: true, reasons: ['inside project root'] })
  })

  it('refuses junk destinations even when the user is explicit', async () => {
    const root = await scratch('proj')
    const tempTarget = path.join(tmpdir(), 'dsh-disk-guard-junk-target', 'x.txt')
    const tempVerdict = classify(tempTarget, root, { explicit: true })
    expect(tempVerdict.allowed).toBe(false)
    expect(tempVerdict.reasons.join(';')).toContain('system/user junk path')
    const desktopVerdict = classify(path.join(homeDir(), 'Desktop', 'x.txt'), root, { explicit: true })
    expect(desktopVerdict.allowed).toBe(false)
    expect(desktopVerdict.reasons.join(';')).toContain('system/user junk path')
  })

  it('refuses relative paths when no project root is known', () => {
    expect(classify('out.txt', null)).toMatchObject({
      allowed: false,
      reasons: ['relative path without a known project root'],
    })
  })

  it('allows relative paths in remote mode and still blocks junk absolute paths', () => {
    expect(classify('Temp/out.txt', null, { remote: true })).toMatchObject({
      allowed: true,
      reasons: ['remote project; relative path resolves on the remote host'],
    })
    const blocked = classify(path.join(tmpdir(), 'dsh-disk-guard-junk-target', 'x.txt'), null, { remote: true })
    expect(blocked.allowed).toBe(false)
    expect(blocked.reasons[0]).toContain('remote (SSH) project')
  })

  it('uses a reported remote working directory as the project root', () => {
    const root = '/home/alice/app'
    expect(classify('Temp/out.txt', null, { remote: true, remoteRoot: root })).toMatchObject({
      allowed: true,
      projectRoot: root,
      reasons: ['inside remote project root'],
    })
    expect(classify('/home/alice/app/src/a.ts', null, { remote: true, remoteRoot: root })).toMatchObject({
      allowed: true,
      reasons: ['inside remote project root'],
    })
    const junk = classify('/home/alice/Desktop/x.txt', null, { remote: true, remoteRoot: root })
    expect(junk.allowed).toBe(false)
    expect(junk.reasons.join(';')).toContain('system/user junk path')
    expect(classify('/tmp/x.txt', null, { remote: true, remoteRoot: root }).allowed).toBe(false)
    expect(classify('C:\\work\\app\\Temp\\x.txt', null, { remote: true, remoteRoot: 'C:\\work\\app' })).toMatchObject({
      allowed: true,
      reasons: ['inside remote project root'],
    })
  })

  it('allows an explicitly requested agent-config path but not without the request', async () => {
    const root = await scratch('proj')
    const target = path.join(homeDir(), '.pi', 'agent', 'AGENTS.md')
    expect(classify(target, root).allowed).toBe(false)
    expect(classify(target, root, { explicit: true })).toMatchObject({ allowed: true })
  })

  it('honours extra allowed roots and refuses to whitelist a junk root', async () => {
    const root = await scratch('proj')
    const extra = path.join(homeDir(), 'disk-guard-extra-root')
    const target = path.join(extra, 'sub', 'file.txt')
    expect(classify(target, root, { extraRoots: [extra] })).toMatchObject({ allowed: true })
    expect(classify(path.join(tmpdir(), 'x.txt'), root, { extraRoots: [tmpdir()] }).allowed).toBe(false)
  })

  it('refuses a symlink that escapes the project', async () => {
    const scratchDir = await scratch('symlink')
    const root = path.join(scratchDir, 'project')
    const outside = path.join(scratchDir, 'outside')
    await mkdir(root, { recursive: true })
    await mkdir(outside, { recursive: true })
    try {
      await symlink(outside, path.join(root, 'link'), 'junction')
    } catch {
      return // directory links need privileges on some hosts
    }
    const verdict = classify(path.join(root, 'link', 'x.txt'), root)
    expect(verdict.allowed).toBe(false)
    expect(verdict.reasons.join(';')).toContain('system/user junk path')
  })
})

describe('project roots and layout', () => {
  it('rejects a filesystem root and the home directory', () => {
    expect(validateProjectRoot(path.parse(homeDir()).root).ok).toBe(false)
    expect(validateProjectRoot(homeDir()).ok).toBe(false)
  })

  it('accepts an existing project directory', async () => {
    const root = await scratch('proj')
    expect(validateProjectRoot(root)).toEqual({ ok: true, projectRoot: root })
  })

  it('keeps the draft folder inside the project', () => {
    expect(draftDir('/proj', '../evil')).toMatchObject({ ok: false })
    expect(draftDir('/proj', '/absolute')).toMatchObject({ ok: false })
    expect(draftDir('/proj', 'Temp/draft')).toMatchObject({ ok: true, relative: path.join('Temp', 'draft') })
  })

  it('derives the Temp layout from the project root', async () => {
    const root = await scratch('proj')
    const layout = tmpLayout(root)
    expect(layout.tmp).toBe(path.join(root, 'Temp'))
    expect(layout.tests).toBe(path.join(root, 'Temp', 'tests'))
    expect(layout.scripts).toBe(path.join(root, 'Temp', 'scripts'))
    expect(layout.cache).toBe(path.join(root, 'Temp', 'cache'))
    expect(layout.out).toBe(path.join(root, 'Temp', 'out'))
  })
})

describe('temp_env rendering', () => {
  it('routes temp variables and caches into the project Temp', async () => {
    const root = await scratch('proj')
    const env = envAssignments({ projectRoot: root })
    expect(env.TMP).toBe(path.join(root, 'Temp'))
    expect(env.TMPDIR).toBe(path.join(root, 'Temp'))
    expect(env.PIP_CACHE_DIR).toBe(path.join(root, 'Temp', 'cache', 'pip'))
    expect(env.HF_HOME).toBe(path.join(root, 'Temp', 'cache', 'huggingface'))
  })

  it('quotes per dialect and formats json', () => {
    expect(formatEnv({ FOO: "a'b" }, 'bash')).toBe("export FOO='a'\\''b'\n")
    expect(formatEnv({ FOO: "a'b" }, 'powershell')).toBe("$env:FOO = 'a''b'\n")
    expect(formatEnv({ A: '1' }, 'cmd')).toBe('set "A=1"\r\n')
    expect(formatEnv({ A: '1' }, 'json')).toBe('{\n  "A": "1"\n}\n')
    expect(() => formatEnv({ A: '50%' }, 'cmd')).toThrow()
  })
})

describe('humanSize', () => {
  it('formats byte counts', () => {
    expect(humanSize(0)).toBe('0 B')
    expect(humanSize(-5)).toBe('0 B')
    expect(humanSize(1536)).toBe('1.50 KB')
    expect(humanSize(1048576)).toBe('1.00 MB')
  })
})
