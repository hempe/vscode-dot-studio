import { execFile } from 'child_process';
import { promisify } from 'util';
import * as path from 'path';
import { logger } from '../../../core/logger';
import { platformProperty } from '../../build/configurationManager/configurationManager';
import { BACKGROUND_MSBUILD_ARGS } from '../../build/buildOptions';

const execFileAsync = promisify(execFile);
const log = logger('x64Debug');

/*
 * F5 on a .NET Framework app that the SDK builds for x86 by itself (#134). The C# extension's `clr` debugger debugs x64 processes
 * only. An SDK-style .NET Framework exe without a PlatformTarget is evaluated on Windows with the RuntimeIdentifier win-x86
 * (Microsoft.NET.RuntimeIdentifierInference.targets); before compiling, the SDK's GetDefaultPlatformTargetForNetFramework sets it
 * back to Any CPU unless its NuGet packages bring native files (with Microsoft.NETCore.Platforms in the graph, or files under
 * runtimes/win7-x86/), and then the exe is x86: a 32-bit process. Nobody asked for x86 there, so F5 builds that app for x64 into a
 * folder of its own, as `dotnet build -p:RuntimeIdentifier=win-x64` does: an explicit RuntimeIdentifier makes PlatformTarget x64,
 * brings the packages' win-x64 native files, and is appended to the output and intermediate paths (bin/Debug/net48/win-x64/,
 * obj/Debug/net48/win-x64/), so the incremental builds of the two never mix (PlatformTarget is not among the inputs the compiler's
 * up-to-date check hashes). Project references build as they are (MSBuild does not pass RuntimeIdentifier on to them). Nothing is
 * written into the project; the normal build, Build and Ctrl+F5 stay as they are.
 *
 * An x86 or Prefer32Bit the user set (in the project, a Directory.Build.props, the solution platform x86, a RuntimeIdentifier) is
 * the user's choice: the debugger then refuses, and clrArchitecture.ts says what to change.
 */

/** The build properties of the F5 build for x64 */
export const X64_DEBUG_PROPERTIES: readonly string[] = ['-property:RuntimeIdentifier=win-x64'];

/** The tasks.json task that builds the startup project as it is, for Ctrl+F5 when F5 builds it for x64 */
export const STARTUP_PREBUILD_NO_DEBUG = 'StartupPreBuild (without debugging)';

/** The properties MSBuild prints for `-getProperty` (one: the value alone; several: JSON) */
export function parseGetProperty(stdout: string, names: readonly string[]): Record<string, string> {
    const text = stdout.trim();
    if (names.length === 1) {
        return { [names[0]]: text.split(/\r?\n/).pop()?.trim() ?? '' };
    }
    const start = text.indexOf('{');
    if (start < 0) {
        return {};
    }
    try {
        const properties = JSON.parse(text.slice(start))?.Properties ?? {};
        return Object.fromEntries(names.map(name => [name, typeof properties[name] === 'string' ? properties[name] : '']));
    } catch {
        return {};
    }
}

/** The properties the rule reads, after ResolvePackageAssets (when the SDK has made its Any CPU or x86 choice) */
export const RULE_PROPERTIES = ['OutputType', 'PlatformTarget', 'Prefer32Bit', '_UsingDefaultPlatformTarget', '_UsingDefaultRuntimeIdentifier', 'TargetPath'] as const;

/**
 * Whether F5 builds the app for x64: an exe the SDK made x86 by itself. `_UsingDefaultPlatformTarget` is true when nothing set a
 * PlatformTarget before the SDK's inference (not the project, a Directory.Build.props, the command line, nor Platform x86/x64, which
 * the SDK turns into PlatformTarget); `_UsingDefaultRuntimeIdentifier` when the SDK chose win-x86 itself (no RuntimeIdentifier set);
 * Prefer32Bit true is always the user's (the SDK's default is false).
 */
export function needsX64DebugBuild(properties: Record<string, string>): boolean {
    return /^(exe|winexe)$/i.test(properties.OutputType ?? '')
        && properties._UsingDefaultPlatformTarget?.toLowerCase() === 'true'
        && properties._UsingDefaultRuntimeIdentifier?.toLowerCase() === 'true'
        && properties.PlatformTarget?.toLowerCase() === 'x86'
        && properties.Prefer32Bit?.toLowerCase() !== 'true';
}

