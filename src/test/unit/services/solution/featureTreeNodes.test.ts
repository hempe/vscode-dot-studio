// The nodes and marks the features add to the Solution Explorer's tree (test projects, Aspire orchestration, Connected Services with
// service references and gRPC, Dependencies > Packages and Analyzers), built from a real solution on disk the way the webview gets them:
// the project nodes from the tree service, the children through the expansion service.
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
            onDidChangeConfiguration: () => disposable,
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

// MSBuild's answer whether a project whose test packages come from a props file is a test project
const mockConfirm = vi.fn<(a: string) => Promise<boolean>>();
vi.mock('../../../../services/testing/testProjects', async () => ({
    ...(await vi.importActual<typeof import('../../../../services/testing/testProjects')>('../../../../services/testing/testProjects')),
    confirmTestProject: (projectPath: string) => mockConfirm(projectPath)
}));

// MSBuild's list of analyzers
vi.mock('../../../../services/diagnostics/analyzers', async () => ({
    ...(await vi.importActual<typeof import('../../../../services/diagnostics/analyzers')>('../../../../services/diagnostics/analyzers')),
    queryAnalyzers: async () => ({ analyzers: ['Microsoft.CodeAnalysis.NetAnalyzers'], generatedDir: undefined })
}));

import { Solution } from '../../../../core/Solution';
import { Project } from '../../../../core/Project';
import { SolutionTreeService } from '../../../../services/solution/solutionTreeService';
import { SolutionExpansionService } from '../../../../services/solution/solutionExpansionService';
import { SolutionService } from '../../../../services/solution/solutionService';
import { NodeIdService } from '../../../../services/solution/nodeIdService';
import { ProjectItemsService } from '../../../../services/project/items/projectItemsService';
import { parseMsbuildItems } from '../../../../services/project/items/projectItems';
import { parseMsbuildPackages } from '../../../../services/nuget/centralPackages';
import { ShowAllFiles } from '../../../../services/solution/showAllFiles';
import { registerTreeNodeContributors } from '../../../../activation/contributions/treeNodes';
import { ProjectNode } from '../../../../types';
import { NodeIdString } from '../../../../types/nodeId';

const sdk = (kind: string, body = '') =>
    `<Project Sdk="Microsoft.NET.Sdk${kind}">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n${body}</Project>\n`;

