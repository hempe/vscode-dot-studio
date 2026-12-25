// The Solution Explorer's host side: what the tree's messages and the native context menu's commands do, and what the tree gets back
type Listener = (value: any) => any;

const mockListeners: Record<string, Listener[]> = {};
const mockOn = (name: string) => (listener: Listener) => {
    (mockListeners[name] ??= []).push(listener);
    return { dispose: () => { mockListeners[name] = (mockListeners[name] ?? []).filter(entry => entry !== listener); } };
};
const fire = (name: string, value?: unknown) => [...(mockListeners[name] ?? [])].forEach(listener => listener(value));
const listening = (name: string) => (mockListeners[name] ?? []).length;

const mockExecuted: unknown[][] = [];
const mockShowInformationMessage = jest.fn();
const mockEditor: { current?: { document: { uri: { fsPath: string; scheme: string } } } } = {};
const mockActiveTab: { input?: unknown } = {};

jest.mock('vscode', () => {
    class TabInputText { constructor(readonly uri: unknown) { } }
    class TabInputCustom { constructor(readonly uri: unknown) { } }
    return {
        commands: { executeCommand: async (...args: unknown[]) => { mockExecuted.push(args); } },
        window: {
            get activeTextEditor() { return mockEditor.current; },
            get tabGroups() { return { activeTabGroup: { activeTab: mockActiveTab.input ? { input: mockActiveTab.input } : undefined } }; },
            onDidChangeActiveTextEditor: (listener: Listener) => mockOn('activeEditor')(listener),
            showInformationMessage: (...args: unknown[]) => mockShowInformationMessage(...args),
        },
        workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
        TabInputText,
        TabInputCustom,
        Uri: { joinPath: (_base: unknown, ...parts: string[]) => ({ toString: () => `ext/${parts.join('/')}` }), file: (fsPath: string) => ({ fsPath }) },
    };
}, { virtual: true });

jest.mock('../../../../webview/providers/views/SolutionWebview', () => ({ SolutionWebView: { getHtmlForWebview: () => '<html>tree</html>' } }));

let mockSolution: any;
const mockDiscover = jest.fn();
const mockOpenSolution = jest.fn(async (_path: string) => null);
const mockClosed = { path: undefined as string | undefined };
const mockReopen = jest.fn((_path: string): Promise<unknown> | undefined => undefined);
jest.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: {
        getActiveSolution: () => mockSolution,
        discoverAndInitializeSolution: () => mockDiscover(),
        openSolution: (p: string) => mockOpenSolution(p),
        get closedSolutionPath() { return mockClosed.path; },
        reopenIfReappeared: (p: string) => mockReopen(p),
    },
}));
jest.mock('../../../../services/solution/workspaceFolders', () => ({ solutionWorkspaceFolder: () => ({ uri: { fsPath: '/repo' } }) }));
const mockTrackActiveItem = { on: false };
const mockPreviewSelectedItems = { on: false };
jest.mock('../../../../services/shared/settings', () => ({ Settings: { trackActiveItem: () => mockTrackActiveItem.on, previewSelectedItems: () => mockPreviewSelectedItems.on } }));

const mockShowAllFiles = { on: false, setSolution: jest.fn(), toggle: jest.fn(async () => { mockShowAllFiles.on = !mockShowAllFiles.on; }) };
jest.mock('../../../../services/solution/showAllFiles', () => ({
    ShowAllFiles: {
        isOn: () => mockShowAllFiles.on,
        setSolution: (...args: unknown[]) => mockShowAllFiles.setSolution(...args),
        toggle: () => mockShowAllFiles.toggle(),
    },
}));

let mockTree: any[] = [];
const mockBuildTree = jest.fn(async () => mockTree);
jest.mock('../../../../services/solution/solutionTreeService', () => ({
    SolutionTreeService: {
        buildSolutionTree: () => mockBuildTree(),
        findNodeById: (id: string, nodes: any[]) => {
            const find = (list: any[]): any => {
                for (const node of list) {
                    if (node.nodeId === id) {
                        return node;
                    }
                    const child = find(node.children ?? []);
                    if (child) {
                        return child;
                    }
                }
                return null;
            };
            return find(nodes);
        },
    },
}));

const mockActions = { handleProjectAction: jest.fn(), handleMultiAction: jest.fn(), moveNodes: jest.fn() };
jest.mock('../../../../services/solution/solutionActionService', () => ({
    SolutionActionService: {
        multiSelectActions: ['deleteFile', 'removeProject', 'removeSolutionItem', 'removeDependency', 'copy', 'cut', 'build', 'rebuild', 'clean'],
        handleProjectAction: (...args: unknown[]) => mockActions.handleProjectAction(...args),
        handleMultiAction: (...args: unknown[]) => mockActions.handleMultiAction(...args),
        moveNodes: (...args: unknown[]) => mockActions.moveNodes(...args),
    },
}));

const mockExpansion: Record<string, jest.Mock> = {
    restoreExpansionStates: jest.fn(async () => undefined),
    openSolutionFolders: jest.fn(() => true),
    openSolutionFolderPaths: jest.fn(() => []),
    solutionFolderPath: jest.fn(() => undefined),
    pathsAfterMove: jest.fn(() => []),
    revealDrop: jest.fn(async () => []),
    handleExpandNode: jest.fn(async () => undefined),
    handleCollapseNode: jest.fn(async () => undefined),
    collapseAll: jest.fn(),
    revealPath: jest.fn(async () => undefined),
};
jest.mock('../../../../services/solution/solutionExpansionService', () => ({
    SolutionExpansionService: new Proxy({}, { get: (_target, name: string) => (...args: unknown[]) => (mockExpansion as any)[name](...args) }),
}));

const mockNewItems = { addNewItem: jest.fn(), addFile: jest.fn(), addFolder: jest.fn(), createFile: jest.fn(), createFolder: jest.fn() };
jest.mock('../../../../webview/providers/solution/newItemHandlers', () => ({
    handleAddNewItemAction: (...args: unknown[]) => mockNewItems.addNewItem(...args),
    handleAddFileAction: (...args: unknown[]) => mockNewItems.addFile(...args),
    handleAddFolderAction: (...args: unknown[]) => mockNewItems.addFolder(...args),
    handleCreateFileAction: (...args: unknown[]) => mockNewItems.createFile(...args),
    handleCreateFolderAction: (...args: unknown[]) => mockNewItems.createFolder(...args),
}));

jest.mock('../../../../services/diagnostics/diagnosticsRollup', () => ({
    computeMarkers: (projects: unknown[], counts: unknown) => ({ projects: projects.length, counts }),
    scopeOf: (node: { name: string }) => ({ files: [node.name] }),
}));
jest.mock('../../../../services/project/items/projectItemsService', () => ({ ProjectItemsService: { instance: { get: () => undefined } } }));

