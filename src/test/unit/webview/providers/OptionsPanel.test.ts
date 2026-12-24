// The Options tab on the host: the settings it sends, the writes its messages make (scope, inherited values), and live updates
type Listener = (value: any) => any;

interface FakePanel {
    posted: any[];
    reveal: jest.Mock;
    receive(request: unknown): Promise<void>;
    dispose(): void;
}
const mockPanels: FakePanel[] = [];
const mockConfigListeners: Listener[] = [];
/** settings.json of the user and the workspace */
const mockStore: { user: Record<string, unknown>; workspace: Record<string, unknown> } = { user: {}, workspace: {} };
const mockUpdate = vi.fn();
const mockExecute = vi.fn();
let mockFolders: unknown[] | undefined;

vi.mock('vscode', () => ({
    window: {
        createWebviewPanel: () => {
            const received: Listener[] = [];
            const disposed: Listener[] = [];
            const panel = {
                posted: [] as any[],
                reveal: vi.fn(),
                webview: {
                    html: '',
                    postMessage: async (message: unknown) => { panel.posted.push(message); return true; },
                    onDidReceiveMessage: (listener: Listener) => { received.push(listener); return { dispose: () => undefined }; },
                },
                onDidDispose: (listener: Listener) => { disposed.push(listener); return { dispose: () => undefined }; },
                receive: async (request: unknown) => { await Promise.all(received.map(listener => listener(request))); },
                dispose: () => disposed.forEach(listener => listener(undefined)),
            };
            mockPanels.push(panel);
            return panel;
        },
    },
    workspace: {
        get workspaceFolders() { return mockFolders; },
        getConfiguration: () => ({
            inspect: (key: string) => ({
                key,
                defaultValue: key === 'shinobi.solutionExplorer.previewSelectedItems' ? true : key === 'shinobi.build.maxCpuCount' ? null : 'sidebar',
                globalValue: mockStore.user[key],
                workspaceValue: mockStore.workspace[key],
            }),
            update: async (key: string, value: unknown, target: number) => {
                mockUpdate(key, value, target);
                const store = target === 1 ? mockStore.user : mockStore.workspace;
                if (value === undefined) { delete store[key]; } else { store[key] = value; }
            },
        }),
        onDidChangeConfiguration: (listener: Listener) => {
            mockConfigListeners.push(listener);
            return { dispose: () => mockConfigListeners.splice(mockConfigListeners.indexOf(listener), 1) };
        },
    },
    commands: { executeCommand: (...args: unknown[]) => mockExecute(...args) },
    ConfigurationTarget: { Global: 1, Workspace: 2 },
    ViewColumn: { Active: -1 },
    Uri: { joinPath: () => ({}) },
    env: { language: 'en' },
}), { virtual: true });
vi.mock('../../../../webview/providers/views/PanelWebview', () => ({ PanelWebview: { getHtmlForWebview: () => '' } }));

import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { OptionsPanel } from '../../../../webview/providers/OptionsPanel';

/** What the loader hands the panel (features/loaders.ts) */
const ctx = { extensionUri: {}, extension: { get packageJSON() { return MANIFEST; } } } as never;
const NLS = { 'config.location': 'Where the Solution Explorer is' };

const MANIFEST = {
    contributes: {
        configuration: [{
            title: 'Solution Explorer',
            properties: {
                'shinobi.solutionExplorer.location': { type: 'string', enum: ['sidebar', 'explorer'], default: 'sidebar', description: '%config.location%' },
                'shinobi.solutionExplorer.previewSelectedItems': { type: 'boolean', default: true, markdownDescription: 'Preview *the* file' },
                'shinobi.build.maxCpuCount': { type: ['integer', 'null'], default: null, minimum: 1, markdownDescription: 'CPUs' },
                'shinobi.refactorings.disabled': { type: 'array', default: [], scope: 'application', markdownDescription: 'Off' },
            },
        }],
    },
};

const panel = () => mockPanels[mockPanels.length - 1];
const lastState = () => [...panel().posted].reverse().find(message => message.type === 'state')?.state;
const setting = (key: string) => lastState()?.settings.find((entry: any) => entry.key === key);
const lastError = () => [...panel().posted].reverse().find(message => message.type === 'error')?.message;

beforeEach(() => {
    mockStore.user = {};
    mockStore.workspace = {};
    mockFolders = [{ uri: {} }];
    vi.clearAllMocks();
});
afterEach(() => panel()?.dispose());

test('ready: every setting with its page, control, translated description and values', async () => {
    OptionsPanel.show(ctx, NLS);
    mockStore.user['shinobi.solutionExplorer.previewSelectedItems'] = false;
    await panel().receive({ type: 'ready' });
    expect(lastState().hasWorkspace).toBe(true);
    expect(setting('shinobi.solutionExplorer.location')).toMatchObject({
        page: ['Projects and Solutions', 'General'], control: 'enum', description: 'Where the Solution Explorer is',
    });
    expect(setting('shinobi.solutionExplorer.previewSelectedItems').inspect).toMatchObject({ defaultValue: true, globalValue: false });
});

