jest.mock('vscode', () => ({}), { virtual: true });
jest.mock('../../../../services/solution/solutionService', () => ({ SolutionService: { getActiveSolution: () => undefined } }));
jest.mock('../../../../services/debug/debugConfigService', () => ({ DebugConfigService: { getStartupProject: () => null } }));
jest.mock('../../../../services/solution/workspaceFolders', () => ({ solutionWorkspaceFolder: () => undefined }));

import { EfDeps, runEfAction } from '../../../../services/entityFramework/efCommands';

const calls: string[] = [];
const migrationsJson = [
    'info:    Build started...',
    'data:    [',
    'data:      { "id": "1_Initial", "name": "Initial", "safeName": "Initial", "applied": true },',
    'data:      { "id": "2_AddTitle", "name": "AddTitle", "safeName": "AddTitle", "applied": true },',
    'data:      { "id": "3_AddRating", "name": "AddRating", "safeName": "AddRating", "applied": false }',
    'data:    ]',
].join('\n');
const deps = (overrides: Partial<EfDeps> = {}): EfDeps => ({
    ensureTool: async () => true,
    isExecutable: project => project.endsWith('Web.csproj'),
    solutionStartup: () => '/w/Web/Web.csproj',
    framework: () => undefined,
    listContexts: async () => 'Build succeeded.\nShop.ShopContext\n',
    askName: async () => 'AddOrders',
    pick: async items => items[1],
    confirm: async () => true,
    run: async (args, cwd, label) => { calls.push(`run ${label} in ${cwd}: ${args.join(' ')}`); },
    warn: message => { calls.push(`warn ${message}`); },
    listMigrations: async args => { calls.push(`list ${args.join(' ')}`); return migrationsJson; },
    pickItem: async (items, placeHolder) => { calls.push(`pick ${placeHolder}: ${items.map(i => i.label).join(', ')}`); return items[0].value; },
    scriptPath: fileName => `/tmp/ef/${fileName}`,
    script: async (args, cwd, file) => { calls.push(`script ${file} in ${cwd}: ${args.join(' ')}`); },
    fail: (message, error) => { calls.push(`fail ${message} ${String(error)}`); },
    runtime: () => 'linux-x64',
    askBundlePath: async fileName => { calls.push(`save ${fileName}`); return `/w/${fileName}`; },
    askText: async (prompt, value) => { calls.push(`text ${prompt} [${value}]`); return value; },
    contextInfo: async args => { calls.push(`info ${args.join(' ')}`); return 'data: { "providerName": "Microsoft.EntityFrameworkCore.Sqlite", "databaseName": "main", "dataSource": "/w/Web/shop.db" }'; },
    isRestored: () => true,
    restore: async projects => { calls.push(`restore ${projects.join(' ')}`); return true; },
    ...overrides,
});
beforeEach(() => { calls.length = 0; });

