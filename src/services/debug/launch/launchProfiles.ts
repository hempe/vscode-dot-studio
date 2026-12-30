import * as path from 'path';
import * as fs from 'fs';
import { logger } from '../../../core/logger';
import { isExecutableProfile, isRunnableProfile, readLaunchSettings } from '../../../parsers/launchSettingsRead';

const log = logger('launchProfiles');

export interface LaunchProfile {
    readonly name: string;
    readonly commandLineArgs?: string;
    readonly environmentVariables?: Record<string, string>;
    readonly applicationUrl?: string;
    readonly launchBrowser: boolean;
    readonly launchUrl?: string;
    /**
     * An `Executable` profile (Visual Studio's "Executable" launch): what it starts instead of the project's output. The path and the
     * working directory as written (`$(TargetDir)`, `%VAR%` and relative paths are resolved when the launch is made, launchConfiguration.ts)
     */
    readonly executable?: { readonly path: string; readonly workingDirectory?: string };
}

/**
 * Profiles of Properties/launchSettings.json that F5 can start: the ones `dotnet run` can launch (`commandName: "Project"`, in any case,
 * see `isRunnableProfile`) and `Executable` ones with an `executablePath` (started as the program, as Visual Studio does); IIS Express,
 * Docker and similar profiles don't apply
 */
export function readLaunchProfiles(projectDir: string): LaunchProfile[] {
    const launchSettingsPath = path.join(projectDir, 'Properties', 'launchSettings.json');
    if (!fs.existsSync(launchSettingsPath)) {
        return [];
    }

    const { settings, problem } = readLaunchSettings(fs.readFileSync(launchSettingsPath, 'utf8'));
    if (problem) {
        log.warn(`Ignoring ${launchSettingsPath}: ${problem}`);
    }
    return settings.profiles
        .filter(profile => isRunnableProfile(profile) || isExecutableProfile(profile))
        .map(profile => ({
            name: profile.name,
            commandLineArgs: profile.commandLineArgs,
            environmentVariables: Object.keys(profile.environmentVariables).length > 0 ? profile.environmentVariables : undefined,
            applicationUrl: profile.applicationUrl,
            launchBrowser: profile.launchBrowser,
            launchUrl: profile.launchUrl,
            ...(isExecutableProfile(profile) && { executable: { path: profile.executablePath!, workingDirectory: profile.workingDirectory } }),
        }));
}

/**
 * What the launch profile picker shows next to a profile's name: a web profile's URL, an Executable profile's program as written.
 * `$(...)` is escaped: a quick pick draws `$(name)` as an icon, which would hide `$(TargetDir)`.
 */
export function profileDescription(profile: LaunchProfile): string {
    return (profile.applicationUrl ?? profile.executable?.path ?? '').replace(/\$\(/g, '\\$(');
}

/** The names of the launch profiles of the project that F5 can start, in the order of its launchSettings.json */
export function launchProfileNames(projectPath: string): string[] {
    return readLaunchProfiles(path.dirname(projectPath)).map(profile => profile.name);
}

/** Whether the project has several launch profiles to choose from */
export function hasLaunchProfileChoice(projectPath: string): boolean {
    return readLaunchProfiles(path.dirname(projectPath)).length > 1;
}

/**
 * Opens the browser once the app logs its first URL, like Visual Studio's launchBrowser:
 * at `launchUrl` relative to that URL, or at `launchUrl` itself when it is absolute
 */
export function browserAction(launchUrl: string | undefined) {
    return {
        action: 'openExternally',
        pattern: '\\bNow listening on:\\s+(https?://\\S+)',
        uriFormat: !launchUrl ? '%s' : /^https?:\/\//i.test(launchUrl) ? launchUrl : `%s/${launchUrl.replace(/^\//, '')}`,
    };
}
