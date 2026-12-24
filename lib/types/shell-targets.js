/**
 * Extract write targets from file-tool arguments and from shell command text:
 * redirections, `tee`, downloaders, copy/move destinations, and the creators
 * that write into a named path.
 * @module @deepseek-ai/dsh-disk-guard/shell-targets
 */
import { expandUser } from "./paths.js";
const ESCAPABLE_OUTSIDE = new Set([' ', '\t', '"', "'", ';', '&', '|', '>', '<', '(', ')']);
const WRAPPER_COMMANDS = new Set(['sudo', 'env', 'command', 'nohup', 'time']);
const WRAPPER_VALUE_FLAGS = new Set(['-u', '-g', '-C', '--chdir', '-h', '-p', '-S']);
const COPY_MOVE_COMMANDS = new Set(['cp', 'mv', 'copy', 'move', 'copy-item', 'move-item', 'ln', 'install']);
const CREATE_COMMANDS = new Set(['touch', 'mkdir']);
const PS_WRITE_COMMANDS = new Set(['new-item', 'out-file', 'set-content', 'add-content']);
const SHELL_COMMANDS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'pwsh', 'powershell', 'cmd']);
const PS_TEE_COMMANDS = new Set(['tee-object']);
const NULL_SINKS = new Set(['/dev/null', '/dev/stdout', '/dev/stderr', '/dev/tty', 'nul', '$null', 'con', 'con:', 'nul:']);
const PATCH_FILE = /^\*\*\* (?:Add|Update|Delete) File: (.+?)\s*$/gm;
const PATCH_MOVE = /^\*\*\* Move to: (.+?)\s*$/gm;
const PATH_KEYS = new Set(['path', 'file_path', 'filepath', 'filename']);
/**
 * Strip one pair of matching surrounding quotes and trim.
 * @param raw - raw token text.
 * @returns the cleaned token.
 */
export function cleanToken(raw) {
    let text = raw.trim();
    if (text.length > 1) {
        const first = text[0] ?? '';
        if ((first === '"' || first === "'" || first === '`') && text.endsWith(first))
            text = text.slice(1, -1);
    }
    return text.trim();
}
/**
 * Test whether a token names a filesystem destination rather than a URL,
 * variable, or bare word.
 * @param token - cleaned token.
 * @returns whether it looks like a path.
 */
export function looksLikePath(token) {
    if (token === '')
        return false;
    const expanded = expandUser(token);
    if (expanded === '')
        return false;
    if (expanded.startsWith('$') || expanded.startsWith('%') || expanded.includes('*') || expanded.includes('?'))
        return false;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(expanded))
        return false;
    return expanded.includes('/') || expanded.includes('\\') || /^[a-zA-Z]:/.test(expanded) || expanded.startsWith('~');
}
/**
 * Split command text into segments of tokens, keeping quote state and
 * redirection operators apart from words.
 * @param command - shell command text.
 * @returns token lists in command order.
 */
function parseShellSegments(command) {
    const segments = [];
    let tokens = [];
    let current = '';
    let hasToken = false;
    let quoted = false;
    let quote = '';
    const flushToken = () => {
        if (!hasToken)
            return;
        tokens.push({ type: 'word', value: current, quoted });
        current = '';
        hasToken = false;
        quoted = false;
    };
    const flushSegment = () => {
        flushToken();
        if (tokens.length > 0) {
            segments.push(tokens);
            tokens = [];
        }
    };
    for (let i = 0; i < command.length; i += 1) {
        const ch = command[i] ?? '';
        if (quote !== '') {
            if (ch === '\\' && quote === '"' && i + 1 < command.length) {
                const next = command[i + 1] ?? '';
                if (next === '"' || next === '\\') {
                    current += next;
                    i += 1;
                    continue;
                }
            }
            if (ch === quote) {
                quote = '';
                continue;
            }
            current += ch;
            continue;
        }
        if (ch === '"' || ch === "'") {
            quote = ch;
            hasToken = true;
            quoted = true;
            continue;
        }
        if (ch === '\\' && i + 1 < command.length && ESCAPABLE_OUTSIDE.has(command[i + 1] ?? '')) {
            current += command[i + 1] ?? '';
            i += 1;
            hasToken = true;
            continue;
        }
        if (ch === '\n' || ch === '\r' || ch === ';') {
            flushSegment();
            continue;
        }
        if (ch === '|' || ch === '&') {
            const next = command[i + 1];
            if (ch === '&' && next === '>') {
                flushToken();
                if (command[i + 2] === '>') {
                    tokens.push({ type: 'redir', value: '&>>' });
                    i += 2;
                }
                else {
                    tokens.push({ type: 'redir', value: '&>' });
                    i += 1;
                }
                continue;
            }
            if (next === ch)
                i += 1;
            flushSegment();
            continue;
        }
        if (ch === '(' || ch === ')') {
            flushSegment();
            continue;
        }
        if (ch === '>') {
            if (hasToken && !quoted && /^\d+$/.test(current)) {
                current = '';
                hasToken = false;
            }
            else {
                flushToken();
            }
            const next = command[i + 1];
            if (next === '&') {
                tokens.push({ type: 'fdredir', value: '>&' });
                i += 1;
            }
            else if (next === '>' || next === '|') {
                tokens.push({ type: 'redir', value: `>${next}` });
                i += 1;
            }
            else {
                tokens.push({ type: 'redir', value: '>' });
            }
            continue;
        }
        if (/\s/.test(ch)) {
            flushToken();
            continue;
        }
        current += ch;
        hasToken = true;
    }
    flushSegment();
    return segments;
}
/**
 * Lowercased command name without directory, extension, or case.
 * @param word - command word.
 * @returns the base name.
 */
