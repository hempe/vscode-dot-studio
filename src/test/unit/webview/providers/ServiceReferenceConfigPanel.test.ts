// Configure Service Reference on the host: the tab's messages (ready, browse, save, cancel), validation, the reference list
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

type Listener = (value: any) => any;

interface FakePanel {
    title: string;
    posted: any[];
    reveal: jest.Mock;
    disposed: boolean;
    receive(request: unknown): Promise<void>;
    dispose(): void;
}
const mockPanels: FakePanel[] = [];
const mockShowOpenDialog = jest.fn();
const mockShowErrorMessage = jest.fn();

jest.mock('vscode', () => ({
    window: {
        createWebviewPanel: (_type: string, title: string) => {
            const received: Listener[] = [];
            const disposed: Listener[] = [];
            const panel = {
                title,
                posted: [] as any[],
                reveal: jest.fn(),
                disposed: false,
                webview: {
                    html: '',
                    postMessage: async (message: unknown) => { panel.posted.push(message); return true; },
                    onDidReceiveMessage: (listener: Listener) => { received.push(listener); return { dispose: () => undefined }; },
                },
                onDidDispose: (listener: Listener) => { disposed.push(listener); return { dispose: () => undefined }; },
                receive: async (request: unknown) => { await Promise.all(received.map(listener => listener(request))); },
                dispose: () => { panel.disposed = true; disposed.forEach(listener => listener(undefined)); },
            };
            mockPanels.push(panel);
            return panel;
        },
        showOpenDialog: (...args: unknown[]) => mockShowOpenDialog(...args),
        showErrorMessage: (...args: unknown[]) => mockShowErrorMessage(...args),
    },
    Uri: {
        file: (p: string) => ({ fsPath: p }),
        joinPath: (base: { fsPath: string }, ...parts: string[]) => ({ fsPath: [base.fsPath, ...parts].join('/') }),
    },
    ViewColumn: { Active: -1 },
}), { virtual: true });

jest.mock('../../../../webview/providers/views/TemplateWizardWebview', () => ({
    TemplateWizardWebview: { getHtmlForWebview: () => '<html></html>' },
}));

const mockGenerate = jest.fn();
let mockProject = '';
jest.mock('../../../../services/serviceReferences/serviceReferenceService', () => ({
    generate: (...args: unknown[]) => mockGenerate(...args),
    projectFor: () => mockProject,
}));

const mockEvaluatePackages = jest.fn();
jest.mock('../../../../services/project/items/projectItemsService', () => ({
    ProjectItemsService: { instance: { evaluatePackages: (...args: unknown[]) => mockEvaluatePackages(...args) } },
}));

const mockOutputDir = jest.fn();
jest.mock('../../../../services/serviceReferences/projectOutput', () => ({
    projectOutputDir: (...args: unknown[]) => mockOutputDir(...args),
}));

import {
    configuredReference, openServiceReferenceConfig, reusableReferences, settingsProblem,
} from '../../../../webview/providers/ServiceReferenceConfigPanel';
import { readServiceReference } from '../../../../services/serviceReferences/connectedService';
import { settingsFromOptions } from '../../../../services/serviceReferences/serviceReferenceOptions';

const extensionUri = { fsPath: '/ext' } as any;
let root: string;
let folder: string;
const vsJson = (extended: object) => JSON.stringify({ ProviderId: 'Microsoft.VisualStudio.ConnectedService.Wcf', Version: '15.0.40203.910', ExtendedData: extended }, null, 2) + '\n';
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

