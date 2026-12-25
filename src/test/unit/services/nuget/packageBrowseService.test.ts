// Browse: where the package sources come from (dotnet CLI, else the nuget.config files), searching them, package details
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

vi.mock('vscode', () => ({ workspace: { workspaceFolders: undefined }, window: {}, commands: {}, env: {} }));
vi.mock('../../../../services/shared/settings', () => ({ Settings: { nugetPackageSources: () => false } }));

const mockDirs = { configStart: '', home: '' };
// The user's folder is the test's own (os.homedir() does not follow process.env in a test)
vi.mock('os', async () => ({
    ...(await vi.importActual<typeof import('os')>('os')),
    homedir: () => mockDirs.home
}));
vi.mock('../../../../services/nuget/feedAuth', () => ({ configStartDir: () => mockDirs.configStart }));
vi.mock('../../../../services/nuget/dotnetCli', async () => ({
    ...(await vi.importActual<typeof import('../../../../services/nuget/dotnetCli')>('../../../../services/nuget/dotnetCli')),
    execDotnet: vi.fn()
}));
vi.mock('../../../../services/nuget/nugetCredentialManager', () => ({
    NuGetCredentialManager: { getSourceToken: vi.fn(async (source: { name: string }) => `token-of-${source.name}`) },
}));
vi.mock('../../../../services/nuget/nugetV3Service', () => ({
    NuGetV3Service: { searchPackages: vi.fn(), lookupPackageDetails: vi.fn() },
}));
// No shell commands for finding config files (a `find .` from the extension host's folder could scan the whole disk)
const mockShell: string[] = [];
vi.mock('child_process', () => ({
    execFile: () => undefined,
    exec: (command: string, _options: unknown, callback: (error: Error | null, result?: unknown) => void) => {
        mockShell.push(command);
        callback(null, { stdout: '', stderr: '' });
    },
}));
// The open solution's projects: their folders may have a nuget.config of their own
const mockProjects: string[] = [];
vi.mock('../../../../services/solution/solutionService', () => ({
    SolutionService: { getActiveSolution: () => ({ projects: new Map(mockProjects.map(p => [p, {}])) }) },
}));

import { execDotnet } from '../../../../services/nuget/dotnetCli';
import { userConfigDir } from '../../../../services/nuget/nugetCredentials';
import { NuGetV3Service } from '../../../../services/nuget/nugetV3Service';
import { PackageBrowseService } from '../../../../services/nuget/packageBrowseService';

const execDotnetMock = execDotnet as Mock;
const v3 = NuGetV3Service as unknown as { searchPackages: Mock; lookupPackageDetails: Mock };
const nugetOrg = { name: 'nuget.org', url: 'https://api.nuget.org/v3/index.json', enabled: true, isLocal: false };

/** dotnet could not be started (not installed, not on PATH) */
const cliMissing = () => Object.assign(new Error('spawn dotnet ENOENT'), { code: 'ENOENT' });