function commandBaseName(word) {
    const clean = word.replace(/\\/g, '/');
    const base = clean.split('/').pop() ?? '';
    return base.replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
}
/**
 * Read the inline command string of a shell invocation (`sh -c "…"`,
 * `cmd /c "…"`, `pwsh -Command "…"`).
 * @param cmd - lowercased shell command name.
 * @param args - words after the shell name.
 * @returns the inline command text, or null when the shell runs a script file.
 */
function inlineShellCommand(cmd, args) {
    const flags = cmd === 'cmd'
        ? new Set(['/c', '/k'])
        : new Set(['-c', '-command', '--command']);
    for (let index = 0; index < args.length; index += 1) {
        const word = args[index]?.value ?? '';
        if (!flags.has(word.toLowerCase()))
            continue;
        const value = args[index + 1]?.value ?? '';
        return value.trim() === '' ? null : value;
    }
    return null;
}
/**
 * Drop leading wrappers (`sudo`, `env`, `nohup`, …) and variable assignments.
 * @param words - word tokens of a segment.
 * @returns the command words.
 */
function stripCommandLead(words) {
    let i = 0;
    while (i < words.length) {
        const word = words[i];
        if (word === undefined)
            break;
        if (!word.quoted && /^[A-Za-z_][A-Za-z0-9_]*=/.test(word.value)) {
            i += 1;
            continue;
        }
        const base = commandBaseName(word.value);
        if (!WRAPPER_COMMANDS.has(base))
            break;
        i += 1;
        while (i < words.length) {
            const flag = words[i];
            if (flag === undefined || !flag.value.startsWith('-'))
                break;
            i += 1;
            if (WRAPPER_VALUE_FLAGS.has(flag.value) && i < words.length)
                i += 1;
        }
    }
    return words.slice(i);
}
/**
 * Collect positional arguments, skipping flags (and the values of value flags).
 * @param args - argument tokens.
 * @param valueFlags - flags that consume the following token as their value.
 * @returns the positional values.
 */
function collectPositional(args, valueFlags) {
    const out = [];
    let afterDoubleDash = false;
    for (let i = 0; i < args.length; i += 1) {
        const current = args[i];
        if (current === undefined)
            continue;
        const val = current.value;
        if (!afterDoubleDash && val === '--') {
            afterDoubleDash = true;
            continue;
        }
        if (!afterDoubleDash && val.startsWith('-') && val.length > 1) {
            if (valueFlags.has(val) || valueFlags.has(val.toLowerCase()))
                i += 1;
            continue;
        }
        out.push(val);
    }
    return out;
}
/**
 * Extract every filesystem target a shell command is clearly writing to.
 * @param command - shell command text.
 * @returns the destination tokens in command order.
 */
