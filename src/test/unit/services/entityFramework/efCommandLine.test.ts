import { commandLine, connectionInArgs, efCoreArgs, ef6Args, Ef6Invocation, maskConnectionSecrets, maskedCommandLine } from '../../../../services/entityFramework/efCommandLine';
import { EMPTY_VALUES, EfFormValues } from '../../../../types/efForm';

const core = (values: Partial<EfFormValues>): EfFormValues => ({ ...EMPTY_VALUES, project: '/w/Data/Data.csproj', startupProject: '/w/Web/Web.csproj', ...values });
const target = ['--project', '/w/Data/Data.csproj', '--startup-project', '/w/Web/Web.csproj'];

describe('EF Core command lines (dotnet ef)', () => {
    it('Add Migration: the name, the output folder and namespace when given, then project, startup project, context, framework', () => {
        expect(efCoreArgs('addMigration', core({ name: 'AddOrders' }), {})).toEqual(['ef', 'migrations', 'add', 'AddOrders', ...target]);
        expect(efCoreArgs('addMigration', core({ name: ' AddOrders ', outputDir: 'Data/Migrations', namespace: 'Shop.Data.Migrations', context: 'Shop.ShopContext' }), { framework: 'net10.0' }))
            .toEqual(['ef', 'migrations', 'add', 'AddOrders', '--output-dir', 'Data/Migrations', '--namespace', 'Shop.Data.Migrations', ...target, '--context', 'Shop.ShopContext', '--framework', 'net10.0']);
    });

    it('no --startup-project when it is the project itself or none', () => {
        expect(efCoreArgs('listMigrations', core({ startupProject: '/w/Data/Data.csproj' }), {})).toEqual(['ef', 'migrations', 'list', '--project', '/w/Data/Data.csproj']);
        expect(efCoreArgs('listMigrations', core({ startupProject: '' }), {})).toEqual(['ef', 'migrations', 'list', '--project', '/w/Data/Data.csproj']);
    });

    it('Remove Migration: --force only when asked', () => {
        expect(efCoreArgs('removeMigration', core({}), {})).toEqual(['ef', 'migrations', 'remove', ...target]);
        expect(efCoreArgs('removeMigration', core({ force: true }), {})).toEqual(['ef', 'migrations', 'remove', '--force', ...target]);
    });

    it('Update Database: the target migration (0 reverts all), the connection only here and in List Migrations', () => {
        expect(efCoreArgs('updateDatabase', core({}), {})).toEqual(['ef', 'database', 'update', ...target]);
        expect(efCoreArgs('updateDatabase', core({ target: '0', connection: 'Data Source=x.db' }), {}))
            .toEqual(['ef', 'database', 'update', '0', '--connection', 'Data Source=x.db', ...target]);
        expect(efCoreArgs('listMigrations', core({ connection: 'Data Source=x.db' }), {})).toEqual(['ef', 'migrations', 'list', '--connection', 'Data Source=x.db', ...target]);
        expect(efCoreArgs('addMigration', core({ name: 'A', connection: 'Data Source=x.db' }), {})).not.toContain('--connection');
    });

    it('Generate SQL Script: from and to, idempotent, the output file (with --prefix-output, so a failure is an error: line)', () => {
        expect(efCoreArgs('generateScript', core({ from: '0' }), {})).toEqual(['ef', 'migrations', 'script', '0', ...target]);
        expect(efCoreArgs('generateScript', core({ from: '1_A', to: '2_B', idempotent: true, output: '/w/deploy.sql' }), {}))
            .toEqual(['ef', 'migrations', 'script', '1_A', '2_B', '--idempotent', '--output', '/w/deploy.sql', '--prefix-output', ...target]);
        expect(efCoreArgs('generateScript', core({ from: '0' }), { scriptFile: '/tmp/x/Data-0-.sql' }))
            .toEqual(['ef', 'migrations', 'script', '0', '--output', '/tmp/x/Data-0-.sql', '--prefix-output', ...target]);
    });

    it('Bundle Migrations: the output (replaced), self-contained with this machine\'s runtime when none was picked', () => {
        expect(efCoreArgs('bundleMigrations', core({ output: '/w/efbundle' }), {})).toEqual(['ef', 'migrations', 'bundle', '--output', '/w/efbundle', '--force', ...target]);
        expect(efCoreArgs('bundleMigrations', core({ output: '/w/efbundle', selfContained: true }), { thisRuntime: 'linux-x64' }))
            .toEqual(['ef', 'migrations', 'bundle', '--output', '/w/efbundle', '--force', '--self-contained', '--target-runtime', 'linux-x64', ...target]);
        expect(efCoreArgs('bundleMigrations', core({ output: 'C:\\w\\efbundle.exe', runtime: 'win-x64' }), {}))
            .toEqual(['ef', 'migrations', 'bundle', '--output', 'C:\\w\\efbundle.exe', '--force', '--target-runtime', 'win-x64', ...target]);
    });

    it('Optimize DbContext and Drop Database', () => {
        expect(efCoreArgs('optimizeDbContext', core({ outputDir: 'CompiledModels' }), {})).toEqual(['ef', 'dbcontext', 'optimize', '--output-dir', 'CompiledModels', ...target]);
        expect(efCoreArgs('optimizeDbContext', core({ outputDir: 'Compiled', namespace: 'Shop.Compiled' }), {}))
            .toEqual(['ef', 'dbcontext', 'optimize', '--output-dir', 'Compiled', '--namespace', 'Shop.Compiled', ...target]);
        expect(efCoreArgs('dropDatabase', core({}), {})).toEqual(['ef', 'database', 'drop', '--force', ...target]);
    });

    it('Check Pending Model Changes and DbContext Info (#175): no connection string, the context when picked', () => {
        expect(efCoreArgs('checkPendingModelChanges', core({ connection: 'Data Source=x.db' }), {})).toEqual(['ef', 'migrations', 'has-pending-model-changes', ...target]);
        expect(efCoreArgs('dbContextInfo', core({ context: 'ShopContext' }), { framework: 'net10.0' }))
            .toEqual(['ef', 'dbcontext', 'info', ...target, '--context', 'ShopContext', '--framework', 'net10.0']);
    });

    it('a Windows drive letter is upper case (dotnet ef compares paths)', () => {
        expect(efCoreArgs('listMigrations', core({ project: 'c:\\w\\Data\\Data.csproj', startupProject: '' }), {})).toEqual(['ef', 'migrations', 'list', '--project', 'C:\\w\\Data\\Data.csproj']);
    });
});

