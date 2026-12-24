/**
 * Checkup bookkeeping: when the last hidden-directory health check ran and
 * when the model was last reminded that one is due. Stored in the DSH home's
 * `state` category so it follows `$DSH_HOME`.
 * @module @deepseek-ai/dsh-disk-guard/state
 */

import fs from 'node:fs'
import path from 'node:path'
import { dshPath } from '@deepseek-ai/dsh-home-paths'

/** Milliseconds in one day. */
export const DAY_MS = 86_400_000

const CACHE_TTL_MS = 60_000

/** Persisted checkup timestamp; zero means "never". */
export interface CheckupState {
  /** Epoch milliseconds of the last successful health tool run. */
  lastHealthAt: number
}

/** Whether a health checkup is due. */
export interface CheckupVerdict {
  /** The configured interval has elapsed since the last health run. */
  due: boolean
  /** Days elapsed since the last health run; zero when none ran yet. */
  days: number
}

interface StateCache {
  file: string
  at: number
  value: CheckupState
}

let cache: StateCache | null = null

/**
 * Absolute path of the checkup state file.
 * @returns the state file under `$DSH_HOME/state/disk-guard/`.
 */
export function stateFile(): string {
  return dshPath('state', 'disk-guard', 'checkup.json')
}

/**
 * Read the checkup state, cached for a minute per state file.
 * @returns the current state; a missing or unreadable file reads as never.
 */
export function readState(): CheckupState {
  const file = stateFile()
  const now = Date.now()
  if (cache !== null && cache.file === file && now - cache.at < CACHE_TTL_MS) return cache.value
  let value: CheckupState = { lastHealthAt: 0 }
  try {
    const raw = fs.readFileSync(file, 'utf8')
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed === 'object' && parsed !== null) {
      const record = parsed as { lastHealthAt?: unknown }
      const last = Number(record.lastHealthAt)
      value = { lastHealthAt: Number.isFinite(last) ? last : 0 }
    }
  } catch (error) {
    void error // missing or unreadable state means "never checked"
  }
  cache = { file, at: now, value }
  return value
}

/**
 * Merge a patch into the checkup state and persist it.
 * @param patch - fields to update.
 */
export function writeState(patch: Partial<CheckupState>): void {
  const file = stateFile()
  const next: CheckupState = { ...readState(), ...patch }
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    cache = { file, at: Date.now(), value: next }
  } catch (error) {
    void error // losing the hint only affects reminder frequency
  }
}

/**
 * Decide whether a health checkup is due.
 * @param now - current epoch milliseconds.
 * @param everyDays - configured interval in days.
 * @returns the due verdict and the elapsed days.
 */
export function checkupDue(now: number, everyDays: number): CheckupVerdict {
  const state = readState()
  const last = state.lastHealthAt
  const dueAt = last > 0 ? last + everyDays * DAY_MS : 0
  const due = last > 0 && now >= dueAt
  const days = last > 0 ? Math.floor((now - last) / DAY_MS) : 0
  return { due, days }
}
