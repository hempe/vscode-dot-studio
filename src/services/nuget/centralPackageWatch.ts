import * as fs from 'fs';
import * as path from 'path';
import { pathKey } from '../project/items/projectItems';
import { ProjectPackages, centralFiles } from './centralPackages';
import { importChain } from './centralPackageFiles';

/** `mtime|size` of a file; undefined when it does not exist */
export type Stamp = string | undefined;

export function stampOf(file: string): Stamp {
    try {
        const stat = fs.statSync(file);
        return `${stat.mtimeMs}|${stat.size}`;
    } catch {
        return undefined;
    }
}

/** The files whose stamp differs from the remembered one (a file seen for the first time is not a change); remembers the new stamps */
export function changedFiles(files: readonly string[], stamps: Map<string, Stamp>): string[] {
    const changed: string[] = [];
    for (const file of files) {
        const stamp = stampOf(file);
        if (stamps.has(file) && stamps.get(file) !== stamp) {
            changed.push(file);
        }
        stamps.set(file, stamp);
    }
    return changed;
}

/** What the extension's `**\/Directory.{Build.props,Build.targets,Packages.props}` watcher already covers */
const COVERED = /^Directory\.(Packages\.props|Build\.props|Build\.targets)$/i;

const isInside = (file: string, root: string) => {
    const relative = path.relative(root, file);
    return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative);
};

/**
 * Splits the props files the central versions come from: `watch` needs a watcher of its own (an imported file with
 * another name inside the workspace), `outside` cannot be watched (outside every workspace folder) and is re-checked
 * when the NuGet editor gets focus
 */
export function watchPlan(files: readonly string[], workspaceRoots: readonly string[]): { watch: string[]; outside: string[] } {
    const unique = [...new Map(files.map(file => [pathKey(path.normalize(file)), path.normalize(file)])).values()];
    const inside = (file: string) => workspaceRoots.some(root => isInside(file, root));
    return {
        watch: unique.filter(file => inside(file) && !COVERED.test(path.basename(file))),
        outside: unique.filter(file => !inside(file)),
    };
}

const isAtOrBelow = (file: string, folder: string) => {
    const relative = path.relative(pathKey(folder), pathKey(file));
    return !relative.startsWith('..') && !path.isAbsolute(relative);
};

/**
 * The projects a change of these props files (central package versions) applies to, so only they are evaluated again: a
 * project whose `Directory.Packages.props` is one of them or imports one (also through other files, `importChain`), or
 * whose versions are defined in one; and a project below a changed `Directory.Packages.props` that MSBuild may pick now
 * (it had none, or one further up: the changed file is nearer). A project not evaluated yet is included, nothing is
 * known about it.
 */
export function projectsAffectedBy(
    changed: readonly string[],
    projects: readonly { projectPath: string; packages?: ProjectPackages }[],
    chainOf: (propsPath: string) => string[] = importChain,
): string[] {
    const key = (file: string) => pathKey(path.normalize(file));
    const changedKeys = new Set(changed.map(key));
    const packagesProps = changed.filter(file => /^Directory\.Packages\.props$/i.test(path.basename(file))).map(file => path.normalize(file));
    const chains = new Map<string, string[]>();
    const chain = (propsPath: string) => {
        if (!chains.has(key(propsPath))) {
            chains.set(key(propsPath), chainOf(propsPath));
        }
        return chains.get(key(propsPath))!;
    };
    return projects.filter(({ projectPath, packages }) => {
        if (!packages) {
            return true;
        }
        const files = [...(packages.propsPath ? chain(packages.propsPath) : []), ...centralFiles(packages)];
        if (files.some(file => changedKeys.has(key(file)))) {
            return true;
        }
        // A Directory.Packages.props nearer than the one the project uses (or the first one above it)
        return packagesProps.some(props => isAtOrBelow(projectPath, path.dirname(props))
            && (!packages.propsPath || isAtOrBelow(path.dirname(props), path.dirname(packages.propsPath))));
    }).map(project => project.projectPath);
}