beforeEach(() => {
    mockPanels.length = 0;
    jest.clearAllMocks();
    root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'svcconf-')));
    fs.mkdirSync(path.join(root, 'Client', 'Connected Services', 'Cards'), { recursive: true });
    mockProject = path.join(root, 'Client', 'Client.csproj');
    fs.writeFileSync(mockProject, '<Project Sdk="Microsoft.NET.Sdk">\n  <ItemGroup>\n    <ProjectReference Include="..\\Contracts\\Contracts.csproj" />\n    <!-- <ProjectReference Include="..\\Old\\Old.csproj" /> -->\n  </ItemGroup>\n</Project>\n');
    fs.mkdirSync(path.join(root, 'Contracts'));
    fs.writeFileSync(path.join(root, 'Contracts', 'Contracts.csproj'), '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <AssemblyName>Acme.Contracts</AssemblyName>\n  </PropertyGroup>\n</Project>\n');
    folder = path.join(root, 'Client', 'Connected Services', 'Cards');
    fs.writeFileSync(path.join(folder, 'Cards.wsdl'), '<definitions />');
    fs.writeFileSync(path.join(folder, 'ConnectedService.json'), vsJson({
        inputs: ['Cards.wsdl'], collectionTypes: ['System.Array', 'System.Collections.Generic.Dictionary`2'], namespaceMappings: ['*, Client.Cards'],
        outputFile: 'Reference.cs', targetFramework: 'net10.0', typeReuseMode: 'None',
    }));
    mockEvaluatePackages.mockResolvedValue({ references: [
        { id: 'Newtonsoft.Json', version: '13.0.3' },
        { id: 'System.ServiceModel.Http', version: '8.1.2' },
        { id: 'System.ServiceModel.Primitives', version: '8.1.2' },
    ] });
    mockOutputDir.mockResolvedValue(path.join(root, 'Client', 'bin', 'Debug', 'net10.0'));
});

afterEach(() => {
    // the tab stays registered until disposed: close what a test left open
    mockPanels.forEach(panel => { if (!panel.disposed) { panel.dispose(); } });
    fs.rmSync(root, { recursive: true, force: true });
});

describe('reusableReferences (the "Referenced assemblies" list)', () => {
    it('packages with their evaluated versions (central versions too), without the WCF client packages', async () => {
        const list = await reusableReferences(mockProject, [], path.join(root, 'out'));
        expect(list.filter(r => r.kind === 'package')).toEqual([
            { identity: 'Newtonsoft.Json, {Newtonsoft.Json, 13.0.3}', label: 'Newtonsoft.Json', kind: 'package' },
        ]);
    });

    it('project references as their assembly in this project\'s output (what Visual Studio writes and svcutil --update matches); commented ones left out', async () => {
        const list = await reusableReferences(mockProject, [], path.join(root, 'out'));
        expect(list.filter(r => r.kind === 'project')).toEqual([
            { identity: path.join(root, 'out', 'Acme.Contracts.dll'), label: 'Contracts', kind: 'project' },
        ]);
    });

    it('the project file\'s name is the assembly name when it sets none', async () => {
        fs.writeFileSync(path.join(root, 'Contracts', 'Contracts.csproj'), '<Project Sdk="Microsoft.NET.Sdk" />\n');
        const list = await reusableReferences(mockProject, [], path.join(root, 'out'));
        expect(list.find(r => r.kind === 'project')?.identity).toBe(path.join(root, 'out', 'Contracts.dll'));
    });

    it('without an evaluation: the versions written in the project file', async () => {
        mockEvaluatePackages.mockRejectedValue(new Error('no msbuild'));
        fs.writeFileSync(mockProject, '<Project>\n  <ItemGroup>\n    <PackageReference Include="Serilog" Version="4.0.0" />\n    <PackageReference Include="NoVersion" />\n  </ItemGroup>\n</Project>\n');
        const list = await reusableReferences(mockProject, [], path.join(root, 'out'));
        expect(list).toEqual([{ identity: 'Serilog, {Serilog, 4.0.0}', label: 'Serilog', kind: 'package' }]);
    });

    it('entries the file lists that the project no longer has stay (stale), a stored one of the project is not listed twice', async () => {
        const stale = 'Old.Package, {Old.Package, 1.0.0}';
        const list = await reusableReferences(mockProject, [stale, 'Newtonsoft.Json,  {Newtonsoft.Json, 13.0.3}'], path.join(root, 'out'));
        expect(list.map(r => r.identity)).toEqual(['Newtonsoft.Json, {Newtonsoft.Json, 13.0.3}', path.join(root, 'out', 'Acme.Contracts.dll'), stale]);
        expect(list[2]).toEqual({ identity: stale, label: 'Old.Package', kind: 'other' });
    });
});

