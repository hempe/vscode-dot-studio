// The Publish tab on the host: its messages read and write the project's publish profiles and run `dotnet publish`
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type Listener = (value: any) => any;

interface FakePanel {
    title: string;
    posted: any[];
    reveal: Mock;
    receive(request: unknown): Promise<void>;
    dispose(): void;
}
const mockPanels: FakePanel[] = [];
const mockWindow = {
    showInputBox: vi.fn(),
    showWarningMessage: vi.fn(),
    showInformationMessage: vi.fn(),
    showTextDocument: vi.fn(),
    showOpenDialog: vi.fn(),
    showErrorMessage: vi.fn(),
};
const mockOpenExternal = vi.fn();
/** The tab's file watchers: their pattern and listeners; `fire` plays a change on disk */
interface FakeWatcher { base: string; pattern: string; listeners: Record<'create' | 'change' | 'delete', Listener[]>; disposed: boolean }
const mockWatchers: FakeWatcher[] = [];
const mockClipboard = vi.fn();

vi.mock('vscode', () => ({
    window: {
        createWebviewPanel: (_type: string, title: string) => {
            const received: Listener[] = [];
            const disposed: Listener[] = [];
            const panel = {
                title,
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
        showInputBox: (...args: unknown[]) => mockWindow.showInputBox(...args),
        showWarningMessage: (...args: unknown[]) => mockWindow.showWarningMessage(...args),
        showInformationMessage: (...args: unknown[]) => mockWindow.showInformationMessage(...args),
        showTextDocument: (...args: unknown[]) => mockWindow.showTextDocument(...args),
        showOpenDialog: (...args: unknown[]) => mockWindow.showOpenDialog(...args),
        showErrorMessage: (...args: unknown[]) => mockWindow.showErrorMessage(...args),
    },
    workspace: {
        createFileSystemWatcher: (glob: { base: string; pattern: string }) => {
            const watcher: FakeWatcher = { base: glob.base, pattern: glob.pattern, listeners: { create: [], change: [], delete: [] }, disposed: false };
            mockWatchers.push(watcher);
            const on = (kind: keyof FakeWatcher['listeners']) => (listener: Listener) => {
                watcher.listeners[kind].push(listener);
                return { dispose: () => { watcher.listeners[kind] = watcher.listeners[kind].filter(each => each !== listener); } };
            };
            return { onDidCreate: on('create'), onDidChange: on('change'), onDidDelete: on('delete'), dispose: () => { watcher.disposed = true; } };
        },
    },
    RelativePattern: class { constructor(readonly base: string, readonly pattern: string) { } },
    env: { openExternal: (...args: unknown[]) => mockOpenExternal(...args), clipboard: { writeText: (...args: unknown[]) => mockClipboard(...args) } },
    ViewColumn: { Active: -1 },
    Uri: { joinPath: () => ({}), file: (fsPath: string) => ({ fsPath }), parse: (url: string) => ({ url }) },
}));
// Azure: VS Code's Microsoft account, the Azure CLI and HTTP (ARM and Kudu) are stand-ins
const mockGetSession = vi.fn();
const mockExec = vi.fn();
const mockHttp = vi.fn();
vi.mock('../../../../services/build/publish/azureServices', () => ({
    authDeps: { getSession: (...args: unknown[]) => mockGetSession(...args), exec: (...args: unknown[]) => mockExec(...args) },
    azureHttp: (...args: unknown[]) => mockHttp(...args),
}));
vi.mock('../../../../webview/providers/views/PanelWebview', () => ({ PanelWebview: { getHtmlForWebview: () => '' } }));
vi.mock('../../../../services/build/buildConfiguration', () => ({ BuildConfiguration: { available: ['Debug', 'Release'] } }));
vi.mock('../../../../services/debug/launch/targetFramework', () => ({ extractTargetFrameworks: async () => ['net10.0', 'net8.0'] }));
const mockTasks: any[] = [];
const mockRunTask = vi.fn();
vi.mock('../../../../services/build/dotnetTaskProvider', () => ({
    DOTNET_TASK_TYPE: 'dotnet',
    createDotnetTask: (definition: unknown) => definition,
}));
/** What MSBuild writes into the task's error log (-flp9:LogFile=...;ErrorsOnly) */
let mockErrorLog = '';
vi.mock('../../../../services/build/runTask', () => ({
    runTask: async ({ errorLog, ...task }: { errorLog?: string }) => {
        mockTasks.push(task);
        if (errorLog) require('fs').writeFileSync(errorLog, mockErrorLog);
        return mockRunTask(task);
    },
}));
/** The open solution's file (the solution's folder bounds what Delete existing files may empty) */
let mockSolutionPath: string | undefined;
/** The open solution's projects (the tab closes when its project leaves them) */
let mockProjects: string[] = [];
const mockSolutionChanged: Listener[] = [];
const mockActiveSolutionChanged: Listener[] = [];
const mockSwitching = { value: false };
const mockSolution = {
    get solutionPath() { return mockSolutionPath; },
    get projects() { return new Map(mockProjects.map(project => [project, {}])); },
    onDidChange: (listener: Listener) => { mockSolutionChanged.push(listener); return { dispose: () => mockSolutionChanged.splice(mockSolutionChanged.indexOf(listener) >>> 0, 1) }; },
};
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: {
        getActiveSolution: () => mockSolutionPath === undefined ? undefined : mockSolution,
        onDidChangeActiveSolution: (listener: Listener) => { mockActiveSolutionChanged.push(listener); return { dispose: () => mockActiveSolutionChanged.splice(mockActiveSolutionChanged.indexOf(listener) >>> 0, 1) }; },
        get switching() { return mockSwitching.value; },
    },
}));

import { PublishPanel } from '../../../../webview/providers/PublishPanel';

