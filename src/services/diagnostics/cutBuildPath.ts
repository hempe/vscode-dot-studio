import * as path from 'path';
import { PROJECT_SUFFIX } from './liveDiagnostics';

type PathApi = Pick<typeof path, 'dirname' | 'basename' | 'join' | 'parse'>;

/** The project (or solution) file MSBuild appends to a message: `... [C:\src\Api\Api.csproj::TargetFramework=net8.0]` */
function projectOf(message: string): string | undefined {
    const suffix = PROJECT_SUFFIX.exec(message)?.[0];
    return suffix ? /\[([^\]]+?)(?:::[^\]]*)?\]/.exec(suffix)?.[1] : undefined;
}

/**
 * The file of a build diagnostic whose path came through cut to its file name (#70: on Windows a build task of your own can report
 * `\Order.cs`, which VS Code's problem matcher takes for a file at the root of the drive). MSBuild means a path relative to the
 * project it names at the end of the message, so the file is looked for in that project's folder. Only a file that is there
 * counts: when the cut took a subfolder too (`Orders\Order.cs`), the output no longer says which, and the path stays as it was
 * rather than pointing at another file of the same name.
 */
export function resolveCutPath(fsPath: string, message: string, exists: (file: string) => boolean, p: PathApi = path): string | undefined {
    const directory = p.dirname(fsPath);
    if (directory !== p.parse(fsPath).root || exists(fsPath)) {
        return undefined;
    }
    const project = projectOf(message);
    if (!project) {
        return undefined;
    }
    const candidate = p.join(p.dirname(project), p.basename(fsPath));
    return candidate !== fsPath && exists(candidate) ? candidate : undefined;
}

/**
 * VS Code's diagnostics with the build entries of cut paths moved to the file they belong to, merged with that file's own entry
 * (so the language server's and the build's same diagnostic are listed once). `key` gives a file's key (`normalizePath`).
 */
export function remapCutPaths<U extends { readonly scheme: string; readonly fsPath: string }, D extends { readonly message: string }>(
    entries: readonly (readonly [U, readonly D[]])[],
    exists: (file: string) => boolean,
    toUri: (fsPath: string) => U,
    p: PathApi,
    key: (file: string) => string
): (readonly [U, readonly D[]])[] {
    const moved = new Map<string, [U, D[]]>();
    const kept: (readonly [U, readonly D[]])[] = [];
    for (const [uri, diagnostics] of entries) {
        if (uri.scheme !== 'file' || p.dirname(uri.fsPath) !== p.parse(uri.fsPath).root) {
            kept.push([uri, diagnostics]);
            continue;
        }
        const stay: D[] = [];
        for (const diagnostic of diagnostics) {
            const file = resolveCutPath(uri.fsPath, diagnostic.message, exists, p);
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
