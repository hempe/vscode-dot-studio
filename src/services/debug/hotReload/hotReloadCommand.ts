import * as path from 'path';

// The command line of "Start with dotnet watch (Hot Reload)": `dotnet watch run` (no vscode imports, tested on its own).
// Flags checked against dotnet watch of SDK 10.0.111: --project, --launch-profile, --no-launch-profile, -c and -f are
// taken by watch and passed on to its `dotnet run`; -property:Platform=... reaches the build.

export interface HotReloadStart {
    readonly projectPath: string;
    /** The launch profile to run; undefined runs with `--no-launch-profile` (the project has none `dotnet run` can use) */
    readonly launchProfile?: string;
    readonly configuration: string;
    /** The target framework, when known */
    readonly framework?: string | null;
    /** MSBuild properties for the build, e.g. `-property:Platform=x64` */
    readonly properties?: readonly string[];
}

/**
 * dotnet watch of SDK 11.0.101 crashes in any configuration but Debug ("The given key '1021' was not present in the dictionary",
 * dotnet/sdk#57358, #72): it logs that the Hot Reload browser tools are off, with an event id it has no message for. This property is what
 * Debug builds get by default and turns them on; its only trace in the output is `<App>.runtimeconfig.dev.json` in `bin/<Configuration>`,
 * which the next normal build removes and publish never takes. SDK 10 does not know it. To go when dotnet/sdk#57358 is fixed
 */
export const BROWSER_TOOLS_PROPERTY = '-property:EnableHotReloadInRuntimeConfigDevFile=true';

/** Arguments of `dotnet` for `dotnet watch run`; `--non-interactive` restarts the app on rude edits without asking */
export function hotReloadArgs(start: HotReloadStart): string[] {
    return [
        'watch', 'run',
        '--project', start.projectPath,
        ...(start.launchProfile ? ['--launch-profile', start.launchProfile] : ['--no-launch-profile']),
        '--non-interactive',
        '--configuration', start.configuration,
        ...(start.framework ? ['--framework', start.framework] : []),
        ...(start.configuration.toLowerCase() === 'debug' ? [] : [BROWSER_TOOLS_PROPERTY]),
        ...(start.properties ?? []),
    ];
}

/** The terminal a project runs in with Hot Reload: "<project> (watch)" */
export function hotReloadTerminalName(projectPath: string): string {
    return `${path.basename(projectPath, path.extname(projectPath))} (watch)`;
}