/** What the loader hands the panel (features/loaders.ts) */
const ctx = { extensionUri: {}, workspaceState: { get: (key: string) => stateStore[key], update: async (key: string, value: unknown) => { stateStore[key] = value; } } } as never;
import { folderProfileXml, defaultFolderSettings, containerProfileXml, defaultContainerSettings } from '../../../../services/build/publish/publishProfiles';
import { azureProfileXml, AzureWebApp } from '../../../../services/build/publish/azureProfiles';

let root: string;
let project: string;
let profiles: string;
let stateStore: Record<string, unknown>;

const panel = () => mockPanels[mockPanels.length - 1];
const lastInit = () => [...panel().posted].reverse().find(message => message.type === 'init')?.payload;
const writeProfile = (name: string, settings: Partial<ReturnType<typeof defaultFolderSettings>> = {}) => {
    fs.mkdirSync(profiles, { recursive: true });
    const file = path.join(profiles, `${name}.pubxml`);
    fs.writeFileSync(file, folderProfileXml({ ...defaultFolderSettings('net10.0'), ...settings }));
    return file;
};
const open = async () => {
    PublishPanel.show(ctx, project);
    await panel().receive({ type: 'ready' });
};

beforeAll(() => { vi.spyOn(console, 'error').mockImplementation(() => undefined); });
beforeEach(() => {
    mockErrorLog = '';
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-panel-'));
    project = path.join(root, 'App', 'App.csproj');
    fs.mkdirSync(path.dirname(project), { recursive: true });
    fs.writeFileSync(project, '<Project Sdk="Microsoft.NET.Sdk" />');
    profiles = path.join(root, 'App', 'Properties', 'PublishProfiles');
    mockSolutionPath = path.join(root, 'App.sln');
    mockProjects = [project];
    mockSwitching.value = false;
    mockWatchers.length = 0;
    stateStore = {};

    mockTasks.length = 0;
    vi.clearAllMocks();
});
afterEach(() => {
    mockPanels.forEach(open => open.dispose());
    mockPanels.length = 0;
    fs.rmSync(root, { recursive: true, force: true });
});

