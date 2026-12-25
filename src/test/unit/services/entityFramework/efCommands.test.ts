vi.mock('vscode', () => ({}));
vi.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
vi.mock('../../../../services/solution/workspaceFolders', () => ({ solutionWorkspaceFolder: () => undefined }));
vi.mock('../../../../features/loaders', () => ({ featureContext: () => undefined }));

import { beforeEach, describe, expect, it, vi } from "vitest";

import { beforeEach, describe, expect, it, vi } from "vitest";

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { EfDeps, findNewMigration, runEfForm, startupOf } from '../../../../services/entityFramework/efCommands';
import { Ef6Invocation } from '../../../../services/entityFramework/efCommandLine';
import { EMPTY_VALUES, EfFormValues } from '../../../../types/efForm';

const calls: string[] = [];
const ef6: Ef6Invocation = { file: 'dotnet', prefix: ['exec', 'ef6.dll'], assembly: '/w/Data/bin/Data.dll', projectDir: '/w/Data', language: 'C#', cwd: '/w/Data/bin' };
const deps = (overrides: Partial<EfDeps> = {}): EfDeps => ({
    ensureTool: async () => true,
    isExecutable: project => project.endsWith('Web.csproj'),
    framework: () => undefined,
    confirm: async message => { calls.push(`confirm ${message}`); return true; },
    run: async (file, args, cwd, label) => { calls.push(`run ${label} in ${cwd}: ${file} ${args.join(' ')}`); return 0; },
    findMigration: async () => undefined,
    open: async file => { calls.push(`open ${file}`); },
    now: () => 1000,
    scriptPath: fileName => `/tmp/ef/${fileName}`,
    script: async (args, cwd, file, keep) => { calls.push(`script ${file}${keep ? ' (kept)' : ''} in ${cwd}: ${args.join(' ')}`); },
    fail: (message, error) => { calls.push(`fail ${message} ${String(error)}`); },
    runtime: () => 'linux-x64',
    contextInfo: async args => { calls.push(`info ${args.join(' ')}`); return 'data: { "providerName": "Microsoft.EntityFrameworkCore.Sqlite", "databaseName": "main", "dataSource": "/w/Web/shop.db" }'; },
    isRestored: () => true,
    restore: async projects => { calls.push(`restore ${projects.join(' ')}`); return true; },
    migrationResources: async () => { /* the order with the build: its own test */ },
    build: async (project, framework) => { calls.push(`build ${project}${framework ? ` ${framework}` : ''}`); return true; },
    ef6: async (project, startup) => { calls.push(`ef6 ${project} ${startup ?? '-'}`); return ef6; },
    runProcess: async (file, args, cwd) => { calls.push(`process ${cwd}: ${file} ${args.join(' ')}`); return { code: 0, output: 'info:    x\ndata:    CREATE TABLE A\n' }; },
    showScript: async (sql, file) => { calls.push(`show ${file ?? 'untitled'}: ${sql.trim()}`); },
    efCoreVersion: async () => '10.0.1',
    notify: (message, warning) => { calls.push(`${warning ? 'warning' : 'info'} ${message}`); },
    ...overrides,
});
const values = (over: Partial<EfFormValues> = {}): EfFormValues => ({ ...EMPTY_VALUES, project: '/w/Data/Data.csproj', startupProject: '/w/Web/Web.csproj', ...over });
const migrations = [{ id: '1_Initial', name: 'Initial', applied: true }, { id: '2_AddTitle', name: 'AddTitle', applied: true }, { id: '3_AddRating', name: 'AddRating', applied: false }];
beforeEach(() => { calls.length = 0; });

