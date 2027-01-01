import * as path from 'path';
import { LaunchProfile, ParsedLaunchSettings } from '../../../../parsers/launchSettingsRead';

/**
 * Aspire's "IDE execution" protocol (dotnet/aspire docs/specs/IDE-execution.md, MIT): the AppHost's orchestrator (DCP) asks the IDE
 * to run each project resource (`PUT /run_session`), so that the IDE starts it under its debugger, and the IDE reports the run's
 * process, output and end over a WebSocket. Pure: the HTTP server is sessionEndpoint.ts, the VS Code side serviceDebugging.ts.
 */

/**
 * The protocol versions we speak, oldest first (the spec's "well-known protocol versions"):
 * - 2024-03-03: the baseline (Aspire 9.0 to 9.5);
 * - 2024-04-23: the IDE answers WebSocket pings (Aspire 9.0 to 9.5);
 * - 2025-10-01: the `sessionMessage` notification and `supported_launch_configurations` in /info (Aspire 13 and later).
 */
export const PROTOCOL_VERSIONS = ['2024-03-03', '2024-04-23', '2025-10-01'] as const;

/** The launch configuration types we run: .NET projects only (no Python, no file-based C# apps) */
export const LAUNCH_CONFIGURATION_TYPES = ['project'] as const;

export interface SessionInfo {
    protocols_supported: string[];
    supported_launch_configurations: string[];
}

/** The answer to `GET /info`, also given to the AppHost as DEBUG_SESSION_INFO */
export function sessionInfo(): SessionInfo {
    return { protocols_supported: [...PROTOCOL_VERSIONS], supported_launch_configurations: [...LAUNCH_CONFIGURATION_TYPES] };
}

export interface ErrorDetail {
    code: string;
    message: string;
    details?: ErrorDetail[];
}

/** A refusal: the HTTP status and the spec's `{ "error": ErrorDetail }` body */
export interface Refusal {
    status: number;
    error: ErrorDetail;
}

export type Checked<T> = { ok: true; value: T } | ({ ok: false } & Refusal);

const refuse = (status: number, code: string, message: string): { ok: false } & Refusal => ({ ok: false, status, error: { code, message } });

/**
 * The `api-version` of a request: a version older than ours is refused with 400 (the spec: the developer should update Aspire), a newer
 * one is read as our newest. DCP sends it on every request but /info; a request without it is read as the baseline.
 */
export function checkApiVersion(version: string | undefined | null): Checked<string> {
    if (version === undefined || version === null || version === '') {
        return { ok: true, value: PROTOCOL_VERSIONS[0] };
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(version)) {
        return refuse(400, 'InvalidApiVersion', `The api-version '${version}' is not a date (YYYY-MM-DD).`);
    }
    if (version < PROTOCOL_VERSIONS[0]) {
        return refuse(400, 'ProtocolVersionNotSupported',
            `The IDE execution protocol version ${version} is no longer supported (the oldest supported is ${PROTOCOL_VERSIONS[0]}). Update the Aspire packages of the AppHost.`);
    }
    return { ok: true, value: version > PROTOCOL_VERSIONS[PROTOCOL_VERSIONS.length - 1] ? PROTOCOL_VERSIONS[PROTOCOL_VERSIONS.length - 1] : version };
}

/** Whether a negotiated version has the `sessionMessage` notification */
export const hasSessionMessages = (version: string) => version >= '2025-10-01';

/** The `project` launch configuration of a run session request (the parts we use) */
export interface ProjectLaunchConfiguration {
    type: 'project';
    project_path: string;
    /** `Debug` (the default) or `NoDebug` */
    mode?: string;
    launch_profile?: string;
    disable_launch_profile?: boolean;
    /** Aspire 17: the configuration to build and run; absent: Debug */
    build_configuration?: string;
    /** Aspire 17: the AppHost built the output itself ("coordinated build"): run it as it is */
    suppress_build?: boolean;
}