describe('settingsProblem (Finish stays disabled / refuses)', () => {
    const base = () => settingsFromOptions(readServiceReference(folder).options);
    it('accepts the stored values', () => {
        expect(settingsProblem(base(), folder)).toBeUndefined();
    });
    it('an empty address', () => {
        expect(settingsProblem({ ...base(), address: '  ' }, folder)).toMatch(/Enter the address/);
    });
    it('a URL that is not http(s)', () => {
        expect(settingsProblem({ ...base(), address: 'ftp://x/a.wsdl' }, folder)).toMatch(/http\(s\)/);
        expect(settingsProblem({ ...base(), address: 'net.tcp://x/a' }, folder)).toMatch(/http\(s\)/);
    });
    it('a file that does not exist (relative to the reference\'s folder)', () => {
        expect(settingsProblem({ ...base(), address: 'Missing.wsdl' }, folder)).toMatch(/Missing\.wsdl does not exist/);
        expect(settingsProblem({ ...base(), address: path.join(root, 'nowhere.wsdl') }, folder)).toMatch(/does not exist/);
    });
    it('a URL is not looked for on disk', () => {
        expect(settingsProblem({ ...base(), address: 'https://x/S.svc?wsdl' }, folder)).toBeUndefined();
    });
    it('an invalid namespace', () => {
        expect(settingsProblem({ ...base(), namespace: 'My-Ns' }, folder)).toMatch(/Not a valid namespace/);
        expect(settingsProblem({ ...base(), namespace: '' }, folder)).toMatch(/Not a valid namespace/);
    });
});

describe('configuredReference (where the address goes)', () => {
    const ref = () => readServiceReference(folder);
    const withAddress = (address: string) => configuredReference(ref(), { ...settingsFromOptions(ref().options), address });
    it('a file inside the folder stays relative', () => {
        expect(withAddress(path.join(folder, 'Cards.wsdl')).options.inputs).toEqual(['Cards.wsdl']);
        fs.mkdirSync(path.join(folder, 'wsdl'));
        fs.writeFileSync(path.join(folder, 'wsdl', 'V2.wsdl'), '<definitions />');
        expect(withAddress(path.join(folder, 'wsdl', 'V2.wsdl')).options.inputs).toEqual([path.join('wsdl', 'V2.wsdl')]);
    });
    it('a file elsewhere is passed by its full path (the generator copies it in)', () => {
        const outside = path.join(root, 'New.wsdl');
        expect(withAddress(outside).options.inputs).toEqual([outside]);
        expect(withAddress(path.relative(folder, outside)).options.inputs).toEqual([outside]);
    });
    it('a URL as it is', () => {
        expect(withAddress('https://x/S.svc?wsdl').options.inputs).toEqual(['https://x/S.svc?wsdl']);
    });
    it('keeps format, provider, version and eol', () => {
        const configured = withAddress('https://x/S.svc?wsdl');
        expect(configured).toMatchObject({ format: 'visualStudio', providerId: 'Microsoft.VisualStudio.ConnectedService.Wcf', version: '15.0.40203.910', eol: '\n', folder });
    });
});