let dir: string;
let outside: string;
let home: string;
let savedEnv: NodeJS.ProcessEnv;
/** The user config of the test's own HOME (never the real one); without sources unless given */
function writeUserConfig(content = '<configuration><packageSources /></configuration>') {
    const userDir = userConfigDir();
    if (!userDir.startsWith(outside)) {
        throw new Error(`not the test's user config: ${userDir}`);
    }
    fs.mkdirSync(userDir, { recursive: true });
    fs.writeFileSync(path.join(userDir, 'NuGet.Config'), content);
}
beforeEach(() => {
    dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shinobi-browse-')));
    mockDirs.configStart = dir;
    // The configs NuGet reads outside the solution, the user's (one without sources) and the machine-wide ones: in a folder of the test
    outside = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'shinobi-browse-home-')));
    home = path.join(outside, 'home');
    mockDirs.home = home;
    savedEnv = { ...process.env };
    // os.homedir() reads HOME (USERPROFILE on Windows); the user config is under APPDATA there; machine-wide: NUGET_COMMON_APPLICATION_DATA, ProgramFiles(x86) on Windows
    Object.assign(process.env, { HOME: home, USERPROFILE: home, APPDATA: path.join(outside, 'appdata'), NUGET_COMMON_APPLICATION_DATA: path.join(outside, 'machine'),
        'ProgramFiles(x86)': path.join(outside, 'machine') });
    mockShell.length = 0;
    mockProjects.length = 0;
    PackageBrowseService.invalidateSources();
    execDotnetMock.mockReset();
    v3.searchPackages.mockReset();
    v3.lookupPackageDetails.mockReset();
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
    process.env = savedEnv;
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
        writeUserConfig();
        execDotnetMock.mockRejectedValue(cliMissing());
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
        writeUserConfig();
        execDotnetMock.mockRejectedValue(cliMissing());
        fs.mkdirSync(path.join(dir, 'src', 'App'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'src', 'App', 'nuget.config'),
            '<configuration><packageSources><add key="AppFeed" value="https://app/index.json" /></packageSources></configuration>');
        mockProjects.push(path.join(dir, 'src', 'App', 'App.csproj'), path.join(dir, 'src', 'Other', 'Other.csproj'));

        const sources = await PackageBrowseService.getPackageSources();

        expect(sources.map(source => source.name)).toEqual(['AppFeed']);
        expect(mockShell).toEqual([]);
    });

    it('reads the solution folder\'s config, not the folder the extension host runs in, whatever its spelling (NuGet.Config)', async () => {
        writeUserConfig();
        execDotnetMock.mockRejectedValue(cliMissing());
        const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'shinobi-cwd-'));
        fs.writeFileSync(path.join(elsewhere, 'nuget.config'), '<configuration><packageSources><add key="Wrong" value="https://wrong/index.json" /></packageSources></configuration>');
        fs.writeFileSync(path.join(dir, 'NuGet.Config'), '<configuration><packageSources><add key="Right" value="https://right/index.json" /></packageSources></configuration>');
        const cwd = vi.spyOn(process, 'cwd').mockReturnValue(elsewhere);
        try {
            expect((await PackageBrowseService.getPackageSources()).map(source => source.name)).toEqual(['Right']);
        } finally {
            cwd.mockRestore();
            fs.rmSync(elsewhere, { recursive: true, force: true });
        }
    });

    // #188: nuget.org only where NuGet would use it, never as a stand-in for a configuration that lists no source
    it('has no source when dotnet lists none (a <clear/> without feeds): no nuget.org of its own', async () => {
        execDotnetMock.mockResolvedValue({ stdout: 'No sources found.\n', stderr: '' });
        fs.writeFileSync(path.join(dir, 'nuget.config'), '<configuration><packageSources><clear /></packageSources></configuration>');

        expect(await PackageBrowseService.getPackageSources()).toEqual([]);
    });

    it('honours <clear/> when it reads the configs itself: the user config\'s nuget.org is gone, the internal feed stays', async () => {
        execDotnetMock.mockRejectedValue(cliMissing());
        writeUserConfig('<configuration><packageSources><add key="nuget.org" value="https://api.nuget.org/v3/index.json" /></packageSources></configuration>');
        fs.writeFileSync(path.join(dir, 'NuGet.Config'),
            '<configuration><packageSources><clear /><add key="Internal" value="https://pkgs.company/index.json" /></packageSources></configuration>');

        expect(await PackageBrowseService.getPackageSources()).toEqual([{ name: 'Internal', url: 'https://pkgs.company/index.json', enabled: true, isLocal: false }]);
    });

    it('merges the configs as NuGet does when it reads them itself: the user config\'s sources, the closer config\'s disabled ones', async () => {
        execDotnetMock.mockRejectedValue(cliMissing());
        writeUserConfig('<configuration><packageSources><add key="nuget.org" value="https://api.nuget.org/v3/index.json" /></packageSources></configuration>');
        fs.writeFileSync(path.join(dir, 'NuGet.Config'), '<configuration><packageSources><add key="Internal" value="https://pkgs.company/index.json" /></packageSources>'
            + '<disabledPackageSources><add key="nuget.org" value="true" /></disabledPackageSources></configuration>');

        expect(await PackageBrowseService.getPackageSources()).toEqual([
            { ...nugetOrg, enabled: false },
            { name: 'Internal', url: 'https://pkgs.company/index.json', enabled: true, isLocal: false },
        ]);
    });

    it('takes nuget.org only when there is no config at all (NuGet\'s default user config), as NuGet does', async () => {
        execDotnetMock.mockRejectedValue(cliMissing());

        expect(await PackageBrowseService.getPackageSources()).toEqual([nugetOrg]);
    });

    it('has no source when the configs list none, and does not add nuget.org', async () => {
        execDotnetMock.mockRejectedValue(cliMissing());
        writeUserConfig('<configuration><packageSources><clear /></packageSources></configuration>');
        fs.writeFileSync(path.join(dir, 'nuget.config'), '<configuration><config /></configuration>');

        expect(await PackageBrowseService.getPackageSources()).toEqual([]);
    });

    it('fails with dotnet\'s reason when dotnet cannot read the configuration (an invalid NuGet.Config): no nuget.org instead', async () => {
        execDotnetMock.mockRejectedValue(Object.assign(new Error('Command failed: dotnet nuget list source'), {
            code: 1, stdout: 'error: NuGet.Config is not valid XML. Path: \'/w/NuGet.Config\'.\n', stderr: '',
        }));

        await expect(PackageBrowseService.getPackageSources()).rejects.toThrow(/NuGet\.Config is not valid XML/);
    });
});