describe('runEfAction', () => {
    it('runs nothing when dotnet-ef is missing and was not installed', async () => {
        await runEfAction('addMigration', '/w/Data/Data.csproj', deps({ ensureTool: async (cwd, project) => { calls.push(`ensure in ${cwd} for ${project}`); return false; } }));
        expect(calls).toEqual(['ensure in /w/Data for /w/Data/Data.csproj']);
    });

    it('goes on once dotnet-ef is there (found, restored or just installed)', async () => {
        await runEfAction('updateDatabase', '/w/Web/Web.csproj', deps({ ensureTool: async cwd => { calls.push(`ensure in ${cwd}`); return true; } }));
        expect(calls).toEqual(['ensure in /w/Web', 'run Update Database (Web) in /w/Web: ef database update --project /w/Web/Web.csproj']);
    });

    it('restores the project and its startup project first when they were never restored (a fresh clone: dotnet ef needs project.assets.json)', async () => {
        await runEfAction('listMigrations', '/w/Data/Data.csproj', deps({ isRestored: () => false }));
        expect(calls).toEqual([
            'restore /w/Data/Data.csproj /w/Web/Web.csproj',
            'run List Migrations (Data) in /w/Data: ef migrations list --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj',
        ]);
    });

    it('restores only what was never restored, and runs nothing when the restore fails', async () => {
        await runEfAction('listMigrations', '/w/Data/Data.csproj', deps({ isRestored: project => project.endsWith('Web.csproj'), restore: async projects => { calls.push(`restore ${projects.join(' ')}`); return false; } }));
        expect(calls).toEqual(['restore /w/Data/Data.csproj']);
    });

    it('adds a migration in a library with the solution startup project', async () => {
        await runEfAction('addMigration', '/w/Data/Data.csproj', deps());
        expect(calls).toEqual(['run Add Migration AddOrders (Data) in /w/Data: ef migrations add AddOrders --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj']);
    });

    it('uses a project that can start as its own startup project', async () => {
        await runEfAction('updateDatabase', '/w/Web/Web.csproj', deps());
        expect(calls).toEqual(['run Update Database (Web) in /w/Web: ef database update --project /w/Web/Web.csproj']);
    });

    it('asks which DbContext when there are several, and stops when none is picked', async () => {
        const several = deps({ listContexts: async () => 'Shop.ShopContext\nShop.AuditContext\n' });
        await runEfAction('addMigration', '/w/Data/Data.csproj', several);
        expect(calls[0]).toContain('--context Shop.AuditContext');

        calls.length = 0;
        await runEfAction('addMigration', '/w/Data/Data.csproj', { ...several, pick: async () => undefined });
        expect(calls).toEqual([]);
    });

    it('goes on without a context when listing them fails', async () => {
        await runEfAction('removeMigration', '/w/Web/Web.csproj', deps({ listContexts: async () => { throw new Error('build failed'); } }));
        expect(calls).toEqual(['run Remove Migration (Web) in /w/Web: ef migrations remove --project /w/Web/Web.csproj']);
    });

    it('asks before changing the database or removing a migration, and does nothing when declined', async () => {
        const asked: string[] = [];
        const declining = deps({ confirm: async message => { asked.push(message); return false; } });
        await runEfAction('updateDatabase', '/w/Web/Web.csproj', declining);
        await runEfAction('removeMigration', '/w/Web/Web.csproj', declining);
        expect(calls).toEqual([]);
        expect(asked[0]).toContain('Apply the pending migrations of Web');
        expect(asked[1]).toContain('Remove the last migration of Web');
    });

    it('says a startup project is needed when the project cannot start and none is set', async () => {
        await runEfAction('updateDatabase', '/w/Data/Data.csproj', deps({ solutionStartup: () => null }));
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatch(/^warn Entity Framework runs the startup project/);
    });

    it('stops when no name is entered', async () => {
        await runEfAction('addMigration', '/w/Web/Web.csproj', deps({ askName: async () => undefined }));
        expect(calls).toEqual([]);
    });

    it('passes the framework of a multi-targeted project to dbcontext list and the command (EF Core 10 needs --framework)', async () => {
        const asked: string[] = [];
        await runEfAction('addMigration', '/w/Data/Data.csproj', deps({
            framework: (project, startupProject) => { asked.push(`${project} ${startupProject}`); return 'net10.0'; },
            listContexts: async args => { calls.push(`contexts ${args.join(' ')}`); return 'Shop.ShopContext\n'; },
        }));
        expect(asked).toEqual(['/w/Data/Data.csproj /w/Web/Web.csproj']);
        expect(calls).toEqual([
            'contexts ef dbcontext list --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj --framework net10.0',
            'run Add Migration AddOrders (Data) in /w/Data: ef migrations add AddOrders --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj --framework net10.0',
        ]);
    });
});

