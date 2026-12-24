// Browse: where the package sources come from (dotnet CLI, else the nuget.config files), searching them, package details
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

jest.mock('vscode', () => ({ workspace: { workspaceFolders: undefined }, window: {}, commands: {}, env: {} }), { virtual: true });
jest.mock('../../../../services/shared/settings', () => ({ Settings: { nugetPackageSources: () => false } }));

const mockDirs = { configStart: '' };
jest.mock('../../../../services/nuget/feedAuth', () => ({ configStartDir: () => mockDirs.configStart }));
jest.mock('../../../../services/nuget/dotnetCli', () => ({ execDotnet: jest.fn() }));
jest.mock('../../../../services/nuget/nugetCredentialManager', () => ({
    NuGetCredentialManager: { getSourceToken: jest.fn(async (source: { name: string }) => `token-of-${source.name}`) },
}));
jest.mock('../../../../services/nuget/nugetV3Service', () => ({
    NuGetV3Service: { searchPackages: jest.fn(), getPackageDetails: jest.fn() },
}));
// No shell commands for finding config files (a `find .` from the extension host's folder could scan the whole disk)
const mockShell: string[] = [];
jest.mock('child_process', () => ({
    exec: (command: string, _options: unknown, callback: (error: Error | null, result?: unknown) => void) => {
        mockShell.push(command);
        callback(null, { stdout: '', stderr: '' });
    },
}));
// The open solution's projects: their folders may have a nuget.config of their own
const mockProjects: string[] = [];
jest.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: { getActiveSolution: () => ({ projects: new Map(mockProjects.map(p => [p, {}])) }) },
}));

import { execDotnet } from '../../../../services/nuget/dotnetCli';
import { NuGetV3Service } from '../../../../services/nuget/nugetV3Service';
import { PackageBrowseService } from '../../../../services/nuget/packageBrowseService';

const execDotnetMock = execDotnet as jest.Mock;
const v3 = NuGetV3Service as unknown as { searchPackages: jest.Mock; getPackageDetails: jest.Mock };
const nugetOrg = { name: 'nuget.org', url: 'https://api.nuget.org/v3/index.json', enabled: true, isLocal: false };

let dir: string;
beforeEach(() => {
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shinobi-browse-')));
    mockDirs.configStart = dir;
    mockShell.length = 0;
    mockProjects.length = 0;
    PackageBrowseService.invalidateSources();
    execDotnetMock.mockReset();
    v3.searchPackages.mockReset();
    v3.getPackageDetails.mockReset();
    jest.spyOn(process, 'cwd').mockReturnValue(dir);
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
    jest.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
});