describe('the tab', () => {
    const open = async () => {
        openServiceReferenceConfig(extensionUri, folder);
        const panel = mockPanels[mockPanels.length - 1];
        await panel.receive({ type: 'ready' });
        return panel;
    };
    const init = (panel: FakePanel) => panel.posted.find(m => m.type === 'init')?.payload;

    it('opens with the stored values and the reference list', async () => {
        const panel = await open();
        expect(panel.title).toBe('Configure Service Reference: Cards');
        expect(init(panel)).toMatchObject({
            name: 'Cards', projectName: 'Client',
            settings: { address: 'Cards.wsdl', namespace: 'Client.Cards', typeReuseMode: 'None', internalAccess: false, sync: false, messageContract: false },
        });
        expect(init(panel).reusable.map((r: any) => r.label)).toEqual(['Newtonsoft.Json', 'Contracts']);
        expect(mockOutputDir).toHaveBeenCalledWith(mockProject);
    });

    it('a project reference stored as its project file (as dotnet-svcutil writes it) is checked as the project\'s assembly', async () => {
        fs.writeFileSync(path.join(folder, 'ConnectedService.json'), vsJson({
            inputs: ['Cards.wsdl'], namespaceMappings: ['*, Client.Cards'], references: [path.join(root, 'Contracts', 'Contracts.csproj')], typeReuseMode: 'Specified',
        }));
        const panel = await open();
        const dll = path.join(root, 'Client', 'bin', 'Debug', 'net10.0', 'Acme.Contracts.dll');
        expect(init(panel).settings.references).toEqual([dll]);
        expect(init(panel).reusable.map((r: any) => r.identity)).toEqual(['Newtonsoft.Json, {Newtonsoft.Json, 13.0.3}', dll]);
    });

    it('opening it twice shows the same tab', async () => {
        const panel = await open();
        openServiceReferenceConfig(extensionUri, folder);
        expect(mockPanels).toHaveLength(1);
        expect(panel.reveal).toHaveBeenCalled();
    });

    it('Cancel closes it and writes nothing', async () => {
        const before = fs.readFileSync(path.join(folder, 'ConnectedService.json'), 'utf8');
        const panel = await open();
        await panel.receive({ type: 'cancel' });
        expect(panel.disposed).toBe(true);
        expect(mockGenerate).not.toHaveBeenCalled();
        expect(fs.readFileSync(path.join(folder, 'ConnectedService.json'), 'utf8')).toBe(before);
        // closed: a new one opens
        openServiceReferenceConfig(extensionUri, folder);
        expect(mockPanels).toHaveLength(2);
    });

    it('Browse... fills the address with the picked file', async () => {
        const panel = await open();
        mockShowOpenDialog.mockResolvedValue([{ fsPath: '/w/New.wsdl' }]);
        await panel.receive({ type: 'browse' });
        expect(panel.posted).toContainEqual({ type: 'browsed', path: '/w/New.wsdl' });
        mockShowOpenDialog.mockResolvedValue(undefined);
        await panel.receive({ type: 'browse' });
        expect(panel.posted.filter(m => m.type === 'browsed')).toHaveLength(1);
    });

    it('Finish with an invalid value says why and runs nothing', async () => {
        const panel = await open();
        await panel.receive({ type: 'save', settings: { ...init(panel).settings, namespace: '1x' } });
        expect(panel.posted).toContainEqual({ type: 'error', message: 'Not a valid namespace' });
        expect(mockGenerate).not.toHaveBeenCalled();
        expect(panel.disposed).toBe(false);
    });

    it('success: generates with the new options and closes', async () => {
        mockGenerate.mockResolvedValue(true);
        const panel = await open();
        await panel.receive({ type: 'save', settings: { ...init(panel).settings, sync: true, namespace: 'New.Ns' } });
        expect(mockGenerate).toHaveBeenCalledTimes(1);
        const [projectPath, reference, verb] = mockGenerate.mock.calls[0];
        expect(projectPath).toBe(mockProject);
        expect(verb).toBe('Updating');
        expect(reference.options).toMatchObject({ sync: true, namespaceMappings: ['*, New.Ns'], outputFile: 'Reference.cs' });
        expect(panel.disposed).toBe(true);
    });

    it('failure: the tab stays open with the reason and Finish works again', async () => {
        mockGenerate.mockResolvedValue(false);
        const panel = await open();
        await panel.receive({ type: 'save', settings: init(panel).settings });
        expect(panel.disposed).toBe(false);
        expect(panel.posted).toContainEqual(expect.objectContaining({ type: 'error', message: expect.stringMatching(/Updating service reference Cards failed/) }));
        expect(panel.posted.slice(-1)[0]).toEqual({ type: 'busy', busy: false });
        mockGenerate.mockResolvedValue(true);
        await panel.receive({ type: 'save', settings: init(panel).settings });
        expect(mockGenerate).toHaveBeenCalledTimes(2);
    });

    it('not started (dotnet-svcutil install declined, no target framework): no failure message, the tab stays usable', async () => {
        mockGenerate.mockResolvedValue(undefined);
        const panel = await open();
        await panel.receive({ type: 'save', settings: init(panel).settings });
        expect(panel.disposed).toBe(false);
        expect(panel.posted.filter(m => m.type === 'error')).toEqual([]);
        expect(panel.posted.slice(-1)[0]).toEqual({ type: 'busy', busy: false });
    });

    it('Finish twice while it runs generates once', async () => {
        let finish: (ok: boolean) => void = () => undefined;
        mockGenerate.mockReturnValue(new Promise<boolean>(resolve => { finish = resolve; }));
        const panel = await open();
        const first = panel.receive({ type: 'save', settings: init(panel).settings });
        await flush();
        await panel.receive({ type: 'save', settings: init(panel).settings });
        finish(true);
        await first;
        expect(mockGenerate).toHaveBeenCalledTimes(1);
    });

    it('an unreadable reference: the error is shown in the tab', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const panel = await open();
        fs.writeFileSync(path.join(folder, 'ConnectedService.json'), '{');
        const before = panel.posted.length;
        await panel.receive({ type: 'ready' });
        expect(panel.posted.slice(before)).toContainEqual(expect.objectContaining({ type: 'error', message: expect.stringMatching(/ConnectedService\.json could not be read/) }));
    });
});
