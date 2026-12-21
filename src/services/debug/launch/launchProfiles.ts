import * as path from 'path';
import * as fs from 'fs';
import { logger } from '../../../core/logger';
import { isRunnableProfile, readLaunchSettings } from '../../../parsers/launchSettingsRead';
import { isContainerCommand } from '../container/containerProfile';

const log = logger('launchProfiles');

export interface LaunchProfile {
    readonly name: string;
    readonly commandLineArgs?: string;
    readonly environmentVariables?: Record<string, string>;
    readonly applicationUrl?: string;
    readonly launchBrowser: boolean;
    readonly launchUrl?: string;
    /** Visual Studio's Docker profile (`"commandName": "Docker"`): F5 runs the project in a container, see services/debug/container */
    readonly container?: boolean;
}

/**
 * Profiles of Properties/launchSettings.json that F5 can start: those `dotnet run` can launch (`commandName: "Project"`, in any case, see
 * `isRunnableProfile`) and Visual Studio's Docker profiles (in a container); IIS Express and similar profiles don't apply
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
        .filter(profile => isRunnableProfile(profile) || isContainerCommand(profile.commandName))
        .map(profile => ({
            name: profile.name,
            commandLineArgs: profile.commandLineArgs,
            environmentVariables: Object.keys(profile.environmentVariables).length > 0 ? profile.environmentVariables : undefined,
            applicationUrl: profile.applicationUrl,
            launchBrowser: profile.launchBrowser,
            launchUrl: profile.launchUrl,
            ...(isContainerCommand(profile.commandName) && { container: true }),
        }));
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
