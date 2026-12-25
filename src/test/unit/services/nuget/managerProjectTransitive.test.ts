// The project's NuGet manager lists as transitive only what the project gets through others in a version it does not reference
// itself: a package it references for one framework and gets in that version through others for another is top-level only
vi.mock('vscode', () => ({ workspace: { workspaceFolders: [] }, window: {}, commands: {}, env: {} }));
const mockGraphs = vi.fn();
vi.mock('../../../../services/nuget/packageGraph', async () => ({
    ...(await vi.importActual<typeof import('../../../../services/nuget/packageGraph')>('../../../../services/nuget/packageGraph')),
    readPackageGraphs: (...args: unknown[]) => mockGraphs(...args)
}));

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NuGetManagerService } from '../../../../services/nuget/nugetManagerService';
import { PackageInstalledService } from '../../../../services/nuget/packageInstalledService';
import { PackageSharedService } from '../../../../services/nuget/packageSharedService';
import { parsePackageGraphs } from '../../../../services/nuget/packageGraph';

describe('NuGetManagerService.getProjectNuGetData transitive packages', () => {
    const project = { name: 'Lib', path: '/w/Lib/Lib.csproj', framework: 'net8.0;net10.0', packages: [] };

    beforeEach(() => {
        vi.spyOn(PackageInstalledService, 'getProjectInfo').mockResolvedValue(project as never);
        vi.spyOn(NuGetManagerService as any, 'getGroupedInstalledPackages').mockResolvedValue([]);
        vi.spyOn(NuGetManagerService as any, 'getGroupedOutdatedPackages').mockResolvedValue([]);
        vi.spyOn(PackageSharedService, 'enrichWithBrowseMetadata').mockImplementation(async (packages: any) => packages);
    });

    afterEach(() => { vi.restoreAllMocks(); });

    it('leaves out a package the project references itself (for net8.0) in the version it gets through others (for net10.0)', async () => {
        mockGraphs.mockReturnValue(parsePackageGraphs(JSON.stringify({
            targets: {
                'net8.0': { 'Newtonsoft.Json/13.0.3': { type: 'package' } },
                'net10.0': {
                    'Some.Lib/1.0.0': { type: 'package', dependencies: { 'Newtonsoft.Json': '13.0.3' } },
                    'Newtonsoft.Json/13.0.3': { type: 'package' },
                },
            },
            project: {
                frameworks: {
                    'net8.0': { targetAlias: 'net8.0', dependencies: { 'Newtonsoft.Json': { target: 'Package' } } },
                    'net10.0': { targetAlias: 'net10.0', dependencies: { 'Some.Lib': { target: 'Package' } } },
                },
            },
        })));

        const data = await NuGetManagerService.getProjectNuGetData(project.path, false);

        expect(data.transitivePackages.map((pkg: { id: string }) => pkg.id)).toEqual([]);
    });
});

// Opening the manager on a restored solution waited for the details (description, authors, versions) of every transitive package
// from the feeds before it showed anything: ~100 packages took 16-20 s from nuget.org with an empty cache, 30-90 s on a busy
// machine, and the manager said "Initializing..." all that time. The lists come without those details; they follow.
describe('NuGetManagerService: the transitive packages without their feed details (they come later)', () => {
    const lib = { name: 'Lib', path: '/w/Lib/Lib.csproj', framework: 'net10.0', packages: [] };
    const graph = JSON.stringify({
        targets: { 'net10.0': { 'Some.Lib/1.0.0': { type: 'package', dependencies: { 'Deep.Dep': '2.0.0' } }, 'Deep.Dep/2.0.0': { type: 'package' } } },
        project: { frameworks: { 'net10.0': { targetAlias: 'net10.0', dependencies: { 'Some.Lib': { target: 'Package' } } } } },
    });
    let enriched: string[][];

    beforeEach(() => {
        enriched = [];
        mockGraphs.mockReturnValue(parsePackageGraphs(graph));
        vi.spyOn(PackageInstalledService, 'getProjectInfo').mockResolvedValue(lib as never);
        vi.spyOn(PackageInstalledService, 'getAllProjectsInfoFromActiveSolution').mockResolvedValue([lib] as never);
        vi.spyOn(NuGetManagerService as any, 'getGroupedInstalledPackages').mockResolvedValue([]);
        vi.spyOn(NuGetManagerService as any, 'getGroupedOutdatedPackages').mockResolvedValue([]);
        vi.spyOn(PackageSharedService, 'enrichWithBrowseMetadata').mockImplementation(async (packages: any) => {
            enriched.push(packages.map((pkg: { id: string }) => pkg.id));
            return packages.map((pkg: object) => ({ ...pkg, description: 'from the feed' }));
        });
    });

    afterEach(() => { vi.restoreAllMocks(); });

    it('the solution: listed, not looked up', async () => {
        const data = await NuGetManagerService.getSolutionNuGetData('/w/App.sln', false, { transitiveDetails: false });
        expect(data.transitivePackages?.map((pkg: { id: string }) => pkg.id)).toEqual(['Deep.Dep']);
        expect(data.transitivePackages?.[0]).not.toHaveProperty('description');
        expect(enriched.flat()).not.toContain('Deep.Dep');
    });

    it('a project: listed, not looked up', async () => {
        const data = await NuGetManagerService.getProjectNuGetData(lib.path, false, { transitiveDetails: false });
        expect(data.transitivePackages.map((pkg: { id: string }) => pkg.id)).toEqual(['Deep.Dep']);
        expect(enriched.flat()).not.toContain('Deep.Dep');
    });

    it('by default (Consolidate, other callers) they come with their details, as before', async () => {
        const data = await NuGetManagerService.getSolutionNuGetData('/w/App.sln', false);
        expect(data.transitivePackages?.[0]).toMatchObject({ id: 'Deep.Dep', description: 'from the feed' });
    });

    it('transitiveDetails looks them up afterwards', async () => {
        const details = await NuGetManagerService.transitiveDetails([{ id: 'Deep.Dep', currentVersion: '2.0.0' }]);
        expect(details).toEqual([{ id: 'Deep.Dep', currentVersion: '2.0.0', description: 'from the feed' }]);
    });
});
