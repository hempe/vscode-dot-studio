const mockListeners: { onDidDelete?: () => void; onDidSave?: (document: unknown) => void; onDidChange?: (event: unknown) => void; onDidChangeTabs?: (event: unknown) => void } = {};
const mockClosedTabs: unknown[] = [];
const mockWorkspace: { tabs: unknown[]; textDocuments: unknown[]; openTextDocument: (uri: { fsPath: string }) => Promise<unknown>; applyEdit: (edit: any) => Promise<boolean> } = {
    tabs: [],
    textDocuments: [],
    openTextDocument: async () => { throw new Error('not set'); },
    applyEdit: async () => true,
};

vi.mock('vscode', () => {
    const disposable = { dispose: () => undefined };
    const event = () => disposable;
    class RelativePattern {
        constructor(public base: string, public pattern: string) {}
    }
    class WorkspaceEdit {
        public size = 0;
        public readonly replaces: Array<{ uri: unknown; range: unknown; text: string }> = [];
        replace(uri: unknown, range: unknown, text: string): void { this.size++; this.replaces.push({ uri, range, text }); }
    }
    class Range { constructor(public start: unknown, public end: unknown) {} }
    return {
        RelativePattern,
        WorkspaceEdit,
        TabInputText: class { constructor(public uri: unknown) {} },
        TabInputCustom: class { constructor(public uri: unknown, public viewType: string) {} },
        window: {
            get tabGroups() {
                return {
                    all: [{ tabs: mockWorkspace.tabs }],
                    onDidChangeTabs: (listener: (event: unknown) => void) => {
                        mockListeners.onDidChangeTabs = listener;
                        return { dispose: () => { if (mockListeners.onDidChangeTabs === listener) mockListeners.onDidChangeTabs = undefined; } };
                    },
                    close: async (tab: unknown) => { mockClosedTabs.push(tab); return true; },
                };
            },
        },
        Range,
        Uri: { joinPath: () => ({}), file: (fsPath: string) => ({ fsPath, path: fsPath }) },
        l10n: { t: (message: string) => message },
        env: { language: 'en' },
        workspace: {
            createFileSystemWatcher: () => ({
                dispose: () => undefined,
                onDidCreate: event,
                onDidDelete: (listener: () => void) => { mockListeners.onDidDelete = listener; return disposable; },
            }),
            // A disposed listener hears nothing more
            onDidChangeTextDocument: (listener: (event: unknown) => void) => {
                mockListeners.onDidChange = listener;
                return { dispose: () => { if (mockListeners.onDidChange === listener) mockListeners.onDidChange = undefined; } };
            },
            onDidSaveTextDocument: (listener: (document: unknown) => void) => {
                mockListeners.onDidSave = listener;
                return { dispose: () => { if (mockListeners.onDidSave === listener) mockListeners.onDidSave = undefined; } };
            },
            get textDocuments() { return mockWorkspace.textDocuments; },
            openTextDocument: (uri: { fsPath: string }) => mockWorkspace.openTextDocument(uri),
            applyEdit: (edit: unknown) => mockWorkspace.applyEdit(edit),
            fs: { readFile: async (uri: { fsPath: string }) => (await vi.importActual<typeof import('fs')>('fs') as typeof import('fs')).readFileSync(uri.fsPath) },
        },
    };
});

vi.mock('../../../../webview/providers/views/PanelWebview', () => ({ PanelWebview: { getHtmlForWebview: () => '' } }));

import { describe, expect, it, vi } from "vitest";

import { describe, expect, it, vi } from "vitest";

import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { waitFor } from '@testing-library/react';
import { ResxEditorProvider } from '../../../../webview/providers/ResxEditorProvider';

const resx = '<?xml version="1.0" encoding="utf-8"?>\n<root>\n  <data name="Hello" xml:space="preserve">\n    <value>Hello</value>\n  </data>\n</root>\n';

