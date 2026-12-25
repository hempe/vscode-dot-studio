// The resource editor's requests from the table (set a value or comment, add, rename, remove, add a language, open the XML)
// and its refusals: the edits land in the documents' text, the table gets the new state or a refusal
const mockVscode: {
    documents: Map<string, MockDocument>;
    applies: boolean;
    listeners: { onDidCreate?: () => void; onDidChange?: (event: unknown) => void; onDidSave?: (document: unknown) => void };
    executeCommand: Mock;
    showInputBox: Mock;
    writeFile: Mock;
} = {
    documents: new Map(),
    applies: true,
    listeners: {},
    executeCommand: vi.fn(),
    showInputBox: vi.fn(),
    writeFile: vi.fn(),
};

interface MockDocument { uri: { fsPath: string; path: string; scheme: string; toString(): string; with(change: { path: string }): unknown }; text: string; isDirty: boolean; getText(): string; positionAt(offset: number): number; save(): Promise<boolean> }

vi.mock('vscode', () => {
    const disposable = { dispose: () => undefined };
    class WorkspaceEdit {
        public size = 0;
        public readonly replaces: Array<{ uri: { fsPath: string }; range: { start: number; end: number }; text: string }> = [];
        replace(uri: { fsPath: string }, range: { start: number; end: number }, text: string): void { this.size++; this.replaces.push({ uri, range, text }); }
    }
    return {
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        WorkspaceEdit,
        TabInputText: class { constructor(public uri: unknown) { } },
        Range: class { constructor(public start: number, public end: number) { } },
        Uri: { joinPath: () => ({}), file: (fsPath: string) => ({ fsPath, path: fsPath }) },
        l10n: { t: (message: string, ...args: unknown[]) => message.replace(/\{(\d+)\}/g, (_, i: string) => String(args[Number(i)])) },
        env: { language: 'en' },
        window: { tabGroups: { all: [], onDidChangeTabs: () => ({ dispose: () => undefined }), close: async () => true }, showInputBox: (options: unknown) => mockVscode.showInputBox(options) },
        commands: { executeCommand: (...args: unknown[]) => mockVscode.executeCommand(...args) },
        workspace: {
            createFileSystemWatcher: () => ({
                dispose: () => undefined,
                onDidCreate: (listener: () => void) => { mockVscode.listeners.onDidCreate = listener; return disposable; },
                onDidDelete: () => disposable,
            }),
            onDidChangeTextDocument: (listener: (event: unknown) => void) => {
                mockVscode.listeners.onDidChange = listener;
                return { dispose: () => { if (mockVscode.listeners.onDidChange === listener) mockVscode.listeners.onDidChange = undefined; } };
            },
            onDidSaveTextDocument: (listener: (document: unknown) => void) => {
                mockVscode.listeners.onDidSave = listener;
                return { dispose: () => { if (mockVscode.listeners.onDidSave === listener) mockVscode.listeners.onDidSave = undefined; } };
            },
            get textDocuments() { return [...mockVscode.documents.values()]; },
            openTextDocument: async (uri: { fsPath: string }) => mockVscode.documents.get(uri.fsPath),
            // Applies the replacements to the documents' text, last first so the offsets stay right
            applyEdit: async (edit: InstanceType<typeof WorkspaceEdit>) => {
                if (!mockVscode.applies) {
                    return false;
                }
                for (const { uri, range, text } of [...edit.replaces].sort((a, b) => b.range.start - a.range.start)) {
                    const document = mockVscode.documents.get(uri.fsPath)!;
                    document.text = document.text.slice(0, range.start) + text + document.text.slice(range.end);
                    document.isDirty = true;
                }
                return true;
            },
            fs: { writeFile: (uri: unknown, content: Uint8Array) => mockVscode.writeFile(uri, content) },
        },
    };
});

vi.mock('../../../../webview/providers/views/PanelWebview', () => ({ PanelWebview: { getHtmlForWebview: () => '' } }));

import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { waitFor } from '@testing-library/react';
import { ResxEditorProvider } from '../../../../webview/providers/ResxEditorProvider';
import type { ResxMessage, ResxRequest, ResxState } from '../../../../types/resx';

const entry = (name: string, value: string, comment?: string) =>
    `  <data name="${name}" xml:space="preserve">\n    <value>${value}</value>\n${comment ? `    <comment>${comment}</comment>\n` : ''}  </data>\n`;
const resx = (...entries: string[]) => `<?xml version="1.0" encoding="utf-8"?>\n<root>\n${entries.join('')}</root>\n`;
const logo = '  <data name="Logo" type="System.Resources.ResXFileRef, System.Windows.Forms">\n    <value>logo.png;System.Byte[]</value>\n  </data>\n';

