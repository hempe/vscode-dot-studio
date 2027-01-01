// Opening and closing nodes in the Solution Explorer: children load on demand, open nodes are remembered per workspace
vi.mock('vscode', () => ({}));

const mockAnalyzerChildren = vi.fn();
const mockPackageChildren = vi.fn();
const mockGrpcChildren = vi.fn();
const mockGetActiveSolution = vi.fn();
const mockIsUnloaded = vi.fn();
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => mockGetActiveSolution() } }));
vi.mock('../../../../services/solution/unloadedProjects', () => ({ UnloadedProjects: { isUnloaded: (...args: unknown[]) => mockIsUnloaded(...args), activeFilter: () => undefined } }));

import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { expansionStateKey, SolutionExpansionService } from '../../../../services/solution/solutionExpansionService';
import { registerTreeNodeContributor } from '../../../../services/solution/treeNodeContributors';

// The features' nodes, asked in the order the activation registers them: analyzers, packages, gRPC references
const unregister = [mockAnalyzerChildren, mockPackageChildren, mockGrpcChildren].map(children => registerTreeNodeContributor({ children }));
afterAll(() => { unregister.forEach(remove => remove()); });
import { NodeIdService } from '../../../../services/solution/nodeIdService';
import { ProjectNode } from '../../../../types';
import { NodeIdString } from '../../../../types/nodeId';

const solutionPath = '/ws/App.sln';
const projectPath = '/ws/Web/Web.csproj';
const pagesPath = '/ws/Web/Pages';
const sharedPath = '/ws/Web/Pages/Shared';

const ids = {
    solution: NodeIdService.generateSolutionId(solutionPath),
    project: NodeIdService.generateProjectId(projectPath),
    pages: NodeIdService.generateFolderId(pagesPath, projectPath),
    shared: NodeIdService.generateFolderId(sharedPath, projectPath),
    program: NodeIdService.generateFileId('/ws/Web/Program.cs', projectPath),
    index: NodeIdService.generateFileId('/ws/Web/Pages/Index.cshtml', projectPath),
    layout: NodeIdService.generateFileId('/ws/Web/Pages/Shared/_Layout.cshtml', projectPath),
    footer: NodeIdService.generateFileId('/ws/Web/Pages/Shared/_Footer.cshtml', projectPath),
    dependencies: NodeIdService.generateDependenciesId(projectPath),
    packages: NodeIdService.generateDependencyCategoryId(projectPath, 'packages'),
    serilog: NodeIdService.generateDependencyId(projectPath, 'packages', 'Serilog', '4.0.0'),
    solutionFolder: NodeIdService.generateSolutionFolderId('src', solutionPath, '{11111111-1111-1111-1111-111111111111}'),
};

const child = (type: string, name: string, nodeId: NodeIdString, hasChildren = false) => ({ type, name, nodeId, hasChildren });

/** A project whose disk contents the test can change */
const makeProject = () => {
    const files: Record<string, ReturnType<typeof child>[]> = {
        [pagesPath]: [child('folder', 'Shared', ids.shared, true), child('file', 'Index.cshtml', ids.index)],
        [sharedPath]: [child('file', '_Layout.cshtml', ids.layout)],
    };
    return {
        files,
        getRootChildren: vi.fn(async () => [
            child('dependencies', 'Dependencies', ids.dependencies, true),
            child('folder', 'Pages', ids.pages, true),
            child('file', 'Program.cs', ids.program),
        ]),
        getFolderChildren: vi.fn(async (folder: string) => files[folder] ?? []),
        getDependencies: vi.fn(() => [child('dependencyCategory', 'Packages', ids.packages, true)]),
        getDependenciesByCategory: vi.fn(() => [child('dependency', 'Serilog', ids.serilog)]),
        createFolderWatcher: vi.fn(),
        collapseFolder: vi.fn(),
        projectPath,
    };
};

let project: ReturnType<typeof makeProject>;

/** The open rows of the solution, stored as for a solution shown before (a workspace that has used the tree) */
const makeContext = (saved: NodeIdString[] = []) => {
    // with the old key as this version keeps it: the open rows of the solution open now
    const values = new Map<string, unknown>([['solutionTreeExpandedBySolution', { [expansionStateKey(solutionPath)]: saved }], ['solutionTreeExpanded', saved]]);
    return {
        saved: () => (values.get('solutionTreeExpandedBySolution') as Record<string, NodeIdString[]>)[expansionStateKey(solutionPath)],
        workspaceState: {
            get: (key: string, fallback: unknown) => values.has(key) ? values.get(key) : fallback,
            update: vi.fn((key: string, value: unknown) => { values.set(key, value); return Promise.resolve(); }),
        },
    };
};