const mockBuild = { setAvailable: jest.fn(), setAvailablePlatforms: jest.fn(), set: jest.fn(), setPlatform: jest.fn() };
jest.mock('../../../../services/build/buildConfiguration', () => ({
    BuildConfiguration: {
        active: 'Debug', activePlatform: 'Any CPU', available: ['Debug', 'Release'], availablePlatforms: ['Any CPU'],
        setAvailable: (...args: unknown[]) => mockBuild.setAvailable(...args),
        setAvailablePlatforms: (...args: unknown[]) => mockBuild.setAvailablePlatforms(...args),
        set: (...args: unknown[]) => mockBuild.set(...args),
        setPlatform: (...args: unknown[]) => mockBuild.setPlatform(...args),
    },
    solutionConfigurations: () => ['Debug', 'Release'],
    solutionPlatforms: () => ['Any CPU'],
}));
const mockStartup: Record<string, jest.Mock> = { updateContext: jest.fn(), activeProfileName: jest.fn(() => undefined) };
jest.mock('../../../../services/debug/startupProfiles/startupChoice', () => ({
    StartupChoice: {
        updateContext: (...args: unknown[]) => mockStartup.updateContext(...args),
        activeProfileName: (...args: unknown[]) => mockStartup.activeProfileName(...args),
    },
}));
const mockInvalidateStartup = jest.fn(async (_reason: string) => undefined);
jest.mock('../../../../services/debug/startupState', () => ({
    startupState: { invalidate: (reason: string) => mockInvalidateStartup(reason), snapshot: { projectPath: null, framework: null, profileCompound: false } },
}));

// Recent Projects and Solutions: one entry on the list, opening it is recorded
const mockOpenRecent = jest.fn(async (_file: string, _state: unknown, _options?: { newWindow?: boolean }) => undefined);
const mockSetPinned = jest.fn(async (_file: string, _pinned: boolean) => undefined);
jest.mock('../../../../services/solution/recentSolutionsCommand', () => ({ openRecent: (file: string, state: unknown, options?: { newWindow?: boolean }) => mockOpenRecent(file, state, options) }));
jest.mock('../../../../services/solution/recentSolutions', () => ({
    RecentSolutions: {
        list: () => ['/old/Legacy.sln'],
        entries: () => [{ file: '/old/Legacy.sln', pinned: false }],
        setPinned: (file: string, pinned: boolean) => mockSetPinned(file, pinned),
        has: (file: string) => file === '/old/Legacy.sln',
        onDidChange: () => ({ dispose() {} }),
    },
}));
import { SolutionWebviewProvider } from '../../../../webview/providers/SolutionWebviewProvider';
import { NodeIdService } from '../../../../services/solution/nodeIdService';
import { FOCUSED_NODE_TYPE_CONTEXT } from '../../../../core/contextMenus';
import { NodeIdString } from '../../../../types/nodeId';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { UnloadedProjects } from '../../../../services/solution/unloadedProjects';
import { filterHash } from '../../../../services/solution/solutionFilter';
import { SolutionBackendCmd, solutionBackendSchema } from '../../../../types/commands/backend';
import { Contract, contractTest, logged, requestContract, samplesOf } from '../../helpers/contractTest';

const fileA = NodeIdService.generateFileId('/repo/App/A.cs', '/repo/App/App.csproj');
const fileB = NodeIdService.generateFileId('/repo/App/B.cs', '/repo/App/App.csproj');
const projectId = NodeIdService.generateProjectId('/repo/App/App.csproj');
const solutionId = NodeIdService.generateSolutionId('/repo/Shop.sln');

function fakeSolution(solutionPath = '/repo/Shop.sln') {
    return {
        solutionPath,
        solutionFile: { projects: [] },
        projects: new Map([['/repo/App/App.csproj', { reloadFileTree: jest.fn(async () => undefined), refresh: jest.fn(async () => undefined), reevaluateItems: jest.fn(async () => undefined) }]]),
        refresh: jest.fn(async () => undefined),
        getActiveFramework: () => 'net10.0',
        forceRefreshAllProjects: jest.fn(async () => undefined),
        getProject: (_path: string) => undefined,
        onDidChange: (listener: Listener) => mockOn(`solutionChange:${solutionPath}`)(listener),
        onDidParse: (listener: Listener) => mockOn(`solutionParse:${solutionPath}`)(listener),
        onDidChangeProjectFrameworks: (listener: Listener) => mockOn(`projectFrameworks:${solutionPath}`)(listener),
        onDidClose: (listener: Listener) => mockOn(`solutionClose:${solutionPath}`)(listener),
    };
}

function fakeView() {
    const received: Listener[] = [];
    const view = {
        visible: true,
        description: undefined as string | undefined,
        posted: [] as any[],
        show: jest.fn(),
        webview: {
            html: '',
            options: undefined as any,
            postMessage: (message: unknown) => { view.posted.push(message); return Promise.resolve(true); },
            onDidReceiveMessage: (listener: Listener) => { received.push(listener); return { dispose: () => undefined }; },
        },
        onDidChangeVisibility: (listener: Listener) => mockOn('visibility')(listener),
        onDidDispose: (listener: Listener) => mockOn('viewDisposed')(listener),
        send: (message: unknown) => Promise.all(received.map(listener => listener(message))),
        ofType: (type: string) => view.posted.filter(message => message.type === type),
    };
    return view;
}

const framework = { setSolution: jest.fn(), getFrameworkOptions: () => [{ label: 'Auto', value: undefined }, { label: '.NET 10.0', value: 'net10.0' }], getActiveFramework: () => 'net10.0', setActiveFramework: jest.fn() };
const diagnostics = { counts: { errors: 1 }, onDidChange: (listener: Listener) => mockOn('diagnostics')(listener) };
const iconTheme = { themeRoot: undefined as any, payloadFor: () => ({ name: 'seti' }), onDidChange: (listener: Listener) => mockOn('iconTheme')(listener) };
const context = { workspaceState: { get: () => [], update: async () => undefined } };

/** Lets the debounced rebuild of the tree run */
const rebuild = () => jest.advanceTimersByTimeAsync(150);

function create() {
    const provider = new SolutionWebviewProvider({} as any, context as any, framework as any, diagnostics as any, iconTheme as any);
    const view = fakeView();
    provider.resolveWebviewView(view as any, {} as any, {} as any);
    return { provider, view };
}

/** A provider whose tree is loaded */
async function loaded() {
    const created = create();
    await rebuild();
    created.view.posted.length = 0;
    return created;
}

