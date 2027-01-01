// Starting VS Code: a throwaway profile (a clean template made by a start of its own saves the welcome dialog), the C# and Mono Debug extensions
// linked into it, extensions installed with VS Code's CLI, browsers kept off the desktop.
import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { checkStandInFolder } from '../browserStandIn.mjs';
import { firstLine, repo, shotsDir, tempRoot } from './env.mjs';
import { realHome } from './home.mjs';
import { provideKeychain } from './home.mjs';
import { checkIpcHandleLength } from './ipcHandle.mjs';
import { CLEAN_MARKER, saveTemplate, templateReady } from './profileTemplate.mjs';
import { mac, spellKeys } from '../keys.mjs';
import { startWatchdog, state } from './watchdog.mjs';

let launches = 0;

/** Variables of the agent's or developer's shell that change what the checks test: DOTNET_WATCH_SUPPRESS_LAUNCH_BROWSER (see below) and
 * DOTNET_WATCH_SUPPRESS_STATIC_FILE_HANDLING (a workaround for dotnet/sdk#55335 a developer may have set; it hides the wwwroot crash #152's checks expect) */
const STRIPPED_ENV = new Set(['DOTNET_WATCH_SUPPRESS_LAUNCH_BROWSER', 'DOTNET_WATCH_SUPPRESS_STATIC_FILE_HANDLING',
    // The desktop session's D-Bus: VS Code reached the user's real keyring through it (the profile template had
    // encryption.migratedToGnomeLibsecret, 2026-12-25), and through it notifications, the portal and the session's services. No check needs it:
    // the browser goes to the stand-ins below, Delete's `gio trash` works on the files without it. Secret Storage stays in the profile
    // (--password-store=basic below)
    'DBUS_SESSION_BUS_ADDRESS']);

/** The profile copied into every start that has no profile yet (no welcome dialog): made by makeTemplate, not by a check */
export const template = join(tempRoot, 'shinobi-pw-profile-template');

/** Starts VS Code once with an empty window, no extension and a fresh profile, dismisses the welcome dialog and saves that profile as
 *  the template (profileTemplate.mjs strips it). The template used to be the profile of a run's first start (the first check's): its
 *  Secret Storage, our extension's globalState and globalStorage and its recent folders showed up in every later check of the run */
async function makeTemplate() {
    // a short name: macOS puts VS Code's IPC socket into the profile folder, and 'shinobi-pw-template-' made it too long (ipcHandle.mjs)
    const work = mkdtempSync(join(tempRoot, 'shinobi-pwt-'));
    try {
        const { app } = await launch({ work, folder: null }, { extensionPath: null, makingTemplate: true });
        await app.close();
        await saveTemplate(join(work, 'profile'), template);
        console.log(`profile template made: ${template}`);
    } finally {
        rmSync(work, { recursive: true, force: true });
    }
}

/** Where launch({ csharp }) takes the C# extension from: <home>/.vscode/extensions (Microsoft's), .vscode-oss (Open VSX), .vscode-prerelease
 *  (Microsoft's pre-release); PW_EXTENSIONS_HOME instead of the home folder keeps a local download out of it (ci-install-csharp.mjs too).
 *  The real home folder (home.mjs reads it before it moves HOME): the only thing a check takes from it, the installed extensions */
export const extensionsHome = process.env.PW_EXTENSIONS_HOME ?? realHome;

/** Links the installed C# extension (and the .NET runtime extension it needs) into the run's extensions folder, as capture.sh does
 *  (`csharp` as launch() takes it). Before anything is installed there: VS Code registers a folder's extensions in its extensions.json once
 *  and drops a link made after that */