const tree = (): ProjectNode[] => [{
    type: 'solution', name: 'App', nodeId: ids.solution, expanded: true,
    children: [
        { type: 'project', name: 'Web', nodeId: ids.project, expanded: false, hasChildren: true },
        { type: 'solutionFolder', name: 'src', nodeId: ids.solutionFolder, expanded: false, hasChildren: true,
            children: [{ type: 'solutionItem', name: 'README.md', nodeId: NodeIdService.generateSolutionItemId('README.md', '{1}', '/ws/README.md') }] },
    ],
} as ProjectNode];

const find = (nodes: ProjectNode[] | undefined, id: NodeIdString): ProjectNode | undefined => {
    for (const node of nodes ?? []) {
        const found = node.nodeId === id ? node : find(node.children, id);
        if (found) { return found; }
    }
    return undefined;
};
const names = (nodes: ProjectNode[] | undefined) => (nodes ?? []).map(node => node.name);

beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    project = makeProject();
    mockAnalyzerChildren.mockReset().mockResolvedValue(undefined);
    mockPackageChildren.mockReset().mockReturnValue(undefined);
    mockGrpcChildren.mockReset().mockReturnValue(undefined);
    mockIsUnloaded.mockReset().mockReturnValue(false);
    mockGetActiveSolution.mockReset().mockReturnValue({
        solutionPath,
        // like Solution.getProject: the project itself or a folder inside its folder
        getProject: (p: string) => (p === projectPath || p.startsWith('/ws/Web/') ? project : undefined),
        getDotNetProjects: () => [project],
    });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('opening a node', () => {
    const expand = async (id: NodeIdString, nodes: ProjectNode[] | null, context = makeContext()) => {
        const update = vi.fn(async () => undefined);
        await SolutionExpansionService.handleExpandNode(id, nodes, update, context as never);
        return { update, context };
    };

    it('shows a loading project, then its contents, watches its folder and remembers it as open', async () => {
        const nodes = tree();
        const loading: (boolean | undefined)[] = [];
        const context = makeContext();
        await SolutionExpansionService.handleExpandNode(ids.project, nodes, async () => { loading.push(find(nodes, ids.project)?.isLoading); }, context as never);

        expect(loading).toEqual([true, false]);
        const web = find(nodes, ids.project)!;
        expect(web.expanded).toBe(true);
        expect(names(web.children)).toEqual(['Dependencies', 'Pages', 'Program.cs']);
        expect(project.createFolderWatcher).toHaveBeenCalledWith('/ws/Web');
        expect(context.saved()).toEqual(expect.arrayContaining([ids.solution, ids.project]));
    });

    it('reopening a project keeps its open folders open and picks up files added on disk meanwhile', async () => {
        const nodes = tree();
        await expand(ids.project, nodes);
        await expand(ids.pages, nodes);
        await expand(ids.shared, nodes);
        await SolutionExpansionService.handleCollapseNode(ids.project, nodes, async () => undefined, makeContext() as never);

        project.files[sharedPath].push(child('file', '_Footer.cshtml', ids.footer));
        await expand(ids.project, nodes);

        expect(find(nodes, ids.pages)?.expanded).toBe(true);
        expect(find(nodes, ids.shared)?.expanded).toBe(true);
        expect(names(find(nodes, ids.shared)?.children)).toEqual(['_Layout.cshtml', '_Footer.cshtml']);
    });

    it('a folder that cannot be read on refresh keeps what it showed', async () => {
        const nodes = tree();
        await expand(ids.project, nodes);
        await expand(ids.pages, nodes);
        project.getFolderChildren.mockRejectedValueOnce(new Error('EACCES'));
        await expand(ids.project, nodes);
        expect(names(find(nodes, ids.pages)?.children)).toEqual(['Shared', 'Index.cshtml']);
    });

    it('opens a folder with its files and watches it', async () => {
        const nodes = tree();
        await expand(ids.project, nodes);
        await expand(ids.pages, nodes);
        expect(names(find(nodes, ids.pages)?.children)).toEqual(['Shared', 'Index.cshtml']);
        expect(project.createFolderWatcher).toHaveBeenCalledWith(pagesPath);
    });

    it('opens Dependencies and its categories', async () => {
        const nodes = tree();
        await expand(ids.project, nodes);
        await expand(ids.dependencies, nodes);
        expect(names(find(nodes, ids.dependencies)?.children)).toEqual(['Packages']);
        await expand(ids.packages, nodes);
        expect(names(find(nodes, ids.packages)?.children)).toEqual(['Serilog']);
    });

    it('a dependency category that fails to load opens empty instead of failing', async () => {
        const nodes = tree();
        await expand(ids.project, nodes);
        await expand(ids.dependencies, nodes);
        project.getDependenciesByCategory.mockImplementationOnce(() => { throw new Error('bad assets file'); });
        await expand(ids.packages, nodes);
        const packages = find(nodes, ids.packages)!;
        expect(packages.expanded).toBe(true);
        expect(packages.children).toEqual([]);
    });

    it('opens analyzers, packages and gRPC references with what MSBuild and the restore report', async () => {
        const nodes = tree();
        await expand(ids.project, nodes);
        mockPackageChildren.mockReturnValueOnce([child('transitivePackage', 'Serilog.Sinks', NodeIdService.generateTransitivePackageId(projectPath, ['Serilog'], 'Serilog.Sinks', '1.0'))]);
        await expand(ids.dependencies, nodes);
        expect(names(find(nodes, ids.dependencies)?.children)).toEqual(['Serilog.Sinks']);
    });

    it('opens a solution folder with the projects and items it holds', async () => {
        const nodes = tree();
        await expand(ids.solutionFolder, nodes);
        const folder = find(nodes, ids.solutionFolder)!;
        expect(folder.expanded).toBe(true);
        expect(names(folder.children)).toEqual(['README.md']);
    });

    it('reopening the solution refreshes the open folders of open projects', async () => {
        const nodes = tree();
        await expand(ids.project, nodes);
        await expand(ids.pages, nodes);
        project.files[pagesPath].push(child('file', 'Privacy.cshtml', NodeIdService.generateFileId('/ws/Web/Pages/Privacy.cshtml', projectPath)));
        await expand(ids.solution, nodes);
        expect(names(find(nodes, ids.pages)?.children)).toEqual(['Shared', 'Index.cshtml', 'Privacy.cshtml']);
    });

    it('an open gRPC reference gets fresh children when its project refreshes', async () => {
        const nodes = tree();
        await expand(ids.project, nodes);
        const grpcId = NodeIdService.generateGrpcReferenceId(projectPath, '/ws/Web/greet.proto');
        const web = find(nodes, ids.project)!;
        web.children!.push({ type: 'grpcReference', name: 'greet.proto', nodeId: grpcId, expanded: true, children: [] } as unknown as ProjectNode);
        mockGrpcChildren.mockImplementation((node: { type: string }) => node.type === 'grpcReference'
            ? [child('file', 'Greeter.cs', NodeIdService.generateFileId('/ws/Web/obj/Greeter.cs'))] : undefined);
        await expand(ids.solution, nodes);
        expect(names(find(nodes, grpcId)?.children)).toEqual(['Greeter.cs']);
    });

    it('an unloaded project does not open', async () => {
        mockIsUnloaded.mockReturnValue(true);
        const nodes = tree();
        const { update } = await expand(ids.project, nodes);
        expect(update).not.toHaveBeenCalled();
        expect(find(nodes, ids.project)?.expanded).toBe(false);
    });

    it('an unavailable project (its file is missing) does not open', async () => {
        const nodes = tree();
        (find(nodes, ids.project) as { isUnavailable?: boolean }).isUnavailable = true;
        const { update } = await expand(ids.project, nodes);
        expect(update).not.toHaveBeenCalled();
        expect(find(nodes, ids.project)?.expanded).toBe(false);
    });

    it('does nothing without a loaded solution', async () => {
        mockGetActiveSolution.mockReturnValue(undefined);
        const { update } = await expand(ids.project, tree());
        expect(update).not.toHaveBeenCalled();
    });

    it('a project that fails to load stops showing as loading', async () => {
        project.getRootChildren.mockRejectedValueOnce(new Error('bad project file'));
        const nodes = tree();
        const { update } = await expand(ids.project, nodes);
        const web = find(nodes, ids.project)!;
        expect(web.isLoading).toBe(false);
        expect(web.expanded).toBe(false);
        expect(update).toHaveBeenCalledTimes(2);
    });

    it('a project or folder not in the solution opens without children', async () => {
        const other = NodeIdService.generateProjectId('/ws/Other/Other.csproj');
        const nodes: ProjectNode[] = [{ type: 'project', name: 'Other', nodeId: other, expanded: false } as ProjectNode];
        await expand(other, nodes);
        expect(nodes[0].expanded).toBe(true);
        expect(nodes[0].children).toEqual([]);
    });
});

