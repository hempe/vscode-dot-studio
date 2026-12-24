// Helpers to drive the real VS Code through Playwright: a throwaway profile, a copy of the sample solution, the Solution
// Explorer's webview frame. Run a check through run.sh (own Xvfb display).
import { _electron as electron } from 'playwright-core';
import { exec, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';

// Waiting for generated and saved files (Windows writes them empty first and locks them while writing): files.mjs
export { readText, waitForFileContent, waitForJsonFile } from './files.mjs';

export const repo = resolve(import.meta.dirname, '../../..');

/** Where screenshots of failures go (CI: a folder in the workspace, which the artifact upload takes) */
export const shotsDir = process.env.PW_SHOTS ?? '/tmp';
if (process.env.PW_SHOTS) mkdirSync(shotsDir, { recursive: true });

/** The temp folder by its long name: on Windows tmpdir() can be an 8.3 short path (C:\Users\RUNNER~1), which VS Code and MSBuild spell out differently */
export const tempRoot = process.platform === 'win32' ? realpathSync.native(tmpdir()) : tmpdir();

// The window of the last launch, for a screenshot when a part fails
let lastWindow;
let launches = 0;

/**
 * Hang watchdog. Keyboard and mouse input (keyboard.press, mouse.click) has no timeout in Playwright: when VS Code never answers one,
 * the check waits until CI cancels the job at 30 minutes, without a screenshot or a word on where it stopped (check-publish.mjs and
 * check-refactor-pull-up.mjs, 2026-12-15). A Playwright call still running after HANG_LIMIT seconds (default 300; no check waits
 * that long in one call) ends the check as failed, naming the call, its place in the check and the part, with a screenshot when
 * the window still takes one. Playwright's client instrumentation is internal API; without it there is no watchdog.
 */
const pendingCalls = new Map();
const hangLimit = Number(process.env.HANG_LIMIT ?? 300) * 1000;
/** file:line of the check's (or a helper's) line that made the call */
const callSite = frames => {
    const frame = (frames ?? []).find(f => /[\\/](check-|lib)[^\\/]*\.mjs$/.test(f.file ?? ''));
    return frame ? `${frame.file.replace(/^.*[\\/]/, '')}:${frame.line}` : '?';
};
electron._instrumentation?.addListener?.({
    onApiCallBegin: (zone, data) => pendingCalls.set(zone, { name: zone.apiName || `${data?.type}.${data?.method}`, at: callSite(zone.frames), since: Date.now(), part: currentPart }),
    onApiCallEnd: zone => pendingCalls.delete(zone),
});
setInterval(async () => {
    const hung = [...pendingCalls.values()].find(call => Date.now() - call.since > hangLimit);
    if (!hung) return;
    console.log(`FAIL  hung: ${hung.name} (${hung.at}) has not returned for ${Math.round((Date.now() - hung.since) / 1000)} s${hung.part ? ` in the part "${hung.part}"` : ''}`);
    pendingCalls.clear();
    const shot = join(shotsDir, `pw-hung-${(hung.part ?? 'check').replace(/[^\w]+/g, '-')}.png`);
    await Promise.race([lastWindow?.screenshot({ path: shot }).then(() => console.log(`      screenshot ${shot}`)), new Promise(r => setTimeout(r, 15000))]).catch(() => {});
    process.exit(1);
}, 10000).unref();

/** What a check ends itself when run-check.mjs ends it over its budget (async, done within BUDGET_CLEANUP_MS): processes that are not
 *  below the check's own process, which run-check.mjs kills, e.g. Aspire's DCP, which detaches from the AppHost that starts it */
const budgetCleanups = [];
export const BUDGET_CLEANUP_MS = 40000;
export function onBudget(cleanup) {
    budgetCleanups.push(cleanup);
}

// run-check.mjs: the check's time budget (budgets.json) is used up. Say the part and the Playwright calls still waiting, take a
// screenshot, run the check's own cleanups (onBudget) and exit; run-check.mjs then kills VS Code and what else the check started
// (it waits up to 60 s for this)
if (process.send) {
    process.on('message', async message => {
        if (message?.type !== 'budget') return;
        process.send({ type: 'budget-taken' });
        const calls = [...pendingCalls.values()].map(call => `${call.name} (${call.at}, ${Math.round((Date.now() - call.since) / 1000)} s)`);
        console.log(`FAIL  time budget of ${message.minutes} min used up${currentPart ? ` in the part "${currentPart}"` : ''}; ${calls.length ? `waiting on ${calls.join(', ')}` : 'no Playwright call running'}`);
        const shot = join(shotsDir, `pw-budget-${(process.argv[1] ?? 'check').replace(/^.*[\\/]/, '').replace(/[^\w]+/g, '-')}.png`);
        await Promise.race([lastWindow?.screenshot({ path: shot, timeout: 15000 }).then(() => console.log(`      screenshot ${shot}`)), new Promise(r => setTimeout(r, 20000))]).catch(() => {});
        if (budgetCleanups.length) {
            const done = Promise.allSettled(budgetCleanups.map(cleanup => Promise.resolve().then(cleanup)))
                .then(results => results.filter(r => r.status === 'rejected').forEach(r => console.log(`      cleanup failed: ${r.reason?.message ?? r.reason}`)));
            if (await Promise.race([done.then(() => true), new Promise(r => setTimeout(r, BUDGET_CLEANUP_MS))]) !== true) console.log(`      the cleanup did not finish in ${BUDGET_CLEANUP_MS / 1000} s`);
        }
        process.exit(1);
    });
    process.channel?.unref(); // the channel must not keep a finished check running
}

/** Copy of the sample (Contoso) in /tmp with the given workspace settings and extra files (path below the folder -> text). */
export function prepareWorkspace(settings = {}, files = {}) {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const folder = join(work, 'Contoso');
    // Without bin and obj, as a fresh checkout (CI) has it: what a check needs of a build, it builds itself
    cpSync(join(repo, 'scripts/screenshots/sample'), folder, { recursive: true, filter: src => !/[\\/](bin|obj)$/.test(src) });
    mkdirSync(join(folder, '.vscode'), { recursive: true });
    writeFileSync(join(folder, '.vscode/settings.json'), JSON.stringify(settings, null, 2));
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(join(folder, path, '..'), { recursive: true });
        writeFileSync(join(folder, path), text);
    }
    return { work, folder };
}

const template = join(tempRoot, 'shinobi-pw-profile-template');

/** Where launch({ csharp }) takes the C# extension from: <home>/.vscode/extensions (Microsoft's), .vscode-oss (Open VSX), .vscode-prerelease
 *  (Microsoft's pre-release); PW_EXTENSIONS_HOME instead of the home folder keeps a local download out of it (ci-install-csharp.mjs too).
 *  The real home folder, read before useHome below moves HOME: the only thing a check takes from it, the installed extensions */
const realHome = homedir();
export const extensionsHome = process.env.PW_EXTENSIONS_HOME ?? realHome;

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
}

/** NuGet's folders of the checks that keep the HOME of their process (no isolateHome): a package cache and an HTTP cache shared by
 *  them and the Jest tests (scripts/ci/jestHome.js; a package is downloaded once, not per run), never the user's; on Linux under /var/tmp
 *  (/tmp is RAM); SHINOBI_TEST_NUGET names another folder */
export const checksNuGet = process.env.SHINOBI_TEST_NUGET
    ?? (process.platform === 'linux' && existsSync('/var/tmp') ? '/var/tmp/shinobi-test-nuget' : join(tempRoot, 'shinobi-test-nuget'));

/**
 * Every check runs with a HOME of its own from the moment it imports this file, before it can start `dotnet` or VS Code: a folder of
 * this process (deleted when it ends) with the shared package cache of the checks (checksNuGet). Nothing a check, VS Code, the C#
 * extension or a `dotnet` they start reads or writes is the user's (no NuGet.Config with private feeds, no package cache, no tools).
 * isolateHome(ws) goes further: a HOME and a package cache of the run's own (a check that writes the user's NuGet.Config or needs an
 * empty cache). src/test/unit/e2e/checkIsolation.test.ts keeps it so.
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

/** Links the installed C# extension (and the .NET runtime extension it needs) into the run's extensions folder, as capture.sh does
 *  (`csharp` as launch() takes it). Before anything is installed there: VS Code registers a folder's extensions in its extensions.json once
 *  and drops a link made after that */
