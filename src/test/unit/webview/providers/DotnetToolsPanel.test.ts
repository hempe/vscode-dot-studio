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

jest.mock('vscode', () => ({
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
                reveal: () => undefined,
                onDidDispose: (listener: Listener) => { disposed.push(listener); return { dispose: () => undefined }; },
                // the panel's own handler catches and logs: the test looks at the handler's promise through the error it posts
                receive: async (request: unknown) => { await Promise.all(received.map(listener => listener(request))); },
                dispose: () => { panel.disposed = true; disposed.forEach(listener => listener(undefined)); },
            };
            mockPanels.push(panel);
            return panel;
        },
        withProgress: (_options: unknown, task: () => Promise<unknown>) => task(),
    },
    workspace: {
        createFileSystemWatcher: () => ({ onDidChange: () => ({ dispose() {} }), onDidCreate: () => ({ dispose() {} }), onDidDelete: () => ({ dispose() {} }), dispose() {} }),
    },
    Uri: { joinPath: (base: { fsPath: string }, ...parts: string[]) => ({ fsPath: [base.fsPath, ...parts].join('/') }) },
    ViewColumn: { Active: -1 },
    ProgressLocation: { Notification: 15 },
}), { virtual: true });

jest.mock('../../../../webview/providers/views/NuGetWebview', () => ({ NuGetWebview: { getHtmlForWebview: () => '<html></html>' } }));
jest.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: { getActiveSolution: () => ({ solutionPath: '/s/App.sln' }), onDidChangeActiveSolution: () => ({ dispose() {} }) },
}));
jest.mock('../../../../services/solution/workspaceFolders', () => ({ workspaceFolderOf: () => ({ uri: { fsPath: '/s' } }) }));
jest.mock('../../../../services/nuget/packageBrowseService', () => ({ PackageBrowseService: { invalidateSources: () => undefined } }));
jest.mock('../../../../services/nuget/nugetV3Service', () => ({ NuGetV3Service: { clearCaches: async () => undefined } }));
jest.mock('../../../../services/nuget/nugetCredentialManager', () => ({ NuGetCredentialManager: {} }));
let mockInstallDone: ((result: unknown) => void) | undefined;
jest.mock('../../../../services/tools/dotnetTools', () => ({
    installTool: () => new Promise(resolve => { mockInstallDone = resolve; }),
}));
jest.mock('../../../../services/tools/toolInstallOffer', () => ({
    showFailure: async () => undefined,
    toolsOutput: () => ({ appendLine: () => undefined }),
}));
const mockReadCommands = jest.fn();
jest.mock('../../../../services/tools/toolsCatalog', () => ({
    ...jest.requireActual('../../../../services/tools/toolsCatalog'),
    readToolsState: async () => ({ tools: [] }),
    readToolCommands: (...args: unknown[]) => mockReadCommands(...args),
}));

import { DotnetToolsPanel } from '../../../../webview/providers/DotnetToolsPanel';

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
    DotnetToolsPanel.extensionUri = { fsPath: '/ext' } as never;
    DotnetToolsPanel.show();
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
        const installing = panel.receive({ type: 'install', id: 'dotnet-ef', scope: 'local' });
        await until(() => !!mockInstallDone);
        panel.dispose();
        mockInstallDone!({ code: 0, output: '' });
        await installing;
        // An error of the handler would be posted as { type: 'error' } (and fail on the closed tab too): none was raised
        expect(panel.posted.filter(message => message.type === 'error')).toEqual([]);
    });
});