describe('closing a node', () => {
    it('closes the node, keeps its children for reopening and forgets it was open', async () => {
        const nodes = tree();
        const web = find(nodes, ids.project)!;
        web.expanded = true;
        web.children = [{ type: 'file', name: 'Program.cs', nodeId: ids.program } as ProjectNode];
        const context = makeContext([ids.solution, ids.project]);
        const update = vi.fn(async () => undefined);

        await SolutionExpansionService.handleCollapseNode(ids.project, nodes, update, context as never);

        expect(web.expanded).toBe(false);
        expect(names(web.children)).toEqual(['Program.cs']);
        expect(context.saved()).toEqual([ids.solution]);
        expect(update).toHaveBeenCalledTimes(1);
    });

    it('closing a node that was not remembered as open leaves the saved state alone', async () => {
        const context = makeContext([ids.solution]);
        await SolutionExpansionService.handleCollapseNode(ids.pages, tree(), async () => undefined, context as never);
        expect(context.workspaceState.update).not.toHaveBeenCalled();
    });

    it('does nothing without a loaded solution or with a broken id', async () => {
        const context = makeContext([ids.project]);
        mockGetActiveSolution.mockReturnValueOnce(undefined);
        await SolutionExpansionService.handleCollapseNode(ids.project, tree(), async () => undefined, context as never);
        await SolutionExpansionService.handleCollapseNode('not-an-id' as NodeIdString, tree(), async () => undefined, context as never);
        expect(context.saved()).toEqual([ids.project]);
    });
});

