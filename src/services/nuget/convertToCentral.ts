import * as path from 'path';
import { ProjectFileEditor as Xml } from '../../parsers/projectFileEditor';
import { CsprojWriteOutcome, isRefusal, setProperty } from '../../parsers/projectPropertyWriter';
import { VersionUtils } from '../shared/versionUtils';
import { t } from '../../core/i18n';
import { startTagEnd } from './projectFilePackages';

/**
 * Convert a solution to Central Package Management (NuGet's `Directory.Packages.props`), on the texts of its files:
 * one `PackageVersion` per package in a new `Directory.Packages.props` next to the solution, and no `Version` on the
 * `PackageReference`s of the projects (and of the Directory.Build.props/.targets in the solution's folder). Text edits:
 * formatting, comments, other attributes and metadata stay as they are.
 *
 * What keeps working as before:
 * - a conditional reference (Condition on it or its ItemGroup, or in a Choose; per target framework) with a version
 *   other than the central one keeps it as `VersionOverride`, whatever the strategy;
 * - a version that cannot be compared (a `$(Property)`, a range) differing from the central one: `VersionOverride`;
 * - a project NuGet's CPM cannot take as it is (a floating version, a reference without a version, a
 *   `PackageReference Update` with a version) keeps its versions and gets `ManagePackageVersionsCentrally` false;
 * - a project outside the solution's folder does not see the new file and is left alone.
 */

/** A project file, or a Directory.Build.props/.targets that projects of the solution import */
export interface ConversionFile {
    readonly path: string;
    readonly content: string;
    readonly kind: 'project' | 'build';
    /** A build file: the projects of the solution that import it */
    readonly reaches?: readonly string[];
}

export interface ConversionInput {
    /** The folder of the solution file: `Directory.Packages.props` goes there */
    readonly solutionDir: string;
    readonly files: readonly ConversionFile[];
    /** `Directory.Packages.props` files found in the projects' folders and above */
    readonly existingProps: readonly string[];
}

/** Packages whose versions differ between projects: the highest for all, or each project keeps its own (VersionOverride) */
export type VersionStrategy = 'highest' | 'override';

interface Reference {
    readonly id: string;
    /** The version as written (unescaped); undefined when the reference has none */
    readonly version?: string;
    readonly conditional: boolean;
    readonly update: boolean;
    /** Where the element is, and where its version is written */
    readonly start: number;
    readonly end: number;
    readonly versionKind?: 'attribute' | 'element';
    /** A `<Version Condition="...">` child: a version per condition */
    readonly conditionalVersion: boolean;
}

interface ScannedFile {
    readonly file: ConversionFile;
    readonly references: readonly Reference[];
    /** Why the project keeps its own versions; undefined when it is converted */
    readonly optOut?: string;
    readonly outside?: true;
}

export interface ConversionAnalysis {
    /** The conversion does not run, and why */
    readonly refusal?: string;
    /** Packages with different versions in unconditional references: the question highest / VersionOverride */
    readonly conflicts: readonly { id: string; versions: string[] }[];
    readonly solutionDir: string;
    readonly scanned: readonly ScannedFile[];
}

export interface ConversionPlan {
    readonly propsPath: string;
    readonly propsContent: string;
    /** The files that change, with their new text */
    readonly edits: readonly { path: string; content: string }[];
    readonly packageVersions: readonly { id: string; version: string }[];
    /** References whose version goes up to the central one */
    readonly raised: readonly { file: string; id: string; from: string; to: string }[];
    /** References that keep their own version as VersionOverride */
    readonly overrides: readonly { file: string; id: string; version: string }[];
    /** Projects that keep their versions (`ManagePackageVersionsCentrally` false) */
    readonly optOuts: readonly { file: string; reason: string }[];
    /** Projects left as they are (outside the solution's folder) */
    readonly unchanged: readonly { file: string; reason: string }[];
}

