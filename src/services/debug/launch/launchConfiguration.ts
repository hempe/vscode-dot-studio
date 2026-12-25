import * as path from 'path';
import { isNetFrameworkTarget } from '../../../parsers/targetFrameworks';
import { splitArguments } from '../monoDebug';
import { browserAction, LaunchProfile } from './launchProfiles';
import { BlazorKind, blazorDebugConfiguration, standaloneRunSettings } from '../blazor/blazorLaunch';
import { ChromiumBrowser } from '../blazor/chromiumBrowser';
import { RUN_DEBUG_TYPE } from '../run/runWithoutDebugger';
import { aspireLaunchConfiguration, dashboardBrowserAction } from '../aspire/aspireAppHost';

/** A launch configuration as launch.json and `vscode.debug.startDebugging` take it */
export interface LaunchConfiguration {
    name: string;
    type: string;
    request: string;
    [key: string]: unknown;
}

/**
 * What decides a project's launch configuration, gathered beforehand (MSBuild, the project files, the installed extensions,
 * the browsers, the settings: `DebugConfigService`), so that `launchConfigurationFor` reads nothing itself. The optional parts
 * are only looked up when the decision gets that far, as before: the output path not for the Aspire extension's launch, the
 * Blazor kind only for a coreclr app, the browser only for a Blazor app debugged (F5), the debugger and the proxy only with a browser.
 */
export interface LaunchInputs {
    projectPath: string;
    workspacePath: string;
    /** The configuration's name (`Startup`, a profile's `<profile>: <project>`, the project's name) */
    name: string;
    preLaunchTask?: string;
    /** `run`: Ctrl+F5, Start Without Debugging; no browser debugger then */
    mode: 'debug' | 'run';
    profile: LaunchProfile | undefined;
    /** The target framework the project builds for (determineTargetFramework); null when unknown */
    framework: string | null;
    /** The project's configuration and platform in the active solution configuration */
    configuration: string;
    platform: string;
    /** An Aspire AppHost */
    isAppHost: boolean;
    /** The AppHost starts through Microsoft's Aspire extension (it and Microsoft's C# extension are installed) */
    aspireLauncher: boolean;
    /** The project's output for `configuration`/`framework`/`platform` (MSBuild's TargetPath); not needed for the Aspire launcher.
     *  F5 of a .NET Framework app the SDK builds for x86 on x64 Windows: the output of its x64 build (#134, x64Debug.ts) */
    targetPath?: string;
    /** The properties the build of `targetPath` needs (the x64 build's, X64_DEBUG_PROPERTIES); none for the normal build */
    buildProperties?: readonly string[];
    /** `process.platform`: .NET Framework runs under clr on Windows, under mono elsewhere */
    os: NodeJS.Platform;
    /** The setting shinobi.debug.console */
    console: string;
    /** A Blazor WebAssembly app (standalone, or the server of a Blazor Web App); undefined for anything else */
    blazor?: {
        kind: BlazorKind;
        /** The Chromium-based browser that debugs the browser's code; undefined without one, or for `run` */
        browser?: ChromiumBrowser;
        /** The C# debugger is netcoredbg (the Open VSX C# extension), which needs the app's debugging proxy */
        netcoredbg: boolean;
        /** The app has the WebAssembly debugging proxy (asked only with netcoredbg) */
        hasProxy: boolean;
        /** The client project a hosted server serves */
        clientProject?: string;
    };
}

export interface LaunchDecision {
    config: LaunchConfiguration;
    /** The inputs' framework, configuration and platform, for the StartupPreBuild task */
    framework: string | null;
    configuration: string;
    platform: string;
    /** A Blazor WebAssembly app: whether F5 debugs its browser code; `noProxy`: not, as netcoredbg has no proxy to go through */
    blazor?: { kind: BlazorKind; debugsBrowser: boolean; noProxy?: boolean };
    /** The Open VSX C# extension debugs the browser's code: its vsdbg way has to be turned off (ensureWasmDebuggingWithoutVsdbg) */
    wasmWithoutVsdbg: boolean;
    /** The properties the build before the launch needs (StartupPreBuild, Start New Instance's build): the inputs' buildProperties */
    buildProperties: readonly string[];
}

/** The debugger of a framework: .NET Framework under clr on Windows and mono elsewhere, everything else coreclr */
export function debugTypeFor(framework: string | null, os: NodeJS.Platform): 'clr' | 'mono' | 'coreclr' {
    if (isNetFrameworkTarget(framework)) {
        return os === 'win32' ? 'clr' : 'mono';
    }
    return 'coreclr';
}

