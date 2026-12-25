/**
 * Disk guard: one plugin that carries the five disk rules and the project
 * junk-file discipline of the former EnsoCode plugins `enso.diskdiet` and
 * `enso.fileguard`. It registers nine tools, a prompt rule section with a
 * per-session path context, a `tools/pre-execute` write/delete guard, and the
 * `disk-guard` skill. Opt-in bundle; every default lives in the Config schema.
 * @module @deepseek-ai/dsh-disk-guard
 */
import z from '@deepseek-ai/schemastery';
import { clampNumber, draftDirFellBack, draftName, resolveConfig, tempDirFellBack, tempName } from "./config.js";
import { tmpLayout } from "./guard.js";
import { installIntercept } from "./intercept.js";
import { draftDir } from "./paths.js";
import { PATHS_CONTEXT_NAME, PATHS_CONTEXT_ORDER, RULES_REPLACEMENT, RULES_RETIREMENT, RULES_SECTION_NAME, RULES_SECTION_ORDER, pathsContextText, rulesText, } from "./prompt.js";
import { installSkill } from "./skills.js";
import { checkupDue } from "./state.js";
import { registerTools } from "./tools/index.js";
/** Cordis plugin name. */
export const name = 'disk-guard';
/** Services the plugin needs: the tool registry, the prompt, and the session directory. */
export const inject = ['tools', 'systemPrompt', 'workingDirectory'];
/** Schemastery schema for {@link Config}; volatile fields are live settings. */
export const Config = z.object({
    guardWrite: z.boolean().default(true).volatile(),
    guardShell: z.boolean().default(true).volatile(),
    guardDelete: z.boolean().default(true).volatile(),
    deleteAllowTemp: z.boolean().default(true).volatile(),
    deleteAllowRoots: z.string().default('').volatile(),
    draftDir: z.string().default('').volatile(),
    tempDir: z.string().default('Temp').volatile(),
    extraAllowed: z.string().default('').volatile(),
    healthEveryDays: z.number().step(1).min(1).max(365).default(30).volatile(),
    healthMinMB: z.number().min(0).max(1_000_000).default(100).volatile(),
    trashDir: z.string().default('').volatile(),
    trashRetentionDays: z.number().step(1).min(0).max(3_650).default(30).volatile(),
});
/**
 * Mount the disk guard: tools, interception, prompt contributions, and the skill.
 * @param ctx - plugin context.
 * @param config - validated plugin config.
 */
export function apply(ctx, config) {
    registerTools(ctx, config);
    installIntercept(ctx, config);
    installSkill(ctx);
    // The plugin brings its own settings page, so the schema-driven fallback page stays off.
    ctx.inject(['settings'], (child) => {
        child.effect(() => child.settings.configure({ auto: false }, ctx.fiber));
    });
    ctx.systemPrompt.section({
        name: RULES_SECTION_NAME,
        order: RULES_SECTION_ORDER,
        interpolate: false,
        text: () => {
            const values = resolveConfig(config);
            return rulesText(clampNumber(values.healthEveryDays, 30, 1, 365), tempName(values.tempDir));
        },
        replacement: RULES_REPLACEMENT,
        retirement: RULES_RETIREMENT,
    });
    ctx.systemPrompt.context({
        name: PATHS_CONTEXT_NAME,
        order: PATHS_CONTEXT_ORDER,
        required: true,
        interpolate: false,
        text: (assembly) => {
            const session = assembly.session;
            if (session === undefined)
                return '';
            const values = resolveConfig(config);
            const projectRoot = ctx.workingDirectory.get(session);
            const everyDays = clampNumber(values.healthEveryDays, 30, 1, 365);
            const verdict = checkupDue(Date.now(), everyDays);
            const temp = tempName(values.tempDir);
            const draft = draftDir(projectRoot, draftName(values.draftDir, temp));
            const warnings = [];
            if (tempDirFellBack(values.tempDir)) {
                warnings.push(`tempDir「${values.tempDir.trim()}」无效（须为项目内的相对路径），已退回默认 ${temp}。`);
            }
            if (draftDirFellBack(values.draftDir)) {
                warnings.push(`draftDir「${values.draftDir.trim()}」无效（须为项目内的相对路径），已退回默认 ${draftName(values.draftDir, temp)}。`);
            }
            return pathsContextText({
                projectRoot,
                temp: tmpLayout(projectRoot, temp).tmp,
                draft: draft.ok ? draft.dir : null,
                checkup: verdict.due ? { days: verdict.days, everyDays } : null,
                draftWarning: warnings.length === 0 ? null : warnings.join(' '),
            });
        },
    });
}
//# sourceMappingURL=index.js.map