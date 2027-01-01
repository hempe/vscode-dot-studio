import * as vscode from 'vscode';
import { csharpExtensionInUse } from './csharpExtensionCheck';
import { csharpBackendKind, roslynHostApi } from './csharpBackend';
import { isSolutionFilter } from '../solution/solutionFilter';
import { SolutionDiscovery } from '../solution/solutionDiscovery';
import { syncLanguageServerSolution } from './languageServerSolution';
import { languageServerFilterPath, unloadSetting } from './languageServerUnload';
import { UnloadedProjects } from '../solution/unloadedProjects';
import { solutionFilterContent } from '../solution/solutionFilter';
import * as fs from 'fs';
import { openInLanguageServer } from '../refactoring/csharpServer';
import * as path from 'path';
import { t } from '../../core/i18n';
import { logger } from '../../core/logger';
import { LanguageServerProjects, projectsOfSolutionFile, serverStart } from './languageServerProjects';

const log = logger('LanguageServerSolution');

let serverProjects: LanguageServerProjects | undefined;

/**
 * Call at activation, before anything writes `dotnet.defaultSolution`: what the C# extension's server opens at its start (the setting,
 * else the workspace's only solution; with several and no setting it asks, then nothing is known of it)
 */
export function rememberLanguageServerStart(): void {
    const folders = (vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath);
    const configured = folders.map(folder => ({ folder, value: readDefaultSolution(folder) })).find(entry => !!entry.value);
    if (configured?.value === 'disable') {
        serverProjects = new LanguageServerProjects(async () => []);
        return;
    }
    serverProjects = new LanguageServerProjects(serverStart(configured && path.resolve(configured.folder, configured.value), async () => {
        const solutions = (await Promise.all(folders.map(folder => SolutionDiscovery.findSolutionFiles(folder, 6)))).flat();
        return solutions.length === 1 ? projectsOfSolutionFile(solutions[0]) : undefined;
    }));
}

const loadedInServer = (): LanguageServerProjects => serverProjects ??= new LanguageServerProjects(async () => undefined);

/**
 * Has the running server open `target` (`projects` are what it loads). Roslyn's solution/open only adds projects (#64): when the server
 * keeps some that `target` leaves out, Reload Window is offered once, for this switch.
 */
async function openInRunningServer(target: string, projects: readonly string[]): Promise<void> {
    const kept = await loadedInServer().open(projects);
    if (!await openInLanguageServer(target)) {
        await vscode.commands.executeCommand('dotnet.restartServer');
    }
    if (kept.length > 0) {
        log.info(`The C# language server keeps ${kept.length} project(s) that ${path.basename(target)} leaves out until the window reloads`);
        void offerReloadWindow();
    }
}

async function offerReloadWindow(): Promise<void> {
    const reload = t('Reload Window');
    const answer = await vscode.window.showInformationMessage(
        t('The C# language server keeps the projects it has loaded until the window reloads: the ones left out still show in IntelliSense and Problems.'),
        reload);
    if (answer === reload) {
        await vscode.commands.executeCommand('workbench.action.reloadWindow');
    }
}

/**
 * `dotnet.defaultSolution` as the C# extension reads it: a window setting (it cannot be written per folder), relative to the folder in
 * a single-folder window, absolute in a multi-root workspace. Read back relative to the folder, so both compare alike.
 */
export function readDefaultSolution(folder: string): string {
    const value = vscode.workspace.getConfiguration('dotnet').get<string>('defaultSolution', '');
    if (path.isAbsolute(value)) {
        const relative = path.relative(folder, value);
        return relative.startsWith('..') || path.isAbsolute(relative) ? value : relative.split(path.sep).join('/');
    }
    return value;
}

export async function writeDefaultSolution(folder: string, relative: string | undefined): Promise<void> {
    const multiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
    const value = relative !== undefined && multiRoot ? path.join(folder, relative) : relative;
    await vscode.workspace.getConfiguration('dotnet').update('defaultSolution', value, vscode.ConfigurationTarget.Workspace);
}

/** What the host was last told to load (see loadInHost), so a second call for the same does not restart its server */
let hostLoads: string | undefined;
/** The file the host was last told to open (a solution, or our filter of the loaded projects) */
let hostOpened: string | undefined;

/**
 * The host (vscode-roslyn-host) as the C# backend: its server loads what the Solution Explorer has open, as Visual Studio has one solution
 * for everything. No question and no setting: the host takes the solution through its API (and restarts its server for another one, so
 * nothing of the last one stays loaded, #64). While projects are unloaded it gets a solution filter of the others, the same file as the
 * C# extensions get (`.vs/<solution>/<solution>.slnf`, a `.gitignore` of `*` next to it); its server reads it (host 5f7ecb1).
 */