beforeAll(() => { jest.spyOn(console, 'error').mockImplementation(() => undefined); });
beforeEach(() => {
    jest.useFakeTimers();
    for (const key of Object.keys(mockListeners)) {
        delete mockListeners[key];
    }
    mockExecuted.length = 0;
    mockSolution = fakeSolution();
    mockTree = [
        { nodeId: solutionId, type: 'solution', name: 'Shop', children: [{ nodeId: projectId, type: 'project', name: 'App', children: [{ nodeId: fileA, type: 'file', name: 'A.cs' }] }] },
    ];
    mockEditor.current = undefined;
    mockActiveTab.input = undefined;
    mockTrackActiveItem.on = false;
    mockClosed.path = undefined;
    mockPreviewSelectedItems.on = false;
    mockShowAllFiles.on = false;
    iconTheme.themeRoot = undefined;
    jest.clearAllMocks();
});
afterEach(() => { jest.useRealTimers(); });

describe('loading the tree', () => {
    it('loads the solution once the view opens and sends the tree, its markers, the toolbar and the icon theme', async () => {
        const { view } = create();
        expect(view.webview.html).toBe('<html>tree</html>');
        expect(view.webview.options).toEqual({ enableScripts: true, localResourceRoots: [expect.anything()] });
        await rebuild();
        expect(view.posted.map(message => message.type)).toEqual(['toolbarState', 'solutionData', 'diagnostics', 'toolbarState', 'iconTheme']);
        expect(view.ofType('solutionData')[0].payload).toEqual({ projects: mockTree });
        expect(view.ofType('diagnostics')[0].payload).toEqual({ markers: { projects: 1, counts: { errors: 1 } } });
        expect(view.ofType('toolbarState')[0].payload).toMatchObject({
            configuration: 'Debug', configurations: ['Debug', 'Release'], startup: 'net10.0', showAllFiles: false,
            frameworks: [{ value: '', label: 'Auto', checked: false }, { value: 'net10.0', label: '.NET 10.0', checked: true }],
        });
        expect(view.ofType('iconTheme')[0].payload).toEqual({ theme: { name: 'seti' } });
        expect(view.description).toBe('Debug · net10.0');
        expect(mockBuild.setAvailable).toHaveBeenCalledWith(['Debug', 'Release']);
        expect(mockShowAllFiles.setSolution).toHaveBeenCalledWith('/repo/Shop.sln');
    });

    it('shows the startup profile next to the title while one is active', async () => {
        mockStartup.activeProfileName.mockReturnValue('Both');
        const { view } = create();
        await rebuild();
        expect(view.description).toBe('Debug · Both');
    });

    it('lets the webview load the files of the icon theme', () => {
        iconTheme.themeRoot = { toString: () => 'theme-root' };
        const { view } = create();
        expect(view.webview.options.localResourceRoots).toHaveLength(2);
    });

    it('finds the solution of the workspace when none is open, and sends an empty tree when there is none', async () => {
        mockSolution = undefined;
        mockDiscover.mockResolvedValue(undefined);
        const { view } = create();
        await rebuild();
        expect(mockDiscover).toHaveBeenCalled();
        expect(view.ofType('solutionData')).toEqual([{ type: 'solutionData', payload: { projects: [] } }]);
    });

    it('sends an empty tree for a solution file that could not be read', async () => {
        mockSolution.solutionFile = undefined;
        const { view } = create();
        await rebuild();
        expect(view.ofType('solutionData')[0].payload).toEqual({ projects: [] });
        expect(mockBuildTree).not.toHaveBeenCalled();
    });

    it('shows an error and hides the loading bar when the tree cannot be built', async () => {
        mockBuildTree.mockRejectedValueOnce(new Error('broken'));
        const { view } = create();
        await rebuild();
        expect(view.posted.filter(message => message.type !== 'toolbarState'))
            .toEqual([{ type: 'error', payload: { message: 'broken' } }, { type: 'hideLoading' }]);
    });

    it('listens to a solution once, refreshing the startup launches and tests, and rebuilds when it changes', async () => {
        const { provider, view } = await loaded();
        provider.refresh();
        await rebuild();
        expect(mockStartup.updateContext).toHaveBeenCalledTimes(1);
        expect(mockExecuted).toContainEqual(['shinobi.internal.refreshTests']);
        expect(listening('solutionChange:/repo/Shop.sln')).toBe(1);

        view.posted.length = 0;
        fire('solutionChange:/repo/Shop.sln');
        await rebuild();
        expect(view.ofType('solutionData')).toHaveLength(1);
        fire('solutionParse:/repo/Shop.sln');
        expect(mockInvalidateStartup.mock.calls.map(([reason]) => reason)).toEqual(['solution opened', 'project list']);
    });

    it('writes the Startup configuration again when a project\'s target frameworks change, with the framework picked for the solution (#57)', async () => {
        const { DebugConfigService } = require('../../../../services/debug/debugConfigService');
        const { FrameworkChoice } = require('../../../../services/project/frameworkChoice');
        const changed = jest.spyOn(DebugConfigService, 'startupFrameworksChanged').mockResolvedValue(undefined);
        jest.spyOn(FrameworkChoice, 'get').mockImplementation(solutionPath => solutionPath === '/repo/Shop.sln' ? 'net8.0' : undefined);
        try {
            await loaded();
            fire('projectFrameworks:/repo/Shop.sln', '/repo/App/App.csproj');
            expect(changed).toHaveBeenCalledWith('/repo/App/App.csproj', 'net8.0');
        } finally {
            jest.restoreAllMocks();
            jest.spyOn(console, 'error').mockImplementation(() => undefined);
        }
    });

    it('listens to the new solution instead after it was replaced', async () => {
        const { provider } = await loaded();
        mockSolution = fakeSolution('/repo/Renamed.sln');
        provider.refresh();
        await rebuild();
        expect(listening('solutionChange:/repo/Shop.sln')).toBe(0);
        expect(listening('solutionParse:/repo/Shop.sln')).toBe(0);
        expect(listening('solutionChange:/repo/Renamed.sln')).toBe(1);
    });

    it('sends the loaded tree again without rebuilding it when the webview asks', async () => {
        const { view } = await loaded();
        await view.send({ type: 'getSolutionData' });
        expect(view.ofType('solutionData')).toHaveLength(1);
        expect(mockBuildTree).toHaveBeenCalledTimes(1);
    });

    it('a page that loads again (it asks for the tree) gets the icon theme again: it starts without one (#55)', async () => {
        const { view } = await loaded();
        await view.send({ type: 'getSolutionData' });
        expect(view.ofType('iconTheme')).toEqual([{ type: 'iconTheme', payload: { theme: { name: 'seti' } } }]);
    });

    it('a new icon theme from another extension (its folder reloads the page) reaches the reloaded page (#55)', async () => {
        const { view } = await loaded();
        iconTheme.themeRoot = { toString: () => 'other-theme-root' };
        fire('iconTheme');
        // The page reloads for the new resource folder and asks for the tree again: the theme is sent once more
        await view.send({ type: 'getSolutionData' });
        expect(view.ofType('iconTheme')).toHaveLength(2);
    });

    it('sends new markers when the diagnostics change, and the icon theme when it changes', async () => {
        const { view } = await loaded();
        fire('diagnostics');
        fire('iconTheme');
        expect(view.posted.map(message => message.type)).toEqual(['diagnostics', 'iconTheme']);
    });

    it('sends nothing when no view is open', () => {
        const provider = new SolutionWebviewProvider({} as any, context as any, framework as any, diagnostics as any, iconTheme as any);
        fire('diagnostics');
        fire('iconTheme');
        provider.handleFileChange('/repo/Shop.sln', 'deleted');
        expect(SolutionWebviewProvider.Instance).toBe(provider);
    });
});