export function shellTargets(command) {
    if (command.trim() === '')
        return [];
    const out = [];
    const seen = new Set();
    const push = (raw) => {
        const token = cleanToken(raw);
        if (!looksLikePath(token))
            return;
        const key = token.toLowerCase();
        if (NULL_SINKS.has(key) || seen.has(key))
            return;
        seen.add(key);
        out.push(token);
    };
    for (const segment of parseShellSegments(command)) {
        const words = [];
        for (let i = 0; i < segment.length; i += 1) {
            const tok = segment[i];
            if (tok === undefined)
                continue;
            if (tok.type === 'redir') {
                const next = segment[i + 1];
                if (next !== undefined && next.type === 'word') {
                    push(next.value);
                    i += 1;
                }
                continue;
            }
            if (tok.type === 'fdredir') {
                const next = segment[i + 1];
                if (next !== undefined && next.type === 'word')
                    i += 1;
                continue;
            }
            words.push(tok);
        }
        const cmdWords = stripCommandLead(words);
        const head = cmdWords[0];
        if (head === undefined)
            continue;
        const cmd = commandBaseName(head.value);
        const args = cmdWords.slice(1);
        if (cmd === 'tee') {
            for (const target of collectPositional(args, new Set()))
                push(target);
            continue;
        }
        if (SHELL_COMMANDS.has(cmd)) {
            const inner = inlineShellCommand(cmd, args);
            if (inner !== null) {
                for (const target of shellTargets(inner))
                    push(target);
            }
            continue;
        }
        if (PS_TEE_COMMANDS.has(cmd)) {
            let explicit = false;
            for (let i = 0; i < args.length; i += 1) {
                const lower = (args[i]?.value ?? '').toLowerCase();
                if ((lower === '-filepath' || lower === '-path' || lower === '-literalpath') && args[i + 1] !== undefined) {
                    i += 1;
                    push(args[i]?.value ?? '');
                    explicit = true;
                }
            }
            if (!explicit) {
                const first = collectPositional(args, new Set(['-inputobject', '-encoding']))[0];
                if (first !== undefined)
                    push(first);
            }
            continue;
        }
        if (cmd === 'unzip') {
            for (let i = 0; i < args.length; i += 1) {
                if (args[i]?.value === '-d' && args[i + 1] !== undefined) {
                    i += 1;
                    push(args[i]?.value ?? '');
                }
            }
            continue;
        }
        if (cmd === 'tar') {
            for (let i = 0; i < args.length; i += 1) {
                const val = args[i]?.value ?? '';
                if ((val === '-C' || val === '--directory') && args[i + 1] !== undefined) {
                    i += 1;
                    push(args[i]?.value ?? '');
                }
                else if (val.startsWith('--directory=')) {
                    push(val.slice('--directory='.length));
                }
            }
            continue;
        }
        if (cmd === 'git') {
            if ((args[0]?.value ?? '').toLowerCase() === 'clone') {
                const positional = collectPositional(args.slice(1), new Set([
                    '-b', '--branch', '--depth', '--origin', '-o', '--config', '-c', '--reference',
                    '--separate-git-dir', '--filter', '--template', '-j', '--jobs',
                ]));
                const dest = positional[1];
                if (dest !== undefined)
                    push(dest);
            }
            continue;
        }
        if (cmd === 'robocopy' || cmd === 'xcopy') {
            const positional = args.map(item => item.value).filter(value => !value.startsWith('/') && !value.startsWith('-'));
            const dest = positional[1];
            if (dest !== undefined)
                push(dest);
            continue;
        }
        if (cmd === 'curl') {
            for (let i = 0; i < args.length; i += 1) {
                const val = args[i]?.value ?? '';
                if ((val === '-o' || val === '--output') && args[i + 1] !== undefined) {
                    i += 1;
                    push(args[i]?.value ?? '');
                }
                else if (val.startsWith('--output=')) {
                    push(val.slice('--output='.length));
                }
                else if (val.startsWith('-o') && val.length > 2) {
                    push(val.slice(2));
                }
            }
            continue;
        }
        if (cmd === 'wget') {
            for (let i = 0; i < args.length; i += 1) {
                const val = args[i]?.value ?? '';
                if ((val === '-O' || val === '--output-document' || val === '-P' || val === '--directory-prefix') && args[i + 1] !== undefined) {
                    i += 1;
                    push(args[i]?.value ?? '');
                }
                else if (val.startsWith('--output-document=')) {
                    push(val.slice('--output-document='.length));
                }
                else if (val.startsWith('--directory-prefix=')) {
                    push(val.slice('--directory-prefix='.length));
                }
            }
            continue;
        }
        if (cmd === 'xh' || cmd === 'aria2c' || cmd === 'iwr' || cmd === 'invoke-webrequest') {
            for (let i = 0; i < args.length; i += 1) {
                const val = args[i]?.value ?? '';
                const lower = val.toLowerCase();
                if ((lower === '-o' || lower === '--output' || lower === '-outfile' || lower === '-d' || lower === '--dir') && args[i + 1] !== undefined) {
                    i += 1;
                    push(args[i]?.value ?? '');
                }
                else if (lower.startsWith('--output=')) {
                    push(val.slice('--output='.length));
                }
                else if (lower.startsWith('--dir=')) {
                    push(val.slice('--dir='.length));
                }
            }
            continue;
        }
        if (CREATE_COMMANDS.has(cmd)) {
            const valueFlags = cmd === 'mkdir'
                ? new Set(['-m', '--mode', '-Z', '--context'])
                : new Set(['-d', '--date', '-r', '--reference', '-t']);
            for (const target of collectPositional(args, valueFlags))
                push(target);
            continue;
        }
        if (PS_WRITE_COMMANDS.has(cmd)) {
            let explicitPath = false;
            const valueFlags = new Set(['-encoding', '-value', '-itemtype', '-type', '-width', '-stream', '-delimiter']);
            for (let i = 0; i < args.length; i += 1) {
                const lower = (args[i]?.value ?? '').toLowerCase();
                if ((lower === '-filepath' || lower === '-path' || lower === '-literalpath') && args[i + 1] !== undefined) {
                    i += 1;
                    push(args[i]?.value ?? '');
                    explicitPath = true;
                }
            }
            if (!explicitPath) {
                const positional = collectPositional(args, valueFlags);
                const first = positional[0];
                if (first !== undefined)
                    push(first);
            }
            continue;
        }
        if (COPY_MOVE_COMMANDS.has(cmd)) {
            let explicitDest = false;
            const valueFlags = new Set(['-S', '--suffix', '-m', '--mode', '-o', '--owner', '-g', '--group', '-t', '--target-directory', '-destination']);
            for (let i = 0; i < args.length; i += 1) {
                const val = args[i]?.value ?? '';
                const lower = val.toLowerCase();
                if ((val === '-t' || val === '--target-directory' || lower === '-destination') && args[i + 1] !== undefined) {
                    i += 1;
                    push(args[i]?.value ?? '');
                    explicitDest = true;
                }
                else if (val.startsWith('--target-directory=')) {
                    push(val.slice('--target-directory='.length));
                    explicitDest = true;
                }
            }
            if (!explicitDest) {
                const positional = collectPositional(args, valueFlags);
                const last = positional[positional.length - 1];
                if (positional.length >= 2 && last !== undefined)
                    push(last);
            }
        }
    }
    return out;
}
/**
 * Collect path-looking targets from `*** Add|Update|Delete File:` and `*** Move to:` lines.
 * @param text - patch text.
 * @param push - collector receiving each target.
 */