describe('ResxEditorProvider refresh', () => {
    it('still posts its state when the folder is gone (no unhandled rejection from reading the folder)', async () => {
        vi.useFakeTimers();
        const unhandled = vi.fn();
        process.on('unhandledRejection', unhandled);
        try {
            const file = path.join(os.tmpdir(), 'resx-folder-that-does-not-exist', 'Strings.resx');
            const uri = { fsPath: file, scheme: 'file', toString: () => `file://${file}` };
            const document = { uri, getText: () => resx, isDirty: false };
            const postMessage = vi.fn(async () => true);
            const panel = {
                webview: { options: {}, html: '', postMessage, onDidReceiveMessage: () => ({ dispose: () => undefined }), asWebviewUri: () => ({}) },
                onDidDispose: () => ({ dispose: () => undefined }),
            };
            new ResxEditorProvider({} as never).resolveCustomTextEditor(document as never, panel as never);

            mockListeners.onDidDelete?.();
            vi.advanceTimersByTime(100);
            vi.useRealTimers();
            await waitFor(() => expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'state', state: expect.objectContaining({ designer: undefined }) })));
            expect(unhandled).not.toHaveBeenCalled();
        } finally {
            process.off('unhandledRejection', unhandled);
            vi.useRealTimers();
        }
    });
});

