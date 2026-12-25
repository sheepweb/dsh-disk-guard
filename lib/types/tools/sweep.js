/**
 * The `sweep` tool: list cleanup candidates for the end-of-task pass, and move
 * the user-approved ones to the trash.
 * @module @deepseek-ai/dsh-disk-guard/tools/sweep
 */
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools';
import { draftName, resolveConfig, tempName } from "../config.js";
import { humanSize, resolvePath } from "../paths.js";
import { SWEEP_KINDS, scanSweep } from "../scan.js";
import { toTrash } from "../trash.js";
import { MAX_TRASH_BATCH, requireRoot, trashRootOverride } from "./common.js";
const SWEEP_ITEM_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        path: { type: 'string', required: true },
        label: { type: 'string', required: true },
        kind: { type: 'string', required: true },
        safe: { type: 'boolean', required: true },
        bytes: { type: 'number', required: true },
        files: { type: 'number', required: true },
    },
};
const SWEEP_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        applied: { type: 'boolean', required: true },
        draftDir: { required: true, oneOf: [{ type: 'string' }, { type: 'null' }] },
        totalBytes: { type: 'number', required: true },
        truncated: { type: 'boolean', required: true },
        items: { type: 'array', required: true, items: SWEEP_ITEM_SCHEMA },
        skipped: { type: 'number', required: true },
        notListed: { type: 'array', required: true, items: { type: 'string' } },
        failed: { type: 'array', required: true, items: { type: 'string' } },
    },
};
/**
 * Render the sweep listing or its applied result.
 * @param value - the sweep value.
 * @returns the report text.
 */
function sweepText(value) {
    const lines = [
        'ok=true',
        `draft: ${value.draftDir ?? '(未知)'}`,
        `total: ${humanSize(value.totalBytes)}（${value.items.length} 项）`,
        value.applied ? 'mode: 已移入回收站' : 'mode: 只列清单（apply=false，什么都没动）',
        '',
    ];
    for (const item of value.items) {
        lines.push(`- [${item.safe ? '可清' : '需确认'}] ${humanSize(item.bytes)}  ${item.label}  ${item.path}`);
    }
    if (value.items.length === 0)
        lines.push('（没有找到过程文件）');
    if (value.truncated)
        lines.push('（结果已截断，先清一批再看）');
    lines.push('');
    lines.push(value.applied
        ? '都进了回收站，误删可还原。'
        : '把清单给用户过目；用户点头后用 apply=true，并在 paths 里写上要清的路径（只清点名且仍在清单里的项）。');
    if (value.skipped > 0)
        lines.push(`跳过 ${value.skipped} 项需要确认的文件（includeUnsafe=true 才清）。`);
    if (value.notListed.length > 0)
        lines.push(`没动 ${value.notListed.length} 项不在当前清单里的路径：${value.notListed.join('、')}`);
    if (value.failed.length > 0)
        lines.push(`失败 ${value.failed.length} 项：${value.failed.join('、')}`);
    return lines.join('\n');
}
/**
 * Register the `sweep` tool.
 * @param ctx - plugin context.
 * @param config - plugin config.
 */
export function registerSweepTool(ctx, config) {
    ctx.tools.register(defineTool({
        name: 'sweep',
        description: 'End-of-task cleanup: list the process files of this project (draft folder, whitelisted cache directories, stray logs and temp files). The default lists without touching anything; after the user approves the listing, call with apply=true and name the approved entries in paths, and only those entries move to the trash.',
        parameters: {
            root: { type: 'string', description: 'Explicit project root override.' },
            apply: { type: 'boolean', description: 'Default false: list only. True moves the entries named in paths that are still in the listing to the trash; no paths moves nothing.' },
            paths: { type: 'array', items: { type: 'string' }, description: 'Required when apply=true: the entries to clear, copied from the listing.' },
            include: {
                type: 'array',
                items: { type: 'string', enum: ['draft', 'caches', 'logs'] },
                description: 'Kinds to scan; defaults to all: draft folder, cache directories, stray logs.',
            },
            includeUnsafe: { type: 'boolean', description: 'Default false: entries marked for confirmation (stray logs) stay unless the user approved them.' },
        },
        output: {
            schema: SWEEP_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: sweepText(value) }],
        },
        async execute(args, exec) {
            const root = requireRoot(ctx, args.root, exec);
            const values = resolveConfig(config);
            const include = Array.isArray(args.include)
                ? args.include.filter(kind => SWEEP_KINDS.includes(kind))
                : [...SWEEP_KINDS];
            const scan = await scanSweep(root, { include, draftName: draftName(values.draftDir, tempName(values.tempDir)) });
            const apply = args.apply === true;
            if (!apply) {
                return {
                    applied: false,
                    draftDir: scan.draftDir,
                    totalBytes: scan.totalBytes,
                    truncated: scan.truncated,
                    items: scan.items,
                    skipped: 0,
                    notListed: [],
                    failed: [],
                };
            }
            const named = (args.paths ?? [])
                .map(item => item.trim())
                .filter(item => item !== '')
                .map(item => resolvePath(item, root));
            if (named.length === 0) {
                throw new ToolArgsError(['apply=true requires paths: name the entries to clear from the listing; nothing was moved']);
            }
            const listed = new Map(scan.items.map(item => [item.path, item]));
            const unique = [...new Set(named)];
            const chosen = unique.map(item => listed.get(item)).filter((item) => item !== undefined);
            const notListed = unique.filter(item => !listed.has(item));
            const picked = chosen.filter(item => item.safe || args.includeUnsafe === true);
            const skipped = chosen.filter(item => !item.safe && args.includeUnsafe !== true);
            const targets = picked.map(item => item.path);
            const trashed = targets.length > 0
                ? await toTrash(targets.slice(0, MAX_TRASH_BATCH), { trashRoot: trashRootOverride(values.trashDir) })
                : [];
            const failed = trashed.filter(item => !item.ok).map(item => item.path);
            return {
                applied: true,
                draftDir: scan.draftDir,
                totalBytes: picked.reduce((sum, item) => sum + item.bytes, 0),
                truncated: scan.truncated,
                items: picked,
                skipped: skipped.length,
                notListed,
                failed,
            };
        },
    }));
}
//# sourceMappingURL=sweep.js.map