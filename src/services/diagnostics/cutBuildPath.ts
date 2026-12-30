import * as path from 'path';
import { PROJECT_SUFFIX } from './liveDiagnostics';
import { pathKey } from '../project/items/projectItems';

type PathApi = Pick<typeof path, 'dirname' | 'basename' | 'join' | 'parse' | 'normalize'>;

/** The files of the solution's projects by their name, to find the file of a path cut to its name */
export interface SolutionFiles {
    /**
     * The files of that name (distinct, a file two projects list counted once); with `project`, only those that project lists.
     * Empty when it can't be told: the project (or, without one, any project of the solution) has not been listed yet.
     */
    filesNamed(name: string, project?: string): readonly string[];
}

/**
 * The index of the files MSBuild lists for each project (linked files included, at their own path); `files` undefined for a
 * project not listed yet. Names compare as the file system does: in any case on Windows and macOS.
 */
export function solutionFileIndex(projects: readonly { readonly project: string; readonly files?: readonly string[] }[], p: PathApi = path, platform: string = process.platform): SolutionFiles {
    const fileKey = (file: string) => pathKey(p.normalize(file), platform);
    // name -> project -> file key -> file
    const byName = new Map<string, Map<string, Map<string, string>>>();
    const unlisted = new Set<string>();
    for (const { project, files } of projects) {
        const projectKey = fileKey(project);
        if (!files) {
            unlisted.add(projectKey);
            continue;
        }
        for (const file of files) {
            const name = pathKey(p.basename(file), platform);
            const perProject = byName.get(name) ?? new Map<string, Map<string, string>>();
            byName.set(name, perProject);
            const list = perProject.get(projectKey) ?? new Map<string, string>();
            perProject.set(projectKey, list);
            list.set(fileKey(file), file);
        }
    }
    return {
        filesNamed(name, project) {
            const perProject = byName.get(pathKey(name, platform));
            if (project !== undefined) {
                return [...perProject?.get(fileKey(project))?.values() ?? []];
            }
            if (unlisted.size) {
                return [];
            }
            const files = new Map<string, string>();
            for (const list of perProject?.values() ?? []) {
                list.forEach((file, key) => files.has(key) || files.set(key, file));
            }
            return [...files.values()];
        },
    };
}

/** The project (or solution) file MSBuild appends to a message: `... [C:\src\Api\Api.csproj::TargetFramework=net8.0]` */
function projectOf(message: string): string | undefined {
    const suffix = PROJECT_SUFFIX.exec(message)?.[0];
    return suffix ? /\[([^\]]+?)(?:::[^\]]*)?\]/.exec(suffix)?.[1] : undefined;
}

/**
 * The file of a build diagnostic whose path came through cut to its file name (#70: on Windows a build task of your own can report
 * `\Order.cs`, which VS Code's problem matcher takes for a file at the root of the drive). MSBuild means a path relative to the
 * project it names at the end of the message, so the file is looked for in that project's folder first. When the cut took a
 * subfolder too (`Orders\Order.cs`), the output no longer says which: the file is the one of that name among the solution's
 * files (`files`; those of the project the message names, when it names one), and only when there is exactly one. Two files of
 * that name leave the path as it was rather than pointing at the wrong one.
 */
export function resolveCutPath(fsPath: string, message: string, exists: (file: string) => boolean, p: PathApi = path, files?: SolutionFiles): string | undefined {
    const directory = p.dirname(fsPath);
    if (directory !== p.parse(fsPath).root || exists(fsPath)) {
        return undefined;
    }
    const project = projectOf(message);
    if (project) {
        const candidate = p.join(p.dirname(project), p.basename(fsPath));
        if (candidate !== fsPath && exists(candidate)) {
            return candidate;
        }
    }
    const found = files?.filesNamed(p.basename(fsPath), project);
    return found?.length === 1 ? found[0] : undefined;
}

/** Whether a file's path is at the root of its drive, as a path cut to its file name is (`\\Order.cs`) */
export function isCutPath(uri: { readonly scheme: string; readonly fsPath: string }, p: PathApi = path): boolean {
    return uri.scheme === 'file' && p.dirname(uri.fsPath) === p.parse(uri.fsPath).root;
}

/**
 * VS Code's diagnostics with the build entries of cut paths moved to the file they belong to, merged with that file's own entry
 * (so the language server's and the build's same diagnostic are listed once). `key` gives a file's key (`normalizePath`); `files`
 * the solution's files, asked only when there is a cut path.
 */
export function remapCutPaths<U extends { readonly scheme: string; readonly fsPath: string }, D extends { readonly message: string }>(
    entries: readonly (readonly [U, readonly D[]])[],
    exists: (file: string) => boolean,
    toUri: (fsPath: string) => U,
    p: PathApi,
    key: (file: string) => string,
    files: () => SolutionFiles | undefined = () => undefined
): (readonly [U, readonly D[]])[] {
    const moved = new Map<string, [U, D[]]>();
    const kept: (readonly [U, readonly D[]])[] = [];
    let index: SolutionFiles | undefined;
    for (const [uri, diagnostics] of entries) {
        if (!isCutPath(uri, p)) {
            kept.push([uri, diagnostics]);
            continue;
        }
        const stay: D[] = [];
        index ??= files();
        for (const diagnostic of diagnostics) {
            const file = resolveCutPath(uri.fsPath, diagnostic.message, exists, p, index);
            if (!file) {
                stay.push(diagnostic);
                continue;
            }
            const target = moved.get(key(file)) ?? [toUri(file), []];
            target[1].push(diagnostic);
            moved.set(key(file), target);
        }
        if (stay.length === diagnostics.length) {
            kept.push([uri, diagnostics]);
        } else if (stay.length) {
            kept.push([uri, stay]);
        }
    }
    if (moved.size === 0) {
        return kept;
    }
    const result = kept.map(([uri, diagnostics]): readonly [U, readonly D[]] => {
        const extra = uri.scheme === 'file' ? moved.get(key(uri.fsPath)) : undefined;
        if (!extra) {
            return [uri, diagnostics];
        }
        moved.delete(key(uri.fsPath));
        return [uri, [...diagnostics, ...extra[1]]];
    });
    return [...result, ...moved.values()];
}
