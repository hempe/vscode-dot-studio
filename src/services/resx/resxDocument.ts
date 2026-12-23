/**
 * The `.resx` text: its entries read, and edits as text replacements that leave everything else as it was (the header comment,
 * the schema, `<resheader>`, `<assembly>`, entries that are not strings, whitespace). Pure: no `vscode`, no Node modules; the
 * resource editor's provider turns the edits into a WorkspaceEdit (undo, dirty state and save stay VS Code's), the webview uses
 * the name check.
 */

/** A replacement of `text.slice(start, end)` by `text` */
export interface ResxTextEdit {
    start: number;
    end: number;
    text: string;
}

interface XmlAttribute {
    name: string;
    value: string;
    /** The raw value between the quotes */
    valueStart: number;
    valueEnd: number;
}

interface XmlElement {
    name: string;
    attributes: XmlAttribute[];
    /** Offset of `<` */
    start: number;
    /** Offset after the start tag's `>` */
    openEnd: number;
    /** Offset of the end tag's `<` (the start tag's end when self-closing) */
    contentEnd: number;
    /** Offset after the element */
    end: number;
    selfClosing: boolean;
    children: XmlElement[];
}

export interface ResxEntry {
    name: string;
    /** The decoded value ('' when there is none) */
    value: string;
    comment?: string;
    /** Not a string (a file, an image, ...): shown, not edited */
    readOnly: boolean;
    /** What a read-only entry is: the file of a file reference, else the type */
    kind?: string;
    element: XmlElement;
    valueElement?: XmlElement;
    commentElement?: XmlElement;
    nameAttribute: XmlAttribute;
}

export interface ResxFile {
    entries: ResxEntry[];
    eol: string;
    /** Indentation of an entry, and of its `<value>` */
    indent: string;
    childIndent: string;
    root?: XmlElement;
}

const NAME = /[A-Za-z_:][-\w.:]*/y;

/** What is wrong with a .resx file or an edit, as a code with its details: the extension host words it in the user's language */
export type ResxProblem =
    | { code: 'missing'; marker: string; line: number; column: number }
    | { code: 'badEndTag' | 'badTag' | 'unclosedTag' | 'badAttribute' | 'equalsExpected' | 'quoteExpected' | 'unclosedAttribute'; line: number; column: number }
    | { code: 'unexpectedEndTag' | 'notClosed'; name: string; line: number; column: number }
    | { code: 'noResource' | 'notString'; name: string }
    | { code: 'noRoot' };

/** Thrown by the reader and the edits; its message is only the code (for the log) */
export class ResxError extends Error {
    constructor(readonly problem: ResxProblem) {
        super(problem.code);
        this.name = 'ResxError';
    }
}

/** A problem of the reader, without its position (added from the offset) */
type Located = ResxProblem extends infer P ? P extends { line: number } ? Omit<P, 'line' | 'column'> : never : never;

/** Line and column (from 1) of an offset of the text */
function position(text: string, offset: number): { line: number; column: number } {
    const before = text.slice(0, offset);
    const lineStart = Math.max(before.lastIndexOf('\n'), before.lastIndexOf('\r')) + 1;
    return { line: (before.match(/\r\n|\r|\n/g) ?? []).length + 1, column: offset - lineStart + 1 };
}

