// The Installed tab: the packages of a project (dotnet list package) and of the open solution (its model)
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => ({ workspace: { workspaceFolders: [] } }));
const mockSolution: { current: unknown } = { current: undefined };
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => mockSolution.current } }));
vi.mock('../../../../services/nuget/dotnetCli', () => ({ execDotnet: vi.fn() }));
vi.mock('../../../../services/nuget/packageSharedService', () => ({
    PackageSharedService: { enrichWithBrowseMetadata: vi.fn(async (packages: unknown[]) => packages.map(pkg => ({ ...(pkg as object), description: 'enriched' }))) },
}));
const mockEvaluate = vi.fn();
vi.mock('../../../../services/project/items/projectItemsService', () => ({
    ProjectItemsService: { instance: { evaluatePackages: (...args: unknown[]) => mockEvaluate(...args) } },
}));

import { execDotnet } from '../../../../services/nuget/dotnetCli';
import { PackageInstalledService, withFrameworkRows } from '../../../../services/nuget/packageInstalledService';

const execDotnetMock = execDotnet as Mock;

/** The JSON of `dotnet list package --format json` for one project */
const listOutput = (projectPath: string, framework = 'net8.0') => JSON.stringify({
    version: 1,
    projects: [{
        path: projectPath,
        frameworks: [{
            framework,
            topLevelPackages: [
                { id: 'Serilog', requestedVersion: '4.0.0', resolvedVersion: '4.0.0' },
                { id: 'Floating', requestedVersion: '', resolvedVersion: '2.1.0' },
                { id: 'NETStandard.Library', requestedVersion: '2.0.3', resolvedVersion: '2.0.3', autoReferenced: true },
            ],
            transitivePackages: [{ id: 'System.Memory', resolvedVersion: '4.5.5' }],
        }],
    }, {
        path: '/elsewhere/Other.csproj',
        frameworks: [{ framework: 'net8.0', topLevelPackages: [{ id: 'Other', requestedVersion: '1.0.0', resolvedVersion: '1.0.0' }] }],
    }],
});

let dir: string;
let project: string;
beforeEach(() => {
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shinobi-installed-')));
    project = path.join(dir, 'App.csproj');
    fs.writeFileSync(project, '<Project Sdk="Microsoft.NET.Sdk" />');
    execDotnetMock.mockReset();
    mockEvaluate.mockReset().mockResolvedValue(undefined);
    mockSolution.current = undefined;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
});

/** An initialized solution with the given projects */
const solutionWith = (...projects: unknown[]) => ({
    isInitialized: true,
    solutionPath: path.join(dir, 'App.sln'),
    projects: new Map(projects.map((p, i) => [String(i), p])),
});
const modelProject = (name: string, dependencies: unknown[], frameworks = ['net8.0']) => ({
    name,
    projectPath: path.join(dir, `${name}.csproj`),
    frameworks,
    dependencies,
    evaluateItems: vi.fn(async () => undefined),
});

describe('PackageInstalledService.getProjectPackages', () => {
    it('lists the packages of the project from dotnet list package, the transitive ones marked, the implicit ones left out', async () => {
        execDotnetMock.mockResolvedValue({ stdout: listOutput(project), stderr: '' });

        const packages = await PackageInstalledService.getProjectPackages(project);

        expect(packages.map(pkg => `${pkg.id} ${pkg.currentVersion} ${pkg.transitivePackage ? 'transitive' : 'top'}`)).toEqual([
            'Serilog 4.0.0 top',
            'Floating 2.1.0 top',
            'System.Memory 4.5.5 transitive',
        ]);
        expect(packages[0].projectName).toBe('App');
        const [args, options] = execDotnetMock.mock.calls[0];
        expect(args).toEqual(['list', 'App.csproj', 'package', '--format', 'json']);
        expect(options.cwd).toBe(dir);
    });

    it('lists nothing when dotnet prints nothing or no JSON', async () => {
        execDotnetMock.mockResolvedValue({ stdout: '  ', stderr: 'error: something' });
        expect(await PackageInstalledService.getProjectPackages(project)).toEqual([]);

        const other = path.join(dir, 'Other.csproj');
        fs.writeFileSync(other, '<Project />');
        execDotnetMock.mockResolvedValue({ stdout: 'not json', stderr: '' });
        expect(await PackageInstalledService.getProjectPackages(other)).toEqual([]);
    });

    it('takes the packages from the open solution when dotnet list package fails', async () => {
        execDotnetMock.mockRejectedValue(new Error('Command failed: dotnet list'));
        const app = modelProject('App', [
            { name: 'Serilog', version: '4.0.0', type: 'PackageReference', versionSource: 'central', versionFile: path.join(dir, 'Directory.Packages.props') },
            { name: 'Lib', type: 'ProjectReference' },
        ]);
        mockSolution.current = solutionWith(app);

        const packages = await PackageInstalledService.getProjectPackages(project);

        expect(packages).toEqual([{
            id: 'Serilog', currentVersion: '4.0.0', projectPath: project, projectName: 'App',
            versionSource: 'central', versionFile: path.join(dir, 'Directory.Packages.props'),
        }]);
    });

    it('lists nothing when dotnet fails and the solution does not have the project', async () => {
        execDotnetMock.mockRejectedValue(new Error('Command failed: dotnet list'));
        mockSolution.current = solutionWith(modelProject('Unrelated', []));

        expect(await PackageInstalledService.getProjectPackages(project)).toEqual([]);
    });
});

