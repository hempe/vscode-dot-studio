import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { SolutionService } from '../solution/solutionService';
import { ProjectItemsService } from '../project/items/projectItemsService';
import { PackageOperationsService } from './packageOperationsService';
import { PackageOperationResult } from '../../types/nuget';
import { centralFiles } from './centralPackages';
import { applyPackageEdits, declaredGlobals, importChain } from './centralPackageFiles';
import { PackageEdit, hasLiteralPackageReferenceVersion } from './centralPackageEdits';
import { baseVersion, blockedVersion, isBlockedVersion } from './versionRange';
import { changesOnlyItself, findVersionProperties, propertyEdit, propertyQuestion } from './versionProperties';
import { pathKey } from '../project/items/projectItems';
import { projectFileKind } from '../../parsers/projectKind';
import { parseTargetFrameworks } from '../../parsers/targetFrameworks';
import { frameworkRows } from './frameworkPackageReferences';
import {
    ProjectState, VersionChangePlan, VersionScope, confirmationText, consolidationText, globalUninstallEdits, planConsolidate, planUninstall,
    planVersionChange,
} from './centralPackagePlan';

const log = logger('CentralPackages');

/** What the operations need from VS Code, the CLI and the solution; replaced in tests */
export interface OperationsHost {
    /** A modal question; the chosen button, or undefined for Cancel */
    ask(message: string, detail: string, ...buttons: string[]): Promise<string | undefined>;
    /** The projects of the solution (and the given ones) with their evaluated packages */
    states(include: readonly string[]): Promise<ProjectState[]>;
    /** `dotnet add package` without its restore: `afterEdits` restores once for all the projects it changed. `signal`: Cancel (#198) */
    install(projectPath: string, id: string, version: string, signal?: AbortSignal): Promise<PackageOperationResult>;
    uninstall(projectPath: string, id: string, signal?: AbortSignal): Promise<PackageOperationResult>;
    restore(target: string, signal?: AbortSignal): Promise<PackageOperationResult>;
    solutionPath(): string | undefined;
    /** Evaluates the projects again after their files or props files changed (the tree and the NuGet editor follow) */
    reevaluate(projectPaths: readonly string[]): Promise<void>;
}

export interface OperationOutcome {
    /** The user cancelled the confirmation, or the operation (`stopped`): nothing was changed */
    readonly cancelled: boolean;
    readonly results: PackageOperationResult[];
    /** Ended by Cancel while it ran (#198): dotnet stopped, the files it had changed are as they were */
    readonly stopped?: boolean;
}

/**
 * The files an operation changes, as they were before it (#198): Cancel while `dotnet restore` waits for a feed puts them back, since
 * `dotnet add package` and the central edits write before the restore. Read byte for byte (an encoding mark, line ends stay)
 */
class FileSnapshot {
    private readonly contents = new Map<string, Buffer | undefined>();

    keep(files: Iterable<string>): void {
        for (const file of files) {
            const key = path.normalize(file);
            if (!this.contents.has(key)) {
                this.contents.set(key, readBytes(key));
            }
        }
    }

    /** Writes back each file that changed since it was kept; the files written */
    putBack(): string[] {
        const written: string[] = [];
        for (const [file, before] of this.contents) {
            const now = readBytes(file);
            if (before === now || (before && now && before.equals(now))) {
                continue;
            }
            try {
                if (before) {
                    fs.writeFileSync(file, before);
                } else {
                    fs.rmSync(file, { force: true });
                }
                written.push(file);
            } catch (error) {
                log.error(`Could not put ${file} back after Cancel:`, error);
            }
        }
        return written;
    }
}

const readBytes = (file: string) => {
    try {
        return fs.readFileSync(file);
    } catch {
        return undefined;
    }
};

/** The host whose dotnet commands get the Cancel's signal */
function withSignal(host: OperationsHost, signal: AbortSignal | undefined): OperationsHost {
    return signal ? {
        ...host,
        install: (projectPath, id, version) => host.install(projectPath, id, version, signal),
        uninstall: (projectPath, id) => host.uninstall(projectPath, id, signal),
        restore: target => host.restore(target, signal),
    } : host;
}

