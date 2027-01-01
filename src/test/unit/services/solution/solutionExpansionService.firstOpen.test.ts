// Visual Studio shows a solution opened for the first time expanded: the solution row open with its projects and solution folders
// listed, each of them closed. A solution shown before keeps the rows as they were left, also a solution row closed on purpose.
// The open rows are remembered per solution (Visual Studio's .suo): another solution in the same workspace has its own.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { expansionStateKey, SolutionExpansionService } from '../../../../services/solution/solutionExpansionService';
import { NodeIdService } from '../../../../services/solution/nodeIdService';
import { NodeIdString } from '../../../../types/nodeId';
import { ProjectNode } from '../../../../types';
import { UnloadedProjects } from '../../../../services/solution/unloadedProjects';

vi.mock('vscode', () => ({}));
vi.mock('../../../../services/diagnostics/analyzerNodes', () => ({ analyzerChildren: async () => undefined }));
vi.mock('../../../../services/nuget/packageNodes', () => ({ packageChildren: () => undefined }));
vi.mock('../../../../services/grpc/grpcNodes', () => ({ grpcChildren: () => undefined }));
/** The solution open now (Open Solution... changes it) */
const active = vi.hoisted(() => ({ path: '/ws/App.sln' }));
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: {
        getActiveSolution: () => ({
            solutionPath: active.path,
            getProject: () => ({ getRootChildren: async () => [], createFolderWatcher: () => undefined }),
        }),
    },
}));

const solutionPath = '/ws/App.sln';
const solutionId = NodeIdService.generateSolutionId(solutionPath);
const projectId = NodeIdService.generateProjectId('/ws/Web/Web.csproj');
const folderId = NodeIdService.generateSolutionFolderId('src', solutionPath, '{6F1E2D3C-0000-4000-8000-000000000001}');

/** A workspaceState with its keys apart, as VS Code's */
const memento = (values: Record<string, unknown> = {}) => {
    const store = new Map(Object.entries(values));
    return {
        store,
        get: <T>(key: string, fallback?: T) => (store.has(key) ? store.get(key) : fallback) as T,
        update: vi.fn(async (key: string, value: unknown) => { store.set(key, value); }),
        keys: () => [...store.keys()],
    };
};
const contextOf = (state: ReturnType<typeof memento>) => ({ workspaceState: state }) as never;

/** The tree as SolutionTreeService builds it: the solution row with its top level, nothing marked open */
const tree = (id: NodeIdString = solutionId): ProjectNode[] => [{
    type: 'solution', name: 'App', nodeId: id,
    children: [
        { type: 'solutionFolder', name: 'src', nodeId: folderId, hasChildren: true },
        { type: 'project', name: 'Web', nodeId: projectId, hasChildren: true },
    ],
} as ProjectNode];

beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    active.path = solutionPath;
});

/** The open rows stored for a solution or filter file */
const storedFor = (state: ReturnType<typeof memento>, file: string) =>
    (state.store.get('solutionTreeExpandedBySolution') as Record<string, NodeIdString[]> | undefined)?.[expansionStateKey(file)];

describe('a solution shown for the first time', () => {

    it('opens with the solution row expanded and its projects and solution folders closed, and remembers that', async () => {
        const state = memento();
        const nodes = tree();
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        expect(nodes[0].expanded).toBe(true);
        expect(nodes[0].children!.map(n => !!n.expanded)).toEqual([false, false]);
        expect(SolutionExpansionService.getExpansionState(contextOf(state))).toEqual(new Set([solutionId]));
    });

    it('a solution whose row was closed on purpose stays closed', async () => {
        const state = memento();
        await SolutionExpansionService.restoreExpansionStates(tree(), contextOf(state));
        // The user collapses the solution row
        await SolutionExpansionService.handleCollapseNode(solutionId, tree(), async () => undefined, contextOf(state));
        const nodes = tree();
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        expect(!!nodes[0].expanded).toBe(false);
    });

    it('a solution shown before keeps its open rows', async () => {
        const state = memento();
        await SolutionExpansionService.restoreExpansionStates(tree(), contextOf(state));
        SolutionExpansionService.saveExpansionState(new Set([solutionId, projectId]), contextOf(state));
        const nodes = tree();
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        expect(nodes[0].expanded).toBe(true);
        expect(nodes[0].children!.map(n => !!n.expanded)).toEqual([false, true]);
    });

    it('another solution opened in the same window later also opens expanded (Open Solution..., New Project, a temporary solution)', async () => {
        const state = memento();
        await SolutionExpansionService.restoreExpansionStates(tree(), contextOf(state));
        await SolutionExpansionService.handleCollapseNode(solutionId, tree(), async () => undefined, contextOf(state));
        active.path = '/ws/Other/Other.slnx';
        const otherId = NodeIdService.generateSolutionId(active.path);
        const nodes = tree(otherId);
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        expect(nodes[0].expanded).toBe(true);
        // The first one stays as the user left it
        active.path = solutionPath;
        const first = tree();
        await SolutionExpansionService.restoreExpansionStates(first, contextOf(state));
        expect(!!first[0].expanded).toBe(false);
    });

    it('a workspace from an older version (open rows remembered, no record of shown solutions) keeps its rows as they were', async () => {
        const state = memento({ solutionTreeExpanded: [projectId] });
        const nodes = tree();
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        expect(!!nodes[0].expanded).toBe(false);
        expect(nodes[0].children!.map(n => !!n.expanded)).toEqual([false, true]);
    });

    it('opening the row the tree already shows open is harmless (a check that expands the solution row itself)', async () => {
        const state = memento();
        const nodes = tree();
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        await SolutionExpansionService.handleExpandNode(solutionId, nodes, async () => undefined, contextOf(state));
        expect(nodes[0].expanded).toBe(true);
        expect(SolutionExpansionService.getExpansionState(contextOf(state))).toEqual(new Set([solutionId]));
    });
});

