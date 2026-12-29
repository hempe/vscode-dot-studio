// 1.5 review nits 13 and 14 on the Manage .NET Tools tab: the commands of a tool version whose download failed stayed [] for the
// tab's life (Refresh too), and a tab closed while `dotnet tool` ran threw on its answer (`panel.webview` of a closed tab)
type Listener = (value: any) => any;

interface FakePanel {
    posted: any[];
    disposed: boolean;
    receive(request: unknown): Promise<void>;
    dispose(): void;
}
const mockPanels: FakePanel[] = [];
const mockState = {
    cancellable: [] as boolean[],
    cancel: [] as (() => void)[],
    solution: true as boolean,
    infos: [] as string[],
    opened: [] as string[],
    failures: [] as string[],
    calls: [] as string[],
    reveals: 0,
    result: { code: 0, output: 'done' },
};

vi.mock('vscode', () => ({
    window: {
        createWebviewPanel: () => {
            const received: Listener[] = [];
            const disposed: Listener[] = [];
            const webview = {
                html: '',
                postMessage: async (message: unknown) => { if (panel.disposed) { return false; } panel.posted.push(message); return true; },
                onDidReceiveMessage: (listener: Listener) => { received.push(listener); return { dispose: () => undefined }; },
            };
            const panel = {
                posted: [] as any[],
                disposed: false,
                get webview() {
                    if (panel.disposed) {
                        throw new Error('Webview is disposed');
                    }
                    return webview;
                },
                reveal: () => { mockState.reveals++; },
                onDidDispose: (listener: Listener) => { disposed.push(listener); return { dispose: () => undefined }; },
                // the panel's own handler catches and logs: the test looks at the handler's promise through the error it posts
                receive: async (request: unknown) => { await Promise.all(received.map(listener => listener(request))); },
                dispose: () => { panel.disposed = true; disposed.forEach(listener => listener(undefined)); },
            };
            mockPanels.push(panel);
            return panel;
        },
        withProgress: (options: { cancellable?: boolean }, task: (progress: unknown, token: unknown) => Promise<unknown>) => {
            mockState.cancellable.push(!!options.cancellable);
            return task({ report: () => undefined }, { onCancellationRequested: (listener: () => void) => { mockState.cancel.push(listener); return { dispose() {} }; } });
        },
        showInformationMessage: async (message: string) => { mockState.infos.push(message); },
        showTextDocument: async (uri: { fsPath: string }) => { mockState.opened.push(uri.fsPath); },
    },
    workspace: {
        createFileSystemWatcher: () => ({ onDidChange: () => ({ dispose() {} }), onDidCreate: () => ({ dispose() {} }), onDidDelete: () => ({ dispose() {} }), dispose() {} }),
    },
    Uri: { file: (fsPath: string) => ({ fsPath }), joinPath: (base: { fsPath: string }, ...parts: string[]) => ({ fsPath: [base.fsPath, ...parts].join('/') }) },
    ViewColumn: { Active: -1 },
    ProgressLocation: { Notification: 15 },
}));

vi.mock('../../../../webview/providers/views/NuGetWebview', () => ({ NuGetWebview: { getHtmlForWebview: () => '<html></html>' } }));
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: { getActiveSolution: () => mockState.solution ? { solutionPath: '/s/App.sln' } : undefined, onDidChangeActiveSolution: () => ({ dispose() {} }) },
}));
vi.mock('../../../../services/solution/workspaceFolders', () => ({ workspaceFolderOf: () => ({ uri: { fsPath: '/s' } }) }));
vi.mock('../../../../services/nuget/packageBrowseService', () => ({ PackageBrowseService: { invalidateSources: () => undefined } }));
vi.mock('../../../../services/nuget/nugetV3Service', () => ({ NuGetV3Service: {} }));
vi.mock('../../../../services/nuget/nugetCaches', () => ({ invalidateNuGetCaches: async () => undefined, onNuGetCachesInvalidated: () => () => undefined }));
vi.mock('../../../../services/nuget/nugetCredentialManager', () => ({ NuGetCredentialManager: {} }));
let mockInstallDone: ((result: unknown) => void) | undefined;
vi.mock('../../../../services/tools/dotnetTools', () => ({
    installTool: (id: string, scope: string, options: { version?: string; signal?: AbortSignal }) => {
        mockState.calls.push(`install ${id} ${scope} ${options.version ?? ''}`.trim());
        if (id === 'hanging') return new Promise(resolve => options.signal?.addEventListener('abort', () => resolve({ code: 1, output: '', cancelled: true })));
        return id === 'slow' ? new Promise(resolve => { mockInstallDone = resolve; }) : Promise.resolve(mockState.result);
    },
    updateTool: async (id: string, scope: string, options: { from: string; version?: string }) => { mockState.calls.push(`update ${id} ${scope} ${options.from}>${options.version}`); return mockState.result; },
    uninstallTool: async (id: string, scope: string) => { mockState.calls.push(`uninstall ${id} ${scope}`); return mockState.result; },
}));
vi.mock('../../../../services/tools/toolInstallOffer', () => ({
    showFailure: async (message: string) => { mockState.failures.push(message); },
    restoreWithProgress: async (cwd: string) => { mockState.calls.push(`restore ${cwd}`); if (mockState.result.code !== 0) { throw new Error('restore failed'); } },
    toolsOutput: () => ({ appendLine: () => undefined }),
}));
const mockReadCommands = vi.fn();
/** readToolsState (details: false is the quick read, true the complete one); a test may hold its answers back */
let mockReadState: (details: boolean) => Promise<unknown> = async details => ({ tools: [], complete: details });
vi.mock('../../../../services/tools/toolsCatalog', async () => ({
    ...(await vi.importActual<typeof import('../../../../services/tools/toolsCatalog')>('../../../../services/tools/toolsCatalog')),
    readToolsState: (_solutionDir: string, _repository: string, _deps: unknown, details: boolean) => mockReadState(details),
    readToolCommands: (...args: unknown[]) => mockReadCommands(...args),
    searchTools: async (query: string) => { if (query === 'bad') { throw new Error('feed down'); } return [{ id: query }]; }
}));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DotnetToolsPanel } from '../../../../webview/providers/DotnetToolsPanel';

