/**
 * The command lines of Visual Studio's container "fast mode" (Container Tools): the Dockerfile's first stage built as `<project>:dev`, an
 * idle container with the project folder mounted at /app and the solution folder at /src/, the app started in it by the debugger
 * (netcoredbg, mounted at /remote_debugger) or by `exec` without one. Arguments are arrays for `spawn` without a shell (nothing to quote);
 * `commandLine` only shows them. Pure: the same for docker and podman.
 */
import * as path from 'path';
import { ContainerProfile } from './containerProfile';

/** Where the debugger's folder is mounted in the container */
export const DEBUGGER_MOUNT = '/remote_debugger';
/** Where the exported development certificate's folder is mounted */
export const CERTIFICATE_MOUNT = '/https';

/** The named stages of a Dockerfile, in order (`FROM <image> AS <name>`) */
export function dockerfileStages(dockerfile: string): string[] {
    return [...dockerfile.matchAll(/^\s*FROM\s+(?:--\S+\s+)*\S+\s+AS\s+(\S+)/gim)].map(match => match[1]);
}

/**
 * The stage fast mode builds: the project's `ContainerFastModeStage` when given, else `base` (Visual Studio's Dockerfiles), else the
 * first named stage; undefined (the whole file) when no stage has a name
 */
export function fastModeStage(dockerfile: string, configured?: string): string | undefined {
    if (configured) {
        return configured;
    }
    const stages = dockerfileStages(dockerfile);
    return stages.find(stage => stage.toLowerCase() === 'base') ?? stages[0];
}

export interface ContainerPorts {
    readonly http: number;
    readonly https: number;
}

const firstPort = (value: string | undefined) => {
    const match = /\d+/.exec(value ?? '');
    return match ? Number(match[0]) : undefined;
};

/**
 * The ports the app listens on in the container: the profile's ASPNETCORE_HTTP_PORTS / ASPNETCORE_HTTPS_PORTS or ASPNETCORE_URLS, else the
 * Dockerfile's EXPOSE (the first for HTTP, the second for HTTPS, as Visual Studio's template writes them), else 80 and 443
 */
export function containerPorts(environment: Record<string, string>, dockerfile: string): ContainerPorts {
    const urls = (environment.ASPNETCORE_URLS ?? '').split(';');
    const fromUrls = (scheme: string) => firstPort(urls.find(url => url.trim().toLowerCase().startsWith(`${scheme}://`))?.replace(/^.*:\/\/[^:]*:?/, ''));
    const exposed = [...dockerfile.matchAll(/^\s*EXPOSE\s+(\d+)/gim)].map(match => Number(match[1]));
    return {
        http: firstPort(environment.ASPNETCORE_HTTP_PORTS) ?? fromUrls('http') ?? exposed[0] ?? 80,
        https: firstPort(environment.ASPNETCORE_HTTPS_PORTS) ?? fromUrls('https') ?? exposed[1] ?? 443,
    };
}

/** `-P` for publishAllPorts, `-p host:container` for httpPort and (with SSL) sslPort, as Visual Studio passes them */
export function portArguments(profile: ContainerProfile, ports: ContainerPorts): string[] {
    return [
        ...(profile.publishAllPorts ? ['-P'] : []),
        ...(profile.httpPort ? ['-p', `${profile.httpPort}:${ports.http}`] : []),
        ...(profile.useSSL && profile.sslPort ? ['-p', `${profile.sslPort}:${ports.https}`] : []),
    ];
}

/** The exported development certificate, a file in the folder mounted at CERTIFICATE_MOUNT */
export interface ExportedCertificate {
    readonly file: string;
    readonly password: string;
}

/**
 * The container's environment: Visual Studio's for fast mode (Development, no colours in the console), with SSL the HTTPS port and the
 * exported certificate for Kestrel; the profile's environmentVariables over all of it
 */
export function containerEnvironment(profile: ContainerProfile, ports: ContainerPorts, certificate?: ExportedCertificate): Record<string, string> {
    const own = profile.environmentVariables;
    return {
        ASPNETCORE_ENVIRONMENT: 'Development',
        ASPNETCORE_LOGGING__CONSOLE__DISABLECOLORS: 'true',
        ...(profile.useSSL && !own.ASPNETCORE_URLS && !own.ASPNETCORE_HTTPS_PORTS && { ASPNETCORE_HTTPS_PORTS: String(ports.https) }),
        ...(profile.useSSL && certificate && {
            ASPNETCORE_Kestrel__Certificates__Default__Path: `${CERTIFICATE_MOUNT}/${certificate.file}`,
            ASPNETCORE_Kestrel__Certificates__Default__Password: certificate.password,
        }),
        ...own,
    };
}

/** Visual Studio's image name, `<project>:dev`, in the characters an image name may have */
export function imageTag(projectName: string): string {
    const repository = projectName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[._-]+|[._-]+$/g, '') || 'app';
    return `${repository}:dev`;
}

/** Visual Studio's container name, the project's, in the characters a container name may have */
export function containerName(projectName: string): string {
    const name = projectName.replace(/[^a-zA-Z0-9_.-]/g, '_');
    return /^[a-zA-Z0-9]/.test(name) ? name : `app_${name}`;
}

/** A path of the host in the container: below the project folder in /app, below the solution folder in /src; undefined elsewhere */
export function containerPath(hostPath: string, projectDir: string, solutionDir: string, paths: typeof path.posix = path): string | undefined {
    for (const [folder, mount] of [[projectDir, '/app'], [solutionDir, '/src']] as const) {
        const relative = paths.relative(folder, hostPath);
        if (!relative.startsWith('..') && !paths.isAbsolute(relative)) {
            return relative ? `${mount}/${relative.split(paths.sep).join('/')}` : mount;
        }
    }
    return undefined;
}