describe('the active file', () => {
    it('tells the tree the file of the editor on load and whenever it changes', async () => {
        mockEditor.current = { document: { uri: { fsPath: '/repo/App/A.cs', scheme: 'file' } } };
        const { view } = create();
        expect(view.posted).toEqual([{ type: 'activeFileChanged', payload: { filePath: '/repo/App/A.cs' } }]);
        fire('activeEditor', { document: { uri: { fsPath: '/repo/App/B.cs' } } });
        expect(view.posted[1]).toEqual({ type: 'activeFileChanged', payload: { filePath: '/repo/App/B.cs' } });
        fire('activeEditor', undefined);
        expect(view.posted).toHaveLength(2);
    });

    it('selects the file of a new editor quietly when tracking the active item is on', async () => {
        mockTrackActiveItem.on = true;
        mockExpansion.revealPath.mockResolvedValue(fileB);
        const { view } = await loaded();
        mockEditor.current = { document: { uri: { fsPath: '/repo/App/B.cs', scheme: 'file' } } };
        fire('activeEditor', mockEditor.current);
        await jest.advanceTimersByTimeAsync(0);
        expect(view.ofType('selectNode')).toEqual([{ type: 'selectNode', payload: { nodeId: fileB, focus: false } }]);
        expect(view.show).not.toHaveBeenCalled();
    });

    it('stops listening to the editor when the view is disposed or resolved again', async () => {
        const { provider } = create();
        expect(listening('activeEditor')).toBe(1);
        provider.resolveWebviewView(fakeView() as any, {} as any, {} as any);
        expect(listening('activeEditor')).toBe(1);
        fire('viewDisposed');
        expect(listening('activeEditor')).toBe(0);
    });
});

describe('Refresh (the toolbar button)', () => {
    it('reads the solution, every project and its MSBuild items again, then the tree', async () => {
        const { provider } = await loaded();
        await provider.refreshFromDisk();
        const project = mockSolution.projects.get('/repo/App/App.csproj');
        expect(mockSolution.refresh).toHaveBeenCalled();
        expect(project.refresh).toHaveBeenCalled();
        expect(project.reevaluateItems).toHaveBeenCalled();
    });

    it('does nothing without a solution', async () => {
        const { provider } = await loaded();
        mockSolution = undefined;
        await expect(provider.refreshFromDisk()).resolves.toBeUndefined();
    });
});

describe('Sync with Active Document', () => {
    it('selects and focuses the file of the active editor', async () => {
        mockExpansion.revealPath.mockResolvedValue(fileA);
        const { provider, view } = await loaded();
        mockEditor.current = { document: { uri: { fsPath: '/repo/App/A.cs', scheme: 'file' } } };
        await provider.syncWithActiveDocument();
        expect(view.show).toHaveBeenCalledWith(false);
        expect(view.ofType('selectNode')).toEqual([{ type: 'selectNode', payload: { nodeId: fileA, focus: true } }]);
        expect(view.ofType('solutionData')).toHaveLength(1);
    });

    it('uses the file of the active custom editor tab', async () => {
        mockExpansion.revealPath.mockResolvedValue(fileA);
        const { provider, view } = await loaded();
        const vscode = jest.requireMock('vscode');
        mockActiveTab.input = new vscode.TabInputCustom({ fsPath: '/repo/App/A.resx', scheme: 'file' });
        await provider.syncWithActiveDocument();
        expect(mockExpansion.revealPath).toHaveBeenCalledWith('/repo/App/A.resx', expect.anything(), expect.anything());
        expect(view.ofType('selectNode')).toHaveLength(1);
    });

    it('says when the file is not part of the solution', async () => {
        mockExpansion.revealPath.mockResolvedValue(undefined);
        const { provider, view } = await loaded();
        mockEditor.current = { document: { uri: { fsPath: '/tmp/notes.txt', scheme: 'file' } } };
        await provider.syncWithActiveDocument();
        expect(mockShowInformationMessage).toHaveBeenCalledWith('notes.txt is not part of the solution.');
        expect(view.posted).toEqual([]);
    });

    it('does nothing for an editor that is no file', async () => {
        const { provider } = await loaded();
        mockEditor.current = { document: { uri: { fsPath: 'Untitled-1', scheme: 'untitled' } } };
        await provider.syncWithActiveDocument();
        expect(mockExpansion.revealPath).not.toHaveBeenCalled();
    });
});

