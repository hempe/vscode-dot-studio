// Add Service Reference > OpenAPI and Configure OpenAPI Reference on the host: the form's messages (ready, browse, save, cancel)
import { afterEach, beforeEach, describe, expect, test, vi, type Mock } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type Listener = (value: any) => any;

interface FakePanel {
    title: string;
    posted: any[];
    reveal: Mock;
    disposed: boolean;
    receive(request: unknown): Promise<void>;
    dispose(): void;
}
const mockPanels: FakePanel[] = [];
const mockShowOpenDialog = vi.fn();

vi.mock('vscode', () => ({
    window: {
        createWebviewPanel: (_type: string, title: string) => {
            const received: Listener[] = [];
            const disposed: Listener[] = [];
            const webview = {
                html: '',
                postMessage: async (message: unknown) => { if (panel.disposed) { return false; } panel.posted.push(message); return true; },
                onDidReceiveMessage: (listener: Listener) => { received.push(listener); return { dispose: () => undefined }; },
            };
            const panel = {
                title,
                posted: [] as any[],
                reveal: vi.fn(),
                disposed: false,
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
        showOpenDialog: (...args: unknown[]) => mockShowOpenDialog(...args),
    },
    Uri: {
        file: (p: string) => ({ fsPath: p }),
        joinPath: (base: { fsPath: string }, ...parts: string[]) => ({ fsPath: [base.fsPath, ...parts].join('/') }),
    },
    ViewColumn: { Active: -1 },
}), { virtual: true });

vi.mock('../../../../webview/providers/views/PanelWebview', () => ({
    PanelWebview: { getHtmlForWebview: () => '<html></html>' },
}));

const mockAdd = vi.fn();
const mockConfigure = vi.fn();
const mockInit = vi.fn();
vi.mock('../../../../services/openapi/openApiReferenceService', () => ({
    addOpenApiReference: (...args: unknown[]) => mockAdd(...args),
    configureOpenApiReference: (...args: unknown[]) => mockConfigure(...args),
    openApiFormInit: (...args: unknown[]) => mockInit(...args),
}));

import { openOpenApiForm, rootNamespace } from '../../../../webview/providers/OpenApiReferencePanel';
import { DEFAULT_OPENAPI_SETTINGS } from '../../../../types/openApiReference';

const extensionUri = { fsPath: '/ext' } as any;

describe('OpenAPI form (host)', () => {
    let root: string;
    let projectPath: string;

    beforeEach(() => {
        mockPanels.length = 0;
        vi.clearAllMocks();
        root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'openapi-form-')));
        projectPath = path.join(root, 'My-Client.csproj');
        fs.writeFileSync(projectPath, '<Project Sdk="Microsoft.NET.Sdk"></Project>');
    });
    afterEach(() => {
        mockPanels.forEach(panel => panel.dispose());
        fs.rmSync(root, { recursive: true, force: true });
    });

    test("the namespace starts as the project's RootNamespace, else its name as an identifier", () => {
        expect(rootNamespace(projectPath)).toBe('My_Client');
        fs.writeFileSync(projectPath, '<Project><PropertyGroup><RootNamespace>Acme.Client</RootNamespace></PropertyGroup></Project>');
        expect(rootNamespace(projectPath)).toBe('Acme.Client');
    });

    test("Add with a reference already: the namespace starts as its (NSwag's ApiException is only in the first client)", async () => {
        fs.writeFileSync(projectPath, '<Project>\n  <ItemGroup>\n    <OpenApiReference Include="OpenAPIs\\a.json" Namespace="Acme.Api" />\n  </ItemGroup>\n</Project>');
        await openOpenApiForm(extensionUri, projectPath);
        await mockPanels[0].receive({ type: 'ready' });
        expect(mockPanels[0].posted[0].payload.settings.namespace).toBe('Acme.Api');
    });

    test('Add: init with an empty URL; browse; save adds and closes the tab', async () => {
        await openOpenApiForm(extensionUri, projectPath);
        const panel = mockPanels[0];
        expect(panel.title).toBe('Add OpenAPI Reference: My-Client');
        await panel.receive({ type: 'ready' });
        expect(panel.posted).toEqual([{ type: 'init', payload: {
            mode: 'add', projectName: 'My-Client', source: { kind: 'url', value: '' }, settings: { ...DEFAULT_OPENAPI_SETTINGS, namespace: 'My_Client' },
        } }]);

        mockShowOpenDialog.mockResolvedValue([{ fsPath: '/specs/pets.yaml' }]);
        await panel.receive({ type: 'browse' });
        expect(panel.posted[1]).toEqual({ type: 'browsed', path: '/specs/pets.yaml' });

        mockAdd.mockResolvedValue({ ok: true });
        const source = { kind: 'file', value: '/specs/pets.yaml' };
        await panel.receive({ type: 'save', source, settings: DEFAULT_OPENAPI_SETTINGS });
        expect(mockAdd).toHaveBeenCalledWith(projectPath, source, DEFAULT_OPENAPI_SETTINGS);
        expect(panel.disposed).toBe(true);
    });

    test('a refusal shows in the form, which stays open; a cancelled question only ends busy', async () => {
        await openOpenApiForm(extensionUri, projectPath);
        const panel = mockPanels[0];
        mockAdd.mockResolvedValueOnce({ ok: false, message: 'Enter an http(s) URL' }).mockResolvedValueOnce({ ok: false });
        await panel.receive({ type: 'save', source: { kind: 'url', value: 'x' }, settings: DEFAULT_OPENAPI_SETTINGS });
        expect(panel.posted).toEqual([{ type: 'busy', busy: true }, { type: 'error', message: 'Enter an http(s) URL' }, { type: 'busy', busy: false }]);
        panel.posted.length = 0;
        await panel.receive({ type: 'save', source: { kind: 'url', value: 'https://x/a.json' }, settings: DEFAULT_OPENAPI_SETTINGS });
        expect(panel.posted).toEqual([{ type: 'busy', busy: true }, { type: 'busy', busy: false }]);
        expect(panel.disposed).toBe(false);
    });

    test('Configure: the reference\'s settings; Finish configures; a second open reveals the tab', async () => {
        const doc = path.join(root, 'OpenAPIs', 'pets.json');
        const init = { mode: 'configure', projectName: 'My-Client', documentName: 'pets.json', source: { kind: 'url', value: 'https://x/pets.json' }, settings: DEFAULT_OPENAPI_SETTINGS };
        mockInit.mockReturnValue(init);
        await openOpenApiForm(extensionUri, projectPath, doc);
        await openOpenApiForm(extensionUri, projectPath, doc);
        expect(mockPanels).toHaveLength(1);
        const panel = mockPanels[0];
        expect(panel.reveal).toHaveBeenCalled();
        expect(panel.title).toBe('Configure OpenAPI Reference: pets.json');
        await panel.receive({ type: 'ready' });
        expect(panel.posted).toEqual([{ type: 'init', payload: init }]);
        mockConfigure.mockResolvedValue({ ok: true });
        await panel.receive({ type: 'save', source: init.source, settings: { ...DEFAULT_OPENAPI_SETTINGS, namespace: 'N' } });
        expect(mockConfigure).toHaveBeenCalledWith(projectPath, doc, { ...DEFAULT_OPENAPI_SETTINGS, namespace: 'N' });
        expect(panel.disposed).toBe(true);
    });

    test('Configure of a reference that cannot be configured shows why; Cancel closes', async () => {
        mockInit.mockReturnValue({ message: 'pets.json is not listed by itself' });
        await openOpenApiForm(extensionUri, projectPath, path.join(root, 'pets.json'));
        const panel = mockPanels[0];
        await panel.receive({ type: 'ready' });
        expect(panel.posted).toEqual([{ type: 'error', message: 'pets.json is not listed by itself' }]);
        await panel.receive({ type: 'cancel' });
        expect(panel.disposed).toBe(true);
    });
});