/** Whether the Blazor app's browser code is debugged: a browser is there, and netcoredbg has the proxy it goes through */
export function debugsBrowser(blazor: LaunchInputs['blazor']): boolean {
    return !!blazor?.browser && !(blazor.netcoredbg && !blazor.hasProxy);
}

/** A path below the workspace as `${workspaceFolder}/...`, one outside it as it is */
export function workspacePathVariable(file: string, workspacePath: string): string {
    const relative = path.relative(workspacePath, file);
    return relative.startsWith('..') || path.isAbsolute(relative)
        ? file
        : `\${workspaceFolder}/${relative.split(path.sep).join('/')}`;
}

/**
 * The launch configuration of a project, from what was gathered: the Aspire extension's launch for an AppHost when it is
 * installed; the C# extension's `blazorwasm` for a Blazor WebAssembly app with a browser to debug its code in; else a launch of
 * the output by the framework's debugger (clr, mono, coreclr; a standalone WebAssembly app's development server through our
 * run-without-debugger adapter). With a launch profile the C# debugger applies its URLs, environment and arguments itself
 * (`launchSettingsProfile`); mono does not read launchSettings.json, so they go into the configuration. A profile that opens a
 * browser gets a serverReadyAction (an AppHost's: the dashboard logged in) and the C# extension's own certificate dialog off.
 */
export function launchConfigurationFor(inputs: LaunchInputs): LaunchDecision {
    const { projectPath, workspacePath, name, preLaunchTask, profile, framework, configuration, platform, blazor } = inputs;
    const chosen = { framework, configuration, platform, buildProperties: inputs.buildProperties ?? [] };

    if (inputs.isAppHost && inputs.aspireLauncher) {
        const config = aspireLaunchConfiguration({ name, program: workspacePathVariable(projectPath, workspacePath), profile, preLaunchTask });
        return { config, ...chosen, wasmWithoutVsdbg: false };
    }

    const program = workspacePathVariable(inputs.targetPath ?? projectPath, workspacePath);
    const debugType = debugTypeFor(framework, inputs.os);
    const projectDir = path.dirname(projectPath);
    // "/" also on Windows, like program: a launch.json in the repository reads the same on every system
    const cwd = `\${workspaceFolder}/${path.relative(workspacePath, projectDir).split(path.sep).join('/')}`;
    const kind = debugType === 'coreclr' ? blazor?.kind : undefined;

    if (kind && blazor && debugsBrowser(blazor)) {
        const wasmProject = kind === 'standalone' ? projectPath : blazor.clientProject;
        const config = blazorDebugConfiguration({
            name, kind, cwd, projectDir, program, projectPath: wasmProject && workspacePathVariable(wasmProject, workspacePath), profile,
            console: inputs.console, preLaunchTask,
        }, blazor.browser!);
        return { config, ...chosen, blazor: { kind, debugsBrowser: true }, wasmWithoutVsdbg: blazor.netcoredbg };
    }

    const profileSettings = debugType === 'mono'
        ? { args: splitArguments(profile?.commandLineArgs), ...(profile?.environmentVariables && { env: profile.environmentVariables }) }
        : profile ? { launchSettingsProfile: profile.name } : { args: [] };

    const config: LaunchConfiguration = {
        name,
        // A standalone app's development server runs without a debugger in our own adapter, which stops it: under the C# debugger Stop ended
        // `dotnet run` and left the server it started running (2026-12-17)
        type: kind === 'standalone' ? RUN_DEBUG_TYPE : debugType,
        request: 'launch',
        program,
        ...profileSettings,
        // A standalone WebAssembly app's dll does not serve itself: its development server runs through `dotnet run`
        ...(kind === 'standalone' && standaloneRunSettings(profile)),
        cwd,
        console: inputs.console,
        ...(debugType !== 'mono' && { stopAtEntry: false }), // mono type doesn't support stopAtEntry
        ...(preLaunchTask && { preLaunchTask }),
        // An AppHost's first "Now listening on:" is its dashboard without the login token. With a serverReadyAction the C# extension
        // checks the HTTPS development certificate itself (on Windows and macOS) with a modal dialog that holds the start until it is
        // answered; our own notice (checkDevCertificateBeforeStart) does not block, so the C# extension's check is turned off
        ...(debugType !== 'mono' && profile?.launchBrowser && {
            serverReadyAction: inputs.isAppHost ? dashboardBrowserAction() : browserAction(profile.launchUrl),
            checkForDevCert: false,
        }),
    };
    const noProxy = !!blazor?.browser && blazor.netcoredbg && !blazor.hasProxy;
    return { config, ...chosen, blazor: kind && { kind, debugsBrowser: false, noProxy }, wasmWithoutVsdbg: false };
}
