import { mkdir, mkdtemp, readdir, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ContentBlock, ToolCallId } from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import { renderContextSnapshot, renderPrompt } from '@deepseek-ai/dsh-system-prompt'
import { defineContentToolFixture, executeToolFixture } from '@deepseek-ai/dsh-tool-testkit'
import { afterEach, describe, expect, it } from 'vitest'
import * as diskGuard from '@deepseek-ai/dsh-disk-guard'
import { DAY_MS, writeState } from '../src/state.ts'

const signal = new AbortController().signal
const OK: ContentBlock[] = [{ type: 'text', text: 'ok' }]

interface Fixture {
  ctx: Context
  agent: Agent
  project: string
  scratch: string
}

const cleanups: (() => Promise<void>)[] = []

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup()
})

async function setup(config: diskGuard.ConfigInput = {}): Promise<Fixture> {
  const scratch = await mkdtemp(path.join(tmpdir(), 'dsh-disk-guard-plugin-'))
  const project = path.join(scratch, 'project')
  await mkdir(project, { recursive: true })
  const previousHome = process.env.DSH_HOME
  process.env.DSH_HOME = path.join(scratch, 'dsh-home')
  const ctx = new Context()
  const close = async (): Promise<void> => {
    await ctx.fiber.dispose()
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    await rm(scratch, { recursive: true, force: true })
  }
  try {
    await mountAgentLoopTestDependencies(ctx, { workingDirectory: true })
    await ctx.plugin(SkillRegistry)
    await ctx.plugin(diskGuard, config)
    const harness = await mountAgentLoopTestHarness(ctx)
    const agent = await harness.create(brandString<SessionId>('disk-guard-test'), {}, { cwd: project })
    cleanups.push(close)
    return { ctx, agent, project, scratch }
  } catch (error) {
    await close()
    throw error
  }
}

function registerToolFixtures(ctx: Context): void {
  ctx.tools.register(defineContentToolFixture({
    name: 'write',
    description: 'test write',
    parameters: { file_path: { type: 'string', required: true } },
    execute: async () => OK,
  }))
  ctx.tools.register(defineContentToolFixture({
    name: 'bash',
    description: 'test bash',
    parameters: { command: { type: 'string', required: true }, workdir: { type: 'string' } },
    execute: async () => OK,
  }))
  ctx.tools.register(defineContentToolFixture({
    name: 'remove_file',
    description: 'test remove',
    parameters: { file_path: { type: 'string', required: true } },
    execute: async () => OK,
  }))
}

function call(f: Fixture, name: string, args: Record<string, unknown>) {
  return executeToolFixture(f.ctx, {
    callId: brandString<ToolCallId>(`call-${name}-${Math.random().toString(36).slice(2)}`),
    name,
    arguments: args,
    signal,
    agent: f.agent,
  })
}

describe('tool registration', () => {
  it('registers the nine disk-guard tools', async () => {
    const f = await setup()
    const names = f.ctx.tools.getAll().map(tool => tool.name).sort()
    expect(names).toEqual([
      'check_path',
      'deps',
      'draft_dir',
      'health',
      'project_root',
      'sweep',
      'temp_env',
      'tmp_layout',
      'trash',
    ])
  })
})

