import { VersionUtils } from '../shared/versionUtils';

/**
 * The packages written in a project file, `Directory.Build.props/targets` or `Directory.Packages.props`, read from the text as it is
 * (also while it is typed, unsaved and not well-formed): where an id or a version is, for completion, the hover, the underline of an
 * outdated version and its quick fixes. No vscode here; `projectFileNuGet.ts` connects it to the editor.
 */

export type PackageTag = 'PackageReference' | 'PackageVersion' | 'GlobalPackageReference';

/** Offsets in the text: the value between the quotes, or between `<Version>` and `</Version>` */
export interface Span {
    readonly start: number;
    readonly end: number;
}

export interface PackageVersionText extends Span {
    readonly text: string;
    readonly kind: 'Version' | 'VersionOverride' | 'VersionElement' | 'VersionOverrideElement';
}

export interface PackageEntry {
    readonly tag: PackageTag;
    readonly id: string;
    readonly idAttribute: 'Include' | 'Update';
    readonly idSpan: Span;
    /** The version that counts: VersionOverride over Version; none for a PackageReference of a project on CPM */
    readonly version?: PackageVersionText;
    /** How many versions are written (attributes and child elements together) */
    readonly versionPlaces: number;
    /** A Condition on the element or on its ItemGroup */
    readonly conditional: boolean;
    /** From the `<` of the element to the end of its start tag (or of the element) */
    readonly span: Span;
}

export type PositionContext =
    | { readonly kind: 'id'; readonly tag: PackageTag; readonly typed: string; readonly span: Span }
    | { readonly kind: 'version'; readonly tag: PackageTag; readonly id: string; readonly typed: string; readonly span: Span };

const TAGS: readonly PackageTag[] = ['PackageReference', 'PackageVersion', 'GlobalPackageReference'];
const FILE = /(\.(cs|vb|fs)proj|[\\/]directory\.build\.(props|targets)|[\\/]directory\.packages\.props)$/i;

/** A project file or one of the `Directory.*` files MSBuild imports, where packages are written */
export function isPackageFile(fileName: string): boolean {
    return FILE.test(fileName);
}

/** The text with comments blanked (same length, offsets stay) */
function withoutComments(text: string): string {
    return text.replace(/<!--[\s\S]*?(-->|$)/g, comment => comment.replace(/[^\n]/g, ' '));
}

interface Attribute {
    readonly name: string;
    readonly value: string;
    readonly start: number;
    /** The end of the value: the closing quote, or where an unclosed value stops (line end, `<`, `>`) */
    readonly end: number;
    readonly closed: boolean;
}

/** The attributes of a start tag from `from` (after the tag name) to `to`; an unclosed value runs to the line end */
function attributesIn(text: string, from: number, to: number): Attribute[] {
    const found: Attribute[] = [];
    const pattern = /([\w:.-]+)\s*=\s*(["'])/g;
    pattern.lastIndex = from;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) && match.index < to) {
        const start = match.index + match[0].length;
        const close = text.indexOf(match[2], start);
        const stop = firstOf(text, start, ['\n', '<', '>']);
        const closed = close !== -1 && (stop === -1 || close < stop);
        const end = closed ? close : (stop === -1 ? text.length : stop);
        found.push({ name: match[1], value: text.slice(start, end), start, end, closed });
        pattern.lastIndex = closed ? end + 1 : end;
    }
    return found;
}

