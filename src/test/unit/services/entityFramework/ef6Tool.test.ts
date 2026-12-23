import * as path from 'path';
import {
    Ef6Properties, ef6Invocation, ef6PackageFolder, ef6Tool, ef6Migrations, findClasses, parseEf6Script, startupConfigFile,
} from '../../../../services/entityFramework/ef6Tool';

const assets = (version: string, folders: string[]) => JSON.stringify({
    libraries: { [`EntityFramework/${version}`]: { type: 'package', path: `entityframework/${version}` }, 'Microsoft.Data.SqlClient/5.1.1': { type: 'package', path: 'microsoft.data.sqlclient/5.1.1' } },
    packageFolders: Object.fromEntries(folders.map(folder => [folder, {}])),
});

describe('ef6PackageFolder: the EntityFramework package the project restored (project.assets.json)', () => {
    it('is in the first package folder that has it', () => {
        const has = new Set([path.join('/cache', 'entityframework/6.5.1', 'tools')]);
        expect(ef6PackageFolder(assets('6.5.1', ['/fallback/', '/cache/']), file => has.has(file))).toBe(path.join('/cache', 'entityframework/6.5.1'));
    });

    it('is undefined without the package, with an unreadable file, or when no folder has it', () => {
        expect(ef6PackageFolder(JSON.stringify({ libraries: {}, packageFolders: { '/cache/': {} } }), () => true)).toBeUndefined();
        expect(ef6PackageFolder('not json', () => true)).toBeUndefined();
        expect(ef6PackageFolder(assets('6.5.1', ['/cache/']), () => false)).toBeUndefined();
    });

    it('does not take EntityFramework.SqlServerCompact or the like', () => {
        const json = JSON.stringify({ libraries: { 'EntityFramework.SqlServerCompact/6.4.4': { path: 'entityframework.sqlservercompact/6.4.4' } }, packageFolders: { '/c/': {} } });
        expect(ef6PackageFolder(json, () => true)).toBeUndefined();
    });
});

describe('ef6Tool: which ef6 of the package, by the target framework (as EntityFramework6.psm1 picks it)', () => {
    const pkg = '/cache/entityframework/6.5.1';
    const layout65 = ['tools/net6.0/any/ef6.dll', 'tools/net45/any/ef6.exe', 'tools/net45/win-x86/ef6.exe', 'tools/net45/win-arm64/ef6.exe', 'tools/net40/any/ef6.exe']
        .map(file => path.join(pkg, file));
    const files = new Set(layout65);
    const dirs: Record<string, string[]> = { [path.join(pkg, 'tools')]: ['net6.0', 'net45', 'net40', 'EntityFramework6.psm1'] };
    const fs = { exists: (file: string) => files.has(file), listDir: (dir: string) => dirs[dir] ?? [] };

    it('.NET: the ef6.dll of the newest .NET tools folder (6.5: net6.0)', () => {
        expect(ef6Tool(pkg, { identifier: '.NETCoreApp', version: 'v10.0', platformTarget: 'AnyCPU' }, fs)).toEqual({ kind: 'dll', file: path.join(pkg, 'tools/net6.0/any/ef6.dll') });
    });

    it('.NET with 6.4: netcoreapp3.0', () => {
        const old = '/cache/entityframework/6.4.4';
        const dll = path.join(old, 'tools/netcoreapp3.0/any/ef6.dll');
        expect(ef6Tool(old, { identifier: '.NETCoreApp', version: 'v8.0', platformTarget: '' }, {
            exists: file => file === dll, listDir: dir => dir === path.join(old, 'tools') ? ['net40', 'net45', 'netcoreapp3.0'] : [],
        })).toEqual({ kind: 'dll', file: dll });
    });

    it('.NET Framework: net45 (net40 below 4.5), the runtime folder by the platform', () => {
        expect(ef6Tool(pkg, { identifier: '.NETFramework', version: 'v4.8', platformTarget: 'AnyCPU' }, fs)).toEqual({ kind: 'exe', file: path.join(pkg, 'tools/net45/any/ef6.exe') });
        expect(ef6Tool(pkg, { identifier: '.NETFramework', version: 'v4.7.2', platformTarget: 'x64' }, fs)).toEqual({ kind: 'exe', file: path.join(pkg, 'tools/net45/any/ef6.exe') });
        expect(ef6Tool(pkg, { identifier: '.NETFramework', version: 'v4.8', platformTarget: 'x86' }, fs)).toEqual({ kind: 'exe', file: path.join(pkg, 'tools/net45/win-x86/ef6.exe') });
        expect(ef6Tool(pkg, { identifier: '.NETFramework', version: 'v4.8', platformTarget: 'ARM64' }, fs)).toEqual({ kind: 'exe', file: path.join(pkg, 'tools/net45/win-arm64/ef6.exe') });
        expect(ef6Tool(pkg, { identifier: '.NETFramework', version: 'v4.0', platformTarget: '' }, fs)).toEqual({ kind: 'exe', file: path.join(pkg, 'tools/net40/any/ef6.exe') });
    });

    it('nothing for a platform without a tool (ARM64 before 6.5) or another framework', () => {
        const without = { exists: (file: string) => file !== path.join(pkg, 'tools/net45/win-arm64/ef6.exe') && files.has(file), listDir: fs.listDir };
        expect(ef6Tool(pkg, { identifier: '.NETFramework', version: 'v4.8', platformTarget: 'ARM64' }, without)).toBeUndefined();
        expect(ef6Tool(pkg, { identifier: '.NETStandard', version: 'v2.1', platformTarget: '' }, fs)).toBeUndefined();
    });
});

