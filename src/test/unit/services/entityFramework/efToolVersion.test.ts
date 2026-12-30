vi.mock('vscode', () => ({}));

import { beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EfToolDeps, efCoreVersion, ensureEfTool, majorOf, newestOfMajor, projectEfCoreVersion } from '../../../../services/entityFramework/efToolVersion';

describe('the EF Core version of a project that gets it through another package (#206)', () => {
    let dir: string;
    beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dotstudio-efcore-version-')); });
    afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

    const restore = (version: string) => {
        fs.mkdirSync(path.join(dir, 'obj'), { recursive: true });
        fs.writeFileSync(path.join(dir, 'obj', 'project.assets.json'), JSON.stringify({
            version: 3,
            targets: { 'net10.0': {
                'Company.Data/1.0.0': { type: 'package', dependencies: { 'Microsoft.EntityFrameworkCore.SqlServer': '9.0.0' } },
                [`Microsoft.EntityFrameworkCore.SqlServer/${version}`]: { type: 'package', dependencies: { 'Microsoft.EntityFrameworkCore': version } },
                [`Microsoft.EntityFrameworkCore/${version}`]: { type: 'package' },
            } },
            project: { frameworks: { 'net10.0': { dependencies: { 'Company.Data': { target: 'Package', version: '[1.0.0, )' } } } } },
        }));
    };

    it('is the version its own references ask for when it has some', () => {
        restore('9.0.4');
        expect(projectEfCoreVersion(path.join(dir, 'Data.csproj'), [{ id: 'Microsoft.EntityFrameworkCore.Design', version: '10.0.1' }])).toBe('10.0.1');
    });

    it('else the version its last restore resolved', () => {
        restore('9.0.4');
        expect(projectEfCoreVersion(path.join(dir, 'Data.csproj'), [{ id: 'Company.Data', version: '1.0.0' }])).toBe('9.0.4');
    });

    it('undefined before the first restore', () => {
        expect(projectEfCoreVersion(path.join(dir, 'Data.csproj'), [])).toBeUndefined();
    });
});

describe('the EF Core version of a project', () => {
    it('is the highest Microsoft.EntityFrameworkCore* version with a number', () => {
        expect(efCoreVersion([
            { id: 'Microsoft.EntityFrameworkCore.Sqlite', version: '10.0.16' },
            { id: 'Newtonsoft.Json', version: '13.0.3' },
            { id: 'Microsoft.EntityFrameworkCore.Design', version: '10.0.2' },
        ])).toBe('10.0.16');
        expect(efCoreVersion([{ id: 'microsoft.entityframeworkcore', version: '[9.0.5, )' }])).toBe('[9.0.5, )');
        expect(efCoreVersion([{ id: 'Npgsql.EntityFrameworkCore.PostgreSQL', version: '10.0.0' }])).toBeUndefined();
        expect(efCoreVersion([{ id: 'Microsoft.EntityFrameworkCore', version: '$(EfVersion)' }])).toBeUndefined();
        expect(efCoreVersion([])).toBeUndefined();
    });

    it('has a major version, also in a range or a floating version', () => {
        expect(majorOf('10.0.16')).toBe(10);
        expect(majorOf('[9.0.5, )')).toBe(9);
        expect(majorOf('10.*')).toBe(10);
        expect(majorOf('')).toBeUndefined();
    });

    it('picks the newest stable dotnet-ef of that major, a prerelease only when the major has no stable one', () => {
        const versions = ['9.0.5', '10.0.2', '10.0.16', '10.0.9', '11.0.0-preview.1', '11.0.0-preview.2'];
        expect(newestOfMajor(versions, 10)).toBe('10.0.16');
        expect(newestOfMajor(versions, 9)).toBe('9.0.5');
        expect(newestOfMajor(versions, 11)).toBe('11.0.0-preview.2');
        expect(newestOfMajor(versions, 8)).toBeUndefined();
    });
});

