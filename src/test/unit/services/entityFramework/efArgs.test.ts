import {
    bundleFileName, currentRuntime, databaseLabel, efArgs, efBundleArgs, efContextInfoArgs, efOptimizeArgs, outputFolderProblem, parseContextInfo, efDbContextListArgs, efFramework, efMigrationsListArgs, efScriptArgs, efStartup, migrationNameProblem, parseDbContexts, parseMigrations, revertsDatabase, scriptFileName,
} from '../../../../services/entityFramework/efArgs';

describe('Entity Framework tool arguments', () => {
    const target = { project: '/w/Data/Data.csproj', startupProject: '/w/Web/Web.csproj', context: 'Shop.Data.ShopContext' };

    it('builds the dotnet ef commands with project, startup project and context', () => {
        expect(efArgs('addMigration', target, 'AddOrders')).toEqual([
            'ef', 'migrations', 'add', 'AddOrders', '--project', '/w/Data/Data.csproj', '--startup-project', '/w/Web/Web.csproj', '--context', 'Shop.Data.ShopContext']);
        expect(efArgs('updateDatabase', { project: '/w/Web/Web.csproj' })).toEqual(['ef', 'database', 'update', '--project', '/w/Web/Web.csproj']);
        expect(efArgs('removeMigration', target).slice(0, 3)).toEqual(['ef', 'migrations', 'remove']);
    });

    it('writes the drive letter of the project paths in upper case (VS Code\'s c:\\... is not what Windows shows)', () => {
        const windows = { project: 'c:\\w\\Data\\Data.csproj', startupProject: 'c:\\w\\Web\\Web.csproj' };
        expect(efArgs('addMigration', windows, 'AddOrders')).toEqual([
            'ef', 'migrations', 'add', 'AddOrders', '--project', 'C:\\w\\Data\\Data.csproj', '--startup-project', 'C:\\w\\Web\\Web.csproj']);
    });

    it('accepts migration names that are class names, nothing else', () => {
        expect(migrationNameProblem('AddOrders_2')).toBeUndefined();
        for (const bad of ['', '  ', '1Orders', 'Add Orders', 'Add-Orders', 'Add.Orders', 'Ärger;']) {
            expect(migrationNameProblem(bad)).toEqual(bad.trim() ? 'notClassName' : 'empty');
        }
    });

    it('lists the DbContexts and leaves the build messages out', () => {
        expect(parseDbContexts('Build started...\nBuild succeeded.\nShop.Data.ShopContext\nShop.Data.AuditContext\nShop.Data.ShopContext\n')).toEqual(['Shop.Data.ShopContext', 'Shop.Data.AuditContext']);
        expect(parseDbContexts('No DbContext was found in assembly')).toEqual([]);
    });

    it('uses the project itself as startup when it can start, else the solution startup project', () => {
        expect(efStartup('/w/Web.csproj', true, '/w/Other.csproj')).toEqual({ needed: false });
        expect(efStartup('/w/Data.csproj', false, '/w/Web.csproj')).toEqual({ startupProject: '/w/Web.csproj', needed: false });
        expect(efStartup('/w/Data.csproj', false, null)).toEqual({ needed: true });
        expect(efStartup('/w/Data.csproj', false, '/w/Data.csproj')).toEqual({ needed: true });
    });
});