const props = (over: Partial<Ef6Properties> = {}): Ef6Properties => ({
    TargetPath: '/w/Data/bin/Debug/net10.0/Shop.Data.dll',
    TargetDir: '/w/Data/bin/Debug/net10.0/',
    AssemblyName: 'Shop.Data',
    RootNamespace: 'Shop.Data',
    TargetFrameworkIdentifier: '.NETCoreApp',
    TargetFrameworkVersion: 'v10.0',
    ...over,
});

describe('ef6Invocation', () => {
    const dll = { kind: 'dll' as const, file: '/cache/entityframework/6.5.1/tools/net6.0/any/ef6.dll' };

    it('.NET: dotnet exec with the project\'s deps.json, the package folders and its runtimeconfig.json; runs in the output folder', () => {
        const invocation = ef6Invocation('/w/Data/Shop.Data.csproj', props(), dll, {
            packageFolders: ['/cache/', '/fallback'], exists: () => true, runtimeConfig: () => { throw new Error('not needed'); }, platform: 'linux',
        });
        expect(invocation).toEqual({
            file: 'dotnet',
            prefix: ['exec', '--depsfile', path.join('/w/Data/bin/Debug/net10.0/', 'Shop.Data.deps.json'), '--additionalprobingpath', '/cache', '--additionalprobingpath', '/fallback',
                '--runtimeconfig', path.join('/w/Data/bin/Debug/net10.0/', 'Shop.Data.runtimeconfig.json'), dll.file],
            assembly: '/w/Data/bin/Debug/net10.0/Shop.Data.dll',
            projectDir: '/w/Data',
            language: 'C#',
            rootNamespace: 'Shop.Data',
            cwd: '/w/Data/bin/Debug/net10.0/',
        });
    });

    it('a library has no runtimeconfig.json: one for its framework (ef6.dll\'s own wants .NET 6)', () => {
        const made: string[] = [];
        const invocation = ef6Invocation('/w/Data/Shop.Data.vbproj', props(), dll, {
            packageFolders: [], exists: file => !file.endsWith('.runtimeconfig.json'), runtimeConfig: version => { made.push(version); return '/tmp/p/ef6.runtimeconfig.json'; }, platform: 'linux',
        });
        expect(made).toEqual(['10.0']);
        expect(invocation.prefix).toEqual(['exec', '--depsfile', path.join('/w/Data/bin/Debug/net10.0/', 'Shop.Data.deps.json'), '--runtimeconfig', '/tmp/p/ef6.runtimeconfig.json', dll.file]);
        expect(invocation.language).toBe('VB');
    });

    it('.NET Framework: ef6.exe on Windows, with mono elsewhere; no root namespace when there is none', () => {
        const exe = { kind: 'exe' as const, file: 'C:\\cache\\entityframework\\6.5.1\\tools\\net45\\any\\ef6.exe' };
        const net48 = props({ TargetFrameworkIdentifier: '.NETFramework', TargetFrameworkVersion: 'v4.8', RootNamespace: '' });
        const options = { packageFolders: [], exists: () => true, runtimeConfig: () => '', platform: 'win32' as NodeJS.Platform };
        expect(ef6Invocation('/w/Data/Shop.Data.csproj', net48, exe, options)).toMatchObject({ file: exe.file, prefix: [], rootNamespace: undefined });
        expect(ef6Invocation('/w/Data/Shop.Data.csproj', net48, exe, { ...options, platform: 'linux' })).toMatchObject({ file: 'mono', prefix: [exe.file] });
    });
});

