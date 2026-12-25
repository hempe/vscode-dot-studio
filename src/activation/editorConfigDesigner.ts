import * as vscode from 'vscode';
import * as path from 'path';
import { logger } from '../core/logger';

const log = logger('EditorConfigDesigner');

/** The EditorConfig designer's view type (package.json: priority "option", so VS Code never picks it on its own) */
export const EDITORCONFIG_EDITOR_VIEW_TYPE = 'shinobi.editorConfigEditor';
export const OPEN_IN_DESIGNER_SETTING = 'editorConfig.openInDesigner';

/** What the decision needs of a tab: its kind, file and group */
export interface TabFacts {
    kind: 'text' | 'designer' | 'other';
    /** The file's URI as a string ('' for other tabs) */
    uri: string;
    scheme: string;
    fileName: string;
}

/**
 * The text tabs of `.editorconfig` files that are to show in the designer, as Visual Studio opens a .NET solution's `.editorconfig`:
 * a file (scheme `file`, not a diff, not a git: or other view of it) opened in a text tab, unless the user chose the text for it.
 * A text tab of a file the designer shows (now, or closed in the same change: Reopen Editor With... > Text Editor, or the designer's
 * Open in Text Editor) is that choice; it is kept in `textChosen` for the rest of the session.
 */
export function tabsForDesigner(opened: readonly TabFacts[], closed: readonly TabFacts[], all: readonly TabFacts[], textChosen: Set<string>): TabFacts[] {
    const designerOf = (uri: string) => [...all, ...closed].some(tab => tab.kind === 'designer' && tab.uri === uri);
    const result: TabFacts[] = [];
    for (const tab of opened) {
        if (tab.kind !== 'text' || tab.scheme !== 'file' || tab.fileName.toLowerCase() !== '.editorconfig') {
            continue;
        }
        if (designerOf(tab.uri)) {
            textChosen.add(tab.uri);
        } else if (!textChosen.has(tab.uri)) {
            result.push(tab);
        }
    }
    return result;
}

function factsOf(tab: vscode.Tab): TabFacts {
    const input = tab.input;
    if (input instanceof vscode.TabInputText) {
        return { kind: 'text', uri: input.uri.toString(), scheme: input.uri.scheme, fileName: path.basename(input.uri.path) };
    }
    if (input instanceof vscode.TabInputCustom && input.viewType === EDITORCONFIG_EDITOR_VIEW_TYPE) {
        return { kind: 'designer', uri: input.uri.toString(), scheme: input.uri.scheme, fileName: path.basename(input.uri.path) };
    }
    return { kind: 'other', uri: '', scheme: '', fileName: '' };
}

/**
 * In a .NET workspace (the extension is only active there) an `.editorconfig` opened as text opens in the designer instead, in the same
 * group and preview state (`shinobi.editorConfig.openInDesigner`). The designer is no default editor of `.editorconfig` files: that
 * would start the extension in every folder with one, and show C# tabs for a JavaScript project.
 */
export function registerEditorConfigDesigner(context: vscode.ExtensionContext): void {
    const textChosen = new Set<string>();
    // Designer tabs closed a moment ago: Reopen Editor With... may close the designer and open the text in two changes
    const recentlyClosed = new Map<string, { facts: TabFacts; at: number }>();
    context.subscriptions.push(vscode.window.tabGroups.onDidChangeTabs(event => {
        const now = Date.now();
        for (const facts of event.closed.map(factsOf).filter(closed => closed.kind === 'designer')) {
            recentlyClosed.set(facts.uri, { facts, at: now });
        }
        for (const [uri, { at }] of recentlyClosed) {
            if (now - at > 2000) {
                recentlyClosed.delete(uri);
            }
        }
        if (!vscode.workspace.getConfiguration('shinobi').get<boolean>(OPEN_IN_DESIGNER_SETTING, true)) {
            return;
        }
        const all = vscode.window.tabGroups.all.flatMap(group => group.tabs);
        const facts = new Map(event.opened.map(tab => [factsOf(tab), tab] as const));
        const closed = [...recentlyClosed.values()].map(entry => entry.facts);
        for (const chosen of tabsForDesigner([...facts.keys()], closed, all.map(factsOf), textChosen)) {
            const tab = facts.get(chosen);
            if (!tab || tab.isDirty) {
                continue;
            }
            const uri = (tab.input as vscode.TabInputText).uri;
            void (async () => {
                await vscode.commands.executeCommand('vscode.openWith', uri, EDITORCONFIG_EDITOR_VIEW_TYPE, { viewColumn: tab.group.viewColumn, preview: tab.isPreview, preserveFocus: !tab.isActive });
                await vscode.window.tabGroups.close(tab, true);
            })().catch(error => log.error('Opening .editorconfig in the designer failed:', error));
        }
    }));
}
