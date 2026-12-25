/**
 * Config value helpers shared by the tools and the interception pipeline.
 * @module @deepseek-ai/dsh-disk-guard/config
 */

import path from 'node:path'
import type { Volatile } from '@deepseek-ai/cordis'
import { TMP_DIRNAME } from './paths.ts'
import type { Config } from './index.ts'

/**
 * Plain values of every Config field, captured once per operation. The Host
 * passes volatile references to `apply`; this snapshot is what one tool call
 * or one interception reads, so a settings change never tears a decision.
 */
export interface GuardConfig {
  guardWrite: boolean
  guardShell: boolean
  guardDelete: boolean
  deleteAllowTemp: boolean
  deleteAllowRoots: string
  draftDir: string
  tempDir: string
  extraAllowed: string
  healthEveryDays: number
  healthMinMB: number
  trashDir: string
  trashRetentionDays: number
}

/**
 * Read one Config field: a volatile reference from the Host loader, or the
 * plain value a direct `ctx.plugin` call passes in tests.
 * @param field - configured field.
 * @param fallback - default used when the field is absent or undefined.
 * @returns the current value.
 */
function readField<T>(field: Volatile<T> | T | undefined, fallback: T): T {
  if (field === undefined) return fallback
  if (typeof field === 'object' && field !== null && typeof (field as { get?: unknown }).get === 'function') {
    const value = (field as Volatile<T>).get()
    return value === undefined ? fallback : value as T
  }
  return field as T
}

/**
 * Resolve every Config field into plain values.
 * @param config - plugin config as `apply` received it.
 * @returns the resolved values.
 */
export function resolveConfig(config: Config): GuardConfig {
  return {
    guardWrite: readField(config.guardWrite, true),
    guardShell: readField(config.guardShell, true),
    guardDelete: readField(config.guardDelete, true),
    deleteAllowTemp: readField(config.deleteAllowTemp, true),
    deleteAllowRoots: readField(config.deleteAllowRoots, ''),
    draftDir: readField(config.draftDir, ''),
    tempDir: readField(config.tempDir, TMP_DIRNAME),
    extraAllowed: readField(config.extraAllowed, ''),
    healthEveryDays: readField(config.healthEveryDays, 30),
    healthMinMB: readField(config.healthMinMB, 100),
    trashDir: readField(config.trashDir, ''),
    trashRetentionDays: readField(config.trashRetentionDays, 30),
  }
}

/**
 * Split a configured path list on newlines and semicolons.
 * @param raw - configured text.
 * @returns the trimmed, non-empty entries.
 */
export function pathList(raw: string | undefined): string[] {
  if (raw === undefined || raw.trim() === '') return []
  return raw.split(/[\r\n;]+/).map(item => item.trim()).filter(item => item !== '')
}

/**
 * Clamp a configured number into range, falling back when it is not finite.
 * @param raw - configured value.
 * @param fallback - default used when the value is missing or invalid.
 * @param min - lower bound.
 * @param max - upper bound.
 * @returns the bounded value.
 */
export function clampNumber(raw: number | undefined, fallback: number, min: number, max: number): number {
  const value = typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback
  return Math.min(max, Math.max(min, value))
}

/**
 * Whether a relative directory setting is absolute or escapes the project root.
 * @param configured - configured directory text.
 * @returns whether the value is unusable and must fall back.
 */
function escapesProject(configured: string): boolean {
  const normalized = path.normalize(configured)
  return path.isAbsolute(normalized) || normalized === '..' || normalized.startsWith(`..${path.sep}`)
}

/**
 * The configured scratch directory name, relative to the project root. Empty
 * selects `Temp`; an absolute path or `..` also falls back to `Temp`.
 * @param configured - configured `tempDir`.
 * @returns a project-relative directory name.
 */
export function tempName(configured: string | undefined): string {
  const rel = (configured ?? '').trim()
  if (rel === '') return TMP_DIRNAME
  return escapesProject(rel) ? TMP_DIRNAME : path.normalize(rel)
}

/**
 * Whether a configured `tempDir` was rejected because it is absolute or
 * escapes the project root, so the default `Temp` is used instead.
 * @param configured - configured `tempDir`.
 * @returns whether the value fell back to the default.
 */
export function tempDirFellBack(configured: string | undefined): boolean {
  const rel = (configured ?? '').trim()
  return rel !== '' && escapesProject(rel)
}

/**
 * The configured draft folder, relative to the project root. Empty selects
 * `<tempDir>/draft`; an absolute path or `..` also falls back to that default.
 * @param configured - configured `draftDir`.
 * @param tempDir - resolved scratch directory name.
 * @returns a project-relative directory name.
 */
export function draftName(configured: string | undefined, tempDir: string = TMP_DIRNAME): string {
  const fallback = path.join(tempDir, 'draft')
  const rel = (configured ?? '').trim()
  if (rel === '') return fallback
  return escapesProject(rel) ? fallback : path.normalize(rel)
}

/**
 * Whether a configured `draftDir` was rejected because it is absolute or
 * escapes the project root, so the default `<tempDir>/draft` is used instead.
 * @param configured - configured `draftDir`.
 * @returns whether the value fell back to the default.
 */
export function draftDirFellBack(configured: string | undefined): boolean {
  const rel = (configured ?? '').trim()
  return rel !== '' && escapesProject(rel)
}