const ef6: Ef6Invocation = {
    file: 'dotnet',
    prefix: ['exec', '--depsfile', '/w/Data/bin/Debug/net10.0/Data.deps.json', '--additionalprobingpath', '/home/u/.nuget/packages',
        '--runtimeconfig', '/w/Data/bin/Debug/net10.0/Data.runtimeconfig.json', '/home/u/.nuget/packages/entityframework/6.5.1/tools/net6.0/any/ef6.dll'],
    assembly: '/w/Data/bin/Debug/net10.0/Data.dll',
    projectDir: '/w/Data',
    language: 'C#',
    rootNamespace: 'Shop.Data',
    cwd: '/w/Data/bin/Debug/net10.0',
};
const common = ['--assembly', '/w/Data/bin/Debug/net10.0/Data.dll', '--project-dir', '/w/Data', '--language', 'C#', '--root-namespace', 'Shop.Data'];
const v6 = (values: Partial<EfFormValues>): EfFormValues => ({ ...EMPTY_VALUES, tool: 'ef6', project: '/w/Data/Data.csproj', ...values });

describe('EF6 command lines (ef6 of the EntityFramework package)', () => {
    it('Enable Migrations: the DbContext, the folder, automatic migrations, overwrite', () => {
        expect(ef6Args('enableMigrations', v6({}), ef6)).toEqual([...ef6.prefix, 'migrations', 'enable', ...common]);
        expect(ef6Args('enableMigrations', v6({ context: 'Shop.Data.ShopContext', migrationsDir: 'Data/Migrations', auto: true, force: true }), ef6))
            .toEqual([...ef6.prefix, 'migrations', 'enable', '--context', 'Shop.Data.ShopContext', '--migrations-dir', 'Data/Migrations', '--auto', '--force', ...common]);
    });

    it('Add Migration: the name, re-scaffold, ignore changes, the migrations configuration', () => {
        expect(ef6Args('addMigration', v6({ name: 'AddOrders' }), ef6)).toEqual([...ef6.prefix, 'migrations', 'add', 'AddOrders', ...common]);
        expect(ef6Args('addMigration', v6({ name: 'AddOrders', force: true, ignoreChanges: true, context: 'Shop.Data.Migrations.Configuration' }), ef6))
            .toEqual([...ef6.prefix, 'migrations', 'add', 'AddOrders', '--force', '--ignore-changes', '--migrations-config', 'Shop.Data.Migrations.Configuration', ...common]);
    });

    it('Update Database: the target, data loss allowed, the connection string with its provider', () => {
        expect(ef6Args('updateDatabase', v6({}), ef6)).toEqual([...ef6.prefix, 'database', 'update', ...common]);
        expect(ef6Args('updateDatabase', v6({ target: '0', force: true, connection: 'Server=.;Database=Shop', connectionProvider: 'System.Data.SqlClient' }), ef6))
            .toEqual([...ef6.prefix, 'database', 'update', '--target', '0', '--force', ...common, '--connection-string', 'Server=.;Database=Shop', '--connection-provider', 'System.Data.SqlClient']);
    });

    it('Generate SQL Script: database update --script with --source and --target (from 0: idempotent), prefixed output to read', () => {
        expect(ef6Args('generateScript', v6({ from: '0' }), ef6)).toEqual([...ef6.prefix, 'database', 'update', '--script', '--source', '0', ...common, '--no-color', '--prefix-output']);
        expect(ef6Args('generateScript', v6({ from: '1_A', to: '2_B', connection: 'x', connectionProvider: 'p' }), ef6))
            .toEqual([...ef6.prefix, 'database', 'update', '--script', '--source', '1_A', '--target', '2_B', ...common, '--no-color', '--prefix-output']);
    });

    it('List Migrations; the startup project\'s configuration file and data folder', () => {
        const withStartup = { ...ef6, config: '/w/Web/App.config', dataDir: '/w/Web/App_Data' };
        expect(ef6Args('listMigrations', v6({ context: 'Cfg' }), withStartup))
            .toEqual([...ef6.prefix, 'migrations', 'list', '--migrations-config', 'Cfg', ...common, '--data-dir', '/w/Web/App_Data', '--config', '/w/Web/App.config']);
    });

    it('.NET Framework: ef6.exe itself, no prefix', () => {
        const exe: Ef6Invocation = { ...ef6, file: 'C:\\p\\entityframework\\6.5.1\\tools\\net45\\any\\ef6.exe', prefix: [], language: 'VB', rootNamespace: undefined };
        expect(ef6Args('listMigrations', v6({}), exe)).toEqual(['migrations', 'list', '--assembly', ef6.assembly, '--project-dir', '/w/Data', '--language', 'VB']);
    });
});

