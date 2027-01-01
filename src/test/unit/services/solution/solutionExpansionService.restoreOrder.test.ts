// Open folders come back with their children after the tree is rebuilt (the roadmap's "open rows without children")
import { describe, expect, it, vi } from "vitest";

import { expansionStateKey, SolutionExpansionService } from '../../../../services/solution/solutionExpansionService';
import { NodeIdService } from '../../../../services/solution/nodeIdService';
import { ProjectNode } from '../../../../types';

vi.mock('vscode', () => ({}));
vi.mock('../../../../services/diagnostics/analyzerNodes', () => ({ analyzerChildren: async () => undefined }));
vi.mock('../../../../services/nuget/packageNodes', () => ({ packageChildren: () => undefined }));
vi.mock('../../../../services/grpc/grpcNodes', () => ({ grpcChildren: () => undefined }));

const projectPath = '/ws/src/Web/Web.csproj';
const wwwroot = '/ws/src/Web/wwwroot';
const css = '/ws/src/Web/wwwroot/css';
const projectId = NodeIdService.generateProjectId(projectPath);
const wwwrootId = NodeIdService.generateFolderId(wwwroot, projectPath);
const cssId = NodeIdService.generateFolderId(css, projectPath);

vi.mock('../../../../services/solution/solutionService', async () => {
    const child = (type: string, name: string, nodeId: string, hasChildren = false) => ({ type, name, nodeId, hasChildren });
    const { NodeIdService: Ids } = await vi.importActual<typeof import('../../../../services/solution/nodeIdService')>('../../../../services/solution/nodeIdService');
    const project = {
        getRootChildren: async () => [child('folder', 'wwwroot', Ids.generateFolderId('/ws/src/Web/wwwroot', '/ws/src/Web/Web.csproj'), true), child('file', 'Program.cs', Ids.generateFileId('/ws/src/Web/Program.cs', '/ws/src/Web/Web.csproj'))],
        getFolderChildren: async (folder: string) => folder === '/ws/src/Web/wwwroot'
            ? [child('folder', 'css', Ids.generateFolderId('/ws/src/Web/wwwroot/css', '/ws/src/Web/Web.csproj'), true), child('file', 'site.js', Ids.generateFileId('/ws/src/Web/wwwroot/site.js', '/ws/src/Web/Web.csproj'))]
            : [child('file', 'site.css', Ids.generateFileId('/ws/src/Web/wwwroot/css/site.css', '/ws/src/Web/Web.csproj'))],
        createFolderWatcher: (folder: string) => { (globalThis as any).watchedFolders.push(folder); },
    };
    return { SolutionService: { getActiveSolution: () => ({ solutionPath: '/ws/S.sln', getProject: () => project }) } };
});

(globalThis as any).watchedFolders = [] as string[];

const names = (nodes: ProjectNode[] | undefined): string[] => (nodes ?? []).map(n => n.name);
const find = (nodes: ProjectNode[], id: string): ProjectNode | undefined => {
    for (const node of nodes) {
        const found = node.nodeId === id ? node : find(node.children ?? [], id);
        if (found) { return found; }
    }
    return undefined;
};

describe('restoreExpansionStates: parents before their children', () => {
    it('a project (its .csproj path is longer than its folders\' paths) loads before the open folders in it', async () => {
        const context = { workspaceState: { get: () => ({ [expansionStateKey('/ws/S.sln')]: [wwwrootId, cssId, projectId] }), update: () => Promise.resolve() } } as any;
        const tree: ProjectNode[] = [{ type: 'solution', name: 'S', nodeId: NodeIdService.generateSolutionId('/ws/S.sln'), expanded: true,
            children: [{ type: 'project', name: 'Web', nodeId: projectId, expanded: false }] }];

        await SolutionExpansionService.restoreExpansionStates(tree, context);

        const web = find(tree, wwwrootId);
        expect(web?.expanded).toBe(true);
        expect(names(web?.children)).toEqual(['css', 'site.js']);
        expect(find(tree, cssId)?.expanded).toBe(true);
        expect(names(find(tree, cssId)?.children)).toEqual(['site.css']);
    });

    it('an open folder that comes back gets the watcher that expanding it by hand gives (files made in it later show)', async () => {
        (globalThis as any).watchedFolders = [];
        const context = { workspaceState: { get: () => ({ [expansionStateKey('/ws/S.sln')]: [projectId, wwwrootId, cssId] }), update: () => Promise.resolve() } } as any;
        const tree: ProjectNode[] = [{ type: 'solution', name: 'S', nodeId: NodeIdService.generateSolutionId('/ws/S.sln'), expanded: true,
            children: [{ type: 'project', name: 'Web', nodeId: projectId, expanded: false }] }];

        await SolutionExpansionService.restoreExpansionStates(tree, context);

        expect((globalThis as any).watchedFolders).toEqual(expect.arrayContaining(['/ws/src/Web', wwwroot, css]));
    });
});
