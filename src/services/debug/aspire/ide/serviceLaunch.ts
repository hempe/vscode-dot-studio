import * as fs from 'fs';
import * as path from 'path';
import { isAspireAppHostFile } from '../aspireAppHost';
import type { ServiceStart } from './protocol';

/**
 * Which launches are AppHosts and how a service the AppHost asks for is launched. Pure apart from reading the AppHost's folder, so
 * that the startup code (the debug configuration provider) can use it without loading the endpoint's chunk.
 */

/** A service's launch configuration carries its run session's ID under this key (the tracker finds its run by it) */
export const SERVICE_RUN_KEY = 'shinobiAspireRun';
/** An AppHost's launch configuration carries its endpoint's ID under this key (its services are started in its name) */
export const APPHOST_ENDPOINT_KEY = 'shinobiAspireEndpoint';

/**
 * The debug type the services run under: the one F5 uses for a .NET app (today `coreclr`, the C# extension's debugger). The only place
 * that says it, so that another debugger (the 2.1 host's) slots in here.
 */
export function serviceDebugType(): string {
    return 'coreclr';
}

/** The debug types whose sessions may be services: the service type, and our run-without-debugger adapter that netcoredbg's NoDebug runs become */
export const SERVICE_SESSION_TYPES = ['coreclr', 'dotnet-run'] as const;

export interface ServiceLaunchInput {
    start: ServiceStart;
    /** The service's built output (MSBuild's TargetPath) */
    program: string;
    runId: string;
    endpointId: string;
}

/** The session's name in the Call Stack: the project's, as Visual Studio names the process after it */
export const serviceName = (projectPath: string) => path.basename(projectPath, path.extname(projectPath));

/**
 * The launch configuration of a service: its output under the service debug type, with what the run session asked for (environment,
 * arguments, working folder) already merged with its launch profile (protocol.ts), so `launchSettingsProfile` is null: the C# debugger
 * must not apply the profile again (its applicationUrl would override the addresses the AppHost gives in ASPNETCORE_URLS). The output
 * goes to the Debug Console, where the tracker forwards it to the dashboard.
 */
export function serviceDebugConfiguration({ start, program, runId, endpointId }: ServiceLaunchInput) {
    return {
        name: serviceName(start.projectPath),
        type: serviceDebugType(),
        request: 'launch',
        program,
        args: start.args,
        cwd: start.cwd,
        env: start.env,
        console: 'internalConsole',
        stopAtEntry: false,
        launchSettingsProfile: null,
        ...(!start.debug && { noDebug: true }),
        [SERVICE_RUN_KEY]: runId,
        [APPHOST_ENDPOINT_KEY]: endpointId,
    };
}

/** What makes a launch an AppHost's: its project (when the folder has one), the launch profile it runs with */
export interface AppHostLaunch {
    projectPath?: string;
    profile?: string;
}

interface LaunchLike {
    request?: unknown;
    noDebug?: unknown;
    program?: unknown;
    cwd?: unknown;
    launchSettingsProfile?: unknown;
    [key: string]: unknown;
}

const files = (dir: string) => {
    try {
        return fs.readdirSync(dir);
    } catch {
        return [];
    }
};

/**
 * The AppHost a debugged launch (F5, variables substituted) starts, or undefined: not a launch, Start Without Debugging (DCP runs the
 * services itself then, as Visual Studio's Ctrl+F5 does), one of our service launches, or not an AppHost. An AppHost is the project in
 * the launch's `cwd` that is one (aspireAppHost.ts), or a program next to Aspire.Hosting.dll (a launch.json written by hand).
 */
export function appHostOfLaunch(config: LaunchLike): AppHostLaunch | undefined {
    if (config.request !== 'launch' || config.noDebug || config[SERVICE_RUN_KEY] || config[APPHOST_ENDPOINT_KEY]) {
        return undefined;
    }
    const profile = typeof config.launchSettingsProfile === 'string' ? config.launchSettingsProfile : undefined;
    if (typeof config.cwd === 'string') {
        const project = files(config.cwd).filter(name => /\.csproj$/i.test(name)).map(name => path.join(config.cwd as string, name)).find(isAspireAppHostFile);
        if (project) {
            return { projectPath: project, profile };
        }
    }
    if (typeof config.program === 'string' && /\.(dll|exe)$/i.test(config.program) && files(path.dirname(config.program)).includes('Aspire.Hosting.dll')) {
        return { profile };
    }
    return undefined;
}
