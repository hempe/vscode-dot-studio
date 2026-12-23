import * as path from 'path';
import { ProjectFileEditor as Xml } from '../../parsers/projectFileEditor';
import { escapeMsbuild } from '../project/items/projectItemEdits';
import { isBelow, resolveItem, sameFile, unescapeMsbuild } from '../project/items/itemPaths';
import { OpenApiSettings } from '../../types/openApiReference';
import { t } from '../../core/i18n';

/**
 * OpenAPI references (`<OpenApiReference>` items) as Visual Studio's "Add Connected Service > OpenAPI" writes them: the
 * text edits of the project file, the packages a reference needs, the downloaded document's name and checks, and what
 * an Update changed. No `vscode` here.
 */

/** Where Visual Studio puts downloaded documents and links documents from outside the project */
export const OPENAPI_FOLDER = 'OpenAPIs';

/** The code generator NSwag's targets run at build; brings Microsoft.Extensions.ApiDescription.Client (8.0.x, which does not warn) */
export const NSWAG_PACKAGE = 'NSwag.ApiDescription.Client';
/** What NSwag's C# client serializes with, unless `/JsonLibrary:SystemTextJson` */
export const NEWTONSOFT_PACKAGE = 'Newtonsoft.Json';
/** Deprecated in .NET 10 (`ASPDEPR001` with 10.x): Visual Studio adds it, we do not; Remove takes it out with NSwag's */
export const APIDESCRIPTION_PACKAGE = 'Microsoft.Extensions.ApiDescription.Client';

/** An OpenAPI reference as MSBuild evaluates it */
export interface OpenApiItem {
    /** The `Include` as MSBuild reports it */
    readonly include: string;
    readonly fullPath: string;
    readonly link?: string;
    readonly codeGenerator?: string;
    readonly namespace?: string;
    readonly className?: string;
    readonly options?: string;
    readonly outputPath?: string;
    /** `SourceUri` (Visual Studio) or `SourceUrl` (`dotnet openapi`) */
    readonly sourceUri?: string;
    /** The file the item is written in (the project file, or a props file) */
    readonly definedIn?: string;
}

/** The tree label of a reference: `petstore.json (OpenAPI)` */
export function openApiLabel(item: OpenApiItem): string {
    return `${path.basename(item.fullPath)} (OpenAPI)`;
}

/** A reference to add: `include` and `link` as they go into the project file (backslashes, MSBuild-escaped) */
export interface NewOpenApiReference {
    readonly include: string;
    readonly link?: string;
    readonly settings: OpenApiSettings;
    readonly sourceUri?: string;
}