describe('a renamed solution file', () => {
    const renamedPath = '/ws/Shop.sln';
    const renamedId = NodeIdService.generateSolutionId(renamedPath);

    it('keeps its solution row closed when it was closed', async () => {
        const state = memento();
        await SolutionExpansionService.restoreExpansionStates(tree(), contextOf(state));
        await SolutionExpansionService.handleCollapseNode(solutionId, tree(), async () => undefined, contextOf(state));
        SolutionExpansionService.initialize(state as never);
        await SolutionExpansionService.solutionRenamed(solutionPath, renamedPath);
        active.path = renamedPath;
        const nodes = tree(renamedId);
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        expect(!!nodes[0].expanded).toBe(false);
    });

    it('keeps its solution row open when it was open', async () => {
        const state = memento();
        SolutionExpansionService.saveExpansionState(new Set([solutionId, projectId]), contextOf(state));
        SolutionExpansionService.initialize(state as never);
        await SolutionExpansionService.solutionRenamed(solutionPath, renamedPath);
        active.path = renamedPath;
        const nodes = tree(renamedId);
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        expect(nodes[0].expanded).toBe(true);
        expect(nodes[0].children!.map(n => !!n.expanded)).toEqual([false, true]);
        expect(SolutionExpansionService.getExpansionState(contextOf(state)).has(solutionId)).toBe(false);
    });
});

describe('the open rows of each solution', () => {
    const corePath = '/ws/Core.slnx';
    const coreId = NodeIdService.generateSolutionId(corePath);

    it('a second solution of the workspace opens with its own rows, not the rows open in the first one', async () => {
        const state = memento();
        await SolutionExpansionService.restoreExpansionStates(tree(), contextOf(state));
        await SolutionExpansionService.handleExpandNode(projectId, tree(), async () => undefined, contextOf(state));
        active.path = corePath;
        const nodes = tree(coreId);
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        // Web is in both solutions: open in App, closed in Core, which is shown for the first time
        expect(nodes[0].expanded).toBe(true);
        expect(nodes[0].children!.map(n => !!n.expanded)).toEqual([false, false]);
        expect(SolutionExpansionService.getExpansionState(contextOf(state))).toEqual(new Set([coreId]));
        // Back in App: its rows as they were left
        active.path = solutionPath;
        const app = tree();
        await SolutionExpansionService.restoreExpansionStates(app, contextOf(state));
        expect(app[0].children!.map(n => !!n.expanded)).toEqual([false, true]);
    });

    it('a solution filter has its own rows, apart from its solution, and opens expanded the first time', async () => {
        const state = memento();
        SolutionExpansionService.saveExpansionState(new Set([projectId]), contextOf(state));
        vi.spyOn(UnloadedProjects, 'activeFilter').mockReturnValue({ filterPath: '/ws/App.Web.slnf', filterProjects: [], hash: '' });
        const nodes = tree();
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        expect(nodes[0].expanded).toBe(true);
        expect(nodes[0].children!.map(n => !!n.expanded)).toEqual([false, false]);
        expect(storedFor(state, '/ws/App.Web.slnf')).toEqual([solutionId]);
        expect(storedFor(state, solutionPath)).toEqual([projectId]);
    });

    it('where the file system ignores case, the same solution under another case has the same rows', async () => {
        vi.spyOn(process, 'platform', 'get').mockReturnValue('win32');
        const state = memento();
        active.path = 'C:\\ws\\App.sln';
        SolutionExpansionService.saveExpansionState(new Set([projectId]), contextOf(state));
        active.path = 'c:\\WS\\app.SLN';
        expect(SolutionExpansionService.getExpansionState(contextOf(state))).toEqual(new Set([projectId]));
    });

    it('a renamed solution file keeps the rows of its solution filters too (its solution row changes id)', async () => {
        const state = memento();
        vi.spyOn(UnloadedProjects, 'activeFilter').mockReturnValue({ filterPath: '/ws/App.Web.slnf', filterProjects: [], hash: '' });
        SolutionExpansionService.saveExpansionState(new Set([solutionId, projectId]), contextOf(state));
        SolutionExpansionService.initialize(state as never);
        const renamedPath = '/ws/Shop.sln';
        await SolutionExpansionService.solutionRenamed(solutionPath, renamedPath);
        expect(storedFor(state, '/ws/App.Web.slnf')).toEqual([NodeIdService.generateSolutionId(renamedPath), projectId]);
    });

    it('without an open solution nothing is read or stored', () => {
        const state = memento();
        active.path = '';
        SolutionExpansionService.saveExpansionState(new Set([projectId]), contextOf(state));
        expect(SolutionExpansionService.getExpansionState(contextOf(state))).toEqual(new Set());
        expect(state.update).not.toHaveBeenCalled();
    });
});