describe('tree messages', () => {
    it('remembers the focused node for key bindings and tells VS Code its type', async () => {
        const { provider, view } = await loaded();
        await view.send({ type: 'treeFocusChanged', payload: { nodeId: fileA, nodeType: 'file' } });
        expect(provider.focusedNodeId).toBe(fileA);
        expect(mockExecuted).toContainEqual(['setContext', FOCUSED_NODE_TYPE_CONTEXT, 'file']);
        await view.send({ type: 'treeFocusChanged', payload: {} });
        expect(mockExecuted[mockExecuted.length - 1]).toEqual(['setContext', FOCUSED_NODE_TYPE_CONTEXT, '']);
    });

    it('Preview Selected Items: a focused file opens in the preview tab, the focus staying in the tree', async () => {
        mockPreviewSelectedItems.on = true;
        const { view } = await loaded();
        await view.send({ type: 'treeFocusChanged', payload: { nodeId: fileA, nodeType: 'file' } });
        jest.advanceTimersByTime(500);
        const open = mockExecuted.find(args => args[0] === 'vscode.open') as [string, { fsPath: string }, unknown] | undefined;
        expect(open?.[1].fsPath).toBe('/repo/App/A.cs');
        expect(open?.[2]).toEqual({ preview: true, preserveFocus: true });
    });

    it('Preview Selected Items: a file missing on disk is not previewed (the editor would only say it was not found)', async () => {
        mockPreviewSelectedItems.on = true;
        mockTree[0].children[0].children[0].itemState = 'missing';
        const { view } = await loaded();
        await view.send({ type: 'treeFocusChanged', payload: { nodeId: fileA, nodeType: 'file' } });
        jest.advanceTimersByTime(500);
        expect(mockExecuted.some(args => args[0] === 'vscode.open')).toBe(false);
    });

    it('Preview Selected Items off: a focused file opens nothing', async () => {
        const { view } = await loaded();
        await view.send({ type: 'treeFocusChanged', payload: { nodeId: fileA, nodeType: 'file' } });
        jest.advanceTimersByTime(500);
        expect(mockExecuted.some(args => args[0] === 'vscode.open')).toBe(false);
    });

    it('forgets the focused node when the view is hidden', async () => {
        const { provider, view } = await loaded();
        await view.send({ type: 'treeFocusChanged', payload: { nodeId: fileA, nodeType: 'file' } });
        view.visible = false;
        fire('visibility');
        expect(provider.focusedNodeId).toBeUndefined();
        expect(mockExecuted[mockExecuted.length - 1]).toEqual(['setContext', FOCUSED_NODE_TYPE_CONTEXT, '']);
    });

    it('expands and collapses nodes', async () => {
        const { view } = await loaded();
        await view.send({ type: 'expandNode', payload: { nodeId: projectId } });
        await view.send({ type: 'collapseNode', payload: { nodeId: projectId } });
        await view.send({ type: 'expandNode', payload: {} });
        expect(mockExpansion.handleExpandNode).toHaveBeenCalledWith(projectId, mockTree, expect.any(Function), context);
        expect(mockExpansion.handleCollapseNode).toHaveBeenCalledWith(projectId, mockTree, expect.any(Function), context);
        expect(mockExpansion.handleExpandNode).toHaveBeenCalledTimes(1);
    });

    it('runs the toolbar buttons and sets the configuration, platform or framework its menu picked', async () => {
        const { view } = await loaded();
        await view.send({ type: 'toolbarAction', payload: { action: 'debug' } });
        await view.send({ type: 'toolbarAction', payload: { action: 'setConfiguration', value: 'Release' } });
        await view.send({ type: 'toolbarAction', payload: { action: 'setPlatform', value: 'Any CPU' } });
        await view.send({ type: 'toolbarAction', payload: { action: 'setFramework', value: 'net10.0' } });
        await view.send({ type: 'toolbarAction', payload: { action: 'setFramework', value: 'net1.0' } });
        await view.send({ type: 'toolbarAction', payload: { action: 'workbench.action.quit' } });
        expect(mockExecuted).toContainEqual(['shinobi.solution.debug']);
        expect(mockExecuted).not.toContainEqual(['workbench.action.quit']);
        expect(mockBuild.set).toHaveBeenCalledWith('Release');
        expect(mockBuild.setPlatform).toHaveBeenCalledWith('Any CPU');
        expect(framework.setActiveFramework.mock.calls).toEqual([['net10.0']]);
        // The Dependencies tree and the toolbar follow the framework
        await rebuild();
        expect(view.ofType('solutionData')).toHaveLength(1);
    });

    it('ignores messages it does not know', async () => {
        const { view } = await loaded();
        await view.send({ type: 'somethingElse', payload: {} });
        expect(view.posted).toEqual([]);
    });

    describe('dropping nodes', () => {
        it('ignores a drop without nodes or target', async () => {
            const { view } = await loaded();
            await view.send({ type: 'moveNodes', payload: { nodeIds: 'x', targetNodeId: projectId } });
            await view.send({ type: 'moveNodes', payload: { nodeIds: [fileA] } });
            expect(mockActions.moveNodes).not.toHaveBeenCalled();
        });

        it('moves or copies the nodes, refreshes the tree and selects the moved nodes', async () => {
            mockActions.moveNodes.mockResolvedValue({ targetNodeId: projectId, paths: ['/repo/App/B.cs'] });
            mockExpansion.revealDrop.mockResolvedValueOnce([]).mockResolvedValueOnce([fileB]);
            const { provider, view } = await loaded();
            await view.send({ type: 'moveNodes', payload: { nodeIds: [fileA], targetNodeId: projectId, copy: true } });
            expect(mockActions.moveNodes).toHaveBeenCalledWith([fileA], projectId, true);
            expect(mockSolution.forceRefreshAllProjects).toHaveBeenCalled();
            await rebuild();
            // The moved file is not in the tree yet: it is looked for again with the next rebuild, the target opened once
            expect(view.ofType('selectNode')).toEqual([]);
            provider.refresh();
            await rebuild();
            expect(mockExpansion.revealDrop.mock.calls.map(call => call[3])).toEqual([true, false]);
            expect(view.ofType('selectNode')).toEqual([{ type: 'selectNode', payload: { nodeId: fileB, nodeIds: [fileB], focus: false, afterDrop: true } }]);
        });

        it('stops looking for moved nodes after a while', async () => {
            mockActions.moveNodes.mockResolvedValue({ targetNodeId: projectId, paths: [] });
            const { provider, view } = await loaded();
            await view.send({ type: 'moveNodes', payload: { nodeIds: [fileA], targetNodeId: projectId } });
            await rebuild();
            await jest.advanceTimersByTimeAsync(11000);
            provider.refresh();
            await rebuild();
            expect(mockExpansion.revealDrop).toHaveBeenCalledTimes(1);
        });

        it('opens a moved solution folder again under its new path', async () => {
            const folderId = NodeIdService.generateSolutionFolderId('Libs', '/repo/Shop.sln', '{A}');
            mockTree[0].children.push({ nodeId: folderId, type: 'solutionFolder', name: 'Libs' });
            mockActions.moveNodes.mockResolvedValue({ targetNodeId: projectId, paths: [] });
            mockExpansion.solutionFolderPath.mockImplementation(((id: string) => id === folderId ? ['Libs'] : ['Src']) as any);
            mockExpansion.pathsAfterMove.mockReturnValue([['Src', 'Libs']]);
            const { view } = await loaded();
            await view.send({ type: 'moveNodes', payload: { nodeIds: [folderId], targetNodeId: projectId } });
            await rebuild();
            expect(mockExpansion.pathsAfterMove).toHaveBeenCalledWith([], ['Libs'], ['Src']);
            expect(mockExpansion.openSolutionFolders).toHaveBeenCalledWith([['Src', 'Libs']], mockTree, context);
        });
    });
});