describe('commandLine: the command as the form shows it, to copy into a terminal', () => {
    it('Linux and macOS: POSIX single quotes where needed', () => {
        expect(commandLine('dotnet', ['ef', 'migrations', 'add', 'AddOrders', '--project', '/w/My Shop/Data.csproj'], 'linux'))
            .toBe("dotnet ef migrations add AddOrders --project '/w/My Shop/Data.csproj'");
        expect(commandLine('dotnet', ['ef', 'database', 'update', '--connection', "Data Source=it's.db;Mode=$x"], 'darwin'))
            .toBe("dotnet ef database update --connection 'Data Source=it'\\''s.db;Mode=$x'");
        expect(commandLine('dotnet', ['a', ''], 'linux')).toBe("dotnet a ''");
        expect(commandLine('dotnet', ['--x=a,b', 'C:/p/q.dll', 'net10.0'], 'linux')).toBe('dotnet --x=a,b C:/p/q.dll net10.0');
    });

    it('Windows: PowerShell (VS Code\'s default terminal there, and the Package Manager Console): single quotes, a quote doubled, & before a quoted program', () => {
        expect(commandLine('dotnet', ['ef', 'migrations', 'add', 'AddOrders', '--project', 'C:\\My Shop\\Data.csproj'], 'win32'))
            .toBe("dotnet ef migrations add AddOrders --project 'C:\\My Shop\\Data.csproj'");
        expect(commandLine('dotnet', ['--connection', "Server=.;Database=O'Brien;Password=$ecret"], 'win32'))
            .toBe("dotnet --connection 'Server=.;Database=O''Brien;Password=$ecret'");
        expect(commandLine('C:\\Users\\A B\\.nuget\\packages\\entityframework\\6.5.1\\tools\\net45\\any\\ef6.exe', ['migrations', 'list'], 'win32'))
            .toBe("& 'C:\\Users\\A B\\.nuget\\packages\\entityframework\\6.5.1\\tools\\net45\\any\\ef6.exe' migrations list");
        expect(commandLine('dotnet', ['a', '', 'x,y', '@file', '-p:A=B'], 'win32')).toBe("dotnet a '' 'x,y' '@file' -p:A=B");
        // PowerShell also ends a single-quoted string at a typographic quote (\u2018 \u2019 \u201A \u201B): doubled like '
        expect(commandLine('dotnet', ['--context', 'x\u2019; calc; \u2018'], 'win32')).toBe("dotnet --context 'x\u2019\u2019; calc; \u2018\u2018'");
    });
});

