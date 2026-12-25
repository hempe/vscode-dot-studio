// Set as Startup Project lives in services/debug, not in the model: it writes the Startup configuration, ends a
// multi-project startup profile; the write reads the startup state back itself (architecture findings #1, #2)
vi.mock('vscode', () => ({}));

const mockUpdate = vi.fn<(a: string, b: string | undefined, c: boolean, d: string | undefined) => Promise<boolean>>();
const mockChooseSingle = vi.fn<(a: string) => Promise<void>>();
vi.mock('../../../../services/debug/debugConfigService', () => ({
    DebugConfigService: { updateStartupConfiguration: (...args: [string, string | undefined, boolean, string | undefined]) => mockUpdate(...args) },
}));
vi.mock('../../../../services/debug/startupProfiles/startupChoice', () => ({
    StartupChoice: { chooseSingle: (solutionPath: string) => mockChooseSingle(solutionPath) },
}));

import { beforeEach, describe, expect, it, vi } from "vitest";

import { setStartupProject, StartupSolution } from '../../../../services/debug/startupProject';

describe('setStartupProject', () => {
    const calls: string[] = [];
    const solution = (known = true): StartupSolution => ({
        solutionPath: '/work/App.slnx',
        findSolutionProject: projectPath => (known ? { name: 'Web', path: projectPath } as never : undefined),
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

    it('a written configuration ends a multi-project startup profile', async () => {
        await setStartupProject(solution(), '/work/Web/Web.csproj');
        expect(mockChooseSingle).toHaveBeenCalledWith('/work/App.slnx');
        expect(calls).toEqual(['update', 'chooseSingle']);
    });

    it('nothing written (the profile pick was cancelled): the startup profile stays', async () => {
        mockUpdate.mockImplementation(async () => { calls.push('update'); return false; });
        await setStartupProject(solution(), '/work/Web/Web.csproj');
        expect(mockChooseSingle).not.toHaveBeenCalled();
        expect(calls).toEqual(['update']);
    });

    it('a project that is not in the solution: throws and writes nothing', async () => {
        await expect(setStartupProject(solution(false), '/work/Other/Other.csproj')).rejects.toThrow('Project not found: /work/Other/Other.csproj');
        expect(mockUpdate).not.toHaveBeenCalled();
        expect(calls).toEqual([]);
    });
});
