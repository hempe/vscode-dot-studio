vi.mock('vscode', () => ({}), { virtual: true });

import { describe, expect, it, vi } from "vitest";

import * as path from 'path';
import { defaultOptions, parseEfptConfig } from '../../../../types/efptConfig';
import {
    EfcptToolDeps, RefreshDeps, efcptFailure, ensureEfcpt, providerOfPackages, readDatabaseObjects, refreshFromDatabase, reverseEngineer,
} from '../../../../services/entityFramework/reverseEngineer';

const project = path.join('/w', 'Shop.Data', 'Shop.Data.csproj');
const projectDir = path.dirname(project);
const configFile = path.join(projectDir, 'efpt.config.json');
const sqlite = { provider: 'sqlite' as const, connectionString: 'Data Source=/db/shop.db;Password=secret' };

/** A fake file system and tool; `calls` records what happened in order */
function fakes(overrides: Partial<RefreshDeps> = {}) {
    const files = new Map<string, string>();
    const calls: string[] = [];
    const connections = new Map<string, { provider: 'sqlite' | 'sqlserver' | 'postgres'; connectionString: string }>();
    let temp = 0;
    const deps: RefreshDeps = {
        efcpt: async () => ({ file: 'dotnet', args: ['tool', 'run', 'efcpt', '--'], major: 10 }),
        run: async (_command, args, cwd) => {
            calls.push(`run in ${cwd}: ${args.join(' ')}`);
            const input = args[args.indexOf('--input') + 1];
            if (input && /Schema/.test(files.get(input) ?? '')) {
                // efcpt adds what it finds to the lists of the configuration and writes it back
                const config = JSON.parse(files.get(input)!);
                config.tables.push({ name: 'Customers' }, { name: 'Orders' });
                config.views.push({ name: 'BigOrders' });
                files.set(input, '﻿' + JSON.stringify(config));
            }
            return { code: 0, output: '3 files generated' };
        },
        tempDir: () => path.join('/tmp', `efpt-${++temp}`),
        removeDir: async dir => { calls.push(`remove ${dir}`); [...files.keys()].filter(f => f.startsWith(dir)).forEach(f => files.delete(f)); },
        readText: file => files.get(file),
        writeText: async (file, text) => { files.set(file, text); },
        listDir: dir => [...files.keys()].filter(f => path.dirname(f) === dir).map(f => path.basename(f)),
        getConnection: async file => connections.get(file),
        setConnection: async (file, connection) => { connections.set(file, connection); calls.push(`store ${path.basename(file)} ${connection.provider}`); },
        efCoreVersion: async () => undefined,
        projectPackages: async () => [],
        versions: async () => ['9.0.11', '10.0.1', '10.0.2', '11.0.0-preview.1'],
        installPackages: async (_, packages) => { calls.push(`install ${packages.map(p => `${p.id} ${p.version}`).join(', ')}`); return [{ success: true, message: 'ok' }]; },
        ask: async (message, detail) => { calls.push(`ask ${message} (${detail})`); return true; },
        progress: (_, task) => task(),
        log: text => calls.push(`log ${text}`),
        refreshProject: async () => { calls.push('refresh project'); },
        pick: async items => items[items.length - 1].value,
        askConnection: async provider => { calls.push(`ask connection (${provider})`); return { provider: 'sqlite', connectionString: 'Data Source=other.db' }; },
        confirm: async message => { calls.push(`confirm ${message}`); return true; },
        info: message => calls.push(`info ${message}`),
        warn: message => calls.push(`warn ${message}`),
        fail: message => calls.push(`fail ${message}`),
        ...overrides,
    };
    return { deps, files, calls, connections };
}

describe('reading the database', () => {
    it('lists the objects with a configuration in a temp folder, then removes the folder', async () => {
        const { deps, calls } = fakes();
        const objects = await readDatabaseObjects(project, sqlite, deps);
        expect(objects).toEqual([{ name: 'Customers', type: 'table' }, { name: 'Orders', type: 'table' }, { name: 'BigOrders', type: 'view' }]);
        const temp = path.join('/tmp', 'efpt-1');
        expect(calls).toContain(`run in ${projectDir}: ${sqlite.connectionString} sqlite --input ${path.join(temp, 'efcpt-config.json')} --output ${path.join(temp, 'out')} --no-readme`);
        expect(calls[calls.length - 1]).toBe(`remove ${temp}`);
    });

    it('does not log the connection string (it can hold a password)', async () => {
        const { deps, calls } = fakes();
        await readDatabaseObjects(project, sqlite, deps);
        expect(calls.filter(c => c.startsWith('log')).join('\n')).not.toContain('secret');
    });

    it("says why when efcpt fails, with efcpt's error and without the connection string", async () => {
        const { deps, calls } = fakes({ run: async () => ({ code: 1, output: `Getting database objects...\nerror: SQLite Error 14: 'unable to open database file'. (${sqlite.connectionString})\n` }) });
        await expect(readDatabaseObjects(project, sqlite, deps)).rejects.toThrow(/unable to open database file/);
        await expect(readDatabaseObjects(project, sqlite, deps)).rejects.not.toThrow(/secret/);
        expect(calls).toContain(`remove ${path.join('/tmp', 'efpt-1')}`);
    });

    it('does nothing without efcpt (the install was declined)', async () => {
        const { deps, calls } = fakes({ efcpt: async () => undefined });
        expect(await readDatabaseObjects(project, sqlite, deps)).toBeUndefined();
        expect(calls).toEqual([]);
    });
});

