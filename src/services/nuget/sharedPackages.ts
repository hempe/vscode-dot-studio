import * as path from 'path';
import { ProjectFileEditor as Xml } from '../../parsers/projectFileEditor';
import { VersionUtils } from '../shared/versionUtils';
import { t } from '../../core/i18n';
import { ProjectPackages } from './centralPackages';
import { pathKey } from '../project/items/projectItems';

/**
 * Move Shared Packages to Directory.Build.props... (#178): a `PackageReference` several projects have, written the same
 * way in each, is declared once in the `Directory.Build.props` of the folder those projects share, and taken out of
 * their project files. Text edits: the rest of each file stays as it is.
 *
 * What a candidate needs (anything else is not offered):
 * - the references are plain: `Include`, no `Condition` on them or their ItemGroup (not in a Choose or a target), no
 *   `VersionOverride`, metadata as attributes or simple child elements, the same metadata in every project;
 * - the projects the file reaches (those below the folder that import it) all use Central Package Management or none
 *   does; with CPM every one of them has a central version of the package and the references have no version;
 *   without CPM the versions are literal (different ones: the highest, when they can be compared);
 * - no project the file reaches gets the package another way already (a props file, a conditional reference);
 * - no project of the solution that is not C#, Visual Basic or F# is below the folder (it is not evaluated: it would get the
 *   package without the preview saying so).
 */

const PROPS = 'Directory.Build.props';

export interface SharedInputProject {
    readonly path: string;
    readonly content: string;
    /** MSBuild's evaluation; undefined when the project could not be evaluated */
    readonly packages: ProjectPackages | undefined;
}

/** The files around the projects; replaced in tests */
export interface SharedFiles {
    exists(file: string): boolean;
    read(file: string): string;
    /** The file and every file it imports (`importChain` of centralPackageFiles) */
    chain(file: string): readonly string[];
}

export interface SharedInput {
    readonly solutionDir: string;
    readonly projects: readonly SharedInputProject[];
    readonly files: SharedFiles;
    /**
     * The solution's other projects (not C#, Visual Basic or F#: `.esproj`, `.sqlproj`, ...): not evaluated, so whether a
     * Directory.Build.props reaches them is not known; a package whose file would be above one of them is not offered
     */
    readonly otherProjects?: readonly string[];
}

interface Reference {
    readonly id: string;
    readonly version?: string;
    readonly start: number;
    readonly end: number;
    /** Can go into a props file as it is: see the module comment */
    readonly movable: boolean;
    /** Attributes other than Include and Version, as written */
    readonly attributes: readonly (readonly [string, string])[];
    /** Child elements other than Version: name and text */
    readonly children: readonly (readonly [string, string])[];
}

/** A package that can be declared once in a `Directory.Build.props` */
export interface SharedCandidate {
    readonly id: string;
    /** The version written there; undefined under Central Package Management */
    readonly version?: string;
    /** The `Directory.Build.props` it goes into, and whether that file exists */
    readonly target: string;
    readonly targetExists: boolean;
    /** Projects that reference it now (the references that are removed) */
    readonly havers: readonly { path: string; start: number; end: number; version?: string }[];
    /** Projects the file reaches that do not reference it yet: they get it too */
    readonly gainers: readonly string[];
    readonly attributes: readonly (readonly [string, string])[];
    readonly children: readonly (readonly [string, string])[];
}

export interface SharedAnalysis {
    /** Nothing can be moved, and why */
    readonly refusal?: string;
    readonly candidates: readonly SharedCandidate[];
}

export interface SharedPlan {
    /** The `Directory.Build.props` files written, new or changed */
    readonly targets: readonly { path: string; content: string; created: boolean; ids: string[] }[];
    /** The project files whose references are removed, with their new text */
    readonly edits: readonly { path: string; content: string }[];
    readonly moved: readonly SharedCandidate[];
}