/** The `>` that ends the start tag opened at `from` (a `>` inside a quoted attribute value, as in a Condition, does not); -1 when none */
export function startTagEnd(text: string, from: number): number {
    const pattern = /(?:[^>"']|"[^"]*"|'[^']*')*>/y;
    pattern.lastIndex = from;
    const match = pattern.exec(text);
    return match ? from + match[0].length - 1 : -1;
}

function firstOf(text: string, from: number, chars: readonly string[]): number {
    const at = chars.map(char => text.indexOf(char, from)).filter(index => index !== -1);
    return at.length ? Math.min(...at) : -1;
}

const attribute = (attributes: readonly Attribute[], name: string) => attributes.find(entry => entry.name.toLowerCase() === name.toLowerCase());

/** Whether the ItemGroup around `offset` (the last one opened before it) has a Condition */
function inConditionalGroup(text: string, offset: number): boolean {
    const open = text.lastIndexOf('<ItemGroup', offset);
    if (open === -1 || text.lastIndexOf('</ItemGroup>', offset) > open) {
        return false;
    }
    const end = startTagEnd(text, open);
    return /\bCondition\s*=/.test(text.slice(open, end === -1 ? offset : end));
}

/** The package elements of the text, in order */
export function findPackageEntries(source: string): PackageEntry[] {
    const text = withoutComments(source);
    const entries: PackageEntry[] = [];
    const pattern = /<(PackageReference|PackageVersion|GlobalPackageReference)\b/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text))) {
        const tag = match[1] as PackageTag;
        const tagEnd = startTagEnd(text, match.index);
        if (tagEnd === -1) {
            break;
        }
        const attributes = attributesIn(text, match.index + match[0].length, tagEnd);
        const idAttribute = attribute(attributes, 'Include') ?? attribute(attributes, 'Update');
        const selfClosing = text[tagEnd - 1] === '/';
        let end = tagEnd + 1;
        const versions: PackageVersionText[] = [];
        for (const name of ['Version', 'VersionOverride'] as const) {
            const value = attribute(attributes, name);
            if (value) {
                versions.push({ text: value.value.trim(), start: value.start, end: value.end, kind: name });
            }
        }
        if (!selfClosing) {
            const close = text.indexOf(`</${tag}>`, tagEnd);
            const body = close === -1 ? '' : text.slice(tagEnd + 1, close);
            for (const [name, kind] of [['Version', 'VersionElement'], ['VersionOverride', 'VersionOverrideElement']] as const) {
                const child = new RegExp(`<${name}>([^<]*)</${name}>`).exec(body);
                if (child) {
                    const start = tagEnd + 1 + child.index + name.length + 2;
                    versions.push({ text: child[1].trim(), start, end: start + child[1].length, kind });
                }
            }
            end = close === -1 ? end : close + tag.length + 3;
        }
        if (!idAttribute) {
            continue;
        }
        const override = versions.find(version => version.kind.startsWith('VersionOverride'));
        entries.push({
            tag,
            id: idAttribute.value.trim(),
            idAttribute: idAttribute.name.toLowerCase() === 'update' ? 'Update' : 'Include',
            idSpan: { start: idAttribute.start, end: idAttribute.end },
            version: override ?? versions[0],
            versionPlaces: versions.length,
            conditional: !!attribute(attributes, 'Condition') || inConditionalGroup(text, match.index),
            span: { start: match.index, end },
        });
    }
    return entries;
}

/** What the cursor is in: the id of a package element, or its version (an attribute or a `<Version>` child); undefined elsewhere */
export function contextAt(source: string, offset: number): PositionContext | undefined {
    const text = withoutComments(source);
    const open = text.lastIndexOf('<', offset - 1);
    if (open === -1) {
        return undefined;
    }
    const tagName = /^<\/?([\w.-]+)/.exec(text.slice(open))?.[1] ?? '';
    const closedBefore = text.slice(open, offset).includes('>');

    // In a start tag of a package element: Include / Update / Version / VersionOverride
    if (!closedBefore && (TAGS as readonly string[]).includes(tagName)) {
        const stop = firstOf(text, open + 1, ['<', '>']);
        const attributes = attributesIn(text, open + 1 + tagName.length, stop === -1 ? text.length : stop);
        const current = attributes.find(entry => entry.start <= offset && offset <= entry.end);
        if (!current) {
            return undefined;
        }
        const span = { start: current.start, end: current.end };
        const typed = text.slice(current.start, offset);
        const name = current.name.toLowerCase();
        if (name === 'include' || name === 'update') {
            return { kind: 'id', tag: tagName as PackageTag, typed, span };
        }
        if (name === 'version' || name === 'versionoverride') {
            const id = (attribute(attributes, 'Include') ?? attribute(attributes, 'Update'))?.value.trim();
            return id ? { kind: 'version', tag: tagName as PackageTag, id, typed, span } : undefined;
        }
        return undefined;
    }

    // In the text of a <Version> or <VersionOverride> child of a package element
    if (closedBefore && (tagName === 'Version' || tagName === 'VersionOverride') && text[open + 1] !== '/') {
        const start = open + tagName.length + 2;
        if (text.slice(start, offset).includes('<')) {
            return undefined;
        }
        const parent = TAGS.map(tag => ({ tag, at: text.lastIndexOf(`<${tag}`, open) })).sort((a, b) => b.at - a.at)[0];
        if (parent.at === -1 || text.slice(parent.at, open).includes(`</${parent.tag}>`) || /\/\s*>/.test(text.slice(parent.at, startTagEnd(text, parent.at) + 1))) {
            return undefined;
        }
        const stop = firstOf(text, offset, ['<', '\n']);
        const parentEnd = startTagEnd(text, parent.at);
        const attributes = attributesIn(text, parent.at + parent.tag.length + 1, parentEnd);
        const id = (attribute(attributes, 'Include') ?? attribute(attributes, 'Update'))?.value.trim();
        return id ? { kind: 'version', tag: parent.tag, id, typed: text.slice(start, offset), span: { start, end: stop === -1 ? text.length : stop } } : undefined;
    }
    return undefined;
}

export interface VersionCompletion {
    readonly label: string;
    readonly sortText: string;
    /** The newest stable version */
    readonly latest: boolean;
}