async function loadInHost(solutionPath: string, projectPaths: readonly string[]): Promise<void> {
    const loaded = projectPaths.filter(project => !UnloadedProjects.isUnloaded(solutionPath, project));
    const filtered = loaded.length < projectPaths.length && loaded.length > 0;
    const target = filtered ? JSON.stringify(loaded) : solutionPath;
    if (hostLoads === target) {
        return;
    }
    hostLoads = target;
    let open = solutionPath;
    if (filtered) {
        const folder = (vscode.workspace.workspaceFolders ?? []).map(f => f.uri.fsPath).find(candidate => {
            const relative = path.relative(candidate, solutionPath);
            return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative);
        }) ?? path.dirname(solutionPath);
        open = languageServerFilterPath(folder, solutionPath);
        await fs.promises.mkdir(path.dirname(open), { recursive: true });
        await fs.promises.writeFile(path.join(path.dirname(open), '.gitignore'), '*\n');
        await fs.promises.writeFile(open, solutionFilterContent(solutionPath, loaded));
    }
    // The host reloads for another file, not for new content of the file it has open (5f7ecb1): our filter keeps its path while the
    // unloaded projects change, so a second filter goes to it as its projects
    const opened = filtered && hostOpened === open ? await openProjectsInHost(loaded) : await openInLanguageServer(open, loaded);
    if (opened) {
        hostOpened = open;
    } else {
        hostLoads = undefined;
    }
}

/** The host's openProjects, false when it refused or is not there */
async function openProjectsInHost(projects: readonly string[]): Promise<boolean> {
    try {
        const api = await roslynHostApi();
        if (!api) {
            return false;
        }
        await api.openProjects(projects);
        return true;
    } catch (error) {
        log.warn('The host did not open the projects:', error);
        return false;
    }
}

/**
 * The host as the C# backend: the solution the Solution Explorer has open, with its unloaded projects left out, at every change of the
 * active solution (the window's first one too: the host loads what it finds by itself at its start, and no setting tells it about
 * unloaded projects as `dotnet.defaultSolution` tells the C# extensions). A solution whose projects are not read yet is read from its file.
 */
export async function syncHostSolution(solution: { solutionPath: string; projects: ReadonlyMap<string, unknown> } | undefined): Promise<void> {
    if (!solution || csharpBackendKind() !== 'host') {
        return;
    }
    try {
        const projects = solution.projects.size > 0 ? [...solution.projects.keys()] : await projectsOfSolutionFile(solution.solutionPath) ?? [];
        await loadInHost(solution.solutionPath, projects);
    } catch (error) {
        log.warn('Could not hand the solution to the host:', error);
    }
}

/**
 * What the Solution Explorer will open at the window's start, as far as it is known without asking: the solution remembered for the
 * workspace, else the solutions directly in a workspace folder (SolutionDiscovery.discover opens one of those, and asks among several).
 * A folder with solutions only in its subfolders opens none.
 */
export function expectedSolutions(roots: readonly string[], remembered: string | undefined,
    list: (folder: string) => string[] = folder => { try { return fs.readdirSync(folder); } catch { return []; } }): string[] {
    if (remembered && fs.existsSync(remembered)) {
        return [remembered];
    }
    return roots.flatMap(root => list(root).filter(name => /\.slnx?$/i.test(name)).map(name => path.join(root, name)));
}

/**
 * The host as the C# backend: registered as the host that opens the workspace (`opensWorkspace`), so its server's first load waits for
 * our solution instead of loading what it finds and then restarting for ours. Only when the Solution Explorer will open a solution
 * (expectedSolutions); told right away: the remembered or only one opens, several wait for the pick (awaitSolutionChoice). The
 * Solution Explorer's open solution follows through syncHostSolution.
 */
export async function registerHostWorkspace(): Promise<vscode.Disposable | undefined> {
    if (csharpBackendKind() !== 'host') {
        return undefined;
    }
    const roots = (vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath);
    const expected = expectedSolutions(roots, SolutionDiscovery.remembered());
    if (expected.length === 0) {
        return undefined;
    }
    try {
        const api = await roslynHostApi();
        if (!api?.registerHost) {
            return undefined;
        }
        const registration = api.registerHost({ opensWorkspace: true });
        if (expected.length === 1 && !isSolutionFilter(expected[0]) && UnloadedProjects.list(expected[0]).length === 0) {
            hostLoads = hostOpened = expected[0];
            void api.openSolution(expected[0]).catch(error => { hostLoads = undefined; log.warn('The host did not open the solution:', error); });
        } else if (expected.length > 1 && api.awaitSolutionChoice) {
            void api.awaitSolutionChoice(expected).catch(error => log.warn('The host did not wait for the solution:', error));
        }
        return registration;
    } catch (error) {
        log.warn('Could not register with the host:', error);
        return undefined;
    }
}

