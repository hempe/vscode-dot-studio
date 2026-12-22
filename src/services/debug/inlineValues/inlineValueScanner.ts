/**
 * Where to show variable values while debugging C# (VS Code's inline values): the local variables and parameters of the method the
 * debugger stopped in, at each line up to the stopped line where they are named. A lexical scan, not a parser: it skips comments,
 * strings (but reads interpolation holes), member accesses and calls, and knows the C# declarations (`var x =`, `int x;`, `out var x`,
 * `foreach (var x in`, `catch (E x)`, `is T x`, `var (a, b) =`, parameters, a setter's `value`) and their scopes. VS Code then looks each
 * name up in the stopped frame's variables, so a name the scan takes for a local wrongly shows nothing. Pure (no vscode), unit-tested.
 */

/**
 * A variable's name as the debugger reports it, without the type Microsoft's debugger adds (`count [int]`, `args [string[]]`;
 * netcoredbg says `count`). VS Code's own lookup by name fails on those, which is why Microsoft's C# extension shows no inline values.
 */
export function debuggerVariableName(name: string): string {
    return name.replace(/\s+\[.*\]$/, '');
}

/** The values of a frame's variables by name, from the debugger's `variables` responses (the first scope that has a name wins) */
export function valuesByName(scopes: ReadonlyArray<ReadonlyArray<{ name: string; value: string }>>): Map<string, string> {
    const values = new Map<string, string>();
    for (const variables of scopes) {
        for (const variable of variables) {
            const name = debuggerVariableName(variable.name);
            if (!values.has(name)) {
                values.set(name, variable.value);
            }
        }
    }
    return values;
}

export interface InlineValueSpot {
    /** 0-based line and UTF-16 columns of the name, as VS Code's positions */
    line: number;
    start: number;
    end: number;
    name: string;
}

interface Token {
    kind: 'id' | 'punct' | 'literal';
    text: string;
    start: number;
    end: number;
}

/** C#'s reserved keywords: never a variable's name */
const RESERVED = new Set([
    'abstract', 'as', 'base', 'bool', 'break', 'byte', 'case', 'catch', 'char', 'checked', 'class', 'const', 'continue', 'decimal',
    'default', 'delegate', 'do', 'double', 'else', 'enum', 'event', 'explicit', 'extern', 'false', 'finally', 'fixed', 'float', 'for',
    'foreach', 'goto', 'if', 'implicit', 'in', 'int', 'interface', 'internal', 'is', 'lock', 'long', 'namespace', 'new', 'null',
    'object', 'operator', 'out', 'override', 'params', 'private', 'protected', 'public', 'readonly', 'ref', 'return', 'sbyte', 'sealed',
    'short', 'sizeof', 'stackalloc', 'static', 'string', 'struct', 'switch', 'this', 'throw', 'true', 'try', 'typeof', 'uint', 'ulong',
    'unchecked', 'unsafe', 'ushort', 'using', 'virtual', 'void', 'volatile', 'while',
]);

/** Keywords that end a type in a declaration (`int x`) */
const TYPE_KEYWORDS = new Set([
    'bool', 'byte', 'char', 'decimal', 'double', 'float', 'int', 'long', 'object', 'sbyte', 'short', 'string', 'uint', 'ulong', 'ushort',
]);

/** Contextual keywords that come before a name without being its type (`await x;`, `from x in`, `is not x`) */
const NOT_A_TYPE = new Set([
    'await', 'yield', 'from', 'select', 'where', 'let', 'join', 'orderby', 'group', 'by', 'into', 'on', 'equals', 'ascending',
    'descending', 'nameof', 'when', 'and', 'or', 'not', 'with', 'global', 'async', 'partial', 'record', 'scoped', 'required', 'file',
]);

/** Statements whose header (`{` follows) makes the block a statement's, not a method's */
const STATEMENTS = new Set([
    'if', 'else', 'for', 'foreach', 'while', 'do', 'switch', 'using', 'lock', 'fixed', 'catch', 'try', 'finally', 'checked',
    'unchecked', 'unsafe', 'case', 'default', 'return', 'yield', 'throw', 'await',
]);

