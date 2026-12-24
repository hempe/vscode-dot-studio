// The Configuration Manager tab on the host: what its messages change in the solution file, and the grid it sends back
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
const mockShowInformationMessage = jest.fn();
const mockListeners: Record<string, Listener[]> = {};
const mockOn = (name: string) => (listener: Listener) => {
    (mockListeners[name] ??= []).push(listener);
    return { dispose: () => { mockListeners[name] = mockListeners[name].filter(entry => entry !== listener); } };
};
const fire = async (name: string) => { await Promise.all([...(mockListeners[name] ?? [])].map(listener => listener(undefined))); };
const listening = (name: string) => (mockListeners[name] ?? []).length;
/** The types of the messages the panel sent */
const types = () => panel().posted.map(message => message.type);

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
        showInformationMessage: (...args: unknown[]) => mockShowInformationMessage(...args),
    },
    ViewColumn: { Active: -1 },
    Uri: { joinPath: () => ({}) },
}), { virtual: true });
<<<<<<< HEAD
jest.mock('../../../../webview/providers/views/PanelWebview', () => ({ PanelWebview: { getHtmlForWebview: () => '' } }));
const mockBuild = { active: 'Debug', activePlatform: 'Any CPU', set: jest.fn(), setPlatform: jest.fn() };
=======
jest.mock('../../../../webview/providers/views/TemplateWizardWebview', () => ({ TemplateWizardWebview: { getHtmlForWebview: () => '' } }));
const mockBuild = { active: 'Debug', activePlatform: 'Any CPU', set: jest.fn(), setPlatform: jest.fn(), renamed: jest.fn(), renamedPlatform: jest.fn() };
>>>>>>> origin/1.8
jest.mock('../../../../services/build/buildConfiguration', () => ({
    BuildConfiguration: {
        get active() { return mockBuild.active; },
        get activePlatform() { return mockBuild.activePlatform; },
        set: (...args: unknown[]) => mockBuild.set(...args),
        setPlatform: (...args: unknown[]) => mockBuild.setPlatform(...args),
        renamed: (...args: unknown[]) => mockBuild.renamed(...args),
        renamedPlatform: (...args: unknown[]) => mockBuild.renamedPlatform(...args),
        onDidChange: (listener: Listener) => mockOn('configuration')(listener),
    },
}));
let mockSolution: any;
jest.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: {
        getActiveSolution: () => mockSolution,
        onDidChangeActiveSolution: (listener: Listener) => mockOn('activeSolution')(listener),
    },
}));

import { waitFor } from '@testing-library/react';
import { ConfigurationManagerPanel } from '../../../../webview/providers/ConfigurationManagerPanel';

/** What the loader hands the panel (features/loaders.ts) */
const ctx = { extensionUri: {} } as never;
import { readConfigurationModel } from '../../../../services/build/configurationManager/configurationManager';
import { SaveCancelledError } from '../../../../core/saveCancelled';

const SLNX = `<Solution>
  <Configurations>
    <BuildType Name="Debug" />
    <BuildType Name="Release" />
    <Platform Name="Any CPU" />
  </Configurations>
  <Project Path="App/App.csproj" />
</Solution>
`;

let root: string;

/** A solution like core/Solution as the panel uses it: its text, its model, its edits and its change event */
function fakeSolution(name: string, text = SLNX) {
    const solutionPath = path.join(root, `${name}.slnx`);
    const refs = [{ path: 'App/App.csproj', guid: '{11111111-1111-1111-1111-111111111111}' }];
    const solution = {
        solutionPath,
        text,
        configurationProjects: refs,
        get configurationModel() { return readConfigurationModel('slnx', solution.text, refs); },
        editSolutionText: jest.fn(async (edit: (content: string, type: 'sln' | 'slnx') => string) => {
            solution.text = edit(solution.text, 'slnx');
        }),
        onDidChange: (listener: Listener) => mockOn(`solution:${name}`)(listener),
    };
    return solution;
}

const panel = () => mockPanels[mockPanels.length - 1];
const lastState = () => [...panel().posted].reverse().find(message => message.type === 'state')?.state;

beforeAll(() => { jest.spyOn(console, 'error').mockImplementation(() => undefined); });
beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'configuration-manager-'));
    fs.mkdirSync(path.join(root, 'App'));
    fs.writeFileSync(path.join(root, 'App', 'App.csproj'),
        '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><Configurations>Debug;Release;Staging</Configurations><Platforms>AnyCPU;x64</Platforms></PropertyGroup></Project>');
    mockSolution = fakeSolution('Shop');
    mockBuild.active = 'Debug';
    mockBuild.activePlatform = 'Any CPU';
    jest.clearAllMocks();
});
afterEach(() => {
    mockPanels.forEach(open => open.dispose());
    mockPanels.length = 0;
    fs.rmSync(root, { recursive: true, force: true });
});

