/**
 * Where a test class is declared, for its gutter glyph: Microsoft.Testing.Platform and VSTest report the file and line of each
 * test, not of its class. Found from the language server's document symbols, else by reading the file the tests are in.
 * Lines are 1-based, as the test frameworks report them.
 */

/** The class's own name and its number of type parameters: `Shop.Outer+Inner` → Inner, `Shop.ListTests`1` → ListTests, 1 */
export function parseTypeName(type: string): { name: string; arity: number } {
    // The last segment, splitting on . and + outside <...>, [...] and (...)
    let depth = 0;
    let start = 0;
    for (let i = 0; i < type.length; i++) {
        const c = type[i];
        if (c === '<' || c === '[' || c === '(') depth++;
        else if (c === '>' || c === ']' || c === ')') depth = Math.max(0, depth - 1);
        else if (depth === 0 && (c === '.' || c === '+')) start = i + 1;
    }
    let last = type.slice(start);
    // NUnit's parameterized fixtures: `FixtureTests(1,"a")`
    last = last.replace(/\(.*$/, '');
    let arity = 0;
    const backtick = /`(\d+)/.exec(last);
    if (backtick) {
        arity = Number(backtick[1]);
    } else {
        const open = last.indexOf('<');
        if (open >= 0) {
            arity = topLevelCount(last.slice(open + 1, last.lastIndexOf('>') > open ? last.lastIndexOf('>') : undefined));
        }
    }
    return { name: last.replace(/[`<[].*$/, '').trim(), arity };
}

/** `K, Dictionary<A, B>` → 2 */
function topLevelCount(list: string): number {
    if (!list.trim()) {
        return 0;
    }
    let depth = 0;
    let count = 1;
    for (const c of list) {
        if (c === '<' || c === '(' || c === '[') depth++;
        else if (c === '>' || c === ')' || c === ']') depth--;
        else if (c === ',' && depth === 0) count++;
    }
    return count;
}

type Language = 'csharp' | 'fsharp' | 'vb';

function languageOf(file: string): Language {
    const lower = file.toLowerCase();
    if (/\.fs[ix]?$/.test(lower)) return 'fsharp';
    if (lower.endsWith('.vb')) return 'vb';
    return 'csharp';
}

