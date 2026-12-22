const mockListeners: { onDidDelete?: () => void; onDidSave?: (document: unknown) => void; onDidChange?: (event: unknown) => void } = {};
const mockWorkspace: { tabs: unknown[]; textDocuments: unknown[]; openTextDocument: (uri: { fsPath: string }) => Promise<unknown>; applyEdit: () => Promise<boolean> } = {
    tabs: [],
    textDocuments: [],
    openTextDocument: async () => { throw new Error('not set'); },
    applyEdit: async () => true,
};

jest.mock('vscode', () => {
    const disposable = { dispose: () => undefined };
    const event = () => disposable;
    class RelativePattern {
        constructor(public base: string, public pattern: string) {}
    }
    class WorkspaceEdit {
        public size = 0;
        replace(): void { this.size++; }
    }
    class Range { constructor(public start: unknown, public end: unknown) {} }
    return {
        RelativePattern,
        WorkspaceEdit,
        TabInputText: class { constructor(public uri: unknown) {} },
        window: { get tabGroups() { return { all: [{ tabs: mockWorkspace.tabs }] }; } },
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
            onDidChangeTextDocument: (listener: (event: unknown) => void) => { mockListeners.onDidChange = listener; return disposable; },
            onDidSaveTextDocument: (listener: (document: unknown) => void) => { mockListeners.onDidSave = listener; return disposable; },
            get textDocuments() { return mockWorkspace.textDocuments; },
            openTextDocument: (uri: { fsPath: string }) => mockWorkspace.openTextDocument(uri),
            applyEdit: () => mockWorkspace.applyEdit(),
        },
    };
}, { virtual: true });

jest.mock('../../../../webview/providers/views/TemplateWizardWebview', () => ({ TemplateWizardWebview: { getHtmlForWebview: () => '' } }));

import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { ResxEditorProvider } from '../../../../webview/providers/ResxEditorProvider';

const resx = '<?xml version="1.0" encoding="utf-8"?>\n<root>\n  <data name="Hello" xml:space="preserve">\n    <value>Hello</value>\n  </data>\n</root>\n';

