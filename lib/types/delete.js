/**
 * Recognize direct-deletion actions in shell command text. The analysis is
 * static: targets it cannot resolve are reported as `unresolved` so the caller
 * can decide whether to refuse the command.
 * @module @deepseek-ai/dsh-disk-guard/delete
 */
const DELETE_COMMANDS = new Set([
    'rm',
    'unlink',
    'rmdir',
    'rd',
    'del',
    'erase',
    'remove-item',
    'ri',
    'shred',
    'srm',
    'wipe',
]);
/** Commands that already move entries to a trash can do not count as direct deletion. */
const TRASH_COMMANDS = new Set(['trash-put', 'trash', 'trash-cli', 'recycle']);
/** Shells whose inline command string carries another command (`sh -c`, `cmd /c`, `pwsh -Command`). */
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish', 'pwsh', 'powershell', 'cmd']);
/** Interpreters whose inline program can delete files through their own APIs. */
const INTERPRETERS = new Set(['node', 'nodejs', 'deno', 'bun', 'python', 'python3', 'py', 'perl', 'ruby']);
/** Flags that hand an interpreter an inline program. */
const INLINE_FLAGS = new Set(['-e', '--eval', '-c', 'eval', '--print', '-p']);
/** Deleting APIs of the supported interpreters; a match makes an inline program a deletion. */
const DELETE_APIS = new RegExp([
    '\\b(?:fs\\.(?:rm|rmSync|unlink|unlinkSync|rmdir|rmdirSync)',
    '|fs\\.promises\\.(?:rm|unlink|rmdir)',
    '|rimraf(?:\\.sync)?',
    '|os\\.(?:remove|unlink|rmdir)',
    '|shutil\\.rmtree',
    '|FileUtils\\.rm_rf',
    '|File\\.delete',
    '|Dir\\.rmdir',
    '|FileUtils\\.rm)\\b',
    '|\\.unlink\\s*\\(',
    '|\\.rmdir\\s*\\(',
].join(''), 'i');
const RECURSIVE_FLAGS = new Set(['-r', '-rf', '-fr', '-recursive', '-recurse', '-R', '/s', '-Rf']);
/** Segment separators between commands: `&&`, `||`, `;`, `|`, and newlines. */
const SEPARATORS = /&&|\|\||[;|\r\n]/;
/**
 * Quoting forms where bash and PowerShell disagree about which quote counts:
 * escaped quotes, backticks, nested quotes inside `$( … )` or `${ … }`,
 * heredocs and here-strings, and PowerShell's curly quotes.
 */
const AMBIGUOUS_QUOTING = /\\["']|`|\$\(|\$\{[^}]*["']|<<|@["']|[\u2018-\u201f]/;
/**
 * Split command text into segments. Quoted separators only stay inside the
 * quote when quoting is unambiguous; ambiguous forms fall back to splitting on
 * every separator, which over-reports rather than swallowing a deletion.
 * @param text - command text.
 * @returns the command segments.
 */
function splitSegments(text) {
    if (AMBIGUOUS_QUOTING.test(text))
        return text.split(SEPARATORS);
    const segments = [];
    let current = '';
    let quote = null;
    for (let index = 0; index < text.length; index += 1) {
        const char = text[index] ?? '';
        if (quote !== null) {
            current += char;
            if (char === quote)
                quote = null;
            continue;
        }
        if (char === '#')
            return text.split(SEPARATORS);
        if (char === '"' || char === "'") {
            quote = char;
            current += char;
            continue;
        }
        if ((char === '&' || char === '|') && text[index + 1] === char) {
            segments.push(current);
            current = '';
            index += 1;
            continue;
        }
        if (char === ';' || char === '|' || char === '\n' || char === '\r') {
            segments.push(current);
            current = '';
            continue;
        }
        current += char;
    }
    if (quote !== null)
        return text.split(SEPARATORS);
    segments.push(current);
    return segments;
}
/**
 * Split one command segment into words, dropping the quote characters.
 * @param segment - command segment.
 * @returns the words.
 */