describe('runEfForm with EF Core', () => {
    it('runs the command of the form in a task, with the startup project', async () => {
        expect(await runEfForm('addMigration', values({ name: 'AddOrders' }), [], deps())).toEqual({ kind: 'started' });
        expect(calls).toEqual(['run Add Migration AddOrders (Data) in /w/Data: dotnet ef migrations add AddOrders --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj']);
    });

    it('opens the new migration once dotnet ef migrations add succeeded, like Add-Migration in Visual Studio (#157)', async () => {
        const looked: string[] = [];
        let end: (code: number | undefined) => void = () => undefined;
        const opened = new Promise<void>(resolve => {
            void runEfForm('addMigration', values({ name: 'AddOrders' }), [], deps({
                now: () => 5000,
                run: () => new Promise(resolveRun => { end = resolveRun; }),
                findMigration: async (folder, name, since) => { looked.push(`${folder} ${name} ${since}`); return '/w/Data/Migrations/20261223120000_AddOrders.cs'; },
                open: async file => { calls.push(`open ${file}`); resolve(); },
            })).then(outcome => {
                // The tab closes when the task started, not when it ended
                expect(outcome).toEqual({ kind: 'started' });
                expect(looked).toEqual([]);
                end(0);
            });
        });
        await opened;
        expect(looked).toEqual(['/w/Data AddOrders 5000']);
        expect(calls).toEqual(['open /w/Data/Migrations/20261223120000_AddOrders.cs']);
    });

    it('opens nothing when Add Migration failed, or the file is not found, or after the other commands', async () => {
        const findMigration = vi.fn(async () => '/w/Data/Migrations/1_AddOrders.cs');
        await runEfForm('addMigration', values({ name: 'AddOrders' }), [], deps({ run: async () => 1, findMigration }));
        await runEfForm('addMigration', values({ name: 'AddOrders' }), [], deps({ run: async () => undefined, findMigration }));
        await runEfForm('updateDatabase', values(), [], deps({ findMigration }));
        await runEfForm('removeMigration', values(), [], deps({ findMigration }));
        await new Promise(resolve => setTimeout(resolve, 0)); // deliberate: asserts that nothing opens; the open after the task is microtasks only, all done before this macrotask
        expect(findMigration).not.toHaveBeenCalled();
        await runEfForm('addMigration', values({ name: 'AddOrders' }), [], deps());
        await new Promise(resolve => setTimeout(resolve, 0)); // deliberate: as above
        expect(calls.filter(call => call.startsWith('open'))).toEqual([]);
    });

    it('refuses what the form would refuse (a name that is no class name), and runs nothing', async () => {
        expect(await runEfForm('addMigration', values({ name: 'Add Orders' }), [], deps())).toMatchObject({ kind: 'error' });
        expect(calls).toEqual([]);
    });

    it('says a startup project is needed when the project cannot start and none is picked', async () => {
        const outcome = await runEfForm('listMigrations', values({ startupProject: '' }), [], deps());
        expect(outcome).toMatchObject({ kind: 'error', message: expect.stringContaining('Data cannot start') });
        expect(await runEfForm('listMigrations', values({ project: '/w/Web/Web.csproj', startupProject: '/w/Web/Web.csproj' }), [], deps())).toEqual({ kind: 'started' });
    });

    it('runs a library picked as its own startup project (a design-time factory in it, #135), without --startup-project', async () => {
        const project = '/w/Data/Data.csproj';
        expect(await runEfForm('listMigrations', values({ project, startupProject: project }), [], deps())).toEqual({ kind: 'started' });
        expect(JSON.stringify(calls)).not.toContain('--startup-project');
    });

    it('runs nothing when dotnet-ef is missing and was not installed', async () => {
        expect(await runEfForm('listMigrations', values(), [], deps({ ensureTool: async () => false }))).toEqual({ kind: 'cancelled' });
        expect(calls).toEqual([]);
    });

    it('restores what was never restored first (a fresh clone), and runs nothing when that fails', async () => {
        await runEfForm('listMigrations', values(), [], deps({ isRestored: project => project.endsWith('Web.csproj') }));
        expect(calls[0]).toBe('restore /w/Data/Data.csproj');
        calls.length = 0;
        expect(await runEfForm('listMigrations', values(), [], deps({ isRestored: () => false, restore: async () => false }))).toEqual({ kind: 'cancelled' });
        expect(calls).toEqual([]);
    });

    it('passes the framework of a multi-targeted project (EF Core 10 needs --framework)', async () => {
        await runEfForm('removeMigration', values({ force: true }), [], deps({ framework: () => 'net10.0' }));
        expect(calls).toEqual(['run Remove Migration (Data) in /w/Data: dotnet ef migrations remove --force --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj --framework net10.0']);
    });

    it('Update Database forward runs without a question; back to an earlier migration asks, and Cancel runs nothing', async () => {
        await runEfForm('updateDatabase', values({ target: '' }), migrations, deps());
        await runEfForm('updateDatabase', values({ target: '3_AddRating', connection: 'Data Source=x.db' }), migrations, deps());
        expect(calls).toEqual([
            'run Update Database (Data) in /w/Data: dotnet ef database update --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj',
            'run Update Database to AddRating (Data) in /w/Data: dotnet ef database update 3_AddRating --connection Data Source=x.db --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj',
        ]);
        calls.length = 0;
        const outcome = await runEfForm('updateDatabase', values({ target: '0' }), migrations, deps({ confirm: async message => { calls.push(`confirm ${message}`); return false; } }));
        expect(outcome).toEqual({ kind: 'cancelled' });
        expect(calls).toEqual(['confirm This reverts the database to (initial); the data of later migrations may be lost. Continue?']);
    });

    it('Generate SQL Script: into an unsaved editor through a temp file, or into the file asked for', async () => {
        await runEfForm('generateScript', values({ from: '0', to: '2_AddTitle', idempotent: true }), [], deps());
        await runEfForm('generateScript', values({ from: '1_Initial', output: '/w/deploy.sql' }), [], deps());
        expect(calls).toEqual([
            'script /tmp/ef/Data-0-2_AddTitle.sql in /w/Data: ef migrations script 0 2_AddTitle --idempotent --output /tmp/ef/Data-0-2_AddTitle.sql --prefix-output --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj',
            'script /w/deploy.sql (kept) in /w/Data: ef migrations script 1_Initial --output /w/deploy.sql --prefix-output --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj',
        ]);
    });

    it('Generate SQL Script that fails: the reason goes to the form', async () => {
        const outcome = await runEfForm('generateScript', values(), [], deps({ script: async () => { throw Object.assign(new Error('x'), { stdout: 'error: SQLite does not support idempotent' }); } }));
        expect(outcome).toMatchObject({ kind: 'error', message: expect.stringContaining('Generate SQL Script failed for Data.') });
    });

    it('Drop Database asks, naming the database, then drops it; Cancel drops nothing', async () => {
        await runEfForm('dropDatabase', values(), [], deps());
        expect(calls).toEqual([
            'info ef dbcontext info --json --prefix-output --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj',
            'confirm Drop the database /w/Web/shop.db of Data? All its data is lost.',
            'run Drop Database (Data) in /w/Data: dotnet ef database drop --force --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj',
        ]);
        calls.length = 0;
        expect(await runEfForm('dropDatabase', values(), [], deps({ confirm: async () => false }))).toEqual({ kind: 'cancelled' });
        expect(calls.some(call => call.startsWith('run'))).toBe(false);
    });

    it('Drop Database: an unreadable database is an error in the form', async () => {
        expect(await runEfForm('dropDatabase', values(), [], deps({ contextInfo: async () => 'Build failed.' }))).toMatchObject({ kind: 'error', message: 'Could not read the database of Data.' });
    });

    it('Bundle Migrations self-contained for this machine', async () => {
        await runEfForm('bundleMigrations', values({ output: '/w/efbundle', selfContained: true }), [], deps());
        expect(calls).toEqual(['run Bundle Migrations (Data) in /w/Data: dotnet ef migrations bundle --output /w/efbundle --force --self-contained --target-runtime linux-x64 --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj']);
    });

    describe('Check Pending Model Changes and DbContext Info (#175)', () => {
        /** Lets the answer to the task's end (a notification) come */
        const settled = () => new Promise(resolve => setTimeout(resolve, 0));

        it('Check Pending Model Changes runs dotnet ef migrations has-pending-model-changes in a task and says what it found', async () => {
            expect(await runEfForm('checkPendingModelChanges', values(), [], deps({ efCoreVersion: async () => '9.0.1' }))).toEqual({ kind: 'started' });
            await settled(); // deliberate: the notification follows the task's end, microtasks only
            expect(calls).toEqual([
                'run Check Pending Model Changes (Data) in /w/Data: dotnet ef migrations has-pending-model-changes --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj',
                'info The model of Data has no changes since the last migration.',
            ]);
        });

        it('a change without a migration (exit code 1): a warning that points to the terminal; a task that did not start says nothing', async () => {
            await runEfForm('checkPendingModelChanges', values(), [], deps({ run: async () => 1 }));
            await runEfForm('checkPendingModelChanges', values(), [], deps({ run: async () => undefined }));
            await settled(); // deliberate: as above
            expect(calls).toEqual(['warning The model of Data has changes that no migration has yet, or the check failed: the terminal "Check Pending Model Changes (Data)" says which.']);
        });

        it('Check Pending Model Changes needs EF Core 8 or later: an older one is an error in the form, nothing runs', async () => {
            expect(await runEfForm('checkPendingModelChanges', values(), [], deps({ efCoreVersion: async () => '7.0.20' })))
                .toEqual({ kind: 'error', message: 'Check Pending Model Changes needs Entity Framework Core 8 or later; Data uses 7.0.20.' });
            expect(calls).toEqual([]);
        });

        it('DbContext Info runs dotnet ef dbcontext info in a task: its type, provider, database, data source and options', async () => {
            expect(await runEfForm('dbContextInfo', values({ context: 'ShopContext' }), [], deps())).toEqual({ kind: 'started' });
            await settled(); // deliberate: no notification after it
            expect(calls).toEqual(['run DbContext Info (Data) in /w/Data: dotnet ef dbcontext info --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj --context ShopContext']);
        });
    });
});