/** Whether the x64 build has its own folder: `win-x64` below the normal output (not so with AppendRuntimeIdentifierToOutputPath false) */
export function isOwnX64Folder(normalTargetPath: string, x64TargetPath: string): boolean {
    return path.resolve(x64TargetPath) === path.resolve(path.dirname(normalTargetPath), 'win-x64', path.basename(normalTargetPath));
}

const X64_PROGRAM = /^(.*)[\\/]win-x64([\\/])([^\\/]+\.exe)$/i;

/** Whether a launch configuration's program is an F5 build for x64 (`.../win-x64/App.exe`) */
export function isX64DebugProgram(program: string): boolean {
    return X64_PROGRAM.test(program);
}

/** The normal build's program of an F5 build for x64: `.../win-x64/App.exe` → `.../App.exe` */
export function normalProgramOf(x64Program: string): string {
    return x64Program.replace(X64_PROGRAM, '$1$2$3');
}

/**
 * The "Startup" configuration for Ctrl+F5 when its F5 builds for x64 (`hasNoDebugTask`: tasks.json has STARTUP_PREBUILD_NO_DEBUG): the
 * normal program and its normal build. Undefined when the configuration is not such one.
 */
export function withoutDebuggingStartup<T extends { [key: string]: unknown }>(config: T, hasNoDebugTask: boolean): T | undefined {
    if (!config.noDebug || !hasNoDebugTask || config.preLaunchTask !== 'StartupPreBuild' || typeof config.program !== 'string' || !isX64DebugProgram(config.program)) {
        return undefined;
    }
    return { ...config, program: normalProgramOf(config.program), preLaunchTask: STARTUP_PREBUILD_NO_DEBUG };
}

/** The arguments of `dotnet msbuild` that evaluate a project as the startup build builds it */
export function evaluationArgs(configuration: string, framework: string | null | undefined, platform?: string): string[] {
    return [
        `-property:Configuration=${configuration}`,
        ...platformProperty(platform),
        ...(framework ? [`-property:TargetFramework=${framework}`] : []),
        ...BACKGROUND_MSBUILD_ARGS,
    ];
}

/**
 * The program of the F5 build for x64 when the project needs one (see needsX64DebugBuild and isOwnX64Folder), else undefined.
 * Runs ResolvePackageAssets (with a restore, as the build would) to see the SDK's choice; call only on x64 Windows for the clr debugger.
 */
export async function x64DebugTargetPath(projectPath: string, configuration: string, framework: string | null, platform?: string): Promise<string | undefined> {
    const common = evaluationArgs(configuration, framework, platform);
    const options = { cwd: path.dirname(projectPath), timeout: 120000 };
    try {
        const { stdout } = await execFileAsync('dotnet', [
            'msbuild', projectPath, '-nologo', '-restore', '-target:ResolvePackageAssets', ...RULE_PROPERTIES.map(name => `-getProperty:${name}`), ...common,
        ], options);
        const properties = parseGetProperty(stdout, RULE_PROPERTIES);
        if (!needsX64DebugBuild(properties)) {
            return undefined;
        }
        const x64 = parseGetProperty((await execFileAsync('dotnet', [
            'msbuild', projectPath, '-nologo', '-getProperty:TargetPath', ...X64_DEBUG_PROPERTIES, ...common,
        ], options)).stdout, ['TargetPath']).TargetPath;
        if (!x64 || !isOwnX64Folder(properties.TargetPath, x64)) {
            log.info(`${projectPath} is built for x86 by the SDK, but its x64 build has no folder of its own (${x64}): not building it for x64`);
            return undefined;
        }
        log.info(`${projectPath} is built for x86 by the SDK (its packages bring native files): F5 builds and debugs ${x64}`);
        return x64;
    } catch (error) {
        log.warn(`Could not evaluate the platform of ${projectPath}:`, error);
        return undefined;
    }
}
