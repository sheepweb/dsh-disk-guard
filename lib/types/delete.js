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
 * Analyze one tokenized segment for a deletion action.
 * @param tokens - words of the segment.
 * @returns the action, or null when the segment is not a deletion candidate.
 */
function analyzeSegment(tokens) {
    if (tokens.length === 0)
        return null;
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
        return null;
    const name = baseName(head).replace(/\.exe$/, '');
    if (TRASH_COMMANDS.has(name))
        return { kind: 'trash', targets: [], recursive: false };
    if (name === 'git' && (rest[1] ?? '').toLowerCase() === 'clean') {
        const flags = rest.slice(2).filter(token => isFlag(token));
        const forced = flags.some(flag => /^-.*f/i.test(flag));
        if (!forced)
            return { kind: 'other', targets: [], recursive: false };
        return { kind: 'git-clean', targets: ['.'], recursive: true };
    }
    if (name === 'find') {
        if (!rest.some(token => token === '-delete'))
            return { kind: 'other', targets: [], recursive: false };
        const roots = [];
        for (const token of rest.slice(1)) {
            if (token.startsWith('-') || token === '(' || token === '!')
                break;
            roots.push(token);
        }
        return { kind: 'find-delete', targets: roots.length > 0 ? roots : ['.'], recursive: true };
    }
    if (!DELETE_COMMANDS.has(name))
        return { kind: 'other', targets: [], recursive: false };
    const args = rest.slice(1);
    const targets = collectTargets(args);
    const recursive = args
        .filter(token => isFlag(token))
        .some(flag => RECURSIVE_FLAGS.has(flag) || /^-[a-z]*r[a-z]*$/i.test(flag));
    return {
        kind: name === 'remove-item' || name === 'ri' ? 'remove-item' : name,
        targets,
        recursive,
        unresolved: targets.filter(target => looksUnresolvable(target)),
    };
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
        const analyzed = analyzeSegment(tokenize(segment));
        if (analyzed === null)
            continue;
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
    return out;
}
//# sourceMappingURL=delete.js.map