describe('PackageBrowseService.getPackageSources', () => {
    it('lists the sources dotnet reports, asking for them in English from the solution folder', async () => {
        execDotnetMock.mockResolvedValue({
            stdout: 'Registered Sources:\n  1.  nuget.org [Enabled]\n      https://api.nuget.org/v3/index.json\n  2.  Company [Disabled]\n      https://pkgs.company/index.json\n',
            stderr: '',
        });

        const sources = await PackageBrowseService.getPackageSources();

        expect(sources).toEqual([nugetOrg, { name: 'Company', url: 'https://pkgs.company/index.json', enabled: false, isLocal: false }]);
        const [args, options] = execDotnetMock.mock.calls[0];
        expect(args).toEqual(['nuget', 'list', 'source', '--format', 'detailed']);
        expect(options.cwd).toBe(dir);
        expect(options.env.DOTNET_CLI_UI_LANGUAGE).toBe('en');
    });

    it('adds the sources of the solution-level .nuget/NuGet.Config that Visual Studio reads and dotnet does not', async () => {
        execDotnetMock.mockResolvedValue({ stdout: '  1.  nuget.org [Enabled]\n      https://api.nuget.org/v3/index.json\n', stderr: '' });
        fs.mkdirSync(path.join(dir, '.nuget'));
        fs.writeFileSync(path.join(dir, '.nuget', 'NuGet.Config'),
            '<configuration><packageSources><add key="Legacy" value="https://legacy/index.json" /></packageSources></configuration>');

        const names = (await PackageBrowseService.getPackageSources()).map(source => source.name);

        expect(names).toEqual(expect.arrayContaining(['nuget.org', 'Legacy']));
    });

    it('reads the nuget.config files itself when dotnet cannot list the sources', async () => {
        execDotnetMock.mockRejectedValue(new Error('dotnet not found'));
        fs.writeFileSync(path.join(dir, 'nuget.config'), `<?xml version="1.0"?>
<configuration>
  <packageSources>
    <add key="Company" value="https://pkgs.company/index.json" />
    <add value="./local-packages" key="Local" />
    <add key="Off" value="https://off/index.json" />
  </packageSources>
  <disabledPackageSources>
    <add key="Off" value="true" />
  </disabledPackageSources>
</configuration>`);

        const sources = await PackageBrowseService.getPackageSources();

        // a folder's relative path is resolved against the config's folder, as NuGet does; disabledPackageSources is read
        expect(sources).toEqual([
            { name: 'Company', url: 'https://pkgs.company/index.json', enabled: true, isLocal: false },
            { name: 'Local', url: path.join(dir, 'local-packages'), enabled: true, isLocal: true },
            { name: 'Off', url: 'https://off/index.json', enabled: false, isLocal: false },
        ]);
    });

    it('also reads the nuget.config next to a project', async () => {
        execDotnetMock.mockResolvedValue({ stdout: '', stderr: '' });
        fs.mkdirSync(path.join(dir, 'src', 'App'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'src', 'App', 'nuget.config'),
            '<configuration><packageSources><add key="AppFeed" value="https://app/index.json" /></packageSources></configuration>');
        mockProjects.push(path.join(dir, 'src', 'App', 'App.csproj'), path.join(dir, 'src', 'Other', 'Other.csproj'));

        const sources = await PackageBrowseService.getPackageSources();

        expect(sources.map(source => source.name)).toEqual(['AppFeed']);
        expect(mockShell).toEqual([]);
    });

    it('reads the solution folder\'s config, not the folder the extension host runs in, whatever its spelling (NuGet.Config)', async () => {
        execDotnetMock.mockResolvedValue({ stdout: '', stderr: '' });
        const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'shinobi-cwd-'));
        fs.writeFileSync(path.join(elsewhere, 'nuget.config'), '<configuration><packageSources><add key="Wrong" value="https://wrong/index.json" /></packageSources></configuration>');
        fs.writeFileSync(path.join(dir, 'NuGet.Config'), '<configuration><packageSources><add key="Right" value="https://right/index.json" /></packageSources></configuration>');
        const cwd = jest.spyOn(process, 'cwd').mockReturnValue(elsewhere);
        try {
            expect((await PackageBrowseService.getPackageSources()).map(source => source.name)).toEqual(['Right']);
        } finally {
            cwd.mockRestore();
            fs.rmSync(elsewhere, { recursive: true, force: true });
        }
    });

    it('falls back to nuget.org when no source is configured anywhere', async () => {
        execDotnetMock.mockResolvedValue({ stdout: '', stderr: '' });
        fs.writeFileSync(path.join(dir, 'nuget.config'), '<configuration><config /></configuration>');

        expect(await PackageBrowseService.getPackageSources()).toEqual([nugetOrg]);
    });
});