export function linkCSharp({ work }, csharp, { microsoftOnly = false } = {}) {
    mkdirSync(join(work, 'extensions'), { recursive: true });
    // PW_CSHARP_HOST: the folder of an unpacked vscode-roslyn-host (<publisher>.<name>-<version>) instead of every C# extension, to run
    // checks with the host as the only C# provider (no Microsoft C# tooling). PW_HOST_STORAGE: a folder for its global storage, linked
    // into the run's profile, so the server and netcoredbg it downloads are fetched once and not by every start
    if (process.env.PW_CSHARP_HOST) {
        const host = process.env.PW_CSHARP_HOST;
        const name = host.split(/[\\/]/).pop();
        if (!existsSync(join(work, 'extensions', name))) symlinkSync(host, join(work, 'extensions', name));
        if (process.env.PW_HOST_STORAGE) {
            const storage = join(work, 'profile', 'User', 'globalStorage', name.replace(/-\d[\w.-]*$/, ''));
            mkdirSync(dirname(storage), { recursive: true });
            if (!existsSync(storage)) symlinkSync(process.env.PW_HOST_STORAGE, storage);
        }
        console.log(`C# provider: ${name} (vscode-roslyn-host), no C# extension`);
        return;
    }
    const openVsx = csharp === 'open-vsx';
    const preRelease = csharp === 'pre-release';
    // microsoftOnly: without the Open VSX one, which registers the same debug types (two blazorwasm providers would each start the app)
    const wanted = preRelease
        ? [['.vscode-prerelease', 'ms-dotnettools.csharp-'], ['.vscode-prerelease', 'ms-dotnettools.vscode-dotnet-runtime-']]
        : [...(microsoftOnly ? [] : [['.vscode-oss', 'muhammad-sammy.csharp-']]), ...(openVsx ? [] : [['.vscode', 'ms-dotnettools.csharp-']]), ['.vscode-oss', 'ms-dotnettools.vscode-dotnet-runtime-'], ['.vscode', 'ms-dotnettools.vscode-dotnet-runtime-']];
    for (const [dir, prefix] of wanted) {
        // PW_MS_EXTENSIONS: another folder with Microsoft's C# extension (and its runtime extension), e.g. one installed into /tmp
        const root = dir === '.vscode' && process.env.PW_MS_EXTENSIONS ? process.env.PW_MS_EXTENSIONS : join(extensionsHome, dir, 'extensions');
        const found = existsSync(root) ? readdirSync(root).filter(n => n.startsWith(prefix)).sort().pop() : undefined;
        if (!found && openVsx && prefix === 'muhammad-sammy.csharp-') throw new Error(`no muhammad-sammy.csharp in ${root} (node ci-install-csharp.mjs open-vsx)`);
        if (!found && preRelease && prefix === 'ms-dotnettools.csharp-') throw new Error(`no ms-dotnettools.csharp in ${root} (node ci-install-csharp.mjs pre-release)`);
        if (found && !existsSync(join(work, 'extensions', found))) symlinkSync(join(root, found), join(work, 'extensions', found));
    }
    const linked = readdirSync(join(work, 'extensions')).filter(n => /csharp-/.test(n));
    console.log(`C# extension: ${linked.join(', ')}`);
}

/** Links Microsoft's Mono Debug extension (ms-vscode.mono-debug: the `mono` debug type for .NET Framework programs on Linux and macOS)
 *  into the run's extensions folder, from <home>/.vscode/extensions (CI: ci-install-csharp.mjs mono-debug) or .vscode-oss; before anything
 *  is installed there, as linkCSharp */
export function linkMonoDebug({ work }) {
    mkdirSync(join(work, 'extensions'), { recursive: true });
    const found = ['.vscode', '.vscode-oss'].map(dir => join(extensionsHome, dir, 'extensions'))
        .flatMap(root => existsSync(root) ? readdirSync(root).filter(n => n.startsWith('ms-vscode.mono-debug-')).map(n => join(root, n)) : []).sort().pop();
    if (!found) throw new Error(`no ms-vscode.mono-debug in ${extensionsHome}/.vscode/extensions or .vscode-oss/extensions (node ci-install-csharp.mjs mono-debug)`);
    const name = found.split(/[\\/]/).pop();
    if (!existsSync(join(work, 'extensions', name))) symlinkSync(found, join(work, 'extensions', name));
    console.log(`Mono Debug: ${name}`);
}

/** Starts VS Code with this extension (built: npm run build:dev) on the folder; returns { app, win }.
 *  { csharp: true } adds the C# extension (the language server takes a while to start); { csharp: 'open-vsx' } only the Open VSX one (muhammad-sammy.csharp from ~/.vscode-oss,
 *  CI: ci-install-csharp.mjs open-vsx); { csharp: 'pre-release' } only Microsoft's pre-release (from ~/.vscode-prerelease, ci-install-csharp.mjs pre-release); { microsoftOnly } leaves the Open VSX one out; { env } adds to the environment of VS Code only (a HOME of its own for VS Code while the C# extension is still found in the real one); { extensionPath } loads another copy of this extension. Without a template (/tmp/shinobi-pw-profile-template) a start of its own makes one first
 *  (makeTemplate: an empty window without extensions, the welcome dialog dismissed), and every start copies it into its fresh profile
 *  and needs no dialog (about 10 s less); nothing of a check's start goes into the template. { monoDebug: true } adds Mono Debug (linkMonoDebug). `workspaceTrust` leaves workspace trust on (no --disable-workspace-trust);
 *  a `folder` of null starts an empty window (args can name a file to open instead). `executable`: another editor's executable (the
 *  chain's launch.executable, VSCodium) instead of CODE_EXECUTABLE / Code - OSS. */
