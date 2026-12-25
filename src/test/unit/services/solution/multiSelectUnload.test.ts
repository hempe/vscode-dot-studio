// Unload Project / Reload Project on several selected projects: all of them at once, as in Visual Studio
vi.mock('vscode', () => ({
    TabInputText: class { },
    window: { showWarningMessage: async () => undefined, showErrorMessage: async () => undefined, tabGroups: { all: [] } },
    workspace: { fs: {}, textDocuments: [] },
    Uri: { file: (p: string) => ({ fsPath: p }) },
    l10n: { t: (message: string) => message },
}));
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: { getActiveSolution: () => ({ solutionPath: '/repo/App.sln', projects: new Map() }) },
}));
const setUnloadedMany = vi.hoisted(() => (vi.fn(async () => undefined)));
const mockUnloaded = new Set<string>();
vi.mock('../../../../services/solution/unloadedProjects', () => ({
    UnloadedProjects: { setUnloadedMany, isUnloaded: (_solution: string, project: string) => mockUnloaded.has(project) },
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

import { handleMultiAction, multiSelectActions } from '../../../../services/solution/actions/multiSelect';
import { NodeIdService } from '../../../../services/solution/nodeIdService';

describe('Unload and Reload on a multi-selection', () => {
    const ids = [NodeIdService.generateProjectId('/repo/A/A.csproj'), NodeIdService.generateProjectId('/repo/B/B.csproj')];
    beforeEach(() => { setUnloadedMany.mockClear(); mockUnloaded.clear(); });

    it('are multi-select actions', () => {
        expect(multiSelectActions).toEqual(expect.arrayContaining(['unloadProject', 'reloadProject']));
    });

    it('unloads every selected project at once', async () => {
        await handleMultiAction('unloadProject', ids);
        expect(setUnloadedMany).toHaveBeenCalledWith('/repo/App.sln', ['/repo/A/A.csproj', '/repo/B/B.csproj'], true);
    });

    it('reloads every selected project at once', async () => {
        mockUnloaded.add('/repo/A/A.csproj').add('/repo/B/B.csproj');
        await handleMultiAction('reloadProject', ids);
        expect(setUnloadedMany).toHaveBeenCalledWith('/repo/App.sln', ['/repo/A/A.csproj', '/repo/B/B.csproj'], false);
    });

    it('Unload acts only on the selected projects that are loaded', async () => {
        mockUnloaded.add('/repo/B/B.csproj');
        await handleMultiAction('unloadProject', ids);
        expect(setUnloadedMany).toHaveBeenCalledWith('/repo/App.sln', ['/repo/A/A.csproj'], true);
    });

    it('Reload acts only on the selected projects that are unloaded', async () => {
        mockUnloaded.add('/repo/B/B.csproj');
        await handleMultiAction('reloadProject', ids);
        expect(setUnloadedMany).toHaveBeenCalledWith('/repo/App.sln', ['/repo/B/B.csproj'], false);
    });
});