/** The elements of the text (positions only); comments, CDATA, processing instructions and the doctype are skipped */
function parseXml(text: string): XmlElement[] {
    const top: XmlElement[] = [];
    const open: XmlElement[] = [];
    let i = 0;
    // A declaration (not an arrow): only that makes `never` narrow at the call sites
    function fail(problem: Located, offset: number): never {
        throw new ResxError({ ...problem, ...position(text, offset) } as ResxProblem);
    }
    const skipTo = (marker: string, from: number) => {
        const at = text.indexOf(marker, from);
        if (at < 0) {
            fail({ code: 'missing', marker }, from);
        }
        return at + marker.length;
    };
    while (i < text.length) {
        const lt = text.indexOf('<', i);
        if (lt < 0) {
            break;
        }
        if (text.startsWith('<!--', lt)) {
            i = skipTo('-->', lt + 4);
        } else if (text.startsWith('<![CDATA[', lt)) {
            i = skipTo(']]>', lt + 9);
        } else if (text.startsWith('<?', lt)) {
            i = skipTo('?>', lt + 2);
        } else if (text.startsWith('<!', lt)) {
            i = skipTo('>', lt + 2);
        } else if (text.startsWith('</', lt)) {
            NAME.lastIndex = lt + 2;
            const match = NAME.exec(text);
            if (!match) {
                fail({ code: 'badEndTag' }, lt);
            }
            const close = skipTo('>', lt + 2);
            const element = open.pop();
            if (!element || element.name !== match[0]) {
                fail({ code: 'unexpectedEndTag', name: match[0] }, lt);
            }
            element.contentEnd = lt;
            element.end = close;
            i = close;
        } else {
            NAME.lastIndex = lt + 1;
            const match = NAME.exec(text);
            if (!match) {
                fail({ code: 'badTag' }, lt);
            }
            let j = lt + 1 + match[0].length;
            const attributes: XmlAttribute[] = [];
            let selfClosing = false;
            for (;;) {
                while (j < text.length && /\s/.test(text[j])) {
                    j++;
                }
                if (j >= text.length) {
                    fail({ code: 'unclosedTag' }, lt);
                }
                if (text.startsWith('/>', j)) {
                    selfClosing = true;
                    j += 2;
                    break;
                }
                if (text[j] === '>') {
                    j++;
                    break;
                }
                NAME.lastIndex = j;
                const attribute = NAME.exec(text);
                if (!attribute) {
                    fail({ code: 'badAttribute' }, j);
                }
                j += attribute[0].length;
                while (/\s/.test(text[j] ?? '')) {
                    j++;
                }
                if (text[j] !== '=') {
                    fail({ code: 'equalsExpected' }, j);
                }
                j++;
                while (/\s/.test(text[j] ?? '')) {
                    j++;
                }
                const quote = text[j];
                if (quote !== '"' && quote !== '\'') {
                    fail({ code: 'quoteExpected' }, j);
                }
                const valueEnd = text.indexOf(quote, j + 1);
                if (valueEnd < 0 || text.slice(j + 1, valueEnd).includes('<')) {
                    fail({ code: 'unclosedAttribute' }, j);
                }
                attributes.push({ name: attribute[0], value: decode(text.slice(j + 1, valueEnd)), valueStart: j + 1, valueEnd });
                j = valueEnd + 1;
            }
            const element: XmlElement = { name: match[0], attributes, start: lt, openEnd: j, contentEnd: j, end: j, selfClosing, children: [] };
            (open.length ? open[open.length - 1].children : top).push(element);
            if (!selfClosing) {
                open.push(element);
            }
            i = j;
        }
    }
    if (open.length) {
        fail({ code: 'notClosed', name: open[open.length - 1].name }, open[open.length - 1].start);
    }
    return top;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' };

function decode(raw: string): string {
    return raw.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (whole, entity: string) => {
        if (entity.startsWith('#x')) {
            return String.fromCodePoint(parseInt(entity.slice(2), 16));
        }
        if (entity.startsWith('#')) {
            return String.fromCodePoint(parseInt(entity.slice(1), 10));
        }
        return ENTITIES[entity] ?? whole;
    });
}

/** Text content: entities decoded, CDATA as it is, line endings as XML reads them (\n) */
function decodeContent(raw: string): string {
    let result = '';
    let i = 0;
    while (i < raw.length) {
        const cdata = raw.indexOf('<![CDATA[', i);
        if (cdata < 0) {
            result += decode(raw.slice(i));
            break;
        }
        result += decode(raw.slice(i, cdata));
        const end = raw.indexOf(']]>', cdata);
        result += raw.slice(cdata + 9, end < 0 ? raw.length : end);
        i = end < 0 ? raw.length : end + 3;
    }
    return result.replace(/\r\n?/g, '\n');
}

