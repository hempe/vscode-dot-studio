import { ProjectFileEditor as Xml } from '../../parsers/projectFileEditor';
import type { FrameworkRow } from '../../types/nuget';

/**
 * Package references written per target framework in a multi-targeted project (#116): an ItemGroup (or the reference itself)
 * with a `$(TargetFramework)` condition, such as `NeinLinq` 2.2.1 for `net471` and 7.4.0 for `net10.0`. Read from the project
 * file's text, since MSBuild evaluates such a project for its first framework only, and edited as text (formatting, comments and
 * line ends stay), each framework's reference where it is written: Update does not write one version into every framework's
 * reference (what `dotnet add package` does) and Install for one framework does not add a second, unconditional reference.
 *
 * Conditions understood: `'$(TargetFramework)' == 'net48'` (also `!=`, either side, any quotes), joined with `and` / `or`,
 * `$(TargetFramework.StartsWith('net4'))`, and `'$(TargetFrameworkIdentifier)' == '.NETFramework'`. A reference under any other
 * condition, in a Choose, with a version that is not written as text (a property, a wildcard) or a `PackageReference Update` of
 * the package: not split per framework (the manager treats the package as before).
 */

/** The framework family MSBuild gives `$(TargetFrameworkIdentifier)`: `net48` .NETFramework, `net10.0` .NETCoreApp */
export function frameworkIdentifier(framework: string): string {
    const name = framework.trim().toLowerCase().split('-')[0];
    if (/^netstandard/.test(name)) {
        return '.NETStandard';
    }
    if (/^netcoreapp/.test(name) || /^net\d+\.\d+/.test(name)) {
        return '.NETCoreApp';
    }
    if (/^net[1-4]\d{1,2}$/.test(name)) {
        return '.NETFramework';
    }
    return '';
}

