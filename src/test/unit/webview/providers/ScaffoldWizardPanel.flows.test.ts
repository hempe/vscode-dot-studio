// The scaffolding wizard's tab: what it sends the page (init, busy, errors), when it closes, and the outside world it gives the
// scaffolding service (packages read from MSBuild or the project file, referenced projects, the namespace, installs, refresh)
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type Listener = (value: any) => any;

interface FakePanel {
    posted: any[];
    disposed: boolean;
    receive(request: unknown): Promise<void>;
}
const mockPanels: FakePanel[] = [];
const mockUi = { answer: undefined as string | undefined, warnings: [] as Array<{ message: string; detail?: string }>, opened: [] as string[], lines: [] as string[] };

vi.mock('vscode', () => ({
    window: {
        createWebviewPanel: () => {
            const received: Listener[] = [];
            const panel = {
                posted: [] as any[],
                disposed: false,
                webview: {
                    html: '',
                    postMessage: async (message: unknown) => { panel.posted.push(message); return true; },
                    onDidReceiveMessage: (listener: Listener) => { received.push(listener); return { dispose: () => undefined }; },
                },
                receive: async (request: unknown) => { await Promise.all(received.map(listener => listener(request))); },
                onDidDispose: (listener: () => void) => { panel.closeListeners.push(listener); return { dispose: () => undefined }; },
                closeListeners: [] as Array<() => void>,
                dispose: () => { panel.disposed = true; panel.closeListeners.splice(0).forEach(listener => listener()); },
            };
            mockPanels.push(panel);
            return panel;
        },
        createOutputChannel: () => ({ appendLine: (line: string) => mockUi.lines.push(line), show: vi.fn() }),
        showWarningMessage: async (message: string, options: { detail?: string }) => { mockUi.warnings.push({ message, detail: options.detail }); return mockUi.answer; },
        withProgress: (_options: unknown, task: () => Promise<unknown>) => task(),
        showTextDocument: async (uri: { fsPath: string }) => { mockUi.opened.push(uri.fsPath); },
    },
    Uri: {
        joinPath: (base: { fsPath: string }, ...parts: string[]) => ({ fsPath: [base.fsPath, ...parts].join('/') }),
        file: (fsPath: string) => ({ fsPath }),
    },
    ViewColumn: { Active: -1 },
    ProgressLocation: { Notification: 15 },
}));

vi.mock('../../../../webview/providers/views/PanelWebview', () => ({
    PanelWebview: { getHtmlForWebview: () => '<html></html>' },
}));
const mockEnsureTool = vi.fn();
vi.mock('../../../../services/tools/toolInstallOffer', () => ({ ensureTool: (...args: unknown[]) => mockEnsureTool(...args) }));
vi.mock('../../../../services/tools/dotnetTools', () => ({ runProcess: vi.fn(async () => ({ code: 0, output: 'ok' })) }));
const mockSolution = { project: undefined as { reevaluateItems: Mock } | undefined };
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: { getActiveSolution: () => ({ getProject: () => mockSolution.project }) },
}));
const mockEvaluate = vi.fn();
const mockInvalidate = vi.fn();
vi.mock('../../../../services/project/items/projectItemsService', () => ({
    ProjectItemsService: { instance: { evaluatePackages: (...args: unknown[]) => mockEvaluate(...args), invalidate: (...args: unknown[]) => mockInvalidate(...args) } },
}));
const mockDetails = vi.fn();
vi.mock('../../../../services/nuget/packageBrowseService', () => ({ PackageBrowseService: { getPackageDetails: (...args: unknown[]) => mockDetails(...args) } }));
const mockInstall = vi.fn();
vi.mock('../../../../services/nuget/packageOperationsService', () => ({ PackageOperationsService: { installPackage: (...args: unknown[]) => mockInstall(...args) } }));
const mockChangeVersions = vi.fn();
vi.mock('../../../../services/nuget/centralPackageOperations', () => ({ changePackageVersions: (...args: unknown[]) => mockChangeVersions(...args) }));
const mockNamespace = vi.fn();
vi.mock('../../../../services/code/namespaceService', () => ({ NamespaceService: { calculateExpectedNamespace: (...args: unknown[]) => mockNamespace(...args) } }));
vi.mock('../../../../services/debug/launch/targetFramework', () => ({ extractTargetFrameworks: async () => ['net10.0', 'net9.0'] }));

