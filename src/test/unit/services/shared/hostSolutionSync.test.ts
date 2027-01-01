// The host (vscode-roslyn-host) as the C# backend loads the solution the Solution Explorer has open: at the window's first solution too
// (no dotnet.defaultSolution tells it about unloaded projects), without the unloaded projects, once per change
const state = { backend: 'host' as string | undefined, unloaded: new Set<string>(), opened: [] as [string, readonly string[] | undefined][] };
vi.mock('vscode', () => ({ workspace: { workspaceFolders: [], getConfiguration: () => ({ get: () => undefined }) }, window: {}, commands: {} }));
vi.mock('../../../../services/shared/csharpBackend', () => ({ csharpBackendKind: () => state.backend }));
vi.mock('../../../../services/refactoring/csharpServer', () => ({
    openInLanguageServer: async (target: string, projects?: readonly string[]) => { state.opened.push([target, projects]); return true; },
}));
vi.mock('../../../../services/solution/unloadedProjects', () => ({
    UnloadedProjects: { isUnloaded: (_solution: string, project: string) => state.unloaded.has(project), list: () => [...state.unloaded] },
}));

import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as path from 'path';
import { syncHostSolution } from '../../../../services/shared/languageServerSolutionVsCode';

const solution = (solutionPath: string, projects: string[]) => ({ solutionPath, projects: new Map(projects.map(p => [p, {}])) });

describe('syncHostSolution', () => {
    beforeEach(() => { state.backend = 'host'; state.unloaded.clear(); state.opened = []; });

    it('opens the solution, once for the same one', async () => {
        await syncHostSolution(solution('/w/A.slnx', ['/w/a/a.csproj', '/w/b/b.csproj']));
        await syncHostSolution(solution('/w/A.slnx', ['/w/a/a.csproj', '/w/b/b.csproj']));
        expect(state.opened).toEqual([['/w/A.slnx', ['/w/a/a.csproj', '/w/b/b.csproj']]]);
    });

    it('opens only the loaded projects while some are unloaded (as a filter of the host\'s own), and the solution again after the reload', async () => {
        state.unloaded.add('/w/b/b.csproj');
        await syncHostSolution(solution('/w/B.slnx', ['/w/a/a.csproj', '/w/b/b.csproj']));
        expect(state.opened).toEqual([[path.join('/w', '.vs', 'B', 'B.slnf'), ['/w/a/a.csproj']]]);
        state.unloaded.clear();
        await syncHostSolution(solution('/w/B.slnx', ['/w/a/a.csproj', '/w/b/b.csproj']));
        expect(state.opened[1][0]).toBe('/w/B.slnx');
    });

    it('does nothing with a C# extension as the backend, or without a solution', async () => {
        await syncHostSolution(undefined);
        state.backend = 'microsoft';
        await syncHostSolution(solution('/w/C.slnx', ['/w/a/a.csproj']));
        expect(state.opened).toEqual([]);
    });
});

describe('expectedSolutions (what the host waits for with opensWorkspace)', () => {
    it('is the remembered solution, else the ones directly in a workspace folder; none for solutions in subfolders only', async () => {
        const { expectedSolutions } = await import('../../../../services/shared/languageServerSolutionVsCode');
        const list = (folder: string) => folder === '/w' ? ['A.slnx', 'B.sln', 'src', 'x.csproj'] : [];
        expect(expectedSolutions(['/w'], undefined, list)).toEqual([path.join('/w', 'A.slnx'), path.join('/w', 'B.sln')]);
        expect(expectedSolutions(['/empty'], undefined, list)).toEqual([]);
        // a remembered file that is gone counts as none remembered
        expect(expectedSolutions(['/w'], '/gone/Old.slnx', list)).toHaveLength(2);
    });
});
