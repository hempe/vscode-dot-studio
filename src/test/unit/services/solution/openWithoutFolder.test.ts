// #103: a solution file opened in a window without a folder opens the solution, like Visual Studio: the window reopens on its folder
// (vscode.openFolder, same window) and that solution is the one the Solution Explorer opens there
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type Doc = { uri: { scheme: string; fsPath: string }; isDirty: boolean; hidden?: boolean };
const vs = {
    folders: [] as Array<{ uri: { fsPath: string } }>,
    documents: [] as Doc[],
    active: undefined as Doc | undefined,
    setting: true as boolean | undefined,
    executed: [] as Array<{ command: string; args: unknown[] }>,
    warnings: [] as string[],
    infos: [] as string[],
    answer: undefined as string | undefined,
    editorListener: undefined as ((editor: { document: Doc } | undefined) => void) | undefined,
};
vi.mock('vscode', () => ({
    workspace: {
        get workspaceFolders() { return vs.folders; },
        get textDocuments() { return vs.documents; },
        getConfiguration: () => ({ get: (key: string, fallback: unknown) => (key === 'openFolderOfFile' && vs.setting !== undefined ? vs.setting : fallback) }),
    },
    window: {
        // the open editors' tabs: hidden documents (output channels) are not in them
        get tabGroups() { return { all: [{ tabs: vs.documents.filter(d => !d.hidden).map(d => ({ isDirty: d.isDirty })) }] }; },
        get activeTextEditor() { return vs.active ? { document: vs.active } : undefined; },
        onDidChangeActiveTextEditor: (listener: (editor: { document: Doc } | undefined) => void) => { vs.editorListener = listener; return { dispose() {} }; },
        showWarningMessage: async (message: string) => { vs.warnings.push(message); return vs.answer; },
        showInformationMessage: async (message: string) => { vs.infos.push(message); return vs.answer; },
    },
    commands: { executeCommand: async (command: string, ...args: unknown[]) => { vs.executed.push({ command, args }); } },
    Uri: { file: (fsPath: string) => ({ scheme: 'file', fsPath }) },
}), { virtual: true });

import { waitFor } from '@testing-library/react';
import { explainNoDotnetFiles, explainNoFolder, openFileWithoutFolder, registerOpenWithoutFolder } from '../../../../services/solution/openWithoutFolder';
import { takePendingOpen } from '../../../../services/solution/pendingOpen';

class Memento {
    private values = new Map<string, unknown>();
    get<T>(key: string): T | undefined { return this.values.get(key) as T | undefined; }
    async update(key: string, value: unknown) { this.values.set(key, value); }
}

const doc = (fsPath: string, isDirty = false): Doc => ({ uri: { scheme: 'file', fsPath }, isDirty });
const openedFolder = () => vs.executed.find(e => e.command === 'vscode.openFolder');