describe('ResxEditorProvider refresh', () => {
    it('still posts its state when the folder is gone (no unhandled rejection from reading the folder)', async () => {
        jest.useFakeTimers();
        const unhandled = jest.fn();
        process.on('unhandledRejection', unhandled);
        try {
            const file = path.join(os.tmpdir(), 'resx-folder-that-does-not-exist', 'Strings.resx');
            const uri = { fsPath: file, scheme: 'file', toString: () => `file://${file}` };
            const document = { uri, getText: () => resx, isDirty: false };
            const postMessage = jest.fn(async () => true);
            const panel = {
                webview: { options: {}, html: '', postMessage, onDidReceiveMessage: () => ({ dispose: () => undefined }), asWebviewUri: () => ({}) },
                onDidDispose: () => ({ dispose: () => undefined }),
            };
            new ResxEditorProvider({} as never).resolveCustomTextEditor(document as never, panel as never);

            mockListeners.onDidDelete?.();
            jest.advanceTimersByTime(100);
            jest.useRealTimers();
            await new Promise(resolve => setTimeout(resolve, 20));

            expect(unhandled).not.toHaveBeenCalled();
            expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'state', state: expect.objectContaining({ designer: undefined }) }));
        } finally {
            process.off('unhandledRejection', unhandled);
            jest.useRealTimers();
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
            return { uri, getText: () => resx, isDirty: false, positionAt: (offset: number) => offset, save: jest.fn(async () => false) };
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
        const postMessage = jest.fn(async (_message: unknown) => true);
        const panel = {
            webview: { options: {}, html: '', postMessage, onDidReceiveMessage: (listener: (request: unknown) => void) => { receive = listener; return { dispose: () => undefined }; }, asWebviewUri: () => ({}) },
            onDidDispose: () => ({ dispose: () => undefined }),
        };
        new ResxEditorProvider({} as never).resolveCustomTextEditor(documents[neutralPath] as never, panel as never);
        const settle = () => new Promise(resolve => setTimeout(resolve, 100));
        const lastState = () => (postMessage.mock.calls.map(call => call[0] as { type: string; state?: { unsaved: string[] } }).filter(message => message.type === 'state').pop())?.state;

        receive({ type: 'setValue', name: 'Hello', culture: 'fr', value: 'Bonjour' });
        await settle();
        expect(lastState()?.unsaved).toEqual(['Strings.fr.resx']);

        // Strings.resx saved: Strings.fr.resx is read-only, its save fails (VS Code says so) and it stays dirty
        mockListeners.onDidSave?.(documents[neutralPath]);
        await settle();
        expect(fr.save).toHaveBeenCalledTimes(1);
        expect(lastState()?.unsaved).toEqual(['Strings.fr.resx']);

        // The next save of Strings.resx tries it again
        mockListeners.onDidSave?.(documents[neutralPath]);
        await settle();
        expect(fr.save).toHaveBeenCalledTimes(2);
        fs.rmSync(folder, { recursive: true, force: true });
    });

    it('a culture file changed by Undo after a save (a rename undone) is listed as unsaved and saved with the next save', async () => {
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'resx-undo-'));
        fs.writeFileSync(path.join(folder, 'Strings.resx'), resx);
        fs.writeFileSync(path.join(folder, 'Strings.de.resx'), resx);
        const documentFor = (file: string) => {
            const uri = { fsPath: file, path: file, scheme: 'file', toString: () => `file://${file}`, with: ({ path: other }: { path: string }) => documents[other].uri };
            const document = { uri, getText: () => resx, isDirty: false, positionAt: (offset: number) => offset, save: jest.fn(async () => { document.isDirty = false; return true; }) };
            return document;
        };
        const neutralPath = path.join(folder, 'Strings.resx');
        const dePath = path.join(folder, 'Strings.de.resx');
        const documents: Record<string, ReturnType<typeof documentFor>> = { [neutralPath]: documentFor(neutralPath), [dePath]: documentFor(dePath) };
        const de = documents[dePath];
        mockWorkspace.textDocuments = Object.values(documents);
        mockWorkspace.openTextDocument = async uri => documents[uri.fsPath];
        const postMessage = jest.fn(async (_message: unknown) => true);
        const panel = {
            webview: { options: {}, html: '', postMessage, onDidReceiveMessage: () => ({ dispose: () => undefined }), asWebviewUri: () => ({}) },
            onDidDispose: () => ({ dispose: () => undefined }),
        };
        new ResxEditorProvider({} as never).resolveCustomTextEditor(documents[neutralPath] as never, panel as never);
        const settle = () => new Promise(resolve => setTimeout(resolve, 100));
        const lastState = () => (postMessage.mock.calls.map(call => call[0] as { type: string; state?: { unsaved: string[] } }).filter(message => message.type === 'state').pop())?.state;

        // Ctrl+Z in the editor undoes the rename in Strings.resx and Strings.de.resx (one WorkspaceEdit): both are dirty again. VS Code
        // reports the text change while the file still counts as saved, then the dirty state in an event without changes
        mockListeners.onDidChange?.({ document: de, contentChanges: [{}], reason: 1 });
        de.isDirty = true;
        mockListeners.onDidChange?.({ document: de, contentChanges: [] });
        await settle();
        expect(lastState()?.unsaved).toEqual(['Strings.de.resx']);

        mockListeners.onDidSave?.(documents[neutralPath]);
        await settle();
        expect(de.save).toHaveBeenCalledTimes(1);
        fs.rmSync(folder, { recursive: true, force: true });
    });

    it('a culture file edited in its own tab is left to that tab (not saved with the opened file)', async () => {
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'resx-tab-'));
        fs.writeFileSync(path.join(folder, 'Strings.resx'), resx);
        fs.writeFileSync(path.join(folder, 'Strings.de.resx'), resx);
        const documentFor = (file: string) => {
            const uri = { fsPath: file, path: file, scheme: 'file', toString: () => `file://${file}`, with: ({ path: other }: { path: string }) => documents[other].uri };
            return { uri, getText: () => resx, isDirty: false, positionAt: (offset: number) => offset, save: jest.fn(async () => true) };
        };
        const neutralPath = path.join(folder, 'Strings.resx');
        const dePath = path.join(folder, 'Strings.de.resx');
        const documents: Record<string, ReturnType<typeof documentFor>> = { [neutralPath]: documentFor(neutralPath), [dePath]: documentFor(dePath) };
        const de = documents[dePath];
        mockWorkspace.textDocuments = Object.values(documents);
        mockWorkspace.openTextDocument = async uri => documents[uri.fsPath];
        const vscode = jest.requireMock('vscode') as { TabInputText: new (uri: unknown) => unknown };
        mockWorkspace.tabs = [{ input: new vscode.TabInputText(de.uri) }];
        const panel = {
            webview: { options: {}, html: '', postMessage: jest.fn(async () => true), onDidReceiveMessage: () => ({ dispose: () => undefined }), asWebviewUri: () => ({}) },
            onDidDispose: () => ({ dispose: () => undefined }),
        };
        new ResxEditorProvider({} as never).resolveCustomTextEditor(documents[neutralPath] as never, panel as never);
        const settle = () => new Promise(resolve => setTimeout(resolve, 100));

        mockListeners.onDidChange?.({ document: de, contentChanges: [{}] });
        de.isDirty = true;
        mockListeners.onDidChange?.({ document: de, contentChanges: [] });
        mockListeners.onDidSave?.(documents[neutralPath]);
        await settle();
        expect(de.save).not.toHaveBeenCalled();
        mockWorkspace.tabs = [];
        fs.rmSync(folder, { recursive: true, force: true });
    });
});
