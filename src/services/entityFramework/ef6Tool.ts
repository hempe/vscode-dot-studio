import * as path from 'path';
import { Ef6Invocation } from './efCommandLine';

// Entity Framework 6's command-line tool, ef6, comes in the EntityFramework package itself (tools/), as the Package Manager
// Console runs it (EntityFramework6.psm1): ef6.exe for .NET Framework, `dotnet exec ... ef6.dll` for .NET. These find it and
// put its command together from the project's build output.

/**
 * The folder of the EntityFramework package the project restored, from its `project.assets.json`: the library
 * `EntityFramework/<version>` in the first package folder that has its tools; undefined when the project has none
 */
export function ef6PackageFolder(assetsJson: string, exists: (file: string) => boolean): string | undefined {
    let assets: { libraries?: Record<string, { path?: string }>; packageFolders?: Record<string, unknown> };
    try {
        assets = JSON.parse(assetsJson) as typeof assets;
    } catch {
        return undefined;
    }
    const entry = Object.entries(assets.libraries ?? {}).find(([key]) => /^EntityFramework\/6\./i.test(key));
    const relative = entry?.[1].path ?? (entry ? entry[0].toLowerCase() : undefined);
    if (!relative) {
        return undefined;
    }
    return Object.keys(assets.packageFolders ?? {}).map(folder => path.join(folder, relative)).find(folder => exists(path.join(folder, 'tools')));
}

/** The package folders of `project.assets.json` (the probing paths of `dotnet exec`) */
export function packageFolders(assetsJson: string): string[] {
    try {
        return Object.keys((JSON.parse(assetsJson) as { packageFolders?: Record<string, unknown> }).packageFolders ?? {});
    } catch {
        return [];
    }
}

export interface Ef6Framework {
    /** MSBuild's TargetFrameworkIdentifier: `.NETCoreApp` or `.NETFramework` */
    readonly identifier: string;
    /** MSBuild's TargetFrameworkVersion: `v10.0`, `v4.8` */
    readonly version: string;
    /** MSBuild's PlatformTarget (x86, x64, ARM64, AnyCPU or empty) */
    readonly platformTarget: string;
}

export type Ef6Tool = { readonly kind: 'dll' | 'exe'; readonly file: string };

/** The version of `v4.7.2` or `net6.0` / `netcoreapp3.0` as numbers, to compare */
function versionOf(text: string): number[] {
    return (/(\d+(?:\.\d+)*)/.exec(text)?.[1] ?? '0').split('.').map(Number);
}

function compareVersions(a: number[], b: number[]): number {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
        const difference = (a[i] ?? 0) - (b[i] ?? 0);
        if (difference !== 0) {
            return difference;
        }
    }
    return 0;
}

/**
 * Which ef6 of the package: for .NET Framework `tools/net45/<runtime>/ef6.exe` (`net40` below 4.5; `win-x86` for x86,
 * `win-arm64` for ARM64, else `any`), for .NET the `any/ef6.dll` of the newest .NET folder (6.5: `net6.0`, 6.4: `netcoreapp3.0`)
 */
export function ef6Tool(packageFolder: string, framework: Ef6Framework, fs: { exists(file: string): boolean; listDir(dir: string): string[] }): Ef6Tool | undefined {
    const tools = path.join(packageFolder, 'tools');
    if (framework.identifier === '.NETFramework') {
        const frameworkDir = compareVersions(versionOf(framework.version), [4, 5]) < 0 ? 'net40' : 'net45';
        const platform = framework.platformTarget.toLowerCase();
        const runtimeDir = platform === 'x86' ? 'win-x86' : platform === 'arm64' ? 'win-arm64' : 'any';
        const exe = path.join(tools, frameworkDir, runtimeDir, 'ef6.exe');
        return fs.exists(exe) ? { kind: 'exe', file: exe } : undefined;
    }
    if (framework.identifier === '.NETCoreApp') {
        const dll = fs.listDir(tools)
            .filter(name => /^net(coreapp)?\d+\.\d+$/i.test(name) && !/^net4/i.test(name))
            .sort((a, b) => compareVersions(versionOf(b), versionOf(a)))
            .map(name => path.join(tools, name, 'any', 'ef6.dll'))
            .find(file => fs.exists(file));
        return dll ? { kind: 'dll', file: dll } : undefined;
    }
    return undefined;
}

/** The MSBuild properties of the DbContext project that ef6 needs (after its build) */
export interface Ef6Properties {
    readonly TargetPath: string;
    readonly TargetDir: string;
    readonly AssemblyName: string;
    readonly RootNamespace: string;
    readonly TargetFrameworkIdentifier: string;
    readonly TargetFrameworkVersion: string;
}

export const EF6_PROPERTIES: readonly (keyof Ef6Properties | 'ProjectAssetsFile' | 'PlatformTarget')[] = [
    'TargetPath', 'TargetDir', 'AssemblyName', 'RootNamespace', 'TargetFrameworkIdentifier', 'TargetFrameworkVersion', 'ProjectAssetsFile', 'PlatformTarget',
];