/** After Cancel: the files put back and the projects they reach evaluated again; nothing was changed */
async function stop(snapshot: FileSnapshot, states: readonly ProjectState[], host: OperationsHost): Promise<OperationOutcome> {
    const putBack = snapshot.putBack();
    log.info(`Cancelled; put back: ${putBack.join(', ') || 'nothing'}`);
    const reached = states.filter(state => putBack.some(file => same(file, state.path) || (!isProjectFile(file) && reaches(file, state.path))))
        .map(state => state.path);
    const others = putBack.filter(file => isProjectFile(file) && !reached.some(projectPath => same(projectPath, file)));
    if (reached.length + others.length > 0) {
        await host.reevaluate([...reached, ...others]);
    }
    return { cancelled: true, stopped: true, results: [] };
}

/** The open solution's projects, each evaluated once (from the cache when the tree did it already) */
export async function solutionProjectStates(include: readonly string[] = []): Promise<ProjectState[]> {
    // NuGet's projects: C#, Visual Basic and F# (a JavaScript or SQL project is not one)
    const projects = [...(SolutionService.getActiveSolution()?.projects.values() ?? [])].filter(project => projectFileKind(project.projectPath) === 'dotnet');
    await Promise.all(projects.map(project => project.evaluateItems()));
    const states: ProjectState[] = projects.map(project => ({
        name: project.name, path: project.projectPath, packages: ProjectItemsService.instance.packages(project.projectPath), frameworks: project.frameworks,
    }));
    // A project the NuGet editor was opened for that is not in the solution
    for (const projectPath of include.filter(candidate => !states.some(state => state.path === candidate))) {
        states.push({
            name: path.basename(projectPath, path.extname(projectPath)), path: projectPath,
            packages: await ProjectItemsService.instance.evaluatePackages(projectPath),
            frameworks: await parseTargetFrameworks(readText(projectPath) ?? '').catch(() => []),
        });
    }
    return states;
}

export const vscodeHost: OperationsHost = {
    ask: (message, detail, ...buttons) => Promise.resolve(vscode.window.showWarningMessage(message, { modal: true, detail }, ...buttons)),
    states: solutionProjectStates,
    install: (projectPath, id, version, signal) => PackageOperationsService.installPackage({ packageId: id, version, projectPath, noRestore: true }, signal),
    uninstall: (projectPath, id, signal) => PackageOperationsService.uninstallPackage(projectPath, id, signal),
    restore: (target, signal) => PackageOperationsService.restorePackages(target, signal),
    solutionPath: () => SolutionService.getActiveSolution()?.solutionPath,
    reevaluate: async projectPaths => {
        const solution = SolutionService.getActiveSolution();
        await Promise.all(projectPaths.map(async projectPath => {
            const project = solution?.getProject(projectPath);
            if (project) {
                await project.reevaluateItems();
            } else {
                ProjectItemsService.instance.invalidate(projectPath);
                await ProjectItemsService.instance.evaluate(projectPath);
            }
        }));
    },
};

const isProjectFile = (file: string) => /\.(cs|vb|fs)proj$/i.test(file);
const same = (a: string, b: string) => pathKey(path.normalize(a)) === pathKey(path.normalize(b));
/** Whether a props file reaches the project: MSBuild finds Directory.*.props files in the project's folder and above */
const reaches = (propsFile: string, projectPath: string) => {
    const relative = path.relative(path.dirname(propsFile), path.dirname(projectPath));
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
};
const propertyFiles = (edits: readonly PackageEdit[]) => edits.filter(edit => edit.kind === 'setVersionProperty').map(edit => edit.file);
const readText = (file: string) => {
    try {
        return fs.readFileSync(file, 'utf8');
    } catch {
        return undefined;
    }
};

/**
 * The project's references of the package per target framework (#116), when a multi-targeted project without CPM writes them so and
 * they differ; undefined otherwise (the package is changed for the whole project, as before)
 */
function rowsOf(state: ProjectState | undefined, id: string) {
    const reference = state?.packages?.references.find(candidate => candidate.id.toLowerCase() === id.toLowerCase());
    if (!state || state.packages?.centrallyManaged || reference?.inherited || (state.frameworks?.length ?? 0) < 2) {
        return undefined;
    }
    return frameworkRows(readText(state.path) ?? '', id, state.frameworks!);
}