const REFERENCE_RE = /<PackageReference\b((?:[^>"']|"[^"]*"|'[^']*')*?)(\/>|>([\s\S]*?)<\/PackageReference\s*>)/g;
const ATTRIBUTE_RE = /([A-Za-z_][\w.-]*)\s*=\s*("[^"]*"|'[^']*')/g;
const CHILD_RE = /<([A-Za-z_][\w.-]*)\s*>([^<]*)<\/\1\s*>/g;

const key = (file: string) => pathKey(path.normalize(file));
const same = (a: string, b: string) => key(a) === key(b);
const isUnder = (dir: string, file: string) => {
    const relative = path.relative(dir, path.dirname(file));
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};
const rawValue = (quoted: string) => quoted.slice(1, -1);

/** The `PackageReference` elements outside comments and targets, in document order */
function scanReferences(content: string): Reference[] {
    const ignored = Xml.ignoredRanges(content);
    const references: Reference[] = [];
    for (const match of content.matchAll(REFERENCE_RE)) {
        const start = match.index!;
        if (Xml.inRanges(ignored, start)) {
            continue;
        }
        const attributes = [...match[1].matchAll(ATTRIBUTE_RE)].map(found => [found[1], rawValue(found[2])] as const);
        const named = (name: string) => attributes.find(([attribute]) => attribute.toLowerCase() === name.toLowerCase())?.[1];
        const include = named('Include');
        const id = include ?? named('Update') ?? named('Remove');
        if (!id) {
            continue;
        }
        const body = match[3] ?? '';
        const children = [...body.matchAll(CHILD_RE)].map(found => [found[1], found[2].trim()] as const);
        // Anything in the body other than simple child elements and white space (a child with attributes, a comment)
        const plainBody = body.replace(CHILD_RE, '').trim() === '';
        const versionAttribute = named('Version');
        const versionChild = children.find(([name]) => name.toLowerCase() === 'version')?.[1];
        const version = versionAttribute !== undefined ? Xml.unescape(versionAttribute).trim() : versionChild !== undefined ? Xml.unescape(versionChild).trim() : undefined;
        const overrides = !!named('VersionOverride') || children.some(([name]) => name.toLowerCase() === 'versionoverride');
        references.push({
            id: Xml.unescape(id).trim(), version, start, end: start + match[0].length,
            movable: include !== undefined && !named('Condition') && Xml.inPlainItemGroup(content, start) && plainBody && !overrides
                && (versionAttribute === undefined || versionChild === undefined),
            attributes: attributes.filter(([name]) => !['include', 'version'].includes(name.toLowerCase())),
            children: children.filter(([name]) => name.toLowerCase() !== 'version'),
        });
    }
    return references;
}

/** The metadata of a reference, to compare them: names case-insensitive, in any order */
const shape = (reference: Reference) => JSON.stringify([
    reference.attributes.map(([name, value]) => `${name.toLowerCase()}=${Xml.unescape(value).trim()}`).sort(),
    reference.children.map(([name, value]) => `${name.toLowerCase()}=${Xml.unescape(value).trim()}`).sort(),
]);

/** A version NuGet compares: numbers, a label, metadata (no property, range or wildcard) */
const comparable = (version: string) => /^\d+(\.\d+){0,3}(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(version);

/** The folder every one of the files is in (the deepest one) */
function commonFolder(files: readonly string[]): string {
    let folder = path.dirname(files[0]);
    for (const file of files.slice(1)) {
        while (!isUnder(folder, file)) {
            const parent = path.dirname(folder);
            if (parent === folder) {
                return folder;
            }
            folder = parent;
        }
    }
    return folder;
}

/** The nearest `Directory.Build.props` above `folder` (not in it), as MSBuild would look for it */
function propsAbove(folder: string, exists: (file: string) => boolean): string | undefined {
    for (let current = path.dirname(folder); ; current = path.dirname(current)) {
        const candidate = path.join(current, PROPS);
        if (exists(candidate)) {
            return candidate;
        }
        if (path.dirname(current) === current) {
            return undefined;
        }
    }
}

/**
 * Whether the target reaches the project: it imports the target now (its Directory.Build.props is the target or imports
 * it), or the target is new and becomes the nearest Directory.Build.props of the project (it has none below the folder)
 */
function reaches(target: string, targetExists: boolean, project: SharedInputProject, files: SharedFiles): boolean {
    const folder = path.dirname(target);
    if (!isUnder(folder, project.path)) {
        return false;
    }
    const buildProps = project.packages?.buildPropsPath;
    if (targetExists) {
        return !!buildProps && files.chain(buildProps).some(file => same(file, target));
    }
    return !buildProps || !isUnder(folder, buildProps);
}

/** Looks at the projects: the packages that can be declared once, per folder */
export function analyzeShared(input: SharedInput): SharedAnalysis {
    const projects = input.projects.filter(project => isUnder(input.solutionDir, project.path));
    const unevaluated = projects.filter(project => !project.packages);
    if (unevaluated.length > 0) {
        return {
            candidates: [], refusal: t('{0} could not be evaluated by MSBuild, so it is not known which packages it gets. Fix the project, then try again.',
                unevaluated.map(project => path.basename(project.path)).join(', ')),
        };
    }
    const scanned = projects.map(project => ({ project, references: scanReferences(project.content) }));
    const byId = new Map<string, { project: SharedInputProject; reference: Reference }[]>();
    for (const { project, references } of scanned) {
        for (const reference of references.filter(candidate => candidate.movable)) {
            const id = reference.id.toLowerCase();
            byId.set(id, [...(byId.get(id) ?? []), { project, reference }]);
        }
    }

    const candidates: SharedCandidate[] = [];
    for (const [id, uses] of byId) {
        if (uses.length < 2) {
            continue;
        }
        const target = path.join(commonFolder(uses.map(use => use.project.path)), PROPS);
        const targetExists = input.files.exists(target);
        if ((input.otherProjects ?? []).some(other => isUnder(path.dirname(target), other))) {
            // MSBuild would give it the package too, and the preview could not say so
            continue;
        }
        const reached = projects.filter(project => reaches(target, targetExists, project, input.files));
        const havers = uses.filter(use => reached.includes(use.project));
        if (havers.length < 2) {
            continue;
        }
        const blocked = reached.some(project => {
            const all = scanned.find(entry => entry.project === project)!.references.filter(reference => reference.id.toLowerCase() === id);
            const inherited = project.packages!.references.some(reference => reference.id.toLowerCase() === id && reference.inherited);
            // A reference that is not moved (conditional, Update/Remove, several of them) or one from a props file already
            return inherited || all.length > 1 || all.some(reference => !reference.movable);
        });
        if (blocked || new Set(havers.map(use => shape(use.reference))).size > 1) {
            continue;
        }
        const cpm = new Set(reached.map(project => project.packages!.centrallyManaged));
        if (cpm.size > 1) {
            continue;
        }
        let version: string | undefined;
        if (cpm.has(true)) {
            if (havers.some(use => use.reference.version !== undefined) || reached.some(project => !project.packages!.centralVersions.has(id))) {
                continue;
            }
        } else {
            const versions = [...new Set(havers.map(use => use.reference.version))];
            if (versions.some(candidate => !candidate)) {
                continue;
            }
            if (versions.length > 1 && !versions.every(candidate => comparable(candidate!))) {
                continue;
            }
            // VersionUtils.compare sorts the highest first
            version = (versions as string[]).sort(VersionUtils.compare)[0];
        }
        const first = havers[0].reference;
        candidates.push({
            id: first.id, version, target, targetExists,
            havers: havers.map(use => ({ path: use.project.path, start: use.reference.start, end: use.reference.end, version: use.reference.version })),
            gainers: reached.filter(project => !havers.some(use => use.project === project)).map(project => project.path),
            attributes: first.attributes,
            children: first.children,
        });
    }
    candidates.sort((a, b) => (a.target < b.target ? -1 : a.target > b.target ? 1 : 0) || a.id.localeCompare(b.id, undefined, { sensitivity: 'base' }));
    if (candidates.length === 0) {
        return { candidates, refusal: t('No package is referenced the same way by several projects that share a folder: there is nothing to move to a Directory.Build.props.') };
    }
    return { candidates };
}

const newline = (content: string) => content.includes('\r\n') ? '\r\n' : '\n';

/** The element written into the props file: Include, Version, the other attributes, the child elements */
function elementLines(candidate: SharedCandidate, indent: string, unit: string): string[] {
    const attributes = [`Include="${Xml.escape(candidate.id)}"`,
        ...(candidate.version !== undefined ? [`Version="${Xml.escape(candidate.version)}"`] : []),
        ...candidate.attributes.map(([name, value]) => `${name}="${value.replace(/"/g, '&quot;')}"`)].join(' ');
    if (candidate.children.length === 0) {
        return [`${indent}<PackageReference ${attributes} />`];
    }
    return [
        `${indent}<PackageReference ${attributes}>`,
        ...candidate.children.map(([name, value]) => `${indent}${unit}<${name}>${value}</${name}>`),
        `${indent}</PackageReference>`,
    ];
}

/** The props files and the project files after moving the chosen candidates */
export function planShared(input: SharedInput, chosen: readonly SharedCandidate[]): SharedPlan {
    const style = input.projects[0]?.content ?? '';
    const nl = newline(style);
    const unit = Xml.indentUnit(style);
    const byTarget = new Map<string, SharedCandidate[]>();
    for (const candidate of chosen) {
        byTarget.set(candidate.target, [...(byTarget.get(candidate.target) ?? []), candidate]);
    }

    const targets: SharedPlan['targets'][number][] = [];
    for (const [target, candidates] of byTarget) {
        const sorted = [...candidates].sort((a, b) => a.id.localeCompare(b.id, undefined, { sensitivity: 'base' }));
        const ids = sorted.map(candidate => candidate.id);
        if (candidates[0].targetExists) {
            const existing = input.files.read(target);
            const fileUnit = Xml.indentUnit(existing);
            targets.push({ path: target, created: false, ids, content: Xml.appendItemGroup(existing, indent => sorted.flatMap(candidate => elementLines(candidate, indent, fileUnit))) });
            continue;
        }
        // A new file in between hides the Directory.Build.props above it from these projects (MSBuild takes the nearest one): import it
        // (also one this move creates above it)
        const above = propsAbove(path.dirname(target), file => input.files.exists(file) || [...byTarget.keys()].some(planned => same(planned, file)));
        targets.push({
            path: target, created: true, ids, content: [
                '<Project>',
                ...(above ? [`${unit}<Import Project="$([MSBuild]::GetPathOfFileAbove('${PROPS}', '$(MSBuildThisFileDirectory)../'))" />`, ''] : []),
                `${unit}<ItemGroup>`,
                ...sorted.flatMap(candidate => elementLines(candidate, unit + unit, unit)),
                `${unit}</ItemGroup>`,
                '</Project>',
                '',
            ].join(nl),
        });
    }

    const edits: { path: string; content: string }[] = [];
    const removals = new Map<string, { start: number; end: number }[]>();
    for (const haver of chosen.flatMap(candidate => candidate.havers)) {
        removals.set(haver.path, [...(removals.get(haver.path) ?? []), haver]);
    }
    for (const [file, spans] of removals) {
        let content = input.projects.find(project => project.path === file)!.content;
        // From the end, so the offsets of the elements before stay valid
        for (const span of [...spans].sort((a, b) => b.start - a.start)) {
            content = Xml.deleteElement(content, span.start, span.end);
        }
        edits.push({ path: file, content });
    }
    return { targets, edits, moved: chosen };
}

/** The question before anything is written: the files and what changes in them */
export function sharedPreview(plan: SharedPlan, solutionDir: string): { message: string; detail: string } {
    const relative = (file: string) => path.relative(solutionDir, file) || path.basename(file);
    const sections: string[][] = [];
    for (const target of plan.targets) {
        const moved = plan.moved.filter(candidate => candidate.target === target.path);
        sections.push([
            target.created ? t('New file {0}:', relative(target.path)) : t('Added to {0}:', relative(target.path)),
            ...moved.map(candidate => `  ${candidate.id}${candidate.version !== undefined ? ` ${candidate.version}` : ''}`),
        ]);
    }
    const removedFrom = plan.edits.map(edit => `  ${relative(edit.path)}: ${plan.moved.filter(candidate => candidate.havers.some(haver => same(haver.path, edit.path))).map(candidate => candidate.id).join(', ')}`);
    sections.push([t('Removed from the project files:'), ...removedFrom]);
    const gained = new Map<string, string[]>();
    for (const candidate of plan.moved) {
        for (const gainer of candidate.gainers) {
            gained.set(gainer, [...(gained.get(gainer) ?? []), candidate.id]);
        }
    }
    if (gained.size > 0) {
        sections.push([t('Projects that get a package they did not reference:'), ...[...gained].map(([file, ids]) => `  ${relative(file)}: ${ids.join(', ')}`)]);
    }
    const raised = plan.moved.flatMap(candidate => candidate.havers.filter(haver => haver.version !== undefined && haver.version !== candidate.version)
        .map(haver => `  ${relative(haver.path)}: ${candidate.id} ${haver.version} → ${candidate.version}`));
    if (raised.length > 0) {
        sections.push([t('Raised to the shared version:'), ...raised]);
    }
    sections.push([t('Then the solution is restored (dotnet restore).')]);
    return {
        message: plan.moved.length === 1 ? t('Move 1 package to Directory.Build.props?') : t('Move {0} packages to Directory.Build.props?', plan.moved.length),
        detail: sections.map(lines => lines.join('\n')).join('\n\n'),
    };
}

/** The quick pick's line of a candidate */
export function candidateItem(candidate: SharedCandidate, solutionDir: string): { label: string; description: string; detail: string; picked: boolean } {
    const where = path.relative(solutionDir, candidate.target) || PROPS;
    const name = (file: string) => path.basename(file, path.extname(file));
    const total = candidate.havers.length + candidate.gainers.length;
    const versions = [...new Set(candidate.havers.map(haver => haver.version).filter((version): version is string => !!version))];
    const detail = [
        candidate.gainers.length === 0
            ? t('In all {0} projects there', total)
            : t('In {0} of {1} projects there; also added to {2}', candidate.havers.length, total, candidate.gainers.map(name).join(', ')),
        ...(versions.length > 1 ? [t('versions {0}: {1} for all', versions.join(', '), candidate.version!)] : []),
    ].join('; ');
    return {
        label: candidate.id,
        description: `${candidate.version !== undefined ? `${candidate.version} → ` : '→ '}${where}`,
        detail,
        // Adding a package to projects that did not have it is a choice the user makes
        picked: candidate.gainers.length === 0,
    };
}