describe('Entity Framework migrations: list, script, update to a migration', () => {
    const target = { project: '/w/Data/Data.csproj', startupProject: '/w/Web/Web.csproj', context: 'Shop.Data.ShopContext' };
    const options = ['--project', '/w/Data/Data.csproj', '--startup-project', '/w/Web/Web.csproj', '--context', 'Shop.Data.ShopContext'];

    it('lists the migrations as JSON with prefixed output, without the database or the build when asked', () => {
        expect(efMigrationsListArgs(target, { connect: true, build: true })).toEqual(['ef', 'migrations', 'list', '--json', '--prefix-output', ...options]);
        expect(efMigrationsListArgs({ project: '/w/Web/Web.csproj' }, { connect: false, build: false }))
            .toEqual(['ef', 'migrations', 'list', '--json', '--prefix-output', '--no-connect', '--no-build', '--project', '/w/Web/Web.csproj']);
    });

    it('reads the migrations from the data lines and leaves the build messages out', () => {
        const output = [
            'info:    Build started...',
            'info:    Build succeeded.',
            'warn:    An error occurred while accessing the database. Continuing without the information provided by the database.',
            'data:    [',
            'data:      { "id": "20261211165409_Initial", "name": "Initial", "safeName": "Initial", "applied": true },',
            'data:      { "id": "20261211165412_AddTitle", "name": "AddTitle", "safeName": "AddTitle", "applied": false },',
            'data:      { "id": "20261211165415_AddRating", "name": "AddRating", "safeName": "AddRating", "applied": null }',
            'data:    ]',
        ].join('\r\n');
        expect(parseMigrations(output)).toEqual([
            { id: '20261211165409_Initial', name: 'Initial', applied: true },
            { id: '20261211165412_AddTitle', name: 'AddTitle', applied: false },
            { id: '20261211165415_AddRating', name: 'AddRating', applied: undefined },
        ]);
        expect(parseMigrations('data:    []')).toEqual([]);
        expect(parseMigrations('info:    Build failed.')).toEqual([]);
        expect(parseMigrations('data:    [ { "broken"')).toEqual([]);
    });

    it('builds the script command: from, to, idempotent, into a file, without building again', () => {
        expect(efScriptArgs(target, '0', '20261211165415_AddRating', true, '/tmp/s.sql')).toEqual([
            'ef', 'migrations', 'script', '0', '20261211165415_AddRating', '--idempotent', '--output', '/tmp/s.sql', '--no-build', '--prefix-output', ...options]);
        expect(efScriptArgs({ project: '/w/Web/Web.csproj' }, 'Initial', 'AddTitle', false, '/tmp/s.sql'))
            .toEqual(['ef', 'migrations', 'script', 'Initial', 'AddTitle', '--output', '/tmp/s.sql', '--no-build', '--prefix-output', '--project', '/w/Web/Web.csproj']);
    });

    it('updates the database to a migration, 0 for none', () => {
        expect(efArgs('updateDatabaseToMigration', target, '20261211165412_AddTitle')).toEqual(['ef', 'database', 'update', '20261211165412_AddTitle', ...options]);
        expect(efArgs('updateDatabaseToMigration', { project: '/w/Web/Web.csproj' }, '0')).toEqual(['ef', 'database', 'update', '0', '--project', '/w/Web/Web.csproj']);
    });

    it('knows when an update goes back and may lose data', () => {
        const migrations = (a: boolean | undefined, b: boolean | undefined, c: boolean | undefined) =>
            [{ id: '1_A', name: 'A', applied: a }, { id: '2_B', name: 'B', applied: b }, { id: '3_C', name: 'C', applied: c }];
        const twoApplied = migrations(true, true, false);
        expect(revertsDatabase(twoApplied, '2_B')).toBe(false);
        expect(revertsDatabase(twoApplied, '3_C')).toBe(false);
        expect(revertsDatabase(twoApplied, '1_A')).toBe(true);
        expect(revertsDatabase(twoApplied, '0')).toBe(true);
        const noneApplied = migrations(false, false, false);
        expect(revertsDatabase(noneApplied, '0')).toBe(false);
        expect(revertsDatabase(noneApplied, '1_A')).toBe(false);
        // the database could not be read: anything but the last migration may go back
        const unknown = migrations(undefined, undefined, undefined);
        expect(revertsDatabase(unknown, '3_C')).toBe(false);
        expect(revertsDatabase(unknown, '2_B')).toBe(true);
        expect(revertsDatabase(unknown, '0')).toBe(true);
    });

    it('names the script file after the migrations', () => {
        expect(scriptFileName('Data', '0', '20261211165415_AddRating')).toBe('Data-0-20261211165415_AddRating.sql');
    });
});