/** Frameworks of `chosen` the project targets, compared without case, in the project's spelling */
const ownFrameworks = (frameworks: readonly string[], chosen: readonly string[] | undefined) =>
    frameworks.filter(framework => chosen?.some(candidate => candidate.toLowerCase() === framework.toLowerCase()));

/**
 * Install or update for a project whose references of the package are written per framework: the edit of the chosen frameworks
 * (none chosen: every framework that references the package, so Update keeps each framework's reference and adds none), or nothing
 * when they all have the version already
 */
function frameworkVersionEdit(state: ProjectState, id: string, version: string, chosen: readonly string[] | undefined): PackageEdit | 'unchanged' | undefined {
    const rows = rowsOf(state, id);
    if (!rows) {
        return undefined;
    }
    const frameworks = state.frameworks!;
    const picked = chosen?.length ? ownFrameworks(frameworks, chosen) : rows.filter(row => row.version).flatMap(row => row.frameworks);
    const changes = rows.filter(row => row.frameworks.some(framework => picked.includes(framework)) && row.version?.toLowerCase() !== version.toLowerCase());
    if (changes.length === 0) {
        return 'unchanged';
    }
    return { kind: 'setFrameworkPackageReferences', file: state.path, id, version, selected: changes.flatMap(row => row.frameworks), frameworks };
}

/**
 * Versions written as `$(Property)`: the property's definition is changed instead of writing a literal over the
 * reference; asked first when other packages follow the property or it cannot be changed (then the package can get a
 * literal version alone). One answer per property. Undefined: the user cancelled.
 */
async function resolveVersionProperties(edits: readonly PackageEdit[], states: readonly ProjectState[], host: OperationsHost): Promise<PackageEdit[] | undefined> {
    const found = findVersionProperties(edits, states, readText, importChain);
    const answers = new Map<string, boolean>();
    const result: PackageEdit[] = [];
    const add = (edit: PackageEdit) => {
        const key = (candidate: PackageEdit) => `${candidate.kind}|${pathKey(path.normalize(candidate.file))}|${('id' in candidate ? candidate.id : candidate.property).toLowerCase()}`;
        if (!result.some(other => key(other) === key(edit))) {
            result.push(edit);
        }
    };
    for (const edit of edits) {
        const entry = found.find(candidate => candidate.edit === edit);
        if (!entry) {
            add(edit);
            continue;
        }
        const answerKey = `${entry.definition ?? entry.edit.id}|${entry.property}`.toLowerCase();
        let change = changesOnlyItself(entry) || answers.get(answerKey);
        if (change === undefined) {
            const question = propertyQuestion(entry);
            const choice = await host.ask(question.message, question.detail, ...(question.change ? [question.change] : []), question.only);
            if (!choice) {
                return undefined;
            }
            change = choice === question.change;
            answers.set(answerKey, change);
        }
        add(change ? propertyEdit(entry) : edit);
    }
    return result;
}

/**
 * After edits: restore, and evaluate the projects whose files or props files changed, those the CLI updated (`cliUpdated`,
 * which did not restore) and those below a file whose version property changed (`propertyFiles`).
 * One restore for everything: the whole solution when a props file changed (it reaches every project below it) or when
 * more than one project changed, else the one project. Restoring after each project's own edit restored the projects
 * they reference again each time.
 */
async function afterEdits(
    changed: readonly string[], states: readonly ProjectState[], host: OperationsHost, cliUpdated: readonly string[] = [],
    propertyFiles: readonly string[] = [],
): Promise<PackageOperationResult[]> {
    if (changed.length === 0 && cliUpdated.length === 0) {
        return [];
    }
    const propsChanged = changed.filter(file => !isProjectFile(file));
    const affected = changed.length === 0 ? [] : states.filter(state => changed.some(file => same(file, state.path))
        || (!!state.packages && centralFiles(state.packages).some(file => propsChanged.some(changedFile => same(file, changedFile))))
        // A property used as a version is read by every project below its file (Directory.Build.props is no central file)
        || propertyFiles.some(file => reaches(file, state.path)));
    const evaluate = affected.map(state => state.path);
    const projects = [...evaluate, ...new Set(cliUpdated.filter(projectPath => !evaluate.some(candidate => same(candidate, projectPath))))];
    const solutionPath = host.solutionPath();
    const targets = solutionPath && (propsChanged.length > 0 || projects.length > 1) ? [solutionPath] : projects;
    const results: PackageOperationResult[] = [];
    for (const target of targets) {
        const restored = await host.restore(target);
        results.push(restored);
        if (restored.cancelled) {
            // Cancel: the caller puts the files back and evaluates them then
            return results;
        }
    }
    await host.reevaluate(projects);
    return results;
}

