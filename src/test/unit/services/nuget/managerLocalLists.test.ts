// #199: the manager's lists as the project files give them go out before any feed is asked; Installed did not show anything until
// every package's details came from the feeds (30 s and more with a feed that does not answer)
vi.mock('vscode', () => ({ workspace: { workspaceFolders: [] }, window: {}, commands: {}, env: {} }));
vi.mock('../../../../services/nuget/packageGraph', async () => ({
    ...(await vi.importActual<typeof import('../../../../services/nuget/packageGraph')>('../../../../services/nuget/packageGraph')),
    readPackageGraphs: () => []
}));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NuGetLists, NuGetManagerService } from '../../../../services/nuget/nugetManagerService';
import { PackageInstalledService } from '../../../../services/nuget/packageInstalledService';
import { PackageSharedService } from '../../../../services/nuget/packageSharedService';

describe('NuGetManagerService: the lists of the project files first (onLocalLists)', () => {
    const app = { name: 'App', path: '/w/App/App.csproj', framework: 'net10.0', packages: [{ id: 'Serilog', currentVersion: '3.0.0', projectPath: '/w/App/App.csproj', projectName: 'App' }] };
    let events: string[];
    let feedsAnswer: () => void;

    beforeEach(() => {
        events = [];
        const feeds = new Promise<void>(resolve => { feedsAnswer = resolve; });
        vi.spyOn(PackageInstalledService, 'getAllProjectsInfoFromActiveSolution').mockResolvedValue([app] as never);
        vi.spyOn(PackageInstalledService, 'getProjectInfo').mockResolvedValue(app as never);
        vi.spyOn(PackageInstalledService, 'getProjectPackagesListed').mockResolvedValue(app.packages as never);
        vi.spyOn(PackageSharedService, 'enrichWithBrowseMetadata').mockImplementation(async (packages: any) => {
            events.push('feeds asked');
            await feeds;
            return packages.map((pkg: object) => ({ ...pkg, description: 'from the feed', versions: ['3.0.0', '4.0.0'] }));
        });
    });
    afterEach(() => { vi.restoreAllMocks(); });

    const run = async (ask: (onLocalLists: (lists: NuGetLists) => void) => Promise<unknown>) => {
        let local: NuGetLists | undefined;
        const done = ask(lists => { events.push('local lists'); local = lists; });
        for (let i = 0; i < 50 && !local; i++) await Promise.resolve();
        expect(local).toBeDefined();
        feedsAnswer();
        return { local: local!, complete: await done as NuGetLists };
    };

    it('the solution: the installed packages with their versions before the feeds answer, no updates yet', async () => {
        const { local, complete } = await run(onLocalLists => NuGetManagerService.getSolutionNuGetData('/w/App.sln', false, { transitiveDetails: false, onLocalLists }));

        expect(events[0]).toBe('local lists');
        expect(local.installedPackages.map(pkg => `${pkg.id} ${pkg.currentVersion}`)).toEqual(['Serilog 3.0.0']);
        expect(local.installedPackages[0].projects.map(project => project.name)).toEqual(['App']);
        expect(local.installedPackages[0]).not.toHaveProperty('description');
        expect(local.outdatedPackages).toEqual([]);
        expect(complete.installedPackages[0].description).toBe('from the feed');
        expect(complete.outdatedPackages.map(pkg => pkg.id)).toEqual(['Serilog']);
    });

    it('a project: the same', async () => {
        const { local, complete } = await run(onLocalLists => NuGetManagerService.getProjectNuGetData(app.path, false, { transitiveDetails: false, onLocalLists }));

        expect(events[0]).toBe('local lists');
        expect(local.installedPackages.map(pkg => pkg.id)).toEqual(['Serilog']);
        expect(local.projectPath).toBe(app.path);
        expect(local.outdatedPackages).toEqual([]);
        expect(complete.outdatedPackages.map(pkg => pkg.id)).toEqual(['Serilog']);
    });
});