describe('ResxEditorProvider save of the culture files', () => {
    it('a culture file that could not be saved (read-only) stays listed as unsaved and is saved again with the next save', async () => {
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'resx-save-'));
        fs.writeFileSync(path.join(folder, 'Strings.resx'), resx);
        fs.writeFileSync(path.join(folder, 'Strings.fr.resx'), resx);
        const documentFor = (file: string) => {
            const uri = { fsPath: file, path: file, scheme: 'file', toString: () => `file://${file}`, with: ({ path: other }: { path: string }) => uriFor(other) };
            return { uri, getText: () => resx, isDirty: false, positionAt: (offset: number) => offset, save: vi.fn(async () => false) };
        };
        const uriFor = (file: string) => documents[file].uri;
        const neutralPath = path.join(folder, 'Strings.resx');
        const frPath = path.join(folder, 'Strings.fr.resx');
        const documents: Record<string, ReturnType<typeof documentFor>> = {};
        documents[neutralPath] = documentFor(neutralPath);
        documents[frPath] = documentFor(frPath);
        const fr = documents[frPath];
        mockWorkspace.textDocuments = Object.values(documents);
        mockWorkspace.openTextDocument = async uri => documents[uri.fsPath];
        mockWorkspace.applyEdit = async () => { fr.isDirty = true; return true; };

        let receive: (request: unknown) => void = () => undefined;
        const postMessage = vi.fn(async (_message: unknown) => true);
        const panel = {
            webview: { options: {}, html: '', postMessage, onDidReceiveMessage: (listener: (request: unknown) => void) => { receive = listener; return { dispose: () => undefined }; }, asWebviewUri: () => ({}) },
            onDidDispose: () => ({ dispose: () => undefined }),
        };
        new ResxEditorProvider({} as never).resolveCustomTextEditor(documents[neutralPath] as never, panel as never);
        const lastState = () => (postMessage.mock.calls.map(call => call[0] as { type: string; state?: { unsaved: string[] } }).filter(message => message.type === 'state').pop())?.state;

        receive({ type: 'setValue', name: 'Hello', culture: 'fr', value: 'Bonjour' });
        await waitFor(() => expect(lastState()?.unsaved).toEqual(['Strings.fr.resx']));

        // Strings.resx saved: Strings.fr.resx is read-only, its save fails (VS Code says so) and it stays dirty
        mockListeners.onDidSave?.(documents[neutralPath]);
        await waitFor(() => expect(fr.save).toHaveBeenCalledTimes(1));
        expect(lastState()?.unsaved).toEqual(['Strings.fr.resx']);

        // The next save of Strings.resx tries it again
        mockListeners.onDidSave?.(documents[neutralPath]);
        await waitFor(() => expect(fr.save).toHaveBeenCalledTimes(2));
        fs.rmSync(folder, { recursive: true, force: true });
    });

    it('a culture file changed by Undo after a save (a rename undone) is listed as unsaved and saved with the next save', async () => {
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'resx-undo-'));
        fs.writeFileSync(path.join(folder, 'Strings.resx'), resx);
        fs.writeFileSync(path.join(folder, 'Strings.de.resx'), resx);
        const documentFor = (file: string) => {
            const uri = { fsPath: file, path: file, scheme: 'file', toString: () => `file://${file}`, with: ({ path: other }: { path: string }) => documents[other].uri };
            const document = { uri, getText: () => resx, isDirty: false, positionAt: (offset: number) => offset, save: vi.fn(async () => { document.isDirty = false; return true; }) };
            return document;
        };
        const neutralPath = path.join(folder, 'Strings.resx');
        const dePath = path.join(folder, 'Strings.de.resx');
        const documents: Record<string, ReturnType<typeof documentFor>> = { [neutralPath]: documentFor(neutralPath), [dePath]: documentFor(dePath) };
        const de = documents[dePath];
        mockWorkspace.textDocuments = Object.values(documents);
        mockWorkspace.openTextDocument = async uri => documents[uri.fsPath];
        const postMessage = vi.fn(async (_message: unknown) => true);
        const panel = {
            webview: { options: {}, html: '', postMessage, onDidReceiveMessage: () => ({ dispose: () => undefined }), asWebviewUri: () => ({}) },
            onDidDispose: () => ({ dispose: () => undefined }),
        };
        new ResxEditorProvider({} as never).resolveCustomTextEditor(documents[neutralPath] as never, panel as never);
        const lastState = () => (postMessage.mock.calls.map(call => call[0] as { type: string; state?: { unsaved: string[] } }).filter(message => message.type === 'state').pop())?.state;

        // Ctrl+Z in the editor undoes the rename in Strings.resx and Strings.de.resx (one WorkspaceEdit): both are dirty again. VS Code
        // reports the text change while the file still counts as saved, then the dirty state in an event without changes
        mockListeners.onDidChange?.({ document: de, contentChanges: [{}], reason: 1 });
        de.isDirty = true;
        mockListeners.onDidChange?.({ document: de, contentChanges: [] });
        await waitFor(() => expect(lastState()?.unsaved).toEqual(['Strings.de.resx']));

        mockListeners.onDidSave?.(documents[neutralPath]);
        await waitFor(() => expect(de.save).toHaveBeenCalledTimes(1));
        fs.rmSync(folder, { recursive: true, force: true });
    });

    it('a culture file edited in its own tab is left to that tab (not saved with the opened file)', async () => {
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'resx-tab-'));
        fs.writeFileSync(path.join(folder, 'Strings.resx'), resx);
        fs.writeFileSync(path.join(folder, 'Strings.de.resx'), resx);
        const documentFor = (file: string) => {
            const uri = { fsPath: file, path: file, scheme: 'file', toString: () => `file://${file}`, with: ({ path: other }: { path: string }) => documents[other].uri };
            return { uri, getText: () => resx, isDirty: false, positionAt: (offset: number) => offset, save: vi.fn(async () => true) };
        };
        const neutralPath = path.join(folder, 'Strings.resx');
        const dePath = path.join(folder, 'Strings.de.resx');
        const documents: Record<string, ReturnType<typeof documentFor>> = { [neutralPath]: documentFor(neutralPath), [dePath]: documentFor(dePath) };
        const de = documents[dePath];
        mockWorkspace.textDocuments = Object.values(documents);
        mockWorkspace.openTextDocument = async uri => documents[uri.fsPath];
        const vscode = await vi.importMock<any>('vscode') as { TabInputText: new (uri: unknown) => unknown };
        mockWorkspace.tabs = [{ input: new vscode.TabInputText(de.uri) }];
        const panel = {
            webview: { options: {}, html: '', postMessage: vi.fn(async () => true), onDidReceiveMessage: () => ({ dispose: () => undefined }), asWebviewUri: () => ({}) },
            onDidDispose: () => ({ dispose: () => undefined }),
        };
        new ResxEditorProvider({} as never).resolveCustomTextEditor(documents[neutralPath] as never, panel as never);

        mockListeners.onDidChange?.({ document: de, contentChanges: [{}] });
        de.isDirty = true;
        mockListeners.onDidChange?.({ document: de, contentChanges: [] });
        mockListeners.onDidSave?.(documents[neutralPath]);
        await new Promise(resolve => setTimeout(resolve, 100)); // deliberate: checks that the culture file is not saved
        expect(de.save).not.toHaveBeenCalled();
        mockWorkspace.tabs = [];
        fs.rmSync(folder, { recursive: true, force: true });
    });
});