describe('write and delete interception', () => {
  it('denies a write to the desktop and allows the project Temp', async () => {
    const f = await setup()
    registerToolFixtures(f.ctx)
    const desktop = path.join(path.dirname(f.project), 'Desktop', 'x.txt')
    const denied = await call(f, 'write', { file_path: desktop })
    expect(denied.isError).toBe(true)
    const allowed = await call(f, 'write', { file_path: path.join(f.project, 'Temp', 'draft', 'x.txt') })
    expect(allowed.isError).toBe(false)
  })

  it('denies a direct deletion outside the allowed roots and allows the draft folder', async () => {
    const f = await setup()
    registerToolFixtures(f.ctx)
    const denied = await call(f, 'bash', { command: `rm -rf ${path.join(f.project, 'src')}` })
    expect(denied.isError).toBe(true)
    expect(JSON.stringify(denied.content)).toContain('trash')
    const allowed = await call(f, 'bash', { command: `rm -rf ${path.join(f.project, 'Temp', 'draft')}` })
    expect(allowed.isError).toBe(false)
  })

  it('denies remove_file outside the allowed roots', async () => {
    const f = await setup()
    registerToolFixtures(f.ctx)
    const denied = await call(f, 'remove_file', { file_path: path.join(f.project, 'src', 'a.ts') })
    expect(denied.isError).toBe(true)
    const allowed = await call(f, 'remove_file', { file_path: path.join(f.project, 'Temp', 'draft', 'a.ts') })
    expect(allowed.isError).toBe(false)
  })

  it('stops denying writes when guardWrite is off', async () => {
    const f = await setup({ guardWrite: false })
    registerToolFixtures(f.ctx)
    const result = await call(f, 'write', { file_path: path.join(f.project, '..', 'Desktop', 'x.txt') })
    expect(result.isError).toBe(false)
  })

  it('denies deletions hidden in nested shells, xargs, and interpreter one-liners', async () => {
    const f = await setup()
    registerToolFixtures(f.ctx)
    const target = path.join(f.project, 'src')
    expect((await call(f, 'bash', { command: `bash -c "rm -rf ${target}"` })).isError).toBe(true)
    expect((await call(f, 'bash', { command: `pwsh -Command "Remove-Item -Recurse -Force ${target}"` })).isError).toBe(true)
    expect((await call(f, 'bash', { command: 'ls | xargs rm -f' })).isError).toBe(true)
    expect((await call(f, 'bash', { command: `find ${target} -exec rm -f {} +` })).isError).toBe(true)
    expect((await call(f, 'bash', { command: `node -e "fs.rmSync('${target}', { recursive: true })"` })).isError).toBe(true)
  })
})

describe('prompt contributions', () => {
  it('adds the merged rule section and the project path context', async () => {
    const f = await setup()
    const assembly = await f.ctx.systemPrompt.assemble({ session: f.agent.session })
    const prompt = renderPrompt(assembly)
    expect(prompt).toContain('[Disk guard] 硬盘纪律')
    expect(prompt).toContain('[Disk guard] 项目垃圾文件纪律')
    expect(prompt).toContain('draft_dir')
    const context = renderContextSnapshot(assembly)
    expect(context).toContain('[Disk guard] 当前项目路径')
    expect(context).toContain(f.project)
  })

  it('adds the checkup reminder once the interval elapsed', async () => {
    const f = await setup()
    writeState({ lastHealthAt: Date.now() - 40 * DAY_MS })
    const assembly = await f.ctx.systemPrompt.assemble({ session: f.agent.session })
    expect(renderContextSnapshot(assembly)).toContain('体检提醒')
  })

  it('surfaces an invalid draftDir instead of falling back silently', async () => {
    const f = await setup({ draftDir: '../outside' })
    const assembly = await f.ctx.systemPrompt.assemble({ session: f.agent.session })
    expect(renderContextSnapshot(assembly)).toContain('配置警告')
    const draft = await call(f, 'draft_dir', {})
    expect(draft.value).toMatchObject({ relative: path.join('Temp', 'draft') })
    expect((draft.value as { warning: string }).warning).toContain('draftDir')
  })

  it('uses a configured tempDir for the layout, the rules, and the default draft folder', async () => {
    const f = await setup({ tempDir: '_scratch' })
    const layout = await call(f, 'tmp_layout', {})
    expect(layout.value).toMatchObject({ layout: { tmp: path.join(f.project, '_scratch') } })
    const draft = await call(f, 'draft_dir', {})
    expect(draft.value).toMatchObject({ relative: path.join('_scratch', 'draft') })
    const assembly = await f.ctx.systemPrompt.assemble({ session: f.agent.session })
    expect(renderPrompt(assembly)).toContain('<project>/_scratch/{tests,scripts,cache,out}')
    expect(renderContextSnapshot(assembly)).toContain(path.join(f.project, '_scratch'))
  })

  it('surfaces an invalid tempDir instead of falling back silently', async () => {
    const f = await setup({ tempDir: '../outside' })
    const assembly = await f.ctx.systemPrompt.assemble({ session: f.agent.session })
    expect(renderContextSnapshot(assembly)).toContain('tempDir')
    const layout = await call(f, 'tmp_layout', {})
    expect(layout.value).toMatchObject({ layout: { tmp: path.join(f.project, 'Temp') } })
  })
})

