// Visual Studio shows a solution opened for the first time expanded: the solution row open with its projects and solution folders
// listed, each of them closed. A solution shown before keeps the rows as they were left, also a solution row closed on purpose.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SolutionExpansionService } from '../../../../services/solution/solutionExpansionService';
import { NodeIdService } from '../../../../services/solution/nodeIdService';
import { NodeIdString } from '../../../../types/nodeId';
import { ProjectNode } from '../../../../types';

vi.mock('vscode', () => ({}));
vi.mock('../../../../services/diagnostics/analyzerNodes', () => ({ analyzerChildren: async () => undefined }));
vi.mock('../../../../services/nuget/packageNodes', () => ({ packageChildren: () => undefined }));
vi.mock('../../../../services/grpc/grpcNodes', () => ({ grpcChildren: () => undefined }));
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: { getActiveSolution: () => ({ getProject: () => ({ getRootChildren: async () => [], createFolderWatcher: () => undefined }) }) },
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

describe('a solution shown for the first time', () => {
    beforeEach(() => vi.clearAllMocks());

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
        state.store.set('solutionTreeExpanded', [solutionId, projectId]);
        const nodes = tree();
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        expect(nodes[0].expanded).toBe(true);
        expect(nodes[0].children!.map(n => !!n.expanded)).toEqual([false, true]);
    });

    it('another solution opened in the same window later also opens expanded (Open Solution..., New Project, a temporary solution)', async () => {
        const state = memento();
        await SolutionExpansionService.restoreExpansionStates(tree(), contextOf(state));
        await SolutionExpansionService.handleCollapseNode(solutionId, tree(), async () => undefined, contextOf(state));
        const otherId = NodeIdService.generateSolutionId('/ws/Other/Other.slnx');
        const nodes = tree(otherId);
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        expect(nodes[0].expanded).toBe(true);
        // The first one stays as the user left it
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
        const nodes = tree(renamedId);
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        expect(!!nodes[0].expanded).toBe(false);
    });

    it('keeps its solution row open when it was open', async () => {
        const state = memento({ solutionTreeExpanded: [solutionId, projectId], solutionTreeShown: [solutionId] });
        SolutionExpansionService.initialize(state as never);
        await SolutionExpansionService.solutionRenamed(solutionPath, renamedPath);
        const nodes = tree(renamedId);
        await SolutionExpansionService.restoreExpansionStates(nodes, contextOf(state));
        expect(nodes[0].expanded).toBe(true);
        expect(nodes[0].children!.map(n => !!n.expanded)).toEqual([false, true]);
        expect(SolutionExpansionService.getExpansionState(contextOf(state)).has(solutionId)).toBe(false);
    });
});
