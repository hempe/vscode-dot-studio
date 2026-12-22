// Set as Startup Project lives in services/debug, not in the model: it writes the Startup configuration, ends a
// multi-project startup profile, then has the solution read its startup state again (architecture findings #1)
jest.mock('vscode', () => ({}), { virtual: true });

const mockUpdate = jest.fn<Promise<boolean>, [string, string | undefined, boolean, string | undefined]>();
const mockChooseSingle = jest.fn<Promise<void>, [string]>();
jest.mock('../../../../services/debug/debugConfigService', () => ({
    DebugConfigService: { updateStartupConfiguration: (...args: [string, string | undefined, boolean, string | undefined]) => mockUpdate(...args) },
}));
jest.mock('../../../../services/debug/startupProfiles/startupChoice', () => ({
    StartupChoice: { chooseSingle: (solutionPath: string) => mockChooseSingle(solutionPath) },
}));

import { setStartupProject, StartupSolution } from '../../../../services/debug/startupProject';

describe('setStartupProject', () => {
    const calls: string[] = [];
    const solution = (known = true): StartupSolution => ({
        solutionPath: '/work/App.slnx',
        findSolutionProject: projectPath => (known ? { name: 'Web', path: projectPath } as never : undefined),
        refreshStartup: async () => { calls.push('refreshStartup'); },
    });

    beforeEach(() => {
        calls.length = 0;
        mockUpdate.mockReset().mockImplementation(async () => { calls.push('update'); return true; });
        mockChooseSingle.mockReset().mockImplementation(async () => { calls.push('chooseSingle'); });
    });

    it('writes the Startup configuration, asking for the launch profile by default', async () => {
        await setStartupProject(solution(), '/work/Web/Web.csproj');
        expect(mockUpdate).toHaveBeenCalledWith('/work/Web/Web.csproj', undefined, true, undefined);
    });

    it('passes "do not ask" and the launch profile through (Aspire\'s new AppHost)', async () => {
        await setStartupProject(solution(), '/work/AppHost/AppHost.csproj', false, 'https');
        expect(mockUpdate).toHaveBeenCalledWith('/work/AppHost/AppHost.csproj', undefined, false, 'https');
    });

    it('a written configuration ends a multi-project startup profile, then the solution reads its startup state again', async () => {
        await setStartupProject(solution(), '/work/Web/Web.csproj');
        expect(mockChooseSingle).toHaveBeenCalledWith('/work/App.slnx');
        expect(calls).toEqual(['update', 'chooseSingle', 'refreshStartup']);
    });

    it('nothing written (the profile pick was cancelled): the startup profile stays', async () => {
        mockUpdate.mockImplementation(async () => { calls.push('update'); return false; });
        await setStartupProject(solution(), '/work/Web/Web.csproj');
        expect(mockChooseSingle).not.toHaveBeenCalled();
        expect(calls).toEqual(['update', 'refreshStartup']);
    });

    it('a project that is not in the solution: throws and writes nothing', async () => {
        await expect(setStartupProject(solution(false), '/work/Other/Other.csproj')).rejects.toThrow('Project not found: /work/Other/Other.csproj');
        expect(mockUpdate).not.toHaveBeenCalled();
        expect(calls).toEqual([]);
    });
});
