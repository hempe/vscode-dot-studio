// A home folder of the check's own: the user's NuGet.Config (private-feed credentials), package cache and global tools are never read
// or written. Importing this module isolates the process (lib.mjs re-exports it right after env.mjs, and launch.mjs imports realHome
// from here, so it runs before anything else of lib/ can read HOME); isolateHome(ws) gives a run a HOME and package cache of its own.
// src/test/unit/e2e/checkIsolation.test.ts keeps it so.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { tempRoot } from './env.mjs';

/** The real home folder, read before useHome below moves HOME: the only thing a check takes from it, the installed extensions
 *  (extensionsHome in launch.mjs) */
export const realHome = homedir();

/**
 * macOS: what a HOME of the check's own gets of the real one. macOS finds the login keychain under $HOME/Library: without it VS Code never
 * answered after its start (run 51485170793: 22 checks, page.title and screenshots timed out from the first launch on) and `dotnet dev-certs
 * https` could not save the certificate. On a CI runner (GITHUB_ACTIONS=true) the HOME gets links to ~/Library/Keychains and to the keychain
 * search list ~/Library/Preferences/com.apple.security.plist (when it exists), nothing else of ~/Library (Application Support holds other
 * programs' data); on a developer's Mac nothing is linked and the check says why it may stop. { links: [[target, path]...] } or { note } or {}.
 * (`platform`, `ci`, `realHome`, `exists`: given in tests)
 */
export function keychainPlan(home, { platform = process.platform, ci = process.env.GITHUB_ACTIONS === 'true', realHome: real = realHome, exists = existsSync } = {}) {
    if (platform !== 'darwin' || !home || home === real) return {};
    if (!ci) return { note: `NOTE  macOS: the check's own HOME (${home}) has no login keychain; VS Code can hang at its start and dotnet dev-certs fails (CI links ~/Library/Keychains, a local run does not)` };
    const links = [join('Library', 'Keychains'), join('Library', 'Preferences', 'com.apple.security.plist')]
        .filter((part, i) => i === 0 || exists(join(real, part)))
        .map(part => [join(real, part), join(home, part)]);
    return { links };
}
const keychainNoted = new Set();
/** Applies keychainPlan to `home` (launch.mjs: also for a launch's env.HOME) */
export function provideKeychain(home) {
    const { links, note } = keychainPlan(home);
    if (note && !keychainNoted.has(home)) { keychainNoted.add(home); console.log(note); }
    for (const [target, path] of links ?? []) {
        if (existsSync(path)) continue;
        mkdirSync(join(path, '..'), { recursive: true });
        symlinkSync(target, path);
    }
}

/**
 * Points everything that finds the user's dotnet and NuGet state through the environment at `home`: HOME and DOTNET_CLI_HOME (the
 * user's NuGet.Config with its feed credentials, global tools, the dev certificate, the template cache), on Windows USERPROFILE,
 * APPDATA and LOCALAPPDATA (NuGet ignores HOME there), and the package cache at `packages`. NuGet and Azure Artifacts variables of the
 * environment (NUGET_HTTP_CACHE_PATH, VSS_NUGET_EXTERNAL_FEED_ENDPOINTS with feed tokens, ...) and the XDG folders (NuGet's HTTP
 * cache, the trash) would still name the user's: they go, and `httpCache` (when given) becomes NuGet's HTTP cache.
 */
function useHome(home, packages, httpCache) {
    for (const name of Object.keys(process.env)) {
        if (/^(NUGET_|VSS_NUGET_|XDG_(CONFIG|DATA|CACHE)_HOME$)/i.test(name)) delete process.env[name];
    }
    process.env.HOME = home;
    process.env.DOTNET_CLI_HOME = home;
    process.env.NUGET_PACKAGES = packages;
    if (httpCache) process.env.NUGET_HTTP_CACHE_PATH = httpCache;
    if (process.platform === 'win32') {
        process.env.USERPROFILE = home;
        process.env.APPDATA = join(home, 'AppData', 'Roaming');
        process.env.LOCALAPPDATA = join(home, 'AppData', 'Local');
        mkdirSync(process.env.APPDATA, { recursive: true });
        mkdirSync(process.env.LOCALAPPDATA, { recursive: true });
    }
    mkdirSync(home, { recursive: true });
    provideKeychain(home);
}