/** The text with comments, strings and character literals blanked out; line breaks and positions stay */
function codeOnly(text: string, language: Language): string {
    const out = text.split('');
    const blank = (from: number, to: number) => {
        for (let i = from; i < to && i < out.length; i++) {
            if (out[i] !== '\n' && out[i] !== '\r') out[i] = ' ';
        }
    };
    const lineEnd = (from: number) => {
        const end = text.indexOf('\n', from);
        return end < 0 ? text.length : end;
    };
    let i = 0;
    while (i < text.length) {
        const rest = (prefix: string, at: number) => text.startsWith(prefix, at);
        const c = text[i];
        let end = i;
        if (language === 'vb') {
            if (c === "'" || (/^rem\b/i.test(text.slice(i, i + 4)) && (i === 0 || /\s/.test(text[i - 1])))) {
                end = lineEnd(i);
            } else if (c === '"') {
                end = i + 1;
                while (end < text.length && !(text[end] === '"' && text[end + 1] !== '"') && text[end] !== '\n') end += text[end] === '"' ? 2 : 1;
                end++;
            }
        } else if (rest('//', i)) {
            end = lineEnd(i);
        } else if (language === 'csharp' && rest('/*', i)) {
            const close = text.indexOf('*/', i + 2);
            end = close < 0 ? text.length : close + 2;
        } else if (language === 'fsharp' && rest('(*', i) && !rest('(*)', i)) {
            const close = text.indexOf('*)', i + 2);
            end = close < 0 ? text.length : close + 2;
        } else if (/^[$@]*"""/.test(text.slice(i, i + 6))) {
            // Raw (C# 11) and triple-quoted (F#) strings
            const open = text.indexOf('"""', i);
            let quotes = 3;
            while (text[open + quotes] === '"') quotes++;
            const close = text.indexOf('"'.repeat(quotes), open + quotes);
            end = close < 0 ? text.length : close + quotes;
        } else if (/^(\$@|@\$|@)"/.test(text.slice(i, i + 3))) {
            // Verbatim strings: "" is a quote, line breaks belong to the string
            end = text.indexOf('"', i) + 1;
            while (end < text.length && !(text[end] === '"' && text[end + 1] !== '"')) end += text[end] === '"' ? 2 : 1;
            end++;
        } else if (c === '"' || (c === '$' && text[i + 1] === '"')) {
            end = text.indexOf('"', i) + 1;
            while (end < text.length && text[end] !== '"' && text[end] !== '\n') end += text[end] === '\\' ? 2 : 1;
            end++;
        } else if (c === "'") {
            // Character literals; F#'s 'T type parameters are not one (no closing quote right after one character)
            const literal = /^'(?:\\[^']{1,9}|[^'\\\n])'/.exec(text.slice(i, i + 12));
            if (literal) end = i + literal[0].length;
        }
        if (end > i) {
            blank(i, end);
            i = end;
        } else {
            i++;
        }
    }
    return out.join('');
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface Declaration {
    /** 1-based line of the name */
    line: number;
    arity: number;
}

function declarations(text: string, file: string, name: string): Declaration[] {
    const language = languageOf(file);
    const code = codeOnly(text, language);
    const n = escape(name);
    let pattern: RegExp;
    let parameters: (rest: string) => number;
    if (language === 'vb') {
        pattern = new RegExp(`(?<![\\w.])(?<!\\bEnd[ \\t]+)(?:Class|Module)[ \\t]+(\\[?${n}\\]?)(?![\\w])`, 'gi');
        parameters = rest => {
            const of = /^\s*\(\s*Of\b([^)]*)\)/i.exec(rest);
            return of ? topLevelCount(of[1]) : 0;
        };
    } else if (language === 'fsharp') {
        const id = /^\w+$/.test(name) ? `(?:${n}|\`\`${n}\`\`)` : `\`\`${n}\`\``;
        pattern = new RegExp(`(?:\\btype|^[ \\t]*and|\\bmodule)[ \\t]+(?:\\[<[^\\n]*?>\\][ \\t]*)?(?:(?:private|internal|public|rec)[ \\t]+)*((?:[\\w.]+\\.)?${id})(?![\\w\`])`, 'gm');
        parameters = rest => {
            const generic = /^\s*<([^>]*)>/.exec(rest);
            return generic ? topLevelCount(generic[1]) : 0;
        };
    } else {
        pattern = new RegExp(`(?<![\\w.])(?:class|record(?:\\s+class)?)\\s+(@?${n})(?![\\w])`, 'g');
        parameters = rest => {
            const generic = /^\s*<([^>]*)>/.exec(rest);
            return generic ? topLevelCount(generic[1]) : 0;
        };
    }
    const found: Declaration[] = [];
    for (const match of code.matchAll(pattern)) {
        const nameEnd = match.index! + match[0].length;
        found.push({ line: lineAt(code, nameEnd - match[1].length), arity: parameters(code.slice(nameEnd, nameEnd + 400)) });
    }
    return found;
}

function lineAt(text: string, index: number): number {
    let line = 1;
    for (let i = 0; i < index; i++) {
        if (text[i] === '\n') line++;
    }
    return line;
}

/**
 * The line of the class's declaration in a source file: of its name (`class OrderTests`, VB's `Class`, F#'s `type`/`module`), the
 * nearest one before the test (the part of a partial class, the nested class the test is in). Undefined when there is none.
 */