function patchTargets(text, push) {
    for (const pattern of [PATCH_FILE, PATCH_MOVE]) {
        pattern.lastIndex = 0;
        let match = pattern.exec(text);
        while (match !== null) {
            const value = match[1];
            if (value !== undefined)
                push(cleanToken(value));
            match = pattern.exec(text);
        }
    }
}
/**
 * Collect every target path a file tool call writes to.
 * `apply_patch` yields the files named in its patch text; other tools yield
 * `path`-like arguments and item paths inside `edits` or `files` arrays.
 * @param toolName - tool name.
 * @param input - tool arguments.
 * @returns the unique targets in argument order.
 */
export function fileToolTargets(toolName, input) {
    const out = [];
    const seen = new Set();
    const push = (value) => {
        if (typeof value !== 'string')
            return;
        const text = cleanToken(value);
        if (text === '' || seen.has(text))
            return;
        seen.add(text);
        out.push(text);
    };
    if (toolName === 'apply_patch') {
        for (const value of Object.values(input)) {
            if (typeof value === 'string' && value.includes('*** '))
                patchTargets(value, push);
        }
    }
    for (const [key, value] of Object.entries(input)) {
        const lower = key.toLowerCase();
        if (PATH_KEYS.has(lower) && typeof value === 'string')
            push(value);
        if ((lower === 'edits' || lower === 'files') && Array.isArray(value)) {
            for (const item of value) {
                if (typeof item === 'object' && item !== null && 'path' in item) {
                    const itemPath = item.path;
                    if (typeof itemPath === 'string')
                        push(itemPath);
                }
            }
        }
    }
    return out;
}
//# sourceMappingURL=shell-targets.js.map