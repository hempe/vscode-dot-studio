/**
 * The `.editorconfig` text: its sections and entries read, and edits as text replacements that leave everything else as it was
 * (comments, blank lines, entries this editor does not know, their order and spacing). Pure: no `vscode`, no Node modules; the
 * EditorConfig designer's provider turns the edits into a WorkspaceEdit (undo, dirty state and save stay VS Code's).
 *
 * Where an option is written follows Visual Studio's settings editor (Roslyn's `SettingsUpdateHelper`, 17.8): an entry the C# files
 * already get is changed in place; a missing one goes after the last entry of the last section for C# files (one for C# only for a
 * `csharp_` option, one for C# and Visual Basic for a `dotnet_` option, when there is one); without such a section a new `[*.cs]` or
 * `[*.{cs,vb}]` is added at the end. Unlike Visual Studio, a `dotnet_` option also counts as found in a `[*.cs]` section (Visual Studio
 * then adds a second entry in a new `[*.{cs,vb}]` section), and the file's own line ends are used.
 */

/** A replacement of `text.slice(start, end)` by `text` */
export interface EditorConfigTextEdit {
    start: number;
    end: number;
    text: string;
}

export interface EditorConfigEntry {
    /** Lower case, as editorconfig compares keys */
    key: string;
    /** The value without the comment after it, trimmed (case kept) */
    value: string;
    /** Offsets of the value in the text */
    valueStart: number;
    valueEnd: number;
    /** Offset of the start of the entry's line */
    lineStart: number;
    /** Offset of the end of the entry's line (before its line end) */
    lineEnd: number;
}

export interface EditorConfigSection {
    /** The glob between the brackets */
    header: string;
    entries: EditorConfigEntry[];
    /** Offset of the end of the header's line */
    headerEnd: number;
}

export interface EditorConfigFile {
    root: boolean;
    /** Entries before the first section (`root`) */
    preamble: EditorConfigEntry[];
    sections: EditorConfigSection[];
    eol: '\n' | '\r\n';
}

/** Which files an option is for: `csharp_` options C# files, `dotnet_` options C# and Visual Basic, the core properties every file */
export type OptionLanguage = 'csharp' | 'dotnet' | 'any';

export type Severity = 'none' | 'silent' | 'suggestion' | 'warning' | 'error';

/** A severity as written in the file (Roslyn also reads `info`, `hidden`, and `default` = the rule's own); null: not a severity */
export function normalizeSeverity(text: string): Severity | undefined | null {
    const word = text.trim().toLowerCase();
    switch (word) {
        case 'none': case 'silent': case 'suggestion': case 'warning': case 'error':
            return word;
        case 'info':
            return 'suggestion';
        case 'hidden':
            return 'silent';
        case 'default':
            return undefined;
        default:
            return null;
    }
}