let folder: string;
let neutralPath: string;
let dePath: string;
let receive: (request: ResxRequest) => void;
let messages: ResxMessage[];
let dispose: () => void;

function documentFor(file: string, text: string): MockDocument {
    const document: MockDocument = {
        uri: { fsPath: file, path: file, scheme: 'file', toString: () => `file://${file}`, with: ({ path: other }) => mockVscode.documents.get(other)!.uri },
        text,
        isDirty: false,
        getText: () => document.text,
        positionAt: offset => offset,
        save: async () => { document.isDirty = false; return true; },
    };
    mockVscode.documents.set(file, document);
    return document;
}

/** Strings.resx and Strings.de.resx on disk and open, the editor opened on Strings.resx */
function open(neutral = resx(entry('Hello', 'Hello', 'Greeting'), logo), german = resx(entry('Hello', 'Hallo'))): void {
    fs.writeFileSync(neutralPath, neutral);
    fs.writeFileSync(dePath, german);
    documentFor(neutralPath, neutral);
    documentFor(dePath, german);
    let disposeListener = () => undefined as void;
    const panel = {
        webview: {
            options: {}, html: '', postMessage: async (message: ResxMessage) => { messages.push(message); return true; },
            onDidReceiveMessage: (listener: (request: ResxRequest) => void) => { receive = listener; return { dispose: () => undefined }; },
            asWebviewUri: () => ({}),
        },
        onDidDispose: (listener: () => void) => { disposeListener = listener; return { dispose: () => undefined }; },
    };
    new ResxEditorProvider({} as never).resolveCustomTextEditor(mockVscode.documents.get(neutralPath) as never, panel as never);
    dispose = () => disposeListener();
}

const states = () => messages.filter((m): m is Extract<ResxMessage, { type: 'state' }> => m.type === 'state').map(m => m.state);
const lastState = (): ResxState | undefined => states().pop();
const refusals = () => messages.filter((m): m is Extract<ResxMessage, { type: 'refused' }> => m.type === 'refused').map(m => m.message);
const text = (file: string) => mockVscode.documents.get(file)!.text;

/** Sends a request and waits until the editor answered with a new state or a refusal */
async function send(request: ResxRequest): Promise<void> {
    const before = messages.length;
    receive(request);
    await waitFor(() => expect(messages.length).toBeGreaterThan(before));
}

beforeEach(() => {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'resx-messages-'));
    neutralPath = path.join(folder, 'Strings.resx');
    dePath = path.join(folder, 'Strings.de.resx');
    mockVscode.documents.clear();
    mockVscode.applies = true;
    mockVscode.listeners = {};
    mockVscode.executeCommand.mockReset();
    mockVscode.showInputBox.mockReset();
    mockVscode.writeFile.mockReset();
    messages = [];
});

afterEach(() => {
    dispose?.();
    fs.rmSync(folder, { recursive: true, force: true });
});