/** Splits a command line at spaces, keeping "quoted parts" together */
function splitArguments(commandLineText: string | undefined): string[] {
    return [...(commandLineText ?? '').matchAll(/"([^"]*)"|(\S+)/g)].map(match => match[1] ?? match[2]);
}

export interface BuildOptions {
    readonly dockerfile: string;
    readonly context: string;
    readonly stage?: string;
    readonly tag: string;
}

/** `build -f <Dockerfile> [--target <stage>] -t <tag> <context>` */
export function buildArgs(options: BuildOptions): string[] {
    return ['build', '-f', options.dockerfile, ...(options.stage ? ['--target', options.stage] : []), '-t', options.tag, options.context];
}

export interface RunOptions {
    readonly name: string;
    readonly tag: string;
    readonly projectDir: string;
    readonly solutionDir: string;
    /** netcoredbg's folder (to debug) */
    readonly debuggerDir?: string;
    /** The folder of the exported development certificate (with SSL) */
    readonly certificateDir?: string;
    /** The host's user secrets, read by an app in Development */
    readonly userSecretsDir?: string;
    readonly environment: Record<string, string>;
    readonly environmentFiles?: readonly string[];
    readonly ports: readonly string[];
    /** containerRunArguments, as one command line */
    readonly extraArguments?: string;
}

/** An idle container (`tail -f /dev/null`) the app is started in, with the folders mounted as Visual Studio mounts them */
export function runArgs(options: RunOptions): string[] {
    const volume = (from: string, to: string) => ['-v', `${from}:${to}`];
    return [
        'run', '-d', '--name', options.name,
        ...volume(options.projectDir, '/app'),
        ...(path.resolve(options.solutionDir) !== path.resolve(options.projectDir) ? volume(options.solutionDir, '/src/') : []),
        ...(options.debuggerDir ? volume(options.debuggerDir, `${DEBUGGER_MOUNT}:ro`) : []),
        ...(options.certificateDir ? volume(options.certificateDir, `${CERTIFICATE_MOUNT}:ro`) : []),
        // .NET 8 and later images run as `app`, older ones as root
        ...(options.userSecretsDir
            ? [...volume(options.userSecretsDir, '/home/app/.microsoft/usersecrets:ro'), ...volume(options.userSecretsDir, '/root/.microsoft/usersecrets:ro')]
            : []),
        ...Object.entries(options.environment).flatMap(([key, value]) => ['-e', `${key}=${value}`]),
        ...(options.environmentFiles ?? []).flatMap(file => ['--env-file', file]),
        ...options.ports,
        ...splitArguments(options.extraArguments),
        '--entrypoint', 'tail', options.tag, '-f', '/dev/null',
    ];
}

/** The debugger in the container, speaking the Debug Adapter Protocol over the exec's standard input and output */
export function debuggerExecArgs(container: string): string[] {
    return ['exec', '-i', container, `${DEBUGGER_MOUNT}/netcoredbg`, '--interpreter=vscode'];
}

/** The app in the container without a debugger (Ctrl+F5) */
export function appExecArgs(container: string, cwd: string, dll: string, args: readonly string[]): string[] {
    return ['exec', '-i', '-w', cwd, container, 'dotnet', dll, ...args];
}

/** The profile's commandLineArgs as arguments */
export const profileArguments = (profile: ContainerProfile): string[] => splitArguments(profile.commandLineArgs);

/** The extra arguments of the project file and the profile (the profile's last, they win) */
export const joinArguments = (...commandLines: (string | undefined)[]): string | undefined =>
    commandLines.filter(Boolean).join(' ') || undefined;

/**
 * The browser's address: launchUrl with Visual Studio's tokens `{Scheme}`, `{ServiceHost}` (localhost) and `{ServicePort}` filled in;
 * a launchUrl without a scheme is a path after the service's address, none is the address itself
 */
export function expandLaunchUrl(launchUrl: string | undefined, service: { scheme: string; port: number; host?: string }): string {
    const base = `${service.scheme}://${service.host ?? 'localhost'}:${service.port}`;
    if (!launchUrl) {
        return base;
    }
    const url = launchUrl
        .replace(/\{Scheme\}/gi, service.scheme)
        .replace(/\{ServiceHost\}/gi, service.host ?? 'localhost')
        .replace(/\{ServicePort\}/gi, String(service.port));
    return /^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? url : `${base}/${url.replace(/^\//, '')}`;
}

/** The host port of `docker port <container> <port>/tcp` (podman's output is the same) */
export function hostPort(portOutput: string): number | undefined {
    const match = /:(\d+)\s*$/m.exec(portOutput.trim().split(/\r?\n/)[0] ?? '');
    return match ? Number(match[1]) : undefined;
}

/** A command line to show (the output, the log), quoted for the platform's shell */
export function commandLine(tool: string, args: readonly string[], platform: NodeJS.Platform = process.platform): string {
    const quote = platform === 'win32'
        ? (arg: string) => arg === '' || /[\s"&|<>^]/.test(arg) ? `"${arg.replace(/"/g, '\\"')}"` : arg
        : (arg: string) => arg === '' || /[^A-Za-z0-9_\-.,:/@=+%]/.test(arg) ? `'${arg.replace(/'/g, '\'\\\'\'')}'` : arg;
    return [tool, ...args.map(quote)].join(' ');
}