test('a second show reveals the open tab', () => {
    OptionsPanel.show(ctx, NLS);
    OptionsPanel.show(ctx, NLS);
    expect(mockPanels.length).toBeGreaterThan(0);
    expect(panel().reveal).toHaveBeenCalled();
});

test('set writes to the user settings by default and to the workspace when asked', async () => {
    OptionsPanel.show(ctx, NLS);
    await panel().receive({ type: 'set', key: 'shinobi.solutionExplorer.previewSelectedItems', value: false, scope: 'user' });
    expect(mockUpdate).toHaveBeenLastCalledWith('shinobi.solutionExplorer.previewSelectedItems', false, 1);
    await panel().receive({ type: 'set', key: 'shinobi.solutionExplorer.previewSelectedItems', value: true, scope: 'workspace' });
    expect(mockUpdate).toHaveBeenLastCalledWith('shinobi.solutionExplorer.previewSelectedItems', true, 2);
    expect(setting('shinobi.solutionExplorer.previewSelectedItems').inspect).toMatchObject({ globalValue: false, workspaceValue: true });
});

test('picking the default again removes the entry', async () => {
    OptionsPanel.show(ctx, NLS);
    mockStore.user['shinobi.solutionExplorer.previewSelectedItems'] = false;
    await panel().receive({ type: 'set', key: 'shinobi.solutionExplorer.previewSelectedItems', value: true, scope: 'user' });
    expect(mockUpdate).toHaveBeenLastCalledWith('shinobi.solutionExplorer.previewSelectedItems', undefined, 1);
});

test('reset removes the scope\'s entry', async () => {
    OptionsPanel.show(ctx, NLS);
    mockStore.workspace['shinobi.solutionExplorer.location'] = 'explorer';
    await panel().receive({ type: 'reset', key: 'shinobi.solutionExplorer.location', scope: 'workspace' });
    expect(mockUpdate).toHaveBeenLastCalledWith('shinobi.solutionExplorer.location', undefined, 2);
});

test('values that do not fit the setting, other keys and workspace writes of user-only settings are refused', async () => {
    OptionsPanel.show(ctx, NLS);
    await panel().receive({ type: 'set', key: 'shinobi.solutionExplorer.location', value: 'nowhere', scope: 'user' });
    await panel().receive({ type: 'set', key: 'shinobi.solutionExplorer.previewSelectedItems', value: 'yes', scope: 'user' });
    await panel().receive({ type: 'set', key: 'shinobi.build.maxCpuCount', value: 0, scope: 'user' });
    // An integer setting: 2.5 CPUs would reach settings.json and the build would ignore it
    await panel().receive({ type: 'set', key: 'shinobi.build.maxCpuCount', value: 2.5, scope: 'user' });
    await panel().receive({ type: 'set', key: 'editor.fontSize', value: 40, scope: 'user' });
    await panel().receive({ type: 'set', key: 'shinobi.refactorings.disabled', value: [], scope: 'workspace' });
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(lastError()).toBeTruthy();
    await panel().receive({ type: 'set', key: 'shinobi.build.maxCpuCount', value: 4, scope: 'user' });
    expect(mockUpdate).toHaveBeenLastCalledWith('shinobi.build.maxCpuCount', 4, 1);
});

test('without a folder there are no workspace settings', async () => {
    mockFolders = undefined;
    OptionsPanel.show(ctx, NLS);
    await panel().receive({ type: 'ready' });
    expect(lastState().hasWorkspace).toBe(false);
    await panel().receive({ type: 'set', key: 'shinobi.solutionExplorer.location', value: 'explorer', scope: 'workspace' });
    expect(mockUpdate).not.toHaveBeenCalled();
});

test('a change made elsewhere (VS Code\'s Settings, settings.json) updates the tab', async () => {
    OptionsPanel.show(ctx, NLS);
    await panel().receive({ type: 'ready' });
    mockStore.user['shinobi.solutionExplorer.location'] = 'explorer';
    await Promise.all(mockConfigListeners.map(listener => listener({ affectsConfiguration: (section: string) => section === 'shinobi' })));
    expect(setting('shinobi.solutionExplorer.location').inspect.globalValue).toBe('explorer');
    const count = panel().posted.length;
    await Promise.all(mockConfigListeners.map(listener => listener({ affectsConfiguration: () => false })));
    expect(panel().posted.length).toBe(count);
});

test('closing the tab stops listening', () => {
    OptionsPanel.show(ctx, NLS);
    expect(mockConfigListeners.length).toBe(1);
    panel().dispose();
    expect(mockConfigListeners.length).toBe(0);
});

test('the links open VS Code\'s Settings at the setting, and settings.json', async () => {
    OptionsPanel.show(ctx, NLS);
    await panel().receive({ type: 'openSettings', key: 'shinobi.build.maxCpuCount' });
    expect(mockExecute).toHaveBeenLastCalledWith('workbench.action.openSettings', 'shinobi.build.maxCpuCount');
    await panel().receive({ type: 'openSettingsJson', scope: 'user' });
    expect(mockExecute).toHaveBeenLastCalledWith('workbench.action.openSettingsJson');
    await panel().receive({ type: 'openSettingsJson', scope: 'workspace' });
    expect(mockExecute).toHaveBeenLastCalledWith('workbench.action.openWorkspaceSettingsFile');
});