/**
 * The versions to offer, newest first: prereleases only when the typed text has a `-` or `shinobi.nuget.includePrerelease` is on
 * (the NuGet manager's "Include prerelease" starts from that setting)
 */
export function versionCompletions(versions: readonly string[], typed: string, includePrerelease: boolean): VersionCompletion[] {
    const shown = [...new Set(versions)].filter(VersionUtils.includePrerelease(includePrerelease || typed.includes('-'))).sort(VersionUtils.compare);
    const newest = latestStable(versions);
    return shown.map((label, index) => ({ label, sortText: String(index).padStart(5, '0'), latest: label === newest }));
}

/** The newest version without a prerelease label: what the tree's "4.3.0 available" and the Updates tab compare with */
export function latestStable(versions: readonly string[] | undefined): string | undefined {
    return versions?.filter(VersionUtils.includePrerelease(false)).sort(VersionUtils.compare)[0];
}

/** A plain version (no range, no property, no wildcard): one that can be compared and replaced */
export function isPlainVersion(text: string): boolean {
    return /^\d+(\.\d+){0,3}(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(text);
}

/** The entries whose written version is older than the newest stable one */
export function outdatedEntries(entries: readonly PackageEntry[], latestOf: (id: string) => string | undefined): { entry: PackageEntry; latest: string }[] {
    return entries.flatMap(entry => {
        const latest = entry.version && isPlainVersion(entry.version.text) ? latestOf(entry.id) : undefined;
        return latest && VersionUtils.isOutdated(entry.version!.text, latest) ? [{ entry, latest }] : [];
    });
}

export type PackageCodeAction =
    | { readonly kind: 'manager'; readonly id: string }
    | { readonly kind: 'update'; readonly id: string; readonly version: string; readonly span: Span };

/**
 * The quick fixes of an outdated version: the NuGet manager at the package always; "Update to" only when replacing the text is plainly
 * right: one plain Version attribute, no Condition, and not a PackageReference of a project on CPM (its version is central)
 */
export function packageCodeActions(entry: PackageEntry, latest: string | undefined, options: { centrallyManaged: boolean }): PackageCodeAction[] {
    const version = entry.version;
    if (!version || !isPlainVersion(version.text) || !VersionUtils.isOutdated(version.text, latest)) {
        return [];
    }
    const actions: PackageCodeAction[] = [{ kind: 'manager', id: entry.id }];
    const safe = version.kind === 'Version' && entry.versionPlaces === 1 && !entry.conditional && !(options.centrallyManaged && entry.tag === 'PackageReference');
    if (safe) {
        actions.push({ kind: 'update', id: entry.id, version: latest!, span: { start: version.start, end: version.end } });
    }
    return actions;
}

/** The version a `Directory.Packages.props` gives a package (its PackageVersion without a Condition first) */
export function centralVersionOf(propsText: string, id: string): string | undefined {
    const matching = findPackageEntries(propsText).filter(entry => entry.tag === 'PackageVersion' && entry.id.toLowerCase() === id.toLowerCase());
    return (matching.find(entry => !entry.conditional) ?? matching[0])?.version?.text;
}

export interface HoverInfo {
    readonly id: string;
    /** The version written here */
    readonly version?: string;
    /** CPM: the version of a PackageReference without one, and the file it is set in */
    readonly central?: { readonly version: string; readonly file: string };
    /** The newest stable version; not given while `shinobi.nuget.checkForUpdates` is off */
    readonly latest?: string;
    readonly description?: string;
    readonly managerLink: string;
}

/** Text as Markdown that shows it as it is (VS Code's escapeMarkdownSyntaxTokens, and `<` `>`): no links, markup or HTML of its own */
const markdownText = (text: string) => text.replace(/[\\`*_{}[\]()#+\-!~<>|]/g, '\\$&');

/**
 * The lines of the hover: "**Serilog** 4.1.0 — 4.3.0 available", the description, the link to the NuGet manager. The hover may run
 * our command, so what comes from the project file or the feed (the description is the package author's) is escaped as text.
 */
export function hoverMarkdown(info: HoverInfo, t: (message: string, ...args: unknown[]) => string): string[] {
    const version = info.version ?? info.central?.version;
    const written = info.central && !info.version
        ? `${markdownText(info.central.version)} (${markdownText(info.central.file)})`
        : markdownText(info.version ?? '');
    const outdated = !!version && isPlainVersion(version) && VersionUtils.isOutdated(version, info.latest);
    const head = `**${markdownText(info.id)}**${written ? ` ${written}` : ''}`;
    const lines = [outdated ? `${head} — ${markdownText(t('{0} available', info.latest))}` : head];
    if (info.description) {
        lines.push(markdownText(info.description.trim()));
    }
    lines.push(`[${t('Open in NuGet Package Manager')}](${info.managerLink})`);
    return lines;
}