async function apply(edits: Parameters<typeof applyPackageEdits>[0]): Promise<{ changed: string[]; result?: PackageOperationResult }> {
    try {
        return { changed: await applyPackageEdits(edits) };
    } catch (error) {
        log.error('Could not edit the package versions:', error);
        return { changed: [], result: { success: false, message: t('Could not edit the package versions: {0}', error instanceof Error ? error.message : String(error)) } };
    }
}

/** Global packages written in the props files: a package every project opted out of shows in no evaluation */
const writtenGlobals = (packages: { propsPath?: string }) => packages.propsPath ? declaredGlobals(importChain(packages.propsPath)) : [];

/** Install or update one package to one version in the projects */
export interface PackageChange {
    readonly id: string;
    readonly version: string;
    readonly projects: readonly string[];
    /** By project path: only these frameworks' references change, for a project that references the package per framework (#116) */
    readonly frameworks?: Readonly<Record<string, readonly string[]>>;
}

/**
 * Install or update packages (one entry per package, with the projects it is for). Central versions are edited once
 * per package; when that reaches projects that were not selected, one confirmation lists them, with "Set for this
 * project only" as the alternative. Projects without CPM go through `dotnet add package` as before.
 */
export async function changePackageVersions(
    changes: readonly PackageChange[], scope: VersionScope = 'shared', host: OperationsHost = vscodeHost,
    signal?: AbortSignal,
): Promise<OperationOutcome> {
    const states = await host.states([...new Set(changes.flatMap(change => change.projects))]);
    // A project that references the package per framework (#116): its references edited where they are, not `dotnet add package`
    const perFramework = changes.map(change => change.projects.map(projectPath => ({
        projectPath, edit: frameworkVersionEdit(states.find(state => same(state.path, projectPath)) ?? { name: '', path: projectPath }, change.id, change.version, change.frameworks?.[projectPath]),
    })).filter(found => found.edit));
    const plan = (chosen: VersionScope) => changes.map((change, index) => {
        const split = perFramework[index];
        const planned = planVersionChange(change.id, change.version, change.projects.filter(projectPath => !split.some(found => found.projectPath === projectPath)), states, chosen, writtenGlobals);
        const edits = split.flatMap(found => found.edit === 'unchanged' ? [] : [found.edit!]);
        return edits.length > 0 ? { ...planned, edits: [...planned.edits, ...edits] } : planned;
    });
    let plans: VersionChangePlan[] = plan(scope);

    const question = confirmationText(plans);
    if (question) {
        const selectedCount = new Set(changes.flatMap(change => change.projects)).size;
        const onlyThese = selectedCount === 1 ? t('Set for This Project Only') : t('Set for the Selected Projects Only');
        const canOverride = scope === 'shared' && plans.every(candidate => candidate.alsoChanges.length === 0 || candidate.canOverride);
        const choice = await host.ask(question.message, question.detail, t('Update All Projects'), ...(canOverride ? [onlyThese] : []));
        if (!choice) {
            return { cancelled: true, results: [] };
        }
        if (choice === onlyThese) {
            plans = plan('project');
        }
    }

    return runPlans(plans, states, host, signal);
}