// As Roslyn's analyzer config parser reads them: `key = value` or `key : value`, a `#` or `;` starts a comment
const ENTRY = /^(\s*)([\w.\-]+)(\s*[=:]\s*)(.*?)\s*(?:[#;].*)?$/;
const HEADER = /^\s*\[((?:[^#;\\]|\\.)+)\]\s*(?:[#;].*)?$/;

export function parseEditorConfig(text: string): EditorConfigFile {
    const file: EditorConfigFile = { root: false, preamble: [], sections: [], eol: text.includes('\r\n') ? '\r\n' : '\n' };
    let offset = 0;
    for (const rawLine of text.split('\n')) {
        const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
        const lineEnd = offset + line.length;
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith('#') && !trimmed.startsWith(';')) {
            const header = HEADER.exec(line);
            const entry = header ? undefined : ENTRY.exec(line);
            if (header) {
                file.sections.push({ header: header[1], entries: [], headerEnd: lineEnd });
            } else if (entry) {
                const valueStart = offset + entry[1].length + entry[2].length + entry[3].length;
                const parsed: EditorConfigEntry = { key: entry[2].toLowerCase(), value: entry[4], valueStart, valueEnd: valueStart + entry[4].length, lineStart: offset, lineEnd };
                const section = file.sections[file.sections.length - 1];
                if (section) {
                    section.entries.push(parsed);
                } else {
                    file.preamble.push(parsed);
                    if (parsed.key === 'root') {
                        file.root = parsed.value.toLowerCase() === 'true';
                    }
                }
            }
        }
        offset += rawLine.length + 1;
    }
    return file;
}

/** An editorconfig glob as a regular expression (`*`, `**`, `?`, `[...]`, `[!...]`, `{a,b}`) */
function globToRegExp(glob: string): RegExp {
    let pattern = '';
    let braces = 0;
    for (let i = 0; i < glob.length; i++) {
        const char = glob[i];
        if (char === '\\' && i + 1 < glob.length) {
            pattern += escapeRegExp(glob[++i]);
        } else if (char === '*') {
            if (glob[i + 1] === '*') {
                pattern += '.*';
                i++;
            } else {
                pattern += '[^/]*';
            }
        } else if (char === '?') {
            pattern += '[^/]';
        } else if (char === '[') {
            const close = glob.indexOf(']', i + 1);
            if (close < 0) {
                pattern += '\\[';
            } else {
                const body = glob.slice(i + 1, close);
                pattern += body.startsWith('!') ? `[^${body.slice(1).replace(/\\/g, '\\\\')}]` : `[${body.replace(/\\/g, '\\\\')}]`;
                i = close;
            }
        } else if (char === '{') {
            braces++;
            pattern += '(?:';
        } else if (char === '}' && braces > 0) {
            braces--;
            pattern += ')';
        } else if (char === ',' && braces > 0) {
            pattern += '|';
        } else {
            pattern += escapeRegExp(char);
        }
    }
    try {
        return new RegExp(`^${pattern}$`);
    } catch {
        return /$^/;
    }
}

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
}

/**
 * Whether a section holds the folder's settings for files like `fileName`: a header for all files (`*`) or by extension (`*.cs`,
 * `*.{cs,vb}`, `{*.cs,*.vb}`, `**.cs`) that matches. Sections for one path (`src/Generated/*.cs`) or one file name are left out, as in
 * Visual Studio's designer, which shows and writes the settings of the folder: a header counts when it matches every name with the
 * file's extension (tried with a second name).
 */
export function sectionAppliesTo(header: string, fileName: string): boolean {
    if (header.includes('/')) {
        return false;
    }
    const glob = globToRegExp(header);
    return glob.test(fileName) && glob.test(`Zq9_${fileName}`);
}

const CS_FILE = 'Program.cs';
const VB_FILE = 'Module.vb';

/** The entries a C# file of the folder gets from this file, by key (the last one wins) */
export function effectiveEntries(file: EditorConfigFile, fileName = CS_FILE): Map<string, EditorConfigEntry> {
    const result = new Map<string, EditorConfigEntry>();
    for (const section of file.sections) {
        if (sectionAppliesTo(section.header, fileName)) {
            for (const entry of section.entries) {
                result.set(entry.key, entry);
            }
        }
    }
    return result;
}

/** `true:suggestion` → value `true`, severity `suggestion` (a code-style option's value with its severity) */
export function splitSeverity(text: string): { value: string; severity?: Severity } {
    const at = text.lastIndexOf(':');
    if (at > 0) {
        const severity = normalizeSeverity(text.slice(at + 1));
        if (severity !== null) {
            return { value: text.slice(0, at).trim(), severity };
        }
    }
    return { value: text.trim(), severity: undefined };
}

/** The section a missing option of `language` is added to (undefined: a new section is needed) */
export function writableSection(file: EditorConfigFile, language: OptionLanguage): EditorConfigSection | undefined {
    const writable = file.sections.filter(section => sectionAppliesTo(section.header, CS_FILE));
    const last = <T>(items: T[]) => items[items.length - 1];
    if (language === 'csharp') {
        return last(writable.filter(section => !sectionAppliesTo(section.header, VB_FILE))) ?? last(writable);
    }
    // Visual Studio writes the options of every language (indent_size, ...) as it writes .NET ones: into [*] or [*.{cs,vb}]
    if (language === 'dotnet' || language === 'any') {
        return last(writable.filter(section => sectionAppliesTo(section.header, VB_FILE))) ?? last(writable);
    }
    return last(writable);
}

/** The edits that give C# files of the folder `key = value` (see the file's comment for where) */
export function setOptionEdits(text: string, key: string, value: string, language: OptionLanguage): EditorConfigTextEdit[] {
    const file = parseEditorConfig(text);
    const existing = effectiveEntries(file).get(key.toLowerCase());
    if (existing) {
        return existing.value === value ? [] : [{ start: existing.valueStart, end: existing.valueEnd, text: value }];
    }
    return addEntriesEdits(text, file, [`${key} = ${value}`], language);
}

/** The edits that take `key` out of the sections for C# files (each of its lines with its line end) */
export function removeOptionEdits(text: string, key: string): EditorConfigTextEdit[] {
    const file = parseEditorConfig(text);
    const lower = key.toLowerCase();
    return file.sections.filter(section => sectionAppliesTo(section.header, CS_FILE)).flatMap(section => section.entries)
        .filter(entry => entry.key === lower)
        .map(entry => {
            const end = text.startsWith('\r\n', entry.lineEnd) ? entry.lineEnd + 2 : text.startsWith('\n', entry.lineEnd) ? entry.lineEnd + 1 : entry.lineEnd;
            return { start: entry.lineStart, end, text: '' };
        });
}

/** Lines added to the section `language`'s options go to (or a new one at the end) */
export function addEntriesEdits(text: string, file: EditorConfigFile, entryLines: string[], language: OptionLanguage): EditorConfigTextEdit[] {
    const eol = file.eol;
    const section = writableSection(file, language);
    if (section) {
        const lastEntry = section.entries[section.entries.length - 1];
        const at = lastEntry ? lastEntry.lineEnd : section.headerEnd;
        return [{ start: at, end: at, text: entryLines.map(line => eol + line).join('') }];
    }
    const header = language === 'csharp' ? '[*.cs]' : '[*.{cs,vb}]';
    let prefix = '';
    if (text.length > 0) {
        prefix = text.endsWith('\n') ? eol : eol + eol;
        if (/(\r?\n){2}$/.test(text)) {
            prefix = '';
        }
    }
    return [{ start: text.length, end: text.length, text: `${prefix}${header}${eol}${entryLines.join(eol)}${eol}` }];
}

/** The text with the edits made (edits do not overlap; any order) */
export function applyEdits(text: string, edits: readonly EditorConfigTextEdit[]): string {
    return [...edits].sort((a, b) => b.start - a.start).reduce((result, edit) => result.slice(0, edit.start) + edit.text + result.slice(edit.end), text);
}
