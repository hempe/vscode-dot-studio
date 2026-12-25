import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { errorReason } from '../../core/errorReason';
import { resxErrorReason } from '../../services/resx/resxErrors';
import {
    addEntryEdits, emptyCultureFile, isCultureName, parseResx, removeEntryEdits, renameEntryEdits, resxGroup, resxRows,
    setCommentEdits, setValueEdits, validateResxName, type ResxFile, type ResxTextEdit,
} from '../../services/resx/resxDocument';
import type { ResxMessage, ResxRequest, ResxState } from '../../types/resx';
import { resxRequests } from '../../types/resx';
import { receive } from '../../types/messageSchema';
import { PanelWebview } from './views/PanelWebview';
import { assertNever } from '../../core/assertNever';

const log = logger('ResxEditorProvider');

/**
 * The resource editor of `.resx` files, like Visual Studio's Resource Explorer: one table of name, neutral value, a column per
 * culture file (`Strings.de.resx` beside `Strings.resx`) and comment. A custom text editor: every change is an edit of the
 * files' text (WorkspaceEdit), so undo, the dirty state, save and an XML editor on the same file work as for any text.
 * Culture files changed here are saved with the file the editor was opened on, and reverted with it (#106): VS Code knows only
 * that file's document as the tab's, so every change of another file of the group touches it too (its own text again).
 */
export class ResxEditorProvider implements vscode.CustomTextEditorProvider {
    public static readonly viewType = 'shinobi.resxEditor';

    constructor(private readonly extensionUri: vscode.Uri) { }

    resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
        panel.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, 'out', 'webview')] };
        panel.webview.html = PanelWebview.getHtmlForWebview(this.extensionUri, panel.webview, path.basename(document.uri.fsPath), 'resx-view');
        const session = new ResxEditorSession(document, panel);
        panel.onDidDispose(() => session.dispose());
    }
}

/** How long a revert of the opened file waits for a save: VS Code reports a saved file clean first, then the save */
const REVERT_WAIT_MS = 300;

class ResxEditorSession {
    private readonly folder: string;
    private neutralPath = '';
    private cultures: Array<{ culture: string; path: string }> = [];
    /** Files of the group other than the opened one that this editor changed (saved with the opened file) */
    private readonly edited = new Set<string>();
    /** The table's: the webview and the folder */
    private readonly subscriptions: vscode.Disposable[] = [];
    /** The documents': they outlive the tab while culture files changed here wait for the opened file's save or revert */
    private readonly documentSubscriptions: vscode.Disposable[] = [];
    private refreshTimer?: ReturnType<typeof setTimeout>;
    private revertTimer?: ReturnType<typeof setTimeout>;
    /** Saves of the opened file so far: a revert check that sees one more knows it was a save */
    private saves = 0;
    private disposed = false;
    /** Requests run one after another: each edit is computed from the text the one before left */
    private queue: Promise<void> = Promise.resolve();

