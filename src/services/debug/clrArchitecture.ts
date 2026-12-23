import * as vscode from 'vscode';
import * as fs from 'fs';
import * as path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { logger } from '../../core/logger';
import { t } from '../../core/i18n';
import { parseJsonc } from '../../core/jsonc';
import { BACKGROUND_MSBUILD_ARGS } from '../build/buildOptions';
import { STARTUP_PREBUILD_NO_DEBUG, evaluationArgs, isX64DebugProgram, parseGetProperty, withoutDebuggingStartup } from './launch/x64Debug';

const log = logger('clrArchitecture');
const execFileAsync = promisify(execFile);

/*
 * The C# extension's `clr` debugger (.NET Framework on Windows) debugs x64 processes only (vscode-csharp,
 * docs/debugger/Desktop-.NET-Framework.md: "It can only debug 64-bit applications"; on a 32-bit process it fails with
 * "The .NET debugger can only debug x64 processes."). Visual Studio debugs 32-bit processes too, so a project VS debugs
 * can fail here (#134). Which process an exe becomes is in its PE header, written by the build:
 *  - Any CPU without Prefer32Bit: x64 on x64 Windows, ARM64 on ARM64 Windows (.NET Framework 4.8.1 runs it natively)
 *  - Any CPU with Prefer32Bit: 32-bit. SDK-style projects default Prefer32Bit to false (Microsoft.NET.Sdk.props), old-style
 *    project files set it to true
 *  - x86: 32-bit. An SDK-style .NET Framework exe without a PlatformTarget is built for x86 on Windows when its NuGet packages
 *    bring native files (the SDK's GetDefaultPlatformTargetForNetFramework), else for Any CPU
 *  - x64: x64 (emulated on ARM64)
 * The header is read after the pre-launch build, when the debug adapter starts: earlier it may be stale. A process the
 * debugger cannot debug is not started; a message says why and what to change in the project.
 */

/** What the PE header of a .NET Framework exe asks for */
export type ClrImageKind = 'anycpu' | 'anycpu32' | 'x86' | 'x64' | 'arm64';

/** Why the clr debugger cannot debug the process an image becomes */
export type ClrDebugRefusal = 'x86' | 'prefer32' | 'arm64';

const IMAGE_FILE_MACHINE_I386 = 0x014c;
const IMAGE_FILE_MACHINE_AMD64 = 0x8664;
const IMAGE_FILE_MACHINE_ARM64 = 0xaa64;
const PE32 = 0x10b;
const PE32_PLUS = 0x20b;
const COMIMAGE_FLAGS_32BITREQUIRED = 0x2;
const COMIMAGE_FLAGS_32BITPREFERRED = 0x20000;
/** The CLI header's data directory */
const CLR_DIRECTORY_INDEX = 14;

/**
 * The kind of a managed PE image (exe or dll), from its COFF machine and CLI header flags (ECMA-335 II.25);
 * undefined when the bytes are not a managed PE image.
 */
