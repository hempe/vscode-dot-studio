// A home folder of the run's own: the user's NuGet.Config, package cache and tools are never read or written.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

/** Gives the run its own HOME (the user's NuGet.Config, the package cache) so nothing of the real one is read or written; call before launch(). */
export function isolateHome(ws) {
    const home = join(ws.work, 'home');
    process.env.HOME = home;
    // Windows: NuGet and .NET look at USERPROFILE (package cache) and APPDATA (the user's NuGet.Config), not HOME
    if (process.platform === 'win32') {
        process.env.USERPROFILE = home;
        // The package cache named, not left to USERPROFILE: NuGet finds the profile folder through Windows (the known folder), and a
        // package a check deletes from home\.nuget\packages stayed in the runner's own cache (check-nuget-config-offers.mjs, run 50408482202)
        process.env.NUGET_PACKAGES = join(home, '.nuget', 'packages');
        process.env.APPDATA = join(home, 'AppData', 'Roaming');
        process.env.LOCALAPPDATA = join(home, 'AppData', 'Local');
        mkdirSync(process.env.APPDATA, { recursive: true });
        mkdirSync(process.env.LOCALAPPDATA, { recursive: true });
    }
    mkdirSync(home, { recursive: true });
    return home;
}

/** The user's NuGet.Config below the isolated home (where NuGet looks on this system). */
export const userNuGetConfig = home => process.platform === 'win32'
    ? join(home, 'AppData', 'Roaming', 'NuGet', 'NuGet.Config')
    : join(home, '.nuget', 'NuGet', 'NuGet.Config');