/** NuGet's folders of the checks that keep the HOME of their process (no isolateHome): a package cache and an HTTP cache shared by
 *  them and the Jest tests (scripts/ci/jestHome.js; a package is downloaded once, not per run), never the user's; on Linux under /var/tmp
 *  (/tmp is RAM); SHINOBI_TEST_NUGET names another folder */
export const checksNuGet = process.env.SHINOBI_TEST_NUGET
    ?? (process.platform === 'linux' && existsSync('/var/tmp') ? '/var/tmp/shinobi-test-nuget' : join(tempRoot, 'shinobi-test-nuget'));

/**
 * Every check runs with a HOME of its own from the moment it imports lib.mjs, before it can start `dotnet` or VS Code: a folder of
 * this process (deleted when it ends) with the shared package cache of the checks (checksNuGet). Nothing a check, VS Code, the C#
 * extension or a `dotnet` they start reads or writes is the user's (no NuGet.Config with private feeds, no package cache, no tools).
 * isolateHome(ws) goes further: a HOME and a package cache of the run's own (a check that writes the user's NuGet.Config or needs an
 * empty cache).
 */
export const processHome = mkdtempSync(join(tempRoot, `shinobi-pw-home-${process.pid}-`));
// The HOMEs of ended checks: a process the check started (a dotnet build server, NuGet) can write into it after the exit below deleted it
for (const name of readdirSync(tempRoot)) {
    const pid = Number(/^shinobi-pw-home-(\d+)-/.exec(name)?.[1]);
    if (!pid || pid === process.pid) continue;
    let alive = true;
    try { process.kill(pid, 0); } catch (e) { alive = e.code === 'EPERM'; }
    if (!alive) try { rmSync(join(tempRoot, name), { recursive: true, force: true }); } catch { /* still held (Windows): the next check's turn */ }
}
useHome(processHome, join(checksNuGet, 'packages'), join(checksNuGet, 'http-cache'));
// The user's global .NET tools (~/.dotnet/tools on PATH) are not the check's either: a tool it needs, it installs into its own HOME
process.env.PATH = (process.env.PATH ?? '').split(delimiter).filter(dir => resolve(dir) !== resolve(realHome, '.dotnet', 'tools')).join(delimiter);
console.log(`HOME ${processHome}, NUGET_PACKAGES ${process.env.NUGET_PACKAGES} (the check's own, not the user's)`);
process.on('exit', () => { try { rmSync(processHome, { recursive: true, force: true }); } catch { /* a process of VS Code still holds a file (Windows) */ } });

/**
 * The shared cache of the framework packs the installed SDKs lack (a package cache of the checks, never the user's): an SDK whose dotnet root has
 * no packs/Microsoft.AspNetCore.App.Ref/<version> (Arch's .NET 11 SDK carries only 11's; other installs miss others) restores the pack as a NuGet
 * package, for web projects and, as a transitive framework reference, for every net8.0/net10.0 project. A check whose nuget.config lists only its
 * local feed then fails to restore ("Unable to find package Microsoft.AspNetCore.App.Ref") unless the package cache already has it. Filled from
 * nuget.org once (later runs restore nothing), on Linux under /var/tmp (/tmp is RAM); PW_REF_PACKS names another folder.
 */
export const refPacksCache = process.env.PW_REF_PACKS
    ?? (process.platform === 'linux' && existsSync('/var/tmp') ? '/var/tmp/shinobi-pw-ref-packs' : join(tempRoot, 'shinobi-pw-ref-packs'));
/** The frameworks of the checks' projects whose packs the cache gets: 8 and 10, and PW_TFM's (frameworks.mjs; unset, the SDK's own,
 *  whose packs the SDK has) */