describe('Collapse All', () => {
    it('closes every node but the solution and remembers only the solution as open', () => {
        const nodes = tree();
        nodes[0].children![0].expanded = true;
        nodes[0].children![1].expanded = true;
        const context = makeContext([ids.solution, ids.project, ids.solutionFolder]);
        SolutionExpansionService.collapseAll(nodes, context as never);
        expect(nodes[0].expanded).toBe(true);
        expect(nodes[0].children!.map(n => n.expanded)).toEqual([false, false]);
        expect(context.saved()).toEqual([ids.solution]);
    });
});

describe('open rows remembered below a node expanded by hand', () => {
    // A solution opened expanded the first time shows its projects closed; the folders remembered open in one (from an earlier
    // solution file of the same projects, a .slnx next to a .sln) open with their contents when the project is expanded
    it('a remembered open folder and its open subfolder come with their contents, not as empty open rows', async () => {
        const nodes = tree();
        const context = makeContext([ids.solution, ids.pages, ids.shared]);
        await SolutionExpansionService.handleExpandNode(ids.project, nodes, async () => undefined, context as never);
        expect(find(nodes, ids.pages)?.expanded).toBe(true);
        expect(names(find(nodes, ids.pages)?.children)).toEqual(['Shared', 'Index.cshtml']);
        expect(find(nodes, ids.shared)?.expanded).toBe(true);
        expect(names(find(nodes, ids.shared)?.children)).toEqual(['_Layout.cshtml']);
    });

    it('folders not remembered open stay closed and are not read', async () => {
        const nodes = tree();
        await SolutionExpansionService.handleExpandNode(ids.project, nodes, async () => undefined, makeContext([ids.solution]) as never);
        expect(!!find(nodes, ids.pages)?.expanded).toBe(false);
        expect(project.getFolderChildren).not.toHaveBeenCalled();
    });
});