export async function launch({ work, folder }, { csharp = false, microsoftOnly = false, monoDebug = false, userSettings = {}, args = [], extensionPath = repo, env = {}, workspaceTrust = false, makingTemplate = false, executable } = {}) {
    startWatchdog();
    // run-check.mjs: what names this folder belongs to the run, killed with it when the budget ends (also what left the check's process
    // tree, as Aspire's DCP and its services)
    try { process.send?.({ type: 'work-folder', path: work }); } catch { /* channel gone */ }
    if (csharp) linkCSharp({ work }, csharp, { microsoftOnly });
    if (monoDebug) linkMonoDebug({ work });
    const startedMarker = join(work, 'profile', '.shinobi-started');
    if (!makingTemplate && !existsSync(startedMarker) && !templateReady(template)) await makeTemplate();
    const warm = !makingTemplate && templateReady(template);
    // Only into a profile that has not been started yet: copied again, the template took back what an earlier start of this run had stored
    // (its workspace state: Don't Ask Again was forgotten at the next start when the run's first start had made the template, run 50408482202)
    if (warm && !existsSync(startedMarker)) cpSync(template, join(work, 'profile'), { recursive: true, filter: src => src !== join(template, CLEAN_MARKER) });
    // Modal questions (Update All / Skip) must be in the page, not native dialogs that Playwright cannot see
    mkdirSync(join(work, 'profile/User'), { recursive: true });
    writeFileSync(startedMarker, '');
    // Context menus, the open/save dialogs and the terminal drawn in the page, where Playwright reaches them
    writeFileSync(join(work, 'profile/User/settings.json'), JSON.stringify({
        'window.dialogStyle': 'custom',
        'window.menuStyle': 'custom',
        'files.simpleDialog.enable': true,
        'terminal.integrated.gpuAcceleration': 'off',
        // no sticky scroll bar over the terminal: it repeats the current command line ("Executing task: ...") in the page
        'terminal.integrated.stickyScroll.enabled': false,
        // Microsoft's VS Code: no Chat beside the editor (it narrows the window and keeps a hidden menu of its own in the page), no Welcome tab
        'chat.disableAIFeatures': true,
        'workbench.secondarySideBar.defaultVisibility': 'hidden',
        'workbench.startupEditor': 'none',
        // the same colour theme everywhere: a fresh profile of VS Code 1.151 ends up in Abyss (checks that read colours set their own theme)
        'workbench.colorTheme': 'Default Dark Modern',
        // a Release Notes tab (a profile that has not seen this version) takes the editor a check works in
        'update.showReleaseNotes': false,
        ...userSettings,
    }, null, 2));
    // A link the check clicks (a docs link in a webview: Electron's openExternal runs xdg-open) must not open the browser of the
    // desktop session the check was started from (2026-12-20: docs/resx-editor.md opened on the user's screen). A stand-in xdg-open
    // writes the URL to <work>/opened-urls.log instead.
    const noBrowser = join(work, 'no-browser');
    if (process.platform === 'linux') {
        mkdirSync(noBrowser, { recursive: true });
        const log = join(work, 'opened-urls.log');
        for (const name of ['xdg-open', 'kde-open', 'kde-open5', 'gnome-open', 'sensible-browser', 'x-www-browser']) {
            writeFileSync(join(noBrowser, name), `#!/bin/sh\necho "$@" >> '${log}'\n`, { mode: 0o755 });
        }
        // gio only for `gio open`: Electron deletes to the trash with `gio trash` (Delete in the Solution Explorer), which must reach
        // the real gio (2026-12-21: a stand-in for all of gio made every Delete a no-op: fsharp-order, linked-files, vs-basics...)
        writeFileSync(join(noBrowser, 'gio'), `#!/bin/sh\nif [ "$1" = open ]; then shift; echo "$@" >> '${log}'; exit 0; fi\n`
            + `PATH='${(process.env.PATH ?? '').replace(/'/g, '')}' exec gio "$@"\n`, { mode: 0o755 });
    }
    // CODE_EXECUTABLE: a VS Code build's own executable (CI downloads one with ci-download-vscode.mjs); otherwise Code - OSS as Electron plus its main script
    // macOS: the login keychain for a HOME the launch gives VS Code (home.mjs)
    if (env.HOME) provideKeychain(env.HOME);
    const code = executable ?? process.env.CODE_EXECUTABLE;
    checkIpcHandleLength(join(work, 'profile'));
    const app = await electron.launch({
        executablePath: code ?? process.env.ELECTRON_BIN ?? '/usr/lib/electron42/electron',
        args: [
            ...(code ? [] : [process.env.CODE_MAIN ?? '/usr/lib/code/code.mjs']),
            '--disable-gpu', '--no-sandbox', ...(process.env.PW_LOG ? [`--log=${process.env.PW_LOG}`] : []),
            // Secret Storage encrypted with a key of the profile, never the user's keyring (Linux: gnome-libsecret or kwallet otherwise;
            // Windows and macOS ignore the switch and use DPAPI and the check's own keychain, home.mjs)
            '--password-store=basic',
            `--user-data-dir=${work}/profile`, `--extensions-dir=${work}/extensions`,
            // extensionPath null: no development copy (the extension installed into the profile, from a .vsix)
            ...(extensionPath ? [`--extensionDevelopmentPath=${extensionPath}`] : []),
            // workspaceTrust: VS Code asks whether to trust the folder (Restricted Mode); folder null: an empty window (or only what args open)
            ...(workspaceTrust ? [] : ['--disable-workspace-trust']), '--new-window', ...args, ...(folder ? [folder] : []),
        ],
        env: {
            ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !STRIPPED_ENV.has(name))), WAYLAND_DISPLAY: '',
            // The shells agents run checks from suppress dotnet watch's browser (DOTNET_WATCH_SUPPRESS_LAUNCH_BROWSER=1, so a `dotnet watch`
            // on the command line cannot reach the desktop's browser); in the check the stand-ins below take the URL, and check-dotnet-watch
            // expects it ("the browser was opened" failed on SDK 11 for that alone, 2026-12-23; #183)
            // A check with a stand-in of its own keeps it (S-startup-profiles and check-aspire record the URL the browser gets: their
            // xdg-open is in the first PATH folder, S-startup-profiles also sets BROWSER); ours only comes after it (2026-12-21: ours
            // first took their URLs, "the browser gets ..." failed on Linux)
            // (env.PATH: a launch's own PATH, such as the chain's chapter 7 with another .NET SDK first; the stand-ins still come first)
            ...env,
            ...(process.platform === 'linux' ? (() => {
                const path = env.PATH ?? process.env.PATH ?? '';
                const own = checkStandInFolder();
                return own
                    ? { PATH: `${own}:${noBrowser}:${path}` }
                    : { PATH: `${noBrowser}:${path}`, BROWSER: join(noBrowser, 'xdg-open') };
            })() : {}),
        },
        // VS Code (and so the extension host and every process it starts without a folder of its own, such as the extension's
        // `dotnet list package`) works in the check's temp folder, not in the folder the check was started from (src/test/e2e): a
        // `dotnet` still starting when the check ended and lib/home.mjs deleted HOME found no home folder, and NuGet wrote its
        // .local/share/NuGet/Migrations relative to that working folder, into the repository (2026-12-24)
        cwd: work,
        timeout: 60000,
    });
    // What VS Code's process prints (its main process' errors), said when it ends before its first window: Playwright only reports
    // "Target page, context or browser has been closed" (run 51822024436, macOS). The last 200 chunks are kept
    const output = [];
    const proc = app.process();
    for (const stream of [proc.stdout, proc.stderr]) stream?.on('data', chunk => { output.push(String(chunk)); if (output.length > 200) output.shift(); });
    let win;
    try {
        win = await app.firstWindow();
    } catch (error) {
        console.log(`VS Code's process (exit code ${proc.exitCode}, signal ${proc.signalCode}) printed before it had a window:\n${output.join('').trimEnd() || '(nothing)'}`);
        throw error;
    }
    // macOS: the checks' Ctrl shortcuts as VS Code has them there (keys.mjs), in this window and in those opened later
    spellKeys(app, win);
    state.lastWindow = win;
    // CI (PW_SHOTS set): the last state of every window before it closes, also for failures outside a part (an uncaught exception)
    if (process.env.PW_SHOTS) {
        const close = app.close.bind(app);
        const shot = join(shotsDir, `pw-last-${++launches}.png`);
        const launch = launches;
        app.close = async () => {
            await win.screenshot({ path: shot, timeout: 15000 }).catch(error => console.log(`      no screenshot ${shot}: ${firstLine(error)}`));
            const closed = await close();
            // PW_LOG: the window's logs (VS Code's and every extension's) next to the screenshots, which CI keeps as an artifact
            if (process.env.PW_LOG) {
                try { cpSync(join(work, 'profile', 'logs'), join(shotsDir, `logs-${launch}`), { recursive: true }); } catch (error) { console.log(`      no logs copied: ${firstLine(error)}`); }
            }
            return closed;
        };
    }
    // macOS: a close that does not end within a minute (run 51542920486: project-menus, resharper and solution-filter-paths, a build task
    // still running; VS Code did not quit for 5 minutes) ends VS Code's process, with a note
    if (mac) {
        const closeOnce = app.close.bind(app);
        app.close = async () => {
            let timer;
            const over = new Promise(resolve => { timer = setTimeout(() => resolve('over'), 60000); });
            const result = await Promise.race([closeOnce(), over]);
            clearTimeout(timer);
            if (result !== 'over') return result;
            console.log('NOTE  VS Code did not quit within 60 s of close(): its process is killed (macOS)');
            try { app.process().kill('SIGKILL'); } catch { /* gone already */ }
            return closeOnce().catch(() => {});
        };
    }
    await win.waitForLoadState('domcontentloaded');
    // A fresh Windows runner once took minutes to start VS Code (check-solution-file-replaced.mjs, 2026-12-15: 136 s from the step's
    // start to the Solution Explorer wait, 44 s for the whole first part in the run before). The welcome dialog comes a few seconds
    // after the workbench, so its waits below start once the workbench is there; a slow start is said, to tell it from a hang
    const started = Date.now();
    await win.locator('.monaco-workbench').waitFor({ state: 'attached', timeout: 120000 });
    if (Date.now() - started > 20000) console.log(`NOTE  the window took ${Math.round((Date.now() - started) / 1000)} s to show the workbench`);
    if (!warm) {
        // The first-run welcome dialog (sign in to Copilot, then pick a theme) covers the window in a fresh profile
        // (it opens a few seconds after the workbench, so wait for it)
        for (const name of ['Continue without Signing In', 'Get Started']) {
            const b = win.getByText(name, { exact: true });
            if (await b.waitFor({ timeout: 20000 }).then(() => true, () => false)) await b.click();
        }
    }
    return { app, win };
}