describe('a solution file opened without a folder', () => {
    let root: string;
    let state: Memento;
    const write = (relative: string, text = '') => {
        const file = path.join(root, relative);
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
        return file;
    };

    beforeEach(() => {
        root = fs.mkdtempSync(path.join(os.tmpdir(), 'open-without-folder-'));
        state = new Memento();
        Object.assign(vs, { folders: [], documents: [], active: undefined, setting: true, executed: [], warnings: [], infos: [], answer: undefined, editorListener: undefined });
    });
    afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

    it.each(['App.sln', 'App.slnx', 'App.SLN'])('%s: the window reopens on its folder (same window) and that solution opens there', async name => {
        const file = write(name);
        // the folder has another solution: the one opened wins, without the pick
        write('Other.slnx', '<Solution />');
        vs.documents = [doc(file)];
        expect(await openFileWithoutFolder(state, doc(file).uri)).toBe(true);
        expect(openedFolder()?.args).toEqual([{ scheme: 'file', fsPath: root }, { forceReuseWindow: true }]);
        expect(await takePendingOpen(state, root)).toBe(file);
    });

    it('a solution filter: the folder that also holds its solution', async () => {
        write('App.slnx', '<Solution />');
        const filter = write('filters/Web.slnf', JSON.stringify({ solution: { path: '..\\App.slnx', projects: [] } }));
        expect(await openFileWithoutFolder(state, doc(filter).uri)).toBe(true);
        expect(openedFolder()?.args[0]).toEqual({ scheme: 'file', fsPath: root });
        expect(await takePendingOpen(state, root)).toBe(filter);
    });

    it('not when the window has a folder (there Open in Solution Explorer switches the solution)', async () => {
        const file = write('App.sln');
        vs.folders = [{ uri: { fsPath: os.tmpdir() } }];
        expect(await openFileWithoutFolder(state, doc(file).uri)).toBe(false);
        expect(openedFolder()).toBeUndefined();
    });

    it('not for other files', async () => {
        expect(await openFileWithoutFolder(state, doc(write('readme.md')).uri)).toBe(false);
        expect(await openFileWithoutFolder(state, { scheme: 'untitled', fsPath: path.join(root, 'App.sln') })).toBe(false);
        expect(openedFolder()).toBeUndefined();
    });

    it('not when the setting is off: the file stays open as text', async () => {
        vs.setting = false;
        expect(await openFileWithoutFolder(state, doc(write('App.sln')).uri)).toBe(false);
        expect(openedFolder()).toBeUndefined();
        expect(state.get('shinobi.pendingOpen')).toBeUndefined();
    });

    it('unsaved editors: asks first, and reopens only when told to', async () => {
        const file = write('App.sln');
        vs.documents = [doc(file), doc(path.join(root, 'notes.txt'), true)];
        expect(await openFileWithoutFolder(state, doc(file).uri)).toBe(false);
        expect(vs.warnings).toHaveLength(1);
        expect(vs.warnings[0]).toMatch(/unsaved/);
        expect(openedFolder()).toBeUndefined();
        // declined: not asked again for this file each time its editor comes back
        expect(await openFileWithoutFolder(state, doc(file).uri)).toBe(false);
        expect(vs.warnings).toHaveLength(1);

        const other = write('sub/Other.slnx', '<Solution />');
        vs.answer = 'Open Folder';
        expect(await openFileWithoutFolder(state, doc(other).uri)).toBe(true);
        expect(openedFolder()?.args[0]).toEqual({ scheme: 'file', fsPath: path.join(root, 'sub') });
    });

    it('a hidden document with changes (an output channel) is no unsaved editor: no question', async () => {
        const file = write('App.sln');
        vs.documents = [doc(file), { ...doc('extension-output-shinobi', true), hidden: true }];
        expect(await openFileWithoutFolder(state, doc(file).uri)).toBe(true);
        expect(vs.warnings).toEqual([]);
    });

    it('also a file opened after the activation (File > Open File... in a window where the extension already runs)', async () => {
        registerOpenWithoutFolder({ globalState: state, subscriptions: [] } as never);
        expect(vs.editorListener).toBeDefined();
        const file = write('App.slnx', '<Solution />');
        vs.editorListener?.({ document: doc(file) });
        await waitFor(() => expect(openedFolder()?.args[0]).toEqual({ scheme: 'file', fsPath: root }));
    });

    describe('Error List and Solution Explorer without a folder say why', () => {
        it('with a solution file open: offers to open its folder', async () => {
            vs.setting = false;
            const file = write('App.sln');
            vs.active = doc(file);
            vs.answer = `Open ${path.basename(root)}`;
            expect(await explainNoFolder('errorList', state)).toBe(true);
            expect(vs.infos[0]).toMatch(/Error List needs a folder/);
            expect(openedFolder()?.args[0]).toEqual({ scheme: 'file', fsPath: root });
        });

        it('else offers Open Folder...', async () => {
            vs.answer = 'Open Folder...';
            expect(await explainNoFolder('solutionExplorer', state)).toBe(true);
            expect(vs.infos[0]).toMatch(/Solution Explorer needs a folder/);
            expect(vs.executed.map(e => e.command)).toEqual(['workbench.action.files.openFolder']);
        });

        it('nothing to say with a folder', async () => {
            vs.folders = [{ uri: { fsPath: root } }];
            expect(await explainNoFolder('errorList', state)).toBe(false);
            expect(vs.infos).toEqual([]);
        });
    });

    describe('Error List in a folder without .NET files says why (its view is hidden there)', () => {
        it('a folder with no solution or project: says so, with Open Folder...', async () => {
            write('index.js', '');
            vs.folders = [{ uri: { fsPath: root } }];
            vs.answer = 'Open Folder...';
            expect(await explainNoDotnetFiles()).toBe(true);
            expect(vs.infos[0]).toMatch(/Error List shows the errors of a \.NET solution or project/);
            expect(vs.executed.map(e => e.command)).toEqual(['workbench.action.files.openFolder']);
        });

        it('nothing to say with a solution in the folder', async () => {
            write('App.SLN', '');
            vs.folders = [{ uri: { fsPath: root } }];
            expect(await explainNoDotnetFiles()).toBe(false);
            expect(vs.infos).toEqual([]);
        });

        it('nothing to say with a project in a subfolder', async () => {
            write('src/Web/Web.csproj', '<Project Sdk="Microsoft.NET.Sdk" />');
            vs.folders = [{ uri: { fsPath: root } }];
            expect(await explainNoDotnetFiles()).toBe(false);
        });

        it('nothing to say without a folder (explainNoFolder covers that)', async () => {
            expect(await explainNoDotnetFiles()).toBe(false);
            expect(vs.infos).toEqual([]);
        });
    });
});