describe('Configuration Manager tab', () => {
    it('asks to open a solution first', () => {
        mockSolution = undefined;
        ConfigurationManagerPanel.show(ctx);
        expect(mockPanels).toHaveLength(0);
        expect(mockShowInformationMessage).toHaveBeenCalledWith('Open a solution to use the Configuration Manager.');
    });


    it('opens once, and shows the open tab again', () => {
        ConfigurationManagerPanel.show(ctx);
        ConfigurationManagerPanel.show(ctx);
        expect(mockPanels).toHaveLength(1);
        expect(panel().title).toBe('Configuration Manager');
        expect(panel().reveal).toHaveBeenCalledTimes(1);
    });

    it('sends the solution configurations, the active one and each project with what its project file declares', async () => {
        ConfigurationManagerPanel.show(ctx);
        await panel().receive({ type: 'ready' });
        expect(lastState()).toEqual({
            configurations: ['Debug', 'Release'],
            platforms: ['Any CPU'],
            activeConfiguration: 'Debug',
            activePlatform: 'Any CPU',
            projects: [{ path: 'App/App.csproj', name: 'App', configurations: ['Debug', 'Release', 'Staging'], platforms: ['Any CPU', 'x64'] }],
            mappings: expect.any(Object),
        });
    });

    it('still lists a project whose file cannot be read', async () => {
        fs.rmSync(path.join(root, 'App', 'App.csproj'));
        ConfigurationManagerPanel.show(ctx);
        await panel().receive({ type: 'ready' });
        expect(lastState().projects).toEqual([expect.objectContaining({ path: 'App/App.csproj', name: 'App' })]);
    });

    it('sets the active configuration and platform', async () => {
        ConfigurationManagerPanel.show(ctx);
        await panel().receive({ type: 'setActive', configuration: 'Release', platform: 'x64' });
        expect(mockBuild.set).toHaveBeenCalledWith('Release');
        expect(mockBuild.setPlatform).toHaveBeenCalledWith('x64');
        expect(mockSolution.editSolutionText).not.toHaveBeenCalled();
    });

    it('writes a new solution configuration into the solution file and sends the new grid', async () => {
        ConfigurationManagerPanel.show(ctx);
        await panel().receive({ type: 'addConfiguration', name: 'Staging', copyFrom: 'Release' });
        expect(mockSolution.text).toContain('Staging');
        expect(lastState().configurations).toEqual(expect.arrayContaining(['Debug', 'Release', 'Staging']));
    });

    it('keeps a renamed configuration or platform active (BuildConfiguration follows the rename once it is written)', async () => {
        ConfigurationManagerPanel.show();
        await panel().receive({ type: 'renameConfiguration', from: 'Release', to: 'Prod' });
        expect(mockSolution.text).toContain('<BuildType Name="Prod" />');
        expect(mockBuild.renamed).toHaveBeenCalledWith('Release', 'Prod');
        await panel().receive({ type: 'addPlatform', name: 'x64' });
        await panel().receive({ type: 'renamePlatform', from: 'x64', to: 'Win64' });
        expect(mockBuild.renamedPlatform).toHaveBeenCalledWith('x64', 'Win64');
    });

    it('does not follow a rename the solution refuses', async () => {
        ConfigurationManagerPanel.show();
        await panel().receive({ type: 'renameConfiguration', from: 'Release', to: 'Debug' });
        expect(mockBuild.renamed).not.toHaveBeenCalled();
        expect(types()).toContain('error');
    });

    it('adds a platform to a project (<New...>): its project file and the solution file, with the solution platform', async () => {
        const csproj = path.join(root, 'App', 'App.csproj');
        fs.writeFileSync(csproj, '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n');
        ConfigurationManagerPanel.show();
        await panel().receive({ type: 'addProjectPlatform', project: 'App/App.csproj', name: 'x64', copyFrom: 'Any CPU', createSolutionPlatforms: true, configuration: 'Debug', platform: 'Any CPU' });
        expect(fs.readFileSync(csproj, 'utf8')).toBe('<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n    <Platforms>AnyCPU;x64</Platforms>\n  </PropertyGroup>\n</Project>\n');
        expect(mockSolution.text).toContain('<Platform Name="x64" />');
        expect(lastState().platforms).toEqual(['Any CPU', 'x64']);
        expect(lastState().projects[0].platforms).toEqual(['Any CPU', 'x64']);
    });

    it('renames and removes a project platform (<Edit...>) in the project file', async () => {
        const csproj = path.join(root, 'App', 'App.csproj');
        ConfigurationManagerPanel.show();
        await panel().receive({ type: 'renameProjectPlatform', project: 'App/App.csproj', from: 'x64', to: 'ARM64' });
        expect(fs.readFileSync(csproj, 'utf8')).toContain('<Platforms>AnyCPU;ARM64</Platforms>');
        await panel().receive({ type: 'removeProjectPlatform', project: 'App/App.csproj', name: 'ARM64' });
        expect(fs.readFileSync(csproj, 'utf8')).toContain('<Platforms>AnyCPU</Platforms>');
        await panel().receive({ type: 'removeProjectPlatform', project: 'App/App.csproj', name: 'Any CPU' });
        expect(panel().posted).toContainEqual({ type: 'error', message: 'The last platform of a project cannot be removed' });
        expect(fs.readFileSync(csproj, 'utf8')).toContain('<Platforms>AnyCPU</Platforms>');
    });

    it('writes no project file when the request is refused', async () => {
        const csproj = path.join(root, 'App', 'App.csproj');
        const before = fs.readFileSync(csproj, 'utf8');
        ConfigurationManagerPanel.show();
        await panel().receive({ type: 'addProjectPlatform', project: 'App/App.csproj', name: 'x64', createSolutionPlatforms: true, configuration: 'Debug', platform: 'Any CPU' });
        expect(panel().posted).toContainEqual({ type: 'error', message: 'The project already has the platform "x64"' });
        expect(fs.readFileSync(csproj, 'utf8')).toBe(before);
        expect(mockSolution.text).toBe(SLNX);
    });

    it('shows the error and writes nothing for a request the solution cannot take', async () => {
        ConfigurationManagerPanel.show(ctx);
        await panel().receive({ type: 'addConfiguration', name: 'debug' });
        expect(panel().posted).toContainEqual({ type: 'error', message: expect.any(String) });
        expect(mockSolution.text).toBe(SLNX);
    });

    it('shows the unchanged grid without an error when saving a temporary solution is cancelled', async () => {
        mockSolution.editSolutionText = jest.fn(async () => { throw new SaveCancelledError(); });
        ConfigurationManagerPanel.show(ctx);
        await panel().receive({ type: 'addConfiguration', name: 'Staging' });
        await waitFor(() => expect(types()).toEqual(['state']));
    });

    it('reports that no solution is open when it was closed meanwhile', async () => {
        ConfigurationManagerPanel.show(ctx);
        mockSolution = undefined;
        await panel().receive({ type: 'ready' });
        expect(panel().posted).toEqual([{ type: 'error', message: 'No solution is open.' }]);
    });

    it('refreshes when the solution, the active configuration or the open solution changes', async () => {
        ConfigurationManagerPanel.show(ctx);
        await fire('solution:Shop');
        await fire('configuration');
        await waitFor(() => expect(types()).toEqual(['state', 'state']));

        // Open Solution: the tab follows the new solution and no longer listens to the old one
        mockSolution = fakeSolution('Other');
        await fire('activeSolution');
        await waitFor(() => {
            expect(listening('solution:Shop')).toBe(0);
            expect(listening('solution:Other')).toBe(1);
            expect(panel().posted).toHaveLength(3);
        });
    });

    it('sends the grid once for a burst of solution changes (a branch switch: one per file of the open folders)', async () => {
        ConfigurationManagerPanel.show(ctx);
        for (let i = 0; i < 500; i++) {
            void fire('solution:Shop');
        }
        await waitFor(() => expect(types()).toEqual(['state']));
        await new Promise(resolve => setTimeout(resolve, 150)); // deliberate: longer than the 100 ms debounce; checks that no second state follows
        expect(types()).toEqual(['state']);
    });

    it('stops listening when the tab is closed, and opens a new one afterwards', () => {
        ConfigurationManagerPanel.show(ctx);
        panel().dispose();
        expect(listening('solution:Shop')).toBe(0);
        expect(listening('configuration')).toBe(0);
        expect(listening('activeSolution')).toBe(0);
        ConfigurationManagerPanel.show(ctx);
        expect(mockPanels).toHaveLength(2);
    });
});