const encodeText = (value: string, eol: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r\n?|\n/g, eol);
/** `quote`: the attribute's delimiter, the only quote escaped (Visual Studio writes `'` as it is inside double quotes) */
const encodeAttribute = (value: string, quote: '"' | "'" = '"') => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(quote === '"' ? /"/g : /'/g, quote === '"' ? '&quot;' : '&apos;');

const attribute = (element: XmlElement, name: string) => element.attributes.find(entry => entry.name === name);

/** Whitespace before the offset on its line, or undefined when there is other text */
function linePrefix(text: string, offset: number): string | undefined {
    const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
    const prefix = text.slice(lineStart, offset);
    return /^[ \t]*$/.test(prefix) ? prefix : undefined;
}

export function parseResx(text: string): ResxFile {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const root = parseXml(text).find(element => element.name === 'root');
    const entries: ResxEntry[] = [];
    for (const element of root?.children ?? []) {
        const nameAttribute = attribute(element, 'name');
        if (element.name !== 'data' || !nameAttribute) {
            continue;
        }
        const valueElement = element.children.find(child => child.name === 'value');
        const commentElement = element.children.find(child => child.name === 'comment');
        const content = (child?: XmlElement) => child && !child.selfClosing ? decodeContent(text.slice(child.openEnd, child.contentEnd)) : child ? '' : undefined;
        const type = attribute(element, 'type')?.value;
        const mimetype = attribute(element, 'mimetype')?.value;
        const readOnly = !!mimetype || (!!type && !/^System\.String\s*(,|$)/.test(type));
        const value = content(valueElement) ?? '';
        const kind = !readOnly ? undefined
            : type?.startsWith('System.Resources.ResXFileRef') ? value.split(';')[0]
                : (type ?? mimetype ?? '').split(',')[0].trim();
        entries.push({ name: nameAttribute.value, value, comment: content(commentElement), readOnly, kind, element, valueElement, commentElement, nameAttribute });
    }
    const first = entries[0] ?? undefined;
    const firstChild = root?.children[0];
    const indent = (first && linePrefix(text, first.element.start)) ?? (firstChild && linePrefix(text, firstChild.start)) ?? '  ';
    const firstValue = entries.find(entry => entry.valueElement)?.valueElement;
    const childIndent = (firstValue && linePrefix(text, firstValue.start)) ?? indent + (indent || '  ');
    return { entries, eol, indent: indent || '  ', childIndent: childIndent || '    ', root };
}

export function applyEdits(text: string, edits: readonly ResxTextEdit[]): string {
    let result = text;
    for (const edit of [...edits].sort((a, b) => b.start - a.start || b.end - a.end)) {
        result = result.slice(0, edit.start) + edit.text + result.slice(edit.end);
    }
    return result;
}

function entryOf(file: ResxFile, name: string): ResxEntry | undefined {
    return file.entries.find(entry => entry.name === name);
}

function editable(file: ResxFile, name: string): ResxEntry {
    const entry = entryOf(file, name);
    if (!entry) {
        throw new ResxError({ code: 'noResource', name });
    }
    if (entry.readOnly) {
        throw new ResxError({ code: 'notString', name });
    }
    return entry;
}

/** The range of an element with its line: from the end of the line before (when only whitespace precedes it) */
function withLeadingLine(text: string, element: XmlElement): { start: number; end: number } {
    const prefix = linePrefix(text, element.start);
    if (prefix === undefined) {
        return { start: element.start, end: element.end };
    }
    const lineStart = element.start - prefix.length;
    const start = lineStart > 0 && text[lineStart - 1] === '\n' ? lineStart - (text[lineStart - 2] === '\r' ? 2 : 1) : lineStart;
    return { start, end: element.end };
}

/** The value of a string entry; a self-closing `<value />` becomes `<value>...</value>` */
export function setValueEdits(text: string, name: string, value: string): ResxTextEdit[] {
    const file = parseResx(text);
    const entry = editable(file, name);
    const encoded = encodeText(value, file.eol);
    const element = entry.valueElement;
    if (element && !element.selfClosing) {
        return [{ start: element.openEnd, end: element.contentEnd, text: encoded }];
    }
    if (element) {
        return [{ start: element.start, end: element.end, text: `<value>${encoded}</value>` }];
    }
    return [{ start: entry.element.start, end: entry.element.end, text: dataElement(file, name, value, entry.comment) }];
}

/** The comment of a string entry; '' removes it */
export function setCommentEdits(text: string, name: string, comment: string): ResxTextEdit[] {
    const file = parseResx(text);
    const entry = editable(file, name);
    const element = entry.commentElement;
    if (!comment) {
        if (!element) {
            return [];
        }
        const range = withLeadingLine(text, element);
        return [{ ...range, text: '' }];
    }
    const encoded = encodeText(comment, file.eol);
    if (element && !element.selfClosing) {
        return [{ start: element.openEnd, end: element.contentEnd, text: encoded }];
    }
    if (element) {
        return [{ start: element.start, end: element.end, text: `<comment>${encoded}</comment>` }];
    }
    if (entry.element.selfClosing) {
        return [{ start: entry.element.start, end: entry.element.end, text: dataElement(file, name, entry.value, comment) }];
    }
    const after = entry.valueElement?.end ?? entry.element.openEnd;
    const indent = (entry.valueElement && linePrefix(text, entry.valueElement.start)) ?? file.childIndent;
    return [{ start: after, end: after, text: `${file.eol}${indent}<comment>${encoded}</comment>` }];
}

function dataElement(file: ResxFile, name: string, value: string, comment?: string): string {
    const { eol, indent, childIndent } = file;
    const valueText = value ? `<value>${encodeText(value, eol)}</value>` : '<value />';
    const commentText = comment ? `${eol}${childIndent}<comment>${encodeText(comment, eol)}</comment>` : '';
    return `<data name="${encodeAttribute(name)}" xml:space="preserve">${eol}${childIndent}${valueText}${commentText}${eol}${indent}</data>`;
}

/** A .resx without entries, as Visual Studio's template has it (the schema left out: the readers don't need it) */
function newResx(eol: string): string {
    return [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<root>',
        '  <resheader name="resmimetype">',
        '    <value>text/microsoft-resx</value>',
        '  </resheader>',
        '  <resheader name="version">',
        '    <value>2.0</value>',
        '  </resheader>',
        '  <resheader name="reader">',
        '    <value>System.Resources.ResXResourceReader, System.Windows.Forms, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089</value>',
        '  </resheader>',
        '  <resheader name="writer">',
        '    <value>System.Resources.ResXResourceWriter, System.Windows.Forms, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089</value>',
        '  </resheader>',
        '</root>',
        '',
    ].join(eol);
}

/** A new string entry after the last entry (or the last element of `<root>`); an empty file gets a whole .resx */
export function addEntryEdits(text: string, entry: { name: string; value: string; comment?: string }): ResxTextEdit[] {
    if (!text.trim()) {
        const created = newResx('\n');
        return [{ start: 0, end: text.length, text: applyEdits(created, addEntryEdits(created, entry)) }];
    }
    const file = parseResx(text);
    if (!file.root) {
        throw new ResxError({ code: 'noRoot' });
    }
    const element = dataElement(file, entry.name, entry.value, entry.comment);
    const last = file.entries[file.entries.length - 1]?.element ?? file.root.children[file.root.children.length - 1];
    if (last) {
        return [{ start: last.end, end: last.end, text: `${file.eol}${file.indent}${element}` }];
    }
    const at = file.root.contentEnd;
    const closePrefix = linePrefix(text, at);
    return closePrefix === undefined
        ? [{ start: at, end: at, text: `${file.eol}${file.indent}${element}${file.eol}` }]
        : [{ start: at - closePrefix.length, end: at - closePrefix.length, text: `${file.indent}${element}${file.eol}` }];
}

/** The name attribute of an entry (none when the file has no such entry) */
export function renameEntryEdits(text: string, name: string, newName: string): ResxTextEdit[] {
    const entry = entryOf(parseResx(text), name);
    const quote = entry && text[entry.nameAttribute.valueStart - 1] === "'" ? "'" : '"';
    return entry ? [{ start: entry.nameAttribute.valueStart, end: entry.nameAttribute.valueEnd, text: encodeAttribute(newName, quote) }] : [];
}

/** The entry with its line (none when the file has no such entry) */
export function removeEntryEdits(text: string, name: string): ResxTextEdit[] {
    const entry = entryOf(parseResx(text), name);
    return entry ? [{ ...withLeadingLine(text, entry.element), text: '' }] : [];
}

/** The text of a new culture file: the neutral file without its entries (header, schema, `<assembly>` kept) */
export function emptyCultureFile(neutralText: string): string {
    const file = parseResx(neutralText);
    return applyEdits(neutralText, file.entries.map(entry => ({ ...withLeadingLine(neutralText, entry.element), text: '' })));
}

/**
 * Why a name can't be used: empty, or already used (ignoring case: the generated class and VB would clash). Compared
 * trimmed, as it is written (#131: `Hello ` added a second `Hello`)
 */
export function validateResxName(name: string, names: readonly string[], current?: string): 'empty' | 'duplicate' | undefined {
    if (!name.trim()) {
        return 'empty';
    }
    const lower = name.trim().toLowerCase();
    return names.some(other => other !== current && other.toLowerCase() === lower) ? 'duplicate' : undefined;
}

/** The shape of a culture name as .NET puts it into a file name (de, de-CH, zh-Hans, sr-Latn-RS) */
const CULTURE_NAME = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i;

/** .NET culture names that the Unicode data doesn't know: the legacy Chinese names and the pseudo-locales */
const DOTNET_ONLY_CULTURES = new Set(['zh-chs', 'zh-cht', 'qps-ploc', 'qps-ploca', 'qps-plocm']);

let languageNames: Intl.DisplayNames | undefined;

/**
 * A real culture (de, de-CH, zh-Hans), not just a short name like `Web` or `App`: MSBuild's AssignCulture only takes
 * cultures .NET knows, so `Messages.Web.resx` is a neutral resource of its own. Checked against the Unicode locale data
 * (`Intl.DisplayNames` names only languages, scripts and regions it knows).
 */
export function isCultureName(name: string): boolean {
    if (!CULTURE_NAME.test(name)) {
        return false;
    }
    if (DOTNET_ONLY_CULTURES.has(name.toLowerCase())) {
        return true;
    }
    try {
        languageNames ??= new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
        return languageNames.of(name) !== undefined;
    } catch {
        return false;
    }
}

/**
 * The files shown together: the neutral `X.resx` and its culture files `X.<culture>.resx` among the folder's files. A culture
 * file opens its whole group; `Errors.Validation.resx` is a neutral file of its own (no culture), as is a culture file without
 * its neutral file.
 */
export function resxGroup(fileName: string, siblings: readonly string[]): { neutral: string; cultures: Array<{ culture: string; file: string }> } {
    const lowerSiblings = new Map(siblings.map(sibling => [sibling.toLowerCase(), sibling]));
    let base = fileName.replace(/\.resx$/i, '');
    const dot = base.lastIndexOf('.');
    if (dot > 0 && isCultureName(base.slice(dot + 1))) {
        const neutral = lowerSiblings.get(`${base.slice(0, dot)}.resx`.toLowerCase());
        if (neutral) {
            base = base.slice(0, dot);
        } else {
            return { neutral: fileName, cultures: [] };
        }
    }
    const neutral = lowerSiblings.get(`${base}.resx`.toLowerCase()) ?? `${base}.resx`;
    const prefix = `${base}.`.toLowerCase();
    const cultures = siblings
        .filter(sibling => sibling.toLowerCase().startsWith(prefix) && /\.resx$/i.test(sibling))
        .map(file => ({ culture: file.slice(prefix.length, -'.resx'.length), file }))
        .filter(({ culture }) => isCultureName(culture))
        .sort((a, b) => a.culture.localeCompare(b.culture));
    return { neutral, cultures };
}

/** A row of the resource table */
export interface ResxRow {
    name: string;
    /** The neutral value (undefined when only culture files have the name) */
    value?: string;
    comment?: string;
    readOnly: boolean;
    kind?: string;
    /** The value per culture; undefined when the culture file has no entry (a missing translation) */
    cultures: Record<string, string | undefined>;
    inNeutral: boolean;
}

/** One row per name: the neutral file's order, then names that only culture files have */
export function resxRows(neutral: ResxFile, cultures: ReadonlyArray<{ culture: string; file: ResxFile }>): ResxRow[] {
    const rows = new Map<string, ResxRow>();
    for (const entry of neutral.entries) {
        rows.set(entry.name, { name: entry.name, value: entry.value, comment: entry.comment, readOnly: entry.readOnly, kind: entry.kind, cultures: {}, inNeutral: true });
    }
    for (const { culture, file } of cultures) {
        for (const entry of file.entries) {
            let row = rows.get(entry.name);
            if (!row) {
                row = { name: entry.name, readOnly: entry.readOnly, kind: entry.kind, cultures: {}, inNeutral: false };
                rows.set(entry.name, row);
            }
            row.cultures[culture] = entry.value;
        }
    }
    return [...rows.values()];
}
