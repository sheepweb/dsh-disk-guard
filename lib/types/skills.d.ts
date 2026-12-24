/**
 * The merged `disk-guard` skill: the five disk rules and the project junk-file
 * discipline in one document, registered in memory with `ctx.skills.register()`.
 * @module @deepseek-ai/dsh-disk-guard/skills
 */
import type { Context } from '@deepseek-ai/cordis';
/** Kebab-case name the skill is addressed by. */
export declare const SKILL_NAME = "disk-guard";
/** Routing description shown in the skill catalog. */
export declare const SKILL_DESCRIPTION = "\u786C\u76D8\u7EAA\u5F8B\uFF1A\u8FC7\u7A0B\u6587\u4EF6\u53EA\u5199\u5F53\u524D\u9879\u76EE\u7684 Temp\uFF0C\u8D8A\u754C\u5199\u5165\u4F1A\u88AB\u62D2\u7EDD\uFF0C\u5220\u9664\u4E00\u5F8B\u5148\u8FDB\u56DE\u6536\u7AD9\uFF1B\u53D6\u8349\u7A3F\u5939\u3001\u6536\u5C3E\u6E05\u7406\u3001\u9690\u85CF\u76EE\u5F55\u4F53\u68C0\u3001\u4F9D\u8D56\u53EA\u88C5\u4E00\u4EFD\u3002";
/** Complete skill body. */
export declare const SKILL_CONTENT: string;
/**
 * Register the merged skill when the composition provides a skill registry.
 * @param ctx - plugin context.
 */
export declare function installSkill(ctx: Context): void;
//# sourceMappingURL=skills.d.ts.map