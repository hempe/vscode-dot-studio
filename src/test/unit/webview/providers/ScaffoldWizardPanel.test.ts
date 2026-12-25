// 1.5 review nit 14: the scaffolding wizard's tab closed while the generator runs: its answer went to `panel.webview`, which throws
// once the tab is closed, and the message handler's promise was rejected (logged as unhandled)
type Listener = (value: any) => any;

interface FakePanel {
    posted: any[];
    disposed: boolean;
    receive(request: unknown): Promise<void>;
    dispose(): void;
}
const mockPanels: FakePanel[] = [];

vi.mock('vscode', () => ({
    window: {
        createWebviewPanel: () => {
            const received: Listener[] = [];
            const webview = {
                html: '',
                postMessage: async (message: unknown) => { if (panel.disposed) { return false; } panel.posted.push(message); return true; },
                onDidReceiveMessage: (listener: Listener) => { received.push(listener); return { dispose: () => undefined }; },
            };
            const panel = {
                posted: [] as any[],
                disposed: false,
                // As VS Code's: the panel's webview cannot be reached once the tab is closed
                get webview() {
                    if (panel.disposed) {
                        throw new Error('Webview is disposed');
                    }
                    return webview;
                },
                onDidDispose: () => ({ dispose: () => undefined }),
                receive: async (request: unknown) => { await Promise.all(received.map(listener => listener(request))); },
                dispose: () => { panel.disposed = true; },
            };
            mockPanels.push(panel);
            return panel;
        },
        createOutputChannel: () => ({ appendLine: vi.fn(), show: vi.fn() }),
    },
    Uri: { joinPath: (base: { fsPath: string }, ...parts: string[]) => ({ fsPath: [base.fsPath, ...parts].join('/') }) },
    ViewColumn: { Active: -1 },
}));

vi.mock('../../../../webview/providers/views/PanelWebview', () => ({
    PanelWebview: { getHtmlForWebview: () => '<html></html>' },
}));
vi.mock('../../../../services/tools/toolInstallOffer', () => ({}));
vi.mock('../../../../services/tools/dotnetTools', () => ({}));
vi.mock('../../../../services/solution/solutionService', () => ({}));
vi.mock('../../../../services/project/items/projectItemsService', () => ({}));
vi.mock('../../../../services/nuget/packageBrowseService', () => ({}));
vi.mock('../../../../services/nuget/packageOperationsService', () => ({}));
vi.mock('../../../../services/nuget/centralPackageOperations', () => ({}));
vi.mock('../../../../services/code/namespaceService', () => ({}));
vi.mock('../../../../services/debug/debugConfigService', () => ({}));

let mockFinish: ((outcome: unknown) => void) | undefined;
vi.mock('../../../../services/scaffolding/scaffoldService', async () => ({
    ...(await vi.importActual<typeof import('../../../../services/scaffolding/scaffoldService')>('../../../../services/scaffolding/scaffoldService')),
    runScaffold: () => new Promise(resolve => { mockFinish = resolve; })
}));

async function until(condition: () => boolean, ms = 5000): Promise<void> {
    for (const end = Date.now() + ms; !condition(); await new Promise(resolve => setTimeout(resolve, 10))) {
        if (Date.now() > end) {
            throw new Error('timed out');
        }
    }
}

import { describe, expect, it, vi } from "vitest";

import { openScaffoldWizard } from '../../../../webview/providers/ScaffoldWizardPanel';

describe('the scaffolding wizard closed while the generator runs', () => {
    it('its answer goes nowhere, without an error', async () => {
        openScaffoldWizard({ fsPath: '/ext' } as never, '/s/Web/Web.csproj', '/s/Web/Pages');
        const panel = mockPanels[0];
        const created = panel.receive({ type: 'create', request: { scaffolder: 'x' } });
        await until(() => !!mockFinish);
        expect(panel.posted).toEqual([{ type: 'busy', busy: true }]);
        panel.dispose();
        mockFinish!({ kind: 'error', message: 'failed' });
        await expect(created).resolves.toBeUndefined();
        expect(panel.posted).toEqual([{ type: 'busy', busy: true }]);
    });
});