export function readClrImageKind(image: Uint8Array): ClrImageKind | undefined {
    const view = new DataView(image.buffer, image.byteOffset, image.byteLength);
    const u16 = (offset: number) => offset + 2 <= image.byteLength ? view.getUint16(offset, true) : undefined;
    const u32 = (offset: number) => offset + 4 <= image.byteLength ? view.getUint32(offset, true) : undefined;
    if (u16(0) !== 0x5a4d) { // MZ
        return undefined;
    }
    const pe = u32(0x3c);
    if (pe === undefined || u32(pe) !== 0x00004550) { // PE\0\0
        return undefined;
    }
    const coff = pe + 4;
    const machine = u16(coff);
    const sections = u16(coff + 2);
    const optionalSize = u16(coff + 16);
    const optional = coff + 20;
    const magic = u16(optional);
    if (machine === undefined || sections === undefined || optionalSize === undefined || (magic !== PE32 && magic !== PE32_PLUS)) {
        return undefined;
    }
    const directories = optional + (magic === PE32 ? 96 : 112);
    const directoryCount = u32(directories - 4);
    if (directoryCount === undefined || directoryCount <= CLR_DIRECTORY_INDEX) {
        return undefined;
    }
    const cliRva = u32(directories + CLR_DIRECTORY_INDEX * 8);
    if (!cliRva) {
        return undefined;
    }
    // The CLI header's file offset, from the section holding its RVA
    let cli: number | undefined;
    const table = optional + optionalSize;
    for (let index = 0; index < sections && cli === undefined; index++) {
        const section = table + index * 40;
        const virtualSize = u32(section + 8);
        const virtualAddress = u32(section + 12);
        const rawSize = u32(section + 16);
        const rawPointer = u32(section + 20);
        if (virtualSize === undefined || virtualAddress === undefined || rawSize === undefined || rawPointer === undefined) {
            return undefined;
        }
        if (cliRva >= virtualAddress && cliRva < virtualAddress + Math.max(virtualSize, rawSize)) {
            cli = cliRva - virtualAddress + rawPointer;
        }
    }
    const flags = cli === undefined ? undefined : u32(cli + 16);
    if (flags === undefined) {
        return undefined;
    }
    if (magic === PE32_PLUS) {
        return machine === IMAGE_FILE_MACHINE_AMD64 ? 'x64' : machine === IMAGE_FILE_MACHINE_ARM64 ? 'arm64' : undefined;
    }
    if (machine !== IMAGE_FILE_MACHINE_I386) {
        return undefined;
    }
    if (flags & COMIMAGE_FLAGS_32BITREQUIRED) {
        return flags & COMIMAGE_FLAGS_32BITPREFERRED ? 'anycpu32' : 'x86';
    }
    return 'anycpu';
}

/**
 * The processor architecture of the Windows machine ('x64', 'arm64' or 'x86'), not of the process asking: an x64 VS Code
 * emulated on ARM64 Windows still gets 'arm64'.
 */
export function windowsArchitecture(env: NodeJS.ProcessEnv = process.env): 'x64' | 'arm64' | 'x86' {
    const name = (env.PROCESSOR_ARCHITEW6432 || env.PROCESSOR_ARCHITECTURE || '').toUpperCase();
    return name === 'ARM64' ? 'arm64' : name === 'X86' ? 'x86' : 'x64';
}

/** Why the clr debugger cannot debug the process an image of `kind` becomes on a `host` machine; undefined when it can */
export function clrDebugRefusal(kind: ClrImageKind, host: 'x64' | 'arm64' | 'x86'): ClrDebugRefusal | undefined {
    switch (kind) {
        case 'x86': return 'x86';
        case 'anycpu32': return 'prefer32';
        case 'arm64': return 'arm64';
        case 'anycpu': return host === 'arm64' ? 'arm64' : host === 'x86' ? 'x86' : undefined;
        case 'x64': return undefined;
    }
}

/** The message for a program (file name) the clr debugger cannot debug: why, and what to change in the project */
export function clrDebugRefusalMessage(refusal: ClrDebugRefusal, program: string): string {
    switch (refusal) {
        case 'x86':
            return t('{0} runs as a 32-bit (x86) process, and the C# extension\'s .NET Framework debugger debugs x64 processes only. To debug it, set <PlatformTarget>x64</PlatformTarget> in its project file (a .NET Framework app without a PlatformTarget is built for x86 when its NuGet packages bring native files), or start it without debugging (Ctrl+F5).', program);
        case 'prefer32':
            return t('{0} is built for Any CPU with Prefer32Bit, so it runs as a 32-bit process, and the C# extension\'s .NET Framework debugger debugs x64 processes only. To debug it, set <Prefer32Bit>false</Prefer32Bit> in its project file, or start it without debugging (Ctrl+F5).', program);
        case 'arm64':
            return t('{0} runs as an ARM64 process on this computer, and the C# extension\'s .NET Framework debugger debugs x64 processes only. To debug it, set <PlatformTarget>x64</PlatformTarget> in its project file, or start it without debugging (Ctrl+F5).', program);
    }
}

/** Why the clr debugger cannot debug `program` on this machine; undefined when it can or the file cannot be read */
export function clrDebugRefusalFor(program: string, host = windowsArchitecture()): ClrDebugRefusal | undefined {
    let image: Buffer;
    try {
        image = fs.readFileSync(program);
    } catch {
        return undefined;
    }
    const kind = readClrImageKind(image);
    log.info(`${program}: ${kind ?? 'not a managed PE image'} on ${host}`);
    return kind && clrDebugRefusal(kind, host);
}

