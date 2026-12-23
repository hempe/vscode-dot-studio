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

interface Memento {
    get<T>(key: string): T | undefined;
    update(key: string, value: unknown): Thenable<void>;
}

/** A solution, solution filter or project file: what opens the solution of its folder when it is opened without a folder */
function opensSolution(fsPath: string): boolean {
    return !!sln(fsPath) || isSolutionFilter(fsPath) || PROJECT_FILE.test(fsPath);
}

/** What opens for the file, and in which folder */
async function whereItOpens(fsPath: string): Promise<{ target: string; folder: string }> {
    // A project of a solution in its folder or the one above opens with that solution, in the solution's folder (Visual Studio's search)
    const target = (PROJECT_FILE.test(fsPath) ? await solutionForProject(fsPath) : undefined) ?? fsPath;
    // A solution filter: the folder that also holds its solution
    return { target, folder: await folderToOpen(target) };
}

/** Files whose reopen was declined (unsaved editors): not asked again each time their editor comes back */
const declined = new Set<string>();
/** A reopen under way (the question open, the folder opening): one at a time */
let reopening = false;

/**
 * A solution or project file opened with no folder (a double-click in the file manager, `code App.slnx`, File > Open File...): the window
 * reopens on the file's folder (same window), where the Solution Explorer opens that solution, also when the folder has several (#103).
 * A project opens with the solution in its folder or the one above that lists it, else as a temporary solution (Visual Studio does the
 * same). With unsaved editors it asks first (reopening closes them). Not with a folder open (there Open in Solution Explorer switches
 * the solution) nor with `shinobi.solution.openFolderOfFile` off (the file stays open as text). `explicit`: asked for (the button of
 * `explainNoFolder`), which the setting and an earlier No don't stop. True when the window reopens.
 */
export async function openFileWithoutFolder(
    globalState: Memento,
    file: { scheme: string; fsPath: string } | undefined = vscode.window.activeTextEditor?.document.uri,
    explicit = false,
): Promise<boolean> {
    if (vscode.workspace.workspaceFolders?.length || file?.scheme !== 'file' || !opensSolution(file.fsPath) || reopening) {
        return false;
    }
    if (!explicit && (!Settings.openFolderOfFile() || declined.has(file.fsPath))) {
        return false;
    }
    reopening = true;
    try {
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

/** At the activation: the file that activated the extension, and each solution file opened later while the window has no folder */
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