describe('a workspace from before 2.0 (one set of open rows for all its solutions)', () => {
    it('gives its open rows to the solution open when it is first read, and keeps the old key (an older version reads it)', async () => {
        const state = memento({ solutionTreeExpanded: [solutionId, projectId], solutionTreeShown: [solutionId] });
        const nodes = tree();
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        expect(nodes[0].expanded).toBe(true);
        expect(nodes[0].children!.map(n => !!n.expanded)).toEqual([false, true]);
        expect(storedFor(state, solutionPath)).toEqual([solutionId, projectId]);
        expect(state.store.get('solutionTreeExpanded')).toEqual([solutionId, projectId]);
    });

    it('a solution row closed on purpose stays closed', async () => {
        const state = memento({ solutionTreeExpanded: [], solutionTreeShown: [solutionId] });
        const nodes = tree();
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        expect(!!nodes[0].expanded).toBe(false);
    });

    it('a solution the old version never showed opens expanded', async () => {
        const otherId = NodeIdService.generateSolutionId('/ws/Other.sln');
        const state = memento({ solutionTreeExpanded: [projectId], solutionTreeShown: [otherId] });
        const nodes = tree();
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        expect(nodes[0].expanded).toBe(true);
    });

    it('the next solution opened after the move opens as shown for the first time', async () => {
        const state = memento({ solutionTreeExpanded: [solutionId, projectId], solutionTreeShown: [solutionId] });
        await SolutionExpansionService.restoreExpansionStates(tree(), contextOf(state));
        active.path = '/ws/Core.slnx';
        const coreId = NodeIdService.generateSolutionId(active.path);
        const nodes = tree(coreId);
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        expect(nodes[0].expanded).toBe(true);
        expect(nodes[0].children!.map(n => !!n.expanded)).toEqual([false, false]);
    });
});

describe('going back to a version before 2.0 (it reads the one set of open rows)', () => {
    const legacy = (state: ReturnType<typeof memento>) => state.store.get('solutionTreeExpanded');

    it('the old key holds the open rows of the solution open now, changed with them', async () => {
        const state = memento();
        await SolutionExpansionService.restoreExpansionStates(tree(), contextOf(state));
        expect(legacy(state)).toEqual([solutionId]);
        await SolutionExpansionService.handleExpandNode(projectId, tree(), async () => undefined, contextOf(state));
        expect(legacy(state)).toEqual([solutionId, projectId]);
        await SolutionExpansionService.handleCollapseNode(projectId, tree(), async () => undefined, contextOf(state));
        expect(legacy(state)).toEqual([solutionId]);
    });

    it('follows the solution that is open: another one writes its own rows there, and the first one its rows again', async () => {
        const state = memento();
        await SolutionExpansionService.restoreExpansionStates(tree(), contextOf(state));
        await SolutionExpansionService.handleExpandNode(projectId, tree(), async () => undefined, contextOf(state));
        active.path = '/ws/Core.slnx';
        const coreId = NodeIdService.generateSolutionId(active.path);
        await SolutionExpansionService.restoreExpansionStates(tree(coreId), contextOf(state));
        expect(legacy(state)).toEqual([coreId]);
        active.path = solutionPath;
        await SolutionExpansionService.restoreExpansionStates(tree(), contextOf(state));
        expect(legacy(state)).toEqual([solutionId, projectId]);
    });

    it('the old key, kept up to date, is not taken for a solution shown the first time', async () => {
        const state = memento();
        await SolutionExpansionService.restoreExpansionStates(tree(), contextOf(state));
        await SolutionExpansionService.handleExpandNode(projectId, tree(), async () => undefined, contextOf(state));
        active.path = '/ws/Core.slnx';
        const nodes = tree(NodeIdService.generateSolutionId(active.path));
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        expect(nodes[0].children!.map(n => !!n.expanded)).toEqual([false, false]);
    });

    it('a renamed solution file: the old key names its new solution row', async () => {
        const state = memento();
        await SolutionExpansionService.restoreExpansionStates(tree(), contextOf(state));
        SolutionExpansionService.initialize(state as never);
        await SolutionExpansionService.solutionRenamed(solutionPath, '/ws/Shop.sln');
        expect(legacy(state)).toEqual([NodeIdService.generateSolutionId('/ws/Shop.sln')]);
    });
});