describe('maskConnectionSecrets: a connection string as the task terminal shows it, without its secrets', () => {
    it('masks Password, Pwd, AccountKey, SharedAccessKey, SharedAccessSignature and Token values, any case, spaces around =', () => {
        expect(maskConnectionSecrets('Server=.;Database=Shop;User ID=sa;Password=S3cret!;TrustServerCertificate=True'))
            .toBe('Server=.;Database=Shop;User ID=sa;Password=***;TrustServerCertificate=True');
        expect(maskConnectionSecrets('Host=db;Username=app;pwd = hunter2')).toBe('Host=db;Username=app;pwd = ***');
        expect(maskConnectionSecrets('DefaultEndpointsProtocol=https;AccountName=shop;AccountKey=abc+/def==;EndpointSuffix=core.windows.net'))
            .toBe('DefaultEndpointsProtocol=https;AccountName=shop;AccountKey=***;EndpointSuffix=core.windows.net');
        expect(maskConnectionSecrets('Endpoint=sb://x.servicebus.windows.net/;SharedAccessKeyName=Root;SharedAccessKey=k3y='))
            .toBe('Endpoint=sb://x.servicebus.windows.net/;SharedAccessKeyName=Root;SharedAccessKey=***');
        expect(maskConnectionSecrets('BlobEndpoint=https://a.blob.core.windows.net;SharedAccessSignature=sv=2022&sig=abc'))
            .toBe('BlobEndpoint=https://a.blob.core.windows.net;SharedAccessSignature=***');
        expect(maskConnectionSecrets('Server=x;TOKEN=eyJabc;Access Token=t0k')).toBe('Server=x;TOKEN=***;Access Token=***');
    });

    it('a quoted value with ; inside is masked whole', () => {
        expect(maskConnectionSecrets('Server=.;Password="a;b""c";Database=Shop')).toBe('Server=.;Password=***;Database=Shop');
        expect(maskConnectionSecrets("Server=.;Password='a;b';Database=Shop")).toBe('Server=.;Password=***;Database=Shop');
    });

    it('the password in a URL (user:password@host)', () => {
        expect(maskConnectionSecrets('postgres://app:p%40ss@db:5432/shop')).toBe('postgres://app:***@db:5432/shop');
        expect(maskConnectionSecrets('Server=mongodb://u:pw@h/;Database=x')).toBe('Server=mongodb://u:***@h/;Database=x');
    });

    it('keeps a connection string without secrets as it is', () => {
        expect(maskConnectionSecrets('Data Source=shop.db')).toBe('Data Source=shop.db');
        expect(maskConnectionSecrets('Server=(localdb)\\mssqllocaldb;Database=Shop;Trusted_Connection=True;PasswordPolicy=x'))
            .toBe('Server=(localdb)\\mssqllocaldb;Database=Shop;Trusted_Connection=True;PasswordPolicy=x');
    });
});

describe('connectionInArgs and maskedCommandLine: the line the task shows instead of VS Code\'s echo', () => {
    it('finds --connection (EF Core) and --connection-string (EF6)', () => {
        expect(connectionInArgs(['ef', 'database', 'update', '--connection', 'Server=.;Password=x'])).toBe(true);
        expect(connectionInArgs(['exec', 'ef6.dll', '--connection-string', 'Server=.', '--connection-provider', 'System.Data.SqlClient'])).toBe(true);
        expect(connectionInArgs(['ef', 'migrations', 'add', 'X'])).toBe(false);
        expect(connectionInArgs(['ef', 'migrations', 'add', '--connection'])).toBe(false);
    });

    it('the command line with the connection string\'s secrets masked, quoted for the platform', () => {
        expect(maskedCommandLine('dotnet', ['ef', 'database', 'update', '--connection', 'Server=.;Password=S3cret', '--project', '/w/Data.csproj'], 'linux'))
            .toBe("dotnet ef database update --connection 'Server=.;Password=***' --project /w/Data.csproj");
        expect(maskedCommandLine('dotnet', ['ef', 'migrations', 'list', '--connection', 'Server=.;Pwd=S3cret'], 'win32'))
            .toBe("dotnet ef migrations list --connection 'Server=.;Pwd=***'");
        expect(maskedCommandLine('dotnet', ['exec', 'ef6.dll', '--connection-string', 'Server=.;Password=S3cret'], 'linux'))
            .toBe("dotnet exec ef6.dll --connection-string 'Server=.;Password=***'");
    });
});
