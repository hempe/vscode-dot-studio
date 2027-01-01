// The host (vscode-roslyn-host) as the C# backend loads the solution the Solution Explorer has open: at the window's first solution too
// (no dotnet.defaultSolution tells it about unloaded projects), without the unloaded projects, once per change
const state = { backend: 'host' as string | undefined, unloaded: new Set<string>(), opened: [] as [string, readonly string[] | undefined][] };
vi.mock('vscode', () => ({ workspace: { workspaceFolders: [], getConfiguration: () => ({ get: () => undefined }) }, window: {}, commands: {} }));
const openProjects = vi.fn(async (_projects: readonly string[]) => undefined);
vi.mock('../../../../services/shared/csharpBackend', () => ({ csharpBackendKind: () => state.backend, roslynHostApi: async () => ({ openProjects }) }));
vi.mock('../../../../services/refactoring/csharpServer', () => ({
    openInLanguageServer: async (target: string, projects?: readonly string[]) => { state.opened.push([target, projects]); return true; },
}));
vi.mock('../../../../services/solution/unloadedProjects', () => ({
    UnloadedProjects: { isUnloaded: (_solution: string, project: string) => state.unloaded.has(project), list: () => [...state.unloaded] },
}));

import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { syncHostSolution } from '../../../../services/shared/languageServerSolutionVsCode';

const solution = (solutionPath: string, projects: string[]) => ({ solutionPath, projects: new Map(projects.map(p => [p, {}])) });

describe('syncHostSolution', () => {
    beforeEach(() => { state.backend = 'host'; state.unloaded.clear(); state.opened = []; });

    it('opens the solution, once for the same one', async () => {
        await syncHostSolution(solution('/w/A.slnx', ['/w/a/a.csproj', '/w/b/b.csproj']));
        await syncHostSolution(solution('/w/A.slnx', ['/w/a/a.csproj', '/w/b/b.csproj']));
        expect(state.opened).toEqual([['/w/A.slnx', ['/w/a/a.csproj', '/w/b/b.csproj']]]);
    });

    it('opens a solution filter of the loaded projects while some are unloaded (.vs/<name>/<name>.slnf, ignored by git), and the solution again after the reload', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'host-sync-'));
        try {
            const sln = path.join(dir, 'B.slnx');
            const [a, b] = [path.join(dir, 'a', 'a.csproj'), path.join(dir, 'b', 'b.csproj')];
            state.unloaded.add(b);
            await syncHostSolution(solution(sln, [a, b]));
            const filter = path.join(dir, '.vs', 'B', 'B.slnf');
            expect(state.opened).toEqual([[filter, [a]]]);
            expect(JSON.parse(fs.readFileSync(filter, 'utf8')).solution.projects).toEqual(['a\\a.csproj']); // Visual Studio's spelling
            expect(fs.readFileSync(path.join(dir, '.vs', 'B', '.gitignore'), 'utf8')).toBe('*\n');
            // another project unloaded: the same filter file with new content, which the host would not load again: its projects instead
            const c = path.join(dir, 'c', 'c.csproj');
            state.unloaded.delete(b);
            state.unloaded.add(c);
            await syncHostSolution(solution(sln, [a, b, c]));
            expect(openProjects).toHaveBeenCalledWith([a, b]);
            expect(state.opened).toHaveLength(1);
            state.unloaded.clear();
            await syncHostSolution(solution(sln, [a, b, c]));
            expect(state.opened[1][0]).toBe(sln);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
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
