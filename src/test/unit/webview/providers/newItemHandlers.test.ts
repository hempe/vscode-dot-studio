// New File, New Folder and Add New Item... of the Solution Explorer: the name row the webview shows, then the file or
// folder created on disk in a temp folder, with the parent kept expanded
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

const ui = { errors: [] as string[] };

vi.mock('vscode', () => ({
    Uri: { file: (p: string) => ({ fsPath: p }) },
    EventEmitter: class { event = () => ({ dispose: () => { } }); fire() { } dispose() { } },
    workspace: {
        workspaceFolders: undefined,
        getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
    },
    window: {
        showErrorMessage: async (message: string) => { ui.errors.push(message); },
        showWarningMessage: async () => undefined,
        showInformationMessage: async () => undefined,
    },
    commands: { executeCommand: async () => undefined },
}));

const solution = { solutionPath: '/ws/App.sln', projects: new Map<string, unknown>() };
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => solution } }));

// The template wizard is a webview panel of its own
const wizards: { folder: string; projectPath: string; onCreated?: unknown }[] = [];
const solutionItemWizards: string[] = [];
vi.mock('../../../../webview/providers/TemplateWizardPanel', () => ({
    openNewItemWizard: (_context: unknown, folder: string, projectPath: string, _placement: unknown, onCreated?: unknown) => { wizards.push({ folder, projectPath, ...(onCreated ? { onCreated } : {}) }); },
    openNewSolutionItemWizard: async (_context: unknown, nodeId: string) => { solutionItemWizards.push(nodeId); },
    openNewProjectWizard: async () => undefined,
    // Not opened here, but the loader binds every wizard (a Vitest mock refuses a name it lacks)
    openNewSolutionWizard: undefined,
}));

import {
    getContainerDirectory, handleAddFileAction, handleAddFolderAction, handleAddNewItemAction, handleCreateFileAction,
    handleCreateFolderAction, NewItemHost,
} from '../../../../webview/providers/solution/newItemHandlers';
import { NodeIdService } from '../../../../services/solution/nodeIdService';
import { initFeatures } from '../../../../features/loaders';

// The wizard's loader needs the context activate() hands over
beforeAll(() => { initFeatures({} as never); });
import { NodeIdString } from '../../../../types/nodeId';
import { expansionStateKey } from '../../../../services/solution/solutionExpansionService';

let dir: string;
let projectPath: string;
let posted: any[];
let refreshes: string[];
let state: Map<string, unknown>;
let host: NewItemHost;
const at = (...parts: string[]) => path.join(dir, ...parts);
const expanded = () => ((state.get('solutionTreeExpandedBySolution') as Record<string, NodeIdString[]> | undefined)?.[expansionStateKey('/ws/App.sln')] ?? []) as NodeIdString[];

beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => { });
    ui.errors = [];
    wizards.length = 0;
    solutionItemWizards.length = 0;
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'new-item-')));
    projectPath = at('App', 'App.csproj');
    fs.mkdirSync(at('App', 'Models'), { recursive: true });
    fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk" />');
    solution.projects = new Map([[projectPath, {}]]);
    posted = [];
    refreshes = [];
    state = new Map<string, unknown>([['solutionTreeExpandedBySolution', { [expansionStateKey('/ws/App.sln')]: [] }]]);
    host = {
        webview: { postMessage: async (message: unknown) => { posted.push(message); return true; } } as any,
        context: { workspaceState: { get: (key: string, fallback: unknown) => state.get(key) ?? fallback, update: async (key: string, value: unknown) => { state.set(key, value); } } } as any,
        refreshTree: async (reason: string) => { refreshes.push(reason); },
    };
});
afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
});

