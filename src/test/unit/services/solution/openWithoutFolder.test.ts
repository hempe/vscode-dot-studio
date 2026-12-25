// #103: a solution file opened in a window without a folder opens the solution, like Visual Studio: the window reopens on its folder
// (vscode.openFolder, same window) and that solution is the one the Solution Explorer opens there
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
    closed: [] as string[],
    activeSolution: undefined as { solutionPath: string; projects: Map<string, unknown> } | undefined,
};
vi.mock('vscode', () => ({
    workspace: {
        get workspaceFolders() { return vs.folders; },
        get textDocuments() { return vs.documents; },
        getConfiguration: () => ({ get: (key: string, fallback: unknown) => (key === 'openFolderOfFile' && vs.setting !== undefined ? vs.setting : fallback) }),
    },
    window: {
        // the open editors' tabs: hidden documents (output channels) are not in them
        get tabGroups() {
            return {
                all: [{ tabs: vs.documents.filter(d => !d.hidden).map(d => ({ isDirty: d.isDirty, input: { uri: d.uri } })) }],
                close: async (tabs: Array<{ input: { uri: { fsPath: string } } }>) => {
                    vs.closed.push(...tabs.map(tab => tab.input.uri.fsPath));
                    vs.documents = vs.documents.filter(d => !tabs.some(tab => tab.input.uri.fsPath === d.uri.fsPath));
                    return true;
                },
            };
        },
        get activeTextEditor() { return vs.active ? { document: vs.active } : undefined; },
        onDidChangeActiveTextEditor: (listener: (editor: { document: Doc } | undefined) => void) => { vs.editorListener = listener; return { dispose() {} }; },
        showWarningMessage: async (message: string) => { vs.warnings.push(message); return vs.answer; },
        showInformationMessage: async (message: string) => { vs.infos.push(message); return vs.answer; },
    },
    commands: { executeCommand: async (command: string, ...args: unknown[]) => { vs.executed.push({ command, args }); } },
    Uri: { file: (fsPath: string) => ({ scheme: 'file', fsPath }) },
}));

vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => vs.activeSolution } }));