const mockRun = vi.fn();
vi.mock('../../../../services/scaffolding/scaffoldService', async () => ({
    ...(await vi.importActual<typeof import('../../../../services/scaffolding/scaffoldService')>('../../../../services/scaffolding/scaffoldService')),
    runScaffold: (...args: unknown[]) => mockRun(...args)
}));

import { openScaffoldWizard, scaffoldDeps } from '../../../../webview/providers/ScaffoldWizardPanel';

let root: string;
const write = (relative: string, text: string) => {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    return file;
};

beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'scaffold-panel-'));
    mockPanels.length = 0;
    Object.assign(mockUi, { answer: undefined, warnings: [], opened: [], lines: [] });
    mockSolution.project = undefined;
    [mockEnsureTool, mockEvaluate, mockInvalidate, mockDetails, mockInstall, mockChangeVersions, mockNamespace, mockRun].forEach(mock => mock.mockReset());
});
afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

describe('the scaffolding wizard tab', () => {
    function web() {
        const project = write('Shop.Web/Shop.Web.csproj', [
            '<Project Sdk="Microsoft.NET.Sdk.Web">',
            '  <PropertyGroup><RootNamespace>Shop</RootNamespace></PropertyGroup>',
            '  <ItemGroup>',
            '    <!-- <ProjectReference Include="..\\Old\\Old.csproj" /> -->',
            '    <ProjectReference Include="..\\Shop.Data\\Shop.Data.csproj" />',
            '    <PackageReference Include="Microsoft.EntityFrameworkCore.Sqlite" Version="10.0.0" />',
            '  </ItemGroup>',
            '</Project>',
        ].join('\n'));
        write('Shop.Web/Program.cs', 'builder.Services.AddRazorPages();');
        write('Shop.Data/Shop.Data.csproj', '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><ProjectReference Include="../Shop.Core/Shop.Core.csproj" /><PackageReference Include="Npgsql.EntityFrameworkCore.PostgreSQL" /></ItemGroup></Project>');
        write('Shop.Core/Shop.Core.csproj', '<Project Sdk="Microsoft.NET.Sdk"><ItemGroup><ProjectReference Include="../Shop.Data/Shop.Data.csproj" /></ItemGroup></Project>');
        return project;
    }

    it('ready: the page gets the project, its folder, the provider it uses and whether it has Razor Pages', async () => {
        mockEvaluate.mockRejectedValue(new Error('no MSBuild'));
        const project = web();
        openScaffoldWizard({ fsPath: '/ext' } as never, project, path.join(root, 'Shop.Web', 'Pages', 'Admin'));
        const panel = mockPanels[0];
        await panel.receive({ type: 'ready' });
        expect(panel.posted).toHaveLength(1);
        expect(panel.posted[0]).toMatchObject({
            type: 'init',
            payload: { projectName: 'Shop.Web', folder: 'Pages/Admin', newDbContextName: 'Shop.Data.ShopWebContext', provider: 'sqlite', usesRazorPages: true },
        });
    });

    it('create: busy while it runs, closed when done; an error or a throw is shown and the page can try again', async () => {
        const project = web();
        openScaffoldWizard({ fsPath: '/ext' } as never, project, path.dirname(project));
        const panel = mockPanels[0];

        mockRun.mockResolvedValueOnce({ kind: 'error', message: 'The model is missing.' });
        await panel.receive({ type: 'create', request: { scaffolder: 'x' } });
        // Logged as an error as well
        const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        mockRun.mockRejectedValueOnce(new Error('boom'));
        await panel.receive({ type: 'create', request: { scaffolder: 'x' } });
        mockRun.mockResolvedValueOnce({ kind: 'cancelled' });
        await panel.receive({ type: 'create', request: { scaffolder: 'x' } });
        expect(panel.posted).toEqual([
            { type: 'busy', busy: true }, { type: 'error', message: 'The model is missing.' }, { type: 'busy', busy: false },
            { type: 'busy', busy: true }, { type: 'error', message: 'Error: boom' }, { type: 'busy', busy: false },
            { type: 'busy', busy: true }, { type: 'busy', busy: false },
        ]);
        expect(panel.disposed).toBe(false);
        expect(logged).toHaveBeenCalled();
        logged.mockRestore();

        mockRun.mockResolvedValueOnce({ kind: 'done' });
        await panel.receive({ type: 'create', request: { scaffolder: 'x' } });
        expect(panel.disposed).toBe(true);
    });

    it('a second Create while the generator runs is ignored', async () => {
        const project = web();
        openScaffoldWizard({ fsPath: '/ext' } as never, project, path.dirname(project));
        const panel = mockPanels[0];
        let finish: (value: unknown) => void = () => undefined;
        mockRun.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        const first = panel.receive({ type: 'create', request: { scaffolder: 'x' } });
        await panel.receive({ type: 'create', request: { scaffolder: 'x' } });
        finish({ kind: 'error', message: 'x' });
        await first;
        expect(mockRun).toHaveBeenCalledTimes(1);
    });

    it('Cancel closes the tab', async () => {
        openScaffoldWizard({ fsPath: '/ext' } as never, web(), root);
        await mockPanels[0].receive({ type: 'cancel' });
        expect(mockPanels[0].disposed).toBe(true);
    });
});

