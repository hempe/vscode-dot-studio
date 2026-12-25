vi.mock('vscode', () => ({ workspace: { workspaceFolders: [] }, window: {}, commands: {}, env: {} }));
const mockRead = vi.fn();
const whole = (advisories: unknown, complete = true) => ({ advisories, complete });
vi.mock('../../../../services/nuget/packageAdvisories', async () => ({
    ...(await vi.importActual<typeof import('../../../../services/nuget/packageAdvisories')>('../../../../services/nuget/packageAdvisories')),
    readTargetAdvisories: (...args: unknown[]) => mockRead(...args)
}));
const mockUnloaded = vi.fn();
vi.mock('../../../../services/solution/unloadedProjects', () => ({ UnloadedProjects: { isUnloaded: (...args: unknown[]) => mockUnloaded(...args) } }));
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: { getActiveSolution: () => ({ solutionPath: '/w/App.sln', projects: new Map([['/w/A.csproj', {}], ['/w/B.csproj', {}], ['/w/C.csproj', {}]]) }) },
}));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { waitFor } from '@testing-library/react';
import { NuGetManagerService } from '../../../../services/nuget/nugetManagerService';
import { PackageBrowseService } from '../../../../services/nuget/packageBrowseService';

describe('NuGetManagerService.getAdvisories', () => {
    const solution = { type: 'solution' as const, target: '/w/App.sln' };
    const perTarget = async (target: string) => whole({ [`${target}|1`]: { deprecation: { reasons: ['Legacy'] } } });

    beforeEach(() => {
        (NuGetManagerService as any).advisoryCache.clear();
        (NuGetManagerService as any).advisoryRuns.clear();
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([{ name: 'nuget.org', url: 'https://www.nuget.org/api/v2/', enabled: true, isLocal: false }]);
        mockRead.mockReset().mockImplementation(perTarget);
        mockUnloaded.mockReset().mockImplementation((_solution: string, project: string) => project === '/w/B.csproj');
    });

    it('reads the solution in one go and hands it the V3 nuget.org source when the config only has the V2 URL', async () => {
        const advisories = await NuGetManagerService.getAdvisories(solution);
        expect(Object.keys(advisories)).toEqual(['/w/App.sln|1']);
        expect(mockRead).toHaveBeenCalledTimes(1);
        expect(mockRead.mock.calls[0].slice(0, 2)).toEqual(['/w/App.sln', ['--source', 'https://api.nuget.org/v3/index.json']]);
    });

    it('reads the loaded projects one by one when the solution as a whole fails, and joins them', async () => {
        mockRead.mockImplementation(async (target: string) => target === '/w/App.sln' ? whole({}, false) : perTarget(target));
        const advisories = await NuGetManagerService.getAdvisories(solution);
        expect(Object.keys(advisories).sort()).toEqual(['/w/A.csproj|1', '/w/C.csproj|1']);
        expect(mockRead.mock.calls.map(call => call[0]).sort()).toEqual(['/w/A.csproj', '/w/App.sln', '/w/C.csproj']);
    });

    it('reads one project for a project manager', async () => {
        expect(Object.keys(await NuGetManagerService.getAdvisories({ type: 'project', target: '/w/A.csproj' }))).toEqual(['/w/A.csproj|1']);
        expect(mockRead).toHaveBeenCalledTimes(1);
    });

    it('one read at a time per manager: asking while it runs gets the same answer', async () => {
        let finish: () => void = () => { };
        mockRead.mockImplementation(() => new Promise(resolve => { finish = () => resolve(whole({ 'a|1': {} })); }));
        const first = NuGetManagerService.getAdvisories(solution);
        const second = NuGetManagerService.getAdvisories(solution);
        await waitFor(() => expect(mockRead).toHaveBeenCalled());
        finish();
        expect(await first).toBe(await second);
        expect(mockRead).toHaveBeenCalledTimes(1);
    });

    it('keeps the last complete answer for the next manager, and a failed read does not replace it', async () => {
        expect(NuGetManagerService.getCachedAdvisories(solution)).toBeUndefined();
        const good = await NuGetManagerService.getAdvisories(solution);
        expect(NuGetManagerService.getCachedAdvisories(solution)).toBe(good);

        // The network is gone: both the whole and the single reads fail
        mockRead.mockImplementation(async () => whole({}, false));
        const again = await NuGetManagerService.getAdvisories(solution);
        expect(again).toBe(good);
        expect(NuGetManagerService.getCachedAdvisories(solution)).toBe(good);
    });
});

// The feeds' details of the transitive packages (~100 lookups from nuget.org) ran beside `dotnet list package --vulnerable/--deprecated`
// once the lists stopped waiting for them: they wait for that read now, so the vulnerable and deprecated labels come first
describe('NuGetManagerService.advisoryReadSettled', () => {
    const solution = { type: 'solution' as const, target: '/w/App.sln' };
    let finish: () => void;
    let settled: boolean;
    const settle = (startWithin?: number, atMost?: number) => {
        settled = false;
        return NuGetManagerService.advisoryReadSettled(solution, startWithin, atMost).then(() => { settled = true; });
    };

    beforeEach(() => {
        vi.useFakeTimers();
        (NuGetManagerService as any).advisoryCache.clear();
        (NuGetManagerService as any).advisoryRuns.clear();
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([]);
        mockRead.mockReset().mockImplementation(() => new Promise(resolve => { finish = () => resolve(whole({})); }));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('waits for the read that runs now', async () => {
        const run = NuGetManagerService.getAdvisories(solution);
        const waiting = settle();
        await vi.advanceTimersByTimeAsync(10000);
        expect(settled).toBe(false);
        finish();
        await run;
        await waiting;
        expect(settled).toBe(true);
    });

    it('waits for a read that starts a moment later (the manager asks 0.8 s after the lists)', async () => {
        const waiting = settle();
        await vi.advanceTimersByTimeAsync(800);
        const run = NuGetManagerService.getAdvisories(solution);
        await vi.advanceTimersByTimeAsync(10000);
        expect(settled).toBe(false);
        finish();
        await run;
        await waiting;
        expect(settled).toBe(true);
        expect((NuGetManagerService as any).advisoryWaiters.size).toBe(0);
    });

    it('no read starts: does not wait longer than the start window', async () => {
        const waiting = settle(3000);
        await vi.advanceTimersByTimeAsync(2999);
        expect(settled).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        await waiting;
        expect(settled).toBe(true);
        expect((NuGetManagerService as any).advisoryWaiters.size).toBe(0);
    });

    it('a read that takes long (minutes on a big solution) is waited for at most atMost', async () => {
        void NuGetManagerService.getAdvisories(solution);
        const waiting = settle(3000, 30000);
        await vi.advanceTimersByTimeAsync(29999);
        expect(settled).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        await waiting;
        expect(settled).toBe(true);
        finish();
    });

    it("another manager's read is not waited for", async () => {
        void NuGetManagerService.getAdvisories({ type: 'project', target: '/w/A.csproj' });
        const waiting = settle(3000);
        await vi.advanceTimersByTimeAsync(3000);
        await waiting;
        expect(settled).toBe(true);
        finish();
    });
});