describe('ResxEditorProvider: a change of a culture file only is a change of the opened file too (#106)', () => {
    const de = resx.replace('<value>Hello</value>', '<value>Hallo</value>');
    /** Strings.resx (opened) and Strings.de.resx on disk, their documents, the editor on Strings.resx */
    function group() {
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'resx-dirty-'));
        const neutralPath = path.join(folder, 'Strings.resx');
        const dePath = path.join(folder, 'Strings.de.resx');
        fs.writeFileSync(neutralPath, resx);
        fs.writeFileSync(dePath, de);
        const documentFor = (file: string) => {
            const uri = { fsPath: file, path: file, scheme: 'file', toString: () => `file://${file}`, with: ({ path: other }: { path: string }) => documents[other].uri };
            const document = {
                uri, text: fs.readFileSync(file, 'utf8'), isDirty: false, positionAt: (offset: number) => offset,
                getText: () => document.text,
                save: vi.fn(async () => { fs.writeFileSync(file, document.text); document.isDirty = false; return true; }),
            };
            return document;
        };
        const documents: Record<string, ReturnType<typeof documentFor>> = {};
        documents[neutralPath] = documentFor(neutralPath);
        documents[dePath] = documentFor(dePath);
        const opened = documents[neutralPath];
        const culture = documents[dePath];
        mockWorkspace.tabs = [];
        mockWorkspace.textDocuments = Object.values(documents);
        mockWorkspace.openTextDocument = async uri => documents[uri.fsPath];
        const edits: Array<{ replaces: Array<{ uri: unknown; range: { start: number; end: number }; text: string }> }> = [];
        // Applies the edits to the documents' text (offsets: positionAt returns the offset), the edited ones dirty
        mockWorkspace.applyEdit = async edit => {
            edits.push(edit);
            for (const document of Object.values(documents)) {
                const mine = (edit.replaces as Array<{ uri: unknown; range: { start: number; end: number }; text: string }>)
                    .filter(replace => replace.uri === document.uri).sort((a, b) => b.range.start - a.range.start);
                for (const { range, text } of mine) {
                    document.text = document.text.slice(0, range.start) + text + document.text.slice(range.end);
                }
                if (mine.length) {
                    document.isDirty = true;
                }
            }
            return true;
        };
        let receive: (request: unknown) => void = () => undefined;
        let disposePanel: () => void = () => undefined;
        const postMessage = vi.fn(async (_message: unknown) => true);
        const panel = {
            webview: { options: {}, html: '', postMessage, onDidReceiveMessage: (listener: (request: unknown) => void) => { receive = listener; return { dispose: () => undefined }; }, asWebviewUri: () => ({}) },
            onDidDispose: (listener: () => void) => { disposePanel = listener; return { dispose: () => undefined }; },
        };
        new ResxEditorProvider({} as never).resolveCustomTextEditor(opened as never, panel as never);
        return { folder, opened, culture, dePath, edits, receive: (request: unknown) => receive(request), dispose: () => disposePanel(), postMessage };
    }
    /** The cell edit is applied (one WorkspaceEdit) */
    const edited = (g: ReturnType<typeof group>) => waitFor(() => expect(g.edits).toHaveLength(1));
    /** VS Code reports a document that turned clean (saved, reverted, Don't Save on close) in an event without changes */
    const turnedClean = (document: { isDirty: boolean }) => { document.isDirty = false; mockListeners.onDidChange?.({ document, contentChanges: [] }); };

    it('the edit of a culture cell also touches the opened document, without changing its text: the tab is dirty and Undo in it undoes the change', async () => {
        const g = group();
        g.receive({ type: 'setValue', name: 'Hello', culture: 'de', value: 'Servus' });
        await edited(g);

        expect(g.edits).toHaveLength(1);
        const touched = g.edits[0].replaces.map(replace => replace.uri);
        expect(touched).toContain(g.culture.uri);
        expect(touched).toContain(g.opened.uri);
        expect(g.opened.text).toBe(resx);
        expect(g.opened.isDirty).toBe(true);
        expect(g.culture.text).toContain('<value>Servus</value>');
        fs.rmSync(g.folder, { recursive: true, force: true });
    });

    it('an edit of the opened file itself is not touched twice', async () => {
        const g = group();
        g.receive({ type: 'setValue', name: 'Hello', culture: '', value: 'Hi' });
        await edited(g);

        expect(g.edits[0].replaces.every(replace => replace.uri === g.opened.uri)).toBe(true);
        expect(g.edits[0].replaces).toHaveLength(1);
        fs.rmSync(g.folder, { recursive: true, force: true });
    });

    it('Revert File on the tab reverts the culture file too (back to what is on disk, nothing left dirty)', async () => {
        const g = group();
        g.receive({ type: 'setValue', name: 'Hello', culture: 'de', value: 'Servus' });
        await edited(g);

        g.opened.text = resx;
        turnedClean(g.opened);

        await waitFor(() => {
            expect(g.culture.text).toBe(de);
            expect(g.culture.isDirty).toBe(false);
        });
        expect(fs.readFileSync(g.dePath, 'utf8')).toBe(de);
        fs.rmSync(g.folder, { recursive: true, force: true });
    });

    it('a save is not mistaken for a revert: the culture file is saved with the change', async () => {
        const g = group();
        g.receive({ type: 'setValue', name: 'Hello', culture: 'de', value: 'Servus' });
        await edited(g);

        // VS Code: the dirty state first, then the save
        turnedClean(g.opened);
        mockListeners.onDidSave?.(g.opened);

        await waitFor(() => {
            expect(fs.readFileSync(g.dePath, 'utf8')).toContain('<value>Servus</value>');
            expect(g.culture.isDirty).toBe(false);
        });
        fs.rmSync(g.folder, { recursive: true, force: true });
    });

    it("closed with Don't Save: the culture file does not stay dirty without a tab", async () => {
        const g = group();
        g.receive({ type: 'setValue', name: 'Hello', culture: 'de', value: 'Servus' });
        await edited(g);

        // Don't Save marks the opened document clean (a soft revert), then the editor closes
        turnedClean(g.opened);
        g.dispose();

        await waitFor(() => expect(g.culture.isDirty).toBe(false));
        expect(fs.readFileSync(g.dePath, 'utf8')).toBe(de);
        fs.rmSync(g.folder, { recursive: true, force: true });
    });

    it('VS Code opens a culture file left dirty without an editor in a background tab of its own (#158): that tab is closed again', async () => {
        const g = group();
        g.receive({ type: 'setValue', name: 'Hello', culture: 'de', value: 'Servus' });
        await edited(g);

        // VS Code's dirty file tracker opens it (inactive, pinned) in the default editor of .resx: this resource editor
        const vscode = await vi.importMock('vscode') as { TabInputCustom: new (uri: unknown, viewType: string) => unknown };
        const opened = { input: new vscode.TabInputCustom(g.culture.uri, 'shinobi.resxEditor'), isActive: false };
        const other = { input: new vscode.TabInputCustom(g.opened.uri, 'shinobi.resxEditor'), isActive: false };
        mockClosedTabs.length = 0;
        mockListeners.onDidChangeTabs?.({ opened: [opened, other], closed: [], changed: [] });

        await waitFor(() => expect(mockClosedTabs).toEqual([opened]));
        fs.rmSync(g.folder, { recursive: true, force: true });
    });

    it('a culture file the user opens (the active tab) or one not changed here keeps its tab', async () => {
        const g = group();
        const vscode = await vi.importMock('vscode') as { TabInputCustom: new (uri: unknown, viewType: string) => unknown };
        mockClosedTabs.length = 0;
        // Not changed here yet
        mockListeners.onDidChangeTabs?.({ opened: [{ input: new vscode.TabInputCustom(g.culture.uri, 'shinobi.resxEditor'), isActive: false }], closed: [], changed: [] });
        g.receive({ type: 'setValue', name: 'Hello', culture: 'de', value: 'Servus' });
        await edited(g);
        // Opened by the user: active
        mockListeners.onDidChangeTabs?.({ opened: [{ input: new vscode.TabInputCustom(g.culture.uri, 'shinobi.resxEditor'), isActive: true }], closed: [], changed: [] });

        await new Promise(resolve => setTimeout(resolve, 50)); // deliberate: checks that nothing is closed
        expect(mockClosedTabs).toEqual([]);
        fs.rmSync(g.folder, { recursive: true, force: true });
    });

    it('closed with Save: the culture file is saved, also when the editor closed before the save event', async () => {
        const g = group();
        g.receive({ type: 'setValue', name: 'Hello', culture: 'de', value: 'Servus' });
        await edited(g);

        g.dispose();
        turnedClean(g.opened);
        mockListeners.onDidSave?.(g.opened);

        await waitFor(() => {
            expect(fs.readFileSync(g.dePath, 'utf8')).toContain('<value>Servus</value>');
            expect(g.culture.isDirty).toBe(false);
        });
        fs.rmSync(g.folder, { recursive: true, force: true });
    });
});