describe('Generate SQL Script...', () => {
    it('scripts from the empty database to the last migration by default, without asking the database', async () => {
        await runEfAction('generateScript', '/w/Data/Data.csproj', deps());
        expect(calls).toEqual([
            'list ef migrations list --json --prefix-output --no-connect --no-build --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj',
            'pick From which migration? (the script starts after it): (initial), Initial, AddTitle, AddRating',
            'pick To which migration? (the script ends with it): AddRating, AddTitle, Initial',
            'pick Idempotent script?: No, Yes',
            'script /tmp/ef/Data-0-3_AddRating.sql in /w/Data: ef migrations script 0 3_AddRating --output /tmp/ef/Data-0-3_AddRating.sql --no-build --prefix-output --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj',
        ]);
    });

    it('scripts between the picked migrations, idempotent when chosen', async () => {
        const answers = ['1_Initial', '2_AddTitle', 'idempotent'];
        await runEfAction('generateScript', '/w/Web/Web.csproj', deps({ pickItem: async () => answers.shift() }));
        expect(calls[calls.length - 1]).toBe('script /tmp/ef/Web-1_Initial-2_AddTitle.sql in /w/Web: ef migrations script 1_Initial 2_AddTitle --idempotent --output /tmp/ef/Web-1_Initial-2_AddTitle.sql --no-build --prefix-output --project /w/Web/Web.csproj');
    });

    it('builds while listing when the DbContexts could not be listed (the build error shows)', async () => {
        await runEfAction('generateScript', '/w/Web/Web.csproj', deps({ listContexts: async () => { throw new Error('build failed'); } }));
        expect(calls[0]).toBe('list ef migrations list --json --prefix-output --no-connect --project /w/Web/Web.csproj');
    });

    it('stops when a pick is cancelled', async () => {
        for (const cancelAt of [0, 1, 2]) {
            calls.length = 0;
            let n = 0;
            await runEfAction('generateScript', '/w/Web/Web.csproj', deps({ pickItem: async items => n++ === cancelAt ? undefined : items[0].value }));
            expect(calls.filter(c => c.startsWith('script'))).toEqual([]);
        }
    });

    it('says when the project has no migrations', async () => {
        await runEfAction('generateScript', '/w/Web/Web.csproj', deps({ listMigrations: async () => 'data:    []' }));
        expect(calls).toEqual(['warn Web has no migrations.']);
    });

    it('reports a failing list or script with the reason', async () => {
        await runEfAction('generateScript', '/w/Web/Web.csproj', deps({ listMigrations: async () => { throw new Error('Build failed.'); } }));
        expect(calls).toEqual(['fail Could not read the migrations of Web. Error: Build failed.']);

        calls.length = 0;
        await runEfAction('generateScript', '/w/Web/Web.csproj', deps({ script: async () => { throw new Error('No DbContext'); } }));
        expect(calls[calls.length - 1]).toBe('fail Generate SQL Script failed for Web. Error: No DbContext');
    });
});

describe('Update Database to Migration...', () => {
    it('lists the migrations with the database (applied or not) and updates forward without asking again', async () => {
        const answer = deps({ pickItem: async (items, placeHolder) => { calls.push(`pick ${placeHolder}: ${items.map(i => `${i.label} [${i.description}]`).join(', ')}`); return '3_AddRating'; } });
        await runEfAction('updateDatabaseToMigration', '/w/Data/Data.csproj', answer);
        expect(calls).toEqual([
            'list ef migrations list --json --prefix-output --no-build --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj',
            'pick Update the database of Data to which migration?: (initial) [remove all migrations], Initial [applied], AddTitle [applied], AddRating [not applied]',
            'run Update Database to AddRating (Data) in /w/Data: ef database update 3_AddRating --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj',
        ]);
    });

    it('asks before going back, and does nothing when declined', async () => {
        const asked: string[] = [];
        await runEfAction('updateDatabaseToMigration', '/w/Web/Web.csproj', deps({
            pickItem: async () => '1_Initial',
            confirm: async message => { asked.push(message); return false; },
        }));
        expect(asked).toEqual(['This reverts the database to Initial; the data of later migrations may be lost. Continue?']);
        expect(calls.filter(c => c.startsWith('run'))).toEqual([]);

        calls.length = 0;
        await runEfAction('updateDatabaseToMigration', '/w/Web/Web.csproj', deps({ pickItem: async () => '0' }));
        expect(calls[calls.length - 1]).toBe('run Update Database to (initial) (Web) in /w/Web: ef database update 0 --project /w/Web/Web.csproj');
    });

    it('does nothing when no migration is picked', async () => {
        const asked: string[] = [];
        await runEfAction('updateDatabaseToMigration', '/w/Web/Web.csproj', deps({
            pickItem: async () => undefined,
            confirm: async message => { asked.push(message); return true; },
        }));
        expect(asked).toEqual([]);
        expect(calls.filter(c => c.startsWith('run'))).toEqual([]);
    });
});

