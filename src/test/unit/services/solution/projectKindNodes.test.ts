// The tree tells the webview which projects are web and test projects (their icons), from a real solution on disk
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => {
    const disposable = { dispose: () => { } };
    const watcher = { onDidChange: () => disposable, onDidCreate: () => disposable, onDidDelete: () => disposable, dispose: () => { } };
    class EventEmitter { event = () => disposable; fire() { } dispose() { } }
    return {
        EventEmitter,
        RelativePattern: class { constructor(public base: string, public pattern: string) { } },
        Uri: { file: (p: string) => ({ fsPath: p }) },
        workspace: {
            createFileSystemWatcher: () => watcher,
            workspaceFolders: undefined,
            getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }),
        },
        window: { showErrorMessage: async () => undefined },
        commands: { executeCommand: async () => undefined },
    };
});

// The parsers refuse paths under /tmp (and /var, where macOS keeps its temp dir)
vi.mock('../../../../core/constants', async () => ({
    ...(await vi.importActual<typeof import('../../../../core/constants')>('../../../../core/constants')),
    isSystemPath: () => false
}));

import { Solution } from '../../../../core/Solution';
import { SolutionTreeService } from '../../../../services/solution/solutionTreeService';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';
import { ProjectNode } from '../../../../types';
import { registerTreeNodeContributors } from '../../../../activation/contributions/treeNodes';

// The features' nodes and marks (test projects, Aspire, gRPC, packages), as the activation registers them
let unregisterTreeNodes: () => void;
beforeAll(() => { unregisterTreeNodes = registerTreeNodeContributors(); });
afterAll(() => { unregisterTreeNodes(); });

describe('project kinds in the tree', () => {
    let dir: string;
    let solution: Solution | undefined;

    /** Opens the solution and waits until it and every project ended loading, so nothing logs after the test */
    const open = async (): Promise<Solution> => {
        solution = new Solution(path.join(dir, 'App.slnx'));
        await solution.ready;
        await Promise.all([...solution.projects.values()].map(project => project.ready));
        return solution;
    };

    beforeEach(() => {
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'project-kind-nodes-')));
        const write = (relative: string, text: string) => {
            fs.mkdirSync(path.dirname(path.join(dir, relative)), { recursive: true });
            fs.writeFileSync(path.join(dir, relative), text);
        };
        write('Web/Web.csproj', '<Project Sdk="Microsoft.NET.Sdk.Web">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n');
        write('Tests/Tests.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n    <IsTestProject>true</IsTestProject>\n  </PropertyGroup>\n</Project>\n');
        write('Lib/Lib.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n');
        write('App.slnx', '<Solution>\n  <Project Path="Web/Web.csproj" />\n  <Project Path="Tests/Tests.csproj" />\n  <Project Path="Lib/Lib.csproj" />\n</Solution>\n');
    });
    afterEach(() => { solution?.dispose(); solution = undefined; fs.rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); });

    it('marks the web project and the test project, not the library', async () => {
        const projects = ((await SolutionTreeService.buildSolutionTree(await open()))[0].children ?? []) as ProjectNode[];
        const kinds = Object.fromEntries(projects.map(p => [p.name, { web: !!p.isWebProject, test: !!p.isTestProject }]));
        expect(kinds).toEqual({
            Web: { web: true, test: false },
            Tests: { web: false, test: true },
            Lib: { web: false, test: false },
        });
    });

    it('marks the C# projects for Reverse Engineer, and those with an EF Core Power Tools configuration for Refresh from Database', async () => {
        fs.writeFileSync(path.join(dir, 'Lib', 'efpt.config.json'), '{}');
        fs.mkdirSync(path.join(dir, 'Basic'));
        fs.writeFileSync(path.join(dir, 'Basic', 'Basic.vbproj'), '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n');
        fs.writeFileSync(path.join(dir, 'Basic', 'efpt.config.json'), '{}');
        fs.writeFileSync(path.join(dir, 'App.slnx'), '<Solution>\n  <Project Path="Web/Web.csproj" />\n  <Project Path="Lib/Lib.csproj" />\n  <Project Path="Basic/Basic.vbproj" />\n</Solution>\n');
        const projects = ((await SolutionTreeService.buildSolutionTree(await open()))[0].children ?? []) as ProjectNode[];
        expect(Object.fromEntries(projects.map(p => [p.name, [!!p.canReverseEngineer, !!p.hasEfptConfig]]))).toEqual({
            Web: [true, false],
            Lib: [true, true],
            Basic: [false, false],
        });
    });

    it('every project can be made the startup project; the startup library keeps Pack, the startup test project gets no run items (#135)', async () => {
        const opened = await open();
        for (const project of opened.projects.values()) {
            while (!project.isInitialized) {
                await new Promise(resolve => setTimeout(resolve, 5));
            }
        }
        const contextValues = async (startup: string) => {
            vi.spyOn(opened, 'getStartupProject').mockReturnValue(path.join(dir, startup));
            const projects = ((await SolutionTreeService.buildSolutionTree(opened))[0].children ?? []) as ProjectNode[];
            return Object.fromEntries(projects.map(p => [p.name, p.contextValue]));
        };
        expect(await contextValues('Web/Web.csproj')).toEqual({ Web: 'startup', Tests: 'notStartable', Lib: 'library' });
        expect(await contextValues('Lib/Lib.csproj')).toEqual({ Web: 'executable', Tests: 'notStartable', Lib: 'startupLibrary' });
        expect(await contextValues('Tests/Tests.csproj')).toEqual({ Web: 'executable', Tests: 'startupNotStartable', Lib: 'library' });
    });

    it('a project the solution lists but whose file is missing is "unavailable", as in Visual Studio', async () => {
        fs.writeFileSync(path.join(dir, 'App.slnx'), '<Solution>\n  <Project Path="Lib/Lib.csproj" />\n  <Project Path="Gone/Gone.csproj" />\n</Solution>\n');
        const projects = ((await SolutionTreeService.buildSolutionTree(await open()))[0].children ?? []) as ProjectNode[];
        const gone = projects.find(p => p.name === 'Gone');
        expect(gone).toEqual(expect.objectContaining({ isUnavailable: true, contextValue: 'unavailable', hasChildren: false }));
        expect(projects.find(p => p.name === 'Lib')?.isUnavailable).toBeFalsy();
    });
});
