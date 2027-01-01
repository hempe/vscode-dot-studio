// Rows opened or closed while the tree is rebuilt (a file change, a reset by git) keep what the user did: the rebuild read the open rows
// before they changed, then showed its tree (chain S-namespaces.6, Linux CI 53159071402: Collapse All, src and Shop.Core opened during a
// rebuild, the rebuilt tree showed them closed again and the next click found no row)
import { describe, expect, it, vi } from "vitest";

import { expansionStateKey, SolutionExpansionService } from '../../../../services/solution/solutionExpansionService';
import { NodeIdService } from '../../../../services/solution/nodeIdService';
import { ProjectNode } from '../../../../types';
import { NodeIdString } from '../../../../types/nodeId';

vi.mock('vscode', () => ({}));
vi.mock('../../../../services/diagnostics/analyzerNodes', () => ({ analyzerChildren: async () => undefined }));
vi.mock('../../../../services/nuget/packageNodes', () => ({ packageChildren: () => undefined }));
vi.mock('../../../../services/grpc/grpcNodes', () => ({ grpcChildren: () => undefined }));

const hooks = vi.hoisted(() => ({ whileLoading: undefined as undefined | (() => void) }));

vi.mock('../../../../services/solution/solutionService', async () => {
    const { NodeIdService: Ids } = await vi.importActual<typeof import('../../../../services/solution/nodeIdService')>('../../../../services/solution/nodeIdService');
    const child = (type: string, name: string, nodeId: string, hasChildren = false) => ({ type, name, nodeId, hasChildren });
    const project = (projectPath: string) => ({
        getRootChildren: async () => {
            // the user acts while the rebuild loads a project's children
            const act = hooks.whileLoading;
            hooks.whileLoading = undefined;
            act?.();
            const dir = projectPath.replace(/\/[^/]+$/, '');
            return [child('folder', 'Orders', Ids.generateFolderId(`${dir}/Orders`, projectPath), true), child('file', 'Program.cs', Ids.generateFileId(`${dir}/Program.cs`, projectPath))];
        },
        getFolderChildren: async (folder: string) => [child('file', 'Order.cs', Ids.generateFileId(`${folder}/Order.cs`, projectPath))],
        createFolderWatcher: () => undefined,
    });
    return { SolutionService: { getActiveSolution: () => ({ solutionPath: '/ws/S.sln', getProject: (p: string) => project(p) }) } };
});

const solutionId = NodeIdService.generateSolutionId('/ws/S.sln');
const coreId = NodeIdService.generateProjectId('/ws/src/Core/Core.csproj');
const webId = NodeIdService.generateProjectId('/ws/src/Web/Web.csproj');
const ordersId = NodeIdService.generateFolderId('/ws/src/Core/Orders', '/ws/src/Core/Core.csproj');

/** A workspace state in memory, with the open rows of /ws/S.sln */
function memento(open: NodeIdString[]) {
    const values = new Map<string, unknown>([['solutionTreeExpandedBySolution', { [expansionStateKey('/ws/S.sln')]: open }]]);
    return { workspaceState: { get: (key: string) => values.get(key), update: (key: string, value: unknown) => { values.set(key, value); return Promise.resolve(); }, keys: () => [...values.keys()] } } as any;
}

const rebuiltTree = (): ProjectNode[] => [{ type: 'solution', name: 'S', nodeId: solutionId, expanded: false, children: [
    { type: 'project', name: 'Core', nodeId: coreId, expanded: false, hasChildren: true },
    { type: 'project', name: 'Web', nodeId: webId, expanded: false, hasChildren: true },
] }];
const find = (nodes: ProjectNode[], id: string): ProjectNode | undefined => {
    for (const node of nodes) {
        const found = node.nodeId === id ? node : find(node.children ?? [], id);
        if (found) { return found; }
    }
    return undefined;
};

describe('the rebuilt tree follows rows opened or closed while it was rebuilt', () => {
    it('rows opened during the rebuild are open in the tree it shows, with their children', async () => {
        const context = memento([solutionId, webId]);
        // Core and its Orders folder opened by the user while the rebuild loads Web (what restore read had only the solution and Web)
        hooks.whileLoading = () => SolutionExpansionService.saveExpansionState(new Set([solutionId, webId, coreId, ordersId]), context);
        const tree = rebuiltTree();

        const applied = await SolutionExpansionService.restoreExpansionStates(tree, context);
        await SolutionExpansionService.followChangesSince(applied, tree, context);

        expect(find(tree, coreId)?.expanded).toBe(true);
        expect(find(tree, ordersId)?.expanded).toBe(true);
        expect(find(tree, ordersId)?.children?.map(c => c.name)).toEqual(['Order.cs']);
        expect(find(tree, webId)?.expanded).toBe(true);
    });

    it('rows closed during the rebuild (Collapse All) are closed in the tree it shows', async () => {
        const context = memento([solutionId, webId, coreId]);
        hooks.whileLoading = () => SolutionExpansionService.saveExpansionState(new Set([solutionId]), context);
        const tree = rebuiltTree();

        const applied = await SolutionExpansionService.restoreExpansionStates(tree, context);
        await SolutionExpansionService.followChangesSince(applied, tree, context);

        expect(find(tree, solutionId)?.expanded).toBe(true);
        expect(find(tree, coreId)?.expanded).toBe(false);
        expect(find(tree, webId)?.expanded).toBe(false);
    });

    it('nothing changed meanwhile: the tree is as restored', async () => {
        const context = memento([solutionId, coreId]);
        const tree = rebuiltTree();

        const applied = await SolutionExpansionService.restoreExpansionStates(tree, context);
        await SolutionExpansionService.followChangesSince(applied, tree, context);

        expect(find(tree, coreId)?.expanded).toBe(true);
        expect(find(tree, webId)?.expanded).toBe(false);
    });
});
