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
    readonly platform: NodeJS.Platform;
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
        // .NET Framework: ef6.exe itself on Windows; elsewhere Mono runs it, as it runs the project
        return options.platform === 'win32' ? { file: tool.file, prefix: [], ...common } : { file: 'mono', prefix: [tool.file], ...common };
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
