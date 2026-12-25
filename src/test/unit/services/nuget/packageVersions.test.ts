import { afterEach, describe, expect, test, vi } from "vitest";
import { afterEach, describe, expect, test, vi } from "vitest";
import * as path from 'path';

vi.mock('vscode', () => ({}));

const env = { projects: [] as any[] };
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: {
        getActiveSolution: () => ({ isInitialized: true, solutionPath: 'Central.slnx', projects: new Map(env.projects.map(project => [project.projectPath, project])) }),
    },
}));

import { VersionUtils } from '../../../../services/shared/versionUtils';
import { NuGetManagerService } from '../../../../services/nuget/nugetManagerService';
import { PackageInstalledService, withVersionSources } from '../../../../services/nuget/packageInstalledService';
import { ProjectPackages } from '../../../../services/nuget/centralPackages';

const props = path.resolve('/repo/Directory.Packages.props');
const appPath = path.resolve('/repo/App/App.csproj');
const project = (name: string, dependencies: object[]) => ({
    name,
    projectPath: path.resolve(`/repo/${name}/${name}.csproj`),
    frameworks: ['net8.0'],
    dependencies,
    evaluateItems: vi.fn().mockResolvedValue(undefined),
});

describe('VersionUtils.isOutdated', () => {
    test('an older known version is outdated, the same or a newer one is not', () => {
        expect(VersionUtils.isOutdated('13.0.1', '13.0.3')).toBe(true);
        expect(VersionUtils.isOutdated('13.0.3', '13.0.3')).toBe(false);
        expect(VersionUtils.isOutdated('14.0.0-beta', '13.0.3')).toBe(false);
        expect(VersionUtils.isOutdated('1.2.3.4', '1.2.3.10')).toBe(true);
    });

    test('an unknown version is never outdated', () => {
        expect(VersionUtils.isOutdated('', '13.0.3')).toBe(false);
        expect(VersionUtils.isOutdated('Unknown', '13.0.3')).toBe(false);
        expect(VersionUtils.isOutdated('13.0.1', undefined)).toBe(false);
    });

    test('a range counts as its lower bound', () => {
        expect(VersionUtils.isOutdated('[2.0.3, )', '2.0.4')).toBe(true);
        expect(VersionUtils.isOutdated('[2.0.3, )', '2.0.3')).toBe(false);
    });

    test('also an exclusive lower bound: (1.0,2.0) with 1.5 allowed is outdated', () => {
        expect(VersionUtils.isOutdated('(1.0,2.0)', '1.5.0')).toBe(true);
        expect(VersionUtils.isOutdated('( 1.0.0 , 2.0.0 )', '1.9.0')).toBe(true);
        expect(VersionUtils.isOutdated('(,2.0]', '2.0.0')).toBe(false);
    });
});

