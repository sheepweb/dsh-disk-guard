/**
 * The four read-only path tools: `project_root`, `tmp_layout`, `check_path`,
 * and `temp_env`.
 * @module @deepseek-ai/dsh-disk-guard/tools/fs-info
 */
import { defineTool, ToolArgsError } from '@deepseek-ai/dsh-tools';
import { pathList, resolveConfig, tempName } from "../config.js";
import { classify, defaultShell, envAssignments, formatEnv, tmpLayout } from "../guard.js";
import { layoutText, requireRoot } from "./common.js";
const LAYOUT_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        projectRoot: { type: 'string', required: true },
        layout: {
            type: 'object',
            required: true,
            additionalProperties: false,
            properties: {
                tmp: { type: 'string', required: true },
                tests: { type: 'string', required: true },
                scripts: { type: 'string', required: true },
                cache: { type: 'string', required: true },
                out: { type: 'string', required: true },
            },
        },
    },
};
const CHECK_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        allowed: { type: 'boolean', required: true },
        path: { type: 'string', required: true },
        projectRoot: { required: true, oneOf: [{ type: 'string' }, { type: 'null' }] },
        reasons: { type: 'array', required: true, items: { type: 'string' } },
    },
};
const TEMP_ENV_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        projectRoot: { type: 'string', required: true },
        shell: { type: 'string', required: true },
        env: { type: 'json', required: true },
        script: { type: 'string', required: true },
    },
};
/**
 * Render the `check_path` verdict as text.
 * @param value - the verdict.
 * @param temp - the project's Temp directory.
 * @returns the report text.
 */
function checkPathText(value, temp) {
    const lines = [
        'ok=true',
        `allowed=${value.allowed ? 'true' : 'false'}`,
        `path: ${value.path}`,
        `projectRoot: ${value.projectRoot ?? ''}`,
        ...value.reasons.map(reason => `reason: ${reason}`),
    ];
    if (!value.allowed)
        lines.push(`改写到 ${temp}/{tests,scripts,cache,out}；不要重试同一路径。`);
    return lines.join('\n');
}
/**
 * Register `project_root`, `tmp_layout`, `check_path`, and `temp_env`.
 * @param ctx - plugin context.
 * @param config - plugin config.
 */
export function registerFsInfoTools(ctx, config) {
    ctx.tools.register(defineTool({
        name: 'project_root',
        description: 'Resolve the current session working directory as the project root together with the recommended scratch layout (tempDir, default Temp). Pass root only for a directory the user explicitly chose; do not guess a root from cwd, the plugin directory, or a git repository.',
        parameters: {
            root: { type: 'string', description: 'Explicit project root override; only for a directory the user explicitly chose.' },
        },
        output: {
            schema: LAYOUT_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: `ok=true\n${layoutText(value.projectRoot, value.layout)}` }],
        },
        execute(args, exec) {
            const projectRoot = requireRoot(ctx, args.root, exec);
            return Promise.resolve({ projectRoot, layout: tmpLayout(projectRoot, tempName(resolveConfig(config).tempDir)) });
        },
    }));
    ctx.tools.register(defineTool({
        name: 'tmp_layout',
        description: 'Return the recommended project scratch layout <project>/<tempDir>/{tests,scripts,cache,out}; tempDir defaults to Temp. Creates nothing.',
        parameters: {
            root: { type: 'string', description: 'Explicit project root override.' },
        },
        output: {
            schema: LAYOUT_SCHEMA,
            render: (_args, value) => [{
                    type: 'text',
                    text: `ok=true\n${layoutText(value.projectRoot, value.layout)}\n\n按需创建这些目录；一次性文件放 ${tempName(resolveConfig(config).tempDir)}，正式源码留在项目树里。`,
                }],
        },
        execute(args, exec) {
            const projectRoot = requireRoot(ctx, args.root, exec);
            return Promise.resolve({ projectRoot, layout: tmpLayout(projectRoot, tempName(resolveConfig(config).tempDir)) });
        },
    }));
    ctx.tools.register(defineTool({
        name: 'check_path',
        description: 'Classify one write destination. Read allowed, not ok: ok=true only means the classification succeeded. Relative paths resolve against the project root, never the plugin process cwd. When allowed=false, write into the project scratch directory (tempDir, default Temp) instead.',
        parameters: {
            path: { type: 'string', required: true, description: 'Destination path to classify.' },
            root: { type: 'string', description: 'Explicit project root override.' },
            explicit: {
                type: 'boolean',
                description: 'True only when the user named this absolute path in the current turn; desktop, downloads, documents, and system temp stay blocked.',
            },
        },
        output: {
            schema: CHECK_SCHEMA,
            render: (_args, value) => [{
                    type: 'text',
                    text: checkPathText(value, value.projectRoot === null
                        ? `<project>/${tempName(resolveConfig(config).tempDir)}`
                        : tmpLayout(value.projectRoot, tempName(resolveConfig(config).tempDir)).tmp),
                }],
        },
        execute(args, exec) {
            if (args.path.trim() === '')
                throw new ToolArgsError(['path must be a non-empty string']);
            const projectRoot = requireRoot(ctx, args.root, exec);
            const values = resolveConfig(config);
            const result = classify(args.path, projectRoot, {
                explicit: args.explicit === true,
                extraRoots: pathList(values.extraAllowed),
            });
            return Promise.resolve({ allowed: result.allowed, path: result.path, projectRoot: result.projectRoot, reasons: result.reasons });
        },
    }));
    ctx.tools.register(defineTool({
        name: 'temp_env',
        description: 'Render shell assignments that point TMP, TEMP, and the common tool caches into the project scratch directory (tempDir, default Temp). Dialects: powershell, cmd, bash, json.',
        parameters: {
            root: { type: 'string', description: 'Explicit project root override.' },
            shell: {
                type: 'string',
                enum: ['powershell', 'cmd', 'bash', 'json'],
                description: 'Script dialect; defaults to powershell on Windows and bash elsewhere.',
            },
        },
        output: {
            schema: TEMP_ENV_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: `ok=true\nshell: ${value.shell}\n\n${value.script}` }],
        },
        execute(args, exec) {
            const projectRoot = requireRoot(ctx, args.root, exec);
            const mapping = envAssignments({ projectRoot, tempDir: tempName(resolveConfig(config).tempDir) });
            const shell = args.shell ?? defaultShell();
            const script = formatEnv(mapping, shell);
            return Promise.resolve({ projectRoot, shell, env: mapping, script });
        },
    }));
}
//# sourceMappingURL=fs-info.js.map