describe('Reverse Engineer', () => {
    const request = {
        connection: sqlite,
        objects: [{ name: 'Customers', type: 'table' as const }, { name: 'BigOrders', type: 'view' as const }],
        options: { ...defaultOptions('Shop.Data', 'ShopContext'), entitiesPath: 'Entities', contextPath: 'Data', dataAnnotations: true },
    };

    it('writes efpt.config.json as Power Tools does, keeps the connection on this machine, runs efcpt in the project folder and adds the provider package', async () => {
        const { deps, files, calls, connections } = fakes();
        expect(await reverseEngineer(project, configFile, request, deps)).toEqual({ kind: 'done' });
        const written = files.get(configFile)!;
        expect(written.startsWith('﻿{')).toBe(true);
        expect(parseEfptConfig(written).config).toMatchObject({
            ContextClassName: 'ShopContext', ProjectRootNamespace: 'Shop.Data', OutputPath: 'Entities', OutputContextPath: 'Data', UseFluentApiOnly: false, CodeGenerationMode: 6,
            Tables: [{ Name: 'Customers', ObjectType: 0 }, { Name: 'BigOrders', ObjectType: 3 }],
        });
        expect(written).not.toContain('Data Source');
        expect(connections.get(configFile)).toEqual(sqlite);
        const run = calls.find(c => c.startsWith('run'))!;
        expect(run).toBe(`run in ${projectDir}: ${sqlite.connectionString} sqlite --input ${path.join('/tmp', 'efpt-1', 'efcpt-config.json')} --output ${projectDir} --no-readme`);
        expect(calls.slice(calls.indexOf(run))).toEqual([
            run,
            expect.stringMatching(/^log /),
            `remove ${path.join('/tmp', 'efpt-1')}`,
            'ask The generated code needs the SQLite provider package. Add it to Shop.Data? (Microsoft.EntityFrameworkCore.Sqlite 10.0.2)',
            'install Microsoft.EntityFrameworkCore.Sqlite 10.0.2',
            'log ok',
            'refresh project',
        ]);
    });

    it('gives efcpt the choices in its own configuration', async () => {
        const { deps, files } = fakes({
            run: async (_, args) => {
                const cli = JSON.parse(files.get(args[args.indexOf('--input') + 1])!);
                expect(cli['file-layout']).toMatchObject({ 'output-path': 'Entities', 'output-dbcontext-path': 'Data' });
                expect(cli['code-generation']).toMatchObject({ 'use-data-annotations': true, 'refresh-object-lists': false });
                expect(cli.tables).toEqual([{ name: 'Customers' }]);
                expect(cli.views).toEqual([{ name: 'BigOrders' }]);
                return { code: 0, output: '' };
            },
        });
        expect(await reverseEngineer(project, configFile, request, deps)).toEqual({ kind: 'done' });
        expect.assertions(5);
    });

    it("keeps what an existing file says that the wizard does not ask, and the file's format", async () => {
        const { deps, files } = fakes();
        files.set(configFile, '{\r\n   "UseSpatial": true,\r\n   "Custom": 1\r\n}');
        await reverseEngineer(project, configFile, request, deps);
        const written = files.get(configFile)!;
        expect(written.startsWith('{\r\n')).toBe(true);
        expect(parseEfptConfig(written).config).toMatchObject({ UseSpatial: true, Custom: 1, ContextClassName: 'ShopContext' });
    });

    it('does not replace a file it cannot read', async () => {
        const { deps, files } = fakes();
        files.set(configFile, '{ broken');
        const outcome = await reverseEngineer(project, configFile, request, deps);
        expect(outcome).toMatchObject({ kind: 'error', message: expect.stringContaining('efpt.config.json cannot be read') });
        expect(files.get(configFile)).toBe('{ broken');
    });

    it('takes the version of the EF Core the project has for the provider package', async () => {
        const { deps, calls } = fakes({ efCoreVersion: async () => '9.0.4' });
        await reverseEngineer(project, configFile, request, deps);
        expect(calls).toContain('install Microsoft.EntityFrameworkCore.Sqlite 9.0.4');
    });

    it('does not ask for a provider package the project has', async () => {
        const { deps, calls } = fakes({ projectPackages: async () => [{ id: 'microsoft.entityframeworkcore.sqlite', version: '10.0.2' }] });
        await reverseEngineer(project, configFile, request, deps);
        expect(calls.some(c => c.startsWith('ask'))).toBe(false);
    });

    it('keeps the code when the package is declined', async () => {
        const { deps, calls } = fakes({ ask: async () => false });
        expect(await reverseEngineer(project, configFile, request, deps)).toEqual({ kind: 'done' });
        expect(calls.some(c => c.startsWith('install'))).toBe(false);
        expect(calls).toContain('refresh project');
    });

    it("reports efcpt's error and adds no package", async () => {
        const { deps, calls } = fakes({ run: async () => ({ code: 1, output: 'error: Table Customers not found' }) });
        expect(await reverseEngineer(project, configFile, request, deps)).toEqual({ kind: 'error', message: 'Generating the code failed: error: Table Customers not found' });
        expect(calls.some(c => c.startsWith('ask') || c.startsWith('install'))).toBe(false);
    });

    it('writes nothing without efcpt', async () => {
        const { deps, files } = fakes({ efcpt: async () => undefined });
        expect(await reverseEngineer(project, configFile, request, deps)).toEqual({ kind: 'cancelled' });
        expect(files.has(configFile)).toBe(false);
    });
});

