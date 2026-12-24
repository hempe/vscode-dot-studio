// The Reverse Engineer tab on the host: what happens around Generate (the flows themselves: reverseEngineer.test.ts)
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type Listener = (value: any) => any;

interface FakePanel {
    posted: any[];
    disposed: boolean;
    receive(request: unknown): Promise<void>;
    dispose(): void;
}
const mockPanels: FakePanel[] = [];
const mockShowInformationMessage = vi.fn();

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
                // As VS Code's: the panel's webview cannot be reached once the tab is closed
                get webview() {
                    if (panel.disposed) {
                        throw new Error('Webview is disposed');
                    }
                    return webview;
                },
                onDidDispose: (listener: Listener) => { disposed.push(listener); return { dispose: () => undefined }; },
                receive: async (request: unknown) => { await Promise.all(received.map(listener => listener(request))); },
                dispose: () => { panel.disposed = true; disposed.forEach(listener => listener(undefined)); },
            };
            mockPanels.push(panel);
            return panel;
        },
        showInformationMessage: (...args: unknown[]) => mockShowInformationMessage(...args),
        createOutputChannel: () => ({ appendLine: vi.fn(), show: vi.fn() }),
    },
    Uri: { joinPath: (base: { fsPath: string }, ...parts: string[]) => ({ fsPath: [base.fsPath, ...parts].join('/') }) },
    ViewColumn: { Active: -1 },
    ProgressLocation: { Notification: 15 },
}));

vi.mock('../../../../webview/providers/views/PanelWebview', () => ({
    PanelWebview: { getHtmlForWebview: () => '<html></html>' },
}));
vi.mock('../../../../services/tools/toolInstallOffer', () => ({}));
vi.mock('../../../../services/tools/dotnetTools', () => ({}));
vi.mock('../../../../services/project/items/projectItemsService', () => ({}));
vi.mock('../../../../services/nuget/packageBrowseService', () => ({}));
vi.mock('../../../../services/code/namespaceService', () => ({}));
vi.mock('../../../../services/debug/debugConfigService', () => ({}));
vi.mock('../../../../features/loaders', () => ({ featureContext: () => undefined }));
vi.mock('../../../../webview/providers/ScaffoldWizardPanel', () => ({ scaffoldDeps: {} }));

const mockReverseEngineer = vi.fn();
vi.mock('../../../../services/entityFramework/reverseEngineer', async () => ({
    ...(await vi.importActual<typeof import('../../../../services/entityFramework/reverseEngineer')>('../../../../services/entityFramework/reverseEngineer')),
    reverseEngineer: (...args: unknown[]) => mockReverseEngineer(...args)
}));

import { openReverseEngineer } from '../../../../webview/providers/ReverseEngineerPanel';

let root: string;
let project: string;

beforeEach(() => {
    mockPanels.length = 0;
    vi.clearAllMocks();
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'revenge-'));
    project = path.join(root, 'Shop.csproj');
    fs.writeFileSync(project, '<Project Sdk="Microsoft.NET.Sdk" />\n');
});

afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
});

const generate = {
    type: 'generate', provider: 'sqlite', connectionString: 'Data Source=shop.db', objects: [{ name: 'Orders', type: 'table' }],
    options: {},
};

describe('Generate', () => {
    it('done: the tab closes, and nothing is posted to it afterwards (no rejection)', async () => {
        mockReverseEngineer.mockResolvedValue({ kind: 'done' });
        await openReverseEngineer({ fsPath: '/ext' } as any, project);
        const panel = mockPanels[0];
        await expect(panel.receive(generate)).resolves.toBeUndefined();
        expect(panel.disposed).toBe(true);
        expect(mockShowInformationMessage).toHaveBeenCalled();
    });

    it('an error: the tab stays, says why, and is usable again', async () => {
        mockReverseEngineer.mockResolvedValue({ kind: 'error', message: 'Generating the code failed: x' });
        await openReverseEngineer({ fsPath: '/ext' } as any, project);
        const panel = mockPanels[0];
        await panel.receive(generate);
        expect(panel.posted).toContainEqual({ type: 'error', message: 'Generating the code failed: x' });
        expect(panel.posted.slice(-1)[0]).toEqual({ type: 'busy', busy: false });
    });

    it('closed while efcpt runs: no rejection when it ends', async () => {
        let finish: (outcome: unknown) => void = () => undefined;
        mockReverseEngineer.mockReturnValue(new Promise(resolve => { finish = resolve; }));
        await openReverseEngineer({ fsPath: '/ext' } as any, project);
        const panel = mockPanels[0];
        const running = panel.receive(generate);
        await new Promise(resolve => setTimeout(resolve, 0)); // deliberate: lets the mocked run start before the next step (no timer, no I/O); the assertion after it awaits its own promise
        panel.dispose();
        finish({ kind: 'error', message: 'x' });
        await expect(running).resolves.toBeUndefined();
    });
});