/** Writes what the plans say (asking about versions written as properties), runs `dotnet add package` for the projects without CPM, restores */
async function runPlans(plans: readonly VersionChangePlan[], states: readonly ProjectState[], unbound: OperationsHost, signal?: AbortSignal): Promise<OperationOutcome> {
    const host = withSignal(unbound, signal);
    const edits = await resolveVersionProperties(plans.flatMap(candidate => candidate.edits), states, host);
    if (!edits) {
        return { cancelled: true, results: [] };
    }
    const results: PackageOperationResult[] = [];
    // Projects `dotnet add package` changed: evaluated again with the edited ones
    const cliUpdated: string[] = [];
    const snapshot = new FileSnapshot();
    snapshot.keep(edits.map(edit => edit.file));
    const { changed, result } = await apply(edits);
    if (result) {
        return { cancelled: false, results: [result] };
    }
    for (const candidate of plans) {
        if (candidate.edits.length > 0) {
            results.push({ success: true, message: `${candidate.id} ${candidate.version}`, packageId: candidate.id, version: candidate.version });
        }
        for (const projectPath of candidate.cliProjects) {
            if (signal?.aborted) {
                return stop(snapshot, states, host);
            }
            snapshot.keep([projectPath]);
            const installed = await host.install(projectPath, candidate.id, candidate.version);
            results.push(installed);
            if (installed.success) {
                cliUpdated.push(projectPath);
            }
        }
    }
    if (signal?.aborted) {
        return stop(snapshot, states, host);
    }
    const restored = await afterEdits(changed, states, host, cliUpdated, propertyFiles(edits));
    if (signal?.aborted || restored.some(restore => restore.cancelled)) {
        return stop(snapshot, states, host);
    }
    results.push(...restored.filter(restore => !restore.success));
    return { cancelled: false, results };
}

/**
 * Block / Allow Updates of a project without CPM: its references edited where they are written, each from its own version,
 * instead of `dotnet add package`, which writes one version into every reference (a multi-target project with a version per
 * framework lost them). A version written as a property, or a reference inherited from Directory.Build.props, still goes
 * through `dotnet add package`.
 */
function editProjectReferences(id: string, block: boolean, plan: VersionChangePlan, states: readonly ProjectState[]): VersionChangePlan {
    const cliProjects: string[] = [];
    const edits: PackageEdit[] = [...plan.edits];
    for (const projectPath of plan.cliProjects) {
        const reference = states.find(state => same(state.path, projectPath))?.packages?.references.find(candidate => candidate.id.toLowerCase() === id.toLowerCase());
        // A reference written in Directory.Build.props (inherited) goes through the CLI as before
        const own = !reference?.inherited && hasLiteralPackageReferenceVersion(readText(projectPath) ?? '', id);
        if (own) {
            edits.push({ kind: block ? 'blockPackageReferences' : 'allowPackageReferences', file: projectPath, id });
        } else {
            cliProjects.push(projectPath);
        }
    }
    return { ...plan, cliProjects, edits };
}

/**
 * Block updates (`block`) or allow them again: the exact version (`[3.1.1]`) or the plain one written where the version is,
 * as Visual Studio reads it (its Updates tab offers nothing for an exact version). A central or global version is written once;
 * when it applies to several projects the question names them. Projects without CPM: their references edited (`editProjectReferences`). A version
 * that is already so (or, for Allow, a range that is not an exact version) is left alone.
 */
export async function setUpdatesBlocked(id: string, projects: readonly string[], block: boolean, host: OperationsHost = vscodeHost): Promise<OperationOutcome> {
    const states = await host.states(projects);
    const byVersion = new Map<string, string[]>();
    const refused: PackageOperationResult[] = [];
    for (const projectPath of projects) {
        const state = states.find(state => same(state.path, projectPath));
        const written = state?.packages?.references.find(reference => reference.id.toLowerCase() === id.toLowerCase())?.version;
        if (!written || isBlockedVersion(written) === block) {
            continue;
        }
        if (block && written.includes('*')) {
            // `[8.*]` is no version range: the restore of every project that takes it would fail
            refused.push({ success: false, message: t('{0} uses the floating version {1} in {2}: choose a version before blocking its updates.', id, written, state?.name ?? path.basename(projectPath)) });
            continue;
        }
        const version = block ? blockedVersion(written) : baseVersion(written);
        byVersion.set(version, [...(byVersion.get(version) ?? []), projectPath]);
    }
    const plans = [...byVersion].map(([version, paths]) => editProjectReferences(id, block, planVersionChange(id, version, paths, states, 'shared', writtenGlobals), states));
    if (plans.length === 0) {
        return { cancelled: false, results: refused };
    }
    const shared = plans.filter(plan => plan.sharedFiles.length > 0);
    if (shared.length > 0) {
        // Everyone the central version applies to: the selected projects that take it from there and the others
        const takers = (plan: VersionChangePlan) => states
            .filter(state => plan.sharedFiles.some(file => same(file, state.packages?.references.find(reference => reference.id.toLowerCase() === id.toLowerCase())?.versionFile ?? '')))
            .map(state => state.name);
        const names = [...new Set(shared.flatMap(plan => [...takers(plan), ...plan.alsoChanges]))].sort();
        if (names.length > 1) {
            const files = [...new Set(shared.flatMap(plan => plan.sharedFiles))].map(file => path.basename(file)).join(', ');
            const button = block ? t('Block Updates') : t('Allow Updates');
            const choice = await host.ask(
                block ? t('Block updates of {0} for every project that uses it?', id) : t('Allow updates of {0} for every project that uses it?', id),
                t('The version is set centrally in {0}, for {1}.', files, names.join(', ')), button);
            if (choice !== button) {
                return { cancelled: true, results: [] };
            }
        }
    }
    const outcome = await runPlans(plans, states, host);
    return { ...outcome, results: [...refused, ...outcome.results] };
}