describe('Refresh', () => {
    const made = (files: Map<string, string>, name = 'efpt.config.json', extra = '') =>
        files.set(path.join(projectDir, name), `{ "ContextClassName": "ShopContext", "OutputPath": "Models"${extra}, "Tables": [ { "Name": "Customers", "ObjectType": 0 } ] }`);

    it('generates again with the connection kept on this machine, without changing the file', async () => {
        const { deps, files, calls, connections } = fakes({ projectPackages: async () => [{ id: 'Microsoft.EntityFrameworkCore.Sqlite', version: '10.0.2' }] });
        made(files);
        connections.set(configFile, sqlite);
        const before = files.get(configFile);
        await refreshFromDatabase(project, deps);
        expect(files.get(configFile)).toBe(before);
        expect(calls).toContain(`run in ${projectDir}: ${sqlite.connectionString} sqlite --input ${path.join('/tmp', 'efpt-1', 'efcpt-config.json')} --output ${projectDir} --no-readme`);
        expect(calls[calls.length - 1]).toBe('info The code of Shop.Data was generated again from the database.');
    });

    it('asks for the connection when this machine has none (a file from Visual Studio), with the provider of the packages', async () => {
        const { deps, files, calls, connections } = fakes({ projectPackages: async () => [{ id: 'Microsoft.EntityFrameworkCore.Sqlite', version: '10.0.2' }] });
        made(files);
        await refreshFromDatabase(project, deps);
        expect(calls).toContain('ask connection (sqlite)');
        expect(connections.get(configFile)).toEqual({ provider: 'sqlite', connectionString: 'Data Source=other.db' });
    });

    it('picks among several configurations', async () => {
        const { deps, files, calls, connections } = fakes();
        made(files);
        made(files, 'efpt.sales.config.json');
        connections.set(path.join(projectDir, 'efpt.sales.config.json'), sqlite);
        await refreshFromDatabase(project, deps);
        expect(calls.some(c => c.startsWith('ask connection'))).toBe(false);
        expect(calls).toContain('store efpt.sales.config.json sqlite');
    });

    it('says to reverse engineer first when there is no configuration', async () => {
        const { deps, calls } = fakes();
        await refreshFromDatabase(project, deps);
        expect(calls).toEqual(['warn Shop.Data has no efpt.config.json: use Reverse Engineer... first.']);
    });

    it('asks before it ignores options efcpt does not apply', async () => {
        const { deps, files, calls, connections } = fakes({ confirm: async message => { calls.push(`confirm ${message}`); return false; } });
        made(files, 'efpt.config.json', ', "UseHandleBars": true');
        connections.set(configFile, sqlite);
        await refreshFromDatabase(project, deps);
        expect(calls).toEqual(['confirm efpt.config.json has options the cross-platform engine of EF Core Power Tools does not apply: UseHandleBars. Generate without them?']);
    });

    it("reports efcpt's error", async () => {
        const { deps, files, calls, connections } = fakes({ run: async () => ({ code: 1, output: 'error: no such table: Customers' }) });
        made(files);
        connections.set(configFile, sqlite);
        await refreshFromDatabase(project, deps);
        expect(calls[calls.length - 1]).toBe('fail Generating the code failed: error: no such table: Customers');
    });
});