export function linkCSharp({ work }, csharp, { microsoftOnly = false } = {}) {
    mkdirSync(join(work, 'extensions'), { recursive: true });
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
 *  CI: ci-install-csharp.mjs open-vsx); { csharp: 'pre-release' } only Microsoft's pre-release (from ~/.vscode-prerelease, ci-install-csharp.mjs pre-release); { microsoftOnly } leaves the Open VSX one out; { env } adds to the environment of VS Code only (a HOME of its own for VS Code while the C# extension is still found in the real one); { extensionPath } loads another copy of this extension. The first run dismisses the welcome dialog and keeps its profile as a template (/tmp/shinobi-pw-profile-template),
 *  later runs start from a copy of it and need no dialog (about 10 s less). { monoDebug: true } adds Mono Debug (linkMonoDebug). `workspaceTrust` leaves workspace trust on (no --disable-workspace-trust);
 *  a `folder` of null starts an empty window (args can name a file to open instead). */
export async function launch({ work, folder }, { csharp = false, microsoftOnly = false, monoDebug = false, userSettings = {}, args = [], extensionPath = repo, env = {}, workspaceTrust = false } = {}) {
    // run-check.mjs: what names this folder belongs to the run, killed with it when the budget ends (also what left the check's process
    // tree, as Aspire's DCP and its services)
    try { process.send?.({ type: 'work-folder', path: work }); } catch { /* channel gone */ }
    if (csharp) linkCSharp({ work }, csharp, { microsoftOnly });
    if (monoDebug) linkMonoDebug({ work });
    const warm = existsSync(template);
    // Only into a profile that has not been started yet: copied again, the template took back what an earlier start of this run had stored
    // (its workspace state: Don't Ask Again was forgotten at the next start when the run's first start had made the template, run 50408482202)
    const startedMarker = join(work, 'profile', '.shinobi-started');
    // not the logs of the run that made the template: waitForCSharp read an old C# log as this run's (check-refactorings-chinese.mjs)
    if (warm && !existsSync(startedMarker)) cpSync(template, join(work, 'profile'), { recursive: true, filter: src => src !== join(template, 'logs') && src !== join(template, '.shinobi-started') });
    // Modal questions (Update All / Skip) must be in the page, not native dialogs that Playwright cannot see
    mkdirSync(join(work, 'profile/User'), { recursive: true });
    writeFileSync(startedMarker, '');
    // Context menus, the open/save dialogs and the terminal drawn in the page, where Playwright reaches them
    writeFileSync(join(work, 'profile/User/settings.json'), JSON.stringify({
        'window.dialogStyle': 'custom',
        'window.menuStyle': 'custom',
        'files.simpleDialog.enable': true,
        'terminal.integrated.gpuAcceleration': 'off',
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
    const code = process.env.CODE_EXECUTABLE;
    const app = await electron.launch({
        executablePath: code ?? process.env.ELECTRON_BIN ?? '/usr/lib/electron42/electron',
        args: [
            ...(code ? [] : [process.env.CODE_MAIN ?? '/usr/lib/code/code.mjs']),
            '--disable-gpu', '--no-sandbox', ...(process.env.PW_LOG ? [`--log=${process.env.PW_LOG}`] : []),
            `--user-data-dir=${work}/profile`, `--extensions-dir=${work}/extensions`,
            // extensionPath null: no development copy (the extension installed into the profile, from a .vsix)
            ...(extensionPath ? [`--extensionDevelopmentPath=${extensionPath}`] : []),
            // workspaceTrust: VS Code asks whether to trust the folder (Restricted Mode); folder null: an empty window (or only what args open)
            ...(workspaceTrust ? [] : ['--disable-workspace-trust']), '--new-window', ...args, ...(folder ? [folder] : []),
        ],
        env: {
            ...process.env, WAYLAND_DISPLAY: '',
            // A check with a stand-in of its own keeps it (check-startup-profiles and check-aspire record the URL the browser gets: their
            // xdg-open is in the first PATH folder, check-startup-profiles also sets BROWSER); ours only comes after it (2026-12-21: ours
            // first took their URLs, "the browser gets ..." failed on Linux)
            ...(process.platform === 'linux' ? (() => {
                const first = (process.env.PATH ?? '').split(':')[0];
                const own = process.env.BROWSER ? dirname(process.env.BROWSER) : first && existsSync(join(first, 'xdg-open')) ? first : undefined;
                return own
                    ? { PATH: `${own}:${noBrowser}:${process.env.PATH}` }
                    : { PATH: `${noBrowser}:${process.env.PATH}`, BROWSER: join(noBrowser, 'xdg-open') };
            })() : {}),
            ...env,
        },
        timeout: 60000,
    });
    const win = await app.firstWindow();
    lastWindow = win;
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
        app.once('close', () => { try { cpSync(join(work, 'profile'), template, { recursive: true }); } catch { /* no template then */ } });
    }
    return { app, win };
}

/** Shows the Solution Explorer and returns the frame of its webview. */
export async function openSolutionExplorer(win) {
    // The activity bar item toggles the side bar: click it only when it is not open yet
    const tab = win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])');
    if (!await tab.waitFor({ timeout: 15000 }).then(() => true, () => false)) throw new Error(`the Solution Explorer's activity bar item did not show: ${await windowState(win)}`);
    // A fresh profile of Microsoft's VS Code starts with the side bar hidden while the tab still says expanded: look at the side bar too
    const sideBar = win.locator('.part.sidebar');
    const open = async () => (await tab.getAttribute('aria-expanded')) === 'true' && await sideBar.isVisible();
    if (!await open()) await tab.click();
    for (let i = 0; i < 60; i++) {
        if (i % 10 === 9 && !await open()) await tab.click();
        // Every webview's content frame is a fake.html: the Solution Explorer's is the one with rows. Not the first one: a window that
        // reopens with the NuGet manager's editor can list that one first (check-nuget-advisories.mjs on Windows, run 50408482202)
        let frame;
        for (const f of win.frames().filter(f => f.url().includes('fake.html'))) {
            if (await f.locator('[data-vscode-context]').count().catch(() => 0) > 0) { frame = f; break; }
        }
        if (frame) {
            // The problems hint (DiagnosticsHint) of a row with warnings covers the row below while the mouse rests there: clicks go through it
            // (no check uses the hint itself)
            await frame.addStyleTag({ content: '.diagnostics-hint { pointer-events: none !important; }' }).catch(() => {});
            // PW_NARROW_SIDEBAR=1: the side bar at its narrowest, so the toolbar's buttons are in its `...` menu (solutionToolbar's menu path)
            if (process.env.PW_NARROW_SIDEBAR && await sideBar.isVisible()) await narrowSideBar(win, frame);
            return frame;
        }
        await win.waitForTimeout(500);
    }
    await win.screenshot({ path: join(shotsDir, 'pw-fail.png') });
    throw new Error('the Solution Explorer did not show any rows');
}

/**
 * The Solution Explorer's toolbar (#141): it stays one line, and on a narrow side bar its buttons move into its `...` (More) menu (Windows'
 * Segoe UI is wider: on CI's side bar Show All Files was in the menu, run 51428063327). Every check that uses one of its buttons goes
 * through this, so it works in the row and in the menu. `name` is the button's accessible name (its aria-label), which is also its
 * entry's label in the menu: 'Start Debugging', 'Sync with Active Document', 'Refresh', 'Show All Files', 'Preview Selected Items',
 * 'Collapse All'. `PW_NARROW_SIDEBAR=1` makes openSolutionExplorer narrow the side bar, so a check runs the menu path.
 */