describe('scaffoldDeps', () => {
    it('project packages: MSBuild\'s evaluation, else the project file\'s PackageReferences', async () => {
        const project = write('A/A.csproj', '<Project><ItemGroup><PackageReference Include="X" Version="1.0" /><PackageReference Include="Y"></PackageReference><PackageReference Version="2" /></ItemGroup></Project>');
        mockEvaluate.mockResolvedValueOnce({ references: [{ id: 'Z', version: '3.0', extra: true }] });
        expect(await scaffoldDeps.projectPackages(project)).toEqual([{ id: 'Z', version: '3.0' }]);
        mockEvaluate.mockResolvedValueOnce(undefined);
        expect(await scaffoldDeps.projectPackages(project)).toEqual([{ id: 'X', version: '1.0' }, { id: 'Y', version: '' }]);
        mockEvaluate.mockResolvedValueOnce(undefined);
        expect(await scaffoldDeps.projectPackages(path.join(root, 'gone.csproj'))).toEqual([]);
    });

    it('referenced project packages: every project referenced directly or through others, once, a missing one skipped', async () => {
        mockEvaluate.mockResolvedValue(undefined);
        const a = write('A/A.csproj', '<Project><ItemGroup><ProjectReference Include="..\\B\\B.csproj" /><ProjectReference Include="../Gone/Gone.csproj" /></ItemGroup></Project>');
        write('B/B.csproj', '<Project><ItemGroup><ProjectReference Include="../A/A.csproj" /><PackageReference Include="FromB" Version="1" /></ItemGroup></Project>');
        expect(await scaffoldDeps.referencedProjectPackages(a)).toEqual([{ id: 'FromB', version: '1' }]);
    });

    it('the namespace: the solution\'s answer, else RootNamespace and folders from the project file', async () => {
        const project = write('A/A.csproj', '<Project><PropertyGroup><RootNamespace>Root</RootNamespace></PropertyGroup></Project>');
        mockNamespace.mockResolvedValueOnce('From.Solution');
        expect(await scaffoldDeps.namespaceOf(project, path.join(root, 'A', 'Pages'))).toBe('From.Solution');
        mockNamespace.mockRejectedValueOnce(new Error('no solution'));
        expect(await scaffoldDeps.namespaceOf(project, path.join(root, 'A', 'Pages', 'Admin'))).toBe('Root.Pages.Admin');
    });

    it('versions of a package: its versions and the current one; none when the feeds do not know it', async () => {
        mockDetails.mockResolvedValueOnce({ versions: ['1.0', '2.0'], currentVersion: '2.1' });
        expect(await scaffoldDeps.versions('X')).toEqual(['1.0', '2.0', '2.1']);
        mockDetails.mockResolvedValueOnce({ currentVersion: '1.0' });
        expect(await scaffoldDeps.versions('X')).toEqual(['1.0']);
        mockDetails.mockResolvedValueOnce(undefined);
        expect(await scaffoldDeps.versions('X')).toEqual([]);
    });

    it('install packages: versioned ones as the NuGet manager installs them, the others one by one; cancelled says so', async () => {
        mockChangeVersions.mockResolvedValueOnce({ cancelled: false, results: [{ success: true }] });
        mockInstall.mockResolvedValueOnce({ success: true, message: 'latest' });
        const results = await scaffoldDeps.installPackages('/p/A.csproj', [{ id: 'X', version: '1.0' }, { id: 'Y' }]);
        expect(mockChangeVersions).toHaveBeenCalledWith([{ id: 'X', version: '1.0', projects: ['/p/A.csproj'] }], 'shared');
        expect(mockInstall).toHaveBeenCalledWith({ projectPath: '/p/A.csproj', packageId: 'Y' });
        expect(results).toEqual([{ success: true }, { success: true, message: 'latest' }]);

        mockChangeVersions.mockResolvedValueOnce({ cancelled: true, results: [] });
        expect(await scaffoldDeps.installPackages('/p/A.csproj', [{ id: 'X', version: '1.0' }, { id: 'Y' }]))
            .toEqual([{ success: false, message: 'Cancelled: the packages were not added.' }]);

        mockChangeVersions.mockClear();
        await scaffoldDeps.installPackages('/p/A.csproj', [{ id: 'Y' }]);
        expect(mockChangeVersions).not.toHaveBeenCalled();
    });

    it('refresh: the solution\'s project evaluates its items again; a project outside the solution is forgotten', async () => {
        await scaffoldDeps.refresh('/p/A.csproj');
        expect(mockInvalidate).toHaveBeenCalledWith('/p/A.csproj');
        mockSolution.project = { reevaluateItems: vi.fn(async () => undefined) };
        await scaffoldDeps.refresh('/p/A.csproj');
        expect(mockSolution.project.reevaluateItems).toHaveBeenCalled();
        expect(mockInvalidate).toHaveBeenCalledTimes(1);
    });

    it('the rest: ensureTool, ask, progress, framework, log, exists, open', async () => {
        mockEnsureTool.mockResolvedValueOnce({ scope: 'local' }).mockResolvedValueOnce(undefined);
        expect(await scaffoldDeps.ensureTool('/p')).toBe(true);
        expect(await scaffoldDeps.ensureTool('/p')).toBe(false);
        expect(mockEnsureTool.mock.calls[0][0]).toMatchObject({ packageId: 'dotnet-aspnet-codegenerator', cwd: '/p' });

        mockUi.answer = 'Add';
        expect(await scaffoldDeps.ask('Add packages?', 'X 1.0', 'Add')).toBe(true);
        mockUi.answer = undefined;
        expect(await scaffoldDeps.ask('Add packages?', 'X 1.0', 'Add')).toBe(false);
        expect(mockUi.warnings[0]).toEqual({ message: 'Add packages?', detail: 'X 1.0' });

        expect(await scaffoldDeps.progress('Working', async () => 42)).toBe(42);
        expect(await scaffoldDeps.framework('/p/A.csproj')).toBe('net10.0');

        scaffoldDeps.log('  \n');
        scaffoldDeps.log('line one\n');
        expect(mockUi.lines).toEqual(['line one']);

        expect(scaffoldDeps.exists(root)).toBe(true);
        expect(scaffoldDeps.exists(path.join(root, 'nope'))).toBe(false);
        await scaffoldDeps.open('/p/Page.cshtml');
        expect(mockUi.opened).toEqual(['/p/Page.cshtml']);
        expect(await scaffoldDeps.dotnet(['--version'], '/p')).toEqual({ code: 0, output: 'ok' });
    });
});
