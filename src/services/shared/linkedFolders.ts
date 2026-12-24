import * as fs from 'fs';
import * as path from 'path';

type PathApi = Pick<typeof path, 'normalize' | 'sep' | 'join' | 'relative'>;

/**
 * A folder's real path, links resolved (macOS's /var is /private/var; `ln -s`; a junction or subst drive on Windows), or undefined
 * when it cannot be read. Kept per folder: links of a solution's folders don't change while it is open.
 */
const realPaths = new Map<string, string>();
export function cachedRealpath(folder: string): string | undefined {
    let real = realPaths.get(folder);
    if (real === undefined) {
        try {
            real = fs.realpathSync.native(folder);
        } catch {
            return undefined;
        }
        realPaths.set(folder, real);
    }
    return real;
}

/**
 * A file by its folder's real path, for the processes the extension starts (#190): a build through a linked folder resolves the link
 * for some paths and not for others; MSBuild then restores a project under both spellings at once (NuGet's "The file ... already
 * exists") and the Razor compiler gives the components the wrong namespace (CS0234 in `_Imports.razor`). The real path is what they
 * would see in the real folder. Unchanged when the folder cannot be read.
 */
export function realFilePath(file: string, realpath: (folder: string) => string | undefined = cachedRealpath, p: Pick<typeof path, 'dirname' | 'basename' | 'join'> = path): string {
    const folder = realpath(p.dirname(file));
    return folder === undefined ? file : p.join(folder, p.basename(file));
}

/**
 * Spells a path the way the solution is open (#190). A process resolves the links of its working folder, so MSBuild, the compiler and
 * the PDBs (test locations) report `/data/Contoso/...` while VS Code has the solution open as `~/Contoso-link/...`: a path under the
 * real path of one of `folders` (the workspace folders, the solution's and the projects' folders, as they are open) is written under
 * that folder instead, the innermost one first. Without links (the usual case) it returns its argument.
 */
export function pathSpeller(
    folders: readonly string[],
    realpath: (folder: string) => string | undefined = cachedRealpath,
    p: PathApi = path,
    platform: NodeJS.Platform = process.platform
): (fsPath: string) => string {
    const key = (file: string) => (platform === 'win32' ? p.normalize(file).toLowerCase() : p.normalize(file));
    const links: { real: string; shown: string }[] = [];
    for (const shown of new Set(folders)) {
        const real = realpath(shown);
        if (real !== undefined && key(real) !== key(shown) && !links.some(link => link.shown === shown)) {
            links.push({ real: key(real), shown });
        }
    }
    if (!links.length) {
        return fsPath => fsPath;
    }
    links.sort((a, b) => b.real.length - a.real.length);
    return fsPath => {
        const file = key(fsPath);
        const link = links.find(({ real }) => file === real || file.startsWith(real.endsWith(p.sep) ? real : real + p.sep));
        // the rest as reported (the key is lower case on Windows)
        return link ? p.join(link.shown, p.normalize(fsPath).slice(link.real.length)) : fsPath;
    };
}

/**
 * VS Code's diagnostics with each file in the open spelling: a file reported in both spellings (the build's real path, the language
 * server's linked one) becomes one entry, so the same diagnostic is listed once and the live results replace the build's.
 * `key` gives a file's key (`normalizePath`).
 */
export function respellEntries<U extends { readonly scheme: string; readonly fsPath: string }, D>(
    entries: readonly (readonly [U, readonly D[]])[],
    spell: (fsPath: string) => string,
    toUri: (fsPath: string) => U,
    key: (file: string) => string
): (readonly [U, readonly D[]])[] {
    const files = new Map<string, [U, D[]]>();
    const result: (readonly [U, readonly D[]])[] = [];
    let respelled = false;
    for (const entry of entries) {
        const [uri, diagnostics] = entry;
        if (uri.scheme !== 'file') {
            result.push(entry);
            continue;
        }
        const shown = spell(uri.fsPath);
        const file = key(shown);
        const known = files.get(file);
        if (known) {
            respelled = true;
            known[1].push(...diagnostics);
            if (shown === uri.fsPath) {
                known[0] = uri;
            }
            continue;
        }
        respelled ||= shown !== uri.fsPath;
        const merged: [U, D[]] = [shown === uri.fsPath ? uri : toUri(shown), [...diagnostics]];
        files.set(file, merged);
        result.push(merged);
    }
    return respelled ? result : [...entries];
}
