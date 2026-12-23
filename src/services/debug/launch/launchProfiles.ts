import * as path from 'path';
import * as fs from 'fs';
import { logger } from '../../../core/logger';
import { isRunnableProfile, readLaunchSettings } from '../../../parsers/launchSettingsRead';

const log = logger('launchProfiles');

export interface LaunchProfile {
    readonly name: string;
    readonly commandLineArgs?: string;
    readonly environmentVariables?: Record<string, string>;
    readonly applicationUrl?: string;
    readonly launchBrowser: boolean;
    readonly launchUrl?: string;
}

/**
 * Profiles of Properties/launchSettings.json that `dotnet run` can launch (`commandName: "Project"`, in any case, see `isRunnableProfile`);
 * IIS Express, Docker and similar profiles don't apply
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
        .filter(isRunnableProfile)
        .map(profile => ({
            name: profile.name,
            commandLineArgs: profile.commandLineArgs,
            environmentVariables: Object.keys(profile.environmentVariables).length > 0 ? profile.environmentVariables : undefined,
            applicationUrl: profile.applicationUrl,
            launchBrowser: profile.launchBrowser,
            launchUrl: profile.launchUrl,
        }));
}

/** The names of the launch profiles of the project that `dotnet run` can use, in the order of its launchSettings.json */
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