export function classLineInText(text: string, file: string, type: string, testLine: number | undefined): number | undefined {
    const { name, arity } = parseTypeName(type);
    if (!name) {
        return undefined;
    }
    const matches = declarations(text, file, name).filter(d => d.arity === arity);
    if (testLine === undefined) {
        return matches.length === 1 ? matches[0].line : undefined;
    }
    const before = matches.filter(d => d.line <= testLine);
    return before.length ? Math.max(...before.map(d => d.line)) : undefined;
}

/** What is used of vscode.DocumentSymbol (0-based lines) */
interface SymbolLike {
    readonly name: string;
    readonly kind: number;
    readonly range: { readonly start: { readonly line: number }; readonly end: { readonly line: number } };
    readonly selectionRange: { readonly start: { readonly line: number } };
    readonly children?: readonly SymbolLike[];
}

/** vscode.SymbolKind: Module, Class, Struct */
const TYPE_KINDS = new Set([1, 4, 22]);

function isDocumentSymbol(value: unknown): value is SymbolLike {
    const symbol = value as SymbolLike;
    return !!symbol && typeof symbol.name === 'string' && typeof symbol.kind === 'number' && !!symbol.range?.start && !!symbol.selectionRange?.start;
}

/** `GenericTests<T>` → GenericTests, 1; VB's `ListTests(Of T)` → ListTests, 1 */
function symbolName(name: string): { name: string; arity?: number } {
    const generic = /^([^<(]+?)\s*(?:<(.*)>|\(\s*Of\b(.*)\))\s*$/i.exec(name);
    if (generic) {
        return { name: generic[1].replace(/^``|``$/g, ''), arity: topLevelCount(generic[2] ?? generic[3]) };
    }
    return { name: name.replace(/^``|``$/g, '').trim() };
}

/**
 * The line of the class's name from the language server's document symbols: the innermost class of that name whose range holds the
 * test. Undefined when none does, or the symbols are SymbolInformation (no line of the name).
 */
export function classLineInSymbols(symbols: readonly unknown[], type: string, testLine: number | undefined): number | undefined {
    const { name, arity } = parseTypeName(type);
    const candidates: SymbolLike[] = [];
    const visit = (list: readonly unknown[]) => {
        for (const symbol of list) {
            if (!isDocumentSymbol(symbol)) continue;
            const parsed = symbolName(symbol.name);
            if (TYPE_KINDS.has(symbol.kind) && parsed.name.localeCompare(name, undefined, { sensitivity: 'accent' }) === 0
                && (parsed.arity === undefined || parsed.arity === arity)) {
                candidates.push(symbol);
            }
            visit(symbol.children ?? []);
        }
    };
    visit(symbols);
    if (testLine === undefined) {
        return candidates.length === 1 ? candidates[0].selectionRange.start.line + 1 : undefined;
    }
    const holding = candidates.filter(s => s.range.start.line <= testLine - 1 && testLine - 1 <= s.range.end.line);
    if (!holding.length) {
        return undefined;
    }
    const innermost = holding.reduce((a, b) => (b.range.start.line >= a.range.start.line ? b : a));
    return innermost.selectionRange.start.line + 1;
}

export interface ClassSources {
    /** The language server's document symbols of the file; undefined when there are none (no server, the file not open) */
    symbols(file: string): Promise<readonly unknown[] | undefined>;
    /** The file's text; undefined when it can't be read */
    text(file: string): string | undefined;
}

/** The line of the class's declaration (1-based): from the document symbols when they have it, else from the file's text */
export async function locateClass(file: string, type: string, testLine: number | undefined, sources: ClassSources): Promise<number | undefined> {
    try {
        const symbols = await sources.symbols(file);
        const line = symbols?.length ? classLineInSymbols(symbols, type, testLine) : undefined;
        if (line !== undefined) {
            return line;
        }
    } catch {
        // No symbols: the text decides
    }
    const text = sources.text(file);
    return text === undefined ? undefined : classLineInText(text, file, type, testLine);
}
