// The project's NuGet manager lists as transitive only what the project gets through others in a version it does not reference
// itself: a package it references for one framework and gets in that version through others for another is top-level only
jest.mock('vscode', () => ({ workspace: { workspaceFolders: [] }, window: {}, commands: {}, env: {} }), { virtual: true });
const mockGraphs = jest.fn();
jest.mock('../../../../services/nuget/packageGraph', () => ({
    ...jest.requireActual('../../../../services/nuget/packageGraph'),
    readPackageGraphs: (...args: unknown[]) => mockGraphs(...args),
}));

import { NuGetManagerService } from '../../../../services/nuget/nugetManagerService';
import { PackageInstalledService } from '../../../../services/nuget/packageInstalledService';
import { PackageSharedService } from '../../../../services/nuget/packageSharedService';
import { parsePackageGraphs } from '../../../../services/nuget/packageGraph';

describe('NuGetManagerService.getProjectNuGetData transitive packages', () => {
    const project = { name: 'Lib', path: '/w/Lib/Lib.csproj', framework: 'net8.0;net10.0', packages: [] };

    beforeEach(() => {
        jest.spyOn(PackageInstalledService, 'getProjectInfo').mockResolvedValue(project as never);
        jest.spyOn(NuGetManagerService as any, 'getGroupedInstalledPackages').mockResolvedValue([]);
        jest.spyOn(NuGetManagerService as any, 'getGroupedOutdatedPackages').mockResolvedValue([]);
        jest.spyOn(PackageSharedService, 'enrichWithBrowseMetadata').mockImplementation(async (packages: any) => packages);
    });

    afterEach(() => jest.restoreAllMocks());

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