/**
 * Uninstall a package from the selected projects. A global package is removed for all projects or opted out for the
 * selected ones (the question names every project it applies to); a central version no project uses afterwards is
 * removed only when the user says so.
 */
export async function uninstallPackages(
    id: string, projects: readonly string[], unbound: OperationsHost = vscodeHost, signal?: AbortSignal, frameworks?: Readonly<Record<string, readonly string[]>>,
): Promise<OperationOutcome> {
    const host = withSignal(unbound, signal);
    const states = await host.states(projects);
    const results: PackageOperationResult[] = [];
    const changed: string[] = [];
    const snapshot = new FileSnapshot();

    // Some frameworks of a project that references the package per framework (#116): only their references go; all of them, `dotnet remove package`
    const partial: PackageEdit[] = [];
    // Chosen frameworks none of which has the package: nothing to remove there (not the whole project)
    const untouched: string[] = [];
    for (const projectPath of projects) {
        const state = states.find(candidate => same(candidate.path, projectPath));
        const rows = frameworks?.[projectPath]?.length ? rowsOf(state, id) : undefined;
        if (!rows) {
            continue;
        }
        const picked = ownFrameworks(state!.frameworks!, frameworks![projectPath]);
        const installed = rows.filter(row => row.version);
        const removed = installed.filter(row => row.frameworks.some(framework => picked.includes(framework)));
        if (removed.length === 0) {
            untouched.push(projectPath);
        } else if (removed.length < installed.length) {
            partial.push({ kind: 'removeFrameworkPackageReferences', file: projectPath, id, selected: removed.flatMap(row => row.frameworks), frameworks: state!.frameworks! });
        }
    }
    if (partial.length > 0) {
        snapshot.keep(partial.map(edit => edit.file));
        const applied = await apply(partial);
        changed.push(...applied.changed);
        results.push(applied.result ?? { success: true, message: t('Removed {0}', id), packageId: id });
    }
    const plan = planUninstall(id, projects.filter(projectPath => !untouched.includes(projectPath) && !partial.some(edit => same(edit.file, projectPath))), states);

    if (plan.global) {
        const one = plan.global.selected.length === 1;
        const onlyThese = one ? t('Remove from This Project Only') : t('Remove from the Selected Projects Only');
        const choice = await host.ask(
            t('{0} is a global package: every project gets it from {1}.', id, path.basename(plan.global.file)),
            one
                ? t('It applies to {0}. Remove it for all of them, or only for the selected project (a GlobalPackageReference Remove in the project file)?', plan.global.appliesTo.join(', '))
                : t('It applies to {0}. Remove it for all of them, or only for the selected projects (a GlobalPackageReference Remove in the project file)?', plan.global.appliesTo.join(', ')),
            t('Remove for All Projects'), onlyThese);
        if (!choice && plan.cliProjects.length === 0) {
            return { cancelled: true, results: [] };
        }
        if (choice) {
            const edits = globalUninstallEdits(plan, choice === onlyThese ? 'selected' : 'all', states);
            snapshot.keep(edits.map(edit => edit.file));
            const applied = await apply(edits);
            changed.push(...applied.changed);
            results.push(applied.result ?? { success: true, message: t('Removed {0}', id), packageId: id });
        }
    }

    const removed: string[] = [];
    for (const projectPath of plan.cliProjects) {
        if (signal?.aborted) {
            return stop(snapshot, states, host);
        }
        snapshot.keep([projectPath]);
        const result = await host.uninstall(projectPath, id);
        if (result.cancelled || signal?.aborted) {
            return stop(snapshot, states, host);
        }
        results.push(result);
        if (result.success) {
            removed.push(projectPath);
        }
    }

    // Only when every removal worked: otherwise a project still uses the version
    if (removed.length === plan.cliProjects.length) {
        for (const orphan of plan.orphanedVersions) {
            const remove = t('Remove');
            const choice = await host.ask(t('No project uses {0} any more. Remove its version from {1}?', orphan.id, path.basename(orphan.file)),
                t('The PackageVersion entry is unused now; keep it if a project outside this solution uses it.'), remove);
            if (choice === remove) {
                snapshot.keep([orphan.file]);
                const applied = await apply([{ kind: 'removePackageVersion', file: orphan.file, id: orphan.id }]);
                changed.push(...applied.changed);
                if (applied.result) {
                    results.push(applied.result);
                }
            }
        }
    }

    const restored = await afterEdits(changed, states, host);
    if (signal?.aborted || restored.some(restore => restore.cancelled)) {
        return stop(snapshot, states, host);
    }
    results.push(...restored.filter(restore => !restore.success));
    await host.reevaluate(removed.filter(projectPath => !changed.includes(projectPath)));
    return { cancelled: false, results };
}