export function solutionToolbar(win, frame) {
    const row = frame.locator('[role=toolbar]');
    // By place, not by name: the names are translated (check-chinese.mjs), and "More" also matched "More ways to start" (Windows CI run
    // 51431289004). The `...` button always stays in the row; Start's arrow is the button with a menu in Start's place
    const more = row.locator('[data-overflow=more] button');
    const startArrow = row.locator('[data-overflow=start] button[aria-haspopup]');
    const menu = frame.locator('[role=menu]');
    const button = name => row.getByRole('button', { name, exact: true });
    const entry = name => menu.getByRole('menuitem', { name, exact: true })
        .or(menu.getByRole('menuitemcheckbox', { name, exact: true })).or(menu.getByRole('menuitemradio', { name, exact: true }));
    const closeMenu = async () => {
        if (!await menu.isVisible().catch(() => false)) return;
        await win.keyboard.press('Escape');
        await menu.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
    };
    const openMore = async () => {
        await closeMenu();
        await more.click({ timeout: 15000 });
        await menu.waitFor({ timeout: 5000 });
    };
    /** 'row' when the button is in the row, else 'menu' (the `...` button, always there, waited for first: the toolbar is drawn) */
    const where = async name => {
        await more.waitFor({ timeout: 15000 });
        return await button(name).isVisible() ? 'row' : 'menu';
    };
    const toolbar = {
        where,
        /** Clicks the button, in the row or in the `...` menu */
        async click(name) {
            if (await where(name) === 'row') return button(name).click({ timeout: 5000 });
            await openMore();
            await entry(name).click({ timeout: 5000 });
        },
        /** A switch's state (Show All Files, Preview Selected Items): 'true' or 'false'; '' when it shows nowhere */
        async pressed(name) {
            if (await where(name).catch(() => '') === 'row') return button(name).getAttribute('aria-pressed', { timeout: 1000 }).then(value => value ?? '', () => '');
            try {
                await openMore();
                return (await entry(name).getAttribute('aria-checked', { timeout: 1000 })) ?? '';
            } catch {
                return '';
            } finally {
                await closeMenu();
            }
        },
        /** The `...` menu's entries (opened and closed again; a check mark as `✓ `) */
        async moreEntries() {
            await openMore();
            try {
                return await menu.locator('[role^=menuitem]').evaluateAll(items => items.map(item => `${item.getAttribute('aria-checked') === 'true' ? '✓ ' : ''}${item.textContent}`));
            } finally {
                await closeMenu();
            }
        },
        /** The names of the buttons in the row (with the dropdowns, Start's arrow and `...`) and of the `...` menu's entries */
        async names() {
            await more.waitFor({ timeout: 15000 });
            const inRow = await row.locator('button[aria-label]').evaluateAll(buttons => buttons.map(b => b.getAttribute('aria-label')));
            return [...inRow, ...(await toolbar.moreEntries()).map(entry => entry.replace(/^✓ /, ''))];
        },
        /** One of the other ways to start (Start Without Debugging, Attach to Process...): Start's arrow, or the `...` menu when Start moved there */
        async start(item) {
            await more.waitFor({ timeout: 15000 });
            if (await startArrow.isVisible()) {
                await closeMenu();
                await startArrow.click({ timeout: 5000 });
                await menu.waitFor({ timeout: 5000 });
            } else {
                await openMore();
            }
            await entry(item).click({ timeout: 5000 });
        },
    };
    return toolbar;
}

/** The side bar's width in px */
export const sideBarWidth = win => win.locator('.part.sidebar').evaluate(element => element.getBoundingClientRect().width);

/** Drags the sash between the side bar and the editor so the side bar's right edge goes to x (within VS Code's limits) */
export async function dragSideBarTo(win, x) {
    const sash = await win.evaluate(() => {
        const right = document.querySelector('.part.sidebar').getBoundingClientRect().right;
        const found = [...document.querySelectorAll('.monaco-sash.vertical')].map(element => element.getBoundingClientRect())
            .find(r => r.height > 100 && Math.abs(r.left + r.width / 2 - right) < 6);
        return found && { x: found.left + found.width / 2, y: found.top + found.height / 2 };
    });
    if (!sash) throw new Error('no sash at the side bar\'s right edge');
    await win.mouse.move(sash.x, sash.y);
    await win.mouse.down();
    await win.mouse.move((sash.x + x) / 2, sash.y, { steps: 5 });
    await win.mouse.move(x, sash.y, { steps: 5 });
    await win.mouse.up();
}

/**
 * The side bar at its narrowest (VS Code stops it at 170 px; dragged much further it snaps closed), and the Solution Explorer's
 * toolbar with its buttons in the `...` menu (Show All Files among them)
 */
export async function narrowSideBar(win, frame) {
    const left = await win.locator('.part.sidebar').evaluate(element => element.getBoundingClientRect().left);
    await dragSideBarTo(win, left + 140);
    const toolbar = solutionToolbar(win, frame);
    for (let i = 0; i < 40; i++) {
        if (await sideBarWidth(win) < 200 && await toolbar.where('Show All Files').catch(() => '') === 'menu') return;
        await win.waitForTimeout(250);
    }
    throw new Error(`the side bar did not narrow so far that Show All Files moved into the toolbar's ... menu (${await sideBarWidth(win)}px)`);
}

const firstLine = error => String(error?.message ?? error).split('\n')[0];

/**
 * What a window shows when an expected part is missing: the windows, the activity bar's items, an open dialog, and a screenshot
 * (each step at most 10 s: a window that does not answer is said as such)
 */
async function windowState(win) {
    const within = (promise, what) => Promise.race([promise, new Promise(resolve => setTimeout(() => resolve(`(${what}: no answer in 10 s)`), 10000))])
        .catch(error => `(${what}: ${firstLine(error)})`);
    const titles = await within(Promise.all(win.context().pages().map(async page => `${page === win ? 'this: ' : ''}${JSON.stringify(await page.title())}`)), 'titles');
    const workbench = await within(win.locator('.monaco-workbench').count(), 'workbench');
    const items = await within(win.locator('.activitybar [role=tab] a').evaluateAll(links => links.map(link => link.getAttribute('aria-label'))), 'activity bar');
    const dialog = await within(win.locator('.monaco-dialog-box, .dialog-shadow').allInnerTexts(), 'dialog');
    const shot = join(shotsDir, `pw-fail-window-${Date.now()}.png`);
    const saved = await within(win.screenshot({ path: shot, timeout: 10000 }).then(() => shot), 'screenshot');
    return `windows ${JSON.stringify(titles)}; .monaco-workbench ${workbench}; activity bar ${JSON.stringify(items)}; dialog ${JSON.stringify(dialog)}; screenshot ${saved}`;
}

/** The rows of the tree as { name, depth }, from the DOM. */
export async function rows(frame) {
    return frame.locator('[data-vscode-context]').evaluateAll(list => list.map(e => ({
        name: e.textContent.trim(),
        depth: Math.round(parseFloat(getComputedStyle(e).paddingLeft) || parseFloat(e.style.paddingLeft) || 0),
        html: e.outerHTML.slice(0, 200),
    })));
}

/** Focus the first row and expand the whole tree with the keyboard: Right, Down for every row. */
export async function expandAll(win, frame, steps = 120) {
    await frame.locator('[data-vscode-context]').first().click();
    for (let i = 0; i < steps; i++) { await win.keyboard.press('ArrowRight'); await win.keyboard.press('ArrowDown'); }
    await win.waitForTimeout(1000);
}

export function check(name, ok, detail = '') {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : ` ${detail}`}`);
    if (!ok) process.exitCode = 1;
}

// The same path, also when one spells the drive letter in lower case (VS Code's Uri.fsPath: c:\...) and the other
// in upper case (node, the shell: C:\...); only the drive letter, the rest must match as it is
export const samePath = (a, b) => typeof a === 'string' && typeof b === 'string'
    && a.replace(/^[a-z]:/i, d => d.toUpperCase()) === b.replace(/^[a-z]:/i, d => d.toUpperCase());

// `dotnet` at the start of a command line in a task terminal: VS Code writes the program it resolved for a
// ProcessExecution('dotnet'), on Windows "C:\Program Files\dotnet\dotnet.EXE" (with a space), on Linux "dotnet"
export const DOTNET_IN_TERMINAL = String.raw`(?:[^\s*][^*\n]*?[\\/])?dotnet(?:\.[Ee][Xx][Ee])?`;

// A name ending in * matches the start of the row's text (a package row carries its version)
export const rowByName = (frame, name) => frame.locator('.tree-node').filter({ has: frame.locator(name.endsWith('*') ? `xpath=.//*[starts-with(normalize-space(.), "${name.slice(0, -1)}")]` : `xpath=.//*[normalize-space(.)="${name}"]`) }).first();

/** The problems hint (DiagnosticsHint) covers the row below its row and stays while the mouse is on it: the mouse goes away until it closes */
export async function closeHint(win, frame) {
    const hint = frame.locator('.diagnostics-hint');
    if (!await hint.isVisible().catch(() => false)) return;
    await mouseOffTree(win, frame);
    await hint.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
}

/** Moves the mouse onto the view's top edge (its toolbar), inside the webview: Playwright's mouse jumping out of the webview never reaches the
 *  webview's process, so the row gets no mouseleave (a real pointer does: tried with xdotool in Xvfb, 2026-11-26) */
export async function mouseOffTree(win, frame) {
    const box = await (await frame.frameElement()).boundingBox();
    if (box) await win.mouse.move(box.x + box.width - 4, box.y + 2, { steps: 5 }); else await win.mouse.move(1, 1);
}

/**
 * Closes a workbench hover the mouse left open: after openSolutionExplorer's click the mouse rests on the activity bar, whose items move
 * while the extensions start, and the hover of the one now under it ("Testing") covers the tree's chevrons next to it (a click on one
 * waited for it, check-nested-projects). The mouse goes to the status bar's middle, in the window's own page (in the tree's frame the
 * hover stays). Not done in openSolutionExplorer for every check: a mouse moved there changed what Ctrl+. listed in check-refactor-forms
 */