import { waitFor } from '@testing-library/react';
import { explainNoDotnetFiles, explainNoFolder, openFileWithoutFolder, placeToOpen, registerOpenWithoutFolder } from '../../../../services/solution/openWithoutFolder';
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
        Object.assign(vs, { folders: [], documents: [], active: undefined, setting: true, executed: [], warnings: [], infos: [], answer: undefined, editorListener: undefined, closed: [], activeSolution: undefined });
    });
    afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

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

    describe('in a window with another folder or solution: a new window, as Visual Studio opens a new instance per solution (#136)', () => {
        let other: string;
        beforeEach(() => {
            other = fs.mkdtempSync(path.join(os.tmpdir(), 'open-other-folder-'));
            vs.folders = [{ uri: { fsPath: other } }];
            vs.activeSolution = { solutionPath: path.join(other, 'Shop.sln'), projects: new Map([[path.join(other, 'Web', 'Web.csproj'), {}]]) };
        });
        afterEach(() => { fs.rmSync(other, { recursive: true, force: true }); });

        it('opens a new window on the file\'s folder with that solution; this window keeps its folder, the file\'s tab goes', async () => {
            const file = write('App.sln');
            write('Other.slnx', '<Solution />');
            vs.documents = [doc(path.join(other, 'Program.cs'), true), doc(file)];
            expect(await openFileWithoutFolder(state, doc(file).uri)).toBe(true);
            expect(openedFolder()?.args).toEqual([{ scheme: 'file', fsPath: root }, { forceNewWindow: true }]);
            // The new window opens that solution, not the pick of the two
            expect(await takePendingOpen(state, root)).toBe(file);
            // The running window as it was: no question about its unsaved editor (it stays), the text tab VS Code opened is closed
            expect(vs.warnings).toEqual([]);
            expect(vs.closed).toEqual([file]);
            expect(vs.documents.map(d => d.uri.fsPath)).toEqual([path.join(other, 'Program.cs')]);
        });

        it('a project: the new window is on the folder of the solution that lists it', async () => {
            write('App.slnx', '<Solution>\n  <Project Path="Api/Api.csproj" />\n</Solution>\n');
            const project = write('Api/Api.csproj', '<Project Sdk="Microsoft.NET.Sdk" />');
            expect(await openFileWithoutFolder(state, doc(project).uri)).toBe(true);
            expect(openedFolder()?.args).toEqual([{ scheme: 'file', fsPath: root }, { forceNewWindow: true }]);
            expect(await takePendingOpen(state, root)).toBe(path.join(root, 'App.slnx'));
        });

        it('a solution file inside the window\'s folder stays text (a click in the Explorer, to edit it)', async () => {
            vs.folders = [{ uri: { fsPath: root } }];
            expect(await openFileWithoutFolder(state, doc(write('src/App.sln')).uri)).toBe(false);
            expect(openedFolder()).toBeUndefined();
            expect(vs.closed).toEqual([]);
        });

        it('a project of the open solution outside its folder (Edit Project File) stays text', async () => {
            const shared = write('Shared/Shared.csproj', '<Project Sdk="Microsoft.NET.Sdk" />');
            vs.activeSolution!.projects.set(shared, {});
            expect(await openFileWithoutFolder(state, doc(shared).uri)).toBe(false);
            expect(openedFolder()).toBeUndefined();
        });

        it('not when the setting is off', async () => {
            vs.setting = false;
            expect(await openFileWithoutFolder(state, doc(write('App.sln')).uri)).toBe(false);
            expect(openedFolder()).toBeUndefined();
        });

        it('also when the file is opened after the activation (a double-click, `code App.sln` into the running window)', async () => {
            registerOpenWithoutFolder({ globalState: state, subscriptions: [] } as never);
            const file = write('App.slnx', '<Solution />');
            vs.editorListener?.({ document: doc(file) });
            await waitFor(() => expect(openedFolder()?.args).toEqual([{ scheme: 'file', fsPath: root }, { forceNewWindow: true }]));
        });
    });

    describe('placeToOpen', () => {
        const base = { workspaceFolders: ['/w/shop'], file: '/w/app/App.sln', folder: '/w/app', target: '/w/app/App.sln' };
        it('an empty window takes it (reopens on the folder)', () => {
            expect(placeToOpen({ ...base, workspaceFolders: [] })).toBe('thisWindow');
        });
        it('a window on another folder: a new window', () => {
            expect(placeToOpen(base)).toBe('newWindow');
            expect(placeToOpen({ ...base, activeSolution: { solutionPath: '/w/shop/Shop.sln', has: () => false } })).toBe('newWindow');
        });
        it('a window already on the file\'s folder, the file in one of its folders, or the open solution and its projects: nothing', () => {
            expect(placeToOpen({ ...base, workspaceFolders: ['/w/shop', '/w/app'] })).toBe('none');
            expect(placeToOpen({ ...base, workspaceFolders: ['/w'] })).toBe('none');
            expect(placeToOpen({ ...base, file: '/w/lib/Lib.csproj', folder: '/w/shop', target: '/w/shop/Shop.sln' })).toBe('none');
            expect(placeToOpen({ ...base, activeSolution: { solutionPath: '/w/app/App.sln', has: () => false } })).toBe('none');
            expect(placeToOpen({ ...base, file: '/w/lib/Lib.csproj', activeSolution: { solutionPath: '/w/shop/Shop.sln', has: file => file === '/w/lib/Lib.csproj' } })).toBe('none');
        });
        it('a folder whose name starts with two dots is not above', () => {
            expect(placeToOpen({ ...base, workspaceFolders: ['/w/shop'], file: '/w/shop/..app/App.sln', folder: '/w/shop/..app' })).toBe('none');
        });
        it('Windows and macOS: paths in any case are the same', () => {
            expect(placeToOpen({ ...base, workspaceFolders: ['/W/APP'] }, 'win32')).toBe('none');
            expect(placeToOpen({ ...base, workspaceFolders: ['/W/APP'] }, 'linux')).toBe('newWindow');
        });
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