describe('project actions', () => {
    const action = (view: ReturnType<typeof fakeView>, payload: object) => view.send({ type: 'projectAction', payload });

    it('starts a new file or folder in the tree, and creates it once the name is confirmed', async () => {
        const { view } = await loaded();
        await action(view, { action: 'addFile', nodeId: projectId });
        await action(view, { action: 'addFile', nodeId: projectId, data: { confirmed: true, name: 'C.cs' } });
        await action(view, { action: 'addFolder', nodeId: projectId });
        await action(view, { action: 'addFolder', nodeId: projectId, data: { confirmed: true, name: 'Models' } });
        expect(mockNewItems.addFile).toHaveBeenCalledWith(projectId, expect.objectContaining({ context }));
        expect(mockNewItems.createFile).toHaveBeenCalledWith(projectId, 'C.cs', expect.anything());
        expect(mockNewItems.addFolder).toHaveBeenCalledWith(projectId, expect.anything());
        expect(mockNewItems.createFolder).toHaveBeenCalledWith(projectId, 'Models', expect.anything());
        expect(mockActions.handleProjectAction).not.toHaveBeenCalled();
    });

    it('lets the new item handlers refresh the tree', async () => {
        const { view } = await loaded();
        await action(view, { action: 'addFile', nodeId: projectId });
        await mockNewItems.addFile.mock.calls[0][1].refreshTree('test');
        expect(mockSolution.forceRefreshAllProjects).toHaveBeenCalled();
    });

    it('opens the Add New Item wizard', async () => {
        const { view } = await loaded();
        await action(view, { action: 'addNewItem', nodeId: projectId });
        expect(mockNewItems.addNewItem).toHaveBeenCalledWith(projectId, undefined, expect.any(Function));
    });

    it('selects the new item once the tree has it, its folders opened (#124)', async () => {
        const created = '/repo/App/Models/Customer.cs';
        const customer = NodeIdService.generateFileId(created, '/repo/App/App.csproj');
        mockExpansion.revealPath.mockResolvedValueOnce(undefined).mockResolvedValueOnce(customer);
        const { provider, view } = await loaded();
        await action(view, { action: 'addNewItem', nodeId: projectId });
        mockNewItems.addNewItem.mock.calls[0][2](created);
        expect(mockSolution.forceRefreshAllProjects).toHaveBeenCalled();
        await rebuild();
        // The project has not picked the file up yet: looked for again with the next rebuild
        expect(view.ofType('selectNode')).toEqual([]);
        provider.refresh();
        await rebuild();
        expect(mockExpansion.revealPath.mock.calls.map(call => call[0])).toEqual([created, created]);
        expect(view.ofType('selectNode')).toEqual([{ type: 'selectNode', payload: { nodeId: customer, focus: false } }]);
        // Found once: later rebuilds leave the selection alone
        provider.refresh();
        await rebuild();
        expect(mockExpansion.revealPath).toHaveBeenCalledTimes(2);
    });

    it('stops looking for the new item after a while', async () => {
        const { provider, view } = await loaded();
        await action(view, { action: 'addNewItem', nodeId: projectId });
        mockNewItems.addNewItem.mock.calls[0][2]('/repo/App/Gone.cs');
        await rebuild();
        await jest.advanceTimersByTimeAsync(11000);
        provider.refresh();
        await rebuild();
        expect(mockExpansion.revealPath).toHaveBeenCalledTimes(1);
    });

    it('shows the Error List for the node, and nothing for a node that is gone', async () => {
        const { view } = await loaded();
        await action(view, { action: 'showDiagnostics', nodeId: projectId });
        await action(view, { action: 'showDiagnostics', nodeId: fileB });
        expect(mockExecuted.filter(call => call[0] === 'shinobi.internal.errorList.showScope')).toEqual([
            ['shinobi.internal.errorList.showScope', 'App', { files: ['App'] }, undefined],
        ]);
    });

    it('shows the Error List for the node narrowed to the severity of the count clicked in the hint (#93)', async () => {
        const { view } = await loaded();
        await action(view, { action: 'showDiagnostics', nodeId: projectId, data: { severity: 'warning' } });
        expect(mockExecuted.filter(call => call[0] === 'shinobi.internal.errorList.showScope')).toEqual([
            ['shinobi.internal.errorList.showScope', 'App', { files: ['App'] }, 'warning'],
        ]);
    });

    it('hands other actions to the action service without refreshing', async () => {
        const { view } = await loaded();
        await action(view, { action: 'openFile', nodeId: fileA });
        expect(mockActions.handleProjectAction).toHaveBeenCalledWith({ action: 'openFile', nodeId: fileA });
        expect(mockSolution.forceRefreshAllProjects).not.toHaveBeenCalled();
        await jest.advanceTimersByTimeAsync(150);
        expect(view.posted).toEqual([]);
    });

    it('ignores an action without a node', async () => {
        const { view } = await loaded();
        await action(view, { action: 'openFile' });
        expect(mockActions.handleProjectAction).not.toHaveBeenCalled();
    });

    it('rebuilds the tree after a solution folder or item changed the solution file', async () => {
        const { view } = await loaded();
        await action(view, { action: 'addSolutionFolder', nodeId: solutionId });
        await rebuild();
        expect(view.ofType('solutionData')).toHaveLength(1);
    });

    it('reloads the project files after a delete or rename', async () => {
        const { view } = await loaded();
        await action(view, { action: 'deleteFile', nodeId: fileA });
        expect(mockSolution.forceRefreshAllProjects).toHaveBeenCalled();
        await rebuild();
        expect(view.ofType('solutionData')).toHaveLength(1);
    });

    it('does not refresh for a node id without a path', async () => {
        const { view } = await loaded();
        const parse = jest.spyOn(NodeIdService, 'parse').mockReturnValueOnce({ type: 'file' } as any);
        await action(view, { action: 'deleteFile', nodeId: fileA });
        parse.mockRestore();
        expect(mockActions.handleProjectAction).toHaveBeenCalled();
        expect(mockSolution.forceRefreshAllProjects).not.toHaveBeenCalled();
    });
});

describe('native context menu commands', () => {
    it('hands Rename back to the tree as an inline edit', async () => {
        const { provider, view } = await loaded();
        await provider.runNodeAction('rename', fileA);
        expect(view.posted).toEqual([{ type: 'startRename', payload: { nodeId: fileA } }]);
        expect(mockActions.handleProjectAction).not.toHaveBeenCalled();
    });

    it('runs a command on the clicked node when it is not part of a multi-selection', async () => {
        const { provider, view } = await loaded();
        await view.send({ type: 'treeSelectionChanged', payload: { nodeIds: [fileB, projectId] } });
        await provider.runNodeAction('deleteFile', fileA);
        expect(mockActions.handleProjectAction).toHaveBeenCalledWith({ action: 'deleteFile', nodeId: fileA });
        expect(mockActions.handleMultiAction).not.toHaveBeenCalled();
    });

    it('deletes all selected nodes that offer Delete, and refreshes the tree', async () => {
        const { provider, view } = await loaded();
        await view.send({ type: 'treeSelectionChanged', payload: { nodeIds: [fileA, fileB, solutionId] } });
        await provider.runNodeAction('deleteFile', fileA);
        expect(mockActions.handleMultiAction).toHaveBeenCalledWith('deleteFile', [fileA, fileB]);
        expect(mockSolution.forceRefreshAllProjects).toHaveBeenCalled();
    });

    it('copies all selected files without refreshing the tree', async () => {
        const { provider, view } = await loaded();
        await view.send({ type: 'treeSelectionChanged', payload: { nodeIds: [fileA, fileB] } });
        await provider.runNodeAction('copy', fileB);
        expect(mockActions.handleMultiAction).toHaveBeenCalledWith('copy', [fileA, fileB]);
        expect(mockSolution.forceRefreshAllProjects).not.toHaveBeenCalled();
    });

    it('runs on the clicked node alone when only it offers the command', async () => {
        const { provider, view } = await loaded();
        await view.send({ type: 'treeSelectionChanged', payload: { nodeIds: [fileA, solutionId] as NodeIdString[] } });
        await provider.runNodeAction('deleteFile', fileA);
        expect(mockActions.handleMultiAction).not.toHaveBeenCalled();
        expect(mockActions.handleProjectAction).toHaveBeenCalledWith({ action: 'deleteFile', nodeId: fileA });
    });

    it('runs commands that do not act on a selection only on the clicked node', async () => {
        const { provider, view } = await loaded();
        await view.send({ type: 'treeSelectionChanged', payload: { nodeIds: [fileA, fileB] } });
        await provider.runNodeAction('openFile', fileA);
        expect(mockActions.handleMultiAction).not.toHaveBeenCalled();
        expect(mockActions.handleProjectAction).toHaveBeenCalledWith({ action: 'openFile', nodeId: fileA });
    });
});

