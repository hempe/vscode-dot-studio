// The solution reads the startup project and the Startup configuration's framework through the reader SolutionService
// hands it (wired in extension.ts to debug's startupState, which caches it): the model does not import debug (architecture findings #1)
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => {
    const disposable = { dispose: () => { } };
    class EventEmitter<T> {
        private listeners: Array<(value: T) => void> = [];
        event = (listener: (value: T) => void) => { this.listeners.push(listener); return disposable; };
        fire(value?: T) { this.listeners.forEach(listener => listener(value as T)); }
        dispose() { this.listeners = []; }
    }
    return {
        EventEmitter,
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        workspace: {
            createFileSystemWatcher: () => ({ onDidChange: () => disposable, onDidCreate: () => disposable, onDidDelete: () => disposable, dispose: () => { } }),
            workspaceFolders: undefined,
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
        },
        window: { showWarningMessage: async () => undefined },
        commands: { executeCommand: async () => undefined },
    };
});

vi.mock('../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../core/constants')>('../../../core/constants')),
    isSystemPath: () => false
}));

// Neither the model nor its projects may reach debug or the global solution for the startup state
vi.mock('../../../services/debug/debugConfigService', () => ({
    DebugConfigService: new Proxy({}, { get: (_target, name) => { throw new Error(`Solution used DebugConfigService.${String(name)}`); } }),
}));

import { Solution, StartupReader } from '../../../core/Solution';
import { NodeIdService } from '../../../services/solution/nodeIdService';
import { ProjectItemsService } from '../../../services/project/items/projectItemsService';
import { registerTreeNodeContributors } from '../../../activation/contributions/treeNodes';

// The features' nodes and marks (test projects, Aspire, gRPC, packages), as the activation registers them
let unregisterTreeNodes: () => void;
beforeAll(() => { unregisterTreeNodes = registerTreeNodeContributors(); });
afterAll(() => { unregisterTreeNodes(); });

beforeEach(() => {
    vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
    vi.spyOn(ProjectItemsService.instance, 'get').mockReturnValue(undefined);
});
afterEach(() => { vi.restoreAllMocks(); });

describe('Solution with an injected startup reader', () => {
    let dir: string;
    let solution: Solution | undefined;
    let startup: { project: string | null; framework: string | null };
    const reader: StartupReader = { project: () => startup.project, framework: () => startup.framework };

    beforeEach(() => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-startup-reader-')));
        fs.mkdirSync(path.join(dir, 'Web', 'obj'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'Web', 'Web.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFrameworks>net8.0;net9.0</TargetFrameworks></PropertyGroup></Project>');
        fs.writeFileSync(path.join(dir, 'Web', 'obj', 'project.assets.json'), JSON.stringify({
            targets: { 'net8.0': {}, 'net9.0': {} },
            project: {
                frameworks: {
                    'net8.0': { frameworkReferences: { 'Microsoft.NETCore.App': {} } },
                    'net9.0': { frameworkReferences: { 'Microsoft.NETCore.App': {}, 'Microsoft.AspNetCore.App': {} } },
                },
            },
        }));
        fs.writeFileSync(path.join(dir, 'App.slnx'), '<Solution>\n  <Project Path="Web/Web.csproj" />\n</Solution>\n');
        startup = { project: path.join(dir, 'Web', 'Web.csproj'), framework: 'net9.0' };
    });
    afterEach(() => {
        solution?.dispose();
        solution = undefined;
        fs.rmSync(dir, { recursive: true, force: true });
    });

    const open = async (options: { startupReader?: StartupReader } = { startupReader: reader }) => {
        solution = new Solution(path.join(dir, 'App.slnx'), options);
        await solution.ready;
        return solution;
    };

    it('getStartupProject returns what the reader says, asked on every call (the reader caches it)', async () => {
        const opened = await open();
        expect(opened.getStartupProject()).toBe(path.join(dir, 'Web', 'Web.csproj'));
        startup.project = null;
        expect(opened.getStartupProject()).toBeNull();
    });

    it("the active framework is the reader's once the solution is ready", async () => {
        const loading = new Solution(path.join(dir, 'App.slnx'), { startupReader: reader });
        solution = loading;
        const frameworkDuringLoad = loading.getActiveFramework();
        await loading.ready;
        expect(frameworkDuringLoad).toBeNull();
        expect(loading.getActiveFramework()).toBe('net9.0');
        startup.framework = 'net8.0';
        expect(loading.getActiveFramework()).toBe('net8.0');
    });

    it("a change of the reader's startup state is a change of the solution (the tree and panels listening to it look again)", async () => {
        const listeners = new Set<() => void>();
        const opened = await open({ startupReader: { ...reader, onDidChange: listener => { listeners.add(listener); return { dispose: () => listeners.delete(listener) }; } } });
        let changes = 0;
        opened.onDidChange(() => changes++);
        listeners.forEach(listener => listener());
        expect(changes).toBe(1);
        opened.dispose();
        solution = undefined;
        expect(listeners.size).toBe(0);
    });

    it('its projects show the shared frameworks of the active framework', async () => {
        const opened = await open();
        const project = opened.getProject(path.join(dir, 'Web', 'Web.csproj'))!;
        const frameworks = project.getDependencies().find(category => category.name === 'Frameworks')!;
        expect(project.getDependenciesByCategory(NodeIdService.parse(frameworks.nodeId)).map(child => child.name))
            .toEqual(['Microsoft.AspNetCore.App', 'Microsoft.NETCore.App']);
    });

    it('without a reader: no startup project and no startup framework', async () => {
        const opened = await open({});
        expect(opened.getStartupProject()).toBeNull();
        expect(opened.getActiveFramework()).toBeNull();
    });

    it('findSolutionProject finds the solution\'s entry by an absolute or a relative path', async () => {
        const opened = await open();
        expect(opened.findSolutionProject(path.join(dir, 'Web', 'Web.csproj'))?.name).toBe('Web');
        expect(opened.findSolutionProject(path.join('Web', 'Web.csproj'))?.name).toBe('Web');
        expect(opened.findSolutionProject(path.join(dir, 'Other', 'Other.csproj'))).toBeUndefined();
    });
});