describe('skill and tools', () => {
  it('registers the merged disk-guard skill', async () => {
    const f = await setup()
    const summaries = await f.ctx.skills.list({ scope: f.agent })
    expect(summaries.map(item => item.name)).toContain('disk-guard')
    const loaded = await f.ctx.skills.get('disk-guard', { scope: f.agent })
    expect(loaded?.content).toContain('磁盘纪律')
  })

  it('draft_dir creates the scratch folder and check_path classifies', async () => {
    const f = await setup()
    const draft = await call(f, 'draft_dir', {})
    expect(draft.isError).toBe(false)
    expect(draft.value).toMatchObject({ exists: true, relative: path.join('Temp', 'draft') })
    const stats = await stat(path.join(f.project, 'Temp', 'draft'))
    expect(stats.isDirectory()).toBe(true)

    const denied = await call(f, 'check_path', { path: path.join(f.project, '..', 'Desktop', 'x.txt') })
    expect(denied.value).toMatchObject({ allowed: false })
    const allowed = await call(f, 'check_path', { path: path.join(f.project, 'Temp', 'x.txt') })
    expect(allowed.value).toMatchObject({ allowed: true })
  })

  it('sweep lists candidates and refuses apply without paths', async () => {
    const f = await setup()
    await mkdir(path.join(f.project, 'Temp', 'draft'), { recursive: true })
    await call(f, 'draft_dir', {})
    const listed = await call(f, 'sweep', {})
    expect(listed.isError).toBe(false)
    expect(listed.value).toMatchObject({ applied: false })
    const withoutPaths = await call(f, 'sweep', { apply: true })
    expect(withoutPaths.isError).toBe(true)
  })

  it('health records lastHealthAt in the DSH home state', async () => {
    const f = await setup()
    const result = await call(f, 'health', { scope: 'app', minSizeMB: 1_000_000 })
    expect(result.isError).toBe(false)
    const raw = await import('node:fs/promises').then(fs => fs.readFile(
      path.join(process.env.DSH_HOME ?? '', 'state', 'disk-guard', 'checkup.json'),
      'utf8',
    ))
    const state = JSON.parse(raw) as { lastHealthAt?: number }
    expect(state.lastHealthAt).toBeGreaterThan(0)
  })

  it('health prunes fallback-trash batches past the retention window', async () => {
    const f = await setup({ healthMinMB: 1_000_000 })
    const root = path.join(process.env.DSH_HOME ?? '', 'data', 'disk-guard', 'trash')
    const oldBatch = path.join(root, '20200101-000000')
    const newBatch = path.join(root, '20990101-000000')
    await mkdir(oldBatch, { recursive: true })
    await mkdir(newBatch, { recursive: true })
    await writeFile(path.join(oldBatch, 'a.txt'), 'old')
    const past = new Date(Date.now() - 90 * DAY_MS)
    await utimes(oldBatch, past, past)
    const result = await call(f, 'health', { scope: 'app' })
    expect(result.isError).toBe(false)
    expect(result.value).toMatchObject({ pruned: { batches: 1, bytes: 3 } })
    expect(await readdir(root)).toEqual(['20990101-000000'])
  })
})