describe('title bar commands and file changes', () => {
    it('collapses all nodes and sends the tree, once one is loaded', async () => {
        const provider = new SolutionWebviewProvider({} as any, context as any, framework as any, diagnostics as any, iconTheme as any);
        await provider.collapseAll();
        expect(mockExpansion.collapseAll).not.toHaveBeenCalled();

        const { provider: withTree, view } = await loaded();
        await withTree.collapseAll();
        expect(mockExpansion.collapseAll).toHaveBeenCalledWith(mockTree, context);
        expect(view.ofType('solutionData')).toHaveLength(1);
    });

    it('Show All Files toggles, reloads every project and rebuilds the tree', async () => {
        const { provider, view } = await loaded();
        await provider.toggleShowAllFiles();
        expect(mockShowAllFiles.toggle).toHaveBeenCalled();
        expect(mockSolution.projects.get('/repo/App/App.csproj').reloadFileTree).toHaveBeenCalled();
        await rebuild();
        expect(view.ofType('toolbarState')[0].payload.showAllFiles).toBe(true);
    });

    it('keeps the tree when the open solution file is deleted: a replaced file comes back at once and the solution reloads', async () => {
        const { provider, view } = await loaded();
        provider.handleFileChange('/repo/Shop.sln', 'deleted');
        await rebuild();
        expect(view.posted).toEqual([]);
    });

    it('keeps the tree when the open solution file is deleted and the watcher spells its path in another case (Windows)', async () => {
        const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
        Object.defineProperty(process, 'platform', { value: 'win32' });
        try {
            const { provider, view } = await loaded();
            provider.handleFileChange('/REPO/shop.sln', 'deleted');
            await rebuild();
            expect(view.posted).toEqual([]);
        } finally {
            Object.defineProperty(process, 'platform', platform);
        }
    });

    it('empties the tree, without discovering another solution, when the solution closes because its file stayed gone', async () => {
        const { view } = await loaded();
        mockSolution = undefined;
        mockClosed.path = '/repo/Shop.sln';
        fire('solutionClose:/repo/Shop.sln');
        await rebuild();
        expect(view.ofType('solutionData')).toEqual([{ type: 'solutionData', payload: { projects: [] } }]);
        expect(mockDiscover).not.toHaveBeenCalled();
    });

    it('opens the closed solution again when its file comes back, then rebuilds the tree once', async () => {
        const { provider, view } = await loaded();
        mockSolution = undefined;
        mockClosed.path = '/repo/Shop.sln';
        fire('solutionClose:/repo/Shop.sln');
        await rebuild();
        view.posted.length = 0;

        let opened: (value: unknown) => void = () => undefined;
        mockReopen.mockReturnValueOnce(new Promise(resolve => { opened = resolve; }));
        provider.handleFileChange('/repo/Shop.sln', 'created');
        expect(mockReopen).toHaveBeenCalledWith('/repo/Shop.sln');
        await rebuild();
        expect(view.ofType('solutionData')).toHaveLength(0);

        mockClosed.path = undefined;
        mockSolution = fakeSolution();
        opened(mockSolution);
        await rebuild();
        expect(view.ofType('solutionData')).toEqual([{ type: 'solutionData', payload: { projects: mockTree } }]);
        expect(mockDiscover).not.toHaveBeenCalled();
    });

    it('rebuilds the tree when a solution, project or other file changes', async () => {
        const { provider, view } = await loaded();
        provider.handleFileChange('/repo/Other.sln', 'deleted');
        provider.handleFileChange('/repo/App/App.csproj', 'changed');
        provider.handleFileChange('/repo/App/A.cs', 'created');
        await rebuild();
        expect(view.ofType('solutionData')).toHaveLength(1);
    });

    describe('the open solution filter changes on disk', () => {
        let dir: string;
        let filter: string;
        const original = '{ "solution": { "path": "Shop.sln", "projects": [] } }';
        beforeEach(() => {
            dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-slnf-'));
            filter = path.join(dir, 'Web.slnf');
            fs.writeFileSync(filter, original);
            UnloadedProjects.openFilter('/repo/Shop.sln', filter, [], [], filterHash(original));
        });
        afterEach(() => {
            UnloadedProjects.closeFilter('/repo/Shop.sln');
            fs.rmSync(dir, { recursive: true, force: true });
        });

        it('opens the filter again when its content changed (a pull)', async () => {
            const { provider } = await loaded();
            fs.writeFileSync(filter, '{ "solution": { "path": "Shop.sln", "projects": ["App/App.csproj"] } }');
            provider.handleFileChange(filter, 'changed');
            expect(mockOpenSolution).toHaveBeenCalledWith(filter);
        });

        it('not when the content is the same (the extension wrote it, or only the time changed)', async () => {
            const { provider } = await loaded();
            provider.handleFileChange(filter, 'changed');
            expect(mockOpenSolution).not.toHaveBeenCalled();
        });

        it('keeps the session when the filter is deleted', async () => {
            const { provider } = await loaded();
            fs.rmSync(filter);
            provider.handleFileChange(filter, 'deleted');
            expect(mockOpenSolution).not.toHaveBeenCalled();
            expect(UnloadedProjects.activeFilter('/repo/Shop.sln')?.filterPath).toBe(filter);
        });

        it('another filter changing does nothing', async () => {
            const { provider } = await loaded();
            const other = path.join(dir, 'Other.slnf');
            fs.writeFileSync(other, original.replace('[]', '["X/X.csproj"]'));
            provider.handleFileChange(other, 'changed');
            expect(mockOpenSolution).not.toHaveBeenCalled();
        });
    });

    it('stops listening when disposed', async () => {
        const { provider } = await loaded();
        provider.dispose();
        expect(listening('diagnostics')).toBe(0);
        expect(listening('iconTheme')).toBe(0);
        expect(listening('activeEditor')).toBe(0);
        expect(listening('solutionChange:/repo/Shop.sln')).toBe(0);
        expect(listening('solutionParse:/repo/Shop.sln')).toBe(0);
    });
});