/**
 * Watches `clr` debug sessions (.NET Framework on Windows) as their debug adapter starts, after the pre-launch build: a
 * program the debugger cannot debug (a 32-bit or ARM64 process) is stopped with our message instead of the debugger's.
 * `retryStartup`: an x86 program of the "Startup" configuration may be one the SDK made x86 since the configuration was written
 * (NuGet packages with native files added): it writes the configuration again, and when F5 now builds the app for x64
 * (launch/x64Debug.ts) starts it again and resolves true; the message is shown only otherwise.
 */
export class ClrArchitectureTrackerFactory implements vscode.DebugAdapterTrackerFactory {
    constructor(private readonly retryStartup?: (folder: vscode.WorkspaceFolder) => Promise<boolean>) {}

    createDebugAdapterTracker(session: vscode.DebugSession): vscode.DebugAdapterTracker | undefined {
        const config = session.configuration;
        if (config.request !== 'launch' || config.noDebug || typeof config.program !== 'string' || !path.isAbsolute(config.program)) {
            return undefined;
        }
        const refusal = clrDebugRefusalFor(config.program);
        if (refusal) {
            log.info(`Not debugging ${config.program}: ${refusal}`);
            void vscode.debug.stopDebugging(session);
            const message = clrDebugRefusalMessage(refusal, path.basename(config.program));
            const retry = refusal === 'x86' && this.retryStartup && session.workspaceFolder && config.name === 'Startup'
                && config.preLaunchTask === 'StartupPreBuild' && !isX64DebugProgram(config.program)
                ? this.retryStartup(session.workspaceFolder)
                : Promise.resolve(false);
            void retry.catch(() => false).then(restarted => {
                if (!restarted) {
                    void vscode.window.showErrorMessage(message);
                }
            });
        }
        return undefined;
    }
}

/** The evaluated properties chosenClrRefusal reads */
export const CHOSEN_PLATFORM_PROPERTIES = ['OutputType', 'PlatformTarget', 'Prefer32Bit', '_UsingDefaultPlatformTarget', '_UsingDefaultRuntimeIdentifier'] as const;

/**
 * Why the clr debugger will refuse the process of an exe whose x86 or Prefer32Bit the user chose, from the project's evaluated
 * properties (known before the build): a PlatformTarget x86 that was set (the project, a Directory.Build.props, the solution platform)
 * or comes from a RuntimeIdentifier that was set, or Prefer32Bit on Any CPU (also the SDK's default PlatformTarget: the build makes
 * that Any CPU 32-bit preferred, or x86). Undefined for the x86 the SDK chooses by itself (in the build, from the packages: F5 builds
 * that app for x64, launch/x64Debug.ts), for x64 and ARM64, and for a library.
 */
export function chosenClrRefusal(properties: Record<string, string>): ClrDebugRefusal | undefined {
    const is = (name: string, value: string) => (properties[name] ?? '').toLowerCase() === value;
    if (!/^(exe|winexe)$/i.test(properties.OutputType ?? '')) {
        return undefined;
    }
    const sdkDefault = is('_UsingDefaultPlatformTarget', 'true') && is('_UsingDefaultRuntimeIdentifier', 'true');
    const anyCpu = is('PlatformTarget', '') || is('PlatformTarget', 'anycpu');
    if (is('Prefer32Bit', 'true') && (anyCpu || (is('PlatformTarget', 'x86') && sdkDefault))) {
        return 'prefer32';
    }
    return is('PlatformTarget', 'x86') && !sdkDefault ? 'x86' : undefined;
}

/** The build of the startup project F5 runs (StartupPreBuild) */
export interface StartupBuild {
    projectPath: string;
    configuration: string;
    framework?: string;
    platform?: string;
}

