import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { clampNumber, draftDirFellBack, draftName, pathList, tempDirFellBack, tempName } from '../src/config.ts'
import { DAY_MS, checkupDue, readState, stateFile, writeState } from '../src/state.ts'

describe('config helpers', () => {
  it('splits path lists on newlines and semicolons', () => {
    expect(pathList(' /a ; /b\n/b\n\n')).toEqual(['/a', '/b', '/b'])
    expect(pathList(undefined)).toEqual([])
  })

  it('clamps numbers and falls back on non-finite values', () => {
    expect(clampNumber(undefined, 30, 1, 365)).toBe(30)
    expect(clampNumber(Number.NaN, 30, 1, 365)).toBe(30)
    expect(clampNumber(0, 30, 1, 365)).toBe(1)
    expect(clampNumber(999, 30, 1, 365)).toBe(365)
  })

  it('keeps the draft folder inside the project', () => {
    expect(draftName(undefined)).toBe(path.join('Temp', 'draft'))
    expect(draftName('../evil')).toBe(path.join('Temp', 'draft'))
    expect(draftName('/absolute')).toBe(path.join('Temp', 'draft'))
    expect(draftName('Temp/work')).toBe(path.join('Temp', 'work'))
  })

  it('reports when a configured draftDir fell back to the default', () => {
    expect(draftDirFellBack(undefined)).toBe(false)
    expect(draftDirFellBack('Temp/work')).toBe(false)
    expect(draftDirFellBack('../evil')).toBe(true)
    expect(draftDirFellBack('/absolute')).toBe(true)
  })

  it('resolves a configured tempDir and derives the default draft folder from it', () => {
    expect(tempName(undefined)).toBe('Temp')
    expect(tempName('_scratch')).toBe('_scratch')
    expect(tempName('../evil')).toBe('Temp')
    expect(tempName('/absolute')).toBe('Temp')
    expect(tempDirFellBack('_scratch')).toBe(false)
    expect(tempDirFellBack('../evil')).toBe(true)
    expect(draftName('', '_scratch')).toBe(path.join('_scratch', 'draft'))
    expect(draftName(undefined, '_scratch')).toBe(path.join('_scratch', 'draft'))
    expect(draftName('Temp/work', '_scratch')).toBe(path.join('Temp', 'work'))
  })
})

describe('checkup state', () => {
  let home = ''
  let previous: string | undefined

  beforeEach(async () => {
    previous = process.env.DSH_HOME
    home = await mkdtemp(path.join(tmpdir(), 'dsh-disk-guard-home-'))
    process.env.DSH_HOME = home
  })

  afterEach(async () => {
    if (previous === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous
    await rm(home, { recursive: true, force: true })
  })

  it('stores lastHealthAt under the DSH home state category', async () => {
    expect(stateFile().startsWith(path.join(home, 'state', 'disk-guard'))).toBe(true)
    expect(readState().lastHealthAt).toBe(0)
    writeState({ lastHealthAt: 1_700_000_000_000 })
    expect(readState().lastHealthAt).toBe(1_700_000_000_000)
    const raw = await readFile(path.join(home, 'state', 'disk-guard', 'checkup.json'), 'utf8')
    expect(JSON.parse(raw)).toEqual({ lastHealthAt: 1_700_000_000_000 })
  })

  it('reports due only after the configured interval elapsed', () => {
    const now = 1_700_000_000_000
    writeState({ lastHealthAt: now - 31 * DAY_MS })
    expect(checkupDue(now, 30)).toEqual({ due: true, days: 31 })
    expect(checkupDue(now, 60)).toEqual({ due: false, days: 31 })
  })
})
