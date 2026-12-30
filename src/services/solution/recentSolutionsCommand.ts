import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { t } from '../../core/i18n';
import { RecentEntry, RecentSolutions } from './recentSolutions';
import { whereItOpens } from './openWithoutFolder';
import { recordPendingOpen } from './pendingOpen';
import { pathKey } from '../project/items/projectItems';

interface Memento {
    get<T>(key: string): T | undefined;
    update(key: string, value: unknown): Thenable<void>;
}

/**
 * Opens a solution, solution filter or project of the recent list as Open Solution... does: in a folder of this window it opens in the
 * Solution Explorer; in another folder the window reopens on that folder (as VS Code's Open Recent does) and the Solution Explorer
 * opens the file there. `newWindow`: in a new window on the file's folder instead, this window stays as it is (a folder this window has
 * open opens here). A file that is gone:
 * asks to take it off the list (Visual Studio asks the same).
 */
export async function openRecent(file: string, globalState: Memento, { newWindow = false }: { newWindow?: boolean } = {}): Promise<void> {
    if (!fs.existsSync(file)) {
        const remove = t('Remove from List');
        const answer = await vscode.window.showWarningMessage(
            t('{0} no longer exists. Remove it from the list of recent projects and solutions?', file), { modal: true }, remove);
        if (answer === remove) {
            await RecentSolutions.remove(file);
        }
        return;
    }
    const here = () => vscode.commands.executeCommand('shinobi.solution.openInSolutionExplorer', vscode.Uri.file(file));
    if (!newWindow && vscode.workspace.getWorkspaceFolder(vscode.Uri.file(file))) {
        await here();
        return;
    }
    const { target, folder } = await whereItOpens(file);
    // A new window on a folder this window has open would only bring this window to the front (VS Code opens a folder once)
    if (newWindow && (vscode.workspace.workspaceFolders ?? []).some(open => pathKey(open.uri.fsPath) === pathKey(folder))) {
        await here();
        return;
    }
    await recordPendingOpen(globalState, folder, target);
    await vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(folder), newWindow ? { forceNewWindow: true } : { forceReuseWindow: true });
}

interface RecentItem extends vscode.QuickPickItem {
    readonly entry: RecentEntry;
}

/** The quick pick's rows: Pinned and Recent under their own headings (as Visual Studio's start window) when something is pinned */
export function recentItems(entries: readonly RecentEntry[], buttons: (entry: RecentEntry) => vscode.QuickInputButton[]): (RecentItem | vscode.QuickPickItem)[] {
    const row = (entry: RecentEntry): RecentItem => ({ label: path.basename(entry.file), description: path.dirname(entry.file), entry, buttons: buttons(entry) });
    const pinned = entries.filter(entry => entry.pinned);
    if (pinned.length === 0) {
        return entries.map(row);
    }
    const separator = (label: string): vscode.QuickPickItem => ({ label, kind: vscode.QuickPickItemKind.Separator });
    return [separator(t('Pinned')), ...pinned.map(row), separator(t('Recent')), ...entries.filter(entry => !entry.pinned).map(row)];
}

/**
 * Visual Studio's File > Recent Projects and Solutions: the list, pinned ones first, then newest first; picking one opens it. Each row's
 * buttons: Pin to Top / Unpin, Open in New Window, Remove from List.
 */
export async function pickRecentSolution(globalState: Memento): Promise<void> {
    if (RecentSolutions.entries().length === 0) {
        void vscode.window.showInformationMessage(t('No recent projects or solutions yet: the solutions, solution filters and projects you open are listed here.'));
        return;
    }
    const pin: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('pin'), tooltip: t('Pin to Top') };
    const unpin: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('pinned'), tooltip: t('Unpin') };
    const newWindow: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('empty-window'), tooltip: t('Open in New Window') };
    const remove: vscode.QuickInputButton = { iconPath: new vscode.ThemeIcon('close'), tooltip: t('Remove from List') };
    const buttons = (entry: RecentEntry) => [entry.pinned ? unpin : pin, newWindow, remove];
    const pick = vscode.window.createQuickPick<RecentItem | vscode.QuickPickItem>();
    pick.title = t('Recent Projects and Solutions');
    pick.placeholder = t('Pick a solution or project to open');
    pick.matchOnDescription = true;
    pick.items = recentItems(RecentSolutions.entries(), buttons);
    const isRecent = (item: RecentItem | vscode.QuickPickItem | undefined): item is RecentItem => !!item && 'entry' in item;
    const picked = await new Promise<{ item: RecentItem; newWindow: boolean } | undefined>(resolve => {
        pick.onDidTriggerItemButton(event => {
            if (!isRecent(event.item)) {
                return;
            }
            const { entry } = event.item;
            if (event.button === newWindow) {
                resolve({ item: event.item, newWindow: true });
                pick.hide();
                return;
            }
            const change = event.button === remove ? RecentSolutions.remove(entry.file) : RecentSolutions.setPinned(entry.file, event.button === pin);
            void change.then(() => {
                pick.items = recentItems(RecentSolutions.entries(), buttons);
                if (pick.items.length === 0) {
                    pick.hide();
                }
            });
        });
        pick.onDidAccept(() => {
            const [item] = pick.selectedItems;
            resolve(isRecent(item) ? { item, newWindow: false } : undefined);
            pick.hide();
        });
        pick.onDidHide(() => {
            resolve(undefined);
            pick.dispose();
        });
        pick.show();
    });
    if (picked) {
        await openRecent(picked.item.entry.file, globalState, { newWindow: picked.newWindow });
    }
}