const lower = (value: string) => value.toLowerCase();
const unquote = (value: string) => value.trim().replace(/^(['"])(.*)\1$/, '$2');

/** The frameworks one comparison (`'$(TargetFramework)' == 'net48'`, a StartsWith) is true for; undefined: not understood */
function atomFrameworks(atom: string, frameworks: readonly string[]): string[] | undefined {
    let text = atom.trim();
    while (/^\((.*)\)$/s.test(text) && balanced(text.slice(1, -1))) {
        text = text.slice(1, -1).trim();
    }
    const startsWith = /^(!\s*)?\$\(\s*TargetFramework\.StartsWith\(\s*(['"])([^'"]*)\2\s*\)\s*\)$/i.exec(text);
    if (startsWith) {
        // A property function compares as .NET does: with case
        const hits = frameworks.filter(framework => framework.startsWith(startsWith[3]));
        return startsWith[1] ? frameworks.filter(framework => !hits.includes(framework)) : hits;
    }
    const comparison = /^(.+?)\s*(==|!=)\s*(.+)$/s.exec(text);
    if (!comparison) {
        return undefined;
    }
    const [left, right] = [unquote(comparison[1]), unquote(comparison[3])];
    const property = (side: string) => /^\$\(\s*(TargetFramework|TargetFrameworkIdentifier)\s*\)$/i.exec(side)?.[1]
        ?? (/^\$\(\s*\[MSBuild\]::GetTargetFrameworkIdentifier\(\s*(['"])\$\(\s*TargetFramework\s*\)\1\s*\)\s*\)$/i.test(side) ? 'TargetFrameworkIdentifier' : undefined);
    const name = property(left) ?? property(right);
    const value = property(left) ? right : left;
    if (!name || /\$\(/.test(value)) {
        return undefined;
    }
    // MSBuild compares strings without case
    const matches = (framework: string) => lower(name) === 'targetframework'
        ? lower(framework) === lower(value)
        : lower(frameworkIdentifier(framework)) === lower(value);
    return frameworks.filter(framework => comparison[2] === '==' ? matches(framework) : !matches(framework));
}

/** Whether the parentheses of the text pair up (so `(a) or (b)` is not taken for one group) */
function balanced(text: string): boolean {
    let depth = 0;
    for (const char of text) {
        depth += char === '(' ? 1 : char === ')' ? -1 : 0;
        if (depth < 0) {
            return false;
        }
    }
    return depth === 0;
}

/** Splits at a keyword outside parentheses and quotes */
function splitTopLevel(text: string, keyword: 'and' | 'or'): string[] {
    const parts: string[] = [];
    let depth = 0;
    let quote: string | undefined;
    let start = 0;
    const re = new RegExp(`^\\s${keyword}\\s`, 'i');
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (quote) {
            quote = char === quote ? undefined : quote;
        } else if (char === '\'' || char === '"') {
            quote = char;
        } else if (char === '(') {
            depth++;
        } else if (char === ')') {
            depth--;
        } else if (depth === 0 && re.test(text.slice(i, i + keyword.length + 2))) {
            parts.push(text.slice(start, i));
            start = i + keyword.length + 2;
            i = start - 1;
        }
    }
    parts.push(text.slice(start));
    return parts;
}

/**
 * The target frameworks (of `frameworks`, in their order) a Condition is true for; undefined when it depends on something else
 * or is not understood. An empty condition is true for all.
 */
export function conditionFrameworks(condition: string | undefined, frameworks: readonly string[]): string[] | undefined {
    const text = Xml.unescape(condition ?? '').trim();
    if (!text) {
        return [...frameworks];
    }
    const union = new Set<string>();
    for (const alternative of splitTopLevel(text, 'or')) {
        let set: string[] | undefined = [...frameworks];
        for (const atom of splitTopLevel(alternative, 'and')) {
            const hits = atomFrameworks(atom, frameworks);
            if (!hits) {
                // `(a or b) and c`: a group in parentheses is a condition of its own
                const inner = /^\s*\((.*)\)\s*$/s.exec(atom);
                const grouped = inner && balanced(inner[1]) ? conditionFrameworks(inner[1], frameworks) : undefined;
                if (!grouped) {
                    return undefined;
                }
                set = set.filter(framework => grouped.includes(framework));
                continue;
            }
            set = set.filter(framework => hits.includes(framework));
        }
        set.forEach(framework => union.add(framework));
    }
    return frameworks.filter(framework => union.has(framework));
}

const conditionOf = (openTag: string) => {
    const found = /\bCondition\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(openTag);
    return found ? found[1] ?? found[2] : undefined;
};

/** A `<PackageReference Include="id">` of the project file and the frameworks it is for */
export interface FrameworkReference {
    readonly id: string;
    /** The version as written; undefined without one */
    readonly version?: string;
    /** The project's frameworks the reference counts for; undefined when its conditions are not understood */
    readonly frameworks?: string[];
    readonly start: number;
    readonly end: number;
}

interface Group {
    readonly start: number;
    /** Where `</ItemGroup>` starts */
    readonly close: number;
    readonly condition?: string;
}

/** The ItemGroups outside comments and targets (a self-closing one has nothing in it) */
function itemGroups(content: string, ignored: readonly [number, number][]): Group[] {
    const groups: Group[] = [];
    for (const open of content.matchAll(/<ItemGroup\b((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g)) {
        if (open[2] === '/' || Xml.inRanges(ignored, open.index!)) {
            continue;
        }
        const close = content.indexOf('</ItemGroup', open.index! + open[0].length);
        if (close > 0) {
            groups.push({ start: open.index!, close, condition: conditionOf(open[1]) });
        }
    }
    return groups;
}

const chooseRanges = (content: string) =>
    [...content.matchAll(/<Choose\b[\s\S]*?<\/Choose\s*>/g)].map(match => [match.index!, match.index! + match[0].length] as [number, number]);

const versionValue = /(\sVersion\s*=\s*)(?:"([^"]*)"|'([^']*)')|(<Version\s*>)([^<]*)(<\/Version\s*>)/;

/** A version written as text (`8.0.0`, `[8.0.0]`, `[8.0,9.0)`): not a property, a wildcard or nothing */
const literalVersion = (version: string | undefined): version is string => !!version?.trim() && !/[$*@%]/.test(version);

/** Every `PackageReference` of the package in the file (Include, also Update and Remove: those make the package not split) */
export function frameworkReferences(content: string, id: string, frameworks: readonly string[]): { references: FrameworkReference[]; other: boolean } {
    const ignored = Xml.ignoredRanges(content);
    const chooses = chooseRanges(content);
    const groups = itemGroups(content, ignored);
    const references: FrameworkReference[] = [];
    let other = false;
    const elementRe = /<PackageReference\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>[\s\S]*?<\/PackageReference\s*>)/g;
    for (const match of content.matchAll(elementRe)) {
        const index = match.index!;
        if (Xml.inRanges(ignored, index)) {
            continue;
        }
        const attribute = /\b(Include|Update|Remove)\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(match[1]);
        const value = attribute ? Xml.unescape(attribute[2] ?? attribute[3]).trim() : '';
        if (!attribute || !value.split(';').some(entry => lower(entry.trim()) === lower(id))) {
            continue;
        }
        if (attribute[1] !== 'Include' || value.includes(';')) {
            other = true;
            continue;
        }
        const group = groups.filter(candidate => candidate.start < index && candidate.close > index).pop();
        const own = conditionFrameworks(conditionOf(match[1]), frameworks);
        const ofGroup = group ? conditionFrameworks(group.condition, frameworks) : [...frameworks];
        const found = versionValue.exec(match[0]);
        references.push({
            id: value,
            ...(found ? { version: Xml.unescape(found[2] ?? found[3] ?? found[5]).trim() } : {}),
            ...(own && ofGroup && !Xml.inRanges(chooses, index) ? { frameworks: own.filter(framework => ofGroup.includes(framework)) } : {}),
            start: index,
            end: index + match[0].length,
        });
    }
    return { references, other };
}

/**
 * The package's references of a multi-targeted project per framework, when they differ (another version, or none, for some
 * framework): one row per reference with the frameworks it is for, and one per framework without one (no version), in the order
 * of the project's frameworks. Undefined when the package is the same for every framework, the project has one framework, or a
 * reference is written in a way this does not follow (see the top of this file).
 */
export function frameworkRows(content: string, id: string, frameworks: readonly string[]): FrameworkRow[] | undefined {
    if (frameworks.length < 2) {
        return undefined;
    }
    const { references, other } = frameworkReferences(content, id, frameworks);
    if (other || references.length === 0 || references.some(reference => !reference.frameworks || !literalVersion(reference.version))) {
        return undefined;
    }
    const counted = references.filter(reference => reference.frameworks!.length > 0);
    const covered = counted.flatMap(reference => reference.frameworks!);
    if (counted.length === 0 || new Set(covered).size !== covered.length) {
        // For no framework of the project, or two references for one framework: not something to split
        return undefined;
    }
    const missing = frameworks.filter(framework => !covered.includes(framework));
    if (missing.length === 0 && new Set(counted.map(reference => lower(reference.version!))).size === 1) {
        return undefined;
    }
    const rows: FrameworkRow[] = [
        ...counted.map(reference => ({ frameworks: reference.frameworks!, version: reference.version! })),
        ...missing.map(framework => ({ frameworks: [framework] })),
    ];
    return rows.sort((a, b) => frameworks.indexOf(a.frameworks[0]) - frameworks.indexOf(b.frameworks[0]));
}

const newline = (content: string) => content.includes('\r\n') ? '\r\n' : '\n';

/** Sets the version on the element (attribute or child element), keeping how it is written */
function withVersion(content: string, reference: FrameworkReference, version: string): string {
    const text = content.slice(reference.start, reference.end);
    const escaped = Xml.escape(version);
    const replaced = versionValue.test(text)
        ? text.replace(versionValue, (_all, attribute?: string, _double?: string, _single?: string, open?: string, _value?: string, close?: string) =>
            attribute !== undefined ? `${attribute}"${escaped}"` : `${open}${escaped}${close}`)
        : text.replace(/(\bInclude\s*=\s*(?:"[^"]*"|'[^']*'))/, `$1 Version="${escaped}"`);
    return content.slice(0, reference.start) + replaced + content.slice(reference.end);
}

/** The condition `dotnet add package --framework` writes (and Visual Studio's templates) */
const frameworkCondition = (framework: string) => `'$(TargetFramework)' == '${framework}'`;

/** Adds the reference into an ItemGroup that is for this framework alone, or into a new one with its condition at the end */
function addForFramework(content: string, id: string, version: string, framework: string, frameworks: readonly string[]): string {
    const ignored = Xml.ignoredRanges(content);
    const chooses = chooseRanges(content);
    const element = `<PackageReference Include="${Xml.escape(id)}" Version="${Xml.escape(version)}" />`;
    const group = itemGroups(content, ignored).filter(candidate => !Xml.inRanges(chooses, candidate.start) && candidate.condition !== undefined)
        .filter(candidate => {
            const hits = conditionFrameworks(candidate.condition, frameworks);
            return hits?.length === 1 && hits[0] === framework;
        }).pop();
    if (!group) {
        return Xml.appendItemGroup(content, indent => [indent + element], frameworkCondition(framework));
    }
    const childIndent = Xml.lineIndent(content, group.start) + Xml.indentUnit(content);
    let insertAt = group.close;
    while (insertAt > 0 && /\s/.test(content[insertAt - 1])) {
        insertAt--;
    }
    const closingOwnLine = content.slice(insertAt, group.close).includes('\n');
    const tail = closingOwnLine ? '' : newline(content) + Xml.lineIndent(content, group.close);
    return content.slice(0, insertAt) + newline(content) + childIndent + element + tail + content.slice(insertAt);
}

/**
 * Install or update the package for the given frameworks only: each reference that counts for one of them gets the version (where
 * it is written; a reference for several frameworks changes for all of them), and a framework without one gets a reference in an
 * ItemGroup for that framework (an existing one, else a new one with its condition). The other frameworks' references stay.
 */
export function setFrameworkPackageReferences(content: string, id: string, version: string, selected: readonly string[], frameworks: readonly string[]): string {
    const wanted = new Set(selected.map(lower));
    const { references } = frameworkReferences(content, id, frameworks);
    let edited = content;
    // From the end, so the offsets of the elements before stay valid
    for (const reference of [...references].reverse()) {
        if (reference.frameworks?.some(framework => wanted.has(lower(framework)))) {
            edited = withVersion(edited, reference, version);
        }
    }
    const covered = new Set(references.flatMap(reference => reference.frameworks ?? []).map(lower));
    for (const framework of frameworks.filter(candidate => wanted.has(lower(candidate)) && !covered.has(lower(candidate)))) {
        edited = addForFramework(edited, id, version, framework, frameworks);
    }
    return edited;
}

/** Uninstall the package for the given frameworks only: the references that count for one of them go (an ItemGroup left empty too) */
export function removeFrameworkPackageReferences(content: string, id: string, selected: readonly string[], frameworks: readonly string[]): string {
    const wanted = new Set(selected.map(lower));
    const { references } = frameworkReferences(content, id, frameworks);
    let edited = content;
    for (const reference of [...references].reverse()) {
        if (reference.frameworks?.some(framework => wanted.has(lower(framework)))) {
            edited = Xml.deleteElement(edited, reference.start, reference.end);
        }
    }
    return edited;
}

/** The ids of the `<PackageReference Include="...">` elements of the file (outside comments and targets), each once */
export function referencedIds(content: string): string[] {
    const ignored = Xml.ignoredRanges(content);
    const ids = new Map<string, string>();
    for (const match of content.matchAll(/<PackageReference\b((?:[^>"']|"[^"]*"|'[^']*')*?)\/?>/g)) {
        const include = /\bInclude\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(match[1]);
        if (include && !Xml.inRanges(ignored, match.index!)) {
            for (const id of Xml.unescape(include[1] ?? include[2]).split(';').map(entry => entry.trim()).filter(Boolean)) {
                ids.set(lower(id), ids.get(lower(id)) ?? id);
            }
        }
    }
    return [...ids.values()];
}