describe('PackageBrowseService.searchPackages', () => {
    beforeEach(() => {
        jest.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([
            nugetOrg,
            { name: 'Old nuget.org', url: 'https://www.nuget.org/api/v2/', enabled: true, isLocal: false },
        ]);
    });

    it('does not search for less than two characters', async () => {
        expect(await PackageBrowseService.searchPackages({ query: ' s ' })).toEqual([]);
        expect(await PackageBrowseService.searchPackages({ query: '' })).toEqual([]);
        expect(v3.searchPackages).not.toHaveBeenCalled();
    });

    it('searches each feed with its credentials, an old nuget.org V2 address through V3, and tells where a result came from', async () => {
        v3.searchPackages.mockImplementation(async (url: string, _options: unknown, token: string) =>
            [{ id: token === 'token-of-nuget.org' ? 'Serilog' : 'Serilog.Sinks.File', currentVersion: '1.0.0', versions: ['1.0.0'], url }]);

        const results = await PackageBrowseService.searchPackages({ query: 'serilog' });

        expect(v3.searchPackages.mock.calls.map(([url, , token]) => `${url} ${token}`).sort()).toEqual([
            'https://api.nuget.org/v3/index.json token-of-Old nuget.org',
            'https://api.nuget.org/v3/index.json token-of-nuget.org',
        ]);
        expect(results.map(pkg => `${pkg.id} ${pkg.source}`).sort()).toEqual(['Serilog nuget.org', 'Serilog.Sinks.File Old nuget.org']);
    });

    it('keeps the results of the other feeds when one feed fails', async () => {
        v3.searchPackages.mockImplementation(async (url: string) => {
            if (url.includes('company')) {
                throw new Error('401');
            }
            return [{ id: 'Serilog', currentVersion: '4.0.0', versions: ['4.0.0'] }];
        });
        jest.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([
            nugetOrg, { name: 'Company', url: 'https://company/index.json', enabled: true, isLocal: false }]);

        const results = await PackageBrowseService.searchPackages({ query: 'serilog' });

        expect(results.map(pkg => pkg.id)).toEqual(['Serilog']);
    });

    it('shows at most the number of results asked for, 20 by default', async () => {
        v3.searchPackages.mockResolvedValue(Array.from({ length: 30 }, (_, i) => ({ id: `Pkg${i}`, currentVersion: '1.0.0', versions: [] })));
        jest.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([nugetOrg]);

        expect(await PackageBrowseService.searchPackages({ query: 'pkg' })).toHaveLength(20);
        expect(await PackageBrowseService.searchPackages({ query: 'pkg', take: 5 })).toHaveLength(5);
    });

    it('searches nuget.org directly when the sources cannot be read', async () => {
        jest.spyOn(PackageBrowseService, 'getPackageSources').mockRejectedValue(new Error('broken config'));
        v3.searchPackages.mockResolvedValue([{ id: 'Serilog', currentVersion: '4.0.0', versions: [] }]);

        const results = await PackageBrowseService.searchPackages({ query: 'serilog' });

        expect(results.map(pkg => pkg.id)).toEqual(['Serilog']);
        expect(v3.searchPackages).toHaveBeenCalledWith('https://api.nuget.org/v3/index.json', { query: 'serilog' }, 'token-of-nuget.org');
    });

    it('finds nothing when even nuget.org cannot be reached', async () => {
        jest.spyOn(PackageBrowseService, 'getPackageSources').mockRejectedValue(new Error('broken config'));
        v3.searchPackages.mockRejectedValue(new Error('offline'));

        expect(await PackageBrowseService.searchPackages({ query: 'serilog' })).toEqual([]);
    });
});

describe('PackageBrowseService.getPackageDetails', () => {
    it('looks the package up in every configured source', async () => {
        jest.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([nugetOrg]);
        v3.getPackageDetails.mockResolvedValue({ id: 'Serilog', currentVersion: '4.0.0', versions: ['4.0.0'] });

        const details = await PackageBrowseService.getPackageDetails('Serilog');

        expect(details?.currentVersion).toBe('4.0.0');
        expect(v3.getPackageDetails).toHaveBeenCalledWith('Serilog', [nugetOrg]);
    });

    it('looks only in the source given', async () => {
        const company = { name: 'Company', url: 'https://company/index.json', enabled: true, isLocal: false };
        const sources = jest.spyOn(PackageBrowseService, 'getPackageSources');
        v3.getPackageDetails.mockResolvedValue(null);

        await PackageBrowseService.getPackageDetails('Company.Core', company);

        expect(v3.getPackageDetails).toHaveBeenCalledWith('Company.Core', [company]);
        expect(sources).not.toHaveBeenCalled();
    });

    it('has no details when the feed or the sources fail (e.g. offline at startup)', async () => {
        jest.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([nugetOrg]);
        v3.getPackageDetails.mockRejectedValue(new Error('offline'));
        expect(await PackageBrowseService.getPackageDetails('Serilog')).toBeNull();

        jest.spyOn(PackageBrowseService, 'getPackageSources').mockRejectedValue(new Error('broken config'));
        expect(await PackageBrowseService.getPackageDetails('Serilog')).toBeNull();
    });
});