describe('ensureEfTool', () => {
    let events: string[];
    let noted: Set<string>;
    const deps = (overrides: Partial<EfToolDeps> = {}): EfToolDeps => ({
        efCoreVersion: async () => '10.0.16',
        installed: async () => undefined,
        runs: async () => false,
        versions: async () => ['9.0.5', '10.0.15', '10.0.16', '11.0.0-preview.1'],
        // Both run where the command runs, from where the CLI finds the manifest; another folder shows up in the events
        install: async (cwd, question, version) => { events.push(`${cwd === '/w/Data' ? '' : `in ${cwd} `}install ${version ?? 'latest'}: ${question}`); return true; },
        noted: key => noted.has(key),
        markNoted: key => { noted.add(key); events.push(`noted ${key}`); },
        askUpdate: async (message, button) => { events.push(`ask ${message} [${button}]`); return false; },
        update: async (cwd, scope, from, version) => { events.push(`${cwd === '/w/Data' ? '' : `in ${cwd} `}update ${scope} ${from} -> ${version}`); return true; },
        ...overrides,
    });
    beforeEach(() => { events = []; noted = new Set(); });

    it('installs the newest dotnet-ef of the project\'s EF Core major, and names it in the question', async () => {
        expect(await ensureEfTool('/w/Data', '/w/Data/Data.csproj', deps())).toBe(true);
        expect(events).toEqual(["install 10.0.16: Entity Framework commands need dotnet-ef. Install dotnet-ef 10.0.16 (matches the project's EF Core 10)?"]);
    });

    it('installs the latest when the project\'s EF Core version is unknown', async () => {
        await ensureEfTool('/w/Data', '/w/Data/Data.csproj', deps({ efCoreVersion: async () => undefined }));
        await ensureEfTool('/w/Data', '/w/Data/Data.csproj', deps({ efCoreVersion: async () => { throw new Error('evaluation failed'); } }));
        expect(events).toEqual([
            'install latest: Entity Framework commands need dotnet-ef. Install the latest dotnet-ef?',
            'install latest: Entity Framework commands need dotnet-ef. Install the latest dotnet-ef?',
        ]);
    });

    it('installs the newest of the major as a floating version when the feed cannot be read', async () => {
        await ensureEfTool('/w/Data', '/w/Data/Data.csproj', deps({ versions: async () => { throw new Error('offline'); } }));
        expect(events).toEqual(["install 10.*: Entity Framework commands need dotnet-ef. Install dotnet-ef 10.x (matches the project's EF Core 10)?"]);
    });

    it('returns what the install question returned (cancelled: false)', async () => {
        expect(await ensureEfTool('/w/Data', '/w/Data/Data.csproj', deps({ install: async () => false }))).toBe(false);
    });

    it('goes on without asking when a dotnet-ef of the same major is there', async () => {
        const result = await ensureEfTool('/w/Data', '/w/Data/Data.csproj', deps({ installed: async () => ({ version: '10.0.2', scope: 'local' }), runs: async () => true }));
        expect(result).toBe(true);
        expect(events).toEqual([]);
    });

    it('notes once per workspace that the installed dotnet-ef has another major, and updates where it is when asked', async () => {
        const mismatched = deps({
            installed: async () => ({ version: '9.0.5', scope: 'global' }),
            runs: async () => true,
            askUpdate: async (message, button) => { events.push(`ask ${message} [${button}]`); return true; },
        });
        expect(await ensureEfTool('/w/Data', '/w/Data/Data.csproj', mismatched)).toBe(true);
        expect(events).toEqual([
            'noted 9->10',
            'ask dotnet-ef 9.0.5 is installed; the project uses EF Core 10. [Update to 10.x]',
            'update global 9.0.5 -> 10.0.16',
        ]);

        events = [];
        await ensureEfTool('/w/Data', '/w/Data/Data.csproj', mismatched);
        expect(events).toEqual([]);
    });

    it('updates the repository\'s manifest when the tool is installed there, also to an older major', async () => {
        await ensureEfTool('/w/Data', '/w/Data/Data.csproj', deps({
            efCoreVersion: async () => '9.0.1',
            installed: async () => ({ version: '10.0.16', scope: 'local' }),
            runs: async () => true,
            askUpdate: async () => true,
        }));
        expect(events).toEqual(['noted 10->9', 'update local 10.0.16 -> 9.0.5']);
    });

    it('goes on with the installed tool after Not Now, and says nothing without a known EF Core version', async () => {
        expect(await ensureEfTool('/w/Data', '/w/Data/Data.csproj', deps({ installed: async () => ({ version: '9.0.5', scope: 'local' }), runs: async () => true }))).toBe(true);
        expect(events).toEqual(['noted 9->10', 'ask dotnet-ef 9.0.5 is installed; the project uses EF Core 10. [Update to 10.x]']);

        events = [];
        await ensureEfTool('/w/Data', '/w/Data/Data.csproj', deps({ efCoreVersion: async () => undefined, installed: async () => ({ version: '9.0.5', scope: 'local' }), runs: async () => true }));
        expect(events).toEqual([]);
    });

    it('restores or installs as before when the tool does not run (a manifest entry not restored yet)', async () => {
        await ensureEfTool('/w/Data', '/w/Data/Data.csproj', deps({ installed: async () => ({ version: '10.0.2', scope: 'local' }) }));
        expect(events).toEqual(["install 10.0.16: Entity Framework commands need dotnet-ef. Install dotnet-ef 10.0.16 (matches the project's EF Core 10)?"]);
    });
});