describe('PackageBrowseService.searchPackages', () => {
    beforeEach(() => {
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([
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
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([
            nugetOrg, { name: 'Company', url: 'https://company/index.json', enabled: true, isLocal: false }]);

        const results = await PackageBrowseService.searchPackages({ query: 'serilog' });

        expect(results.map(pkg => pkg.id)).toEqual(['Serilog']);
    });

    it('shows at most the number of results asked for, 20 by default', async () => {
        v3.searchPackages.mockResolvedValue(Array.from({ length: 30 }, (_, i) => ({ id: `Pkg${i}`, currentVersion: '1.0.0', versions: [] })));
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([nugetOrg]);

        expect(await PackageBrowseService.searchPackages({ query: 'pkg' })).toHaveLength(20);
        expect(await PackageBrowseService.searchPackages({ query: 'pkg', take: 5 })).toHaveLength(5);
    });

    // #188: the search text goes only to the configured sources
    it('fails with the reason when the sources cannot be read, and asks nobody (no nuget.org instead)', async () => {
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockRejectedValue(new Error('broken config'));

        await expect(PackageBrowseService.searchPackages({ query: 'serilog' })).rejects.toThrow('broken config');
        expect(v3.searchPackages).not.toHaveBeenCalled();
    });

    it('says there is no source to search when the configuration lists no enabled feed or folder, and asks nobody', async () => {
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([
            // an enabled folder is searched (read from disk, 1.7): only a disabled one leaves nothing to search
            { name: 'Folder', url: '/srv/packages', enabled: false, isLocal: true },
            { ...nugetOrg, enabled: false },
        ]);

        await expect(PackageBrowseService.searchPackages({ query: 'serilog' })).rejects.toThrow(/No package source/);
        expect(v3.searchPackages).not.toHaveBeenCalled();
    });

    it('with <clear/> and an internal feed, searches the internal feed only', async () => {
        execDotnetMock.mockRejectedValue(cliMissing());
        writeUserConfig('<configuration><packageSources><add key="nuget.org" value="https://api.nuget.org/v3/index.json" /></packageSources></configuration>');
        fs.writeFileSync(path.join(dir, 'NuGet.Config'),
            '<configuration><packageSources><clear /><add key="Internal" value="https://pkgs.company/index.json" /></packageSources></configuration>');
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockRestore();
        v3.searchPackages.mockResolvedValue([{ id: 'Company.Core', currentVersion: '1.0.0', versions: [] }]);

        expect((await PackageBrowseService.searchPackages({ query: 'company' })).map(pkg => pkg.id)).toEqual(['Company.Core']);
        expect(v3.searchPackages.mock.calls.map(([url]) => url)).toEqual(['https://pkgs.company/index.json']);
    });

    it('fails with the reason when the search fails in an unexpected way, and does not ask nuget.org instead', async () => {
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([{ name: 'Internal', url: 'https://pkgs.company/index.json', enabled: true, isLocal: false }]);
        vi.spyOn(PackageBrowseService as any, 'deduplicatePackages').mockImplementation(() => { throw new Error('unexpected'); });
        v3.searchPackages.mockResolvedValue([{ id: 'Company.Core', currentVersion: '1.0.0', versions: [] }]);

        await expect(PackageBrowseService.searchPackages({ query: 'company' })).rejects.toThrow('unexpected');
        expect(v3.searchPackages.mock.calls.map(([url]) => url)).toEqual(['https://pkgs.company/index.json']);
    });
});

describe('PackageBrowseService.getPackageDetails', () => {
    it('looks the package up in every configured source', async () => {
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([nugetOrg]);
        v3.lookupPackageDetails.mockResolvedValue({ package: { id: 'Serilog', currentVersion: '4.0.0', versions: ['4.0.0'] }, failures: [] });

        const details = await PackageBrowseService.getPackageDetails('Serilog');

        expect(details?.currentVersion).toBe('4.0.0');
        expect(v3.lookupPackageDetails).toHaveBeenCalledWith('Serilog', [nugetOrg]);
    });

    it('looks only in the source given', async () => {
        const company = { name: 'Company', url: 'https://company/index.json', enabled: true, isLocal: false };
        const sources = vi.spyOn(PackageBrowseService, 'getPackageSources');
        v3.lookupPackageDetails.mockResolvedValue({ package: null, failures: [] });

        await PackageBrowseService.getPackageDetails('Company.Core', company);

        expect(v3.lookupPackageDetails).toHaveBeenCalledWith('Company.Core', [company]);
        expect(sources).not.toHaveBeenCalled();
    });

    it('has no details when the feed or the sources fail (e.g. offline at startup)', async () => {
        vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([nugetOrg]);
        v3.lookupPackageDetails.mockRejectedValue(new Error('offline'));
        expect(await PackageBrowseService.getPackageDetails('Serilog')).toBeNull();

        vi.spyOn(PackageBrowseService, 'getPackageSources').mockRejectedValue(new Error('broken config'));
        expect(await PackageBrowseService.getPackageDetails('Serilog')).toBeNull();
    });
});