describe('where new items go', () => {
    it('a folder node: into the folder', () => {
        expect(getContainerDirectory(NodeIdService.generateFolderId(at('App', 'Models')))).toBe(at('App', 'Models'));
    });

    it('a project node: into the project folder', () => {
        expect(getContainerDirectory(NodeIdService.generateProjectId(projectPath))).toBe(at('App'));
    });

    it('a file or the solution: nowhere', () => {
        expect(getContainerDirectory(NodeIdService.generateFileId(at('App', 'Program.cs')))).toBeUndefined();
        expect(getContainerDirectory(NodeIdService.generateSolutionId(at('App.sln')))).toBeUndefined();
    });
});

describe('Add New Item...', () => {
    it('opens the template wizard for the folder and its project', async () => {
        await handleAddNewItemAction(NodeIdService.generateFolderId(at('App', 'Models')));
        expect(wizards).toEqual([{ folder: at('App', 'Models'), projectPath }]);
    });

    it('passes on what to do with the new file (the Solution Explorer selects it, #124)', async () => {
        const onCreated = vi.fn();
        await handleAddNewItemAction(NodeIdService.generateFolderId(at('App', 'Models')), undefined, onCreated);
        expect(wizards).toEqual([{ folder: at('App', 'Models'), projectPath, onCreated }]);
    });

    it('opens the wizard at the project folder for a project node', async () => {
        await handleAddNewItemAction(NodeIdService.generateProjectId(projectPath));
        expect(wizards).toEqual([{ folder: at('App'), projectPath }]);
    });

    it('on the solution and on a solution folder: the wizard for a solution item, as in Visual Studio', async () => {
        const solutionId = NodeIdService.generateSolutionId(at('App.sln'));
        const folderId = NodeIdService.generateSolutionFolderId('Tools', at('App.sln'), '{99999999-9999-9999-9999-999999999999}');
        await handleAddNewItemAction(solutionId);
        await handleAddNewItemAction(folderId);
        expect(solutionItemWizards).toEqual([solutionId, folderId]);
        expect(wizards).toEqual([]);
    });

    it('opens nothing for a folder outside every project', async () => {
        fs.mkdirSync(at('loose'));
        await handleAddNewItemAction(NodeIdService.generateFolderId(at('loose')));
        expect(wizards).toEqual([]);
    });
});

describe('New File and New Folder: the name row', () => {
    it('New File shows an empty file row under the folder for the name', async () => {
        const parent = NodeIdService.generateFolderId(at('App', 'Models'));
        await handleAddFileAction(parent, host);
        expect(posted).toHaveLength(1);
        expect(posted[0].type).toBe('addTemporaryNode');
        expect(posted[0].payload).toMatchObject({ parentNodeId: parent, nodeType: 'file' });
        expect(NodeIdService.parse(posted[0].payload.nodeId)).toMatchObject({ type: 'temporary', path: at('App', 'Models'), nodeType: 'file' });
    });

    it('New Folder shows an empty folder row under the project for the name', async () => {
        const parent = NodeIdService.generateProjectId(projectPath);
        await handleAddFolderAction(parent, host);
        expect(posted[0].payload).toMatchObject({ parentNodeId: parent, nodeType: 'folder' });
        expect(NodeIdService.parse(posted[0].payload.nodeId)).toMatchObject({ type: 'temporary', path: at('App'), nodeType: 'folder' });
    });

    it('shows an error on a node that cannot hold files', async () => {
        const fileNode = NodeIdService.generateFileId(at('App', 'Program.cs'));
        await handleAddFileAction(fileNode, host);
        await handleAddFolderAction(fileNode, host);
        expect(posted).toEqual([]);
        expect(ui.errors).toEqual(['Error adding file: invalid parent path', 'Error adding folder: invalid parent path']);
    });
});

