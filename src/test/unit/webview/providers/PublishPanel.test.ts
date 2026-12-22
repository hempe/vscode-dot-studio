// The Publish tab on the host: its messages read and write the project's publish profiles and run `dotnet publish`
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type Listener = (value: any) => any;

interface FakePanel {
    title: string;
    posted: any[];
    reveal: jest.Mock;
    receive(request: unknown): Promise<void>;
    dispose(): void;
}
const mockPanels: FakePanel[] = [];
const mockWindow = {
    showInputBox: jest.fn(),
    showWarningMessage: jest.fn(),
    showInformationMessage: jest.fn(),
    showTextDocument: jest.fn(),
    showOpenDialog: jest.fn(),
    showErrorMessage: jest.fn(),
};
const mockOpenExternal = jest.fn();
const mockClipboard = jest.fn();

jest.mock('vscode', () => ({
    window: {
        createWebviewPanel: (_type: string, title: string) => {
            const received: Listener[] = [];
            const disposed: Listener[] = [];
            const panel = {
                title,
                posted: [] as any[],
                reveal: jest.fn(),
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
    env: { openExternal: (...args: unknown[]) => mockOpenExternal(...args), clipboard: { writeText: (...args: unknown[]) => mockClipboard(...args) } },
    ViewColumn: { Active: -1 },
    Uri: { joinPath: () => ({}), file: (fsPath: string) => ({ fsPath }) },
}), { virtual: true });
jest.mock('../../../../webview/providers/views/TemplateWizardWebview', () => ({ TemplateWizardWebview: { getHtmlForWebview: () => '' } }));
jest.mock('../../../../services/build/buildConfiguration', () => ({ BuildConfiguration: { available: ['Debug', 'Release'] } }));
jest.mock('../../../../services/debug/debugConfigService', () => ({ DebugConfigService: { extractTargetFrameworks: async () => ['net10.0', 'net8.0'] } }));
const mockTasks: any[] = [];
const mockRunTask = jest.fn();
jest.mock('../../../../services/build/dotnetTaskProvider', () => ({
    DOTNET_TASK_TYPE: 'dotnet',
    createDotnetTask: (definition: unknown) => definition,
}));
jest.mock('../../../../services/build/runTask', () => ({ runTask: (task: unknown) => { mockTasks.push(task); return mockRunTask(task); } }));

import { PublishPanel } from '../../../../webview/providers/PublishPanel';
import { folderProfileXml, defaultFolderSettings, containerProfileXml, defaultContainerSettings } from '../../../../services/build/publish/publishProfiles';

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
    PublishPanel.show(project);
    await panel().receive({ type: 'ready' });
};

beforeAll(() => { jest.spyOn(console, 'error').mockImplementation(() => undefined); });
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'publish-panel-'));
    project = path.join(root, 'App', 'App.csproj');
    fs.mkdirSync(path.dirname(project), { recursive: true });
    fs.writeFileSync(project, '<Project Sdk="Microsoft.NET.Sdk" />');
    profiles = path.join(root, 'App', 'Properties', 'PublishProfiles');
    stateStore = {};
    PublishPanel.extensionUri = {} as any;
    PublishPanel.state = { get: (key: string) => stateStore[key], update: async (key: string, value: unknown) => { stateStore[key] = value; } } as any;
    mockTasks.length = 0;
    jest.clearAllMocks();
});
afterEach(() => {
    mockPanels.forEach(open => open.dispose());
    mockPanels.length = 0;
    fs.rmSync(root, { recursive: true, force: true });
});

describe('Publish tab', () => {
    it('does not open without the extension location', () => {
        PublishPanel.extensionUri = undefined;
        PublishPanel.show(project);
        expect(mockPanels).toHaveLength(0);
    });

    it('opens one tab per project, and shows it again instead of a second one', () => {
        PublishPanel.show(project);
        PublishPanel.show(project);
        expect(mockPanels).toHaveLength(1);
        expect(panel().title).toBe('Publish: App');
        expect(panel().reveal).toHaveBeenCalledTimes(1);
        panel().dispose();
        PublishPanel.show(project);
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
            const write = jest.spyOn(fs.promises, 'writeFile').mockRejectedValueOnce(Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }));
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
});
