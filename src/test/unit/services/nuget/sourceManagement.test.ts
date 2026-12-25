vi.mock('vscode', () => ({ workspace: { workspaceFolders: [] }, window: {}, commands: {}, env: {} }));
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));

import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { hasDotnet, withDotnet } from '../../testSupport/dotnet';
import { addSource, addSourceArgs, definingFile, enableSourceArgs, listManagedSources, removeSource, removeSourceArgs, setSourceEnabled, sourceProblem } from '../../../../services/nuget/sourceManagement';
import { machineWideConfigDir, machineWideConfigFiles, userConfigDir } from '../../../../services/nuget/nugetCredentials';
import * as nugetCredentials from '../../../../services/nuget/nugetCredentials';
import { PackageBrowseService } from '../../../../services/nuget/packageBrowseService';
import * as nugetCaches from '../../../../services/nuget/nugetCaches';
import * as dotnetCli from '../../../../services/nuget/dotnetCli';

describe('definingFile', () => {
    const solution = { path: '/repo/nuget.config', content: '<configuration><packageSources><add key="Company Feed" value="https://c/index.json" /></packageSources></configuration>' };
    const user = { path: '/home/u/.nuget/NuGet/NuGet.Config', content: `<configuration><packageSources>
        <!-- <add key="Old" value="x" /> -->
        <add key='nuget.org' value="https://api.nuget.org/v3/index.json" />
    </packageSources><disabledPackageSources><add key="Company Feed" value="true" /></disabledPackageSources></configuration>` };

    it('finds the closest file that adds the source, case-insensitively, ignoring comments and the disabled list', () => {
        expect(definingFile([solution, user], 'company feed')).toBe('/repo/nuget.config');
        expect(definingFile([solution, user], 'NuGet.org')).toBe('/home/u/.nuget/NuGet/NuGet.Config');
        expect(definingFile([solution, user], 'Old')).toBeUndefined();
        expect(definingFile([], 'x')).toBeUndefined();
    });
});