describe('ResxEditorProvider requests', () => {
    it('answers ready with the table: the neutral value, a column per culture and the comment', async () => {
        open();
        await send({ type: 'ready' });
        expect(lastState()).toMatchObject({
            neutral: 'Strings.resx', opened: 'Strings.resx', cultures: ['de'], unsaved: [],
            rows: [
                expect.objectContaining({ name: 'Hello', value: 'Hello', comment: 'Greeting', cultures: { de: 'Hallo' }, readOnly: false }),
                expect.objectContaining({ name: 'Logo', readOnly: true }),
            ],
        });
    });

    it('sets a neutral value and a translation in their files, and shows the culture file as unsaved', async () => {
        open();
        await send({ type: 'setValue', name: 'Hello', culture: '', value: 'Hi' });
        expect(text(neutralPath)).toContain('<value>Hi</value>');

        await send({ type: 'setValue', name: 'Hello', culture: 'de', value: 'Servus' });
        expect(text(dePath)).toContain('<value>Servus</value>');
        expect(lastState()?.rows[0]).toMatchObject({ value: 'Hi', cultures: { de: 'Servus' } });
        expect(lastState()?.unsaved).toEqual(['Strings.de.resx']);
    });

    it('adds a missing translation to the culture file, and an emptied one removes it there (the neutral value is used)', async () => {
        open(resx(entry('Hello', 'Hello'), entry('Bye', 'Bye')));
        await send({ type: 'setValue', name: 'Bye', culture: 'de', value: 'Tschüss' });
        expect(text(dePath)).toContain('name="Bye"');
        expect(text(dePath)).toContain('<value>Tschüss</value>');

        await send({ type: 'setValue', name: 'Hello', culture: 'de', value: '' });
        expect(text(dePath)).not.toContain('name="Hello"');
        expect(lastState()?.rows.find(row => row.name === 'Hello')?.cultures.de).toBeUndefined();
    });

    it('adds nothing for an empty value of a resource the file does not have', async () => {
        open(resx(entry('Hello', 'Hello'), entry('Bye', 'Bye')));
        const before = text(dePath);
        await send({ type: 'setValue', name: 'Bye', culture: 'de', value: '' });
        expect(text(dePath)).toBe(before);
        expect(refusals()).toEqual([]);
    });

    it('refuses a value for a culture without a file and for a resource that is not a string', async () => {
        open();
        await send({ type: 'setValue', name: 'Hello', culture: 'fr', value: 'Bonjour' });
        await send({ type: 'setValue', name: 'Logo', culture: '', value: 'other.png' });
        await send({ type: 'setComment', name: 'Logo', comment: 'The logo' });
        expect(refusals()).toEqual([
            'There is no file for the culture fr.',
            'Logo is not a string resource; change it in the XML.',
            'Logo is not a string resource; change it in the XML.',
        ]);
        expect(text(neutralPath)).toContain('logo.png;System.Byte[]');
        expect(text(neutralPath)).not.toContain('The logo');
    });

    it('sets a comment in the neutral file, and adds the resource for a comment on a translation-only row', async () => {
        open(resx(entry('Hello', 'Hello')), resx(entry('Hello', 'Hallo'), entry('OnlyGerman', 'Nur deutsch')));
        await send({ type: 'setComment', name: 'Hello', comment: 'Shown at start' });
        expect(text(neutralPath)).toContain('<comment>Shown at start</comment>');

        await send({ type: 'setComment', name: 'OnlyGerman', comment: 'Needs English' });
        expect(text(neutralPath)).toMatch(/name="OnlyGerman"[\s\S]*<comment>Needs English<\/comment>/);
        expect(lastState()?.rows.find(row => row.name === 'OnlyGerman')).toMatchObject({ inNeutral: true, comment: 'Needs English' });
    });

    it('adds a resource with its name trimmed, and refuses an empty or taken name', async () => {
        open();
        await send({ type: 'add', name: '  Welcome ', value: 'Welcome!', comment: 'Title' });
        expect(text(neutralPath)).toMatch(/name="Welcome"[\s\S]*<value>Welcome!<\/value>[\s\S]*<comment>Title<\/comment>/);

        await send({ type: 'add', name: '  ', value: 'x', comment: '' });
        await send({ type: 'add', name: 'hello', value: 'x', comment: '' });
        expect(refusals()).toEqual(['A resource needs a name.', 'There is already a resource named hello.']);
    });

    it('refuses a taken name with a space before or after it, not a second resource of that name (#131)', async () => {
        open();
        await send({ type: 'add', name: 'Hello ', value: 'x', comment: '' });
        expect(refusals()).toEqual(['There is already a resource named Hello.']);
        expect(text(neutralPath).match(/name="Hello"/g)).toHaveLength(1);
    });

    it('renames a resource in every file of the group, and refuses a name that is taken', async () => {
        open();
        await send({ type: 'rename', name: 'Hello', newName: ' Greeting ' });
        expect(text(neutralPath)).toContain('name="Greeting"');
        expect(text(dePath)).toContain('name="Greeting"');
        expect(text(dePath)).not.toContain('name="Hello"');

        await send({ type: 'rename', name: 'Greeting', newName: 'Logo' });
        expect(refusals()).toEqual(['There is already a resource named Logo.']);
        expect(text(neutralPath)).toContain('name="Greeting"');
    });

    it('does nothing when a rename keeps the name', async () => {
        open();
        await send({ type: 'ready' });
        const before = { neutral: text(neutralPath), german: text(dePath), messages: messages.length };
        receive({ type: 'rename', name: 'Hello', newName: 'Hello ' });
        await send({ type: 'ready' });
        expect(messages.length).toBe(before.messages + 1);
        expect({ neutral: text(neutralPath), german: text(dePath) }).toEqual({ neutral: before.neutral, german: before.german });
    });

    it('removes a resource from every file of the group', async () => {
        open();
        await send({ type: 'remove', name: 'Hello' });
        expect(text(neutralPath)).not.toContain('name="Hello"');
        expect(text(dePath)).not.toContain('name="Hello"');
        expect(lastState()?.rows.map(row => row.name)).toEqual(['Logo']);
    });

    it('a change of only a culture file touches the opened file with its own text (its tab turns dirty, one undo step)', async () => {
        open();
        const neutral = text(neutralPath);
        await send({ type: 'setValue', name: 'Hello', culture: 'de', value: 'Servus' });
        expect(text(neutralPath)).toBe(neutral);
        expect(mockVscode.documents.get(neutralPath)!.isDirty).toBe(true);
    });

    it('refuses with a reason when VS Code does not apply the edit (read-only, or changed meanwhile)', async () => {
        open();
        mockVscode.applies = false;
        await send({ type: 'remove', name: 'Hello' });
        expect(refusals()).toEqual(['The change could not be made: the file is read-only or was changed meanwhile.']);
        expect(text(neutralPath)).toContain('name="Hello"');
    });

    it('shows why a file of the group cannot be read, and refuses edits until it is fixed', async () => {
        open(undefined, '<root>\n  <data name="Hello">\n');
        await send({ type: 'ready' });
        expect(lastState()).toMatchObject({ rows: [], error: expect.stringMatching(/^Strings\.de\.resx could not be read: Line \d+, column \d+:/) });

        await send({ type: 'setValue', name: 'Hello', culture: '', value: 'Hi' });
        expect(refusals()[0]).toMatch(/^Strings\.de\.resx could not be read:/);
        expect(text(neutralPath)).toContain('<value>Hello</value>');
    });

    it('opens the XML in the text editor', async () => {
        open();
        mockVscode.executeCommand.mockResolvedValue(undefined);
        receive({ type: 'openXml' });
        await waitFor(() => expect(mockVscode.executeCommand).toHaveBeenCalledWith('vscode.openWith', mockVscode.documents.get(neutralPath)!.uri, 'default'));
    });
});