/** What the loader hands the panel (features/loaders.ts) */
const ctx = { extensionUri: { fsPath: '/ext' } } as never;

async function until(condition: () => boolean, ms = 5000): Promise<void> {
    for (const end = Date.now() + ms; !condition(); await new Promise(resolve => setTimeout(resolve, 10))) {
        if (Date.now() > end) {
            throw new Error('timed out');
        }
    }
}

let panel: FakePanel;
beforeEach(() => {
    mockPanels.length = 0;
    mockReadCommands.mockReset();
    mockInstallDone = undefined;
    mockReadState = async details => ({ tools: [], complete: details });
    Object.assign(mockState, { cancellable: [], cancel: [], solution: true, infos: [], opened: [], failures: [], calls: [], reveals: 0, result: { code: 0, output: 'done' } });
    DotnetToolsPanel.show(ctx);
    panel = mockPanels[0];
});
afterEach(() => {
    if (!panel.disposed) {
        panel.dispose();
    }
});

const commandsAnswers = () => panel.posted.filter(message => message.type === 'commands').map(message => message.commands);

describe('Manage .NET Tools', () => {
    it('reads the commands of a tool version again after a failed download', async () => {
        mockReadCommands.mockResolvedValueOnce([]).mockResolvedValueOnce(['dotnet-ef']);
        await panel.receive({ type: 'commands', id: 'dotnet-ef', version: '9.0.0' });
        await panel.receive({ type: 'commands', id: 'dotnet-ef', version: '9.0.0' });
        await panel.receive({ type: 'commands', id: 'dotnet-ef', version: '9.0.0' });
        expect(commandsAnswers()).toEqual([[], ['dotnet-ef'], ['dotnet-ef']]);
        expect(mockReadCommands).toHaveBeenCalledTimes(2);
    });

    it('Refresh reads the commands again', async () => {
        mockReadCommands.mockResolvedValue(['dotnet-ef']);
        await panel.receive({ type: 'commands', id: 'dotnet-ef', version: '9.0.0' });
        await panel.receive({ type: 'refresh' });
        await panel.receive({ type: 'commands', id: 'dotnet-ef', version: '9.0.0' });
        expect(mockReadCommands).toHaveBeenCalledTimes(2);
    });

    it('a tab closed while dotnet tool runs: its answers go nowhere, without an error', async () => {
        const installing = panel.receive({ type: 'install', id: 'slow', scope: 'local' });
        await until(() => !!mockInstallDone);
        panel.dispose();
        mockInstallDone!({ code: 0, output: '' });
        await installing;
        // An error of the handler would be posted as { type: 'error' } (and fail on the closed tab too): none was raised
        expect(panel.posted.filter(message => message.type === 'error')).toEqual([]);
    });

    it('install, update and uninstall: busy around the command, a failure said, the state posted again', async () => {
        await panel.receive({ type: 'install', id: 'dotnet-ef', scope: 'local', version: '9.0.0' });
        await panel.receive({ type: 'update', id: 'dotnet-ef', scope: 'global', from: '8.0.0', version: '9.0.0' });
        mockState.result = { code: 1, output: 'error' };
        await panel.receive({ type: 'uninstall', id: 'csharpier', scope: 'local' });
        expect(mockState.calls).toEqual(['install dotnet-ef local 9.0.0', 'update dotnet-ef global 8.0.0>9.0.0', 'uninstall csharpier local']);
        expect(mockState.failures).toEqual(['Uninstalling csharpier failed.']);
        expect(panel.posted.map(message => message.type === 'busy' ? `busy ${message.busy}` : message.type)).toEqual([
            'busy true', 'busy false', 'state', 'state',
            'busy true', 'busy false', 'state', 'state',
            'busy true', 'busy false', 'state', 'state',
        ]);
    });

    it('an install that waits for a feed that does not answer can be cancelled: no failure said, the state posted again', async () => {
        const installing = panel.receive({ type: 'install', id: 'hanging', scope: 'local' });
        await until(() => mockState.cancel.length > 0);
        expect(mockState.cancellable).toEqual([true]);
        mockState.cancel.forEach((cancel: () => void) => cancel());
        await installing;
        expect(mockState.failures).toEqual([]);
        expect(panel.posted.map(message => message.type === 'busy' ? `busy ${message.busy}` : message.type)).toEqual(['busy true', 'busy false', 'state', 'state']);
    });

    it('restore: busy around it, the state again also when it fails (the failure is the handler\'s error)', async () => {
        await panel.receive({ type: 'restore' });
        mockState.result = { code: 1, output: '' };
        const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        await panel.receive({ type: 'restore' });
        logged.mockRestore();
        expect(mockState.calls).toEqual(['restore /s', 'restore /s']);
        expect(panel.posted.map(message => message.type === 'busy' ? `busy ${message.busy}` : message.type)).toEqual([
            'busy true', 'busy false', 'state', 'state',
            'busy true', 'busy false', 'state', 'state', 'error',
        ]);
        expect(panel.posted[panel.posted.length - 1]).toEqual({ type: 'error', message: 'restore failed' });
    });

    it('search answers with the results or with the error, under the request\'s id', async () => {
        await panel.receive({ type: 'search', query: 'ef', source: '', requestId: 1 });
        await panel.receive({ type: 'search', query: 'bad', source: '', requestId: 2 });
        expect(panel.posted).toEqual([
            { type: 'searchResults', requestId: 1, results: [{ id: 'ef' }] },
            { type: 'searchResults', requestId: 2, results: [], error: 'feed down' },
        ]);
    });

    it('opens only a dotnet-tools.json', async () => {
        await panel.receive({ type: 'openManifest', path: '/s/.config/dotnet-tools.json' });
        await panel.receive({ type: 'openManifest', path: '/etc/passwd' });
        expect(mockState.opened).toEqual(['/s/.config/dotnet-tools.json']);
    });

    it('ready posts the state twice (at once, then with details)', async () => {
        await panel.receive({ type: 'ready' });
        expect(panel.posted.map(message => message.type)).toEqual(['state', 'state']);
    });

    it('two reads at once (the install\'s and the new manifest\'s): the older quick read, answered late, does not replace the complete state', async () => {
        // The first quick read (`dotnet tool list -g`) answers after the second read posted its complete state: the tab stayed on
        // "Reading the .NET tools..." (chain 4.54 on Linux CI)
        let answerFirst: ((value: unknown) => void) | undefined;
        mockReadState = details => details ? Promise.resolve({ tools: [], complete: true })
            : answerFirst ? Promise.resolve({ tools: [], complete: false }) : new Promise(resolve => { answerFirst = resolve; });
        const first = panel.receive({ type: 'ready' });
        await until(() => !!answerFirst);
        await panel.receive({ type: 'ready' });
        answerFirst!({ tools: [], complete: false });
        await first;
        const states = panel.posted.filter(message => message.type === 'state');
        expect(states[states.length - 1].state.complete).toBe(true);
    });

    it('a second show reveals the open tab; after it closes, show opens a new one', async () => {
        DotnetToolsPanel.show(ctx);
        expect(mockPanels).toHaveLength(1);
        expect(mockState.reveals).toBe(1);
        panel.dispose();
        DotnetToolsPanel.show(ctx);
        expect(mockPanels).toHaveLength(2);
        panel = mockPanels[1];
    });

    it('without a solution: show says to open one, and a request to an open tab is an error', async () => {
        mockState.solution = false;
        const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        await panel.receive({ type: 'ready' });
        logged.mockRestore();
        expect(panel.posted).toEqual([{ type: 'error', message: 'No solution is open.' }]);
        panel.dispose();
        DotnetToolsPanel.show(ctx);
        expect(mockState.infos).toEqual(['Open a solution to manage its .NET tools.']);
        expect(mockPanels).toHaveLength(1);
    });
});