/** The item for a document: Include relative to the project folder; a document outside it is linked into OpenAPIs, as Visual Studio does */
export function openApiReferenceFor(projectDir: string, documentPath: string, settings: OpenApiSettings, sourceUri?: string): NewOpenApiReference {
    const relative = path.relative(projectDir, documentPath);
    return {
        include: escapeMsbuild((path.isAbsolute(relative) ? documentPath : relative).replace(/\//g, '\\')),
        ...(isBelow(relative) ? {} : { link: escapeMsbuild(`${OPENAPI_FOLDER}\\${path.basename(documentPath)}`) }),
        settings,
        ...(sourceUri ? { sourceUri } : {}),
    };
}

interface Element {
    readonly include: string;
    readonly start: number;
    readonly end: number;
    /** End of the opening tag */
    readonly openEnd: number;
    readonly selfClosing: boolean;
}

const ELEMENT_RE = /<OpenApiReference\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>[\s\S]*?<\/OpenApiReference\s*>)/g;

/** `<OpenApiReference Include="...">` elements outside comments and targets */
function elements(content: string): Element[] {
    const ignored = Xml.ignoredRanges(content);
    const result: Element[] = [];
    for (const match of content.matchAll(ELEMENT_RE)) {
        const include = /\bInclude\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(match[1]);
        if (include && !Xml.inRanges(ignored, match.index!)) {
            const openLength = '<OpenApiReference'.length + match[1].length;
            const selfClosing = match[0].slice(openLength).startsWith('/>');
            result.push({
                include: include[1] ?? include[2], start: match.index!, end: match.index! + match[0].length,
                openEnd: match.index! + openLength + (selfClosing ? 2 : 1), selfClosing,
            });
        }
    }
    return result;
}

const usesProperties = (include: string) => /[$@]\(/.test(Xml.unescape(include));
const isPattern = (include: string) => /[*?;]/.test(Xml.unescape(include));

/** The element that lists exactly this document (not a wildcard, a list or properties) */
function findElement(content: string, projectDir: string, documentPath: string): Element | undefined {
    return elements(content).find(element => !isPattern(element.include) && !usesProperties(element.include)
        && sameFile(resolveItem(projectDir, element.include), documentPath));
}

/** Whether the project file lists the document by itself (so Remove and Configure can edit it) */
export function listsOpenApiReference(content: string, projectDir: string, documentPath: string): boolean {
    return findElement(content, projectDir, documentPath) !== undefined;
}

const ATTRIBUTE = (name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
const CHILD = (name: string) => new RegExp(`<${name}\\s*>([^<]*)</${name}\\s*>`);

/**
 * The metadata of the element listing the document as written (XML unescaped only: a signed URL's `%2B` stays), by
 * name: attributes and child elements. Undefined when no element lists it.
 */
export function readOpenApiMetadata(content: string, projectDir: string, documentPath: string): Record<string, string> | undefined {
    const element = findElement(content, projectDir, documentPath);
    if (!element) {
        return undefined;
    }
    const open = content.slice(element.start, element.openEnd);
    const result: Record<string, string> = {};
    for (const match of open.matchAll(/\s([A-Za-z][\w-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        if (match[1] !== 'Include') {
            result[match[1]] = Xml.unescape(match[2] ?? match[3]).trim();
        }
    }
    for (const match of content.slice(element.openEnd, element.end).matchAll(/<([A-Za-z][\w-]*)\s*>([^<]*)<\/\1\s*>/g)) {
        result[match[1]] = Xml.unescape(match[2]).trim();
    }
    return result;
}

/** The address Update downloads from, as written in the project file: Visual Studio's `SourceUri`, `dotnet openapi`'s `SourceUrl` */
export function sourceUriInProjectFile(content: string, projectDir: string, documentPath: string): string | undefined {
    const metadata = readOpenApiMetadata(content, projectDir, documentPath);
    return metadata?.SourceUri || metadata?.SourceUrl || undefined;
}

/** The settings of a reference as the project file writes them (Visual Studio's defaults where it does not) */
export function settingsOf(metadata: Readonly<Record<string, string>>): OpenApiSettings {
    return {
        namespace: metadata.Namespace ?? '',
        className: metadata.ClassName ?? '',
        codeGenerator: metadata.CodeGenerator || 'NSwagCSharp',
        options: metadata.Options ?? '',
    };
}

/** The element's lines: Visual Studio's attributes, `SourceUri` and `Options` as children */
function elementLines(reference: NewOpenApiReference, indent: string, unit: string): string[] {
    const { settings } = reference;
    const attributes = `Include="${Xml.escape(reference.include)}"`
        + ` CodeGenerator="${Xml.escape(settings.codeGenerator)}"`
        + (settings.namespace.trim() ? ` Namespace="${Xml.escape(settings.namespace.trim())}"` : '')
        + (settings.className.trim() ? ` ClassName="${Xml.escape(settings.className.trim())}"` : '')
        + (reference.link ? ` Link="${Xml.escape(reference.link)}"` : '');
    const children = [
        ...(reference.sourceUri ? [`<SourceUri>${Xml.escape(reference.sourceUri)}</SourceUri>`] : []),
        ...(settings.options.trim() ? [`<Options>${Xml.escape(settings.options.trim())}</Options>`] : []),
    ];
    if (children.length === 0) {
        return [`${indent}<OpenApiReference ${attributes} />`];
    }
    return [`${indent}<OpenApiReference ${attributes}>`, ...children.map(child => `${indent}${unit}${child}`), `${indent}</OpenApiReference>`];
}

/**
 * Adds the item after the last `<OpenApiReference>` in an ItemGroup without a Condition (same indentation); with only
 * conditional ones at the end of the last plain ItemGroup; else in a new ItemGroup at the end
 */
export function addOpenApiReference(content: string, reference: NewOpenApiReference): string {
    const nl = content.includes('\r\n') ? '\r\n' : '\n';
    const unit = Xml.indentUnit(content);
    const all = elements(content);
    const last = all.filter(element => Xml.inPlainItemGroup(content, element.start)).pop();
    if (last) {
        return content.slice(0, last.end) + nl + elementLines(reference, Xml.lineIndent(content, last.start), unit).join(nl) + content.slice(last.end);
    }
    if (all.length > 0) {
        return Xml.appendToLastItemGroup(content, indent => elementLines(reference, indent, unit));
    }
    return Xml.appendItemGroup(content, indent => elementLines(reference, indent, unit));
}

/**
 * Configure: sets the metadata of the element listing the document where it is written (attribute or child element);
 * an empty value removes it; metadata the element does not have yet becomes an attribute. Unchanged when no element
 * lists the document.
 */
export function setOpenApiMetadata(content: string, projectDir: string, documentPath: string, values: Readonly<Record<string, string>>): string {
    let result = content;
    for (const [name, raw] of Object.entries(values)) {
        const element = findElement(result, projectDir, documentPath);
        if (!element) {
            return content;
        }
        const value = raw.trim();
        const open = result.slice(element.start, element.openEnd);
        const attribute = ATTRIBUTE(name).exec(open);
        if (attribute) {
            const at = element.start + attribute.index;
            const replacement = value ? ` ${name}="${Xml.escape(value)}"` : '';
            result = result.slice(0, at) + replacement + result.slice(at + attribute[0].length);
            continue;
        }
        const body = result.slice(element.openEnd, element.end);
        const child = CHILD(name).exec(body);
        if (child) {
            const at = element.openEnd + child.index;
            result = value
                ? result.slice(0, at) + `<${name}>${Xml.escape(value)}</${name}>` + result.slice(at + child[0].length)
                : Xml.deleteElement(result, at, at + child[0].length);
            continue;
        }
        if (value) {
            const insertAt = element.openEnd - (element.selfClosing ? 2 : 1);
            const before = result.slice(0, insertAt).replace(/\s+$/, '');
            result = before + ` ${name}="${Xml.escape(value)}"` + (element.selfClosing ? ' ' : '') + result.slice(insertAt);
        }
    }
    return result;
}

/** Removes the element listing the document, with its ItemGroup when left empty; unchanged when none lists it by itself */
export function removeOpenApiReference(content: string, projectDir: string, documentPath: string): string {
    const element = findElement(content, projectDir, documentPath);
    if (!element) {
        return content;
    }
    const result = Xml.deleteElement(content, element.start, element.end);
    // The empty line Add put above the ItemGroup goes with it
    const blankBeforeEnd = /(\r?\n)[ \t]*\r?\n(<\/Project>)/;
    return !blankBeforeEnd.test(content) && blankBeforeEnd.test(result) ? result.replace(blankBeforeEnd, '$1$2') : result;
}

/** Whether the project references the document already (in its evaluation or, when MSBuild could not tell, in the project file) */
export function isExistingOpenApiReference(existing: readonly Pick<OpenApiItem, 'fullPath'>[], projectXml: string, projectDir: string, documentPath: string): boolean {
    return existing.some(item => sameFile(item.fullPath, documentPath)) || findElement(projectXml, projectDir, documentPath) !== undefined;
}

/** Whether the project file lists any OpenAPI reference (Remove keeps the packages while one is left) */
export function hasOpenApiReferences(content: string): boolean {
    return elements(content).length > 0;
}

/**
 * The namespace of the first C# reference of the project file that names one. NSwag generates `ApiException` only into
 * the first reference's client (`/generateExceptionClasses:false` for the others), so a further client compiles only
 * in that namespace: Add starts with it.
 */
export function firstOpenApiNamespace(content: string): string | undefined {
    for (const element of elements(content)) {
        const open = content.slice(element.start, element.openEnd);
        const body = content.slice(element.openEnd, element.end);
        const generator = ATTRIBUTE('CodeGenerator').exec(open) ?? CHILD('CodeGenerator').exec(body);
        if (generator && !/CSharp$/i.test(Xml.unescape(generator[1] ?? generator[2] ?? '').trim())) {
            continue;
        }
        const namespace = ATTRIBUTE('Namespace').exec(open) ?? CHILD('Namespace').exec(body);
        const value = namespace ? Xml.unescape(namespace[1] ?? namespace[2] ?? '').trim() : '';
        return value || undefined;
    }
    return undefined;
}

/**
 * The packages a reference needs that the project lacks: NSwag's, and Newtonsoft.Json for the C# client unless the
 * options choose System.Text.Json. Not Microsoft.Extensions.ApiDescription.Client: deprecated in .NET 10 (its 10.x
 * warns ASPDEPR001), NSwag's package brings the version it needs.
 */
export function openApiPackages(settings: OpenApiSettings, referenced: readonly string[]): string[] {
    const has = (id: string) => referenced.some(candidate => candidate.toLowerCase() === id.toLowerCase());
    const newtonsoft = /CSharp$/i.test(settings.codeGenerator) && !/\/JsonLibrary:SystemTextJson\b/i.test(settings.options);
    return [NSWAG_PACKAGE, ...(newtonsoft ? [NEWTONSOFT_PACKAGE] : [])].filter(id => !has(id));
}

const looksLikeYaml = (text: string) => /^\s*(openapi|swagger)\s*:/m.test(text) && !/^\s*[{[]/.test(text);

/** The file name of a downloaded document: the URL's last path segment, `.json` (or `.yaml` for YAML) added when it has no extension */
export function documentFileName(url: string, content?: string): string {
    let segment = '';
    try {
        const pathname = new URL(url).pathname;
        segment = pathname.slice(pathname.lastIndexOf('/') + 1);
    } catch {
        segment = '';
    }
    try {
        segment = decodeURIComponent(segment);
    } catch {
        // Not valid percent-encoding: the name as written
    }
    const name = segment.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'openapi';
    if (/\.(json|ya?ml)$/i.test(name)) {
        return name;
    }
    return `${name}.${content !== undefined && looksLikeYaml(content.replace(/^﻿/, '')) ? 'yaml' : 'json'}`;
}

/**
 * Why a downloaded file or a chosen one is not taken as an OpenAPI document, or undefined: empty, a web page, or
 * neither JSON nor YAML with `openapi` or `swagger` at the top
 */
export function documentRefusal(content: Uint8Array): string | undefined {
    const text = Buffer.from(content).toString('utf8').replace(/^﻿/, '').trim();
    if (text === '') {
        return t('the answer was empty');
    }
    if (text.startsWith('<')) {
        return t('it answered with a web page (HTML), not an OpenAPI document (a sign-in page?)');
    }
    if (text.startsWith('{')) {
        try {
            const parsed = JSON.parse(text) as Record<string, unknown>;
            if (typeof parsed?.openapi === 'string' || typeof parsed?.swagger === 'string') {
                return undefined;
            }
        } catch {
            // falls through: not JSON
        }
        return t('it is not an OpenAPI or Swagger document');
    }
    return looksLikeYaml(text) ? undefined : t('it is not an OpenAPI or Swagger document');
}

/** What an Update changed in a JSON document; undefined when either is not JSON */
export interface DocumentChanges {
    readonly operationsAdded: string[];
    readonly operationsRemoved: string[];
    readonly operationsChanged: string[];
    readonly schemasAdded: string[];
    readonly schemasRemoved: string[];
    readonly schemasChanged: string[];
}

const METHODS = ['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'];

function parseJson(text: string): Record<string, any> | undefined {
    try {
        const parsed = JSON.parse(text.replace(/^﻿/, ''));
        return parsed && typeof parsed === 'object' ? parsed : undefined;
    } catch {
        return undefined;
    }
}

function operations(document: Record<string, any>): Map<string, string> {
    const result = new Map<string, string>();
    for (const [route, item] of Object.entries<any>(document.paths ?? {})) {
        for (const method of METHODS) {
            if (item?.[method]) {
                result.set(`${method.toUpperCase()} ${route}`, JSON.stringify(item[method]));
            }
        }
    }
    return result;
}

function schemas(document: Record<string, any>): Map<string, string> {
    const all = document.components?.schemas ?? document.definitions ?? {};
    return new Map(Object.entries<any>(all).map(([name, schema]) => [name, JSON.stringify(schema)]));
}

function compare(before: Map<string, string>, after: Map<string, string>): [string[], string[], string[]] {
    return [
        [...after.keys()].filter(key => !before.has(key)),
        [...before.keys()].filter(key => !after.has(key)),
        [...after.keys()].filter(key => before.has(key) && before.get(key) !== after.get(key)),
    ];
}

export function describeChanges(before: string, after: string): DocumentChanges | undefined {
    const old = parseJson(before);
    const current = parseJson(after);
    if (!old || !current) {
        return undefined;
    }
    const [operationsAdded, operationsRemoved, operationsChanged] = compare(operations(old), operations(current));
    const [schemasAdded, schemasRemoved, schemasChanged] = compare(schemas(old), schemas(current));
    return { operationsAdded, operationsRemoved, operationsChanged, schemasAdded, schemasRemoved, schemasChanged };
}

/** The changes in words, for the Update message: `2 operations added (GET /a, POST /b), 1 schema changed (Pet)` */
export function changeSummary(changes: DocumentChanges | undefined): string {
    if (!changes) {
        return t('The document changed.');
    }
    const list = (names: readonly string[]) => names.length > 3 ? `${names.slice(0, 3).join(', ')}, ...` : names.join(', ');
    const parts = [
        changes.operationsAdded.length ? t(changes.operationsAdded.length === 1 ? '{0} operation added ({1})' : '{0} operations added ({1})', changes.operationsAdded.length, list(changes.operationsAdded)) : '',
        changes.operationsRemoved.length ? t(changes.operationsRemoved.length === 1 ? '{0} operation removed ({1})' : '{0} operations removed ({1})', changes.operationsRemoved.length, list(changes.operationsRemoved)) : '',
        changes.operationsChanged.length ? t(changes.operationsChanged.length === 1 ? '{0} operation changed ({1})' : '{0} operations changed ({1})', changes.operationsChanged.length, list(changes.operationsChanged)) : '',
        changes.schemasAdded.length ? t(changes.schemasAdded.length === 1 ? '{0} schema added ({1})' : '{0} schemas added ({1})', changes.schemasAdded.length, list(changes.schemasAdded)) : '',
        changes.schemasRemoved.length ? t(changes.schemasRemoved.length === 1 ? '{0} schema removed ({1})' : '{0} schemas removed ({1})', changes.schemasRemoved.length, list(changes.schemasRemoved)) : '',
        changes.schemasChanged.length ? t(changes.schemasChanged.length === 1 ? '{0} schema changed ({1})' : '{0} schemas changed ({1})', changes.schemasChanged.length, list(changes.schemasChanged)) : '',
    ].filter(Boolean);
    return parts.length ? parts.join('; ') : t('No operation or schema changed (descriptions or other details did).');
}

/**
 * Where NSwag writes the client: `OutputPath` (default `<file>Client.cs`, `.ts` for TypeScript) under the
 * `OpenApiCodeDirectory`, by default `obj/`
 */
export function generatedCodePath(projectDir: string, documentPath: string, metadata: Readonly<Record<string, string | undefined>>): string {
    const extension = /TypeScript$/i.test(metadata.CodeGenerator ?? '') ? '.ts' : '.cs';
    const output = metadata.OutputPath?.trim() || `${path.basename(documentPath, path.extname(documentPath))}Client${extension}`;
    const relative = unescapeMsbuild(output).replace(/[\\/]/g, path.sep);
    return path.isAbsolute(relative) ? relative : path.join(projectDir, 'obj', relative);
}
