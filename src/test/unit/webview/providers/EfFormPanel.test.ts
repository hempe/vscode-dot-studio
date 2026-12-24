// The Entity Framework form on the host: what it sends the webview and what it does with the webview's requests
type Listener = (value: any) => any;

interface FakePanel {
    title: string;
    posted: any[];
    disposed: boolean;
    revealed: number;
    receive(request: unknown): Promise<void>;
    dispose(): void;
}
const mockPanels: FakePanel[] = [];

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
                disposed: false,
                revealed: 0,
                get webview() {
                    if (panel.disposed) {
                        throw new Error('Webview is disposed');
                    }
                    return webview;
                },
                reveal: () => { panel.revealed++; },
                onDidDispose: (listener: Listener) => { disposed.push(listener); return { dispose: () => undefined }; },
                receive: async (request: unknown) => { await Promise.all(received.map(listener => listener(request))); },
                dispose: () => { panel.disposed = true; disposed.forEach(listener => listener(undefined)); },
            };
            mockPanels.push(panel);
            return panel;
        },
    },
    ViewColumn: { Active: -1 },
    Uri: { joinPath: (base: { fsPath: string }, ...parts: string[]) => ({ fsPath: [base.fsPath, ...parts].join('/') }) },
}), { virtual: true });
vi.mock('../../../../webview/providers/views/PanelWebview', () => ({ PanelWebview: { getHtmlForWebview: () => '<html></html>' } }));
vi.mock('../../../../services/entityFramework/efCommands', () => ({}));
vi.mock('../../../../features/loaders', () => ({ featureContext: () => undefined }));
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
vi.mock('../../../../services/debug/startupState', () => ({ startupState: { project: () => null } }));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { waitFor } from '@testing-library/react';
import { EfFormEnv, openEfForm } from '../../../../webview/providers/EfFormPanel';
import { EfFormMemory } from '../../../../services/entityFramework/efFormMemory';
import { EfFormValues } from '../../../../types/efForm';

const calls: string[] = [];
let memory: EfFormMemory = {};
let contexts: string[] = ['Shop.ShopContext', 'Shop.AuditContext'];

const env = (over: Partial<EfFormEnv> = {}): EfFormEnv => ({
    projects: () => [
        { path: '/w/Data/Data.csproj', name: 'Data', isExecutable: false, core: true, ef6: true },
        { path: '/w/Web/Web.csproj', name: 'Web', isExecutable: true, core: true, ef6: false },
        { path: '/w/Lib/Lib.csproj', name: 'Lib', isExecutable: false, core: false, ef6: false },
    ],
    solutionStartup: () => '/w/Web/Web.csproj',
    memory: () => memory,
    saveMemory: next => { memory = next; calls.push('saveMemory'); },
    connection: async () => undefined,
    saveConnection: async (project, value) => { calls.push(`saveConnection ${project} ${value ? value.connection : '-'}`); },
    listContexts: async values => { calls.push(`contexts ${values.tool} ${values.project} ${values.startupProject}`); return { contexts }; },
    listMigrations: async (command, values) => { calls.push(`migrations ${command} ${values.context}`); return { migrations: [{ id: '1_Initial', name: 'Initial', applied: true }] }; },
    commandLine: async (command, values) => `${values.tool} ${command} ${values.project} ${values.context}`.trim(),
    run: async (command, values) => { calls.push(`run ${command} ${values.name}`); return { kind: 'started' }; },
    saveAs: async () => '/w/out.sql',
    copy: text => { calls.push(`copy ${text}`); },
    bundleOutput: () => '/w/efbundle',
    runtime: () => 'linux-x64',
    ...over,
});

beforeEach(() => {
    mockPanels.length = 0;
    calls.length = 0;
    memory = {};
    contexts = ['Shop.ShopContext', 'Shop.AuditContext'];
});

// The tabs a test left open would be revealed by the next one
afterEach(() => mockPanels.filter(panel => !panel.disposed).forEach(panel => panel.dispose()));