describe('NuGet data of a solution with Central Package Management', () => {
    afterEach(() => { vi.restoreAllMocks(); });

    test('versions and sources come from the evaluated dependencies, never "Unknown"', async () => {
        env.projects = [project('App', [
            { name: 'Serilog', version: '3.1.1', type: 'PackageReference', versionSource: 'central', versionFile: props },
            { name: 'Missing', type: 'PackageReference' },
            { name: 'Lib', type: 'ProjectReference' },
        ])];
        const [app] = await PackageInstalledService.getAllProjectsInfoFromActiveSolution();
        expect(env.projects[0].evaluateItems).toHaveBeenCalled();
        expect(app.packages).toEqual([
            { id: 'Serilog', currentVersion: '3.1.1', projectPath: env.projects[0].projectPath, projectName: 'App', versionSource: 'central', versionFile: props },
            { id: 'Missing', currentVersion: '', projectPath: env.projects[0].projectPath, projectName: 'App' },
        ]);
    });

    test('regression: the Updates list is empty when every package is current (it listed all CPM packages)', async () => {
        vi.spyOn(PackageInstalledService, 'getInstalledPackagesWithMetadata').mockResolvedValue([
            { id: 'Serilog', currentVersion: '3.1.1', projectPath: appPath, projectName: 'App', versionSource: 'central', versions: ['3.1.1', '3.0.0'] },
            { id: 'Unknown.Version', currentVersion: '', projectPath: appPath, projectName: 'App', versions: ['2.0.0'] },
            { id: 'Newer.Than.Stable', currentVersion: '2.0.0-rc.1', projectPath: appPath, projectName: 'App', versions: ['2.0.0-rc.1', '1.0.0'] },
        ]);
        expect(await NuGetManagerService.getGroupedOutdatedPackages(false, 'Central.slnx', false, [])).toEqual([]);
    });

    test('a central package with a newer version is listed once', async () => {
        vi.spyOn(PackageInstalledService, 'getInstalledPackagesWithMetadata').mockResolvedValue([
            { id: 'Serilog', currentVersion: '3.1.1', projectPath: appPath, projectName: 'App', versionSource: 'central', versions: ['4.0.0', '3.1.1'] },
            { id: 'Serilog', currentVersion: '3.1.1', projectPath: path.resolve('/repo/Web/Web.csproj'), projectName: 'Web', versionSource: 'central', versions: ['4.0.0', '3.1.1'] },
        ]);
        expect((await NuGetManagerService.getGroupedOutdatedPackages(false, 'Central.slnx', false, [])).map(pkg => pkg.id)).toEqual(['Serilog']);
    });

    test('as Visual Studio: an exact version ([4.1.0]) gets no update, a range only one inside it', async () => {
        const web = path.resolve('/repo/Web/Web.csproj');
        const versions = ['5.0.0', '4.2.0', '4.1.0'];
        vi.spyOn(PackageInstalledService, 'getInstalledPackagesWithMetadata').mockResolvedValue([
            { id: 'Blocked', currentVersion: '[4.1.0]', projectPath: appPath, projectName: 'App', versions },
            { id: 'Constrained', currentVersion: '[4.1.0,5.0)', projectPath: appPath, projectName: 'App', versions },
            { id: 'Nothing.Inside', currentVersion: '[4.2.0,5.0)', projectPath: appPath, projectName: 'App', versions },
            // blocked in one project, not in the other: offered for the other one
            { id: 'Half', currentVersion: '[4.1.0]', projectPath: appPath, projectName: 'App', versions },
            { id: 'Half', currentVersion: '4.1.0', projectPath: web, projectName: 'Web', versions },
        ]);
        const offered = await NuGetManagerService.getGroupedOutdatedPackages(false, 'Central.slnx', false, []);
        expect(offered.map(pkg => pkg.id).sort()).toEqual(['Constrained', 'Half']);
    });

    test('#116: Updates looks at every framework\'s version of a package referenced per framework; a blocked one gets none', async () => {
        const versions = ['4.0.0', '3.1.1'];
        vi.spyOn(PackageInstalledService, 'getInstalledPackagesWithMetadata').mockResolvedValue([
            // The first framework has the newest version: the second one's older version is offered an update
            { id: 'Serilog', currentVersion: '4.0.0', projectPath: appPath, projectName: 'App', versions,
                frameworkRows: [{ frameworks: ['net10.0'], version: '4.0.0' }, { frameworks: ['net8.0'], version: '3.1.1' }] },
            { id: 'Pinned', currentVersion: '4.0.0', projectPath: appPath, projectName: 'App', versions,
                frameworkRows: [{ frameworks: ['net10.0'], version: '4.0.0' }, { frameworks: ['net8.0'], version: '[3.1.1]' }] },
        ]);
        const offered = await NuGetManagerService.getGroupedOutdatedPackages(false, 'Central.slnx', false, []);
        expect(offered.map(pkg => [pkg.id, (pkg as { versionsInUse?: string[] }).versionsInUse])).toEqual([['Serilog', ['4.0.0', '3.1.1']]]);
    });

    test('#116: Consolidate does not count the versions a project writes per framework', () => {
        const info = { name: 'Lib', path: appPath, framework: 'net8.0', packages: [] };
        const flat = [
            { id: 'Serilog', currentVersion: '3.1.1', projectPath: appPath, projectName: 'Lib', projectInfo: info,
                frameworkRows: [{ frameworks: ['net8.0'], version: '3.1.1' }, { frameworks: ['net10.0'], version: '4.0.0' }] },
            { id: 'Serilog', currentVersion: '4.0.0', projectPath: appPath, projectName: 'App', projectInfo: { ...info, name: 'App' } },
        ];
        expect(NuGetManagerService.getConsolidationDataFromFlatPackages(flat, false).consolidatePackages).toEqual([]);
    });

    test('Consolidate ignores unknown versions', () => {
        const info = { name: 'App', path: appPath, framework: 'net8.0', packages: [] };
        const flat = [
            { id: 'Serilog', currentVersion: '3.1.1', projectPath: appPath, projectName: 'App', projectInfo: info },
            { id: 'Serilog', currentVersion: '', projectPath: appPath, projectName: 'Web', projectInfo: { ...info, name: 'Web' } },
        ];
        expect(NuGetManagerService.getConsolidationDataFromFlatPackages(flat, false).consolidatePackages).toEqual([]);
    });
});