export interface Ef6InvocationOptions {
    /** The package folders of project.assets.json (`--additionalprobingpath`) */
    readonly packageFolders: readonly string[];
    readonly exists: (file: string) => boolean;
    /** Writes a runtimeconfig.json for `Microsoft.NETCore.App` of the version (`10.0`) and gives its path */
    readonly runtimeConfig: (version: string) => string;
}

/**
 * Whether ef6 of a project runs on .NET instead of ef6.exe: a .NET Framework project outside Windows. Mono cannot run ef6.exe: it
 * fails before any command, also Enable Migrations (it loads the project in an AppDomain of its own and EF6's ForwardingProxy forwards
 * the calls through `RemotingServices.GetEnvoyChainForProxy`, which is null under Mono for such a proxy: a NullReferenceException in
 * ForwardingProxy.Invoke; Mono 6.12, EntityFramework 6.5.1). The package's ef6.dll runs on .NET against the project's .NET Framework
 * build instead, with the .NET (netstandard2.1) build of EntityFramework in place of the net45 one in the output (`ef6HostProject`)
 */
export function ef6OnDotnet(frameworkIdentifier: string, platform: NodeJS.Platform): boolean {
    return frameworkIdentifier === '.NETFramework' && platform !== 'win32';
}

/**
 * Whether an SDK-style project needs `EmbeddedResourceUseDependentUponConvention` for EF6's migrations: the SDK sets it only for .NET
 * (Core) 3.0+ and .NET Standard 2.1+, so a .NET Framework project embeds `202612241825424_Initial.resx` under the file's name while
 * the migration's Designer.cs asks for `<namespace>.Initial.resources` (the class's): Update Database and the script fail with a
 * MissingManifestResourceException. Old-style projects get `DependentUpon` from Visual Studio instead.
 */
export function needsMigrationResourceConvention(frameworkIdentifier: string, convention: string | undefined, projectText: string): boolean {
    return frameworkIdentifier === '.NETFramework' && (convention ?? '').trim().toLowerCase() !== 'true' && /<Project\b[^>]*\bSdk\s*=/i.test(projectText);
}

/** The MSBuild property that names an embedded .resx after the class of the .cs file of the same name */
export const RESOURCE_CONVENTION = 'EmbeddedResourceUseDependentUponConvention';

/** The name of the host project (its deps.json and runtimeconfig.json) */
export const EF6_HOST = 'ef6host';

/**
 * The host project for ef6.dll against a .NET Framework build: a library for .NET with the project's EntityFramework version, built
 * once in a private temp folder; its deps.json brings EntityFramework's .NET build and its dependencies (System.Data.SqlClient,
 * System.Configuration.ConfigurationManager for App.config), its runtimeconfig.json the shared framework
 */
export function ef6HostProject(entityFrameworkVersion: string, targetFramework: string): string {
    return [
        '<Project Sdk="Microsoft.NET.Sdk">',
        '  <!-- Written by the .NET Studio extension: Entity Framework 6\'s ef6.dll for a .NET Framework project outside Windows -->',
        '  <PropertyGroup>',
        `    <TargetFramework>${targetFramework}</TargetFramework>`,
        '    <GenerateRuntimeConfigurationFiles>true</GenerateRuntimeConfigurationFiles>',
        '    <EnableDefaultCompileItems>false</EnableDefaultCompileItems>',
        '    <NoWarn>$(NoWarn);NU1701;NU1901;NU1902;NU1903;NU1904</NoWarn>',
        '  </PropertyGroup>',
        '  <ItemGroup>',
        `    <PackageReference Include="EntityFramework" Version="${entityFrameworkVersion}" />`,
        '  </ItemGroup>',
        '</Project>',
        '',
    ].join('\n');
}

/** The host's deps.json without the host itself: the staged folder has the project's build, not the host's dll (throws on bad JSON) */
export function ef6HostDeps(depsJson: string, hostName: string): string {
    const deps = JSON.parse(depsJson) as { targets?: Record<string, Record<string, unknown>>; libraries?: Record<string, unknown> };
    const isHost = (key: string) => key.split('/')[0].toLowerCase() === hostName.toLowerCase();
    for (const target of Object.values(deps.targets ?? {})) {
        for (const key of Object.keys(target).filter(isHost)) {
            delete target[key];
        }
    }
    for (const key of Object.keys(deps.libraries ?? {}).filter(isHost)) {
        delete deps.libraries?.[key];
    }
    return JSON.stringify(deps, null, 2);
}

/** Whether a file of the .NET Framework build goes into the staged folder: all but EntityFramework's net45 assemblies (.NET cannot load them) */
export function ef6StagedFile(name: string): boolean {
    return !/^entityframework(\.sqlserver)?\.dll$/i.test(name);
}

/**
 * ef6.dll on .NET against a .NET Framework build copied into `stageDir` (the deps.json must be next to the assembly: .NET loads the
 * project's assembly and its references from there, and EntityFramework from the host's deps.json)
 */