/** chosenClrRefusal of the project as the startup build builds it: an MSBuild evaluation (no restore, no target), about a second */
export async function evaluateChosenRefusal(build: StartupBuild): Promise<ClrDebugRefusal | undefined> {
    const { stdout } = await execFileAsync('dotnet', [
        'msbuild', build.projectPath, '-nologo', ...BACKGROUND_MSBUILD_ARGS, ...CHOSEN_PLATFORM_PROPERTIES.map(name => `-getProperty:${name}`),
        ...evaluationArgs(build.configuration, build.framework, build.platform),
    ], { cwd: path.dirname(build.projectPath), timeout: 60000 });
    const properties = parseGetProperty(stdout, CHOSEN_PLATFORM_PROPERTIES);
    log.info(`${build.projectPath}: ${JSON.stringify(properties)}`);
    return chosenClrRefusal(properties);
}

export interface ClrStartupProviderOptions {
    /** The startup project's build, for the "Startup" configuration */
    startupBuild?: () => StartupBuild | undefined;
    evaluate?: (build: StartupBuild) => Promise<ClrDebugRefusal | undefined>;
    platform?: NodeJS.Platform;
    host?: () => 'x64' | 'arm64' | 'x86';
}

/**
 * Ctrl+F5 (Start Without Debugging) on a "Startup" configuration whose F5 builds a .NET Framework app for x64 (launch/x64Debug.ts):
 * the normal program after the normal build (the tasks.json task STARTUP_PREBUILD_NO_DEBUG), as before. VS Code sets `noDebug`
 * before it asks the providers and runs the preLaunchTask after them.
 *
 * F5 on x64 Windows on a process the clr debugger cannot debug: no session, our message (resolveDebugConfigurationWithSubstitutedVariables).
 * VS Code asks the providers before the preLaunchTask, and the debug adapter tracker comes too late for that: the C# extension's
 * adapter has the launch request by the time the session it stops ends, and its own "can only debug x64 processes" shows beside our
 * message (Windows CI, run 51413118738). The tracker stays the fallback for what is only known after the build.
 */
export class ClrStartupProvider implements vscode.DebugConfigurationProvider {
    constructor(private readonly options: ClrStartupProviderOptions = {}) {}

    async resolveDebugConfigurationWithSubstitutedVariables(_folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): Promise<vscode.DebugConfiguration | undefined> {
        const { platform = process.platform, host = windowsArchitecture, evaluate = evaluateChosenRefusal, startupBuild } = this.options;
        if (platform !== 'win32' || config.type !== 'clr' || config.request !== 'launch' || config.noDebug
            || typeof config.program !== 'string' || !path.isAbsolute(config.program) || host() !== 'x64') {
            return config;
        }
        let refusal: ClrDebugRefusal | undefined;
        if (!config.preLaunchTask) {
            // Nothing builds it before the start (Debug > Start New Instance built it already): the program is as it will run
            refusal = clrDebugRefusalFor(config.program, 'x64');
        } else if (config.name === 'Startup' && config.preLaunchTask === 'StartupPreBuild' && !isX64DebugProgram(config.program)) {
            const build = startupBuild?.();
            if (build) {
                refusal = await evaluate(build).catch(error => {
                    log.warn(`Could not evaluate the platform of ${build.projectPath}:`, error);
                    return undefined;
                });
            }
        }
        if (!refusal) {
            return config;
        }
        log.info(`Not debugging ${config.program} (before its build): ${refusal}`);
        void vscode.window.showErrorMessage(clrDebugRefusalMessage(refusal, path.basename(config.program)));
        return undefined;
    }

    resolveDebugConfiguration(folder: vscode.WorkspaceFolder | undefined, config: vscode.DebugConfiguration): vscode.DebugConfiguration {
        if (!config.noDebug || !folder) {
            return config;
        }
        let hasTask = false;
        try {
            const { value } = parseJsonc(fs.readFileSync(path.join(folder.uri.fsPath, '.vscode', 'tasks.json'), 'utf8'));
            hasTask = Array.isArray(value?.tasks) && value.tasks.some((task: any) => task?.label === STARTUP_PREBUILD_NO_DEBUG);
        } catch {
            hasTask = false;
        }
        const normal = withoutDebuggingStartup(config, hasTask);
        if (normal) {
            log.info(`Start Without Debugging: ${normal.program} after ${STARTUP_PREBUILD_NO_DEBUG}`);
        }
        return normal ?? config;
    }
}