describe('ResxEditorProvider Add Language', () => {
    it('asks the culture, checks it, and writes the new file with the neutral header and no entries', async () => {
        open();
        mockVscode.showInputBox.mockResolvedValue(' fr ');
        mockVscode.writeFile.mockImplementation(async (uri: { fsPath: string }, content: Uint8Array) => {
            fs.writeFileSync(uri.fsPath, content);
            documentFor(uri.fsPath, Buffer.from(content).toString('utf8'));
        });

        await send({ type: 'addCulture' });

        const options = mockVscode.showInputBox.mock.calls[0][0] as { title: string; prompt: string; validateInput: (value: string) => string | undefined };
        expect(options.title).toBe('Add Language');
        expect(options.prompt).toContain('Strings.<culture>.resx');
        expect(options.validateInput('not a culture')).toBe('not a culture is not a culture name.');
        expect(options.validateInput('DE')).toBe('Strings.DE.resx already exists.');
        expect(options.validateInput('fr-CH')).toBeUndefined();

        const [uri, content] = mockVscode.writeFile.mock.calls[0];
        expect(uri.fsPath).toBe(path.join(folder, 'Strings.fr.resx'));
        expect(Buffer.from(content).toString('utf8')).not.toContain('<data');
        expect(lastState()?.cultures).toEqual(['de', 'fr']);
    });

    it('writes nothing when the question is cancelled', async () => {
        open();
        mockVscode.showInputBox.mockResolvedValue(undefined);
        receive({ type: 'addCulture' });
        await waitFor(() => expect(mockVscode.showInputBox).toHaveBeenCalled());
        await send({ type: 'ready' });
        expect(mockVscode.writeFile).not.toHaveBeenCalled();
        expect(lastState()?.cultures).toEqual(['de']);
    });
});

describe('ResxEditorProvider following the folder and the documents', () => {
    it('shows a culture file created next to it (another editor, git) as a new column', async () => {
        open();
        const frPath = path.join(folder, 'Strings.fr.resx');
        fs.writeFileSync(frPath, resx(entry('Hello', 'Bonjour')));
        documentFor(frPath, resx(entry('Hello', 'Bonjour')));
        mockVscode.listeners.onDidCreate?.();
        await waitFor(() => expect(lastState()?.cultures).toEqual(['de', 'fr']));
        expect(lastState()?.rows[0].cultures).toEqual({ de: 'Hallo', fr: 'Bonjour' });
    });

    it('shows the table again when a culture file is saved elsewhere', async () => {
        open();
        const german = mockVscode.documents.get(dePath)!;
        german.text = resx(entry('Hello', 'Grüezi'));
        mockVscode.listeners.onDidSave?.(german);
        await waitFor(() => expect(lastState()?.rows[0].cultures).toEqual({ de: 'Grüezi' }));
    });

    it('stops following the documents when the tab closes with nothing waiting to be saved', async () => {
        open();
        expect(mockVscode.listeners.onDidChange).toBeDefined();
        dispose();
        expect(mockVscode.listeners.onDidChange).toBeUndefined();
        expect(mockVscode.listeners.onDidSave).toBeUndefined();
    });
});