export function ef6NetFrameworkHostInvocation(project: string, props: Ef6Properties, ef6Dll: string,
    host: { readonly stageDir: string; readonly depsFile: string; readonly runtimeConfig: string; readonly packageFolders: readonly string[] }): Omit<Ef6Invocation, 'config' | 'dataDir'> {
    return {
        file: 'dotnet',
        prefix: [
            'exec', '--depsfile', host.depsFile,
            ...host.packageFolders.flatMap(folder => ['--additionalprobingpath', folder.replace(/[\\/]+$/, '')]),
            '--runtimeconfig', host.runtimeConfig,
            ef6Dll,
        ],
        assembly: path.join(host.stageDir, path.basename(props.TargetPath)),
        projectDir: path.dirname(project),
        language: /\.vbproj$/i.test(project) ? 'VB' : 'C#',
        rootNamespace: props.RootNamespace || undefined,
        cwd: host.stageDir,
    };
}

/** The ef6 command for the project: the program, its arguments before ef6's own, and the options the Package Manager Console passes */
export function ef6Invocation(project: string, props: Ef6Properties, tool: Ef6Tool, options: Ef6InvocationOptions): Omit<Ef6Invocation, 'config' | 'dataDir'> {
    const common = {
        assembly: props.TargetPath,
        projectDir: path.dirname(project),
        language: /\.vbproj$/i.test(project) ? 'VB' as const : 'C#' as const,
        rootNamespace: props.RootNamespace || undefined,
        cwd: props.TargetDir,
    };
    if (tool.kind === 'exe') {
        // .NET Framework: ef6.exe itself (on Windows; elsewhere ef6NetFrameworkHostInvocation, see ef6OnDotnet)
        return { file: tool.file, prefix: [], ...common };
    }
    const runtimeConfig = path.join(props.TargetDir, `${props.AssemblyName}.runtimeconfig.json`);
    return {
        file: 'dotnet',
        prefix: [
            'exec', '--depsfile', path.join(props.TargetDir, `${props.AssemblyName}.deps.json`),
            ...options.packageFolders.flatMap(folder => ['--additionalprobingpath', folder.replace(/[\\/]+$/, '')]),
            // A library has none (its startup project would): one for its framework, as ef6.dll's own asks for .NET 6
            '--runtimeconfig', options.exists(runtimeConfig) ? runtimeConfig : options.runtimeConfig(versionOf(props.TargetFrameworkVersion).slice(0, 2).join('.')),
            tool.file,
        ],
        ...common,
    };
}

/** The runtimeconfig.json of a library for ef6: the shared framework of its .NET version, newer patches and minors allowed */
export function runtimeConfigText(version: string): string {
    return JSON.stringify({ runtimeOptions: { tfm: `net${version}`, framework: { name: 'Microsoft.NETCore.App', version: `${version}.0` } } }, null, 2);
}

/** The startup project's App.config or Web.config (ef6 `--config`: named connection strings and providers) */
export function startupConfigFile(dir: string, files: readonly string[]): string | undefined {
    const name = files.find(file => /^web\.config$/i.test(file)) ?? files.find(file => /^app\.config$/i.test(file));
    return name ? path.join(dir, name) : undefined;
}

/** The SQL in the output of `ef6 database update --script --prefix-output`: its `data:` lines without the prefix */
export function parseEf6Script(output: string): string {
    return output.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice('data:'.length).replace(/^ {0,4}/, '') + '\n').join('');
}

/** The `error:` lines of ef6's prefixed output (why it failed) */
export function ef6Errors(output: string): string {
    return output.split(/\r?\n/).filter(line => line.startsWith('error:')).map(line => line.slice('error:'.length).trim()).join('\n');
}

/** The migrations of an EF6 project from its files (`<15 digits>_<Name>.cs`), oldest first: ef6 lists only the applied ones */
export function ef6Migrations(files: readonly string[]): { id: string; name: string }[] {
    const found = files.map(file => /(?:^|[\\/])(\d{15}_(\w+))\.cs$/.exec(file)).filter((m): m is RegExpExecArray => !!m && !m[2].includes('.'));
    return [...new Map(found.map(m => [m[1], { id: m[1], name: m[2] }])).values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * The classes in C# source that derive from `base` (`DbContext`, `DbMigrationsConfiguration`), with their namespace: EF6's
 * Enable Migrations asks for the DbContext, the other commands for the migrations configuration when there are several
 */
export function findClasses(sources: readonly string[], base: 'DbContext' | 'DbMigrationsConfiguration'): string[] {
    const found: string[] = [];
    const baseType = base === 'DbContext' ? String.raw`(?:System\.Data\.Entity\.)?DbContext\b(?![\w<])` : String.raw`(?:System\.Data\.Entity\.Migrations\.)?DbMigrationsConfiguration\s*<`;
    const classPattern = new RegExp(String.raw`\bclass\s+([A-Za-z_]\w*)\s*:\s*${baseType}`, 'g');
    for (const source of sources) {
        const namespace = /\bnamespace\s+([\w.]+)/.exec(source)?.[1];
        for (const match of source.matchAll(classPattern)) {
            found.push(namespace ? `${namespace}.${match[1]}` : match[1]);
        }
    }
    return [...new Set(found)];
}