describe('source management', () => {
    it('refuses empty, duplicate and unusable sources', () => {
        expect(sourceProblem('', 'https://x/index.json', [])).toBe('Enter a name');
        expect(sourceProblem('Feed', '', [])).toMatch(/^Enter the address/);
        expect(sourceProblem('feed', 'https://x/index.json', ['Feed'])).toBe('A source named feed exists');
        expect(sourceProblem('Feed', 'ftp://x', [])).toMatch(/^Use an https/);
        expect(sourceProblem('Feed', 'https://x/index.json', [])).toBeUndefined();
        expect(sourceProblem('Local', path.resolve('/srv/packages'), [])).toBeUndefined();
    });

    it('takes a folder in any form Visual Studio does, on every system: C:\\, a UNC share, a POSIX path, a file: URL; not a relative path', () => {
        expect(sourceProblem('Local', 'C:\\packages', [])).toBeUndefined();
        expect(sourceProblem('Share', '\\\\server\\share\\packages', [])).toBeUndefined();
        expect(sourceProblem('Posix', '/srv/packages', [])).toBeUndefined();
        expect(sourceProblem('Url', 'file:///srv/packages', [])).toBeUndefined();
        expect(sourceProblem('Relative', 'packages', [])).toMatch(/^Use an https/);
    });

    it('builds the dotnet nuget commands', () => {
        expect(addSourceArgs(' Feed ', ' https://x/index.json ', '/repo/nuget.config')).toEqual(['nuget', 'add', 'source', 'https://x/index.json', '--name', 'Feed', '--configfile', '/repo/nuget.config']);
        expect(addSourceArgs('Feed', 'https://x/index.json')).toEqual(['nuget', 'add', 'source', 'https://x/index.json', '--name', 'Feed']);
        expect(removeSourceArgs('Feed', '/repo/nuget.config')).toEqual(['nuget', 'remove', 'source', 'Feed', '--configfile', '/repo/nuget.config']);
        expect(enableSourceArgs('Feed', false)).toEqual(['nuget', 'disable', 'source', 'Feed']);
        expect(enableSourceArgs('Feed', true)).toEqual(['nuget', 'enable', 'source', 'Feed']);
        expect(enableSourceArgs('Feed', false, '/repo/nuget.config')).toEqual(['nuget', 'disable', 'source', 'Feed', '--configfile', '/repo/nuget.config']);
    });

    describe('enable and disable', () => {
        // dotnet is mocked: run for real, a regression would write into the real user's config
        let dir: string;
        let exec: MockInstance;
        const saved = { HOME: process.env.HOME, APPDATA: process.env.APPDATA, NUGET_COMMON_APPLICATION_DATA: process.env.NUGET_COMMON_APPLICATION_DATA };
        const config = (sources: string) => `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n${sources}  </packageSources>\n</configuration>\n`;
        beforeEach(() => {
            dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuget-enable-'));
            process.env.HOME = path.join(dir, 'home');
            process.env.APPDATA = path.join(dir, 'home', 'AppData', 'Roaming');
            process.env.NUGET_COMMON_APPLICATION_DATA = path.join(dir, 'common');
            fs.mkdirSync(userConfigDir(), { recursive: true });
            fs.writeFileSync(path.join(userConfigDir(), 'NuGet.Config'), config('    <add key="nuget.org" value="https://api.nuget.org/v3/index.json" />\n'));
            fs.mkdirSync(path.join(dir, 'sln'));
            fs.writeFileSync(path.join(dir, 'sln', 'nuget.config'), config('    <clear />\n    <add key="Team" value="/srv/team" />\n'));
            exec = vi.spyOn(dotnetCli, 'execDotnet').mockResolvedValue({ stdout: '', stderr: '' } as any);
            vi.spyOn(nugetCaches, 'invalidateNuGetCaches').mockResolvedValue();
            vi.spyOn(PackageBrowseService, 'getPackageSources').mockResolvedValue([
                { name: 'Team', url: '/srv/team', enabled: true },
                { name: 'Machine', url: 'https://machine/index.json', enabled: true },
                { name: 'nuget.org', url: 'https://api.nuget.org/v3/index.json', enabled: true },
            ] as any);
        });
        afterEach(() => {
            vi.restoreAllMocks();
            for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
            const machine = path.join(dir, 'common', 'NuGet', 'Config', 'Company.config');
            if (fs.existsSync(machine)) fs.chmodSync(machine, 0o644);
            fs.rmSync(dir, { recursive: true, force: true });
        });

        it('names the config that adds the source: without --configfile the file dotnet changes is its own choice', async () => {
            await setSourceEnabled('Team', false, path.join(dir, 'sln'));
            expect(exec.mock.calls[0][0]).toEqual(['nuget', 'disable', 'source', 'Team', '--configfile', path.join(dir, 'sln', 'nuget.config')]);
            await setSourceEnabled('nuget.org', true, path.join(dir, 'sln'));
            expect(exec.mock.calls[1][0]).toEqual(['nuget', 'enable', 'source', 'nuget.org', '--configfile', path.join(userConfigDir(), 'NuGet.Config')]);
        });

        const writableMatters = process.platform !== 'win32' && typeof process.getuid === 'function' && process.getuid() !== 0 ? it : it.skip;
        writableMatters('says that a machine-wide file it cannot write needs administrator rights, and runs nothing', async () => {
            const machineDir = path.join(dir, 'common', 'NuGet', 'Config');
            fs.mkdirSync(machineDir, { recursive: true });
            const machine = path.join(machineDir, 'Company.config');
            fs.writeFileSync(machine, config('    <add key="Machine" value="https://machine/index.json" />\n'));
            fs.chmodSync(machine, 0o444);
            vi.spyOn(nugetCredentials, 'machineWideConfigFiles').mockReturnValue([machine]);
            await expect(setSourceEnabled('Machine', false, path.join(dir, 'sln'))).rejects.toThrow(/Machine[\s\S]*Company\.config[\s\S]*administrator/);
            expect(exec).not.toHaveBeenCalled();
        });
    });

    withDotnet('adds a source to a nuget.config next to the solution, creating the file', async () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuget-sources-'));
        try {
            await addSource('Company Feed', 'https://pkgs.example.org/v3/index.json', 'solution', dir);
            const written = fs.readFileSync(path.join(dir, 'nuget.config'), 'utf8');
            expect(written).toContain('<add key="Company Feed" value="https://pkgs.example.org/v3/index.json" />');
            await expect(addSource('Company Feed', 'https://other.example.org/index.json', 'solution', dir)).rejects.toThrow();
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }, 60000);

    it('names the user\'s NuGet.Config for Your NuGet.Config: without it dotnet writes into a solution nuget.config that has <clear />', async () => {
        // dotnet is not run here: run for real, a regression would write into the real user's config
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuget-sources-'));
        const saved = { HOME: process.env.HOME, APPDATA: process.env.APPDATA };
        const exec = vi.spyOn(dotnetCli, 'execDotnet').mockResolvedValue({ stdout: '', stderr: '' } as any);
        vi.spyOn(nugetCaches, 'invalidateNuGetCaches').mockResolvedValue();
        try {
            process.env.HOME = path.join(dir, 'home');
            process.env.APPDATA = path.join(dir, 'home', 'AppData', 'Roaming');
            await addSource('Mine', path.join(dir, 'packages'), 'user', path.join(dir, 'sln'));
            const userConfig = path.join(userConfigDir(), 'NuGet.Config');
            expect(exec.mock.calls[0][0]).toEqual(['nuget', 'add', 'source', path.join(dir, 'packages'), '--name', 'Mine', '--configfile', userConfig]);
            // created when missing, as dotnet needs the file to exist
            expect(fs.existsSync(userConfig)).toBe(true);
        } finally {
            vi.restoreAllMocks();
            for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('machine-wide NuGet config (#41)', () => {
    // NuGet.Client NuGetEnvironment.GetFolderPath(SpecialFolder.CommonApplicationData): macOS is fixed, the variable is read on Linux only
    it('is where NuGet looks for it: NUGET_COMMON_APPLICATION_DATA or /etc/opt on Linux, /Library/Application Support on macOS, Program Files (x86) on Windows', () => {
        expect(machineWideConfigDir({ NUGET_COMMON_APPLICATION_DATA: '/srv/common' }, 'linux')).toBe(path.join('/srv/common', 'NuGet', 'Config'));
        expect(machineWideConfigDir({}, 'linux')).toBe(path.join('/etc/opt', 'NuGet', 'Config'));
        expect(machineWideConfigDir({}, 'darwin')).toBe(path.join('/Library/Application Support', 'NuGet', 'Config'));
        expect(machineWideConfigDir({ NUGET_COMMON_APPLICATION_DATA: '/srv/common' }, 'darwin')).toBe(path.join('/Library/Application Support', 'NuGet', 'Config'));
        expect(machineWideConfigDir({ 'ProgramFiles(x86)': 'C:/PF86', ProgramFiles: 'C:/PF' }, 'win32')).toBe(path.join('C:/PF86', 'NuGet', 'Config'));
        expect(machineWideConfigDir({ ProgramFiles: 'C:/PF' }, 'win32')).toBe(path.join('C:/PF', 'NuGet', 'Config'));
    });

    it('lists the .config files of that folder', () => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuget-machine-'));
        try {
            const config = path.join(dir, 'NuGet', 'Config');
            fs.mkdirSync(config, { recursive: true });
            fs.writeFileSync(path.join(config, 'b.config'), '<configuration />');
            fs.writeFileSync(path.join(config, 'A.Config'), '<configuration />');
            fs.writeFileSync(path.join(config, 'readme.txt'), '');
            expect(machineWideConfigFiles({ NUGET_COMMON_APPLICATION_DATA: dir }, 'linux')).toEqual([path.join(config, 'A.Config'), path.join(config, 'b.config')]);
            expect(machineWideConfigFiles({ NUGET_COMMON_APPLICATION_DATA: path.join(dir, 'none') }, 'linux')).toEqual([]);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    });

    // These need a machine-wide folder the test can own, which dotnet takes from NUGET_COMMON_APPLICATION_DATA on Linux only
    // (Windows: Program Files; macOS: always /Library/Application Support, which needs root). A read-only file means nothing to root.
    const linux = process.platform === 'linux' && typeof process.getuid === 'function' && process.getuid() !== 0 && hasDotnet ? it : it.skip;

    describe('Remove', () => {
        let dir: string;
        let machineFile: string;
        const saved = { home: process.env.HOME, common: process.env.NUGET_COMMON_APPLICATION_DATA };
        beforeEach(() => {
            dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nuget-machine-remove-'));
            fs.mkdirSync(path.join(dir, 'home'));
            fs.mkdirSync(path.join(dir, 'solution'));
            fs.mkdirSync(path.join(dir, 'common', 'NuGet', 'Config'), { recursive: true });
            machineFile = path.join(dir, 'common', 'NuGet', 'Config', 'Company.config');
            fs.writeFileSync(machineFile, `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <add key="Machine" value="${path.join(dir, 'packages')}" />\n  </packageSources>\n</configuration>\n`);
            process.env.HOME = path.join(dir, 'home');
            process.env.NUGET_COMMON_APPLICATION_DATA = path.join(dir, 'common');
            // the sources are shared for a few seconds: each test reads its own
            PackageBrowseService.invalidateSources();
        });
        afterEach(() => {
            process.env.HOME = saved.home;
            if (saved.common === undefined) {
                delete process.env.NUGET_COMMON_APPLICATION_DATA;
            } else {
                process.env.NUGET_COMMON_APPLICATION_DATA = saved.common;
            }
            fs.chmodSync(machineFile, 0o644);
            fs.rmSync(dir, { recursive: true, force: true });
        });

        linux('names the machine-wide file of a source and removes the source from it', async () => {
            const solution = path.join(dir, 'solution');
            const listed = (await listManagedSources(solution)).find(source => source.name === 'Machine');
            expect(listed?.file).toBe(machineFile);
            await removeSource('Machine', solution);
            expect(fs.readFileSync(machineFile, 'utf8')).not.toContain('Machine');
        }, 60000);

        linux('says so when another config defines the removed source too', async () => {
            const solution = path.join(dir, 'solution');
            fs.writeFileSync(path.join(solution, 'nuget.config'), `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <add key="Machine" value="${path.join(dir, 'packages')}" />\n  </packageSources>\n</configuration>\n`);
            await expect(removeSource('Machine', solution)).rejects.toThrow(/Machine was removed from .*nuget\.config, and .*Company\.config defines it too/);
            expect(fs.readFileSync(path.join(solution, 'nuget.config'), 'utf8')).not.toContain('Machine');
        }, 60000);

        linux('says that a machine-wide file it cannot write needs administrator rights, and changes nothing', async () => {
            const before = fs.readFileSync(machineFile, 'utf8');
            fs.chmodSync(machineFile, 0o444);
            await expect(removeSource('Machine', path.join(dir, 'solution'))).rejects.toThrow(/Machine[\s\S]*Company\.config[\s\S]*administrator/);
            expect(fs.readFileSync(machineFile, 'utf8')).toBe(before);
        }, 60000);
    });
});
