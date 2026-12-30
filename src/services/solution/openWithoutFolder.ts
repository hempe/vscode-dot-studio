import * as vscode from 'vscode';
import * as path from 'path';
import { sln } from '../../core/utils';
import { t } from '../../core/i18n';
import { Settings } from '../shared/settings';
import { PROJECT_FILE } from './tempSolution';
import { solutionForProject } from './solutionForProject';
import { isSolutionFilter } from './solutionFilter';
import { folderToOpen } from './openInSolutionExplorer';
import { recordPendingOpen } from './pendingOpen';
import { workspaceHasDotnetFiles } from './dotnetWorkspace';
import { SolutionService } from './solutionService';

interface Memento {
    get<T>(key: string): T | undefined;
    update(key: string, value: unknown): Thenable<void>;
}

/** A solution, solution filter or project file: what opens the solution of its folder when it is opened without a folder */
function opensSolution(fsPath: string): boolean {
    return !!sln(fsPath) || isSolutionFilter(fsPath) || PROJECT_FILE.test(fsPath);
}

/** What opens for the file, and in which folder */
export async function whereItOpens(fsPath: string): Promise<{ target: string; folder: string }> {
    // A project of a solution in its folder or the one above opens with that solution, in the solution's folder (Visual Studio's search)
    const target = (PROJECT_FILE.test(fsPath) ? await solutionForProject(fsPath) : undefined) ?? fsPath;
    // A solution filter: the folder that also holds its solution
    return { target, folder: await folderToOpen(target) };
}

/** The open solution as `placeToOpen` needs it: its file and whether a file is one of its projects */
export interface OpenSolution {
    readonly solutionPath: string;
    has(projectPath: string): boolean;
}

/**
 * Where a solution or project file opened in VS Code (a double-click, `code App.sln`: VS Code puts the file as an editor into the window
 * that was active last) opens its solution. `folder` and `target` are what `whereItOpens` says. Visual Studio opens a new instance per
 * solution (#136): a window with a folder opens a new window on the file's folder (`newWindow`) and keeps its own; an empty window reopens
 * on it (`thisWindow`, #103). Nothing (`none`, the file stays text) for a file in one of the window's folders (a click in VS Code's Explorer
 * to edit it; Open in Solution Explorer switches the solution there), a target in the window's folder, the open solution and its projects
 * (Edit Project File of a project outside the folder).
 */
export function placeToOpen(input: {
    workspaceFolders: readonly string[];
    file: string;
    folder: string;
    target: string;
    activeSolution?: OpenSolution;
}, platform: NodeJS.Platform = process.platform): 'thisWindow' | 'newWindow' | 'none' {
    if (input.workspaceFolders.length === 0) {
        return 'thisWindow';
    }
    // The path rules of the given platform, not the host's (path.relative compares case-insensitively on a Windows host)
    const paths = platform === 'win32' ? path.win32 : path.posix;
    const key = (file: string) => {
        const normalized = paths.resolve(file);
        return platform === 'win32' || platform === 'darwin' ? normalized.toLowerCase() : normalized;
    };
    const inside = (file: string, folder: string) => {
        const relative = paths.relative(key(folder), key(file));
        return relative === '' || (relative !== '..' && !relative.startsWith(`..${paths.sep}`) && !paths.isAbsolute(relative));
    };
    const active = input.activeSolution;
    if (input.workspaceFolders.some(folder => inside(input.file, folder) || key(folder) === key(input.folder))
        || (active && (key(active.solutionPath) === key(input.target) || active.has(input.file)))) {
        return 'none';
    }
    return 'newWindow';
}

/** The open solution of this window, for `placeToOpen` */
function activeSolution(): OpenSolution | undefined {
    const solution = SolutionService.getActiveSolution();
    if (!solution) {
        return undefined;
    }
    const projects = new Set([...solution.projects.keys()].map(file => path.resolve(file)));
    return { solutionPath: solution.solutionPath, has: file => projects.has(path.resolve(file)) };
}

/**
 * A solution or project file opened in a window with a folder: a new window on the file's folder opens that solution (`recordPendingOpen`,
 * read by the new window's discovery), and this window stays as it was: the text tab VS Code opened for the file is closed (#136)
 */
async function openInNewWindow(globalState: Memento, fsPath: string, workspaceFolders: readonly string[]): Promise<boolean> {
    const { target, folder } = await whereItOpens(fsPath);
    if (placeToOpen({ workspaceFolders, file: fsPath, folder, target, activeSolution: activeSolution() }) !== 'newWindow') {
        return false;
    }
    await recordPendingOpen(globalState, folder, target);
    const tabs = vscode.window.tabGroups.all.flatMap(group => group.tabs)
        .filter(tab => !tab.isDirty && (tab.input as { uri?: vscode.Uri } | undefined)?.uri?.fsPath === fsPath);
    if (tabs.length > 0) {
        await vscode.window.tabGroups.close(tabs);
    }
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(folder), { forceNewWindow: true });
    return true;
}