const refPackFrameworks = () => [...new Set(['net8.0', 'net10.0', ...(/^net\d+\.\d+$/.test(process.env.PW_TFM ?? '') ? [process.env.PW_TFM] : [])])];
let refPacksRestored = false;

/** Restores a web project of each framework against nuget.org into refPacksCache (once per process): what the SDKs lack lands there; with
 *  everything already there (or in the SDKs) nothing is downloaded. Its own HOME: the user's NuGet.Config is not read. */
function restoreRefPacks() {
    if (refPacksRestored) return;
    refPacksRestored = true;
    const probe = mkdtempSync(join(tempRoot, 'shinobi-pw-refpacks-'));
    const home = join(probe, 'home');
    mkdirSync(join(probe, 'app'), { recursive: true });
    mkdirSync(join(home, 'AppData', 'Roaming'), { recursive: true });
    writeFileSync(join(probe, 'app', 'App.csproj'), `<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFrameworks>${refPackFrameworks().join(';')}</TargetFrameworks></PropertyGroup></Project>\n`);
    writeFileSync(join(probe, 'app', 'nuget.config'), '<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="nuget.org" value="https://api.nuget.org/v3/index.json" />\n  </packageSources>\n</configuration>\n');
    const env = {
        ...process.env, HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local'),
        DOTNET_CLI_HOME: home, NUGET_PACKAGES: refPacksCache, DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1',
    };
    try {
        mkdirSync(refPacksCache, { recursive: true });
        execFileSync('dotnet', ['restore', '--disable-build-servers', '-nologo'], { cwd: join(probe, 'app'), env, encoding: 'utf8', stdio: 'pipe', timeout: 300000 });
    } catch (e) {
        console.log(`NOTE  the framework packs could not be restored into ${refPacksCache} (a check with only a local feed may fail to restore):\n${`${e.stdout ?? ''}${e.stderr ?? ''}`.trim() || e.message}`);
    }
    rmSync(probe, { recursive: true, force: true });
}

/** Copies the packs of refPacksCache (see there) into a package cache: a restore with only a local feed then finds them */
export function seedRefPacks(packages) {
    restoreRefPacks();
    if (!existsSync(refPacksCache)) return;
    for (const id of readdirSync(refPacksCache)) {
        for (const version of readdirSync(join(refPacksCache, id))) {
            const source = join(refPacksCache, id, version);
            // A package folder is complete once NuGet wrote its .nupkg.metadata (last); a half one of a restore that broke off stays out
            if (!existsSync(join(source, '.nupkg.metadata'))) continue;
            const target = join(packages, id, version);
            if (!existsSync(target)) cpSync(source, target, { recursive: true });
        }
    }
}

/** Gives the run its own HOME (the user's NuGet.Config, the package cache) so nothing of the real one is read or written; call before launch().
 *  The package cache starts with the framework packs the SDKs lack (seedRefPacks), so a check with only a local feed restores offline.
 *  `home` is the folder to use (by default `<work>/home`; check-report-issue.mjs takes the one above the workspace). */
export function isolateHome(ws, home = join(ws.work, 'home')) {
    // The package cache named on every system: an NUGET_PACKAGES of the environment would be the user's own, and on Windows NuGet finds the
    // profile folder through Windows (the known folder), not USERPROFILE: a package a check deleted from home\.nuget\packages stayed in the
    // runner's own cache (check-nuget-config-offers.mjs, run 50408482202)
    useHome(home, join(home, '.nuget', 'packages'));
    console.log(`HOME ${home}, NUGET_PACKAGES ${process.env.NUGET_PACKAGES} (isolateHome: the run's own)`);
    seedRefPacks(process.env.NUGET_PACKAGES);
    return home;
}

/** The user's NuGet.Config below the isolated home (where NuGet looks on this system). */
export const userNuGetConfig = home => process.platform === 'win32'
    ? join(home, 'AppData', 'Roaming', 'NuGet', 'NuGet.Config')
    : join(home, '.nuget', 'NuGet', 'NuGet.Config');