describe('Entity Framework: list, bundle, optimize', () => {
    const target = { project: '/w/Data/Data.csproj', startupProject: '/w/Web/Web.csproj' };

    it('lists the migrations (Get-Migration) and optimizes the DbContext (Optimize-DbContext) with the target options', () => {
        expect(efArgs('listMigrations', target)).toEqual(['ef', 'migrations', 'list', '--project', '/w/Data/Data.csproj', '--startup-project', '/w/Web/Web.csproj']);

    });

    it('bundles into the chosen file, overwriting it (the save dialog asked), for this machine or a runtime, self-contained when asked', () => {
        expect(efBundleArgs(target, { output: '/w/efbundle' })).toEqual([
            'ef', 'migrations', 'bundle', '--output', '/w/efbundle', '--force', '--project', '/w/Data/Data.csproj', '--startup-project', '/w/Web/Web.csproj']);
        expect(efBundleArgs({ project: '/w/Web/Web.csproj' }, { output: '/w/efbundle', runtime: 'linux-x64', selfContained: true })).toEqual([
            'ef', 'migrations', 'bundle', '--output', '/w/efbundle', '--force', '--self-contained', '--target-runtime', 'linux-x64', '--project', '/w/Web/Web.csproj']);
        expect(efBundleArgs({ project: 'c:\\w\\Web.csproj' }, { output: 'c:\\w\\efbundle.exe', runtime: 'win-x64' })).toEqual([
            'ef', 'migrations', 'bundle', '--output', 'C:\\w\\efbundle.exe', '--force', '--target-runtime', 'win-x64', '--project', 'C:\\w\\Web.csproj']);
    });

    it('optimizes into the chosen folder, with the namespace when one is given (Optimize-DbContext -OutputDir -Namespace)', () => {
        expect(efOptimizeArgs({ project: '/w/Web/Web.csproj', context: 'Shop.ShopContext' }, { outputDir: 'CompiledModels' })).toEqual(
            ['ef', 'dbcontext', 'optimize', '--output-dir', 'CompiledModels', '--project', '/w/Web/Web.csproj', '--context', 'Shop.ShopContext']);
        expect(efOptimizeArgs({ project: '/w/Web/Web.csproj', framework: 'net10.0' }, { outputDir: 'Data/Compiled', namespace: 'Shop.Compiled' })).toEqual(
            ['ef', 'dbcontext', 'optimize', '--output-dir', 'Data/Compiled', '--namespace', 'Shop.Compiled', '--project', '/w/Web/Web.csproj', '--framework', 'net10.0']);
    });

    it('drops the database without its own question (the extension asked, naming the database)', () => {
        expect(efArgs('dropDatabase', target)).toEqual(['ef', 'database', 'drop', '--force', '--project', '/w/Data/Data.csproj', '--startup-project', '/w/Web/Web.csproj']);
    });

    it('reads which database a DbContext uses (dbcontext info), without building again when the project was just built', () => {
        expect(efContextInfoArgs({ project: '/w/Web/Web.csproj', context: 'Shop.ShopContext' }, false)).toEqual(
            ['ef', 'dbcontext', 'info', '--json', '--prefix-output', '--no-build', '--project', '/w/Web/Web.csproj', '--context', 'Shop.ShopContext']);
        expect(efContextInfoArgs({ project: '/w/Web/Web.csproj' }, true)).not.toContain('--no-build');
    });

    it('names the database: the file of SQLite, else the database and its server', () => {
        const sqlite = parseContextInfo([
            'info:    Build started...',
            'data:    {',
            'data:      "type": "Shop.Web.ShopContext",',
            'data:      "providerName": "Microsoft.EntityFrameworkCore.Sqlite",',
            'data:      "databaseName": "main",',
            'data:      "dataSource": "/w/Web/shop.db",',
            'data:      "options": "None"',
            'data:    }',
        ].join('\n'));
        expect(sqlite).toEqual({ providerName: 'Microsoft.EntityFrameworkCore.Sqlite', databaseName: 'main', dataSource: '/w/Web/shop.db' });
        expect(databaseLabel(sqlite!)).toEqual({ name: '/w/Web/shop.db' });
        expect(databaseLabel({ providerName: 'Microsoft.EntityFrameworkCore.SqlServer', databaseName: 'Shop', dataSource: '(localdb)\\mssqllocaldb' })).toEqual({ name: 'Shop', server: '(localdb)\\mssqllocaldb' });
        expect(databaseLabel({ providerName: 'Npgsql.EntityFrameworkCore.PostgreSQL', databaseName: 'shop', dataSource: '' })).toEqual({ name: 'shop' });
        expect(parseContextInfo('error: No DbContext was found')).toBeUndefined();
    });

    it('takes an output folder inside the project', () => {
        expect(outputFolderProblem('CompiledModels')).toBeUndefined();
        expect(outputFolderProblem('Data\\Compiled')).toBeUndefined();
        expect(outputFolderProblem('')).toBe('empty');
        expect(outputFolderProblem('../Other')).toBe('outside');
        expect(outputFolderProblem('/abs')).toBe('outside');
        expect(outputFolderProblem('C:\\abs')).toBe('outside');
        // Checked as it is used: trimmed (a leading space hid the root or the ..), a segment with spaces after .. (Windows drops them)
        expect(outputFolderProblem(' ../Other')).toBe('outside');
        expect(outputFolderProblem(' /abs')).toBe('outside');
        expect(outputFolderProblem('.. /Other')).toBe('outside');
    });

    it('names the bundle efbundle, with .exe for Windows', () => {
        expect(bundleFileName('linux-x64')).toBe('efbundle');
        expect(bundleFileName('osx-arm64')).toBe('efbundle');
        expect(bundleFileName('win-x64')).toBe('efbundle.exe');
        expect(bundleFileName('win-arm64')).toBe('efbundle.exe');
    });

    it('knows the runtime identifier of this machine', () => {
        expect(currentRuntime('win32', 'x64')).toBe('win-x64');
        expect(currentRuntime('linux', 'arm64')).toBe('linux-arm64');
        expect(currentRuntime('darwin', 'arm64')).toBe('osx-arm64');
        expect(currentRuntime('linux', 'ia32')).toBe('linux-x86');
    });
    it('passes --framework (EF Core 10 refuses a multi-targeted project without it) to every command', () => {
        const multi = { ...target, framework: 'net10.0' };
        const framework = ['--framework', 'net10.0'];
        expect(efArgs('addMigration', multi, 'AddOrders').slice(-2)).toEqual(framework);
        expect(efArgs('updateDatabase', multi).slice(-2)).toEqual(framework);
        expect(efMigrationsListArgs(multi, { connect: true, build: true }).slice(-2)).toEqual(framework);
        expect(efScriptArgs(multi, '0', 'AddRating', false, '/tmp/s.sql').slice(-2)).toEqual(framework);
        expect(efBundleArgs(multi, { output: '/w/efbundle' }).slice(-2)).toEqual(framework);
        expect(efDbContextListArgs(multi)).toEqual(['ef', 'dbcontext', 'list', '--project', '/w/Data/Data.csproj', '--startup-project', '/w/Web/Web.csproj', '--framework', 'net10.0']);
        expect(efDbContextListArgs({ project: '/w/Web/Web.csproj' })).toEqual(['ef', 'dbcontext', 'list', '--project', '/w/Web/Web.csproj']);
        expect(efArgs('updateDatabase', { project: '/w/Web/Web.csproj' })).not.toContain('--framework');
    });

    it('picks the framework only for multi-targeted projects: the active one when the startup project targets it, else its first', () => {
        expect(efFramework(['net10.0'], undefined, null)).toBeUndefined();
        expect(efFramework(['net10.0'], ['net10.0'], 'net10.0')).toBeUndefined();
        expect(efFramework(['net9.0', 'net10.0'], undefined, 'net10.0')).toBe('net10.0');
        expect(efFramework(['net9.0', 'net10.0'], undefined, null)).toBe('net9.0');
        expect(efFramework(['net9.0', 'net10.0'], undefined, 'net8.0')).toBe('net9.0');
        // The startup project's framework counts: EF builds and runs it
        expect(efFramework(['netstandard2.1'], ['net8.0', 'net10.0'], 'net10.0')).toBe('net10.0');
        expect(efFramework(['net9.0', 'net10.0'], ['net10.0'], 'net9.0')).toBe('net10.0');
    });
});
