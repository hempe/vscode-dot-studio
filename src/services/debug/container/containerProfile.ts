/**
 * Visual Studio's container launch profile (`"commandName": "Docker"` in launchSettings.json, Container Tools) and the Container Tools
 * properties of the project file. Pure: no vscode, no file access.
 * See https://learn.microsoft.com/visualstudio/containers/container-launch-settings
 */
import { parseJsonc } from '../../../core/jsonc';

export interface ContainerProfile {
    readonly name: string;
    readonly launchBrowser: boolean;
    /** With the tokens `{Scheme}`, `{ServiceHost}` and `{ServicePort}` */
    readonly launchUrl?: string;
    readonly environmentVariables: Record<string, string>;
    /** The host port mapped to the container's HTTP port */
    readonly httpPort?: number;
    /** The host port mapped to the container's HTTPS port */
    readonly sslPort?: number;
    /** `useSSL`, else whether there is an `sslPort` (Visual Studio's default) */
    readonly useSSL: boolean;
    /** `-P`: the Dockerfile's EXPOSE ports to random host ports */
    readonly publishAllPorts: boolean;
    readonly commandLineArgs?: string;
    /** In the container */
    readonly workingDirectory?: string;
    /** More arguments of `docker run` (`containerRunArguments`, the older `DockerfileRunArguments`) */
    readonly containerRunArguments?: string;
    /** `.env` files, relative to the project folder */
    readonly containerRunEnvironmentFiles: string[];
}

/** Whether a profile's commandName is Visual Studio's Dockerfile container launch */
export function isContainerCommand(commandName: string | undefined): boolean {
    return commandName?.toLowerCase() === 'docker';
}

const text = (value: unknown): string | undefined => typeof value === 'string' && value.length > 0 ? value : undefined;

function port(value: unknown): number | undefined {
    const number = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
    return Number.isInteger(number) && number > 0 && number < 65536 ? number : undefined;
}

function environment(value: unknown): Record<string, string> {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
        return {};
    }
    const result: Record<string, string> = {};
    for (const [key, raw] of Object.entries(value as Record<string, unknown>)) {
        if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') {
            result[key] = String(raw);
        }
    }
    return result;
}

/** The Docker profile of that name (in any case) of a launchSettings.json; undefined when it is missing, another kind or the file is malformed */
export function readContainerProfile(launchSettingsText: string, name: string): ContainerProfile | undefined {
    const { value, errors } = parseJsonc(launchSettingsText);
    const profiles = errors.length === 0 ? value?.profiles : undefined;
    if (!profiles || typeof profiles !== 'object' || Array.isArray(profiles)) {
        return undefined;
    }
    const entry = Object.entries(profiles as Record<string, unknown>).find(([key]) => key.toLowerCase() === name.toLowerCase());
    const raw = entry?.[1] as Record<string, unknown> | undefined;
    if (!entry || !raw || typeof raw !== 'object' || !isContainerCommand(text(raw.commandName))) {
        return undefined;
    }
    const sslPort = port(raw.sslPort);
    return {
        name: entry[0],
        launchBrowser: raw.launchBrowser === true,
        launchUrl: text(raw.launchUrl),
        environmentVariables: environment(raw.environmentVariables),
        httpPort: port(raw.httpPort),
        sslPort,
        useSSL: typeof raw.useSSL === 'boolean' ? raw.useSSL : sslPort !== undefined,
        publishAllPorts: raw.publishAllPorts === true,
        commandLineArgs: text(raw.commandLineArgs),
        workingDirectory: text(raw.workingDirectory),
        containerRunArguments: text(raw.containerRunArguments) ?? text(raw.DockerfileRunArguments),
        containerRunEnvironmentFiles: (text(raw.containerRunEnvironmentFiles) ?? '').split(';').map(file => file.trim()).filter(Boolean),
    };
}

/** The Container Tools properties of a project file (literal values only; MSBuild is not asked) */
export interface ProjectContainerSettings {
    /** The build context, relative to the project folder (`DockerfileContext`) */
    context?: string;
    /** The Dockerfile, relative to the project folder (`DockerfileFile`) */
    dockerfile?: string;
    /** The stage fast mode builds (`ContainerFastModeStage`, the older `DockerfileFastModeStage`) */
    fastModeStage?: string;
    /** More arguments of `docker run` (`DockerfileRunArguments`) */
    runArguments?: string;
}

function property(xml: string, ...names: string[]): string | undefined {
    for (const name of names) {
        const match = new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`).exec(xml);
        if (match && match[1]) {
            return match[1];
        }
    }
    return undefined;
}

export function readProjectContainerSettings(projectXml: string): ProjectContainerSettings {
    const settings: ProjectContainerSettings = {
        context: property(projectXml, 'DockerfileContext'),
        dockerfile: property(projectXml, 'DockerfileFile'),
        fastModeStage: property(projectXml, 'ContainerFastModeStage', 'DockerfileFastModeStage'),
        runArguments: property(projectXml, 'DockerfileRunArguments'),
    };
    return Object.fromEntries(Object.entries(settings).filter(([, value]) => value !== undefined)) as ProjectContainerSettings;
}