export interface RunSessionRequest {
    launch: ProjectLaunchConfiguration;
    env: Array<{ name: string; value: string }>;
    /** Absent or null: the launch profile's arguments; an array (also empty): these instead */
    args?: string[];
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Reads a `PUT /run_session` body: its first `project` launch configuration, the environment and the arguments */
export function parseRunSessionRequest(body: unknown): Checked<RunSessionRequest> {
    if (!isObject(body) || !Array.isArray(body.launch_configurations)) {
        return refuse(400, 'InvalidRequest', 'The run session request has no launch_configurations.');
    }
    const configurations = body.launch_configurations.filter(isObject);
    const project = configurations.find(configuration => configuration.type === 'project');
    if (!project) {
        const types = configurations.map(configuration => String(configuration.type)).join(', ') || 'none';
        return refuse(400, 'UnsupportedLaunchConfiguration', `Unsupported launch configuration type: ${types}. Only "project" is supported.`);
    }
    if (typeof project.project_path !== 'string' || !project.project_path) {
        return refuse(400, 'InvalidLaunchConfiguration', 'The project launch configuration has no project_path.');
    }
    const env = Array.isArray(body.env) ? body.env.filter(isObject) : [];
    if (env.some(variable => typeof variable.name !== 'string' || (variable.value !== undefined && variable.value !== null && typeof variable.value !== 'string'))) {
        return refuse(400, 'InvalidRequest', 'The run session request has an environment variable without a name or with a value that is not text.');
    }
    if (body.args !== undefined && body.args !== null && (!Array.isArray(body.args) || body.args.some(arg => typeof arg !== 'string'))) {
        return refuse(400, 'InvalidRequest', 'The run session request\'s args are not a list of texts.');
    }
    return {
        ok: true,
        value: {
            launch: {
                type: 'project',
                project_path: project.project_path,
                ...(typeof project.mode === 'string' && { mode: project.mode }),
                ...(typeof project.launch_profile === 'string' && { launch_profile: project.launch_profile }),
                ...(project.disable_launch_profile === true && { disable_launch_profile: true }),
                ...(typeof project.build_configuration === 'string' && project.build_configuration && { build_configuration: project.build_configuration }),
                ...(project.suppress_build === true && { suppress_build: true }),
            },
            env: env.map(variable => ({ name: variable.name as string, value: typeof variable.value === 'string' ? variable.value : '' })),
            ...(Array.isArray(body.args) && { args: body.args as string[] }),
        },
    };
}

/**
 * The base launch profile of a run (the spec's "launch profile processing", rule 3): none with `disable_launch_profile`; the named one
 * when `launch_profile` is given (none when the project has no such profile); else the one named like the AppHost's own profile. Only
 * profiles `dotnet run` starts (`commandName: Project`) count.
 */
export function baseProfile(launch: ProjectLaunchConfiguration, settings: ParsedLaunchSettings | undefined, appHostProfile: string | undefined): LaunchProfile | undefined {
    if (launch.disable_launch_profile || !settings) {
        return undefined;
    }
    const name = launch.launch_profile || appHostProfile;
    if (!name) {
        return undefined;
    }
    return settings.profiles.find(profile => profile.name === name && profile.commandName.toLowerCase() === 'project');
}

/** What to start for a run session: the project, how, and with what, after the launch profile rules */
export interface ServiceStart {
    projectPath: string;
    /** `mode` is not NoDebug */
    debug: boolean;
    /** The profile's variables with the request's on top */
    env: Record<string, string>;
    /** The request's arguments (they replace the profile's), else the profile's command line as written, else none */
    args: string[] | string;
    /** The profile's workingDirectory (relative to the project folder), else the project folder */
    cwd: string;
    profileName?: string;
    buildConfiguration: string;
    suppressBuild: boolean;
}

/** Applies the spec's launch profile rules 2a and 2b (environment on top, arguments replaced) and the working folder rule */
export function serviceStart(request: RunSessionRequest, settings: ParsedLaunchSettings | undefined, appHostProfile: string | undefined): ServiceStart {
    const { launch } = request;
    const projectPath = path.resolve(launch.project_path);
    const projectDir = path.dirname(projectPath);
    const profile = baseProfile(launch, settings, appHostProfile);
    const env: Record<string, string> = { ...profile?.environmentVariables };
    for (const variable of request.env) {
        env[variable.name] = variable.value;
    }
    return {
        projectPath,
        debug: (launch.mode ?? 'Debug').toLowerCase() !== 'nodebug',
        env,
        args: request.args ?? profile?.commandLineArgs ?? [],
        cwd: profile?.workingDirectory ? path.resolve(projectDir, profile.workingDirectory) : projectDir,
        ...(profile && { profileName: profile.name }),
        buildConfiguration: launch.build_configuration ?? 'Debug',
        suppressBuild: launch.suppress_build === true,
    };
}

/** The notifications the IDE sends DCP over the WebSocket (one JSON object per line) */
export type RunSessionNotification =
    | { notification_type: 'processRestarted'; session_id: string; pid: number }
    | { notification_type: 'sessionTerminated'; session_id: string; exit_code?: number }
    | { notification_type: 'serviceLogs'; session_id: string; is_std_err: boolean; log_message: string }
    | { notification_type: 'sessionMessage'; session_id: string; level: 'error' | 'info' | 'debug'; message: string; code?: string; details?: ErrorDetail[] };

/** A notification as the line sent, or undefined when the negotiated version does not know it (sessionMessage before 2025-10-01) */
export function notificationLine(notification: RunSessionNotification, version: string): string | undefined {
    if (notification.notification_type === 'sessionMessage' && !hasSessionMessages(version)) {
        return undefined;
    }
    return JSON.stringify(notification) + '\n';
}

/** A DAP output event's text as a log line: without its one trailing line break (DCP adds its own) */
export const logMessage = (output: string) => output.replace(/\r?\n$/, '');