describe('runEfForm with EF6', () => {
    const v6 = (over: Partial<EfFormValues> = {}) => values({ tool: 'ef6', connectionProvider: 'System.Data.SqlClient', ...over });

    it('builds the project, then runs ef6 in its output folder (no dotnet-ef needed)', async () => {
        const outcome = await runEfForm('addMigration', v6({ name: 'Initial' }), [], deps({ ensureTool: async () => { throw new Error('not for EF6'); } }));
        expect(outcome).toEqual({ kind: 'started' });
        expect(calls).toEqual([
            'build /w/Data/Data.csproj',
            'ef6 /w/Data/Data.csproj /w/Web/Web.csproj',
            'run Add Migration Initial (Data) in /w/Data/bin: dotnet exec ef6.dll migrations add Initial --assembly /w/Data/bin/Data.dll --project-dir /w/Data --language C#',
        ]);
    });

    it('opens the new migration from the project folder (not ef6\'s output folder) once it was added (#157)', async () => {
        const looked: string[] = [];
        await new Promise<void>(resolve => {
            void runEfForm('addMigration', v6({ name: 'Initial' }), [], deps({
                findMigration: async (folder, name) => { looked.push(`${folder} ${name}`); return '/w/Data/Migrations/202612231200000_Initial.cs'; },
                open: async file => { calls.push(`open ${file}`); resolve(); },
            }));
        });
        expect(looked).toEqual(['/w/Data Initial']);
        expect(calls[calls.length - 1]).toBe('open /w/Data/Migrations/202612231200000_Initial.cs');
    });

    it('a library needs no startup project (ef6 reads only its configuration file)', async () => {
        expect(await runEfForm('enableMigrations', v6({ startupProject: '' }), [], deps())).toEqual({ kind: 'started' });
        expect(calls[1]).toBe('ef6 /w/Data/Data.csproj -');
    });

    it('the migrations\' resource convention is seen to before the build (it changes how the build embeds the .resx)', async () => {
        const order: string[] = [];
        await runEfForm('updateDatabase', v6(), [], deps({
            migrationResources: async project => { order.push(`resources ${project}`); },
            build: async project => { order.push(`build ${project}`); return true; },
        }));
        expect(order).toEqual(['resources /w/Data/Data.csproj', 'build /w/Data/Data.csproj']);
    });

    it('a failed build or a missing ef6 is an error in the form, nothing runs', async () => {
        expect(await runEfForm('listMigrations', v6(), [], deps({ build: async () => false }))).toMatchObject({ kind: 'error', message: expect.stringContaining('did not build') });
        expect(await runEfForm('listMigrations', v6(), [], deps({ ef6: async () => 'no ef6' }))).toEqual({ kind: 'error', message: 'no ef6' });
        expect(calls.some(call => call.startsWith('run'))).toBe(false);
    });

    it('Generate SQL Script: ef6 database update --script, the data lines into an editor or the file', async () => {
        await runEfForm('generateScript', v6({ from: '0' }), [], deps());
        expect(calls.slice(2)).toEqual([
            'process /w/Data/bin: dotnet exec ef6.dll database update --script --source 0 --assembly /w/Data/bin/Data.dll --project-dir /w/Data --language C# --no-color --prefix-output',
            'show untitled: CREATE TABLE A',
        ]);
        calls.length = 0;
        await runEfForm('generateScript', v6({ from: '0', output: '/w/deploy.sql' }), [], deps());
        expect(calls[3]).toBe('show /w/deploy.sql: CREATE TABLE A');
    });

    it('Generate SQL Script that fails: ef6\'s error lines go to the form', async () => {
        const outcome = await runEfForm('generateScript', v6(), [], deps({ runProcess: async () => ({ code: 1, output: 'error:   The specified target migration \'x\' does not exist.' }) }));
        expect(outcome).toEqual({ kind: 'error', message: "Generate SQL Script failed for Data. The specified target migration 'x' does not exist." });
    });

    it('Update Database to an earlier migration asks first (EF6 does not say which are applied), and Cancel builds nothing', async () => {
        const local = [{ id: '1_Initial', name: 'Initial' }, { id: '2_AddTitle', name: 'AddTitle' }];
        const outcome = await runEfForm('updateDatabase', v6({ target: '1_Initial' }), local, deps({ confirm: async message => { calls.push(`confirm ${message}`); return false; } }));
        expect(outcome).toEqual({ kind: 'cancelled' });
        expect(calls).toEqual(['confirm This reverts the database to Initial; the data of later migrations may be lost. Continue?']);
        calls.length = 0;
        await runEfForm('updateDatabase', v6({ target: '2_AddTitle' }), local, deps());
        expect(calls.some(call => call.startsWith('confirm'))).toBe(false);
    });

    it('Update Database to (initial) with a connection string and its provider', async () => {
        await runEfForm('updateDatabase', v6({ target: '0', connection: 'Server=.;Database=Shop' }), [], deps());
        expect(calls[2]).toBe('run Update Database to (initial) (Data) in /w/Data/bin: dotnet exec ef6.dll database update --target 0 --assembly /w/Data/bin/Data.dll --project-dir /w/Data --language C# --connection-string Server=.;Database=Shop --connection-provider System.Data.SqlClient');
    });
});