export async function closeWorkbenchHover(win) {
    const status = await win.locator('.part.statusbar').boundingBox().catch(() => null);
    if (status) await win.mouse.move(status.x + status.width / 2, status.y + status.height / 2).catch(() => {});
}

/** Expands the rows on a path of names from the top (each name is searched among the visible rows; a collapsed one is opened with Right). */
export async function expandPath(win, frame, names) {
    // The tree can be rebuilt right after a row opened (a project finished loading, a slow machine): then it is opened again
    for (let attempt = 1; ; attempt++) {
        await expandPathOnce(win, frame, names);
        await settle(win, frame, 1000, 10000);
        const closed = [];
        for (const name of names) {
            const icon = rowByName(frame, name).locator('.expand-icon').first();
            if (await icon.evaluate(e => e.style.transform.includes('rotate(0deg)')).catch(() => false)) closed.push(name);
        }
        if (closed.length === 0 || attempt >= 3) return;
    }
}

async function expandPathOnce(win, frame, names) {
    for (const name of names) {
        const row = rowByName(frame, name);
        await row.waitFor({ timeout: 30000 });
        // A row that is open already is left alone (a click on a selected row can toggle it)
        const collapsed = () => row.locator('.expand-icon').first().evaluate(e => e.style.transform.includes('rotate(0deg)')).catch(() => false);
        if (!await collapsed()) continue;
        // The tree is rebuilt now and then (a setting, a file change): a click on a row that went away is tried again
        for (let attempt = 1; ; attempt++) {
            await closeHint(win, frame);
            try { await row.click({ timeout: 4000 }); break; } catch (e) { if (attempt >= 5) throw e; await win.waitForTimeout(1000); }
        }
        // The mouse left on a row with problems opens its hint (DiagnosticsHint) after 0.3 s, over the row below
        await mouseOffTree(win, frame);
        if (await collapsed()) { await win.keyboard.press('ArrowRight'); await win.waitForTimeout(600); }
        // A file with nested files opens in an editor on a click, which takes the keys: its chevron opens it
        if (await collapsed()) { await row.locator('.expand-icon').first().click(); await win.waitForTimeout(600); }
    }
}

/** { depth, expandable } of the visible row with this name, or null. */
export async function rowInfo(frame, name) {
    const row = rowByName(frame, name);
    if (await row.count() === 0) return null;
    // The row can go between the count and the evaluate (the tree is rebuilt after a file change): that is no row, not a 30 s wait
    // for one (check-exclude-include.mjs on windows-latest in run 50151694687, while it waited for A.cs to leave the tree)
    return row.evaluate(e => ({
        depth: parseFloat(getComputedStyle(e).paddingLeft) || 0,
        expandable: (e.querySelector('.expand-icon')?.style.visibility ?? '') !== 'hidden' && !!e.querySelector('.expand-icon'),
    }), undefined, { timeout: 2000 }).catch(() => null);
}

/** Waits until the rows have not changed for a while (the tree is rebuilt after a setting or a file change). */
export async function settle(win, frame, quietMs = 2000, timeout = 30000) {
    const snap = () => frame.locator('.tree-node').allTextContents().then(t => t.join('|'), () => '');
    let last = await snap(), since = Date.now();
    const end = Date.now() + timeout;
    while (Date.now() < end) {
        await win.waitForTimeout(300);
        const now = await snap();
        if (now !== last) { last = now; since = Date.now(); } else if (Date.now() - since >= quietMs) return;
    }
}

/** Closes and opens a row again (its children are read anew). */
export async function reopen(win, frame, name) {
    const row = rowByName(frame, name);
    await row.click();
    await win.keyboard.press('ArrowLeft'); await win.waitForTimeout(400);
    await win.keyboard.press('ArrowRight'); await win.waitForTimeout(800);
}

/** Installs an extension (ID or .vsix) into the test profile (its own extensions and user data folders, never the user's) with the CLI of the
 *  VS Code under test: CODE_EXECUTABLE (CI, Microsoft's VS Code: the Marketplace) or Code - OSS (Open VSX). Call before launch(). */
export async function installExtension({ work }, extension) {
    const target = ['--install-extension', extension, '--extensions-dir', join(work, 'extensions'), `--user-data-dir=${join(work, 'profile')}`];
    // No VSCODE_* of the shell this runs in: VSCODE_IPC_HOOK_CLI would hand the command to the editor that owns that terminal
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^VSCODE_|^ELECTRON_RUN_AS_NODE$/.test(k)));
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

/** A text of the extension host or a webview in Chinese, by its English key in l10n/bundle.l10n.zh-cn.json, with {0}... filled in
 *  (throws when the bundle has no Chinese text for it, so a check never compares English with English) */
export function zh(key, ...args) {
    const bundle = JSON.parse(readFileSync(join(repo, 'l10n/bundle.l10n.zh-cn.json'), 'utf8'));
    if (!bundle[key] || bundle[key] === key) throw new Error(`bundle.l10n.zh-cn.json has no Chinese text for "${key}"`);
    return bundle[key].replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)]));
}

/** Makes the test profile start VS Code in Chinese: installs the language pack MS-CEINTL.vscode-language-pack-zh-hans into the run's
 *  extensions folder (never the user's) and starts VS Code once, which writes languagepacks.json into the profile (the CLI that installs
 *  the pack does not; without it `--locale=zh-cn` stays English). Returns the arguments for launch(): `launch(ws, { args: await chinese(ws) })`.
 *  `options` are launch()'s of the later starts: with { csharp } the C# extension is linked before the pack is installed, since VS Code
 *  registers the folder's extensions in its extensions.json then and drops a link made later (the Solution Explorer then said the C#
 *  extension was missing) */
export async function chinese(ws, options = {}) {
    if (options.csharp) linkCSharp(ws, options.csharp);
    await installExtension(ws, 'MS-CEINTL.vscode-language-pack-zh-hans');
    // the profile template that launch copies must not bring one that names the language pack of an earlier run's folder
    const languagePacks = join(ws.work, 'profile', 'languagepacks.json');
    const templatePacks = join(template, 'languagepacks.json');
    rmSync(templatePacks, { force: true });
    const first = await launch(ws, { csharp: options.csharp ?? false, args: ['--locale=zh-cn'] });
    for (let i = 0; i < 120 && !existsSync(languagePacks); i++) await first.win.waitForTimeout(250);
    await first.app.close();
    rmSync(templatePacks, { force: true });
    if (!existsSync(languagePacks) || !readFileSync(languagePacks, 'utf8').includes('"zh-cn"')) throw new Error('the language pack is not registered in the profile (no zh-cn in languagepacks.json)');
    return ['--locale=zh-cn'];
}

/**
 * The shared cache of the framework packs the installed SDKs lack (a package cache of the checks, never the user's): an SDK whose dotnet root has
 * no packs/Microsoft.AspNetCore.App.Ref/<version> (Arch's .NET 11 SDK carries only 11's; other installs miss others) restores the pack as a NuGet
 * package, for web projects and, as a transitive framework reference, for every net8.0/net10.0 project. A check whose nuget.config lists only its
 * local feed then fails to restore ("Unable to find package Microsoft.AspNetCore.App.Ref") unless the package cache already has it. Filled from
 * nuget.org once (later runs restore nothing), on Linux under /var/tmp (/tmp is RAM); PW_REF_PACKS names another folder.
 */
export const refPacksCache = process.env.PW_REF_PACKS
    ?? (process.platform === 'linux' && existsSync('/var/tmp') ? '/var/tmp/shinobi-pw-ref-packs' : join(tempRoot, 'shinobi-pw-ref-packs'));
/** The frameworks of the checks' projects whose packs the cache gets */
const refPackFrameworks = ['net8.0', 'net10.0'];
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
    writeFileSync(join(probe, 'app', 'App.csproj'), `<Project Sdk="Microsoft.NET.Sdk.Web"><PropertyGroup><TargetFrameworks>${refPackFrameworks.join(';')}</TargetFrameworks></PropertyGroup></Project>\n`);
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
 *  The package cache starts with the framework packs the SDKs lack (seedRefPacks), so a check with only a local feed restores offline. */