describe('PackageInstalledService.getAllProjectsInfoFromActiveSolution', () => {
    it('lists each project with its NuGet packages (not its project references) after MSBuild evaluated it', async () => {
        const app = modelProject('App', [
            { name: 'Serilog', version: '4.0.0', type: 'PackageReference', inherited: true },
            { name: 'NoVersion', type: 'PackageReference' },
            { name: 'Lib', type: 'ProjectReference' },
        ]);
        const tool = modelProject('Tool', [], []);
        mockSolution.current = solutionWith(app, tool);

        const projects = await PackageInstalledService.getAllProjectsInfoFromActiveSolution();

        expect(app.evaluateItems).toHaveBeenCalled();
        expect(projects.map(p => `${p.name} ${p.framework} ${p.packages.map(pkg => `${pkg.id}@${pkg.currentVersion}`).join(',')}`)).toEqual([
            'App net8.0 Serilog@4.0.0,NoVersion@',
            'Tool Unknown ',
        ]);
        expect(projects[0].packages[0].inherited).toBe(true);
    });

    it('waits for the solution to finish loading', async () => {
        const loading = { ...solutionWith(modelProject('App', [])), isInitialized: false };
        mockSolution.current = loading;
        setTimeout(() => { loading.isInitialized = true; }, 100);

        const projects = await PackageInstalledService.getAllProjectsInfoFromActiveSolution();

        expect(projects.map(p => p.name)).toEqual(['App']);
    });

    it('lists no projects when evaluating them fails', async () => {
        const broken = { ...modelProject('App', []), evaluateItems: vi.fn(async () => { throw new Error('msbuild crashed'); }) };
        mockSolution.current = solutionWith(broken);

        expect(await PackageInstalledService.getAllProjectsInfoFromActiveSolution()).toEqual([]);
    });

    it('gives the packages of all projects with their nuget.org details', async () => {
        mockSolution.current = solutionWith(
            modelProject('App', [{ name: 'Serilog', version: '4.0.0', type: 'PackageReference' }]),
            modelProject('Lib', [{ name: 'Polly', version: '8.0.0', type: 'PackageReference' }]));

        const packages = await PackageInstalledService.getInstalledPackagesWithMetadata();

        expect(packages.map(pkg => `${pkg.id} ${pkg.projectName} ${(pkg as { description?: string }).description}`)).toEqual([
            'Serilog App enriched', 'Polly Lib enriched']);
    });
});