function tokenize(segment) {
    const tokens = [];
    let current = '';
    let quote = null;
    let started = false;
    for (let index = 0; index < segment.length; index += 1) {
        const char = segment[index] ?? '';
        if (quote !== null) {
            if (char === quote) {
                quote = null;
                continue;
            }
            if (char === '\\' && quote === '"' && index + 1 < segment.length) {
                current += segment[index + 1] ?? '';
                index += 1;
                continue;
            }
            current += char;
            continue;
        }
        if (char === '"' || char === "'") {
            quote = char;
            started = true;
            continue;
        }
        if (/\s/.test(char)) {
            if (started || current !== '') {
                tokens.push(current);
                current = '';
                started = false;
            }
            continue;
        }
        current += char;
        started = true;
    }
    if (started || current !== '')
        tokens.push(current);
    return tokens.filter(token => token !== '');
}
/**
 * Test whether a token looks like a flag (`-r`, `--force`, `/s`).
 * @param token - one word.
 * @returns whether it is a flag.
 */
function isFlag(token) {
    if (token === '')
        return false;
    if (token.startsWith('-') && token !== '-')
        return true;
    return /^\/[A-Za-z]+$/.test(token);
}
/**
 * Lowercased base name of a command token, with either slash direction accepted.
 * @param token - command word.
 * @returns the base name.
 */
function baseName(token) {
    const parts = token.replace(/\\/g, '/').split('/');
    return (parts[parts.length - 1] ?? '').toLowerCase();
}
/**
 * Collect non-flag arguments, splitting comma- and semicolon-separated lists.
 * @param tokens - argument words.
 * @returns the positional targets.
 */
function collectTargets(tokens) {
    const targets = [];
    for (const token of tokens) {
        if (isFlag(token))
            continue;
        for (const part of token.split(/[,;]/)) {
            const value = part.trim();
            if (value !== '')
                targets.push(value);
        }
    }
    return targets;
}
/**
 * Test whether a target contains patterns or variables that cannot be resolved statically.
 * @param target - one target word.
 * @returns whether it is unresolvable.
 */
function looksUnresolvable(target) {
    if (target === '')
        return true;
    if (/[$%]/.test(target))
        return true;
    return /[*?]/.test(target);
}
/**
 * Read the inline command string of a shell invocation (`sh -c "…"`,
 * `cmd /c "…"`, `pwsh -Command "…"`).
 * @param name - lowercased shell command name.
 * @param args - words after the shell name.
 * @returns the inline command text, or null when the shell runs a script file.
 */
function shellInlineCommand(name, args) {
    const flags = name === 'cmd'
        ? new Set(['/c', '/k'])
        : new Set(['-c', '-command', '--command', '-encodedcommand']);
    for (let index = 0; index < args.length; index += 1) {
        const word = args[index] ?? '';
        const lower = word.toLowerCase();
        if (!flags.has(lower))
            continue;
        const value = args[index + 1];
        return value === undefined || value.trim() === '' ? null : value;
    }
    return null;
}
/**
 * Drop the flags of an `xargs` invocation and return the command words after them.
 * @param args - words after `xargs`.
 * @returns the wrapped command words.
 */
function xargsCommand(args) {
    const valueFlags = new Set(['-i', '-l', '-n', '-p', '-s', '-d', '-e', '-a']);
    let index = 0;
    while (index < args.length) {
        const word = args[index] ?? '';
        if (!isFlag(word))
            break;
        index += 1;
        if (valueFlags.has(word.toLowerCase()) && index < args.length)
            index += 1;
    }
    return args.slice(index);
}
/**
 * Read the inline program of an interpreter invocation (`node -e "…"`,
 * `python -c "…"`, `deno eval "…"`).
 * @param args - words after the interpreter name.
 * @returns the program text, or null when the interpreter runs a script file.
 */
function interpreterInlineProgram(args) {
    for (let index = 0; index < args.length; index += 1) {
        const word = args[index] ?? '';
        const lower = word.toLowerCase();
        if (!INLINE_FLAGS.has(lower))
            continue;
        if (lower === 'eval') {
            const value = args[index + 1];
            return value === undefined || value.trim() === '' ? null : value;
        }
        const value = args[index + 1];
        return value === undefined || value.trim() === '' ? null : value;
    }
    return null;
}
/**
 * Analyze one tokenized segment for a deletion action.
 * @param tokens - words of the segment.
 * @returns every deletion action the segment contains; empty when it deletes nothing.
 */