/**
 * Consolidate packages to one version each across the solution. Under CPM that sets the central (or global) version
 * and removes the VersionOverrides, after one confirmation listing what changes; projects without CPM are updated
 * with `dotnet add package --version`.
 */
export async function consolidatePackages(changes: readonly { id: string; version: string }[], unbound: OperationsHost = vscodeHost, signal?: AbortSignal): Promise<OperationOutcome> {
    const host = withSignal(unbound, signal);
    const states = await host.states([]);
    // A project that references the package per framework with different versions does so on purpose (#116): Consolidate leaves it as it is
    const plans = changes.map(change => {
        const planned = planConsolidate(change.id, change.version, states);
        return { ...planned, cliProjects: planned.cliProjects.filter(projectPath => !rowsOf(states.find(state => same(state.path, projectPath)), change.id)) };
    });
    const question = consolidationText(plans);
    const consolidate = t('Consolidate');
    if (question && await host.ask(question.message, question.detail, consolidate) !== consolidate) {
        return { cancelled: true, results: [] };
    }
    const edits = await resolveVersionProperties(plans.flatMap(plan => plan.edits), states, host);
    if (!edits) {
        return { cancelled: true, results: [] };
    }
    const snapshot = new FileSnapshot();
    snapshot.keep(edits.map(edit => edit.file));
    const { changed, result } = await apply(edits);
    if (result) {
        return { cancelled: false, results: [result] };
    }
    const results: PackageOperationResult[] = [];
    const cliUpdated: string[] = [];
    for (const plan of plans) {
        if (plan.edits.length > 0) {
            results.push({ success: true, message: `${plan.id} ${plan.version}`, packageId: plan.id, version: plan.version });
        }
        for (const projectPath of plan.cliProjects) {
            if (signal?.aborted) {
                return stop(snapshot, states, host);
            }
            snapshot.keep([projectPath]);
            const installed = await host.install(projectPath, plan.id, plan.version);
            results.push(installed);
            if (installed.success) {
                cliUpdated.push(projectPath);
            }
        }
        if (plan.edits.length === 0 && plan.cliProjects.length === 0) {
            results.push({ success: true, message: t('{0} is already at {1} in all projects', plan.id, plan.version), packageId: plan.id });
        }
    }
    if (signal?.aborted) {
        return stop(snapshot, states, host);
    }
    const restored = await afterEdits(changed, states, host, cliUpdated, propertyFiles(edits));
    if (signal?.aborted || restored.some(restore => restore.cancelled)) {
        return stop(snapshot, states, host);
    }
    results.push(...restored.filter(restore => !restore.success));
    return { cancelled: false, results };
}