export function isolateHome(ws) {
    const home = join(ws.work, 'home');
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

/** Runs a shell command in the workspace folder, without blocking (a feed served by this process keeps answering) (with the isolated HOME when isolateHome was called); returns the output, also of a failing command. */
export async function sh(ws, command) {
    try { return (await promisify(exec)(command, { cwd: ws.folder, encoding: 'utf8', env: process.env })).stdout; } catch (e) { return `${e.stdout ?? ''}${e.stderr ?? ''}`; }
}

/** The frame (webview) whose text matches, waiting for it. */
export async function findFrame(win, pattern, seconds = 60) {
    for (let i = 0; i < seconds * 2; i++) {
        for (const f of win.frames()) {
            if (!f.url().includes('fake.html')) continue; // the webviews' content frames, not the workbench
            const text = await f.locator('body').innerText({ timeout: 1000 }).catch(() => '');
            if (pattern.test(text)) return f;
        }
        await win.waitForTimeout(500);
    }
    return undefined;
}

/** Opens the NuGet manager for the solution (palette) and returns its frame once the tabs are there. */
export async function openNuGetManager(win) {
    // runCommand waits for the palette before typing and runs the row of this title: typed blind into a window that had just opened, the
    // text went in while the palette opened and Enter ran Configuration Manager (check-nuget-advisories.mjs, a new window, 2026-12-19)
    await runCommand(win, '.NET: Open NuGet Package Manager for Solution');
    return findFrame(win, /Browse\s+Installed\s+Updates/);
}

/**
 * A minimal NuGet V3 feed over a folder of Id.Version.nupkg files (search, registration, flat container); read per request, so a package packed later shows up.
 * A file's version may carry build metadata (`X.16.0.0+build.nupkg`, renamed after `dotnet pack`): the feed lists it with it and serves it without, as NuGet asks.
 * Options: `authorize(req)` false answers 401 (a feed that needs a token); `description(id)` the package's description; `nugetOrg: true` behaves as nuget.org does
 * for SemVer 2 versions (dotted prerelease labels, build metadata): search leaves them out without `semVerLevel=2.0.0`, the unversioned registration leaves them out,
 * the `RegistrationsBaseUrl/3.6.0` one has them and is gzipped. `packageTypes` (id -> type, e.g. `{ 'demo-tool': 'DotnetTool' }`; others are `Dependency`):
 * a search with `packageType=` lists only the packages of that type, as nuget.org does. `origin(port)`: the start of its addresses (default
 * `http://127.0.0.1:<port>`; a name only a proxy of the check knows makes every request go through that proxy, an https address one in front
 * of it; the server still listens on 127.0.0.1). Every request is kept in `requests` ({ path, authorization, agent: the User-Agent }). Returns { url, port (where it listens), requests, close }.
 */
export async function startFeed(dir, { authorize, description = id => `${id} from the private feed`, authors = () => 'Me', nugetOrg = false, packageTypes = {}, origin = port => `http://127.0.0.1:${port}` } = {}) {
    const { createServer } = await import('node:http');
    const { gzipSync } = await import('node:zlib');
    const { readdirSync: ls, readFileSync: read } = await import('node:fs');
    const normal = version => version.replace(/\+.*$/, '').toLowerCase();
    const semVer2 = version => /\+/.test(version) || /-[^+]*\./.test(version);
    const packages = () => ls(dir).map(f => /^(.+?)\.(\d+(?:\.\d+){2,3}(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)\.nupkg$/.exec(f)).filter(Boolean).map(m => ({ id: m[1], version: m[2], file: join(dir, m[0]) }));
    const versions = (id, all = true) => packages().filter(p => p.id.toLowerCase() === id.toLowerCase() && (all || !semVer2(p.version))).map(p => p.version).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const requests = [];
    const server = createServer((req, res) => {
        const url = new URL(req.url, 'http://x');
        requests.push({ path: url.pathname + url.search, authorization: req.headers.authorization, agent: req.headers['user-agent'] });
        if (authorize && !authorize(req)) { res.statusCode = 401; res.setHeader('www-authenticate', 'Basic realm="feed"'); return res.end(); }
        const base = origin(server.address().port);
        const json = (body, gzip = false) => {
            res.setHeader('content-type', 'application/json; charset=utf-8');
            if (!gzip) return res.end(JSON.stringify(body));
            res.setHeader('content-encoding', 'gzip');
            res.end(gzipSync(Buffer.from(JSON.stringify(body))));
        };
        let m;
        if (url.pathname === '/v3/index.json') {
            return json({ version: '3.0.0', resources: [
                { '@id': `${base}/search`, '@type': 'SearchQueryService' },
                ...(nugetOrg ? [{ '@id': `${base}/reg1/`, '@type': 'RegistrationsBaseUrl' }] : []),
                { '@id': `${base}/reg/`, '@type': 'RegistrationsBaseUrl/3.6.0' },
                { '@id': `${base}/flat/`, '@type': 'PackageBaseAddress/3.0.0' },
            ] });
        }
        if (url.pathname === '/search') {
            const q = (url.searchParams.get('q') ?? '').toLowerCase();
            const all = !nugetOrg || url.searchParams.get('semVerLevel') === '2.0.0';
            // `packageType=DotnetTool` as nuget.org: only the packages of that type (packageTypes: id -> type, else Dependency)
            const type = url.searchParams.get('packageType')?.toLowerCase();
            const typeOf = id => (Object.entries(packageTypes).find(([key]) => key.toLowerCase() === id.toLowerCase())?.[1] ?? 'Dependency').toLowerCase();
            const ids = [...new Set(packages().map(p => p.id))].filter(id => id.toLowerCase().includes(q) && versions(id, all).length && (!type || typeOf(id) === type));
            return json({ totalHits: ids.length, data: ids.map(id => { const v = versions(id, all); return { id, version: v.at(-1), description: description(id), authors: [authors(id)], versions: v.map(version => ({ version })), totalDownloads: 1, verified: false }; }) });
        }
        if ((m = /^\/(reg1?)\/([^/]+)\/index\.json$/.exec(url.pathname))) {
            const v = versions(m[2], m[1] === 'reg');
            if (!v.length) { res.statusCode = 404; return res.end(); }
            const id = packages().find(p => p.id.toLowerCase() === m[2].toLowerCase()).id;
            return json({ count: 1, items: [{ '@id': `${base}/${m[1]}/${m[2]}/page`, count: v.length, lower: v[0], upper: v.at(-1), items: v.map(version => ({
                '@type': 'Package', catalogEntry: { '@type': ['PackageDetails'], id, version, authors: authors(id), description: description(id), listed: true }, packageContent: `${base}/flat/${m[2]}/${normal(version)}/${m[2]}.${normal(version)}.nupkg` })) }] }, nugetOrg && m[1] === 'reg');
        }
        if ((m = /^\/flat\/([^/]+)\/index\.json$/.exec(url.pathname))) return json({ versions: versions(m[1]).map(normal) });
        if ((m = /^\/flat\/([^/]+)\/([^/]+)\/.+\.nupkg$/.exec(url.pathname))) {
            const p = packages().find(x => x.id.toLowerCase() === m[1].toLowerCase() && normal(x.version) === m[2].toLowerCase());
            if (p) { res.setHeader('content-type', 'application/octet-stream'); return res.end(read(p.file)); }
        }
        res.statusCode = 404; res.end();
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    return { url: `${origin(server.address().port)}/v3/index.json`, port: server.address().port, requests, close: () => { server.closeAllConnections?.(); server.close(); } };
}


/** Right-clicks the row and picks the menu item; `path` are the labels from the menu down through its submenus. */
export async function contextMenu(win, frame, name, path) {
    await contextMenuOn(win, rowByName(frame, name), path);
}

/** Picks an item of the open context menu (labels down through submenus) */
export async function pickMenu(win, path) {
    try {
        await pickMenuItems(win, path);
    } catch (e) {
        // A menu left open would catch the next clicks
        for (let i = 0; i < path.length + 1; i++) await win.keyboard.press('Escape');
        throw e;
    }
}

async function pickMenuItems(win, path) {
    for (const [i, label] of path.entries()) {
        const item = win.locator('.context-view .monaco-menu:visible .action-item').filter({ has: win.locator('.action-label', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).last();
        await item.waitFor({ timeout: 8000 });
        // A menu ignores a click that comes right after it opened (the mouse-up of the right-click)
        await win.waitForTimeout(600);
        await item.hover({ timeout: 8000 });
        await win.waitForTimeout(i < path.length - 1 ? 600 : 200);
        if (i < path.length - 1) {
            // A submenu: until it is open, as menuLabels does (a hover alone left Entity Framework's closed, locally and on Windows CI run
            // 50932481970): off the item and back, then the right arrow
            const menus = win.locator('.context-view .monaco-menu:visible');
            for (let attempt = 0; attempt < 3 && await menus.count() < i + 2; attempt++) {
                const box = await item.boundingBox();
                if (box) await win.mouse.move(box.x + box.width / 2, box.y + box.height * 2, { steps: 3 });
                await win.waitForTimeout(300);
                await item.hover();
                await win.keyboard.press('ArrowRight');
                for (let j = 0; j < 20 && await menus.count() < i + 2; j++) await win.waitForTimeout(150);
            }
        }
        if (i === path.length - 1) {
            const box = await item.boundingBox();
            await win.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        }
    }
}

/**
 * Right-clicks the row until its context menu shows. On the Linux CI runner a right-click now and then selected the row and opened
 * no menu (runs 51129189356: Shop.Data in check-ef-reverse-engineer, Catalog in check-service-reference-config): the right-click
 * again, not a longer wait
 */
export async function openContextMenu(win, row) {
    const menu = win.locator('.context-view .monaco-menu:visible').first();
    for (let attempt = 1; ; attempt++) {
        await row.click({ button: 'right' });
        try {
            await menu.waitFor({ timeout: 5000 });
            return;
        } catch (e) {
            if (attempt >= 3) throw e;
            await win.keyboard.press('Escape');
        }
    }
}

/** The labels of the row's context menu (separators left out); the menu is closed again */
export async function menuLabels(win, frame, name, submenu) {
    await openContextMenu(win, rowByName(frame, name));
    const menus = win.locator('.context-view .monaco-menu:visible');
    if (submenu) {
        // The label exactly, the last match as pickMenu takes it (Windows CI: the first one never opened Shop.Worker's Add), and until
        // the submenu is open: on Windows (CI run 50684251520) the labels were read from the menu before the submenu showed
        const exact = new RegExp(`^${submenu.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
        const item = win.locator('.context-view .monaco-menu:visible .action-item').filter({ has: win.locator('.action-label', { hasText: exact }) }).last();
        // As pickMenu: a menu ignores what comes right after it opened (the mouse-up of the right-click); on Windows CI the menu of
        // Shop.Worker opened over the mouse (shifted up into the 1024x720 window) and the hover at once opened no submenu
        await win.waitForTimeout(600);
        for (let i = 0; i < 3 && await menus.count() < 2; i++) {
            if (i > 0) {
                // A hover on the same spot moves nothing: off the item first, then back
                const box = await item.boundingBox();
                if (box) await win.mouse.move(box.x + box.width / 2, box.y + box.height * 2, { steps: 3 });
                await win.waitForTimeout(300);
            }
            await item.hover();
            if (i > 0) await win.keyboard.press('ArrowRight');
            for (let j = 0; j < 20 && await menus.count() < 2; j++) await win.waitForTimeout(150);
        }
        await win.waitForTimeout(300);
    }
    const labels = (await menus.last().locator('.action-label').allTextContents()).map(t => t.trim()).filter(Boolean);
    await win.keyboard.press('Escape');
    if (submenu) await win.keyboard.press('Escape');
    await win.waitForTimeout(300);
    return labels;
}

/** Closes the active editor with its tab's close button. Not Ctrl+W: pressed while the focus is in a webview (a form, the NuGet manager),
 *  the webview went away between key down and key up and Playwright's keyboard.press never returned (CI run 50547029995, 2026-12-19) */
export async function closeActiveEditor(win) {
    // Microsoft's VS Code 1.151 opens some editors (Running Extensions) as a modal overlay without a tab in the editor area: its own
    // close button is the last action of its header (CI run 50665457006, check-activation)
    const modal = win.locator('.modal-editor-part').first();
    if (await modal.isVisible().catch(() => false)) {
        await modal.locator('.modal-editor-header .action-label.codicon-close, .modal-editor-header .codicon-close').last().click();
        await modal.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
        await win.waitForTimeout(300);
        return;
    }
    const tab = win.locator('.editor-group-container.active .tabs-container .tab.active').first();
    if (!await tab.count()) return;
    await tab.hover();
    await tab.locator('.tab-actions .action-label').first().click();
    await win.waitForTimeout(300);
}

/** Runs a command from the palette by its title (typed, then the first match) */
export async function runCommand(win, title) {
    await win.keyboard.press('Control+Shift+p');
    await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
    // The mouse off the palette: resting on a row, it shows that row's hover, which covers the row below and takes the click
    await win.mouse.move(1, 1);
    await win.keyboard.type(title);
    await win.waitForTimeout(900);
    // Enter runs the focused row: wait until that is the command of this title (Microsoft's VS Code had "Debug: Select and Start Debugging"
    // focused for "Debug: Start Debugging" and opened its picker instead); a title that is no row's whole label keeps the first row
    const focused = win.locator('.quick-input-list .monaco-list-row.focused .label-name').first();
    const label = new RegExp(`^\\s*${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`);
    for (let i = 0; i < 8 && (await focused.textContent({ timeout: 500 }).catch(() => ''))?.trim() !== title; i++) {
        const row = win.locator('.quick-input-list .monaco-list-row').filter({ has: win.locator('.label-name', { hasText: label }) }).first();
        if (await row.count()) { await row.click(); return; }
        await win.waitForTimeout(250);
    }
    await win.keyboard.press('Enter');
}

/** The open quick pick (also input boxes and the simple file dialog), or undefined after the wait */
export async function quickInput(win, seconds = 15) {
    const widget = win.locator('.quick-input-widget');
    for (let i = 0; i < seconds * 4; i++) {
        if (await widget.isVisible().catch(() => false)) return widget;
        await win.waitForTimeout(250);
    }
    return undefined;
}

/** The rows the open quick pick shows (label with description) */
export async function quickItems(win) {
    const widget = await quickInput(win);
    if (!widget) return [];
    await win.waitForTimeout(300);
    // label, description and detail with spaces between them
    return widget.locator('.quick-input-list .monaco-list-row').evaluateAll(rows => rows.map(row => ['.label-name', '.label-description', '.quick-input-list-label-meta, .quick-input-list-detail']
        .map(selector => row.querySelector(selector)?.textContent?.trim() ?? '').filter(Boolean).join(' ') || row.textContent.trim()));
}

/** Picks the quick pick row whose text ("label description detail", as quickItems gives it) matches, waiting for it; clicked */
export async function pickQuick(win, pattern, seconds = 15) {
    const widget = await quickInput(win, seconds);
    if (!widget) throw new Error(`no quick pick to pick ${pattern}`);
    for (let i = 0; i < seconds * 4; i++) {
        const items = await quickItems(win);
        const index = items.findIndex(item => pattern.test(item));
        if (index >= 0) {
            await widget.locator('.quick-input-list .monaco-list-row').nth(index).click();
            return;
        }
        await win.waitForTimeout(250);
    }
    throw new Error(`no quick pick row matches ${pattern}: ${JSON.stringify(await quickItems(win))}`);
}

/** Types into the open quick input (input box, file dialog) and presses Enter */
export async function answerInput(win, text, seconds = 15) {
    const widget = await quickInput(win, seconds);
    if (!widget) throw new Error(`no input box for ${text}`);
    const box = widget.locator('.quick-input-box input');
    await box.fill(text);
    await win.waitForTimeout(400);
    await box.press('Enter');
}

/** Answers an input box that follows a quick pick: waits until the pick has gone (no rows), or the text goes into the pick */
export async function answerInputBox(win, text, seconds = 15) {
    const rows = win.locator('.quick-input-widget .quick-input-list .monaco-list-row:visible');
    for (let i = 0; i < seconds * 4 && await rows.count() > 0; i++) await win.waitForTimeout(250);
    await answerInput(win, text);
}

/** Waits until the open input box shows a prompt that matches: the next input box reuses the widget, so text typed before it came went
 *  into the one just answered and the next one kept its default value */
export async function waitForInputPrompt(win, pattern, seconds = 15) {
    const widget = win.locator('.quick-input-widget');
    for (let i = 0; i < seconds * 4; i++) {
        if (await widget.isVisible().catch(() => false) && pattern.test(await widget.innerText({ timeout: 1000 }).catch(() => ''))) return true;
        await win.waitForTimeout(250);
    }
    return false;
}

/** Answers the simple open dialog (files.simpleDialog.enable) with a path; waits for the dialog first (its ".." row), or the path goes into
 *  the quick pick before it and the dialog then opens on its folder */
export async function answerFileDialog(win, file, seconds = 15) {
    for (let i = 0; i < seconds * 4 && !(await quickItems(win)).includes('..'); i++) await win.waitForTimeout(250);
    await answerInput(win, file);
}

/** The text of the visible notification toasts */
export async function toasts(win) {
    return (await win.locator('.notification-toast').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
}

/** Waits for a notification whose text matches; returns its locator (or undefined) */
export async function waitForToast(win, pattern, seconds = 30) {
    for (let i = 0; i < seconds * 2; i++) {
        const toast = win.locator('.notification-toast').filter({ hasText: pattern }).first();
        if (await toast.count()) return toast;
        await win.waitForTimeout(500);
    }
    return undefined;
}

/** Closes every notification toast */
export async function clearToasts(win) {
    await win.keyboard.press('Escape');
    for (const close of await win.locator('.notification-toast .codicon-notifications-clear, .notification-toast .codicon-close').all()) await close.click().catch(() => {});
}

/** The open modal dialog (window.dialogStyle custom): its message and a function to press one of its buttons */
export async function modal(win, seconds = 15) {
    const box = win.locator('.monaco-dialog-box');
    for (let i = 0; i < seconds * 4; i++) {
        const shown = await box.isVisible().catch(() => false) ? await box.innerText({ timeout: 1000 }).catch(() => undefined) : undefined;
        if (shown !== undefined) { // undefined: no dialog, or it closed between the two calls (the next round looks again)
            const text = shown.replace(/\s+/g, ' ').trim();
            const buttons = (await box.locator('.dialog-buttons-row .monaco-button').allInnerTexts().catch(() => [])).map(label => label.trim()).filter(Boolean);
            return { text, buttons, press: async label => { await box.getByRole('button', { name: label, exact: true }).click(); await win.waitForTimeout(500); } };
        }
        await win.waitForTimeout(250);
    }
    return undefined;
}

/** The text of the visible terminal (the DOM renderer: terminal.integrated.gpuAcceleration off) */
export async function terminalText(win) {
    return (await win.locator('.terminal-wrapper.active .xterm-rows, .terminal .xterm-rows').allInnerTexts().catch(() => [])).join('\n');
}

/** The titles of the open editor tabs */
export async function editorTabs(win) {
    return (await win.locator('.tabs-container .tab .label-name').allTextContents()).map(t => t.trim());
}

/** Runs a part of a check; an exception counts as a failed check (with its first line) instead of ending the run. PARTS=a,b in the environment runs only the parts whose names contain a or b */
let currentPart;
const partShot = name => join(shotsDir, `pw-fail-${name.replace(/[^\w]+/g, '-')}.png`);

/** The screenshot of the running part's failure while its window is still open: call it before closing a window that a part launched
 *  itself (part's own screenshot comes after that and would find the window gone) */
export async function screenshotFailure(win) {
    if (currentPart) await win.screenshot({ path: partShot(currentPart) }).catch(() => {});
}

export async function part(name, fn) {
    // PARTS=a,b runs only the parts whose names contain one of them
    if (process.env.PARTS && !process.env.PARTS.split(',').some(wanted => name.includes(wanted))) return;
    currentPart = name;
    rmSync(partShot(name), { force: true }); // one of an earlier run
    try {
        await fn();
    } catch (e) {
        const shot = partShot(name);
        if (!existsSync(shot)) await lastWindow?.screenshot({ path: shot }).catch(() => {});
        check(`${name}: ran through`, false, `${String(e?.message ?? e).split('\n')[0]} (screenshot ${shot})`);
    } finally {
        currentPart = undefined;
    }
}

/** Makes the Contoso sample a .sln with the solution folders src (Shop.*) and tests (the test projects) instead of the .slnx */
export async function toSln(ws) {
    rmSync(join(ws.folder, 'Contoso.slnx'));
    writeSln(ws, 'Contoso.sln', {
        src: ['src/Shop.Api/Shop.Api.csproj', 'src/Shop.Core/Shop.Core.csproj', 'src/Shop.Generators/Shop.Generators.csproj', 'src/Shop.Storefront/Shop.Storefront.csproj', 'src/Shop.Web/Shop.Web.csproj', 'src/Shop.Worker/Shop.Worker.csproj'],
        tests: ['tests/Shop.Core.Tests/Shop.Core.Tests.csproj', 'tests/Shop.Core.NUnitTests/Shop.Core.NUnitTests.csproj', 'tests/Shop.Core.XUnit2Tests/Shop.Core.XUnit2Tests.csproj'],
    });
}

/**
 * Writes a .sln as `dotnet new sln` and `dotnet sln add` make it (Debug and Release, Any CPU), with fixed GUIDs: `folders` maps a solution
 * folder ('' for the root) to its projects. Not `dotnet sln add` itself: on the CI runners (SDK 10.0.404) it also adds the referenced
 * projects and then refuses the next one as a duplicate, leaving the file without projects.
 */
export function writeSln(ws, file, folders) {
    const guid = n => `{${n.toString(16).padStart(8, '0').toUpperCase()}-0000-4000-8000-000000000000}`;
    let n = 1;
    const lines = ['', 'Microsoft Visual Studio Solution File, Format Version 12.00', '# Visual Studio Version 17', 'VisualStudioVersion = 17.0.31903.59', 'MinimumVisualStudioVersion = 10.0.40219.1'];
    const projects = [];
    const nested = [];
    for (const [folder, paths] of Object.entries(folders)) {
        const folderGuid = folder ? guid(n++) : undefined;
        if (folder) lines.push(`Project("{2150E333-8FDC-42A3-9474-1A3956D46DE8}") = "${folder}", "${folder}", "${folderGuid}"`, 'EndProject');
        for (const project of paths) {
            const projectGuid = guid(n++);
            const name = project.split('/').pop().replace(/\.\w+proj$/, '');
            lines.push(`Project("{FAE04EC0-301F-11D3-BF4B-00C04F79EFBC}") = "${name}", "${project.split('/').join('\\')}", "${projectGuid}"`, 'EndProject');
            projects.push(projectGuid);
            if (folderGuid) nested.push(`\t\t${projectGuid} = ${folderGuid}`);
        }
    }
    lines.push('Global', '\tGlobalSection(SolutionConfigurationPlatforms) = preSolution', '\t\tDebug|Any CPU = Debug|Any CPU', '\t\tRelease|Any CPU = Release|Any CPU', '\tEndGlobalSection',
        '\tGlobalSection(ProjectConfigurationPlatforms) = postSolution',
        ...projects.flatMap(g => ['Debug', 'Release'].flatMap(c => [`\t\t${g}.${c}|Any CPU.ActiveCfg = ${c}|Any CPU`, `\t\t${g}.${c}|Any CPU.Build.0 = ${c}|Any CPU`])),
        '\tEndGlobalSection', '\tGlobalSection(SolutionProperties) = preSolution', '\t\tHideSolutionNode = FALSE', '\tEndGlobalSection',
        ...(nested.length ? ['\tGlobalSection(NestedProjects) = preSolution', ...nested, '\tEndGlobalSection'] : []),
        'EndGlobal', '');
    writeFileSync(join(ws.folder, file), lines.join('\r\n'));
}

/** Starts a rename in the tree (the row's Rename menu item), types the name and presses Enter */
export async function renameRow(win, frame, name, newName) {
    await contextMenu(win, frame, name, ['Rename']);
    const input = frame.locator('input[type="text"]').first();
    await input.waitFor({ timeout: 8000 });
    await input.fill(newName);
    await input.press('Enter');
    await win.waitForTimeout(1500);
}

/** The rows with this name, in tree order, each with its indentation (to tell apart rows of the same name) */
export async function rowsNamed(frame, name) {
    const all = frame.locator('.tree-node').filter({ has: frame.locator(`xpath=.//*[normalize-space(.)="${name}"]`) });
    // read in one go: a row that goes away between counting and reading (the tree is rebuilt) made the read wait 30 s and fail
    const depths = await all.evaluateAll(rows => rows.map(e => parseFloat(getComputedStyle(e).paddingLeft) || 0));
    return depths.map((depth, i) => ({ locator: all.nth(i), depth }));
}

/** Right-clicks the given row (a locator) and picks the menu item */
export async function contextMenuOn(win, row, path) {
    // A menu that closed or moved between opening and the click (an editor taking the focus, a slow machine) is opened once more
    for (let attempt = 1; ; attempt++) {
        await openContextMenu(win, row);
        try {
            await pickMenu(win, path);
            return;
        } catch (e) {
            if (attempt >= 2) throw e;
            await win.waitForTimeout(1000);
        }
    }
}

/** Copy of `src/__fixtures__/<name>` in /tmp (without its obj folders, whose paths point into the repository) with workspace settings and extra files */
export function prepareFixture(name, settings = {}, files = {}) {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const folder = join(work, name.split('/').pop());
    cpSync(join(repo, 'src/__fixtures__', name), folder, { recursive: true });
    const dropObj = dir => { for (const entry of readdirSync(dir)) { const full = join(dir, entry); if (statSync(full).isDirectory()) { if (entry === 'obj' || entry === 'bin') rmSync(full, { recursive: true, force: true }); else dropObj(full); } } };
    dropObj(folder);
    mkdirSync(join(folder, '.vscode'), { recursive: true });
    writeFileSync(join(folder, '.vscode/settings.json'), JSON.stringify(settings, null, 2));
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(join(folder, path, '..'), { recursive: true });
        writeFileSync(join(folder, path), text);
    }
    return { work, folder };
}

/** A local HTTP server: `handler(req, res)`; returns { url (no trailing slash), close } */
export async function startServer(handler) {
    const { createServer } = await import('node:http');
    const server = createServer(handler);
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections?.(); server.close(); } };
}

/**
 * Starts `dotnet <args>` in `cwd` (with `env` added), asks `url` once a second until it answers (two minutes at most), stops the app; its
 * answer and output. Node only: also on Windows, where `exec` has no bash, curl or pkill
 */
export async function runAndFetch(cwd, args, url, env = {}) {
    const app = spawn('dotnet', args, { cwd, env: { ...process.env, ...env }, detached: process.platform !== 'win32' });
    let log = '';
    app.stdout.on('data', d => { log += d; });
    app.stderr.on('data', d => { log += d; });
    let answer = '';
    for (let i = 0; i < 120 && !answer; i++) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        answer = await fetch(url).then(r => r.text(), () => '');
    }
    // The whole process tree: dotnet run starts the app as a child
    if (process.platform === 'win32') spawn('taskkill', ['/pid', String(app.pid), '/T', '/F']);
    else try { process.kill(-app.pid); } catch { app.kill(); }
    return { answer, log };
}

/**
 * Records the tree's drag events in its frame: every `dragstart`, and for every `dragover` the row under the mouse (its `.node-name`) and the
 * effect the tree gave it. The listener is on `document` in the bubbling phase, so it runs after the row's handler: a row that refuses the drop
 * does not call preventDefault, which is what makes the pointer "not allowed", so that is recorded as `none` (Chromium's dropEffect at that
 * point is still its default). The pointer the OS draws from the effect is not ours.
 */
export async function recordDragEvents(frame) {
    await frame.evaluate(() => {
        if (window.__drag) return;
        window.__drag = { over: [], starts: 0, started: [] };
        // #185: the tree's own drag log (SolutionTree.tsx) and, captured before the tree sees them, the page's mouse and drag events
        window.__shinobiDragLog = [];
        const rowName = t => (t instanceof Element ? t.closest('.tree-node')?.querySelector('.node-name')?.textContent.trim() : undefined) ?? String(t?.nodeName ?? t);
        for (const type of ['mousedown', 'mouseup', 'click', 'dragstart', 'dragenter', 'dragleave', 'drop', 'dragend']) {
            document.addEventListener(type, e => window.__shinobiDragLog.push({ t: Math.round(performance.now()), page: type, row: rowName(e.target),
                ...(e.buttons !== undefined && { buttons: e.buttons }), ...(e.ctrlKey && { ctrl: true }),
                ...(e.dataTransfer && { effect: e.dataTransfer.dropEffect, allowed: e.dataTransfer.effectAllowed }) }), true);
        }
        // the row the drag started on: Chromium takes the element under the press when the mouse has moved far enough, not the one pressed
        document.addEventListener('dragstart', e => {
            window.__drag.starts++;
            window.__drag.started.push((e.target instanceof Element ? e.target.closest('.tree-node') : null)?.querySelector('.node-name')?.textContent.trim());
        });
        document.addEventListener('dragover', e => {
            const row = e.target instanceof Element ? e.target.closest('.tree-node') : null;
            const name = row?.querySelector('.node-name')?.textContent.trim();
            window.__drag.over.push({ name, effect: e.defaultPrevented ? e.dataTransfer.dropEffect : 'none' });
        });
    });
}

/** What `recordDragEvents` saw since the last call (and forgets it): { starts, started: [row names the drags started on], over: [{ name, effect }] } */
export async function takeDragEvents(frame) {
    return frame.evaluate(() => { const taken = { starts: window.__drag.starts, started: window.__drag.started, over: window.__drag.over }; window.__drag = { over: [], starts: 0, started: [] }; return taken; });
}

/**
 * Prints what the page and the tree logged for the last drag (#185: on the Windows runner a drop sometimes never reached the extension),
 * one line, and forgets it; `label` names the drag; `frame`: the tree's frame or a locator in it. dragover is logged by the tree only when its row or effect changes.
 */
export async function printDragLog(frame, label) {
    const entries = await frame.evaluate(() => { const taken = window.__shinobiDragLog; if (taken) window.__shinobiDragLog = []; return taken; }).catch(e => [{ error: String(e) }]);
    if (!entries) return; // recordDragEvents was not called in that frame
    const t0 = entries[0]?.t ?? 0;
    const text = entries.map(({ t, page, event, ...rest }) => `${(t ?? t0) - t0} ${page ? `page:${page}` : `tree:${event}`} ${JSON.stringify(rest)}`).join(' | ');
    console.log(`  (drag log, ${label}: ${text || 'nothing'})`);
}

/**
 * Prints what the page and the tree logged for the last drag (#185: on the Windows runner a drop sometimes never reached the extension),
 * one line, and forgets it; `label` names the drag; `frame`: the tree's frame or a locator in it. dragover is logged by the tree only when its row or effect changes.
 */
export async function printDragLog(frame, label) {
    const entries = await frame.evaluate(() => { const taken = window.__shinobiDragLog; if (taken) window.__shinobiDragLog = []; return taken; }).catch(e => [{ error: String(e) }]);
    if (!entries) return; // recordDragEvents was not called in that frame
    const t0 = entries[0]?.t ?? 0;
    const text = entries.map(({ t, page, event, ...rest }) => `${(t ?? t0) - t0} ${page ? `page:${page}` : `tree:${event}`} ${JSON.stringify(rest)}`).join(' | ');
    console.log(`  (drag log, ${label}: ${text || 'nothing'})`);
}

/** The effects recorded over the row with this name, without repeats in a row (`['move']`, `['none']`) */
export const effectsOver = (events, name) => events.over.filter(e => e.name === name).map(e => e.effect).filter((e, i, all) => i === 0 || all[i - 1] !== e);

/**
 * Presses the mouse on tree row `from` and starts dragging it, then brings row `to` into view; resolves to the centre of `to`, where the
 * caller moves the mouse and lets go. The drag starts (a small move along the row) before anything scrolls: a scroll while the button
 * is down and no drag has started moves another row under the press, and Chromium drags that row instead (Windows CI, 1024x720: an
 * unselected _ViewImports.cshtml moved instead of three selected files; Shop.Web's Dependencies under the press: no drag at all).
 * `to` is scrolled to the middle of the tree, not only into view: a drag that rests near the tree's top or bottom edge makes Chromium
 * scroll the tree, and the drop then lands on another row (#185, Windows CI at 1024x720: S.cs held over Pages at the bottom edge was
 * dropped on Error.cshtml below it, the drop refused, the file did not move).
 */
export async function startRowDrag(win, from, to) {
    const centre = async locator => { const b = await locator.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    const toMiddle = () => to.evaluate(e => e.scrollIntoView({ block: 'center' }));
    await toMiddle();
    await from.scrollIntoViewIfNeeded();
    const a = await centre(from);
    await win.mouse.move(a.x, a.y, { steps: 3 });
    await win.mouse.down();
    await win.mouse.move(a.x + 12, a.y, { steps: 4 });
    await toMiddle();
    return centre(to);
}

/**
 * Drags one row onto another with the real mouse (both locators); `atTarget()` runs while the mouse rests on the target, before the drop,
 * `hold` ms more there first; `ctrl` holds Control from the start of the drag (a copy).
 */
export async function dragRow(win, from, to, { hold = 300, ctrl = false, atTarget, settleMs = 2000 } = {}) {
    const b = await startRowDrag(win, from, to);
    if (ctrl) await win.keyboard.down('Control');
    await win.mouse.move(b.x, b.y - 3, { steps: 12 });
    await win.mouse.move(b.x, b.y, { steps: 4 });
    if (hold) await win.waitForTimeout(hold);
    if (atTarget) await atTarget();
    await win.mouse.up();
    if (ctrl) await win.keyboard.up('Control');
    await win.waitForTimeout(settleMs);
    await printDragLog(from, `${await from.textContent().catch(() => '?')} onto ${await to.textContent().catch(() => '?')}`);
}
