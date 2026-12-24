/**
 * Config value helpers shared by the tools and the interception pipeline.
 * @module @deepseek-ai/dsh-disk-guard/config
 */

import path from 'node:path'
import { DEFAULT_DRAFT_DIR } from './paths.ts'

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
 * The configured draft folder, falling back to the default when the value would
 * leave the project (absolute path or `..`).
 * @param configured - configured `draftDir`.
 * @returns a project-relative directory name.
 */
export function draftName(configured: string | undefined): string {
  const rel = (configured ?? '').trim()
  if (rel === '') return DEFAULT_DRAFT_DIR
  const normalized = path.normalize(rel)
  if (path.isAbsolute(normalized) || normalized === '..' || normalized.startsWith(`..${path.sep}`)) return DEFAULT_DRAFT_DIR
  return normalized
}

/**
 * Whether a configured `draftDir` was rejected because it is absolute or
 * escapes the project root, so the default `Temp/draft` is used instead.
 * @param configured - configured `draftDir`.
 * @returns whether the value fell back to the default.
 */
export function draftDirFellBack(configured: string | undefined): boolean {
  const rel = (configured ?? '').trim()
  if (rel === '') return false
  const normalized = path.normalize(rel)
  return path.isAbsolute(normalized) || normalized === '..' || normalized.startsWith(`..${path.sep}`)
}