describe('the contract with the tree (every message of SolutionBackendCmd has a handler)', () => {
    type Loaded = Awaited<ReturnType<typeof loaded>>;
    const contract: Contract<SolutionBackendCmd, Loaded> = {
        getSolutionData: { message: { type: 'getSolutionData' }, reached: ({ view }) => view.ofType('solutionData').length === 1 },
        // The empty view's "Getting started" link: the command that opens the walkthrough
        openGettingStarted: { message: { type: 'openGettingStarted' }, reached: () => mockExecuted.some(args => args[0] === 'shinobi.gettingStarted') },
        projectAction: { message: { type: 'projectAction', payload: { action: 'build', nodeId: projectId } }, reached: () => mockActions.handleProjectAction.mock.calls.length === 1 },
        expandNode: { message: { type: 'expandNode', payload: { nodeId: projectId } }, reached: () => mockExpansion.handleExpandNode.mock.calls.length === 1 },
        collapseNode: { message: { type: 'collapseNode', payload: { nodeId: projectId } }, reached: () => mockExpansion.handleCollapseNode.mock.calls.length === 1 },
        treeFocusChanged: { message: { type: 'treeFocusChanged', payload: { nodeId: fileA, nodeType: 'file' } }, reached: ({ provider }) => provider.focusedNodeId === fileA },
        treeSelectionChanged: {
            message: { type: 'treeSelectionChanged', payload: { nodeIds: [fileA, fileB] } },
            reached: ({ provider }) => (provider as unknown as { _selectedNodeIds: NodeIdString[] })._selectedNodeIds.length === 2,
        },
        moveNodes: { message: { type: 'moveNodes', payload: { nodeIds: [fileA], targetNodeId: projectId, copy: false } }, reached: () => mockActions.moveNodes.mock.calls.length === 1 },
        toolbarAction: { message: { type: 'toolbarAction', payload: { action: 'refresh' } }, reached: () => mockExecuted.some(args => args[0] === 'shinobi.solution.refresh') },
        openRecentSolution: { message: { type: 'openRecentSolution', payload: { path: '/old/Legacy.sln' } }, reached: () => mockOpenRecent.mock.calls.length === 1 },
        pinRecentSolution: { message: { type: 'pinRecentSolution', payload: { path: '/old/Legacy.sln', pinned: true } }, reached: () => mockSetPinned.mock.calls.length === 1 },
    };

    contractTest({
        contract,
        open: async () => {
            const opened = await loaded();
            return { receiver: opened, send: message => opened.view.send(message), posted: () => opened.view.posted };
        },
        foreign: { type: 'installPackage' },
    });

    describe('checked where it arrives', () => {
        requestContract(solutionBackendSchema, samplesOf(contract));

        it('a message with a payload the contract does not allow is logged and reaches no handler', async () => {
            const { view } = await loaded();
            const before = view.posted.length;
            const lines = await logged(async () => {
                await view.send({ type: 'projectAction', payload: { action: 'formatDisk', nodeId: projectId } });
                await view.send({ type: 'projectAction', payload: { action: 'build' } });
                await view.send({ type: 'expandNode', payload: { nodeId: 42 } });
                await view.send({ type: 'moveNodes', payload: { nodeIds: fileA, targetNodeId: projectId } });
                await view.send({ type: 'toolbarAction', payload: { action: 'rm -rf' } });
            });
            expect(lines.filter(line => /ignored: its field payload/.test(line))).toHaveLength(5);
            expect(mockActions.handleProjectAction).not.toHaveBeenCalled();
            expect(mockExpansion.handleExpandNode).not.toHaveBeenCalled();
            expect(mockActions.moveNodes).not.toHaveBeenCalled();
            expect(mockExecuted.filter(args => String(args[0]).startsWith('shinobi.solution.'))).toEqual([]);
            expect(view.posted.slice(before)).toEqual([]);
        });
    });
});

describe('Recent Projects and Solutions in the view', () => {
    it('opens only a file of the recent list, whatever the webview sends', async () => {
        const { view } = await loaded();
        mockOpenRecent.mockClear();
        await view.send({ type: 'openRecentSolution', payload: { path: '/etc/Other.sln' } });
        expect(mockOpenRecent).not.toHaveBeenCalled();
        await view.send({ type: 'openRecentSolution', payload: { path: '/old/Legacy.sln' } });
        expect(mockOpenRecent.mock.calls.map(call => call[0])).toEqual(['/old/Legacy.sln']);
    });

    it('Ctrl+click opens it in a new window; Pin to Top pins only a file of the list', async () => {
        const { view } = await loaded();
        mockOpenRecent.mockClear();
        mockSetPinned.mockClear();
        await view.send({ type: 'openRecentSolution', payload: { path: '/old/Legacy.sln', newWindow: true } });
        expect(mockOpenRecent.mock.calls.map(call => call[2])).toEqual([{ newWindow: true }]);
        await view.send({ type: 'pinRecentSolution', payload: { path: '/etc/Other.sln', pinned: true } });
        await view.send({ type: 'pinRecentSolution', payload: { path: '/old/Legacy.sln', pinned: true } });
        expect(mockSetPinned.mock.calls).toEqual([['/old/Legacy.sln', true]]);
    });
});

describe('listeners of a view (#129)', () => {
    /** A view whose listeners are counted on their own channels, apart from the other views */
    function countedView(name: string) {
        const view = fakeView();
        Object.assign(view.webview, { onDidReceiveMessage: mockOn(`${name}:message`) });
        return Object.assign(view, { onDidChangeVisibility: mockOn(`${name}:visibility`), onDidDispose: mockOn(`${name}:disposed`) });
    }

    it('resolving twice and disposing the first leaves none of the first view\'s listeners and keeps the second\'s', () => {
        const provider = new SolutionWebviewProvider({} as any, context as any, framework as any, diagnostics as any, iconTheme as any);
        provider.resolveWebviewView(countedView('first') as any, {} as any, {} as any);
        provider.resolveWebviewView(countedView('second') as any, {} as any, {} as any);
        fire('first:disposed');
        expect(listening('first:message')).toBe(0);
        expect(listening('first:visibility')).toBe(0);
        expect(listening('first:disposed')).toBe(0);
        expect(listening('second:message')).toBe(1);
        expect(listening('second:visibility')).toBe(1);
        expect(listening('activeEditor')).toBe(1);
        fire('second:disposed');
        expect(listening('second:message')).toBe(0);
        expect(listening('second:visibility')).toBe(0);
        expect(listening('activeEditor')).toBe(0);
    });
});