/** Until the DbContexts (and for Update Database and the script, the migrations) are listed */
const listed = (panel: FakePanel) => waitFor(() => {
    expect(lastOf(panel, 'contexts')?.loading).toBe(false);
    expect(lastOf(panel, 'commandLine')).toBeDefined();
});
const lastOf = (panel: FakePanel, type: string) => [...panel.posted].reverse().find(message => message.type === type);

describe('the Entity Framework form', () => {
    it('opens a tab for the command and project, and starts with the defaults, the projects and both tools', async () => {
        await openEfForm({ fsPath: '/ext' } as any, 'addMigration', '/w/Data/Data.csproj', env());
        const panel = mockPanels[0];
        expect(panel.title).toBe('Add Migration: Data');
        await panel.receive({ type: 'ready' });
        await listed(panel);
        const init = lastOf(panel, 'init').payload;
        expect(init).toMatchObject({
            command: 'addMigration', projectName: 'Data', tools: ['core', 'ef6'],
            projects: { core: [{ path: '/w/Data/Data.csproj', name: 'Data' }, { path: '/w/Web/Web.csproj', name: 'Web' }], ef6: [{ path: '/w/Data/Data.csproj', name: 'Data' }] },
            startupProjects: [{ path: '/w/Web/Web.csproj', name: 'Web' }, { path: '/w/Data/Data.csproj', name: 'Data' }, { path: '/w/Lib/Lib.csproj', name: 'Lib' }],
        });
        expect(init.values).toMatchObject({ tool: 'core', project: '/w/Data/Data.csproj', startupProject: '/w/Web/Web.csproj' });
        // the DbContexts after the tab opened (dotnet ef dbcontext list builds); several: the first is taken
        expect(lastOf(panel, 'contexts')).toEqual({ type: 'contexts', loading: false, contexts, context: 'Shop.ShopContext' });
        expect(lastOf(panel, 'commandLine')).toEqual({ type: 'commandLine', text: 'core addMigration /w/Data/Data.csproj Shop.ShopContext' });
    });

    it('a second open of the same command and project shows the open tab', async () => {
        await openEfForm({ fsPath: '/ext' } as any, 'listMigrations', '/w/Data/Data.csproj', env());
        await openEfForm({ fsPath: '/ext' } as any, 'listMigrations', '/w/Data/Data.csproj', env());
        expect(mockPanels).toHaveLength(1);
        expect(mockPanels[0].revealed).toBe(1);
    });

    it('offers only the tools that have the command (no EF6 for Bundle Migrations)', async () => {
        await openEfForm({ fsPath: '/ext' } as any, 'bundleMigrations', '/w/Data/Data.csproj', env());
        await mockPanels[0].receive({ type: 'ready' });
        expect(lastOf(mockPanels[0], 'init').payload.tools).toEqual(['core']);
    });

    it('keeps the remembered context when it is still listed, and lists the migrations for Update Database', async () => {
        memory = { contexts: { 'core|/w/Data/Data.csproj': 'Shop.AuditContext' } };
        await openEfForm({ fsPath: '/ext' } as any, 'updateDatabase', '/w/Data/Data.csproj', env());
        const panel = mockPanels[0];
        await panel.receive({ type: 'ready' });
        await listed(panel);
        expect(lastOf(panel, 'contexts').context).toBe('Shop.AuditContext');
        await waitFor(() => expect(lastOf(panel, 'migrations')).toEqual({ type: 'migrations', loading: false, migrations: [{ id: '1_Initial', name: 'Initial', applied: true }] }));
        expect(calls).toContain('migrations updateDatabase Shop.AuditContext');
    });

    it('a change answers with the command line; another project or tool lists the contexts again, the same does not', async () => {
        await openEfForm({ fsPath: '/ext' } as any, 'addMigration', '/w/Data/Data.csproj', env());
        const panel = mockPanels[0];
        await panel.receive({ type: 'ready' });
        await listed(panel);
        const values: EfFormValues = lastOf(panel, 'init').payload.values;
        calls.length = 0;
        await panel.receive({ type: 'change', values: { ...values, context: 'Shop.ShopContext', name: 'X' } });
        await listed(panel);
        expect(calls).toEqual([]);
        contexts = ['Shop.Data.Migrations.Configuration'];
        await panel.receive({ type: 'change', values: { ...values, tool: 'ef6', context: 'Shop.ShopContext' } });
        await listed(panel);
        expect(calls).toEqual(['contexts ef6 /w/Data/Data.csproj /w/Web/Web.csproj']);
        // a single one: no --context needed
        expect(lastOf(panel, 'contexts')).toMatchObject({ contexts: ['Shop.Data.Migrations.Configuration'], context: '' });
        expect(lastOf(panel, 'commandLine').text).toBe('ef6 addMigration /w/Data/Data.csproj');
    });

    it('Run: started closes the tab and remembers the values and the connection string', async () => {
        await openEfForm({ fsPath: '/ext' } as any, 'updateDatabase', '/w/Data/Data.csproj', env());
        const panel = mockPanels[0];
        await panel.receive({ type: 'ready' });
        await listed(panel);
        const values: EfFormValues = lastOf(panel, 'init').payload.values;
        await panel.receive({ type: 'run', values: { ...values, connection: 'Data Source=x.db', context: 'Shop.AuditContext' } });
        expect(calls.slice(-3)).toEqual(['run updateDatabase ', 'saveMemory', 'saveConnection /w/Data/Data.csproj Data Source=x.db']);
        expect(memory.contexts).toEqual({ 'core|/w/Data/Data.csproj': 'Shop.AuditContext' });
        expect(panel.disposed).toBe(true);
    });

    it('Run refused: the reason in the tab, which stays and can run again; cancelled: nothing', async () => {
        let outcome: any = { kind: 'error', message: 'Pick a startup project.' };
        await openEfForm({ fsPath: '/ext' } as any, 'listMigrations', '/w/Data/Data.csproj', env({ run: async () => outcome }));
        const panel = mockPanels[0];
        await panel.receive({ type: 'ready' });
        const values = lastOf(panel, 'init').payload.values;
        await panel.receive({ type: 'run', values });
        expect(panel.posted).toContainEqual({ type: 'error', message: 'Pick a startup project.' });
        expect(panel.posted.slice(-1)[0]).toEqual({ type: 'busy', busy: false });
        expect(panel.disposed).toBe(false);
        outcome = { kind: 'cancelled' };
        await panel.receive({ type: 'run', values });
        expect(panel.disposed).toBe(false);
        expect(memory).toEqual({});
    });

    it('Browse... answers with the file; Copy copies; Cancel closes', async () => {
        await openEfForm({ fsPath: '/ext' } as any, 'generateScript', '/w/Data/Data.csproj', env());
        const panel = mockPanels[0];
        await panel.receive({ type: 'ready' });
        await panel.receive({ type: 'browse', values: lastOf(panel, 'init').payload.values });
        expect(lastOf(panel, 'browsed')).toEqual({ type: 'browsed', path: '/w/out.sql' });
        await panel.receive({ type: 'copy', text: 'dotnet ef migrations script 0' });
        expect(calls).toContain('copy dotnet ef migrations script 0');
        await panel.receive({ type: 'cancel' });
        expect(panel.disposed).toBe(true);
    });

    it('a context list that fails says why, and the form stays usable', async () => {
        await openEfForm({ fsPath: '/ext' } as any, 'addMigration', '/w/Data/Data.csproj', env({ listContexts: async () => ({ contexts: [], error: 'Build failed.' }) }));
        const panel = mockPanels[0];
        await panel.receive({ type: 'ready' });
        await listed(panel);
        expect(lastOf(panel, 'contexts')).toEqual({ type: 'contexts', loading: false, contexts: [], context: '', error: 'Build failed.' });
    });
});