describe('PackageInstalledService.getProjectInfo', () => {
    it('gives the project name, its first framework and its packages with where their versions come from', async () => {
        execDotnetMock.mockImplementation(async (args: string[]) => ({
            stdout: args.includes('--framework') ? listOutput(project, 'net8.0') : listOutput(project, 'net9.0'), stderr: '',
        }));
        mockEvaluate.mockResolvedValue({
            projectPath: project, centrallyManaged: true, overridesEnabled: true,
            references: [{ id: 'serilog', version: '4.0.0', source: 'central', versionFile: path.join(dir, 'Directory.Packages.props') }],
        });

        const info = await PackageInstalledService.getProjectInfo(project);

        expect(info?.name).toBe('App');
        expect(info?.framework).toBe('net8.0');
        expect(info?.packages.find(pkg => pkg.id === 'Serilog')?.versionSource).toBe('central');
        expect(info?.packages.find(pkg => pkg.id === 'Floating')?.versionSource).toBeUndefined();
    });

    it('reads the framework of a project that does not target net8.0', async () => {
        execDotnetMock.mockImplementation(async (args: string[]) => {
            if (args.includes('--framework')) {
                throw new Error('project does not target net8.0');
            }
            return { stdout: listOutput(project, 'net9.0'), stderr: '' };
        });

        expect((await PackageInstalledService.getProjectInfo(project))?.framework).toBe('net9.0');
    });

    it('says the framework is unknown when dotnet cannot tell it', async () => {
        execDotnetMock.mockImplementation(async (args: string[]) => {
            if (args.includes('--framework')) {
                return { stdout: JSON.stringify({ projects: [] }), stderr: '' };
            }
            return { stdout: listOutput(project), stderr: '' };
        });

        expect((await PackageInstalledService.getProjectInfo(project))?.framework).toBe('Unknown');
    });

    it('has no project info when MSBuild cannot evaluate the project', async () => {
        execDotnetMock.mockResolvedValue({ stdout: listOutput(project), stderr: '' });
        mockEvaluate.mockRejectedValue(new Error('msbuild crashed'));

        expect(await PackageInstalledService.getProjectInfo(project)).toBeNull();
    });

    it('gives the packages of one project with their nuget.org details', async () => {
        execDotnetMock.mockResolvedValue({ stdout: listOutput(project), stderr: '' });

        const packages = await PackageInstalledService.getProjectPackagesWithMetadata(project);

        expect(packages.map(pkg => (pkg as { description?: string }).description)).toEqual(['enriched', 'enriched', 'enriched']);
    });
});

describe('a multi-targeted project that references packages per framework (#116)', () => {
    const lib = fs.readFileSync(path.join(__dirname, '../../../../__fixtures__/multi-target-packages/Lib/Lib.csproj'), 'utf8');
    const entry = (id: string, version: string, extra = {}) => ({ id, currentVersion: version, projectPath: project, projectName: 'Lib', ...extra });

    it('one entry per package with its framework rows; one only a later framework has is added', () => {
        const packages = withFrameworkRows(
            [entry('Newtonsoft.Json', '13.0.1'), entry('Serilog', '3.1.1'), entry('Serilog', '4.0.0'), entry('System.Memory', '4.5.5', { transitivePackage: true })],
            { path: project, name: 'Lib', frameworks: ['net10.0', 'net8.0'], content: lib });
        expect(packages.map(pkg => [pkg.id, pkg.currentVersion, pkg.frameworkRows?.map(row => `${row.frameworks.join('+')}:${row.version ?? '-'}`).join(' ')])).toEqual([
            ['Newtonsoft.Json', '13.0.1', undefined],
            ['Serilog', '4.0.0', 'net10.0:4.0.0 net8.0:3.1.1'],
            ['System.Memory', '4.5.5', undefined],
            ['Polly', '8.0.0', 'net10.0:- net8.0:8.0.0'],
        ]);
        expect(packages[3]).toMatchObject({ projectPath: project, projectName: 'Lib', versionSource: 'project', versionFile: project });
    });

    it('nothing changes for one framework or under Central Package Management', () => {
        const packages = [entry('Serilog', '3.1.1')];
        expect(withFrameworkRows(packages, { path: project, name: 'Lib', frameworks: ['net8.0'], content: lib })).toBe(packages);
        expect(withFrameworkRows(packages, { path: project, name: 'Lib', frameworks: ['net8.0', 'net10.0'], content: lib, centrallyManaged: true })).toBe(packages);
    });

    it('the project manager lists each package once, with the versions of both frameworks (dotnet list package has one entry per framework)', async () => {
        fs.writeFileSync(project, lib);
        const perFramework = (framework: string, serilog: string) => ({
            framework, topLevelPackages: [{ id: 'Newtonsoft.Json', requestedVersion: '13.0.1', resolvedVersion: '13.0.1' }, { id: 'Serilog', requestedVersion: serilog, resolvedVersion: serilog }],
        });
        execDotnetMock.mockResolvedValue({ stdout: JSON.stringify({ projects: [{ path: project, frameworks: [perFramework('net10.0', '4.0.0'), perFramework('net8.0', '3.1.1')] }] }), stderr: '' });

        const packages = await PackageInstalledService.getProjectPackagesListed(project);

        expect(packages.map(pkg => `${pkg.id} ${pkg.currentVersion} ${pkg.frameworkRows?.length ?? 0}`)).toEqual(['Newtonsoft.Json 13.0.1 0', 'Serilog 3.1.1 2', 'Newtonsoft.Json 13.0.1 0', 'Polly 8.0.0 2']);
    });
});