describe('the efcpt tool', () => {
    const toolDeps = (overrides: Partial<EfcptToolDeps> = {}) => {
        const calls: string[] = [];
        const deps: EfcptToolDeps = {
            efCoreVersion: async () => undefined,
            framework: async () => 'net10.0',
            installed: async () => undefined,
            versions: async () => ['8.1.1', '9.1.1620', '10.1.1600', '10.1.1620', '10.1.1700-nightly'],
            install: async (_, question, version) => { calls.push(`install ${version} (${question})`); return 'local'; },
            noted: () => false,
            markNoted: key => calls.push(`noted ${key}`),
            askUpdate: async message => { calls.push(`note ${message}`); return true; },
            update: async (_, scope, from, version) => { calls.push(`update ${scope} ${from} -> ${version}`); return true; },
            command: scope => scope === 'local' ? { file: 'dotnet', args: ['tool', 'run', 'efcpt', '--'] } : { file: '/home/u/.dotnet/tools/efcpt', args: [] },
            runs: async () => true,
            restore: async () => { calls.push('restore'); return true; },
            ...overrides,
        };
        return { deps, calls };
    };

    it("installs the newest efcpt of the project's framework when the project has no EF Core yet", async () => {
        const { deps, calls } = toolDeps();
        expect(await ensureEfcpt(project, deps)).toEqual({ file: 'dotnet', args: ['tool', 'run', 'efcpt', '--'], major: 10 });
        expect(calls).toEqual(['install 10.1.1620 (Reverse Engineer needs the efcpt tool of EF Core Power Tools (ErikEJ.EFCorePowerTools.Cli). Install efcpt 10.1.1620 (for EF Core 10)?)']);
    });

    it("takes the project's EF Core major", async () => {
        const { deps, calls } = toolDeps({ efCoreVersion: async () => '9.0.4' });
        expect((await ensureEfcpt(project, deps))?.major).toBe(9);
        expect(calls[0]).toMatch(/^install 9\.1\.1620 /);
    });

    it('uses an installed efcpt of the right major without looking at the feed', async () => {
        const versions = vi.fn(async () => [] as string[]);
        const { deps, calls } = toolDeps({ installed: async () => ({ version: '10.1.1620', scope: 'global' }), install: async () => 'global', versions });
        expect(await ensureEfcpt(project, deps)).toEqual({ file: '/home/u/.dotnet/tools/efcpt', args: [], major: 10 });
        expect(versions).not.toHaveBeenCalled();
        expect(calls).toEqual([]);
    });

    it('notes an installed efcpt of another major once, and updates it', async () => {
        const { deps, calls } = toolDeps({ efCoreVersion: async () => '9.0.4', installed: async () => ({ version: '10.1.1620', scope: 'local' }) });
        expect((await ensureEfcpt(project, deps))?.major).toBe(9);
        expect(calls.slice(0, 3)).toEqual([
            'noted efcpt:10->9',
            'note efcpt 10.1.1620 is installed; the project uses EF Core 9, so the code it generates may not build.',
            'update local 10.1.1620 -> 9.1.1620',
        ]);
    });

    it('installs the latest when the feed cannot be read', async () => {
        const { deps, calls } = toolDeps({ versions: async () => { throw new Error('offline'); } });
        await ensureEfcpt(project, deps);
        expect(calls).toEqual(['install undefined (Reverse Engineer needs the efcpt tool of EF Core Power Tools (ErikEJ.EFCorePowerTools.Cli). Install the latest efcpt?)']);
    });

    it('restores the tool manifest once when the manifest\'s efcpt does not run yet (its package was only in the NuGet cache)', async () => {
        let restored = false;
        const { deps, calls } = toolDeps({ installed: async () => ({ version: '10.1.1620', scope: 'local' }), install: async () => 'local', runs: async () => restored, restore: async () => { calls.push('restore'); restored = true; return true; } });
        expect((await ensureEfcpt(project, deps))?.major).toBe(10);
        expect(calls).toEqual(['restore']);
    });

    it('is undefined when it still does not run', async () => {
        const { deps } = toolDeps({ runs: async () => false });
        expect(await ensureEfcpt(project, deps)).toBeUndefined();
    });

    it('is undefined when the install is declined', async () => {
        const { deps } = toolDeps({ install: async () => undefined });
        expect(await ensureEfcpt(project, deps)).toBeUndefined();
    });
});

describe('helpers', () => {
    it("keeps efcpt's error lines, else its last lines", () => {
        expect(efcptFailure('Getting database objects...\nerror: Login failed for user sa\n')).toBe('error: Login failed for user sa');
        expect(efcptFailure('a\nb\nc\nd\ne\nf\ng')).toBe('c\nd\ne\nf\ng');
    });

    it('takes the provider of the packages, else SQL Server', () => {
        expect(providerOfPackages([{ id: 'Npgsql.EntityFrameworkCore.PostgreSQL' }])).toBe('postgres');
        expect(providerOfPackages([])).toBe('sqlserver');
    });
});