describe('New File: the name entered', () => {
    const parent = () => NodeIdService.generateFolderId(at('App', 'Models'));

    it('creates the empty file and keeps the folder expanded', async () => {
        await handleCreateFileAction(parent(), 'Order.cs', host);
        expect(fs.readFileSync(at('App', 'Models', 'Order.cs'), 'utf8')).toBe('');
        expect(expanded()).toEqual([parent()]);
        expect(ui.errors).toEqual([]);
    });

    it('leaves the expanded folders as they are when the folder already was', async () => {
        state.set('solutionTreeExpandedBySolution', { [expansionStateKey('/ws/App.sln')]: [parent()] });
        await handleCreateFileAction(parent(), 'Order.cs', host);
        expect(expanded()).toEqual([parent()]);
    });

    it('refuses an invalid name and creates nothing', async () => {
        await handleCreateFileAction(parent(), 'a/b.cs', host);
        expect(ui.errors).toEqual(['Cannot create "a/b.cs": A name cannot contain / or \\.']);
        expect(fs.readdirSync(at('App', 'Models'))).toEqual([]);
        // The name row goes, as after Escape (the webview sends the row's id, whose path is the folder): a refused row left in the tree took no more keys (#39)
        expect(posted).toEqual([{ type: 'removeTemporaryNode', payload: { nodeId: parent() } }]);
    });

    it('says the file already exists and keeps its content', async () => {
        fs.writeFileSync(at('App', 'Models', 'Order.cs'), 'class Order { }');
        await handleCreateFileAction(parent(), 'Order.cs', host);
        expect(ui.errors).toEqual(['Error creating file: Order.cs already exists']);
        expect(fs.readFileSync(at('App', 'Models', 'Order.cs'), 'utf8')).toBe('class Order { }');
        // The name row goes, as after Escape (the webview sends the row's id, whose path is the folder): a refused row left in the tree took no more keys (#39)
        expect(posted).toEqual([{ type: 'removeTemporaryNode', payload: { nodeId: parent() } }]);
    });
});

describe('New Folder: the name entered', () => {
    const parent = () => NodeIdService.generateFolderId(at('App', 'Models'));

    it('creates the folder, removes the name row and refreshes the tree with the parent expanded', async () => {
        await handleCreateFolderAction(parent(), 'Orders', host);
        expect(fs.statSync(at('App', 'Models', 'Orders')).isDirectory()).toBe(true);
        expect(posted).toEqual([{ type: 'removeTemporaryNodes', payload: { parentPath: at('App', 'Models') } }]);
        expect(expanded()).toEqual([parent()]);
        expect(refreshes).toEqual(['folder creation: Orders', 'Folder created: Orders']);
    });

    it('refreshes once when the parent already was expanded', async () => {
        state.set('solutionTreeExpandedBySolution', { [expansionStateKey('/ws/App.sln')]: [parent()] });
        await handleCreateFolderAction(parent(), 'Orders', host);
        expect(refreshes).toEqual(['folder creation: Orders']);
    });

    it('refuses an invalid name and creates nothing', async () => {
        await handleCreateFolderAction(parent(), 'bad?', host);
        expect(ui.errors).toEqual(['Cannot create "bad?": A name cannot contain any of the characters < > : " | ? *.']);
        expect(fs.readdirSync(at('App', 'Models'))).toEqual([]);
        expect(refreshes).toEqual([]);
        // The name row goes, as after Escape (the webview sends the row's id, whose path is the folder): a refused row left in the tree took no more keys (#39)
        expect(posted).toEqual([{ type: 'removeTemporaryNode', payload: { nodeId: parent() } }]);
    });

    it('says the folder already exists', async () => {
        fs.mkdirSync(at('App', 'Models', 'Orders'));
        await handleCreateFolderAction(parent(), 'Orders', host);
        expect(ui.errors).toEqual(['Error creating folder: Orders already exists']);
        expect(refreshes).toEqual([]);
        // The name row goes, as after Escape (the webview sends the row's id, whose path is the folder): a refused row left in the tree took no more keys (#39)
        expect(posted).toEqual([{ type: 'removeTemporaryNode', payload: { nodeId: parent() } }]);
    });
});