describe('startupOf', () => {
    it('is none when empty or the project itself', () => {
        expect(startupOf(values({ startupProject: '' }))).toBeUndefined();
        expect(startupOf(values({ startupProject: '/w/Data/Data.csproj' }))).toBeUndefined();
        expect(startupOf(values())).toBe('/w/Web/Web.csproj');
    });
});

describe('findNewMigration (the file Add Migration opens, #157)', () => {
    it('finds <timestamp>_<name>.cs, not its Designer file, the snapshot, an older migration or one in bin/obj', async () => {
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'ef-find-'));
        try {
            const write = (file: string, time?: number) => {
                const full = path.join(folder, file);
                fs.mkdirSync(path.dirname(full), { recursive: true });
                fs.writeFileSync(full, '// migration');
                if (time !== undefined) {
                    fs.utimesSync(full, time / 1000, time / 1000);
                }
                return full;
            };
            const since = Date.now() - 1000;
            write('Data/Migrations/20200101000000_AddOrders.cs', since - 60000);
            write('obj/Debug/20261223120000_AddOrders.cs');
            write('Data/Migrations/20261223120000_AddOrders.Designer.cs');
            write('Data/Migrations/ShopContextModelSnapshot.cs');
            write('Data/Migrations/20261223120000_AddOrdersAndMore.cs');
            const expected = write('Data/Migrations/20261223120000_AddOrders.cs');

            expect(await findNewMigration(folder, 'AddOrders', since)).toBe(expected);
            expect(await findNewMigration(folder, 'Unknown', since)).toBeUndefined();
            expect(await findNewMigration(path.join(folder, 'missing'), 'AddOrders', since)).toBeUndefined();
        } finally {
            fs.rmSync(folder, { recursive: true, force: true });
        }
    });
});