describe('Publish tab', () => {

    it('opens one tab per project, and shows it again instead of a second one', () => {
        PublishPanel.show(ctx, project);
        PublishPanel.show(ctx, project);
        expect(mockPanels).toHaveLength(1);
        expect(panel().title).toBe('Publish: App');
        expect(panel().reveal).toHaveBeenCalledTimes(1);
        panel().dispose();
        PublishPanel.show(ctx, project);
        expect(mockPanels).toHaveLength(2);
    });

    it('lists the profiles with their publish folder, the frameworks and defaults for a new profile', async () => {
        writeProfile('FolderProfile');
        await open();
        const init = lastInit();
        expect(init).toMatchObject({
            projectName: 'App',
            configurations: ['Debug', 'Release'],
            frameworks: ['net10.0', 'net8.0'],
            newProfile: { configuration: 'Release', targetFramework: 'net10.0' },
            selected: undefined,
        });
        expect(init.runtimes).toContain('linux-x64');
        expect(init.hostRuntime).toMatch(/^(win|osx|linux)-/);
        expect(init.profiles).toEqual([expect.objectContaining({
            name: 'FolderProfile', target: 'Folder', publishFolder: path.join(root, 'App', 'bin', 'Release', 'net10.0', 'publish'), lastPublished: undefined,
        })]);
    });

    it('creates a new folder profile in the folder the user chose and selects it', async () => {
        writeProfile('FolderProfile');
        await open();
        await panel().receive({ type: 'createProfile', publishDir: 'out/site/' });
        const file = path.join(profiles, 'FolderProfile1.pubxml');
        expect(fs.readFileSync(file, 'utf8')).toContain('out/site/');
        expect(lastInit().selected).toBe('FolderProfile1');
        expect(lastInit().profiles.map((p: any) => p.name)).toEqual(['FolderProfile', 'FolderProfile1']);
    });

    it('saves changed settings into the profile', async () => {
        const file = writeProfile('FolderProfile');
        await open();
        await panel().receive({ type: 'saveSettings', profile: 'FolderProfile', settings: { ...defaultFolderSettings('net10.0'), configuration: 'Debug' } });
        expect(fs.readFileSync(file, 'utf8')).toContain('<Configuration>Debug</Configuration>');
        expect(lastInit()).toMatchObject({ selected: 'FolderProfile' });
    });

    it('reports a profile that was deleted meanwhile', async () => {
        await open();
        await panel().receive({ type: 'saveSettings', profile: 'Gone', settings: defaultFolderSettings('net10.0') });
        expect(panel().posted).toContainEqual({ type: 'error', message: 'The publish profile Gone no longer exists.' });
    });

    describe('publishing', () => {
        it('runs dotnet publish with the profile and remembers when it succeeded', async () => {
            const file = writeProfile('FolderProfile');
            mockRunTask.mockResolvedValue(0);
            await open();
            await panel().receive({ type: 'publish', profile: 'FolderProfile' });
            expect(mockTasks).toEqual([{ type: 'dotnet', action: 'publish', target: project, profile: 'FolderProfile', configuration: 'Release' }]);
            const messages = panel().posted.map(message => message.type);
            expect(messages.slice(-3)).toEqual(['publishing', 'init', 'published']);
            expect(panel().posted[panel().posted.length - 1]).toEqual({ type: 'published', profile: 'FolderProfile', succeeded: true });
            expect(lastInit().profiles[0].lastPublished).toEqual(expect.any(String));
            expect(Object.keys(stateStore['shinobi.publish.lastPublished'] as object)).toEqual([file]);
        });

        it('publishes in the profile\'s configuration: dotnet publish would take Release over the profile\'s Debug (#123)', async () => {
            writeProfile('FolderProfile', { configuration: 'Debug' });
            mockRunTask.mockResolvedValue(0);
            await open();
            await panel().receive({ type: 'publish', profile: 'FolderProfile' });
            expect(mockTasks[0].configuration).toBe('Debug');
        });

        it('reports a failed publish and does not remember it', async () => {
            writeProfile('FolderProfile');
            mockRunTask.mockResolvedValue(1);
            await open();
            await panel().receive({ type: 'publish', profile: 'FolderProfile' });
            expect(panel().posted[panel().posted.length - 1]).toEqual({ type: 'published', profile: 'FolderProfile', succeeded: false });
            expect(stateStore['shinobi.publish.lastPublished']).toBeUndefined();
        });

        it('tells dotnet publish the folder of an old profile that only names a PublishUrl', async () => {
            fs.mkdirSync(profiles, { recursive: true });
            fs.writeFileSync(path.join(profiles, 'Old.pubxml'), '<Project><PropertyGroup><PublishUrl>bin\\site</PublishUrl></PropertyGroup></Project>');
            mockRunTask.mockResolvedValue(0);
            await open();
            await panel().receive({ type: 'publish', profile: 'Old' });
            expect(mockTasks[0].publishDir).toBe(path.join(root, 'App', 'bin', 'site'));
        });

        it('empties the publish folder first when the profile deletes existing files', async () => {
            writeProfile('FolderProfile', { publishDir: 'out/', deleteExistingFiles: true });
            const stale = path.join(root, 'App', 'out', 'stale.dll');
            fs.mkdirSync(path.dirname(stale), { recursive: true });
            fs.writeFileSync(stale, '');
            mockRunTask.mockResolvedValue(0);
            await open();
            await panel().receive({ type: 'publish', profile: 'FolderProfile' });
            expect(fs.existsSync(stale)).toBe(false);
            expect(mockWindow.showWarningMessage).not.toHaveBeenCalled();
        });

        it('warns and deletes nothing when the publish folder holds the project', async () => {
            writeProfile('FolderProfile', { publishDir: './', deleteExistingFiles: true });
            mockRunTask.mockResolvedValue(0);
            await open();
            await panel().receive({ type: 'publish', profile: 'FolderProfile' });
            expect(fs.existsSync(project)).toBe(true);
            expect(mockWindow.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining('holds the project'));
            expect(mockTasks).toHaveLength(1);
        });

        it('refuses the whole publish when it would delete the files of a folder outside the solution\'s folder', async () => {
            const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-outside-'));
            try {
                const kept = path.join(outside, 'notes.txt');
                fs.writeFileSync(kept, 'mine');
                writeProfile('FolderProfile', { publishDir: outside, deleteExistingFiles: true });
                mockRunTask.mockResolvedValue(0);
                await open();
                await panel().receive({ type: 'publish', profile: 'FolderProfile' });
                expect(fs.readFileSync(kept, 'utf8')).toBe('mine');
                expect(mockTasks).toHaveLength(0);
                expect(panel().posted).not.toContainEqual(expect.objectContaining({ type: 'publishing' }));
                expect(panel().posted).toContainEqual({ type: 'error', message: expect.stringContaining(`${outside} is outside`) });
            } finally {
                fs.rmSync(outside, { recursive: true, force: true });
            }
        });

        it('refuses a relative folder that climbs out of the solution\'s folder', async () => {
            writeProfile('FolderProfile', { publishDir: '../../elsewhere/', deleteExistingFiles: true });
            await open();
            await panel().receive({ type: 'publish', profile: 'FolderProfile' });
            expect(mockTasks).toHaveLength(0);
            expect(panel().posted).toContainEqual({ type: 'error', message: expect.stringContaining('only inside the solution\'s folder') });
        });

        it('still publishes into a folder outside the solution when the profile deletes nothing', async () => {
            const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-outside-'));
            try {
                writeProfile('FolderProfile', { publishDir: outside, deleteExistingFiles: false });
                mockRunTask.mockResolvedValue(0);
                await open();
                await panel().receive({ type: 'publish', profile: 'FolderProfile' });
                expect(mockTasks).toHaveLength(1);
            } finally {
                fs.rmSync(outside, { recursive: true, force: true });
            }
        });
    });

    describe('container registry profiles', () => {
        const container = { ...defaultContainerSettings('x64'), registry: 'localhost:5000' };
        const writeContainer = (name: string, xml: string) => {
            fs.mkdirSync(profiles, { recursive: true });
            fs.writeFileSync(path.join(profiles, `${name}.pubxml`), xml);
            return path.join(profiles, `${name}.pubxml`);
        };

        it('lists them with the image name, the defaults and the Linux runtimes', async () => {
            fs.writeFileSync(project, '<Project Sdk="Microsoft.NET.Sdk.Web" />');
            writeContainer('localhost_5000', containerProfileXml(container, 'app'));
            writeContainer('Tarball', containerProfileXml({ ...container, archiveOutputPath: 'out/' }, 'app'));
            await open();
            const init = lastInit();
            expect(init).toMatchObject({ defaultRepository: 'app', containerRuntimes: ['linux-x64', 'linux-arm64', 'linux-musl-x64', 'linux-musl-arm64'], newContainer: { registry: '', tag: 'latest' } });
            expect(init.profiles).toEqual([
                expect.objectContaining({ name: 'localhost_5000', target: 'Container', image: 'localhost:5000/app:latest', container: expect.objectContaining({ registry: 'localhost:5000' }) }),
                expect.objectContaining({ name: 'Tarball', archiveFile: path.join(root, 'App', 'out', 'app.tar.gz'), publishFolder: path.join(root, 'App', 'out') }),
            ]);
        });

        it("creates one named after the registry, in Visual Studio's shape; console projects get the console target", async () => {
            fs.writeFileSync(project, '<Project Sdk="Microsoft.NET.Sdk.Web" />');
            await open();
            await panel().receive({ type: 'createContainerProfile', settings: container });
            const xml = fs.readFileSync(path.join(profiles, 'localhost_5000.pubxml'), 'utf8');
            expect(xml).toBe(containerProfileXml(container, 'app'));
            expect(lastInit().selected).toBe('localhost_5000');

            fs.writeFileSync(project, '<Project Sdk="Microsoft.NET.Sdk" />');
            await panel().receive({ type: 'createContainerProfile', settings: defaultContainerSettings('x64') });
            expect(fs.readFileSync(path.join(profiles, 'ContainerProfile.pubxml'), 'utf8')).toContain('NetSdkConsoleCustomContainerRegistry');
        });

        it('saves the settings into the profile, keeping the rest', async () => {
            const file = writeContainer('localhost_5000', containerProfileXml(container, 'app').replace('</PropertyGroup>', '  <ResourceGroup>rg</ResourceGroup>\n  </PropertyGroup>'));
            await open();
            await panel().receive({ type: 'saveContainerSettings', profile: 'localhost_5000', settings: { ...container, tag: 'v2', repository: 'app' } });
            const xml = fs.readFileSync(file, 'utf8');
            expect(xml).toContain('<PublishImageTag>v2</PublishImageTag>');
            expect(xml).toContain('<ResourceGroup>rg</ResourceGroup>');
            expect(xml).not.toContain('ContainerRepository');
        });

        it("publishes with dotnet publish and the profile's LastUsedBuildConfiguration; no PublishDir", async () => {
            fs.writeFileSync(project, '<Project Sdk="Microsoft.NET.Sdk.Web" />');
            writeContainer('localhost_5000', containerProfileXml({ ...container, configuration: 'Debug' }, 'app').replace('</PropertyGroup>', '<PublishUrl>x</PublishUrl></PropertyGroup>'));
            mockRunTask.mockResolvedValue(0);
            await open();
            await panel().receive({ type: 'publish', profile: 'localhost_5000' });
            expect(mockTasks).toEqual([{ type: 'dotnet', action: 'publish', target: project, profile: 'localhost_5000', container: true, configuration: 'Debug' }]);
            expect(panel().posted[panel().posted.length - 1]).toEqual({ type: 'published', profile: 'localhost_5000', succeeded: true });
        });

        it('a push that logged an error fails even when VS Code reports exit code 0 (Windows: CONTAINER1013, the tab said Pushed)', async () => {
            fs.writeFileSync(project, '<Project Sdk="Microsoft.NET.Sdk.Web" />');
            writeContainer('localhost_5000', containerProfileXml(container, 'app'));
            mockRunTask.mockResolvedValue(0);
            mockErrorLog = 'C:\\sdk\\Containers\\build\\Microsoft.NET.Build.Containers.targets(255,5): error CONTAINER1013: Failed to push to the output registry: No connection could be made [C:\\src\\App\\App.csproj]\r\n';
            await open();
            await panel().receive({ type: 'publish', profile: 'localhost_5000' });
            expect(panel().posted[panel().posted.length - 1]).toEqual({ type: 'published', profile: 'localhost_5000', succeeded: false });
            expect(stateStore['shinobi.publish.lastPublished']).toBeUndefined();
        });

        it('a console project: offers to add EnableSdkContainerSupport first, and publishes nothing when declined', async () => {
            fs.writeFileSync(project, '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n  </PropertyGroup>\n</Project>\n');
            writeContainer('ContainerProfile', containerProfileXml(defaultContainerSettings('x64'), 'app', true));
            mockRunTask.mockResolvedValue(0);
            mockWindow.showInformationMessage.mockResolvedValueOnce(undefined);
            await open();
            await panel().receive({ type: 'publish', profile: 'ContainerProfile' });
            expect(mockWindow.showInformationMessage.mock.calls[0][0]).toMatch(/EnableSdkContainerSupport/);
            expect(mockTasks).toHaveLength(0);
            expect(panel().posted.map(m => m.type)).not.toContain('publishing');

            mockWindow.showInformationMessage.mockResolvedValueOnce('Add and Publish');
            await panel().receive({ type: 'publish', profile: 'ContainerProfile' });
            expect(fs.readFileSync(project, 'utf8')).toContain('<EnableSdkContainerSupport>true</EnableSdkContainerSupport>');
            expect(mockTasks).toHaveLength(1);

            // Asked once: the project has it now
            await panel().receive({ type: 'publish', profile: 'ContainerProfile' });
            expect(mockWindow.showInformationMessage).toHaveBeenCalledTimes(2);
        });

        it('a console project whose file cannot be written: says to add EnableSdkContainerSupport by hand, publishes nothing', async () => {
            fs.writeFileSync(project, '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n  </PropertyGroup>\n</Project>\n');
            writeContainer('ContainerProfile', containerProfileXml(defaultContainerSettings('x64'), 'app', true));
            mockWindow.showInformationMessage.mockResolvedValueOnce('Add and Publish');
            await open();
            const write = vi.spyOn(fs.promises, 'writeFile').mockRejectedValueOnce(Object.assign(new Error('EROFS: read-only file system'), { code: 'EROFS' }));
            try {
                await panel().receive({ type: 'publish', profile: 'ContainerProfile' });
            } finally {
                write.mockRestore();
            }
            expect(mockWindow.showErrorMessage).toHaveBeenCalledWith(expect.stringMatching(/^Could not add EnableSdkContainerSupport to App\.csproj; add it to the project file by hand\./));
            expect(mockTasks).toHaveLength(0);
            expect(panel().posted.map(m => m.type)).not.toContain('error');
        });

        it('a console project with EnableSdkContainerSupport in a Directory.Build.props is not asked', async () => {
            fs.writeFileSync(project, '<Project Sdk="Microsoft.NET.Sdk" />');
            fs.writeFileSync(path.join(root, 'Directory.Build.props'), '<Project><PropertyGroup><EnableSdkContainerSupport>true</EnableSdkContainerSupport></PropertyGroup></Project>');
            writeContainer('ContainerProfile', containerProfileXml(defaultContainerSettings('x64'), 'app', true));
            mockRunTask.mockResolvedValue(0);
            await open();
            await panel().receive({ type: 'publish', profile: 'ContainerProfile' });
            expect(mockWindow.showInformationMessage).not.toHaveBeenCalled();
            expect(mockTasks).toHaveLength(1);
        });

        it('refuses a Dockerfile profile', async () => {
            writeContainer('Hub', '<Project><PropertyGroup><WebPublishMethod>Custom</WebPublishMethod><DockerPublish>true</DockerPublish></PropertyGroup></Project>');
            await open();
            expect(lastInit().profiles[0].target).toBe('Dockerfile');
            await panel().receive({ type: 'publish', profile: 'Hub' });
            expect(mockTasks).toHaveLength(0);
            expect(panel().posted).toContainEqual({ type: 'error', message: expect.stringMatching(/from a Dockerfile/) });
        });

        it('copies the image name, and opens the folder of the .tar.gz', async () => {
            fs.writeFileSync(project, '<Project Sdk="Microsoft.NET.Sdk.Web" />');
            writeContainer('localhost_5000', containerProfileXml({ ...container, repository: 'team/shop', tag: '1.0;latest' }, 'app'));
            writeContainer('Tarball', containerProfileXml({ ...container, archiveOutputPath: 'out/image.tar.gz' }, 'app'));
            await open();
            await panel().receive({ type: 'copyImageName', profile: 'localhost_5000' });
            expect(mockClipboard).toHaveBeenCalledWith('localhost:5000/team/shop:1.0');
            fs.mkdirSync(path.join(root, 'App', 'out'));
            await panel().receive({ type: 'openFolder', profile: 'Tarball' });
            expect(mockOpenExternal).toHaveBeenCalledWith({ fsPath: path.join(root, 'App', 'out') });
        });
    });

    describe('Azure App Service profiles', () => {
        const SUB = 'sub-1';
        const ID = `/subscriptions/${SUB}/resourceGroups/shop-rg/providers/Microsoft.Web/sites/shop`;
        const app: AzureWebApp = { id: ID, name: 'shop', subscriptionId: SUB, resourceGroup: 'shop-rg', linux: true, defaultHostName: 'shop.azurewebsites.net', scmHost: 'shop.scm.azurewebsites.net' };
        const siteJson = { id: ID, name: 'shop', kind: 'app,linux', properties: { resourceGroup: 'shop-rg', defaultHostName: 'shop.azurewebsites.net', hostNameSslStates: [{ name: 'shop.scm.azurewebsites.net', hostType: 'Repository' }] } };
        const response = (status: number, body: unknown = '', location?: string) => ({
            status, headers: { get: (name: string) => name.toLowerCase() === 'location' ? location ?? null : null }, text: async () => typeof body === 'string' ? body : JSON.stringify(body),
        });
        let uploads: { url: string; headers: Record<string, string>; body: Buffer }[];
        let kuduStatus: number;
        const writeAzure = (xml = azureProfileXml(app, 'Release')) => {
            fs.mkdirSync(profiles, { recursive: true });
            fs.writeFileSync(path.join(profiles, 'shop - Zip Deploy.pubxml'), xml);
        };
        const signedInWithCli = () => mockExec.mockResolvedValue(JSON.stringify({ accessToken: 'CLI-TOKEN' }));

        beforeEach(() => {
            uploads = [];
            kuduStatus = 202;
            mockGetSession.mockResolvedValue(undefined);
            mockExec.mockRejectedValue(new Error('az: not found'));
            mockHttp.mockImplementation(async (url: string, init: { method?: string; headers: Record<string, string>; body?: Buffer }) => {
                if (url === 'https://management.azure.com/subscriptions?api-version=2022-12-01') {
                    return response(200, { value: [{ subscriptionId: SUB, displayName: 'Production', state: 'Enabled' }] });
                }
                if (url === `https://management.azure.com/subscriptions/${SUB}/providers/Microsoft.Web/sites?api-version=2023-12-01`) {
                    return response(200, { value: [siteJson] });
                }
                if (url === `https://management.azure.com${ID}?api-version=2023-12-01`) {
                    return response(200, siteJson);
                }
                if (url === 'https://shop.scm.azurewebsites.net/api/zipdeploy?isAsync=true') {
                    uploads.push({ url, headers: init.headers, body: Buffer.from(init.body!) });
                    return response(kuduStatus, kuduStatus === 403 ? { Message: 'Authorization failed' } : '', 'https://shop.scm.azurewebsites.net/api/deployments/latest');
                }
                if (url === 'https://shop.scm.azurewebsites.net/api/deployments/latest') {
                    return response(200, { complete: true, status: 4 });
                }
                return response(404, { error: { message: `no ${url}` } });
            });
            // dotnet publish puts the app into the folder it was given
            mockRunTask.mockImplementation(async (task: { publishDir: string }) => {
                fs.writeFileSync(path.join(task.publishDir, 'App.dll'), 'binary');
                return 0;
            });
            PublishPanel.pollDelay = 0;
        });
        afterEach(() => { mockRunTask.mockReset(); });

        it('lists a Visual Studio Azure profile with its app', async () => {
            writeAzure();
            await open();
            expect(lastInit().profiles[0]).toMatchObject({ name: 'shop - Zip Deploy', target: 'Azure', azure: { appName: 'shop', resourceId: ID, linux: true } });
        });

        it('says who is signed in and lists their subscriptions, without asking to sign in', async () => {
            signedInWithCli();
            await open();
            await panel().receive({ type: 'azureSignIn', interactive: false });
            expect(panel().posted).toContainEqual({ type: 'azureAccount', account: 'Azure CLI', source: 'azureCli', subscriptions: [{ id: SUB, name: 'Production', tenantId: undefined }] });
            expect(mockGetSession).toHaveBeenCalledWith(['https://management.azure.com/.default'], { silent: true });
            expect(mockGetSession).not.toHaveBeenCalledWith(expect.anything(), { createIfNone: true });
        });

        it('says nobody is signed in; Sign in asks VS Code\'s Microsoft account', async () => {
            await open();
            await panel().receive({ type: 'azureSignIn', interactive: false });
            expect(panel().posted).toContainEqual({ type: 'azureAccount', subscriptions: [] });
            mockGetSession.mockImplementation(async (_scopes: string[], options: { createIfNone?: boolean }) => options.createIfNone ? { accessToken: 'VS', account: { label: 'ana@contoso.com' } } : undefined);
            await panel().receive({ type: 'azureSignIn', interactive: true });
            expect(panel().posted[panel().posted.length - 1]).toMatchObject({ type: 'azureAccount', account: 'ana@contoso.com', source: 'vscode' });
        });

        it('lists the apps of a subscription', async () => {
            signedInWithCli();
            await open();
            await panel().receive({ type: 'azureApps', subscriptionId: SUB });
            expect(panel().posted).toContainEqual({ type: 'azureApps', subscriptionId: SUB, apps: [{ ...app, location: undefined }] });
        });

        it('creates the profile of the picked app as Visual Studio names it, and selects it', async () => {
            await open();
            await panel().receive({ type: 'createAzureProfile', app, configuration: 'Debug' });
            const file = path.join(profiles, 'shop - Zip Deploy.pubxml');
            expect(fs.readFileSync(file, 'utf8')).toBe(azureProfileXml(app, 'Debug'));
            expect(lastInit().selected).toBe('shop - Zip Deploy');
        });

        it('saves the build settings into the profile', async () => {
            writeAzure();
            await open();
            await panel().receive({ type: 'saveAzureSettings', profile: 'shop - Zip Deploy', settings: { configuration: 'Debug', selfContained: false } });
            expect(fs.readFileSync(path.join(profiles, 'shop - Zip Deploy.pubxml'), 'utf8')).toContain('<LastUsedBuildConfiguration>Debug</LastUsedBuildConfiguration>');
        });

        it('publishes: builds into a temporary folder, zip-deploys it to Kudu with the token, opens the site and removes the folder', async () => {
            writeAzure();
            signedInWithCli();
            await open();
            await panel().receive({ type: 'publish', profile: 'shop - Zip Deploy' });
            expect(mockTasks).toHaveLength(1);
            const task = mockTasks[0];
            expect(task).toMatchObject({ action: 'publish', target: project, profile: 'shop - Zip Deploy', azure: true, configuration: 'Release' });
            expect(fs.existsSync(task.publishDir)).toBe(false);
            expect(uploads).toHaveLength(1);
            expect(uploads[0].headers).toMatchObject({ Authorization: 'Bearer CLI-TOKEN', 'Content-Type': 'application/zip' });
            expect(uploads[0].body.includes(Buffer.from('App.dll'))).toBe(true);
            expect(panel().posted[panel().posted.length - 1]).toEqual({ type: 'published', profile: 'shop - Zip Deploy', succeeded: true, siteUrl: 'https://shop.azurewebsites.net' });
            expect(panel().posted.filter(message => message.type === 'publishing').map(message => message.step)).toEqual(['Signing in to Azure...', 'Building...', 'Deploying to shop...']);
            expect(mockOpenExternal).toHaveBeenCalledWith({ url: 'https://shop.azurewebsites.net' });
            expect(Object.keys(stateStore['shinobi.publish.lastPublished'] as object)).toHaveLength(1);
        });

        it('publishes an imported profile without a ResourceId to the Kudu it names, and opens no site when the profile says so', async () => {
            writeAzure(`<Project><PropertyGroup><WebPublishMethod>MSDeploy</WebPublishMethod><PublishProvider>AzureWebSite</PublishProvider>
<MSDeployServiceURL>shop.scm.azurewebsites.net:443</MSDeployServiceURL><DeployIisAppPath>shop</DeployIisAppPath>
<SiteUrlToLaunchAfterPublish>https://shop.azurewebsites.net</SiteUrlToLaunchAfterPublish><LaunchSiteAfterPublish>false</LaunchSiteAfterPublish></PropertyGroup></Project>`);
            signedInWithCli();
            await open();
            await panel().receive({ type: 'publish', profile: 'shop - Zip Deploy' });
            expect(uploads).toHaveLength(1);
            expect(mockHttp.mock.calls.map(call => call[0]).filter((url: string) => url.includes('management.azure.com'))).toEqual([]);
            expect(panel().posted[panel().posted.length - 1]).toMatchObject({ succeeded: true, siteUrl: 'https://shop.azurewebsites.net' });
            expect(mockOpenExternal).not.toHaveBeenCalled();
        });

        it('does not deploy a build that logged an error, even with exit code 0 (Windows reports 0 for some failed processes)', async () => {
            writeAzure();
            signedInWithCli();
            mockRunTask.mockResolvedValue(0);
            mockErrorLog = 'App.csproj : error NU1101: Unable to find package Nope\n';
            await open();
            await panel().receive({ type: 'publish', profile: 'shop - Zip Deploy' });
            expect(uploads).toHaveLength(0);
            expect(panel().posted[panel().posted.length - 1]).toEqual({ type: 'published', profile: 'shop - Zip Deploy', succeeded: false });
        });

        it('does not deploy when the build fails', async () => {
            writeAzure();
            signedInWithCli();
            mockRunTask.mockResolvedValue(1);
            await open();
            await panel().receive({ type: 'publish', profile: 'shop - Zip Deploy' });
            expect(uploads).toHaveLength(0);
            expect(panel().posted[panel().posted.length - 1]).toEqual({ type: 'published', profile: 'shop - Zip Deploy', succeeded: false });
            expect(stateStore['shinobi.publish.lastPublished']).toBeUndefined();
        });

        it('says which role is missing when Kudu refuses the deployment', async () => {
            writeAzure();
            signedInWithCli();
            kuduStatus = 403;
            await open();
            await panel().receive({ type: 'publish', profile: 'shop - Zip Deploy' });
            const last = panel().posted[panel().posted.length - 1];
            expect(last).toMatchObject({ type: 'published', succeeded: false });
            expect(last.reason).toMatch(/Authorization failed.*Website Contributor/);
        });

        it('says to sign in when nobody is signed in to Azure, before building', async () => {
            writeAzure();
            await open();
            await panel().receive({ type: 'publish', profile: 'shop - Zip Deploy' });
            expect(mockTasks).toHaveLength(0);
            expect(panel().posted[panel().posted.length - 1].reason).toMatch(/Not signed in to Azure/);
        });

        it('opens the site of a profile', async () => {
            writeAzure();
            await open();
            await panel().receive({ type: 'openSite', profile: 'shop - Zip Deploy' });
            expect(mockOpenExternal).toHaveBeenCalledWith({ url: 'https://shop.azurewebsites.net' });
        });
    });

    describe('renaming', () => {
        it('renames the profile and its per-user settings', async () => {
            const file = writeProfile('FolderProfile');
            fs.writeFileSync(`${file}.user`, '<Project />');
            mockWindow.showInputBox.mockResolvedValue(' Production ');
            await open();
            await panel().receive({ type: 'renameProfile', profile: 'FolderProfile' });
            expect(fs.existsSync(path.join(profiles, 'Production.pubxml'))).toBe(true);
            expect(fs.existsSync(path.join(profiles, 'Production.pubxml.user'))).toBe(true);
            expect(fs.existsSync(file)).toBe(false);
            expect(lastInit().selected).toBe('Production');
        });

        it('checks the new name against the other profiles', async () => {
            writeProfile('FolderProfile');
            writeProfile('Staging');
            mockWindow.showInputBox.mockResolvedValue(undefined);
            await open();
            await panel().receive({ type: 'renameProfile', profile: 'FolderProfile' });
            const validate = mockWindow.showInputBox.mock.calls[0][0].validateInput;
            expect(validate('staging')).toBe('A profile with that name exists');
            expect(validate('folderprofile')).toBeUndefined();
        });

        it('changes nothing when the input is cancelled or the name stays', async () => {
            const file = writeProfile('FolderProfile');
            mockWindow.showInputBox.mockResolvedValueOnce(undefined).mockResolvedValueOnce('FolderProfile ');
            await open();
            const before = panel().posted.length;
            await panel().receive({ type: 'renameProfile', profile: 'FolderProfile' });
            await panel().receive({ type: 'renameProfile', profile: 'FolderProfile' });
            expect(fs.existsSync(file)).toBe(true);
            expect(panel().posted).toHaveLength(before);
        });
    });

    describe('deleting', () => {
        it('deletes the profile and its per-user settings after confirming', async () => {
            const file = writeProfile('FolderProfile');
            fs.writeFileSync(`${file}.user`, '');
            mockWindow.showWarningMessage.mockResolvedValue('Delete');
            await open();
            await panel().receive({ type: 'deleteProfile', profile: 'FolderProfile' });
            expect(fs.existsSync(file)).toBe(false);
            expect(fs.existsSync(`${file}.user`)).toBe(false);
            expect(lastInit().profiles).toEqual([]);
        });

        it('keeps the profile when the question is dismissed', async () => {
            const file = writeProfile('FolderProfile');
            mockWindow.showWarningMessage.mockResolvedValue(undefined);
            await open();
            await panel().receive({ type: 'deleteProfile', profile: 'FolderProfile' });
            expect(fs.existsSync(file)).toBe(true);
        });
    });

    it('opens the profile file in an editor', async () => {
        const file = writeProfile('FolderProfile');
        await open();
        await panel().receive({ type: 'openProfile', profile: 'FolderProfile' });
        expect(mockWindow.showTextDocument).toHaveBeenCalledWith({ fsPath: file });
    });

    it('opens the publish folder, or says to publish first when it does not exist yet', async () => {
        writeProfile('FolderProfile', { publishDir: 'out/' });
        await open();
        await panel().receive({ type: 'openFolder', profile: 'FolderProfile' });
        expect(mockWindow.showInformationMessage).toHaveBeenCalledWith(expect.stringContaining('Publish first.'));
        expect(mockOpenExternal).not.toHaveBeenCalled();
        fs.mkdirSync(path.join(root, 'App', 'out'));
        await panel().receive({ type: 'openFolder', profile: 'FolderProfile' });
        expect(mockOpenExternal).toHaveBeenCalledWith({ fsPath: path.join(root, 'App', 'out') });
    });

    describe('Browse for the publish folder', () => {
        const browse = async (picked: string | undefined) => {
            mockWindow.showOpenDialog.mockResolvedValue(picked ? [{ fsPath: picked }] : undefined);
            await panel().receive({ type: 'browseFolder', current: '' });
        };

        it('keeps a folder inside the project relative, and one outside absolute', async () => {
            await open();
            await browse(path.join(root, 'App', 'bin', 'site'));
            await browse(path.join(root, 'App'));
            await browse(path.join(root, 'elsewhere'));
            expect(panel().posted.filter(message => message.type === 'folderPicked')).toEqual([
                { type: 'folderPicked', path: 'bin/site/' },
                { type: 'folderPicked', path: './' },
                { type: 'folderPicked', path: path.join(root, 'elsewhere') },
            ]);
            expect(mockWindow.showOpenDialog.mock.calls[0][0].defaultUri).toEqual({ fsPath: path.join(root, 'App') });
        });

        it('sends nothing when the dialog is cancelled', async () => {
            await open();
            await browse(undefined);
            expect(panel().posted.filter(message => message.type === 'folderPicked')).toEqual([]);
        });
    });

    describe('follows the publish profiles on disk', () => {
        const watcher = () => mockWatchers.find(each => !each.disposed && each.pattern.includes('PublishProfiles'))!;
        /** A change on disk the tab's watcher reports */
        const fire = (kind: 'create' | 'change' | 'delete', file: string) => watcher().listeners[kind].forEach(listener => listener({ fsPath: file }));
        const changes = () => panel().posted.filter(message => message.type === 'changed');
        const lastChange = () => changes()[changes().length - 1]?.payload;

        it('watches the .pubxml and .pubxml.user files of the project\'s Properties/PublishProfiles', async () => {
            await open();
            expect(watcher().base).toBe(path.dirname(project));
            expect(watcher().pattern).toBe('Properties/PublishProfiles/*.{pubxml,pubxml.user}');
        });

        it('a profile created, changed or deleted outside the tab shows in it', async () => {
            await open();
            const file = writeProfile('Nightly', { configuration: 'Debug' });
            fire('create', file);
            await vi.waitFor(() => expect(lastChange()?.profiles.map((p: any) => p.name)).toEqual(['Nightly']));
            expect(lastChange().profiles[0].settings.configuration).toBe('Debug');

            writeProfile('Nightly', { configuration: 'Release' });
            fire('change', file);
            await vi.waitFor(() => expect(lastChange()?.profiles[0].settings.configuration).toBe('Release'));

            fs.rmSync(file);
            fire('delete', file);
            await vi.waitFor(() => expect(lastChange()?.profiles).toEqual([]));
            // An update from disk is no answer to the page: it does not pick a profile (the page keeps its own)
            expect(changes().every(message => message.payload.selected === undefined)).toBe(true);
        });

        it('a .pubxml.user changed outside the tab reads the profiles again', async () => {
            const file = writeProfile('FolderProfile');
            await open();
            fs.writeFileSync(`${file}.user`, '<Project />');
            fire('change', `${file}.user`);
            await vi.waitFor(() => expect(changes()).toHaveLength(1));
        });

        it('a burst of changes (a git checkout) reads the profiles once', async () => {
            await open();
            const files = ['A', 'B', 'C'].map(name => writeProfile(name));
            files.forEach(file => fire('create', file));
            await vi.waitFor(() => expect(lastChange()?.profiles).toHaveLength(3));
            expect(changes()).toHaveLength(1);
        });

        it('the tab\'s own write is not read back as a change from outside (no loop, the page keeps its state)', async () => {
            const file = writeProfile('FolderProfile');
            await open();
            await panel().receive({ type: 'saveSettings', profile: 'FolderProfile', settings: { ...defaultFolderSettings('net10.0'), configuration: 'Debug' } });
            fire('change', file);
            // The tab answered its own write with init; the watcher's report of the same write posts nothing more
            await new Promise(resolve => setTimeout(resolve, PublishPanel.followDelay + 20)); // deliberate: checks that nothing more comes (no event to wait for)
            expect(changes()).toEqual([]);
        });

        it('stops watching when the tab closes', async () => {
            await open();
            const watched = watcher();
            panel().dispose();
            expect(watched.disposed).toBe(true);
        });
    });

    describe('follows its project', () => {
        it('closes when the project leaves the solution', async () => {
            await open();
            const tab = panel();
            mockProjects = [];
            mockSolutionChanged.forEach(listener => listener(undefined));
            PublishPanel.show(ctx, project);
            // Shown again: a new tab, the old one closed
            expect(mockPanels).toHaveLength(2);
            expect(mockPanels[0]).toBe(tab);
        });

        it('stays open while the project is in the solution', async () => {
            await open();
            mockSolutionChanged.forEach(listener => listener(undefined));
            PublishPanel.show(ctx, project);
            expect(mockPanels).toHaveLength(1);
        });

        it('closes when the project file is deleted (the solution reports it once it stayed gone)', async () => {
            await open();
            fs.rmSync(project);
            mockSolutionChanged.forEach(listener => listener(undefined));
            PublishPanel.show(ctx, project);
            expect(mockPanels).toHaveLength(2);
        });

        it('closes with the solution, and when another solution without the project is opened', async () => {
            await open();
            mockSolutionPath = undefined;
            mockActiveSolutionChanged.forEach(listener => listener(undefined));
            PublishPanel.show(ctx, project);
            expect(mockPanels).toHaveLength(2);

            mockSolutionPath = path.join(root, 'Other.sln');
            mockProjects = [];
            mockActiveSolutionChanged.forEach(listener => listener(undefined));
            PublishPanel.show(ctx, project);
            expect(mockPanels).toHaveLength(3);
        });

        it('waits while Open Solution switches (the old solution is gone before the new one is read)', async () => {
            await open();
            mockSolutionPath = undefined;
            mockSwitching.value = true;
            mockActiveSolutionChanged.forEach(listener => listener(undefined));
            mockSolutionPath = path.join(root, 'App.sln');
            mockSwitching.value = false;
            mockActiveSolutionChanged.forEach(listener => listener(undefined));
            PublishPanel.show(ctx, project);
            expect(mockPanels).toHaveLength(1);
        });
    });
});
