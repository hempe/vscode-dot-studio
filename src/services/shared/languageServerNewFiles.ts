import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { csharpExtensionInUse } from './csharpExtensionCheck';
import { logger } from '../../core/logger';

const log = logger('LanguageServerNewFiles');

/**
 * On Windows the C# language server (Roslyn 5.14, C# extension 11.10) misses C# files that are created or deleted on disk once their
 * project has loaded (Add > New Item, a refactoring's new file, git, another tool): they stay out of the project, in the server's
 * miscellaneous files, without the project's references, and Ctrl+. has none of our refactorings there (the server finds our handlers
 * per project). Roslyn writes the project folder with an upper-case drive letter (`C:\`), while the file events from VS Code have a
 * lower-case one (`c:\`), and the glob match that decides on a reload compares the two case-sensitively (FileSystemGlobbing's
 * InMemoryDirectoryInfo). A change of the project file itself is compared without case: telling the server that the project file
 * changed has it evaluate the project again, with the new file. See docs/superpowers/upstream/roslyn-new-files-windows.md.
 */

/** The files the server's project watch looks at (LoadedProject: .cs, .cshtml, .razor) */
const SOURCE_FILE = /\.(cs|cshtml|razor)$/i;
/** Folders whose files are not the project's own sources (the build's output: a build writes .cs files into obj every time) */
const NOT_SOURCES = new Set(['bin', 'obj', '.vs', '.git', 'node_modules']);

/** A created or deleted file that can be a source of a project: a C# or Razor file outside bin, obj and the like */
export function isSourceCandidate(filePath: string): boolean {
    if (!SOURCE_FILE.test(filePath)) {
        return false;
    }
    return !filePath.split(/[\\/]/).slice(0, -1).some(segment => NOT_SOURCES.has(segment.toLowerCase()));
}

/**
 * The C# project files of the nearest folder above `filePath` that has one, not above `root` (the workspace folder); [] when none.
 * `list` reads a folder's file names ([] when it cannot).
 */
export function owningProjects(filePath: string, root: string, list: (dir: string) => string[]): string[] {
    // Compared without case: Windows paths (the only platform this runs on) come with either case of the drive letter
    const top = path.resolve(root).toLowerCase();
    const inRoot = (dir: string) => {
        const relative = path.relative(top, dir.toLowerCase());
        return !relative.startsWith('..') && !path.isAbsolute(relative);
    };
    for (let dir = path.dirname(path.resolve(filePath)); inRoot(dir); dir = path.dirname(dir)) {
        const projects = list(dir).filter(name => /\.csproj$/i.test(name)).map(name => path.join(dir, name));
        if (projects.length > 0) {
            return projects;
        }
        if (path.dirname(dir) === dir) {
            break;
        }
    }
    return [];
}

/** Collects project files for `delayMs` and hands them over once (a rename or a new item with its code-behind is one reload) */
export class ProjectChangeBatch {
    private pending = new Map<string, string>();
    private timer: ReturnType<typeof setTimeout> | undefined;

    constructor(private readonly flush: (projects: string[]) => void, private readonly delayMs = 500) {}

    add(projects: readonly string[]): void {
        for (const project of projects) {
            this.pending.set(project.toLowerCase(), project);
        }
        if (this.pending.size > 0 && !this.timer) {
            this.timer = setTimeout(() => {
                this.timer = undefined;
                const batch = [...this.pending.values()];
                this.pending.clear();
                this.flush(batch);
            }, this.delayMs);
        }
    }

    dispose(): void {
        if (this.timer) {
            clearTimeout(this.timer);
            this.timer = undefined;
        }
        this.pending.clear();
    }
}

/** What we use of the C# extension's API: a request to its language server */
interface CSharpApi {
    experimental?: { sendServerRequest?<R>(type: { method: string; numberOfParams: number; parameterStructures: string }, params: unknown, token: vscode.CancellationToken): Promise<R> };
}

/** FileChangeType.Changed of the language server protocol */
const CHANGED = 2;

/**
 * Tells the running C# language server that these project files changed (workspace/didChangeWatchedFiles), so it loads them again.
 * Nothing when the C# extension does not run (it is not started for this). The server dispatches by method name, so the request
 * reaches its notification handler; it may not answer, so the caller is not held.
 */
export async function reloadProjectsInLanguageServer(projects: readonly string[]): Promise<void> {
    const extension = csharpExtensionInUse<CSharpApi>();
    const send = extension?.isActive ? extension.exports?.experimental?.sendServerRequest : undefined;
    if (!send || projects.length === 0) {
        return;
    }
    log.info(`Asking the C# language server to load ${projects.map(p => path.basename(p)).join(', ')} again for a new or removed file`);
    try {
        const sent = send<unknown>({ method: 'workspace/didChangeWatchedFiles', numberOfParams: 1, parameterStructures: 'byName' },
            { changes: projects.map(project => ({ uri: vscode.Uri.file(project).toString(), type: CHANGED })) },
            new vscode.CancellationTokenSource().token);
        await Promise.race([sent, new Promise(resolve => setTimeout(resolve, 15000))]);
    } catch (error) {
        log.warn('The C# language server did not take the project change:', error);
    }
}

const listDir = (dir: string): string[] => {
    try {
        return fs.readdirSync(dir);
    } catch {
        return [];
    }
};

/**
 * Windows only (see above): C# files created or deleted in a workspace folder have the server load their project again. Only the server
 * hears of it: nothing is written, touched or opened, so the extension's own watchers of project files (the tree, launch.json's Startup
 * configuration, the Properties tabs) see no change. `SHINOBI_TEST_LS_NEW_FILES=1` turns it on elsewhere too (a chain run on Linux
 * that shows the extra reloads change nothing on our side).
 */
export function registerNewSourceFilesForLanguageServer(context: vscode.ExtensionContext,
    platform: NodeJS.Platform = process.env.SHINOBI_TEST_LS_NEW_FILES === '1' ? 'win32' : process.platform): void {
    if (platform !== 'win32') {
        return;
    }
    const batch = new ProjectChangeBatch(projects => void reloadProjectsInLanguageServer(projects));
    const onFile = (uri: vscode.Uri) => {
        if (uri.scheme !== 'file' || !isSourceCandidate(uri.fsPath)) {
            return;
        }
        const folder = vscode.workspace.getWorkspaceFolder(uri);
        if (folder) {
            batch.add(owningProjects(uri.fsPath, folder.uri.fsPath, listDir));
        }
    };
    const watcher = vscode.workspace.createFileSystemWatcher('**/*.{cs,cshtml,razor}', false, true, false);
    context.subscriptions.push(watcher, watcher.onDidCreate(onFile), watcher.onDidDelete(onFile), batch);
}