describe('List Migrations and Optimize DbContext', () => {
    it('lists the migrations in a task, with the startup project of a library', async () => {
        await runEfAction('listMigrations', '/w/Data/Data.csproj', deps());
        expect(calls).toEqual(['run List Migrations (Data) in /w/Data: ef migrations list --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj']);
    });

    it('generates the compiled model of the picked DbContext in a task, into the folder and namespace asked', async () => {
        await runEfAction('optimizeDbContext', '/w/Web/Web.csproj', deps({ listContexts: async () => 'Shop.ShopContext\nShop.AuditContext\n', pick: async items => items[0] }));
        expect(calls).toEqual([
            'text Folder of the compiled model, in the project [CompiledModels]',
            'text Namespace of the compiled model (empty: from the project and the folder) []',
            'run Optimize DbContext (Web) in /w/Web: ef dbcontext optimize --output-dir CompiledModels --project /w/Web/Web.csproj --context Shop.ShopContext',
        ]);
    });

    it('passes the namespace given, refuses a folder outside the project, and stops on Escape', async () => {
        const answers = ['Data/Compiled', 'Shop.Compiled'];
        let validate: ((value: string) => string | undefined) | undefined;
        await runEfAction('optimizeDbContext', '/w/Web/Web.csproj', deps({ askText: async (_, __, check) => { validate ??= check; return answers.shift(); } }));
        expect(calls).toEqual(['run Optimize DbContext (Web) in /w/Web: ef dbcontext optimize --output-dir Data/Compiled --namespace Shop.Compiled --project /w/Web/Web.csproj']);
        expect(validate?.('../Other')).toBe('Enter a folder inside the project');
        expect(validate?.('')).toBe('Enter a folder inside the project');
        expect(validate?.('CompiledModels')).toBeUndefined();

        calls.length = 0;
        await runEfAction('optimizeDbContext', '/w/Web/Web.csproj', deps({ askText: async () => undefined }));
        expect(calls).toEqual([]);
    });

    it('refuses a namespace that is not one', async () => {
        let validate: ((value: string) => string | undefined) | undefined;
        const answers = ['CompiledModels', undefined];
        await runEfAction('optimizeDbContext', '/w/Web/Web.csproj', deps({ askText: async (_, __, check) => { validate = check; return answers.shift(); } }));
        expect(validate?.('Shop..Compiled')).toBe('Enter a namespace (names separated by dots) or nothing');
        expect(validate?.('')).toBeUndefined();
        expect(validate?.('Shop.Compiled')).toBeUndefined();
    });

    it('makes sure dotnet-ef is there first, and runs nothing when it is not installed', async () => {
        const ensureTool = async (cwd: string) => { calls.push(`ensure in ${cwd}`); return false; };
        await runEfAction('optimizeDbContext', '/w/Web/Web.csproj', deps({ ensureTool }));
        await runEfAction('listMigrations', '/w/Web/Web.csproj', deps({ ensureTool }));
        await runEfAction('bundleMigrations', '/w/Web/Web.csproj', deps({ ensureTool }));
        expect(calls).toEqual(['ensure in /w/Web', 'ensure in /w/Web', 'ensure in /w/Web']);
    });
});