/** Files whose reopen was declined (unsaved editors): not asked again each time their editor comes back */
const declined = new Set<string>();
/** A reopen under way (the question open, the folder opening): one at a time */
let reopening = false;

/**
 * A solution or project file opened with no folder (a double-click in the file manager, `code App.slnx`, File > Open File...): the window
 * reopens on the file's folder (same window), where the Solution Explorer opens that solution, also when the folder has several (#103).
 * A project opens with the solution in its folder or the one above that lists it, else as a temporary solution (Visual Studio does the
 * same). With unsaved editors it asks first (reopening closes them). In a window with another folder or solution a new window opens on
 * it instead, as Visual Studio opens a new instance (#136, see `placeToOpen`). Not with `shinobi.solution.openFolderOfFile` off (the file
 * stays open as text). `explicit`: asked for (the button of `explainNoFolder`), which the setting and an earlier No don't stop. True when
 * the window reopens or a new one opens.
 */
export async function openFileWithoutFolder(
    globalState: Memento,
    file: { scheme: string; fsPath: string } | undefined = vscode.window.activeTextEditor?.document.uri,
    explicit = false,
): Promise<boolean> {
    if (file?.scheme !== 'file' || !opensSolution(file.fsPath) || reopening) {
        return false;
    }
    if (!explicit && (!Settings.openFolderOfFile() || declined.has(file.fsPath))) {
        return false;
    }
    reopening = true;
    try {
        const workspaceFolders = (vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri.fsPath);
        if (workspaceFolders.length > 0) {
            return await openInNewWindow(globalState, file.fsPath, workspaceFolders);
        }
        // The editors with unsaved changes (their tabs; not every text document: hidden ones such as output channels count as dirty)
        if (vscode.window.tabGroups.all.some(group => group.tabs.some(tab => tab.isDirty))) {
            const open = t('Open Folder');
            const answer = await vscode.window.showWarningMessage(
                t('Opening {0} reopens this window on its folder, which closes the files with unsaved changes. Open the folder?', path.basename(file.fsPath)),
                { modal: true }, open);
            if (answer !== open) {
                declined.add(file.fsPath);
                return false;
            }
        }
        const { target, folder } = await whereItOpens(file.fsPath);
        await recordPendingOpen(globalState, folder, target);
        await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(folder), { forceReuseWindow: true });
        return true;
    } finally {
        reopening = false;
    }
}

/** At the activation: the file that activated the extension, and each solution file opened later (in a window with a folder: a new window) */
export function registerOpenWithoutFolder(context: Pick<vscode.ExtensionContext, 'globalState' | 'subscriptions'>): void {
    void openFileWithoutFolder(context.globalState);
    context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(editor => {
        if (editor) {
            void openFileWithoutFolder(context.globalState, editor.document.uri);
        }
    }));
}

/**
 * The Error List and the Solution Explorer need a folder (the Error List's view is hidden without one, focusing it did nothing): says so,
 * with a button that opens the folder of the solution or project file in the editor, else Open Folder.... False with a folder open.
 */
export async function explainNoFolder(view: 'errorList' | 'solutionExplorer', globalState: Memento): Promise<boolean> {
    if (vscode.workspace.workspaceFolders?.length) {
        return false;
    }
    const file = vscode.window.activeTextEditor?.document.uri;
    const own = file?.scheme === 'file' && opensSolution(file.fsPath) ? file : undefined;
    const openOwn = own ? t('Open {0}', path.basename((await whereItOpens(own.fsPath)).folder)) : undefined;
    const openAny = t('Open Folder...');
    const message = view === 'errorList'
        ? t('The Error List needs a folder: open the folder of your solution or project.')
        : t('The Solution Explorer needs a folder: open the folder of your solution or project.');
    const answer = await vscode.window.showInformationMessage(message, ...(openOwn ? [openOwn] : [openAny]));
    if (own && answer === openOwn) {
        await openFileWithoutFolder(globalState, own, true);
    } else if (answer === openAny) {
        await vscode.commands.executeCommand('workbench.action.files.openFolder');
    }
    return true;
}

/**
 * The Error List in a folder without a solution or project file: its view is hidden there (`shinobi.workspaceHasDotnetFiles`) and
 * focusing it did nothing, so it says why, with Open Folder.... False with a solution or project in the folders, or without a folder
 * (`explainNoFolder` says that).
 */
export async function explainNoDotnetFiles(): Promise<boolean> {
    const folders = vscode.workspace.workspaceFolders;
    if (!folders?.length || await workspaceHasDotnetFiles(folders.map(folder => folder.uri.fsPath))) {
        return false;
    }
    const openAny = t('Open Folder...');
    const answer = await vscode.window.showInformationMessage(
        t('The Error List shows the errors of a .NET solution or project, and this folder has no solution or project file. Open the folder of your solution or project.'),
        openAny);
    if (answer === openAny) {
        await vscode.commands.executeCommand('workbench.action.files.openFolder');
    }
    return true;
}
