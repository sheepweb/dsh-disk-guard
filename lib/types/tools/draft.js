/**
 * The `draft_dir` tool: resolve (and by default create) the project's draft
 * folder where every process file of a task belongs.
 * @module @deepseek-ai/dsh-disk-guard/tools/draft
 */
import { defineTool, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools';
import { draftDirFellBack, draftName, resolveConfig, tempDirFellBack, tempName } from "../config.js";
import { draftDir, ensureDir, exists, humanSize, measure } from "../paths.js";
import { requireRoot } from "./common.js";
const DRAFT_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        draft: { type: 'string', required: true },
        relative: { type: 'string', required: true },
        exists: { type: 'boolean', required: true },
        bytes: { type: 'number', required: true },
        files: { type: 'number', required: true },
        warning: { type: 'string', required: true },
    },
};
/**
 * Register the `draft_dir` tool.
 * @param ctx - plugin context.
 * @param config - plugin config.
 */
export function registerDraftTool(ctx, config) {
    ctx.tools.register(defineTool({
        name: 'draft_dir',
        description: 'Return (and by default create) the current project\'s draft folder, where all process files of a task go. Call it before starting work and clear the whole folder at the end.',
        parameters: {
            root: { type: 'string', description: 'Explicit project root override.' },
            create: { type: 'boolean', description: 'Default true: create the folder when it does not exist yet.' },
        },
        output: {
            schema: DRAFT_SCHEMA,
            render: (_args, value) => [{
                    type: 'text',
                    text: [
                        'ok=true',
                        `draft: ${value.draft}`,
                        `exists: ${value.exists ? 'true' : 'false'}`,
                        `size: ${humanSize(value.bytes)}（${value.files} 个文件）`,
                        ...(value.warning === '' ? [] : [`警告: ${value.warning}`]),
                        '',
                        '规矩：本轮所有过程文件（临时脚本、测试截图、转储、半成品、日志）都放这里。',
                        '收尾时整目录清空即可，不用逐个判断；确认成果没问题再清。',
                    ].join('\n'),
                }],
        },
        async execute(args, exec) {
            const projectRoot = requireRoot(ctx, args.root, exec);
            const values = resolveConfig(config);
            const temp = tempName(values.tempDir);
            const fallbackDraft = draftName('', temp);
            const draft = draftDir(projectRoot, draftName(values.draftDir, temp));
            if (!draft.ok)
                throw new ToolContextUnavailableError(draft.error);
            if (args.create !== false)
                ensureDir(draft.dir);
            const present = exists(draft.dir);
            const measured = present ? await measure(draft.dir, { deadline: Date.now() + 2_000 }) : { bytes: 0, files: 0 };
            const warnings = [];
            if (tempDirFellBack(values.tempDir)) {
                warnings.push(`配置的 tempDir「${values.tempDir.trim()}」无效（须为项目内的相对路径），已退回默认 ${temp}。`);
            }
            if (draftDirFellBack(values.draftDir)) {
                warnings.push(`配置的 draftDir「${values.draftDir.trim()}」无效（须为项目内的相对路径），已退回默认 ${fallbackDraft}。`);
            }
            const warning = warnings.join(' ');
            return { draft: draft.dir, relative: draft.relative, exists: present, bytes: measured.bytes, files: measured.files, warning };
        },
    }));
}
//# sourceMappingURL=draft.js.map