describe('startupConfigFile: App.config or Web.config of the startup project (--config)', () => {
    it('finds either, in any case', () => {
        expect(startupConfigFile('/w/Web', ['Program.cs', 'web.config'])).toBe(path.join('/w/Web', 'web.config'));
        expect(startupConfigFile('/w/App', ['App.config'])).toBe(path.join('/w/App', 'App.config'));
        expect(startupConfigFile('/w/App', ['appsettings.json'])).toBeUndefined();
    });
});

describe('parseEf6Script: the SQL of `database update --script --prefix-output`', () => {
    it('takes the data lines without their prefix, and keeps blank and indented lines', () => {
        const output = ['info:    Applying explicit migration: 1_Initial.', 'data:    CREATE TABLE [dbo].[Blogs] (', 'data:        [Id] [int] NOT NULL IDENTITY,', 'data:    ', 'data:    )', 'verbose: x'].join('\n');
        expect(parseEf6Script(output)).toBe('CREATE TABLE [dbo].[Blogs] (\n    [Id] [int] NOT NULL IDENTITY,\n\n)\n');
    });
});

describe('ef6Migrations: the migrations of the project, from their files (ef6 lists only applied ones)', () => {
    it('finds <15 digits>_<Name>.cs, oldest first, not the designer files', () => {
        expect(ef6Migrations(['Migrations/202612231800134_Initial.cs', 'Migrations/202612231800134_Initial.Designer.cs', 'Migrations/202612240900001_AddTitle.cs',
            'Migrations/Configuration.cs', 'Models/2026_Report.cs'])).toEqual([
            { id: '202612231800134_Initial', name: 'Initial' },
            { id: '202612240900001_AddTitle', name: 'AddTitle' },
        ]);
    });
});

describe('findClasses: DbContexts and migrations configurations in C# source', () => {
    it('finds classes deriving from DbMigrationsConfiguration<T> with their namespace (block or file-scoped)', () => {
        const block = 'namespace Shop.Data.Migrations\n{\n    internal sealed class Configuration : DbMigrationsConfiguration<Shop.Data.ShopContext>\n    { }\n}';
        const fileScoped = 'namespace Shop.Audit;\npublic class AuditConfiguration : System.Data.Entity.Migrations.DbMigrationsConfiguration<AuditContext> { }';
        expect(findClasses([block, fileScoped], 'DbMigrationsConfiguration')).toEqual(['Shop.Data.Migrations.Configuration', 'Shop.Audit.AuditConfiguration']);
    });

    it('finds DbContexts, not other classes', () => {
        const source = 'namespace Shop;\npublic class ShopContext : DbContext { }\npublic class Blog { }\nclass Other : DbContextOptions { }\npublic partial class Audit : System.Data.Entity.DbContext, IDisposable { }';
        expect(findClasses([source], 'DbContext')).toEqual(['Shop.ShopContext', 'Shop.Audit']);
    });
});