const REFERENCE_RE = /<PackageReference\b((?:[^>"']|"[^"]*"|'[^']*')*?)(\/>|>([\s\S]*?)<\/PackageReference\s*>)/g;
const VERSION_ATTRIBUTE_RE = /(\s+)Version(\s*=\s*)(?:"([^"]*)"|'([^']*)')/i;
const VERSION_ELEMENT_RE = /<Version\s*>([^<]*)<\/Version\s*>/i;
const attribute = (attributes: string, name: string) => {
    const found = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(attributes);
    return found ? Xml.unescape(found[1] ?? found[2]).trim() : undefined;
};

/** The `PackageReference` elements outside comments and targets, in document order */
function scanReferences(content: string): Reference[] {
    const ignored = Xml.ignoredRanges(content);
    const references: Reference[] = [];
    for (const match of content.matchAll(REFERENCE_RE)) {
        const start = match.index!;
        if (Xml.inRanges(ignored, start)) {
            continue;
        }
        const attributes = match[1];
        const include = attribute(attributes, 'Include');
        const update = attribute(attributes, 'Update');
        const id = include ?? update;
        if (!id) {
            continue;
        }
        const body = match[3] ?? '';
        const versionAttribute = VERSION_ATTRIBUTE_RE.exec(attributes);
        const versionElement = VERSION_ELEMENT_RE.exec(body);
        const version = versionAttribute ? Xml.unescape(versionAttribute[3] ?? versionAttribute[4]).trim()
            : versionElement ? Xml.unescape(versionElement[1]).trim() : undefined;
        references.push({
            id, version, start, end: start + match[0].length,
            update: include === undefined,
            conditional: /\bCondition\s*=/i.test(attributes) || !Xml.inPlainItemGroup(content, start),
            versionKind: versionAttribute ? 'attribute' : versionElement ? 'element' : undefined,
            conditionalVersion: /<Version\s+[^>]*>/i.test(body),
        });
    }
    return references;
}

const isUnder = (dir: string, file: string) => {
    const relative = path.relative(dir, path.dirname(file));
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};
const fileName = (file: string) => path.basename(file);
const key = (file: string) => path.normalize(file).toLowerCase();

/** Signs that a file is on Central Package Management already (comments and targets left out) */
function cpmSign(content: string): string | undefined {
    const ignored = Xml.ignoredRanges(content);
    const visible = (re: RegExp) => [...content.matchAll(re)].some(match => !Xml.inRanges(ignored, match.index!));
    if (visible(/<ManagePackageVersionsCentrally\b[^>]*>\s*true\s*</gi)) {
        return 'ManagePackageVersionsCentrally';
    }
    if (visible(/<PackageVersion\b/g)) {
        return 'PackageVersion';
    }
    if (visible(/<GlobalPackageReference\b/g)) {
        return 'GlobalPackageReference';
    }
    if (visible(/\bVersionOverride\s*=|<VersionOverride\s*>/g)) {
        return 'VersionOverride';
    }
    return undefined;
}

/** Why NuGet's CPM cannot take the project's references as they are; undefined when it can */
function optOutReason(references: readonly Reference[]): string | undefined {
    for (const reference of references) {
        if (reference.update && reference.version !== undefined) {
            return t('PackageReference Update sets the version of {0}', reference.id);
        }
        if (reference.update) {
            continue;
        }
        if (reference.conditionalVersion) {
            return t('the version of {0} has a condition', reference.id);
        }
        if (reference.version === undefined || reference.version === '') {
            return t('{0} has no version', reference.id);
        }
        if (reference.version.includes('*')) {
            // NU1011: floating versions need CentralPackageFloatingVersionsEnabled
            return t('floating version {0} {1}', reference.id, reference.version);
        }
    }
    return undefined;
}

/** Why ManagePackageVersionsCentrally false could not be written to a project, for the refusal */
function optOutRefusalReason(outcome: CsprojWriteOutcome): string {
    switch (outcome) {
        case 'refusedConditioned': return t('it has a ManagePackageVersionsCentrally under a condition');
        case 'refusedMultiLine': return t('its ManagePackageVersionsCentrally spans several lines');
        case 'refusedMalformed': return t('the project file is not valid XML');
        default: return t('the project file cannot be edited');
    }
}

/** Looks at the files: refusals, the projects that keep their versions, the packages whose versions differ */
export function analyzeConversion(input: ConversionInput): ConversionAnalysis {
    const base = { solutionDir: input.solutionDir, conflicts: [], scanned: [] };
    if (input.existingProps.length > 0) {
        return { ...base, refusal: t('The solution already has a Directory.Packages.props ({0}): its projects are on Central Package Management or would be. Manage the versions in the NuGet Package Manager.', input.existingProps.join(', ')) };
    }
    for (const file of input.files) {
        const sign = cpmSign(file.content);
        if (sign) {
            return { ...base, refusal: t('{0} is on Central Package Management already ({1}). Manage the versions in the NuGet Package Manager.', fileName(file.path), sign) };
        }
    }

    const scanned: ScannedFile[] = input.files.map(file => {
        const references = scanReferences(file.content);
        if (file.kind === 'project' && !isUnder(input.solutionDir, file.path)) {
            return { file, references, outside: true };
        }
        return { file, references, optOut: file.kind === 'project' ? optOutReason(references) : undefined };
    });

    for (const build of scanned.filter(entry => entry.file.kind === 'build' && entry.references.some(reference => reference.version !== undefined))) {
        if (!isUnder(input.solutionDir, build.file.path)) {
            return { ...base, refusal: t('{0} is outside the solution\'s folder and sets package versions for its projects: move them out of it first.', build.file.path) };
        }
        const reason = optOutReason(build.references);
        if (reason) {
            return { ...base, refusal: t('{0} cannot be converted: {1}.', build.file.path, reason) };
        }
        const optedOut = scanned.find(entry => entry.optOut && (build.file.reaches ?? []).some(reached => key(reached) === key(entry.file.path)));
        if (optedOut) {
            return { ...base, refusal: t('{0} has to keep its own versions ({1}), but gets package references from {2}, which would lose their versions.', fileName(optedOut.file.path), optedOut.optOut!, fileName(build.file.path)) };
        }
    }

    // A project that keeps its versions gets ManagePackageVersionsCentrally false; when that cannot be written, the new
    // Directory.Packages.props would switch CPM on for it and its restore would fail (NU1008)
    for (const entry of scanned.filter(candidate => candidate.optOut)) {
        const outcome = setProperty(entry.file.content, 'ManagePackageVersionsCentrally', 'false').outcome;
        if (isRefusal(outcome)) {
            return { ...base, refusal: t('{0} has to keep its own versions ({1}), but ManagePackageVersionsCentrally false cannot be written to it: {2}. Set it in the project file yourself, then convert again.',
                fileName(entry.file.path), entry.optOut!, optOutRefusalReason(outcome)) };
        }
    }

    const converted = scanned.filter(entry => !entry.outside && !entry.optOut);
    if (!converted.some(entry => entry.references.some(reference => reference.version !== undefined))) {
        return { ...base, scanned, refusal: t('There are no package references with versions to move to Directory.Packages.props.') };
    }

    const conflicts: { id: string; versions: string[] }[] = [];
    for (const uses of groupById(converted).values()) {
        const versions = [...new Set(uses.filter(use => !use.reference.conditional).map(use => use.reference.version!))];
        if (versions.length > 1) {
            conflicts.push({ id: uses[0].reference.id, versions: sortVersions(versions) });
        }
    }
    conflicts.sort((a, b) => compareIds(a.id, b.id));
    return { ...base, scanned, conflicts };
}

interface Use {
    readonly entry: ScannedFile;
    readonly reference: Reference;
}

const compareIds = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: 'base' });
/** A version NuGet compares: numbers, a label, metadata (no property, range or wildcard) */
const comparable = (version: string) => /^\d+(\.\d+){0,3}(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(version);
/** Lowest first; versions that cannot be compared after the others, as written */
const sortVersions = (versions: string[]) => [...versions].sort((a, b) =>
    comparable(a) && comparable(b) ? -VersionUtils.compare(a, b) : Number(!comparable(a)) - Number(!comparable(b)));

/** The versioned (Include) references of the converted files, by package id (case-insensitive, as NuGet's) in first-seen order */
function groupById(entries: readonly ScannedFile[]): Map<string, Use[]> {
    const byId = new Map<string, Use[]>();
    for (const entry of entries) {
        for (const reference of entry.references.filter(candidate => !candidate.update && candidate.version !== undefined)) {
            const id = reference.id.toLowerCase();
            byId.set(id, [...(byId.get(id) ?? []), { entry, reference }]);
        }
    }
    return byId;
}

/** The central version of a package: one for all; else highest (all comparable) or the most used (ties: the highest) */
function centralVersion(uses: readonly Use[], strategy: VersionStrategy): string {
    const unconditional = uses.filter(use => !use.reference.conditional);
    const candidates = (unconditional.length > 0 ? unconditional : uses).map(use => use.reference.version!);
    const distinct = sortVersions([...new Set(candidates)]);
    if (distinct.length === 1) {
        return distinct[0];
    }
    if (strategy === 'highest' && distinct.every(comparable)) {
        return distinct[distinct.length - 1];
    }
    const count = (version: string) => candidates.filter(candidate => candidate === version).length;
    // The highest comparable one wins a tie: sorted lowest first, the last of the most used
    return distinct.reduce((best, version) => count(version) > count(best) || (count(version) === count(best) && comparable(version)) ? version : best, distinct[0]);
}

const newline = (content: string) => content.includes('\r\n') ? '\r\n' : '\n';

function removeVersion(text: string, reference: Reference): string {
    if (reference.versionKind === 'attribute') {
        // The start tag (a > in a quoted Condition does not end it): Version is an attribute of it, not of a child
        const close = startTagEnd(text, 0);
        return text.slice(0, close).replace(VERSION_ATTRIBUTE_RE, '') + text.slice(close);
    }
    const without = text.replace(/\r?\n[ \t]*<Version\s*>[^<]*<\/Version\s*>|<Version\s*>[^<]*<\/Version\s*>/i, '');
    // Nothing left inside: `<PackageReference Include="x" />`, as the SDK templates write it
    const empty = /^(<PackageReference\b(?:[^>"']|"[^"]*"|'[^']*')*?)\s*>\s*<\/PackageReference\s*>$/.exec(without);
    return empty ? `${empty[1]} />` : without;
}

function toOverride(text: string, reference: Reference): string {
    if (reference.versionKind === 'attribute') {
        // The start tag (a > in a quoted Condition does not end it): Version is an attribute of it, not of a child
        const close = startTagEnd(text, 0);
        return text.slice(0, close).replace(VERSION_ATTRIBUTE_RE, (_all, space: string, equals: string, double?: string, single?: string) =>
            `${space}VersionOverride${equals}${double !== undefined ? `"${double}"` : `'${single}'`}`) + text.slice(close);
    }
    return text.replace(VERSION_ELEMENT_RE, (_all, value: string) => `<VersionOverride>${value}</VersionOverride>`);
}

function propsText(versions: readonly { id: string; version: string }[], style: string): string {
    const nl = newline(style);
    const unit = Xml.indentUnit(style);
    return [
        '<Project>',
        `${unit}<PropertyGroup>`,
        `${unit}${unit}<ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>`,
        `${unit}</PropertyGroup>`,
        `${unit}<ItemGroup>`,
        ...versions.map(entry => `${unit}${unit}<PackageVersion Include="${Xml.escape(entry.id)}" Version="${Xml.escape(entry.version)}" />`),
        `${unit}</ItemGroup>`,
        '</Project>',
        '',
    ].join(nl);
}

/** The new `Directory.Packages.props` and the edits of the files, for the strategy chosen for differing versions */
export function planConversion(analysis: ConversionAnalysis, strategy: VersionStrategy): ConversionPlan {
    const converted = analysis.scanned.filter(entry => !entry.outside && !entry.optOut);
    const packageVersions: { id: string; version: string }[] = [];
    const raised: { file: string; id: string; from: string; to: string }[] = [];
    const overrides: { file: string; id: string; version: string }[] = [];
    /** Per file: reference start -> what to do with it */
    const actions = new Map<ScannedFile, Map<number, 'remove' | 'override'>>();
    const act = (use: Use, action: 'remove' | 'override') => {
        const map = actions.get(use.entry) ?? new Map<number, 'remove' | 'override'>();
        map.set(use.reference.start, action);
        actions.set(use.entry, map);
    };

    for (const uses of groupById(converted).values()) {
        const central = centralVersion(uses, strategy);
        packageVersions.push({ id: uses[0].reference.id, version: central });
        for (const use of uses) {
            const version = use.reference.version!;
            if (version === central) {
                act(use, 'remove');
            } else if (strategy === 'highest' && !use.reference.conditional && comparable(version) && comparable(central)) {
                act(use, 'remove');
                raised.push({ file: use.entry.file.path, id: use.reference.id, from: version, to: central });
            } else {
                act(use, 'override');
                overrides.push({ file: use.entry.file.path, id: use.reference.id, version });
            }
        }
    }
    packageVersions.sort((a, b) => compareIds(a.id, b.id));

    const edits: { path: string; content: string }[] = [];
    for (const entry of analysis.scanned.filter(candidate => !candidate.outside)) {
        let content = entry.file.content;
        if (entry.optOut) {
            const written = setProperty(content, 'ManagePackageVersionsCentrally', 'false');
            if (isRefusal(written.outcome)) {
                // analyzeConversion refuses these; converting anyway would switch CPM on for the project
                throw new Error(`${entry.file.path}: ManagePackageVersionsCentrally false cannot be written (${written.outcome})`);
            }
            content = written.text;
        } else {
            const fileActions = actions.get(entry);
            // From the end, so the offsets of the elements before stay valid
            for (const reference of [...entry.references].reverse()) {
                const action = fileActions?.get(reference.start);
                if (action) {
                    const text = content.slice(reference.start, reference.end);
                    content = content.slice(0, reference.start) + (action === 'remove' ? removeVersion(text, reference) : toOverride(text, reference)) + content.slice(reference.end);
                }
            }
        }
        if (content !== entry.file.content) {
            edits.push({ path: entry.file.path, content });
        }
    }

    const style = converted.find(entry => entry.file.kind === 'project')?.file.content ?? '';
    return {
        propsPath: path.join(analysis.solutionDir, 'Directory.Packages.props'),
        propsContent: propsText(packageVersions, style),
        edits,
        packageVersions,
        raised,
        overrides,
        optOuts: analysis.scanned.filter(entry => entry.optOut).map(entry => ({ file: entry.file.path, reason: entry.optOut! })),
        unchanged: analysis.scanned.filter(entry => entry.outside).map(entry => ({ file: entry.file.path, reason: t('outside the solution\'s folder: it does not see Directory.Packages.props') })),
    };
}

/** The question before anything is written: what the conversion creates and changes */
export function previewText(plan: ConversionPlan, solutionDir: string): { message: string; detail: string } {
    const relative = (file: string) => path.relative(solutionDir, file) || fileName(file);
    const limited = (lines: string[], max: number) => lines.length > max
        ? [...lines.slice(0, max), t('... and {0} more', lines.length - max)]
        : lines;
    const optOutFiles = new Set(plan.optOuts.map(optOut => key(optOut.file)));
    const changed = plan.edits.filter(edit => !optOutFiles.has(key(edit.path))).map(edit => relative(edit.path));
    const sections = [
        [t(plan.packageVersions.length === 1 ? 'New file {0} with {1} package version:' : 'New file {0} with {1} package versions:', relative(plan.propsPath), plan.packageVersions.length),
            ...limited(plan.packageVersions.map(entry => `  ${entry.id} ${entry.version}`), 25)],
        [t('Version removed from the package references of:'), ...limited(changed.map(file => `  ${file}`), 25)],
    ];
    if (plan.raised.length > 0) {
        sections.push([t('Raised to the central version:'),
            ...limited(plan.raised.map(entry => `  ${relative(entry.file)}: ${entry.id} ${entry.from} → ${entry.to}`), 15)]);
    }
    if (plan.overrides.length > 0) {
        sections.push([t('Kept as VersionOverride:'),
            ...limited(plan.overrides.map(entry => `  ${relative(entry.file)}: ${entry.id} ${entry.version}`), 15)]);
    }
    if (plan.optOuts.length > 0) {
        sections.push([t('Keep their own versions (ManagePackageVersionsCentrally false):'),
            ...plan.optOuts.map(entry => `  ${relative(entry.file)}: ${entry.reason}`)]);
    }
    if (plan.unchanged.length > 0) {
        sections.push([t('Not changed:'), ...plan.unchanged.map(entry => `  ${entry.file}: ${entry.reason}`)]);
    }
    sections.push([t('Then the solution is restored (dotnet restore).')]);
    return {
        message: t('Convert the solution to Central Package Management?'),
        detail: sections.map(lines => lines.join('\n')).join('\n\n'),
    };
}