/** After the Solution Explorer switched to another solution: offer to load it in the C# language server too */
export async function offerLanguageServerSolution(solutionPath: string, projectPaths: readonly string[]): Promise<void> {
    if (csharpBackendKind() === 'host') {
        await loadInHost(solutionPath, projectPaths).catch(error => log.warn('Could not hand the solution to the host:', error));
        return;
    }
    try {
        const folders = (vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath);
        const extension = csharpExtensionInUse();
        await syncLanguageServerSolution(solutionPath, {
            csharpExtension: !!extension,
            useOmnisharp: vscode.workspace.getConfiguration('dotnet').get<boolean>('server.useOmnisharp', false),
            workspaceFolders: folders,
            solutionsInWorkspace: (await Promise.all(folders.map(folder => SolutionDiscovery.findSolutionFiles(folder, 6)))).flat(),
            configured: folder => readDefaultSolution(folder),
            ask: async name => {
                const load = t('Load');
                const answer = await vscode.window.showInformationMessage(
                    t('Load {0} in the C# language server too? This sets dotnet.defaultSolution in the workspace settings and restarts the server.', name),
                    load, t('Not Now'));
                return answer === load;
            },
            write: (folder, value) => writeDefaultSolution(folder, value),
            // The setting is what the server opens at its next start; a restart alone reopens the solution it had (#47)
            open: async solution => {
                if (extension?.isActive) {
                    await openInRunningServer(solution, projectPaths);
                } else {
                    loadedInServer().startsWith(projectPaths);
                }
            },
        });
    } catch (error) {
        log.warn('Could not hand the solution to the C# language server:', error);
    }
}

/**
 * Unload Project for the C# language server too, as in Visual Studio: while projects of the solution are unloaded the server opens a
 * solution filter of the others (`.vs/<solution>/<solution>.slnf`, with a `.gitignore` of `*` next to it); after the last reload the
 * setting goes back. The server restarts when what it should load changed.
 */
export async function applyUnloadedToLanguageServer(solutionPath: string, projectPaths: readonly string[]): Promise<void> {
    if (csharpBackendKind() === 'host') {
        await loadInHost(solutionPath, projectPaths).catch(error => log.warn('Could not hand the unloaded projects to the host:', error));
        return;
    }
    try {
        const extension = csharpExtensionInUse();
        if (!extension || vscode.workspace.getConfiguration('dotnet').get<boolean>('server.useOmnisharp', false)) {
            return;
        }
        const folder = (vscode.workspace.workspaceFolders ?? []).map(f => f.uri.fsPath).find(candidate => {
            const relative = path.relative(candidate, solutionPath);
            return !!relative && !relative.startsWith('..') && !path.isAbsolute(relative);
        });
        if (!folder) {
            return; // a temporary solution: the setting cannot name it
        }
        const unloaded = UnloadedProjects.list(solutionPath);
        const loaded = projectPaths.filter(project => !UnloadedProjects.isUnloaded(solutionPath, project));
        let filterChanged = false;
        if (unloaded.length > 0) {
            const filter = languageServerFilterPath(folder, solutionPath);
            const content = solutionFilterContent(solutionPath, loaded);
            const before = await fs.promises.readFile(filter, 'utf8').catch(() => '');
            if (before !== content) {
                await fs.promises.mkdir(path.dirname(filter), { recursive: true });
                await fs.promises.writeFile(path.join(path.dirname(filter), '.gitignore'), '*\n');
                await fs.promises.writeFile(filter, content);
                filterChanged = before !== '';
            }
        }
        const solutions = (await SolutionDiscovery.findSolutionFiles(folder, 6));
        const decision = unloadSetting({
            folder, solution: solutionPath, unloaded: unloaded.length,
            configured: readDefaultSolution(folder),
            severalSolutions: solutions.length > 1,
        });
        if (decision !== 'keep') {
            await writeDefaultSolution(folder, decision.value);
        }
        // The server opens the filter (or the solution again) now; the setting is what it opens when VS Code starts the next time
        if (decision !== 'keep' || filterChanged) {
            const target = unloaded.length > 0 ? languageServerFilterPath(folder, solutionPath) : solutionPath;
            if (extension.isActive) {
                await openInRunningServer(target, loaded);
            } else {
                // not started yet: it opens what the setting names now
                loadedInServer().startsWith(loaded);
            }
        }
    } catch (error) {
        log.warn('Could not hand the unloaded projects to the C# language server:', error);
    }
}