describe('withVersionSources (project context: dotnet list, marked from the evaluation)', () => {
    test('marks overrides and global packages by id, case-insensitively', () => {
        const evaluated = {
            references: [
                { id: 'Newtonsoft.Json', version: '13.0.2', source: 'override', versionFile: appPath },
                { id: 'Microsoft.SourceLink.GitHub', version: '8.0.0', source: 'global', versionFile: props },
            ],
        } as unknown as ProjectPackages;
        const listed = [
            { id: 'newtonsoft.json', currentVersion: '13.0.2', projectPath: appPath, projectName: 'App' },
            { id: 'Microsoft.SourceLink.GitHub', currentVersion: '8.0.0', projectPath: appPath, projectName: 'App' },
            { id: 'Other', currentVersion: '1.0.0', projectPath: appPath, projectName: 'App' },
        ];
        expect(withVersionSources(listed, evaluated).map(pkg => pkg.versionSource)).toEqual(['override', 'global', undefined]);
        expect(withVersionSources(listed, undefined)).toBe(listed);
    });

    test('the version is MSBuild\'s: dotnet list names the PackageVersion of a Directory.Packages.props for a project that turned CPM off', async () => {
        const legacy = path.resolve('/repo/Legacy/Legacy.csproj');
        const evaluated = { references: [{ id: 'Polly', version: '[8.0.0]', source: 'project', versionFile: legacy }] } as unknown as ProjectPackages;
        const listed = [
            { id: 'Polly', currentVersion: '8.1.0', projectPath: legacy, projectName: 'Legacy' },
            { id: 'Polly.Core', currentVersion: '8.0.0', projectPath: legacy, projectName: 'Legacy', transitivePackage: true },
        ];
        expect(withVersionSources(listed, evaluated).map(pkg => pkg.currentVersion)).toEqual(['[8.0.0]', '8.0.0']);

        // and the project's manager lists it so
        vi.spyOn(PackageInstalledService, 'getProjectPackages').mockResolvedValue(listed);
        const { ProjectItemsService } = await vi.importActual<typeof import('../../../../services/project/items/projectItemsService')>('../../../../services/project/items/projectItemsService');
        vi.spyOn(ProjectItemsService.instance, 'evaluatePackages').mockResolvedValue(evaluated);
        const { PackageSharedService } = await vi.importActual<typeof import('../../../../services/nuget/packageSharedService')>('../../../../services/nuget/packageSharedService');
        vi.spyOn(PackageSharedService, 'enrichWithBrowseMetadata').mockImplementation(async (packages: any) => packages);
        expect((await PackageInstalledService.getProjectPackagesWithMetadata(legacy))[0].currentVersion).toBe('[8.0.0]');
    });

    test('a reference written in a props file is marked inherited, from the evaluation and from the dependencies', async () => {
        const evaluated = { references: [{ id: 'Serilog', version: '3.1.1', source: 'central', versionFile: props, inherited: true }] } as unknown as ProjectPackages;
        expect(withVersionSources([{ id: 'Serilog', currentVersion: '3.1.1', projectPath: appPath, projectName: 'App' }], evaluated)[0].inherited).toBe(true);
        env.projects = [project('App', [{ name: 'Serilog', version: '3.1.1', type: 'PackageReference', versionSource: 'central', versionFile: props, inherited: true }])];
        const [app] = await PackageInstalledService.getAllProjectsInfoFromActiveSolution();
        expect(app.packages[0].inherited).toBe(true);
    });
});