describe('the nodes the features add to the tree', () => {
    let dir: string;
    let solution: Solution;
    let unregister: () => void;
    const at = (...parts: string[]) => path.join(dir, ...parts);

    beforeAll(() => { unregister = registerTreeNodeContributors(); });
    afterAll(() => { unregister(); });

    beforeEach(() => {
        dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'feature-nodes-')));
        const write = (relative: string, text: string) => {
            fs.mkdirSync(path.dirname(at(relative)), { recursive: true });
            fs.writeFileSync(at(relative), text);
        };
        write('Web/Web.csproj', sdk('.Web', '  <ItemGroup>\n    <PackageReference Include="Serilog" />\n  </ItemGroup>\n'));
        write('Web/Program.cs', '');
        write('Web/obj/project.assets.json', JSON.stringify({
            project: { frameworks: { 'net10.0': { dependencies: { Serilog: {} } } } },
            targets: { 'net10.0': { 'Serilog/3.1.1': { type: 'package', dependencies: { 'Serilog.Core': '3.1.1' } }, 'Serilog.Core/3.1.1': { type: 'package' } } },
        }));
        // The test packages come for the whole folder from a props file
        write('tests/Directory.Build.props', '<Project>\n  <ItemGroup>\n    <PackageReference Include="xunit.v3" Version="3.2.2" />\n  </ItemGroup>\n</Project>\n');
        write('tests/Tests/Tests.csproj', sdk(''));
        write('Api/Api.csproj', sdk('.Web'));
        write('Api/Program.cs', '');
        write('Api/Protos/greet.proto', '');
        write('Svc/Svc.csproj', sdk(''));
        write('Svc/Connected Services/Billing/ConnectedService.json', '{}');
        write('Svc/Connected Services/Notes/readme.txt', '');
        write('Lib/Lib.csproj', sdk(''));
        write('App.slnx', '<Solution>\n  <Project Path="Web/Web.csproj" />\n  <Project Path="tests/Tests/Tests.csproj" />\n  <Project Path="Api/Api.csproj" />\n'
            + '  <Project Path="Svc/Svc.csproj" />\n  <Project Path="Lib/Lib.csproj" />\n</Solution>\n');

        mockConfirm.mockResolvedValue(true);
        vi.spyOn(ShowAllFiles, 'isOn').mockReturnValue(false);
        vi.spyOn(ProjectItemsService.instance, 'evaluate').mockResolvedValue(undefined);
        vi.spyOn(ProjectItemsService.instance, 'get').mockImplementation(projectPath => projectPath === at('Api', 'Api.csproj')
            ? parseMsbuildItems(JSON.stringify({
                Items: {
                    Compile: [{ Identity: 'Program.cs', FullPath: at('Api', 'Program.cs') }],
                    Protobuf: [{ Identity: 'Protos\\greet.proto', FullPath: at('Api', 'Protos', 'greet.proto'), GrpcServices: 'Server' }],
                },
            }), at('Api'))
            : undefined);
        // Central Package Management: the version is in Directory.Packages.props
        vi.spyOn(ProjectItemsService.instance, 'packages').mockImplementation(projectPath => projectPath === at('Web', 'Web.csproj')
            ? parseMsbuildPackages(JSON.stringify({
                Properties: { ManagePackageVersionsCentrally: 'true', DirectoryPackagesPropsPath: at('Directory.Packages.props') },
                Items: {
                    PackageReference: [{ Identity: 'Serilog', DefiningProjectFullPath: projectPath }],
                    PackageVersion: [{ Identity: 'Serilog', Version: '3.1.1', DefiningProjectFullPath: at('Directory.Packages.props') }],
                },
            }), projectPath)
            : undefined);
        solution = new Solution(at('App.slnx'));
        vi.spyOn(SolutionService, 'getActiveSolution').mockReturnValue(solution);
    });
    afterEach(() => { solution.dispose(); fs.rmSync(dir, { recursive: true, force: true }); vi.restoreAllMocks(); mockConfirm.mockReset(); });

    const loaded = async () => {
        await solution.ready;
        for (const project of solution.projects.values()) {
            await project.ready;
        }
    };
    const project = (relative: string): Project => solution.getProject(at(relative))!;
    const projectNodes = async () => ((await SolutionTreeService.buildSolutionTree(solution))[0].children ?? []) as ProjectNode[];

    /** What the webview gets when the user opens a node: the expansion service puts the children into the cached tree */
    const expand = async (nodeId: NodeIdString) => {
        const tree: ProjectNode[] = [{ type: 'solution', name: 'App', nodeId: NodeIdService.generateSolutionId(at('App.slnx')), expanded: true, children: [
            { type: 'dependencies', name: 'Dependencies', nodeId, hasChildren: true },
        ] } as ProjectNode];
        const context = { workspaceState: { get: (_key: string, fallback: unknown) => fallback, update: async () => undefined } };
        await SolutionExpansionService.handleExpandNode(nodeId, tree, async () => undefined, context as never);
        return (tree[0].children![0].children ?? []).map(child => ({ type: child.type, name: child.name, hasChildren: !!child.hasChildren, contextValue: child.contextValue }));
    };

    it('marks test projects (also when the packages come from Directory.Build.props) and the projects that can get Aspire orchestration', async () => {
        await loaded();
        const marks = Object.fromEntries((await projectNodes()).map(node => [node.name, { test: !!node.isTestProject, aspire: !!node.canAddAspireOrchestration }]));
        expect(marks).toEqual({
            Web: { test: false, aspire: true },
            Tests: { test: true, aspire: false },
            Api: { test: false, aspire: true },
            Svc: { test: false, aspire: false },
            Lib: { test: false, aspire: false },
        });
        expect(mockConfirm).toHaveBeenCalledWith(at('tests', 'Tests', 'Tests.csproj'));
        expect(project('tests/Tests/Tests.csproj').isExecutable).toBe(false);
    });

    it('takes the test mark back when MSBuild says the project from the props file is none', async () => {
        let answer!: (confirmed: boolean) => void;
        mockConfirm.mockReturnValue(new Promise(resolve => { answer = resolve; }));
        await loaded();
        const tests = project('tests/Tests/Tests.csproj');
        expect(tests.isTestProject).toBe(true);
        answer(false);
        const deadline = Date.now() + 5000;
        while (tests.isTestProject && Date.now() < deadline) {
            await new Promise(resolve => setTimeout(resolve, 5));
        }
        expect(tests.isTestProject).toBe(false);
    });

    it('a Connected Services folder on disk is marked, and so are the service reference folders in it', async () => {
        await loaded();
        const svc = project('Svc/Svc.csproj');
        const root = await svc.getRootChildren();
        expect(root.map(child => ({ name: child.name, type: child.type, contextValue: child.contextValue }))).toEqual([
            { name: 'Dependencies', type: 'dependencies', contextValue: undefined },
            { name: 'Connected Services', type: 'folder', contextValue: 'connectedServices' },
        ]);
        const inside = await svc.getFolderChildren(at('Svc', 'Connected Services'));
        expect(inside.map(child => ({ name: child.name, contextValue: child.contextValue }))).toEqual([
            { name: 'Billing', contextValue: 'serviceReference' },
            { name: 'Notes', contextValue: undefined },
        ]);
    });

    it('gRPC references: a Connected Services node at the top of the project that opens to them', async () => {
        await loaded();
        const root = await project('Api/Api.csproj').getRootChildren();
        expect(root.map(child => child.name)).toEqual(['Connected Services', 'Dependencies', 'Protos', 'Program.cs']);
        expect(root[0]).toEqual({ type: 'connectedServices', name: 'Connected Services', nodeId: NodeIdService.generateConnectedServicesId(at('Api', 'Api.csproj')), hasChildren: true });
        expect(await expand(root[0].nodeId)).toEqual([{ type: 'grpcReference', name: 'greet.proto (Server)', hasChildren: false, contextValue: undefined }]);
    });

    it('Dependencies: the categories, the packages with the versions MSBuild evaluated, and the analyzers', async () => {
        await loaded();
        const web = project('Web/Web.csproj');
        expect(web.getDependencies().map(child => child.name)).toEqual(['Analyzers', 'Frameworks', 'Packages', 'Projects', 'Assemblies']);
        const webPath = at('Web', 'Web.csproj');
        expect(await expand(NodeIdService.generateDependencyCategoryId(webPath, 'packages'))).toEqual([
            { type: 'dependency', name: 'Serilog (3.1.1)', hasChildren: true, contextValue: expect.anything() },
        ]);
        expect(await expand(NodeIdService.generateDependencyId(webPath, 'packages', 'Serilog', '3.1.1'))).toEqual([
            { type: 'transitivePackage', name: 'Serilog.Core (3.1.1)', hasChildren: false, contextValue: undefined },
        ]);
        expect(await expand(NodeIdService.generateDependencyCategoryId(webPath, 'analyzers'))).toEqual([
            { type: 'analyzer', name: 'Microsoft.CodeAnalysis.NetAnalyzers', hasChildren: false, contextValue: undefined },
        ]);
    });
});