/** Statements whose parenthesised header declares variables only for the statement (`foreach (var x in ...)`) */
const HEADER_SCOPED = new Set(['for', 'foreach', 'using', 'fixed', 'catch', 'while']);

const TYPE_DECLARATIONS = new Set(['class', 'struct', 'interface', 'enum', 'record', 'namespace']);
const ACCESSORS = new Set(['get', 'set', 'init', 'add', 'remove']);
const MEMBER_ACCESS = new Set(['.', '?.', '->', '::']);

const PUNCTUATORS = ['??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '::', '->', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '..'];

/** The start of an interpolation hole, as a token of its own */
const HOLE = '{$';

const isIdStart = (c: string) => /[A-Za-z_]/.test(c) || c.charCodeAt(0) > 127;
const isIdPart = (c: string) => /[\w]/.test(c) || c.charCodeAt(0) > 127;

/** Tokens of C# source, without comments, preprocessor lines and the text of strings; the holes of interpolated strings are tokenized */
export function tokenize(text: string): Token[] {
    const tokens: Token[] = [];
    lex(text, 0, text.length, tokens, false);
    return tokens;
}

/** Lexes text[pos, end); in a hole (`{...}` of an interpolated string) it stops before the `}` or `:` that ends the hole. Returns where it stopped. */
function lex(text: string, pos: number, end: number, out: Token[], hole: boolean): number {
    let lineStart = true;
    let depth = 0;
    while (pos < end) {
        const c = text[pos];
        if (c === '\n') {
            lineStart = true;
            pos++;
            continue;
        }
        if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') {
            pos++;
            continue;
        }
        if (c === '#' && lineStart && !hole) {
            while (pos < end && text[pos] !== '\n') {
                pos++;
            }
            continue;
        }
        lineStart = false;
        const next = text[pos + 1];
        if (c === '/' && next === '/') {
            while (pos < end && text[pos] !== '\n') {
                pos++;
            }
            continue;
        }
        if (c === '/' && next === '*') {
            const close = text.indexOf('*/', pos + 2);
            pos = close < 0 ? end : close + 2;
            continue;
        }
        if (hole && depth === 0 && (c === '}' || c === ':')) {
            return pos;
        }
        // strings: "...", @"...", $"...", $@"...", @$"...", $$"""...""", and character literals
        const string = /^(\$*@?\$*)("+)/.exec(text.slice(pos, pos + 12));
        if (string && (string[1] === '' || /^\$*@?\$*$/.test(string[1]))) {
            pos = readString(text, pos, end, string[1], string[2].length, out);
            continue;
        }
        if (c === '\'') {
            let p = pos + 1;
            while (p < end && text[p] !== '\'' && text[p] !== '\n') {
                p += text[p] === '\\' ? 2 : 1;
            }
            out.push({ kind: 'literal', text: '\'', start: pos, end: p + 1 });
            pos = p + 1;
            continue;
        }
        if (isIdStart(c) || (c === '@' && next !== undefined && isIdStart(next))) {
            const start = pos;
            const verbatim = c === '@';
            pos += verbatim ? 1 : 0;
            while (pos < end && isIdPart(text[pos])) {
                pos++;
            }
            const word = text.slice(verbatim ? start + 1 : start, pos);
            // a verbatim name (@class) is never a keyword: kept as a literal, so it is neither a declaration nor shown
            out.push({ kind: verbatim ? 'literal' : 'id', text: word, start, end: pos });
            continue;
        }
        if (/[0-9]/.test(c) || (c === '.' && next !== undefined && /[0-9]/.test(next))) {
            const start = pos;
            pos++;
            while (pos < end && (isIdPart(text[pos]) || (text[pos] === '.' && /[0-9]/.test(text[pos + 1] ?? '')))) {
                pos++;
            }
            out.push({ kind: 'literal', text: text.slice(start, pos), start, end: pos });
            continue;
        }
        const punct = PUNCTUATORS.find(p => text.startsWith(p, pos)) ?? c;
        if (punct === '{' || punct === '(' || punct === '[') {
            depth++;
        } else if (punct === '}' || punct === ')' || punct === ']') {
            depth--;
        }
        out.push({ kind: 'punct', text: punct, start: pos, end: pos + punct.length });
        pos += punct.length;
    }
    return pos;
}

/** Reads a string literal at pos (prefix `$`/`@`, then `quotes` quote characters); adds a literal token and the tokens of its holes */
function readString(text: string, pos: number, end: number, prefix: string, quotes: number, out: Token[]): number {
    const start = pos;
    const interpolated = prefix.includes('$');
    const verbatim = prefix.includes('@');
    pos += prefix.length;
    const literal: Token = { kind: 'literal', text: '"', start, end };
    out.push(literal);
    if (quotes >= 3 && !verbatim) {
        // a raw string: ends at the same number of quotes; its holes are not read (@"""a"" b" is verbatim, starting with an escaped quote)
        const close = text.indexOf('"'.repeat(quotes), pos + quotes);
        pos = close < 0 ? end : close + quotes;
        literal.end = pos;
        return pos;
    }
    if (quotes === 2 && !verbatim) {
        // ""
        literal.end = pos + 2;
        return pos + 2;
    }
    pos++;
    while (pos < end) {
        const c = text[pos];
        if (c === '"') {
            if (verbatim && text[pos + 1] === '"') {
                pos += 2;
                continue;
            }
            pos++;
            break;
        }
        if (c === '\\' && !verbatim) {
            pos += 2;
            continue;
        }
        if (c === '\n' && !verbatim) {
            break;
        }
        if (interpolated && c === '{') {
            if (text[pos + 1] === '{') {
                pos += 2;
                continue;
            }
            // a separator, so that the names of two holes ({a} {b}) do not read as a declaration
            out.push({ kind: 'punct', text: HOLE, start: pos, end: pos + 1 });
            pos = lex(text, pos + 1, end, out, true);
            // the format after ':' up to the hole's '}'
            while (pos < end && text[pos] !== '}' && text[pos] !== '"') {
                pos++;
            }
            if (text[pos] === '}') {
                pos++;
            }
            continue;
        }
        pos++;
    }
    literal.end = pos;
    return pos;
}

type BlockKind = 'method' | 'type' | 'other';

interface Block {
    open: number;
    close: number | undefined;
    kind: BlockKind;
    headerStart: number;
    /** A setter's, init's, adder's or remover's implicit `value` */
    implicitValue: boolean;
}

/** The token index after a balanced group opened at index `open`, or -1 */
function matching(tokens: Token[], open: number): number {
    const pairs: Record<string, string> = { '(': ')', '[': ']', '{': '}', '<': '>' };
    const opener = tokens[open].text;
    const closer = pairs[opener];
    let depth = 0;
    for (let i = open; i < tokens.length; i++) {
        if (tokens[i].text === opener) {
            depth++;
        } else if (tokens[i].text === closer) {
            depth--;
            if (depth === 0) {
                return i;
            }
        }
    }
    return -1;
}

/** Whether the `>` at index i closes a generic argument list (`List<int> x`), not a comparison */
function closesGeneric(tokens: Token[], i: number): boolean {
    let depth = 0;
    for (let k = i; k >= 0; k--) {
        const text = tokens[k].text;
        if (text === '>') {
            depth++;
        } else if (text === '<') {
            depth--;
            if (depth === 0) {
                return k > 0 && tokens[k - 1].kind === 'id';
            }
        } else if (!(tokens[k].kind === 'id' || [',', '.', '?', '[', ']', '(', ')', '::'].includes(text))) {
            return false;
        }
    }
    return false;
}

/** The kind of the block whose `{` is at index `open`, from the header tokens [headerStart, open) */
function classify(tokens: Token[], headerStart: number, open: number, inParens: boolean): { kind: BlockKind; implicitValue: boolean } {
    const other = { kind: 'other' as const, implicitValue: false };
    if (inParens) {
        return other;
    }
    let start = headerStart;
    // leading attributes: [Fact] [Theory, InlineData(1)]
    while (start < open && tokens[start].text === '[') {
        const close = matching(tokens, start);
        if (close < 0 || close >= open) {
            return other;
        }
        start = close + 1;
    }
    if (start >= open) {
        return other;
    }
    const header = tokens.slice(start, open);
    if (STATEMENTS.has(header[0].text)) {
        return other;
    }
    // top-level tokens of the header (outside parentheses and brackets)
    const top: number[] = [];
    let paren = -1;
    let depth = 0;
    header.forEach((token, index) => {
        if (token.text === '(' || token.text === '[') {
            if (depth === 0 && token.text === '(' && paren < 0) {
                paren = index;
            }
            depth++;
        } else if (token.text === ')' || token.text === ']') {
            depth--;
        } else if (depth === 0) {
            top.push(index);
        }
    });
    if (top.some(index => ['=', '=>', 'delegate'].includes(header[index].text))) {
        return other;
    }
    if (top.some(index => TYPE_DECLARATIONS.has(header[index].text) && ![':', ','].includes(header[index - 1]?.text ?? ''))) {
        return { kind: 'type', implicitValue: false };
    }
    const last = header[header.length - 1];
    if (ACCESSORS.has(last.text) && header.slice(0, -1).every(token => token.kind === 'id')) {
        return { kind: 'method', implicitValue: last.text !== 'get' };
    }
    if (paren <= 0) {
        return other;
    }
    let name = paren - 1;
    if (header[name].text === '>') {
        // a generic method: M<T>(
        let angle = 0;
        for (; name >= 0; name--) {
            if (header[name].text === '>') {
                angle++;
            } else if (header[name].text === '<' && --angle === 0) {
                break;
            }
        }
        name--;
    }
    if (name < 0) {
        return other;
    }
    const nameToken = header[name];
    const operator = header[name - 1]?.text === 'operator';
    if (!(nameToken.kind === 'id' && (!RESERVED.has(nameToken.text) || operator)) && !(nameToken.kind === 'punct' && operator)) {
        return other;
    }
    // explicit interface implementations: IDisposable.Dispose(
    let chain = name;
    while (chain >= 2 && header[chain - 1].text === '.' && header[chain - 2].kind === 'id') {
        chain -= 2;
    }
    // what comes before the name: nothing, modifiers or the return type make a method; `new` (new Foo(1) {) an object initializer
    const before = header[chain - 1];
    const isMethod = !before || (before.kind === 'id' ? before.text !== 'new' : ['>', ']', '?', '~', '*'].includes(before.text));
    return isMethod ? { kind: 'method', implicitValue: false } : other;
}

/** The `{` blocks of the file with their kinds */
function blocks(tokens: Token[]): Block[] {
    const all: Block[] = [];
    const stack: Array<{ block?: Block; parens: number; boundary: number }> = [{ parens: 0, boundary: -1 }];
    tokens.forEach((token, i) => {
        const frame = stack[stack.length - 1];
        switch (token.text) {
            case '(':
            case '[':
                frame.parens++;
                break;
            case ')':
            case ']':
                frame.parens = Math.max(0, frame.parens - 1);
                break;
            case ';':
                if (frame.parens === 0) {
                    frame.boundary = i;
                }
                break;
            case '{': {
                const headerStart = frame.boundary + 1;
                const { kind, implicitValue } = classify(tokens, headerStart, i, frame.parens > 0);
                const block: Block = { open: i, close: undefined, kind, headerStart, implicitValue };
                all.push(block);
                stack.push({ block, parens: 0, boundary: i });
                break;
            }
            case '}':
                if (stack.length > 1) {
                    stack.pop()!.block!.close = i;
                    const outer = stack[stack.length - 1];
                    if (outer.parens === 0) {
                        outer.boundary = i;
                    }
                }
                break;
        }
    });
    return all;
}

interface Declaration {
    name: string;
    token: number;
    /** Offset where the variable goes out of scope */
    scopeEnd: number;
}

/** The token index of the `(` of the innermost parenthesis group around token i (from `from`), or -1 */
function enclosingParen(tokens: Token[], from: number, i: number): number {
    const opens: number[] = [];
    for (let k = from; k < i; k++) {
        if (tokens[k].text === '(') {
            opens.push(k);
        } else if (tokens[k].text === ')') {
            opens.pop();
        } else if (tokens[k].text === '{' || tokens[k].text === '}') {
            // a lambda block inside a call: parentheses outside it do not scope its variables
            if (tokens[k].text === '{') {
                opens.push(-1);
            } else {
                while (opens.length && opens.pop() !== -1) { /* to the block's start */ }
            }
        }
    }
    const last = opens[opens.length - 1];
    return last === undefined ? -1 : last;
}

/** The token index where the type ending at token i starts (`System.Collections.Generic.List<int>[]?`) */
function typeStart(tokens: Token[], i: number): number {
    let k = i;
    for (;;) {
        const text = tokens[k]?.text;
        if (text === '?') {
            k--;
        } else if (text === ']') {
            while (k > 0 && tokens[k].text !== '[') {
                k--;
            }
            k--;
        } else if (text === '>') {
            let depth = 0;
            for (; k > 0; k--) {
                if (tokens[k].text === '>') {
                    depth++;
                } else if (tokens[k].text === '<' && --depth === 0) {
                    break;
                }
            }
            k--;
        } else {
            break;
        }
    }
    while (k >= 2 && ['.', '::'].includes(tokens[k - 1].text) && tokens[k - 2].kind === 'id') {
        k -= 2;
    }
    return k;
}

/** Tokens that may follow a declared name: `int x =`, `int x;`, `(int x, int y)`, `var x in`, `case int n when`, `Circle c =>` */
const DECLARATION_FOLLOWERS = new Set(['=', ';', ',', ')', 'in', 'when', '=>']);
/** And after a pattern (`is Foo f &&`, `case Foo f:`) */
const PATTERN_FOLLOWERS = new Set(['&&', '||', ':', '?', '}']);

function isTypeEnd(tokens: Token[], i: number): boolean {
    const token = tokens[i];
    if (!token) {
        return false;
    }
    if (token.kind === 'id') {
        return TYPE_KEYWORDS.has(token.text) || (!RESERVED.has(token.text) && !NOT_A_TYPE.has(token.text));
    }
    switch (token.text) {
        case '>':
            return closesGeneric(tokens, i);
        case ']':
            return ['[', ','].includes(tokens[i - 1]?.text ?? '');
        case '?':
            return tokens[i - 1]?.kind === 'id' || ['>', ']'].includes(tokens[i - 1]?.text ?? '');
        default:
            return false;
    }
}

const isName = (token: Token | undefined) => !!token && token.kind === 'id' && !RESERVED.has(token.text);

/** Declarations among tokens [from, to) */
function declarations(tokens: Token[], from: number, to: number, scopeOf: (token: number) => number): Declaration[] {
    const found: Declaration[] = [];
    const add = (token: number) => found.push({ name: tokens[token].text, token, scopeEnd: scopeOf(token) });
    for (let i = from; i < to; i++) {
        const token = tokens[i];
        const next = tokens[i + 1]?.text;
        // var (a, b) = ...
        if (token.text === 'var' && next === '(') {
            const close = matching(tokens, i + 1);
            for (let k = i + 2; k > 0 && k < close; k++) {
                if (isName(tokens[k]) && ['(', ','].includes(tokens[k - 1].text) && [',', ')'].includes(tokens[k + 1]?.text)) {
                    add(k);
                }
            }
            continue;
        }
        if (!isName(token) || NOT_A_TYPE.has(token.text) || i === from) {
            continue;
        }
        if (!isTypeEnd(tokens, i - 1)) {
            continue;
        }
        const pattern = ['is', 'case'].includes(tokens[typeStart(tokens, i - 1) - 1]?.text ?? '');
        if (!DECLARATION_FOLLOWERS.has(next ?? '') && !(pattern && PATTERN_FOLLOWERS.has(next ?? ''))) {
            continue;
        }
        add(i);
        if (next === '=' || next === ',') {
            // more declarators: int a = 1, b = 2;
            let depth = 0;
            for (let k = i + 1; k < to; k++) {
                const text = tokens[k].text;
                if (text === '(' || text === '[' || text === '{') {
                    depth++;
                } else if (text === ')' || text === ']' || text === '}') {
                    if (--depth < 0) {
                        break;
                    }
                } else if (text === ';' && depth === 0) {
                    break;
                } else if (text === ',' && depth === 0 && isName(tokens[k + 1]) && ['=', ',', ';'].includes(tokens[k + 2]?.text)) {
                    add(k + 1);
                }
            }
        }
    }
    return found;
}

/**
 * The names to show at the stop: for each line in [startLine, endLine] up to the stopped line, the locals and parameters of the stopped
 * method named there that are declared before the stop and still in scope at it, each once per line, in the order they are named.
 */
export function scanInlineValues(
    text: string,
    stop: { line: number; character: number },
    lines: { startLine: number; endLine: number } = { startLine: 0, endLine: Number.MAX_SAFE_INTEGER },
): InlineValueSpot[] {
    const lineStarts = [0];
    for (let i = 0; i < text.length; i++) {
        if (text[i] === '\n') {
            lineStarts.push(i + 1);
        }
    }
    if (stop.line >= lineStarts.length) {
        return [];
    }
    const stopOffset = lineStarts[stop.line] + stop.character;
    const stopLineEnd = stop.line + 1 < lineStarts.length ? lineStarts[stop.line + 1] : text.length;
    const lineOf = (offset: number) => {
        let low = 0;
        let high = lineStarts.length - 1;
        while (low < high) {
            const mid = (low + high + 1) >> 1;
            if (lineStarts[mid] <= offset) {
                low = mid;
            } else {
                high = mid - 1;
            }
        }
        return low;
    };

    const tokens = tokenize(text);
    const all = blocks(tokens);
    const encloses = (block: Block) => tokens[block.open].start < stopOffset && (block.close === undefined || tokens[block.close].start >= stopOffset);
    const around = all.filter(encloses);
    const method = [...around].reverse().find(block => block.kind === 'method');
    if (!method && around.some(block => block.kind === 'type')) {
        return [];
    }
    const from = method ? method.headerStart : 0;
    const to = tokens.findIndex(token => token.start >= stopLineEnd);
    const until = to < 0 ? tokens.length : to;

    // the offset where a variable declared at token i goes out of scope
    const scopeOf = (i: number): number => {
        const paren = enclosingParen(tokens, from, i);
        if (paren > 0 && HEADER_SCOPED.has(tokens[paren - 1].text)) {
            // for the statement after the header: a block, or up to its ';'
            const close = matching(tokens, paren);
            let depth = 0;
            for (let k = close + 1; close > 0 && k < tokens.length; k++) {
                const t = tokens[k].text;
                if (t === '{' && depth === 0) {
                    const end = matching(tokens, k);
                    return end < 0 ? Infinity : tokens[end].start;
                }
                if (t === '(' || t === '[') {
                    depth++;
                } else if (t === ')' || t === ']') {
                    depth--;
                } else if (t === ';' && depth === 0) {
                    return tokens[k].start;
                }
            }
            return Infinity;
        }
        const block = all.filter(b => b.open < i && (b.close === undefined || b.close > i)).pop();
        return block?.close === undefined ? Infinity : tokens[block.close].start;
    };

    const declared = declarations(tokens, from, until, scopeOf);
    if (method?.implicitValue) {
        declared.push({ name: 'value', token: method.headerStart, scopeEnd: method.close === undefined ? Infinity : tokens[method.close].start });
    }

    const spots: InlineValueSpot[] = [];
    const seen = new Set<string>();
    for (let i = from; i < until; i++) {
        const token = tokens[i];
        if (!isName(token)) {
            continue;
        }
        const before = tokens[i - 1]?.text ?? '';
        const after = tokens[i + 1]?.text ?? '';
        if (MEMBER_ACCESS.has(before) || after === '(' || (after === ':' && ['(', ','].includes(before))) {
            continue;
        }
        const declaration = declared
            .filter(d => d.name === token.text && (d.token === i || tokens[d.token].start <= token.start) && d.scopeEnd >= token.start)
            .pop();
        if (!declaration || tokens[declaration.token].start >= stopOffset || declaration.scopeEnd < stopOffset) {
            continue;
        }
        const line = lineOf(token.start);
        if (line < lines.startLine || line > lines.endLine || line > stop.line) {
            continue;
        }
        const key = `${line}:${token.text}`;
        if (seen.has(key)) {
            continue;
        }
        seen.add(key);
        spots.push({ line, start: token.start - lineStarts[line], end: token.end - lineStarts[line], name: token.text });
    }
    return spots;
}