describe('Drop Database...', () => {
    it('asks, naming the database the DbContext uses, then drops it in a task', async () => {
        const confirm = jest.fn(async (message: string, button: string) => { calls.push(`confirm ${message} [${button}]`); return true; });
        await runEfAction('dropDatabase', '/w/Data/Data.csproj', deps({ confirm }));
        expect(calls).toEqual([
            'info ef dbcontext info --json --prefix-output --no-build --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj',
            'confirm Drop the database /w/Web/shop.db of Data? All its data is lost. [Drop Database]',
            'run Drop Database (Data) in /w/Data: ef database drop --force --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj',
        ]);
    });

    it('names the server of a database on a server', async () => {
        const confirm = jest.fn(async (message: string) => { calls.push(`confirm ${message}`); return false; });
        await runEfAction('dropDatabase', '/w/Web/Web.csproj', deps({
            confirm,
            contextInfo: async () => 'data: { "providerName": "Microsoft.EntityFrameworkCore.SqlServer", "databaseName": "Shop", "dataSource": "localhost" }',
        }));
        expect(calls).toEqual(['confirm Drop the database Shop on localhost of Web? All its data is lost.']);
    });

    it('builds first when no DbContext was found (so the build error shows), and does nothing when the database cannot be read', async () => {
        await runEfAction('dropDatabase', '/w/Web/Web.csproj', deps({ listContexts: async () => 'Build FAILED.', contextInfo: async args => { calls.push(`info ${args.join(' ')}`); throw new Error('build failed'); } }));
        expect(calls).toEqual([
            'info ef dbcontext info --json --prefix-output --project /w/Web/Web.csproj',
            'fail Could not read the database of Web. Error: build failed',
        ]);
    });

    it('drops nothing when the question is cancelled', async () => {
        await runEfAction('dropDatabase', '/w/Web/Web.csproj', deps({ confirm: async () => false }));
        expect(calls.filter(c => c.startsWith('run'))).toEqual([]);
    });
});

describe('Bundle Migrations...', () => {
    const picking = (...answers: string[]) => deps({
        pickItem: async (items, placeHolder) => { calls.push(`pick ${placeHolder}: ${items.map(i => i.label).join(', ')}`); return answers.shift(); },
    });

    it('asks the runtime (this machine first), self-contained or not, and where; then bundles in a task', async () => {
        await runEfAction('bundleMigrations', '/w/Data/Data.csproj', picking('', 'no'));
        expect(calls).toEqual([
            'pick For which runtime?: This machine (linux-x64), linux-x64, linux-arm64, linux-musl-x64, win-x64, win-arm64, osx-arm64, osx-x64',
            'pick Include the .NET runtime (self-contained)?: No, Yes',
            'save efbundle',
            'run Bundle Migrations (Data) in /w/Data: ef migrations bundle --output /w/efbundle --force --project /w/Data/Data.csproj --startup-project /w/Web/Web.csproj',
        ]);
    });

    it('bundles for another runtime, self-contained, with .exe for Windows', async () => {
        await runEfAction('bundleMigrations', '/w/Web/Web.csproj', picking('win-x64', 'yes'));
        expect(calls.slice(-2)).toEqual([
            'save efbundle.exe',
            'run Bundle Migrations (Web) in /w/Web: ef migrations bundle --output /w/efbundle.exe --force --self-contained --target-runtime win-x64 --project /w/Web/Web.csproj',
        ]);
    });

    it('names this machine\'s runtime when the bundle is self-contained (the SDK needs one)', async () => {
        await runEfAction('bundleMigrations', '/w/Web/Web.csproj', picking('', 'yes'));
        expect(calls[calls.length - 1]).toContain('--self-contained --target-runtime linux-x64 ');
    });

    it('stops when a question is cancelled', async () => {
        for (const answers of [[], [''], ['', 'no']]) {
            calls.length = 0;
            await runEfAction('bundleMigrations', '/w/Web/Web.csproj', { ...picking(...answers), askBundlePath: async () => undefined });
            expect(calls.filter(c => c.startsWith('run'))).toEqual([]);
        }
    });
});
