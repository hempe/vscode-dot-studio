import * as path from 'path';
import { t } from '../../core/i18n';
import { ProjectFileEditor } from '../../parsers/projectFileEditor';
import type { UnusedReferenceKind, UnusedReferenceRow } from '../../types/unusedReferences';

/**
 * Remove Unused References without VS Code: what our server extension's analysis says (Shinobi.Refactorings.UnusedReferencesHandler),
 * checked against the project file (only what it names itself can be removed there), and the edit that removes the chosen references.
 */

/** The server's answer for one reference (UnusedReferences.cs, ReferenceVerdict) */
export interface ReferenceVerdict {
    kind: UnusedReferenceKind;
    name: string;
    /** The referenced project file (projects) */
    path?: string;
    used: boolean;
    /** analyzers | build | notCompiled | noAssemblies | notAllFrameworks */
    keepReason?: string;
}

export interface UnusedReferencesResult {
    references: ReferenceVerdict[];
    compileErrors: number;
    frameworks: number;
    analysedFrameworks: number;
}

/** A PackageReference or ProjectReference written in the project file itself (not one from Directory.Build.props) */
export interface DeclaredReference {
    kind: UnusedReferenceKind;
    /** The package id, or the project file as a full path */
    include: string;
    /** Its metadata, as attributes or child elements (`TreatAsUsed`, `ReferenceOutputAssembly`, ...), names in lower case */
    metadata: Record<string, string>;
}

const samePath = (a: string, b: string) => process.platform === 'win32'
    ? path.normalize(a).toLowerCase() === path.normalize(b).toLowerCase()
    : path.normalize(a) === path.normalize(b);

const ELEMENT: Record<UnusedReferenceKind, string> = { package: 'PackageReference', project: 'ProjectReference' };

/** The metadata of an item element: its attributes and its child elements (`<PrivateAssets>all</PrivateAssets>`) */
function metadataOf(element: string): Record<string, string> {
    const metadata: Record<string, string> = {};
    const open = /^<[\w.-]+\b((?:[^>"']|"[^"]*"|'[^']*')*?)\/?>/.exec(element);
    for (const attribute of (open?.[1] ?? '').matchAll(/([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        metadata[attribute[1].toLowerCase()] = ProjectFileEditor.unescape(attribute[2] ?? attribute[3]);
    }
    for (const child of element.matchAll(/<([\w.-]+)\b[^>]*>([^<]*)<\/\1\s*>/g)) {
        metadata[child[1].toLowerCase()] = ProjectFileEditor.unescape(child[2].trim());
    }
    return metadata;
}

/** The package and project references the project file names (outside comments and targets) */
export function declaredReferences(content: string, projectDir: string): DeclaredReference[] {
    return ProjectFileEditor.findItemElements(content, 'Include').flatMap((item): DeclaredReference[] => {
        const kind = item.itemType === 'PackageReference' ? 'package' : item.itemType === 'ProjectReference' ? 'project' : undefined;
        if (!kind) {
            return [];
        }
        const include = kind === 'project' ? path.resolve(projectDir, item.value.replace(/[\\/]/g, path.sep)) : item.value;
        return [{ kind, include, metadata: metadataOf(content.slice(item.start, item.end)) }];
    });
}

const isTrue = (value: string | undefined) => value?.trim().toLowerCase() === 'true';
const isFalse = (value: string | undefined) => value?.trim().toLowerCase() === 'false';

/** An Aspire AppHost: its project references are the app's resources (a generated `Projects.<Name>` class), not assemblies its code uses */
export function isAspireAppHost(content: string): boolean {
    return /\bAspire\.AppHost\.Sdk\b/i.test(content) || /<IsAspireHost>\s*true\s*<\/IsAspireHost>/i.test(content);
}

/** Why the project file says a reference stays, though the code does not use it */
function projectFileReason(declared: DeclaredReference, appHost: boolean): string | undefined {
    if (declared.kind !== 'project') {
        return undefined;
    }
    if (isFalse(declared.metadata.referenceoutputassembly)) {
        return 'buildOrder';
    }
    if (/\bAnalyzer\b/i.test(declared.metadata.outputitemtype ?? '')) {
        return 'analyzerProject';
    }
    if (appHost && !isFalse(declared.metadata.isaspireprojectresource)) {
        return 'aspire';
    }
    return undefined;
}

/** The reason a reference is offered with Keep, in the user's language */
export function reasonText(reason: string): string {
    switch (reason) {
        case 'analyzers': return t('Brings analyzers or source generators, which the compiler runs.');
        case 'build': return t('Adds MSBuild props or targets (a test SDK, runner or collector): the build may need it.');
        case 'notCompiled': return t('Its IncludeAssets leave out compile: the code cannot use it, it is there for something else.');
        case 'noAssemblies': return t('Has no assemblies for the code (run-time, native or content files only).');
        case 'notAllFrameworks': return t('Not every target framework of the project was analysed.');
        case 'buildOrder': return t('ReferenceOutputAssembly is false: it is there for the build order.');
        case 'analyzerProject': return t('An analyzer or source generator project (OutputItemType Analyzer).');
        case 'aspire': return t('A resource of the Aspire AppHost.');
        default: return reason;
    }
}

/**
 * The dialog's rows: the references the code does not use that the project file names itself (others come from Directory.Build.props
 * or the SDK and cannot be removed here), without those marked `TreatAsUsed` (as Visual Studio). Remove for each, Keep with the
 * reason when the build may need it. Packages first, then projects, each by name.
 */
export function unusedReferenceRows(result: UnusedReferencesResult, content: string, projectDir: string): UnusedReferenceRow[] {
    const declared = declaredReferences(content, projectDir);
    const appHost = isAspireAppHost(content);
    const rows: UnusedReferenceRow[] = [];
    for (const verdict of result.references) {
        if (verdict.used) {
            continue;
        }
        const items = declared.filter(item => item.kind === verdict.kind && (verdict.kind === 'package'
            ? item.include.toLowerCase() === verdict.name.toLowerCase()
            : !!verdict.path && samePath(item.include, verdict.path)));
        if (items.length === 0 || items.some(item => isTrue(item.metadata.treatasused))) {
            continue;
        }
        const reason = items.map(item => projectFileReason(item, appHost)).find(found => !!found) ?? verdict.keepReason;
        rows.push({
            id: `${verdict.kind}:${verdict.kind === 'project' ? verdict.path : verdict.name}`,
            name: verdict.name,
            kind: verdict.kind,
            action: reason ? 'keep' : 'remove',
            reason: reason ? reasonText(reason) : undefined,
        });
    }
    return rows.sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

/** The project file without the references of the rows (`id`s), edited as text so its formatting stays; also each item in a conditional group */
export function removeReferencesEdit(content: string, projectDir: string, ids: readonly string[]): { content: string; removed: number } {
    let result = content;
    let removed = 0;
    for (const id of ids) {
        const colon = id.indexOf(':');
        const kind = id.slice(0, colon) as UnusedReferenceKind;
        const key = id.slice(colon + 1);
        if (!ELEMENT[kind]) {
            continue;
        }
        const edit = ProjectFileEditor.removeItems(result, ELEMENT[kind], include => kind === 'package'
            ? include.toLowerCase() === key.toLowerCase()
            : samePath(path.resolve(projectDir, include.replace(/[\\/]/g, path.sep)), key));
        if (edit.removed) {
            result = edit.content;
            removed++;
        }
    }
    return { content: result, removed };
}