    constructor(private readonly document: vscode.TextDocument, private readonly panel: vscode.WebviewPanel) {
        this.folder = path.dirname(document.uri.fsPath);
        this.regroup();
        const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(this.folder, '*.resx'));
        this.subscriptions.push(
            watcher,
            watcher.onDidCreate(() => this.regroupAndRefresh()),
            watcher.onDidDelete(() => this.regroupAndRefresh()),
            panel.webview.onDidReceiveMessage(receive(resxRequests, problem => log.warn(problem), (request: ResxRequest) => {
                this.queue = this.queue.then(() => this.handle(request)).catch(error => {
                    log.error(`${request.type} failed:`, error);
                    void this.post({ type: 'refused', message: resxErrorReason(error) });
                });
            })),
        );
        this.documentSubscriptions.push(
            vscode.workspace.onDidChangeTextDocument(event => {
                // The opened file turned clean: saved (its save event follows), or reverted (Revert File, Don't Save on close)
                if (event.document === this.document && !event.document.isDirty && this.edited.size > 0) {
                    this.scheduleRevertCheck();
                }
                if (this.isGroupFile(event.document.uri)) {
                    // Ctrl+Z / Ctrl+Y in this editor undoes its WorkspaceEdits in every file of the group, also after a save emptied
                    // `edited`: a culture file that changes while no tab shows it is saved with the opened file (else it stayed dirty, unseen);
                    // one open in its own tab is saved there. Not by isDirty: VS Code reports the text change first (still clean) and the
                    // dirty state in a second event without changes; only dirty files are saved and listed
                    if (event.document !== this.document && event.contentChanges.length > 0 && !this.inTab(event.document.uri)) {
                        this.edited.add(event.document.uri.toString());
                    }
                    this.scheduleRefresh();
                }
            }),
            // VS Code opens a text file that stays dirty without an editor in a background tab of its own, in the default editor of
            // .resx: this one (#158). A culture file changed here is saved with the opened file and needs no tab, as in Visual Studio's
            // resource editor; the tab, opened but not shown yet, is not dirty and closes without a question
            vscode.window.tabGroups.onDidChangeTabs(event => {
                for (const tab of event.opened) {
                    if (!tab.isActive && tab.input instanceof vscode.TabInputCustom && tab.input.viewType === ResxEditorProvider.viewType
                        && this.edited.has(tab.input.uri.toString())) {
                        void Promise.resolve(vscode.window.tabGroups.close(tab, true)).catch(error => log.error('Closing the tab of a culture file failed:', error));
                    }
                }
            }),
            vscode.workspace.onDidSaveTextDocument(saved => {
                if (saved.uri.toString() === this.document.uri.toString()) {
                    this.saves++;
                    void this.saveEdited();
                } else if (this.isGroupFile(saved.uri)) {
                    this.scheduleRefresh();
                }
            }),
        );
    }

    /**
     * The tab closed. Culture files changed here and not saved yet stay with the opened file: saved with its save (Save in the
     * close question, or later in another editor of it), reverted when it turned clean without one (Don't Save)
     */
    dispose(): void {
        this.disposed = true;
        if (this.refreshTimer) {
            clearTimeout(this.refreshTimer);
        }
        this.subscriptions.forEach(subscription => subscription.dispose());
        if (this.edited.size === 0) {
            this.finish();
        } else if (!this.document.isDirty) {
            this.scheduleRevertCheck();
        }
    }

    /** Stops following the documents (the tab is closed and nothing waits for the opened file any more) */
    private finish(): void {
        if (this.revertTimer) {
            clearTimeout(this.revertTimer);
        }
        this.documentSubscriptions.forEach(subscription => subscription.dispose());
    }

    private post(message: ResxMessage): Thenable<boolean> {
        return this.disposed ? Promise.resolve(false) : this.panel.webview.postMessage(message);
    }

    /** The opened file turned clean: unless its save follows, it was reverted, and the culture files changed with it are reverted too */
    private scheduleRevertCheck(): void {
        if (this.revertTimer) {
            clearTimeout(this.revertTimer);
        }
        const saves = this.saves;
        this.revertTimer = setTimeout(() => {
            this.revertTimer = undefined;
            if (this.saves === saves && !this.document.isDirty) {
                this.queue = this.queue.then(() => this.revertEdited()).catch(error => log.error('Reverting the culture files failed:', error));
            }
        }, REVERT_WAIT_MS);
    }

    /** Puts the culture files changed here back to what is on disk (no API reverts a document without an editor: their text, then a save) */
    private async revertEdited(): Promise<void> {
        for (const uri of [...this.edited]) {
            const document = vscode.workspace.textDocuments.find(open => open.uri.toString() === uri);
            // One shown in its own tab is that tab's to revert
            if (document?.isDirty && !this.inTab(document.uri)) {
                const onDisk = Buffer.from(await vscode.workspace.fs.readFile(document.uri)).toString('utf8').replace(/^\uFEFF/, '');
                const edit = new vscode.WorkspaceEdit();
                edit.replace(document.uri, new vscode.Range(document.positionAt(0), document.positionAt(document.getText().length)), onDisk);
                if (await vscode.workspace.applyEdit(edit)) {
                    await document.save();
                }
            }
            this.edited.delete(uri);
        }
        this.afterEdited();
    }

    /** After a save or revert of the culture files: the table shows it, or, with the tab closed, the session ends once none waits */
    private afterEdited(): void {
        if (!this.disposed) {
            this.scheduleRefresh();
        } else if (this.edited.size === 0) {
            this.finish();
        }
    }

    private regroup(): void {
        let siblings: string[] = [];
        try {
            siblings = fs.readdirSync(this.folder);
        } catch {
            // The folder is gone: only the opened file
        }
        const group = resxGroup(path.basename(this.document.uri.fsPath), siblings);
        this.neutralPath = path.join(this.folder, group.neutral);
        this.cultures = group.cultures.map(({ culture, file }) => ({ culture, path: path.join(this.folder, file) }));
    }

    private regroupAndRefresh(): void {
        this.regroup();
        this.scheduleRefresh();
    }

    private isGroupFile(uri: vscode.Uri): boolean {
        return uri.scheme === this.document.uri.scheme && [this.neutralPath, ...this.cultures.map(culture => culture.path)].some(file => samePath(file, uri.fsPath));
    }

    /** Whether a tab shows the file as text (then its own save covers it) */
    private inTab(uri: vscode.Uri): boolean {
        return vscode.window.tabGroups.all.some(group => group.tabs.some(tab => tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === uri.toString()));
    }

    private scheduleRefresh(): void {
        if (this.refreshTimer) {
            clearTimeout(this.refreshTimer);
        }
        this.refreshTimer = setTimeout(() => {
            this.refreshTimer = undefined;
            void this.postState();
        }, 50);
    }

    /** The open document of a file of the group (the opened one is `document` itself) */
    private async documentOf(file: string): Promise<vscode.TextDocument> {
        if (samePath(file, this.document.uri.fsPath)) {
            return this.document;
        }
        return vscode.workspace.openTextDocument(this.document.uri.with({ path: vscode.Uri.file(file).path }));
    }

    private async read(): Promise<{ neutral: { document: vscode.TextDocument; file: ResxFile }; cultures: Array<{ culture: string; document: vscode.TextDocument; file: ResxFile }> }> {
        const parse = (document: vscode.TextDocument) => {
            try {
                return parseResx(document.getText());
            } catch (error) {
                throw new Error(t('{0} could not be read: {1}', path.basename(document.uri.fsPath), resxErrorReason(error)));
            }
        };
        const neutralDocument = await this.documentOf(this.neutralPath);
        const cultures = await Promise.all(this.cultures.map(async ({ culture, path: file }) => {
            const document = await this.documentOf(file);
            return { culture, document, file: parse(document) };
        }));
        return { neutral: { document: neutralDocument, file: parse(neutralDocument) }, cultures };
    }

    private async postState(): Promise<void> {
        const base = path.basename(this.neutralPath).replace(/\.resx$/i, '');
        let designer: string | undefined;
        try {
            designer = fs.readdirSync(this.folder).find(file => file.toLowerCase() === `${base}.designer.cs`.toLowerCase());
        } catch {
            // The folder is gone (deleted or renamed): no designer file, the open documents still show
        }
        const state: ResxState = {
            neutral: path.basename(this.neutralPath),
            opened: path.basename(this.document.uri.fsPath),
            cultures: this.cultures.map(culture => culture.culture),
            rows: [],
            unsaved: [],
            designer,
        };
        try {
            const { neutral, cultures } = await this.read();
            state.rows = resxRows(neutral.file, cultures);
            state.unsaved = [neutral, ...cultures]
                .filter(({ document }) => document !== this.document && document.isDirty && this.edited.has(document.uri.toString()))
                .map(({ document }) => path.basename(document.uri.fsPath));
        } catch (error) {
            state.error = errorReason(error);
        }
        await this.post({ type: 'state', state });
    }

    /** Saves the other files of the group this editor changed (with the opened file, as one save) */
    private async saveEdited(): Promise<void> {
        for (const uri of [...this.edited]) {
            const document = vscode.workspace.textDocuments.find(open => open.uri.toString() === uri);
            // A file whose save failed (read-only: VS Code says so and offers Overwrite) stays listed and is saved again next time
            if (!document?.isDirty || await document.save()) {
                this.edited.delete(uri);
            }
        }
        if (this.disposed) {
            this.afterEdited();
        } else {
            await this.postState();
        }
    }

    /** The edits as one WorkspaceEdit (one undo step, also across files) */
    private async apply(changes: Array<{ document: vscode.TextDocument; edits: ResxTextEdit[] }>): Promise<void> {
        const edit = new vscode.WorkspaceEdit();
        for (const { document, edits } of changes) {
            for (const change of edits) {
                edit.replace(document.uri, new vscode.Range(document.positionAt(change.start), document.positionAt(change.end)), change.text);
            }
            if (edits.length && document !== this.document) {
                this.edited.add(document.uri.toString());
            }
        }
        // A change of other files only touches the opened file too, with its own text: VS Code marks the tab dirty, asks when it
        // closes, and Undo / Redo in the tab undo the whole WorkspaceEdit, the culture files with it (#106)
        if (edit.size && !changes.some(({ document, edits }) => document === this.document && edits.length > 0)) {
            const text = this.document.getText();
            // One character that is not part of a line break (\r\n is one position)
            const at = text.search(/[^\r\n]/);
            if (at >= 0) {
                edit.replace(this.document.uri, new vscode.Range(this.document.positionAt(at), this.document.positionAt(at + 1)), text[at]);
            }
        }
        if (edit.size && !await vscode.workspace.applyEdit(edit)) {
            throw new Error(t('The change could not be made: the file is read-only or was changed meanwhile.'));
        }
    }

    private refuse(message: string): void {
        void this.post({ type: 'refused', message });
    }

    private nameProblem(name: string, names: string[], current?: string): string | undefined {
        switch (validateResxName(name, names, current)) {
            case 'empty':
                return t('A resource needs a name.');
            case 'duplicate':
                return t('There is already a resource named {0}.', name.trim());
            default:
                return undefined;
        }
    }

    private async handle(request: ResxRequest): Promise<void> {
        if (request.type === 'ready') {
            await this.postState();
            return;
        }
        if (request.type === 'openXml') {
            await vscode.commands.executeCommand('vscode.openWith', this.document.uri, 'default');
            return;
        }
        if (request.type === 'addCulture') {
            await this.addCulture();
            return;
        }
        const { neutral, cultures } = await this.read();
        const all = [neutral, ...cultures];
        const names = resxRows(neutral.file, cultures).map(row => row.name);
        const entryIn = (file: ResxFile, name: string) => file.entries.find(entry => entry.name === name);
        switch (request.type) {
            case 'setValue': {
                const target = request.culture ? cultures.find(culture => culture.culture === request.culture) : neutral;
                if (!target) {
                    return this.refuse(t('There is no file for the culture {0}.', request.culture));
                }
                const entry = entryIn(target.file, request.name);
                const text = target.document.getText();
                if (entry?.readOnly) {
                    return this.refuse(t('{0} is not a string resource; change it in the XML.', request.name));
                }
                let edits: ResxTextEdit[];
                if (!entry) {
                    edits = request.value ? addEntryEdits(text, { name: request.name, value: request.value }) : [];
                } else if (!request.value && request.culture) {
                    // An empty translation is a missing one: the culture file loses the entry and the neutral value is used
                    edits = removeEntryEdits(text, request.name);
                } else {
                    edits = setValueEdits(text, request.name, request.value);
                }
                await this.apply([{ document: target.document, edits }]);
                break;
            }
            case 'setComment': {
                const entry = entryIn(neutral.file, request.name);
                const text = neutral.document.getText();
                if (entry?.readOnly) {
                    return this.refuse(t('{0} is not a string resource; change it in the XML.', request.name));
                }
                const edits = entry
                    ? setCommentEdits(text, request.name, request.comment)
                    : request.comment ? addEntryEdits(text, { name: request.name, value: '', comment: request.comment }) : [];
                await this.apply([{ document: neutral.document, edits }]);
                break;
            }
            case 'add': {
                const problem = this.nameProblem(request.name, names);
                if (problem) {
                    return this.refuse(problem);
                }
                await this.apply([{ document: neutral.document, edits: addEntryEdits(neutral.document.getText(), { name: request.name.trim(), value: request.value, comment: request.comment }) }]);
                break;
            }
            case 'rename': {
                const newName = request.newName.trim();
                if (newName === request.name) {
                    return;
                }
                const problem = this.nameProblem(newName, names, request.name);
                if (problem) {
                    return this.refuse(problem);
                }
                await this.apply(all.map(({ document }) => ({ document, edits: renameEntryEdits(document.getText(), request.name, newName) })));
                break;
            }
            case 'remove':
                await this.apply(all.map(({ document }) => ({ document, edits: removeEntryEdits(document.getText(), request.name) })));
                break;
            default:
                // The contract allows no other type (types/messageSchema.ts dropped it); a new type without its case does not compile
                assertNever(request, unknown => log.warn('Unknown message type:', (unknown as { type?: unknown })?.type));
        }
        await this.postState();
    }

    /** A new culture file `X.<culture>.resx`: the neutral file's header without its entries */
    private async addCulture(): Promise<void> {
        const base = path.basename(this.neutralPath).replace(/\.resx$/i, '');
        const culture = await vscode.window.showInputBox({
            title: t('Add Language'),
            prompt: t('Culture name of the new file {0}.<culture>.resx (de, de-CH, fr, zh-Hans)', base),
            validateInput: value => {
                const name = value.trim();
                if (!isCultureName(name)) {
                    return t('{0} is not a culture name.', name);
                }
                return this.cultures.some(existing => existing.culture.toLowerCase() === name.toLowerCase()) ? t('{0} already exists.', `${base}.${name}.resx`) : undefined;
            },
        });
        if (!culture) {
            return;
        }
        const file = path.join(this.folder, `${base}.${culture.trim()}.resx`);
        const neutral = await this.documentOf(this.neutralPath);
        await vscode.workspace.fs.writeFile(vscode.Uri.file(file), Buffer.from(emptyCultureFile(neutral.getText()), 'utf8'));
        this.regroup();
        await this.postState();
    }
}

function samePath(a: string, b: string): boolean {
    const normalize = (file: string) => path.normalize(file);
    return process.platform === 'win32' || process.platform === 'darwin'
        ? normalize(a).toLowerCase() === normalize(b).toLowerCase()
        : normalize(a) === normalize(b);
}