/** Installs an extension (ID or .vsix) into the test profile (its own extensions and user data folders, never the user's) with the CLI of the
 *  VS Code under test: CODE_EXECUTABLE (CI, Microsoft's VS Code: the Marketplace) or Code - OSS (Open VSX). Call before launch().
 *  `force`: also an older version over a newer one (a downgrade); `executable`: another editor's (VSCodium), whose CLI is in its bin folder */
export async function installExtension({ work }, extension, { force = false, executable } = {}) {
    const target = ['--install-extension', extension, ...(force ? ['--force'] : []), '--extensions-dir', join(work, 'extensions'), `--user-data-dir=${join(work, 'profile')}`];
    // No VSCODE_* of the shell this runs in: VSCODE_IPC_HOOK_CLI would hand the command to the editor that owns that terminal
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^VSCODE_|^ELECTRON_RUN_AS_NODE$/.test(k)));
    if (executable) {
        execFileSync(editorCli(executable), target, { stdio: 'inherit', shell: process.platform === 'win32', env });
        return;
    }
    if (process.env.CODE_EXECUTABLE) {
        const { resolveCliArgsFromVSCodeExecutablePath } = await import('@vscode/test-electron');
        const [cli] = resolveCliArgsFromVSCodeExecutablePath(process.env.CODE_EXECUTABLE);
        execFileSync(cli, target, { stdio: 'inherit', shell: process.platform === 'win32', env });
        return;
    }
    const main = process.env.CODE_MAIN ?? '/usr/lib/code/code.mjs';
    execFileSync(process.env.ELECTRON_BIN ?? '/usr/lib/electron42/electron', [join(main, '..', 'out/cli.js'), main, ...target],
        { stdio: 'inherit', env: { ...env, ELECTRON_RUN_AS_NODE: '1' } });
}

/** The CLI of an editor built like VS Code (VSCodium: bin/codium, Positron: bin/positron; macOS: in the app's Resources), as check-vscodium.mjs finds it */
export function editorCli(executable) {
    const bin = process.platform === 'darwin' ? join(dirname(executable), '..', 'Resources', 'app', 'bin') : join(dirname(executable), 'bin');
    const name = readdirSync(bin).find(file => process.platform === 'win32' ? /\.cmd$/.test(file) : !/\./.test(file));
    if (!name) throw new Error(`no CLI in ${bin}`);
    return join(bin, name);
}