describe('restoring the open nodes after a reload', () => {
    it('reopens a project with its Dependencies and their categories', async () => {
        const nodes = tree();
        const context = makeContext([ids.solution, ids.project, ids.dependencies, ids.packages]);
        await SolutionExpansionService.restoreExpansionStates(nodes, context as never);
        expect(names(find(nodes, ids.dependencies)?.children)).toEqual(['Packages']);
        expect(find(nodes, ids.packages)?.expanded).toBe(true);
        expect(names(find(nodes, ids.packages)?.children)).toEqual(['Serilog']);
        expect(project.createFolderWatcher).toHaveBeenCalledWith('/ws/Web');
    });

    it('reopens analyzers, packages and gRPC nodes with what the restore reports', async () => {
        const nodes = tree();
        mockAnalyzerChildren.mockImplementation(async (node: { type: string }) => node.type === 'project'
            ? [child('analyzer', 'Roslynator', NodeIdService.generateAnalyzerId(projectPath, 'Roslynator'))] : undefined);
        await SolutionExpansionService.restoreExpansionStates(nodes, makeContext([ids.project]) as never);
        expect(names(find(nodes, ids.project)?.children)).toEqual(['Roslynator']);
    });

    it('forgets ids saved by old versions that cannot be read any more', async () => {
        const context = makeContext(['project:/ws/Web/Web.csproj' as NodeIdString, ids.project]);
        await SolutionExpansionService.restoreExpansionStates(tree(), context as never);
        expect(context.saved()).toEqual([ids.project]);
    });

    it('a project whose contents fail to load stays without children', async () => {
        project.getRootChildren.mockRejectedValueOnce(new Error('bad project file'));
        const nodes = tree();
        await SolutionExpansionService.restoreExpansionStates(nodes, makeContext([ids.project]) as never);
        expect(find(nodes, ids.project)?.expanded).toBe(true);
        expect(find(nodes, ids.project)?.children).toBeUndefined();
    });

    it('a dependency category that fails to load stays without children', async () => {
        project.getDependenciesByCategory.mockImplementation(() => { throw new Error('bad assets file'); });
        const nodes = tree();
        await SolutionExpansionService.restoreExpansionStates(nodes, makeContext([ids.project, ids.dependencies, ids.packages]) as never);
        expect(find(nodes, ids.packages)?.expanded).toBe(true);
        expect(find(nodes, ids.packages)?.children).toBeUndefined();
    });

    it('Dependencies of a project that left the solution stay closed', async () => {
        const goneProject = '/ws/Gone/Gone.csproj';
        const goneDeps = NodeIdService.generateDependenciesId(goneProject);
        const goneCategory = NodeIdService.generateDependencyCategoryId(goneProject, 'packages');
        const nodes: ProjectNode[] = [
            { type: 'dependencies', name: 'Dependencies', nodeId: goneDeps, expanded: false } as ProjectNode,
            { type: 'dependencyCategory', name: 'Packages', nodeId: goneCategory, expanded: false } as ProjectNode,
        ];
        await SolutionExpansionService.restoreExpansionStates(nodes, makeContext([goneDeps, goneCategory]) as never);
        expect(nodes.map(n => n.children)).toEqual([undefined, undefined]);
    });

    it('does not load anything without a loaded solution', async () => {
        mockGetActiveSolution.mockReturnValue(undefined);
        const nodes = tree();
        await SolutionExpansionService.restoreExpansionStates(nodes, makeContext([ids.project]) as never);
        // The open rows are the solution's: without one there are none to restore
        expect(find(nodes, ids.project)?.expanded).toBeFalsy();
        expect(project.getRootChildren).not.toHaveBeenCalled();
    });
});

describe('Sync with Active Document loads what it opens', () => {
    it('loads the project and folders down to the file with the real project contents', async () => {
        const nodes = tree();
        const context = makeContext();
        const found = await SolutionExpansionService.revealPath('/ws/Web/Pages/Shared/_Layout.cshtml', nodes, context as never);
        expect(found).toBe(ids.layout);
        expect(project.createFolderWatcher).toHaveBeenCalledWith('/ws/Web');
        expect(project.createFolderWatcher).toHaveBeenCalledWith(sharedPath);
        expect(context.saved()).toEqual(expect.arrayContaining([ids.project, ids.pages, ids.shared]));
    });

    it('finds nothing in a project that left the solution', async () => {
        mockGetActiveSolution.mockReturnValue({ getProject: () => undefined });
        expect(await SolutionExpansionService.revealPath('/ws/Web/Program.cs', tree(), makeContext() as never)).toBeUndefined();
    });
});

describe('a tree rebuilt while a node loads its children', () => {
    it('keeps that node open: it is remembered open before its children load (check-emit-generated: Analyzers closed again on Linux CI)', async () => {
        const context = makeContext([ids.solution]);
        const nodes = tree();
        await SolutionExpansionService.handleExpandNode(ids.project, nodes, async () => undefined, context as never);
        // Dependencies' children come slowly (the analyzers ask MSBuild); meanwhile a file change rebuilds the tree from the open rows
        let release: (() => void) | undefined;
        mockAnalyzerChildren.mockImplementationOnce(() => new Promise(resolve => { release = () => resolve(undefined); }));
        const opening = SolutionExpansionService.handleExpandNode(ids.dependencies, nodes, async () => undefined, context as never);
        await vi.waitFor(() => expect(release).toBeDefined());
        const rebuilt = tree();
        await SolutionExpansionService.restoreExpansionStates(rebuilt, context as never);
        release!();
        await opening;

        expect(find(rebuilt, ids.dependencies)?.expanded).toBe(true);
        expect(names(find(rebuilt, ids.dependencies)?.children)).toEqual(['Packages']);
    });
});