function analyzeSegment(tokens) {
    if (tokens.length === 0)
        return [];
    let index = 0;
    while (index < tokens.length) {
        const token = tokens[index] ?? '';
        if (token === 'sudo' || token === 'doas' || token === 'command' || token === 'time') {
            index += 1;
            while (index < tokens.length && isFlag(tokens[index] ?? ''))
                index += 1;
            continue;
        }
        if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
            index += 1;
            continue;
        }
        break;
    }
    const rest = tokens.slice(index);
    const head = rest[0];
    if (head === undefined)
        return [];
    const name = baseName(head).replace(/\.exe$/, '');
    if (TRASH_COMMANDS.has(name))
        return [{ kind: 'trash', targets: [], recursive: false }];
    if (SHELLS.has(name)) {
        const inner = shellInlineCommand(name, rest.slice(1));
        if (inner === null)
            return [{ kind: 'other', targets: [], recursive: false }];
        return findDeletes(inner).map(action => ({
            kind: action.kind,
            targets: action.targets,
            recursive: action.recursive,
            unresolved: action.unresolved,
        }));
    }
    if (name === 'xargs') {
        const wrapped = analyzeSegment(xargsCommand(rest.slice(1)));
        return wrapped
            .filter(item => item.kind !== 'other' && item.kind !== 'trash')
            .map(item => ({ ...item, unresolved: [...(item.unresolved ?? []), '<stdin>'] }));
    }
    if (INTERPRETERS.has(name)) {
        const program = interpreterInlineProgram(rest.slice(1));
        if (program === null || !DELETE_APIS.test(program))
            return [{ kind: 'other', targets: [], recursive: false }];
        return [{ kind: `${name}-inline`, targets: [], recursive: true, unresolved: ['<inline program>'] }];
    }
    if (name === 'git' && (rest[1] ?? '').toLowerCase() === 'clean') {
        const flags = rest.slice(2).filter(token => isFlag(token));
        const forced = flags.some(flag => /^-.*f/i.test(flag));
        if (!forced)
            return [{ kind: 'other', targets: [], recursive: false }];
        return [{ kind: 'git-clean', targets: ['.'], recursive: true }];
    }
    if (name === 'find') {
        const deleteFlag = rest.includes('-delete');
        const execIndex = rest.findIndex(token => token === '-exec' || token === '-execdir' || token === '-ok');
        let execDeletes = false;
        if (execIndex !== -1) {
            const wrapped = analyzeSegment(rest.slice(execIndex + 1).filter(token => token !== '{}' && token !== '+' && token !== ';'));
            execDeletes = wrapped.some(item => item.kind !== 'other' && item.kind !== 'trash');
        }
        if (!deleteFlag && !execDeletes)
            return [{ kind: 'other', targets: [], recursive: false }];
        const roots = [];
        for (const token of rest.slice(1)) {
            if (token.startsWith('-') || token === '(' || token === '!' || token === ')')
                break;
            roots.push(token);
        }
        return [{ kind: deleteFlag ? 'find-delete' : 'find-exec', targets: roots.length > 0 ? roots : ['.'], recursive: true }];
    }
    if (!DELETE_COMMANDS.has(name))
        return [{ kind: 'other', targets: [], recursive: false }];
    const args = rest.slice(1);
    const targets = collectTargets(args);
    const recursive = args
        .filter(token => isFlag(token))
        .some(flag => RECURSIVE_FLAGS.has(flag) || /^-[a-z]*r[a-z]*$/i.test(flag));
    return [{
            kind: name === 'remove-item' || name === 'ri' ? 'remove-item' : name,
            targets,
            recursive,
            unresolved: targets.filter(target => looksUnresolvable(target)),
        }];
}
/**
 * Parse every direct-deletion action in a command.
 * @param command - shell command text.
 * @returns the deletion actions, each with its originating segment.
 */
export function findDeletes(command) {
    const text = command;
    if (text.trim() === '')
        return [];
    const out = [];
    for (const segment of splitSegments(text)) {
        if (segment.trim() === '')
            continue;
        for (const analyzed of analyzeSegment(tokenize(segment))) {
            if (analyzed.kind === 'other' || analyzed.kind === 'trash')
                continue;
            out.push({
                kind: analyzed.kind,
                targets: analyzed.targets,
                recursive: analyzed.recursive,
                unresolved: analyzed.unresolved ?? [],
                text: segment.trim(),
            });
        }
    }
    return out;
}
//# sourceMappingURL=delete.js.map