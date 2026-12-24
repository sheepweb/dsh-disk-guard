/**
 * Disk guard: one plugin that carries the five disk rules and the project
 * junk-file discipline of the former EnsoCode plugins `enso.diskdiet` and
 * `enso.fileguard`. It registers nine tools, a prompt rule section with a
 * per-session path context, a `tools/pre-execute` write/delete guard, and the
 * `disk-guard` skill. Opt-in bundle; every default lives in the Config schema.
 * @module @deepseek-ai/dsh-disk-guard
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type {} from '@deepseek-ai/dsh-skill'
import type {} from '@deepseek-ai/dsh-system-prompt'
import type {} from '@deepseek-ai/dsh-working-directory'
import { clampNumber, draftDirFellBack, draftName } from './config.ts'
import { tmpLayout } from './guard.ts'
import { installIntercept } from './intercept.ts'
import { draftDir } from './paths.ts'
import {
  PATHS_CONTEXT_NAME,
  PATHS_CONTEXT_ORDER,
  RULES_REPLACEMENT,
  RULES_RETIREMENT,
  RULES_SECTION_NAME,
  RULES_SECTION_ORDER,
  pathsContextText,
  rulesText,
} from './prompt.ts'
import { installSkill } from './skills.ts'
import { checkupDue } from './state.ts'
import { registerTools } from './tools/index.ts'

/** Cordis plugin name. */
export const name = 'disk-guard'

/** Services the plugin needs: the tool registry, the prompt, and the session directory. */
export const inject = ['tools', 'systemPrompt', 'workingDirectory']

/**
 * Plugin configuration. Every field is optional; the schema supplies the default.
 */
export interface Config {
  /** Reject file-tool writes whose target is outside the project or inside a junk directory (default true). */
  guardWrite?: boolean
  /** Reject shell commands whose obvious write targets leave the project (default true). */
  guardShell?: boolean
  /** Reject direct deletions outside the project Temp, the draft folder, and deleteAllowRoots (default true). */
  guardDelete?: boolean
  /** Allow direct deletion inside the project Temp and draft folder (default true). */
  deleteAllowTemp?: boolean
  /** Extra roots where direct deletion is allowed: one absolute path per line, or separated by semicolons. */
  deleteAllowRoots?: string
  /** Draft folder relative to the project root (default `Temp/draft`). */
  draftDir?: string
  /** Extra roots where writes are allowed: one absolute path per line, or separated by semicolons. */
  extraAllowed?: string
  /** Health checkup interval in days (1–365, default 30). */
  healthEveryDays?: number
  /** Minimum directory size the health check reports, in MB (default 100). */
  healthMinMB?: number
  /** Fallback trash directory used when the platform trash is unavailable; empty selects `$DSH_HOME/data/disk-guard/trash`. */
  trashDir?: string
  /** Days a fallback-trash batch is kept before a health run removes it; 0 keeps batches forever (default 30). */
  trashRetentionDays?: number
}

/** Schemastery schema for {@link Config}. */
export const Config: z<Config> = z.object({
  guardWrite: z.boolean().default(true),
  guardShell: z.boolean().default(true),
  guardDelete: z.boolean().default(true),
  deleteAllowTemp: z.boolean().default(true),
  deleteAllowRoots: z.string().default(''),
  draftDir: z.string().default('Temp/draft'),
  extraAllowed: z.string().default(''),
  healthEveryDays: z.number().step(1).min(1).max(365).default(30),
  healthMinMB: z.number().min(0).max(1_000_000).default(100),
  trashDir: z.string().default(''),
  trashRetentionDays: z.number().step(1).min(0).max(3_650).default(30),
})

/**
 * Mount the disk guard: tools, interception, prompt contributions, and the skill.
 * @param ctx - plugin context.
 * @param config - validated plugin config.
 */
export function apply(ctx: Context, config: Config): void {
  registerTools(ctx, config)
  installIntercept(ctx, config)
  installSkill(ctx)

  ctx.systemPrompt.section({
    name: RULES_SECTION_NAME,
    order: RULES_SECTION_ORDER,
    interpolate: false,
    text: rulesText(clampNumber(config.healthEveryDays, 30, 1, 365)),
    replacement: RULES_REPLACEMENT,
    retirement: RULES_RETIREMENT,
  })

  ctx.systemPrompt.context({
    name: PATHS_CONTEXT_NAME,
    order: PATHS_CONTEXT_ORDER,
    required: true,
    interpolate: false,
    text: (assembly) => {
      const session = assembly.session
      if (session === undefined) return ''
      const projectRoot = ctx.workingDirectory.get(session)
      const everyDays = clampNumber(config.healthEveryDays, 30, 1, 365)
      const verdict = checkupDue(Date.now(), everyDays)
      const draft = draftDir(projectRoot, draftName(config.draftDir))
      return pathsContextText({
        projectRoot,
        temp: tmpLayout(projectRoot).tmp,
        draft: draft.ok ? draft.dir : null,
        checkup: verdict.due ? { days: verdict.days, everyDays } : null,
        draftWarning: draftDirFellBack(config.draftDir)
          ? `draftDir「${(config.draftDir ?? '').trim()}」无效（须为项目内的相对路径），已退回默认 Temp/draft。`
          : null,
      })
    },
  })
}
