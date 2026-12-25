import type { FrameworkRow, InstalledPackage, LocalNuGetPackage, ProjectInfo } from '../../types/nuget';

/**
 * What the details pane's project list selects (#116): a project, or, for a package a multi-targeted project references per
 * target framework, one of its framework rows (`frameworkRows`, from the extension host). Browser-safe: types only.
 *
 * The selection is a set of keys: a project's path, or `<path>|<frameworks>` for one row. A project's path selects its rows
 * that have the package (Update and Uninstall then act on every framework that references it, as for a project without rows);
 * a row without the package (another framework) is only selected when it is ticked.
 */

/** One line of the list: a project, or a framework row of a project */
export interface Target {
    readonly key: string;
    readonly project: ProjectInfo;
    /** The project's entry of the package (a row: the version of that row; none for a row without the package) */
    readonly entry?: InstalledPackage;
    /** A framework row: the frameworks its reference is for */
    readonly frameworks?: string[];
    /** The project (row) references the package */
    readonly installed: boolean;
    /** Its version ('' when not known) */
    readonly version?: string;
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export const rowKey = (projectPath: string, row: FrameworkRow) => `${projectPath}|${row.frameworks.join(';')}`;

/** The package's entry in the project, if it has one */
export const entryOf = (pkg: { id: string }, project: ProjectInfo) => project.packages?.find(candidate => same(candidate.id, pkg.id));

/** The project's rows of the package, or undefined when it is not split per framework */
export const rowsOf = (pkg: { id: string }, project: ProjectInfo): FrameworkRow[] | undefined => {
    const rows = entryOf(pkg, project)?.frameworkRows;
    return rows && rows.length > 0 ? rows : undefined;
};

/** Every line of the list for the package: a project, or its framework rows */
export function targetsOf(pkg: LocalNuGetPackage, projects: readonly ProjectInfo[] | null | undefined): Target[] {
    return (projects ?? []).flatMap(project => {
        const entry = entryOf(pkg, project);
        const rows = rowsOf(pkg, project);
        if (!rows) {
            return [{ key: project.path, project, installed: !!entry, ...(entry ? { entry, version: entry.currentVersion } : {}) }];
        }
        return rows.map(row => ({
            key: rowKey(project.path, row), project, frameworks: row.frameworks, installed: !!row.version,
            ...(row.version ? { entry: { ...entry!, currentVersion: row.version }, version: row.version } : {}),
        }));
    });
}

/** The keys of the selection that are about this project: its path or one of its rows */
const keysOf = (selected: ReadonlySet<string>, projectPath: string) => [...selected].filter(key => key === projectPath || key.startsWith(`${projectPath}|`));

/** Whether the line is selected: its own key, or (a row with the package) its project; a project, also by a row key left from another package */
export function isSelected(target: Target, selected: ReadonlySet<string>): boolean {
    if (!target.frameworks) {
        return keysOf(selected, target.project.path).length > 0;
    }
    return selected.has(target.key) || (selected.has(target.project.path) && target.installed);
}

/** Whether anything of the project is selected */
export const projectSelected = (selected: ReadonlySet<string>, projectPath: string) => keysOf(selected, projectPath).length > 0;

/** The selected lines */
export const selectedTargets = (pkg: LocalNuGetPackage, projects: readonly ProjectInfo[] | null | undefined, selected: ReadonlySet<string>) =>
    targetsOf(pkg, projects).filter(target => isSelected(target, selected));

/** The selection with one line ticked or unticked: a project's path becomes its selected rows first, so the others stay as they were */
export function toggleTarget(pkg: LocalNuGetPackage, projects: readonly ProjectInfo[] | null | undefined, selected: ReadonlySet<string>, target: Target): Set<string> {
    const next = new Set(selected);
    if (!target.frameworks) {
        const keys = keysOf(selected, target.project.path);
        keys.forEach(key => next.delete(key));
        if (keys.length === 0) {
            next.add(target.project.path);
        }
        return next;
    }
    const rows = targetsOf(pkg, projects).filter(candidate => candidate.project.path === target.project.path);
    const ticked = rows.filter(row => isSelected(row, selected)).map(row => row.key);
    keysOf(selected, target.project.path).forEach(key => next.delete(key));
    const now = ticked.includes(target.key) ? ticked.filter(key => key !== target.key) : [...ticked, target.key];
    now.forEach(key => next.add(key));
    return next;
}

/**
 * What the extension host gets for the chosen lines: the projects, and for those chosen by framework rows the frameworks (the host
 * edits only those frameworks' references there; a project without an entry is changed as a whole)
 */
export function targetPayload(pkg: LocalNuGetPackage, projects: readonly ProjectInfo[] | null | undefined, keys: readonly string[]): { projects: string[]; frameworks?: Record<string, string[]> } {
    const targets = targetsOf(pkg, projects);
    const paths: string[] = [];
    const frameworks: Record<string, string[]> = {};
    for (const key of keys) {
        const target = targets.find(candidate => candidate.key === key);
        const projectPath = target?.project.path ?? key;
        if (!paths.includes(projectPath)) {
            paths.push(projectPath);
        }
        if (target?.frameworks) {
            frameworks[projectPath] = [...(frameworks[projectPath] ?? []), ...target.frameworks];
        }
    }
    return { projects: paths, ...(Object.keys(frameworks).length > 0 ? { frameworks } : {}) };
}
