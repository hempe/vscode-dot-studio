// docs/manual-testing.md, "Needs other editors": the extension in VSCodium, installed from its .vsix as a user installs it (not as a development
// extension), with the open-source C# extension muhammad-sammy.csharp from Open VSX (Roslyn and the netcoredbg debugger):
// - both install with VSCodium's CLI and are listed;
// - without a C# extension (before muhammad-sammy.csharp is installed) the Solution Explorer opens the sample and the warning offers to
//   install muhammad-sammy.csharp, the one VSCodium can get (not Microsoft's); with it installed and turned off (--disable-extension) the
//   warning says so and offers Show muhammad-sammy.csharp instead (#81); in another VS Code profile without it the warning does not say
//   "turned off" (only the default profile has it) and Show opens its page with Install; installed in that profile too and turned off: "turned off";
// - with it: the Solution Explorer opens the sample, no warning about a missing C# extension and none about OmniSharp and .slnx (the
//   fork's own default server is OmniSharp, the manifest makes Roslyn the default), the NuGet manager opens with the solution's packages,
//   F5 starts Shop.Web under netcoredbg, stops at a breakpoint in Index.cshtml.cs when the page is asked for, continues and Shift+F5 stops it.
//   F5 under netcoredbg starts the app with its launch profile (URL, environment): fixed in 1.3.0, was an expected failure here.
//   The Error List live: after Ctrl+Shift+B it lists CS0168 and CS8602; CS0168 fixed in the open Order.cs leaves without a build and does
//   not come back when the file is saved and closed.
// Needs VSCODIUM_EXECUTABLE (ci-download-vscodium.mjs prints it) and VSIX (npx vsce package --no-dependencies --out <file>); see the README.
// Positron runs it the same way: VSCODIUM_EXECUTABLE from ci-download-positron.mjs (Linux x64).
// Nothing of an installed VSCodium is used: its own user data, extensions and portable folder in the temp folder, no CLI hand-over to a running one.
import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { prepareWorkspace, openSolutionExplorer, openNuGetManager, waitForToast, toasts, goToLine, terminalText, quickInput, pickQuick, runCommand, check, part, screenshotFailure, tempRoot, shotsDir, closeActiveEditor, appFramework } from './lib.mjs';
import { checkEventually } from './expect.mjs';
import { spellKeys } from './keys.mjs';
import { state } from './lib/watchdog.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const exe = process.env.VSCODIUM_EXECUTABLE;
const vsix = process.env.VSIX;
if (!exe || !vsix) {
    console.error('VSCODIUM_EXECUTABLE (node ci-download-vscodium.mjs) and VSIX (npx vsce package --no-dependencies --out <file>) are needed');
    process.exit(1);
}
const windows = process.platform === 'win32';
const work = mkdtempSync(join(tempRoot, 'shinobi-codium-'));
const extensions = join(work, 'extensions');
console.log(`work folder: ${work}`);

// No VSCODE_* of the shell this runs in: VSCODE_IPC_HOOK_CLI would hand the CLI's commands to the editor that owns that terminal.
// VSCODE_PORTABLE keeps argv.json out of the home folder (~/.vscode-oss); in portable mode the user data is <portable>/user-data whatever
// --user-data-dir says, so every start gets a portable folder of its own (--extensions-dir still counts).
const baseEnv = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^VSCODE_|^ELECTRON_RUN_AS_NODE$/.test(k)));
Object.assign(baseEnv, { DBUS_SESSION_BUS_ADDRESS: 'disabled:', WAYLAND_DISPLAY: '' });
const portable = name => { const dir = join(work, name); mkdirSync(join(dir, 'user-data', 'User'), { recursive: true }); return dir; };

// VSCodium's CLI is bin/codium; another Open VSX editor built like it (Positron: bin/positron, see ci-download-positron.mjs) has its own name
const cli = (() => {
    // macOS: the CLI is in the app's Resources (exe: VSCodium.app/Contents/MacOS/...)
    const bin = process.platform === 'darwin' ? join(dirname(exe), '..', 'Resources', 'app', 'bin') : join(dirname(exe), 'bin');
    const name = readdirSync(bin).find(file => windows ? /\.cmd$/.test(file) : !/\./.test(file));
    if (!name) throw new Error(`no CLI in ${bin}`);
    return join(bin, name);
})();
console.log(`editor: ${exe}; CLI: ${cli}`);
const cliPortable = portable('portable-cli');
const codium = (...args) => execFileSync(cli, [...args, '--extensions-dir', extensions, '--user-data-dir', join(cliPortable, 'user-data')],
    { env: { ...baseEnv, VSCODE_PORTABLE: cliPortable }, encoding: 'utf8', shell: windows, stdio: ['ignore', 'pipe', 'inherit'] });

let launches = 0;
/** Starts the downloaded VSCodium on the folder with fresh user data of its own; returns { app, win }. `profile`: { name, install }
 *  opens the window in a VS Code profile of that name, made with the CLI by installing `install` (ids or a .vsix) into it */
async function start(folder, { disable = [], profile: named } = {}) {
    const dir = portable(`portable-${++launches}`);
    const profile = join(dir, 'user-data');
    // Menus, dialogs and the terminal drawn in the page (as lib.mjs's launch does), nothing that updates itself while the check runs
    writeFileSync(join(profile, 'User/settings.json'), JSON.stringify({
        'window.dialogStyle': 'custom',
        'window.menuStyle': 'custom',
        'files.simpleDialog.enable': true,
        'terminal.integrated.gpuAcceleration': 'off',
        'terminal.integrated.stickyScroll.enabled': false,
        'workbench.startupEditor': 'none',
        'extensions.autoUpdate': false,
        'extensions.autoCheckUpdates': false,
        'update.mode': 'none',
    }, null, 2));
    const launchEditor = () => electron.launch({
        executablePath: exe,
        args: [
            '--disable-gpu', '--no-sandbox', '--password-store=basic', ...(process.env.PW_LOG ? [`--log=${process.env.PW_LOG}`] : []),
            `--user-data-dir=${profile}`, `--extensions-dir=${extensions}`,
            ...disable.flatMap(id => ['--disable-extension', id]),
            ...(named ? ['--profile', named.name] : []),
            '--disable-workspace-trust', '--new-window', folder,
        ],
        env: { ...baseEnv, VSCODE_PORTABLE: dir },
        cwd: dir, // the temp folder, not src/test/e2e (see launch() in lib/launch.mjs)
        timeout: 60000,
    });
    if (named) {
        // The CLI installs only into a profile that exists ("Profile 'Other' not found"): a first start with --profile makes it
        const first = await launchEditor();
        await (await first.firstWindow()).locator('.monaco-workbench').waitFor({ timeout: 60000 });
        await first.close();
        for (const extension of named.install) {
            execFileSync(cli, ['--install-extension', extension, '--profile', named.name, '--extensions-dir', extensions, '--user-data-dir', profile],
                { env: { ...baseEnv, VSCODE_PORTABLE: dir }, encoding: 'utf8', shell: windows, stdio: ['ignore', 'pipe', 'inherit'] });
        }
    }
    const app = await launchEditor();
    const win = await app.firstWindow();
    spellKeys(app, win);
    // the watchdog's screenshot when the time budget runs out (lib's launch() sets it; this start is the check's own)
    state.lastWindow = win;
    const close = app.close.bind(app);
    const shot = join(shotsDir, `pw-codium-last-${launches}.png`);
    app.close = async () => {
        if (process.env.PW_SHOTS) await win.screenshot({ path: shot }).catch(() => {});
        const closed = await close();
        // PW_LOG: the window's logs (VSCodium's and every extension's) next to the screenshots, as lib's launch() keeps them
        if (process.env.PW_LOG) { try { cpSync(join(profile, 'logs'), join(shotsDir, `codium-logs-${launches}`), { recursive: true }); } catch { /* none */ } }
        return closed;
    };
    await win.waitForLoadState('domcontentloaded');
    return { app, win };
}

/** The Solution Explorer, once VSCodium has loaded the extensions: lib's 15 s for its activity bar item were too short on the Windows
 *  runner in the window with muhammad-sammy.csharp turned on (run 52580225804: no extension shown yet, ours and the C# one) */
async function openTree(win) {
    const item = win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])');
    const started = Date.now();
    if (await item.waitFor({ timeout: 120000 }).then(() => true, () => false)) {
        const seconds = Math.round((Date.now() - started) / 1000);
        if (seconds > 10) console.log(`      the Solution Explorer's activity bar item showed after ${seconds} s`);
    }
    return openSolutionExplorer(win);
}

/** After a failure: what the window's logs say about extensions (Windows CI run 52580225804: a window with no extension at all, not
 *  even ours in the activity bar), the errors and the lines about scanning, disabling or our extension; and the CLI's list */
function diagnose() {
    const files = [];
    const walk = dir => {
        for (const e of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
            const p = join(dir, e.name);
            if (e.isDirectory()) walk(p); else if (/\.log$/.test(e.name)) files.push(p);
        }
    };
    walk(join(work, `portable-${launches}`));
    for (const file of files) {
        const lines = readFileSync(file, 'utf8').split(/\r?\n/).filter(line => /\[error\]|scann|disabl|shinobi|extension host/i.test(line));
        if (lines.length) console.log(`      ${relative(work, file)}:\n${lines.slice(-25).map(line => `        ${line.slice(0, 300)}`).join('\n')}`);
    }
    try { console.log(`      codium --list-extensions: ${codium('--list-extensions', '--show-versions').replace(/\s+/g, ' ')}`); } catch (e) { console.log(`      codium --list-extensions failed: ${e.message}`); }
}

/** Runs a part with its window; a failure gets a screenshot of that window (lib's part() only knows its own launches) */
async function inWindow(name, folder, options, fn) {
    await part(name, async () => {
        const { app, win } = await start(folder, options);
        try { await fn(win); } catch (e) { await screenshotFailure(win); diagnose(); throw e; } finally { await app.close(); }
    });
}

/** After F5 did not start the app: what the window shows (a dialog, the notifications, the terminal, the Debug Console, the debug
 *  toolbar) and the logs of the window (diagnose) */
async function f5Diagnostics(win, shotName) {
    await win.screenshot({ path: join(shotsDir, shotName) }).catch(() => {});
    const texts = async selector => (await win.locator(selector).allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
    console.log(`      dialog: ${JSON.stringify(await texts('.monaco-dialog-box'))}`);
    console.log(`      notifications: ${JSON.stringify(await toasts(win).catch(() => []))}`);
    console.log(`      debug toolbar: ${await win.locator('.debug-toolbar').isVisible().catch(() => false)}; call stack: ${JSON.stringify((await texts('.debug-call-stack .monaco-list-row')).slice(0, 8))}`);
    console.log(`      terminal tabs: ${JSON.stringify(await texts('.terminal-tabs-entry, .single-terminal-tab'))}`);
    console.log(`      terminal:\n${(await terminalText(win)).split('\n').filter(line => line.trim()).slice(-40).map(line => `        ${line}`).join('\n')}`);
    await runCommand(win, 'Debug: Focus on Debug Console View').catch(() => {});
    await win.waitForTimeout(500);
    console.log(`      debug console: ${JSON.stringify((await texts('.repl .monaco-list-row')).slice(-30))}`);
    diagnose();
}

/** A part inside a window's part, with a screenshot of that window when it fails */
const step = (win, name, fn) => part(name, async () => {
    try { await fn(); } catch (e) { await win.screenshot({ path: join(shotsDir, `pw-fail-codium-${name.replace(/\W+/g, '-')}.png`) }).catch(() => {}); throw e; }
});

/** A check that fails because of a known bug: printed, not failing the run; once it passes it fails, so that it becomes a check again */
function expectedFailure(name, ok, detail = '') {
    if (ok) check(`${name} (marked as a known bug, now passes: make it a check)`, false);
    else console.log(`XFAIL ${name} (known bug) ${detail}`);
}

const csharpPattern = /A C# extension is needed/;

await part('install', async () => {
    codium('--install-extension', vsix);
    const list = codium('--list-extensions', '--show-versions');
    check('the .vsix installs and is listed', /^shinobi\.dotnet-studio@/m.test(list), list);
});

// Before the C# extension is installed: none in the extensions folder (with one installed and turned off the warning offers Show, #81)
await inWindow('without a C# extension', prepareWorkspace({}).folder, {}, async win => {
    const tree = await openTree(win);
    const names = await tree.locator('[data-vscode-context]').allInnerTexts();
    check('the extension activates and the Solution Explorer shows the sample', names.some(n => /Contoso/.test(n)), JSON.stringify(names.slice(0, 5)));
    const toast = await waitForToast(win, csharpPattern, 60);
    check('a warning says a C# extension is needed', !!toast, JSON.stringify(await toasts(win)));
    const buttons = toast ? await toast.locator('.monaco-button').allInnerTexts() : [];
    check('it offers to install muhammad-sammy.csharp (Open VSX), not Microsoft\'s', buttons.some(b => b.trim() === 'Install muhammad-sammy.csharp'), JSON.stringify(buttons));
});

await part('install the C# extension', async () => {
    codium('--install-extension', 'muhammad-sammy.csharp');
    const list = codium('--list-extensions', '--show-versions');
    console.log(list.trim().split('\n').map(l => `  ${l}`).join('\n'));
    check('muhammad-sammy.csharp installs from Open VSX', /^muhammad-sammy\.csharp@/m.test(list), list);
});

// Installed and turned off (here --disable-extension; the Extensions view's Disable is in check-resharper.mjs): not Install, which
// would do nothing (#81), but Show, which opens its page
await inWindow('C# extension turned off', prepareWorkspace({}).folder, { disable: ['muhammad-sammy.csharp'] }, async win => {
    const toast = await waitForToast(win, csharpPattern, 60);
    const text = toast ? (await toast.innerText()).replace(/\s+/g, ' ') : '';
    check('the warning says muhammad-sammy.csharp is installed but turned off', /muhammad-sammy\.csharp is installed but turned off/.test(text), JSON.stringify(await toasts(win)));
    const buttons = toast ? await toast.locator('.monaco-button').allInnerTexts() : [];
    check('it offers Show muhammad-sammy.csharp, not Install', buttons.some(b => b.trim() === 'Show muhammad-sammy.csharp') && !buttons.some(b => /^Install/.test(b.trim())), JSON.stringify(buttons));
});

// Another VS Code profile (nit 19 of the 1.5 review): the extensions folder's list is the default profile's, and VS Code does not tell an
// extension which profile its window uses. The C# extension installed in the default profile only, the window in a profile with this
// extension alone: the warning must not say "turned off" (it is not installed there); Show opens its page, which has Install
const otherProfile = /muhammad-sammy\.csharp is not turned on in this VS Code profile/;
await inWindow('another profile without the C# extension', prepareWorkspace({}).folder, { profile: { name: 'Other', install: [vsix] } }, async win => {
    const toast = await waitForToast(win, csharpPattern, 60);
    const text = toast ? (await toast.innerText()).replace(/\s+/g, ' ') : '';
    check('the warning does not say "installed but turned off"', !!toast && !/turned off/.test(text), JSON.stringify(await toasts(win)));
    check('it says muhammad-sammy.csharp is not turned on in this profile', otherProfile.test(text), text);
    const buttons = toast ? await toast.locator('.monaco-button').allInnerTexts() : [];
    check('it offers Show muhammad-sammy.csharp', buttons.some(b => b.trim() === 'Show muhammad-sammy.csharp'), JSON.stringify(buttons));
    await toast?.getByRole('button', { name: 'Show muhammad-sammy.csharp' }).click();
    const page = win.locator('.extension-editor');
    await checkEventually('its page opens and offers Install (not Enable)',
        async () => (await page.locator('.extension-action:visible').allInnerTexts().catch(() => [])).map(t => t.trim()).filter(Boolean),
        actions => actions.some(a => /^Install/.test(a)) && !actions.some(a => /^Enable/.test(a)), { timeout: 30000 });
});

// Installed in every profile and turned off in this one: "turned off" is known again
await inWindow('another profile with the C# extension turned off', prepareWorkspace({}).folder,
    { profile: { name: 'Other', install: [vsix, 'muhammad-sammy.csharp'] }, disable: ['muhammad-sammy.csharp'] }, async win => {
        const toast = await waitForToast(win, csharpPattern, 60);
        const text = toast ? (await toast.innerText()).replace(/\s+/g, ' ') : '';
        check('the warning says muhammad-sammy.csharp is installed but turned off', /muhammad-sammy\.csharp is installed but turned off/.test(text), JSON.stringify(await toasts(win)));
    });

// Ports of its own for Shop.Web's launch profiles (#153): with the sample's 5184, held by a Shop.Web of another check running at the same time,
// Kestrel failed with "address already in use" (netcoredbg stopped on that exception at app.Run() in Program.cs) and the other app answered
// the request; the check then read "stopped, tab Program.cs" and a request that did not wait
/** A port nothing listens on now */
const freePort = () => new Promise(resolve => {
    const server = createServer().listen(0, 'localhost', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});
const appPort = await freePort();
let appHttpsPort = await freePort();
while (appHttpsPort === appPort) appHttpsPort = await freePort();
const ws = prepareWorkspace({});
const launchSettings = join(ws.folder, 'src/Shop.Web/Properties/launchSettings.json');
const profiles = JSON.parse(readFileSync(launchSettings, 'utf8'));
profiles.profiles.http.applicationUrl = `http://localhost:${appPort}`;
profiles.profiles.https.applicationUrl = `https://localhost:${appHttpsPort};http://localhost:${appPort}`;
writeFileSync(launchSettings, JSON.stringify(profiles, null, 2));
execFileSync('dotnet', ['restore', 'Contoso.slnx'], { cwd: ws.folder, stdio: 'ignore' });
await inWindow('with muhammad-sammy.csharp', ws.folder, {}, async win => {
    const tree = await openTree(win);
    const names = await tree.locator('[data-vscode-context]').allInnerTexts();
    check('the Solution Explorer shows the sample', names.some(n => /Contoso/.test(n)), JSON.stringify(names.slice(0, 5)));

    // The C# extension's log: the Roslyn server loads the solution (OmniSharp could not load the .slnx). Portable mode keeps the logs in
    // <portable>/user-state on Linux and in <portable>/user-data/logs on Windows (CI, VSCodium 1.143): the whole portable folder is searched
    const logFiles = [];
    let csharpFiles = [];
    const csharpLog = () => {
        const out = [];
        logFiles.length = 0;
        csharpFiles = [];
        const walk = dir => {
            let entries = [];
            try { entries = readdirSync(dir, { withFileTypes: true }); } catch (e) { logFiles.push(`${dir}: ${e.code}`); }
            for (const e of entries) {
                const p = join(dir, e.name);
                if (e.isDirectory()) walk(p);
                else if (/\.log$/.test(e.name)) {
                    let text = '';
                    try { text = readFileSync(p, 'utf8'); } catch (err) { logFiles.push(`${p}: ${err.code}`); continue; }
                    logFiles.push(`${p} (${text.length})`);
                    if (/C#.*\.log$/.test(e.name)) { out.push(text); csharpFiles.push(relative(work, p)); }
                }
            }
        };
        walk(join(work, `portable-${launches}`));
        return out.join('\n');
    };
    let loaded = false;
    for (let i = 0; i < 180 && !loaded; i++) { loaded = /Completed \(re\)load of \d+ project/.test(csharpLog()); if (!loaded) await win.waitForTimeout(1000); }
    if (loaded) console.log(`note: the C# logs: ${csharpFiles.join(', ')}`);
    check('the C# extension\'s Roslyn server loads the solution', loaded, `${csharpLog().split('\n').slice(-8).join('\n')}\nlog files: ${logFiles.join('\n')}`);
    const shown = await toasts(win);
    check('no warning about a missing C# extension', !shown.some(t => csharpPattern.test(t)), JSON.stringify(shown));
    check('no warning about OmniSharp and .slnx', !shown.some(t => /OmniSharp cannot load/.test(t)), JSON.stringify(shown));

    await step(win, 'NuGet manager', async () => {
        const manager = await openNuGetManager(win);
        check('the NuGet manager opens', !!manager);
        if (!manager) return;
        await manager.getByRole('tab', { name: 'Installed' }).click();
        let text = '';
        for (let i = 0; i < 60 && !/Microsoft\.Extensions\.Hosting/.test(text); i++) { await win.waitForTimeout(1000); text = await manager.locator('body').innerText({ timeout: 1000 }).catch(() => ''); }
        check('its Installed tab lists the solution\'s packages', /Microsoft\.Extensions\.Hosting/.test(text) && /NUnit/.test(text), text.slice(0, 600));
        await closeActiveEditor(win);
    });

    await step(win, 'Error List live', async () => {
        // The build (Ctrl+Shift+B) lists CS0168 (Order.cs) and CS8602 (PriceCalculator.cs); fixed in the open Order.cs, CS0168 leaves
        // without a build (muhammad-sammy.csharp's live diagnostics replace the build's for the open file)
        const dll = join(ws.folder, `src/Shop.Core/bin/Debug/${tfm}/Shop.Core.dll`);
        await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
        await win.keyboard.press('Control+Shift+b');
        for (let i = 0; i < 120 && !existsSync(dll); i++) await win.waitForTimeout(1000);
        check('Ctrl+Shift+B builds the sample', existsSync(dll));
        await runCommand(win, '.NET: Show Error List');
        let el;
        for (let i = 0; i < 60 && !el; i++) {
            for (const f of win.frames()) if (await f.locator('table tbody tr.row').count().catch(() => 0) > 0) el = f;
            if (!el) await win.waitForTimeout(500);
        }
        if (!el) throw new Error('the Error List shows no rows');
        const codes = async () => (await el.locator('tbody tr.row td:nth-child(2)').allInnerTexts()).sort();
        const waitFor = async (expected, seconds = 60) => {
            for (let i = 0; i < seconds * 2 && JSON.stringify(await codes()) !== JSON.stringify(expected); i++) await win.waitForTimeout(500);
            return codes();
        };
        let listed = await waitFor(['CS0168', 'CS8602'], 90);
        check('after the build: CS0168 and CS8602', JSON.stringify(listed) === '["CS0168","CS8602"]', JSON.stringify(listed));
        await el.locator('tbody tr.row', { hasText: 'CS0168' }).dblclick();
        await win.locator('.tab.active', { hasText: 'Order.cs' }).waitFor({ timeout: 15000 });
        if (!await goToLine(win, 15)) throw new Error('Go to Line did not reach line 15 of Order.cs');
        // Delete Line by its name: its key differs between editors (Positron adds RStudio's keys)
        await runCommand(win, 'Delete Line');
        listed = await waitFor(['CS8602']);
        check('fixed in the open Order.cs: CS0168 leaves without a build, CS8602 (file not open) stays', JSON.stringify(listed) === '["CS8602"]', JSON.stringify(listed));
        await win.keyboard.press('Control+s');
        await win.waitForTimeout(1000);
        await runCommand(win, 'View: Close All Editors');
        await win.waitForTimeout(6000); // deliberate: CS0168 must NOT come back after save and close; it would within this
        listed = await codes();
        check('saved and closed: CS0168 does not come back', JSON.stringify(listed) === '["CS8602"]', JSON.stringify(listed));
    });

    await step(win, 'F5 with netcoredbg', async () => {
        // A breakpoint in IndexModel.OnGet (line 11, its closing brace)
        // Quick Open (the focus can still be in the closed NuGet manager's webview: the title bar's search box opens it too)
        // A click into the empty editor area takes the focus back to the workbench first
        await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
        await win.keyboard.press('Control+p');
        if (!await quickInput(win, 3)) await win.locator('.command-center').first().click({ timeout: 5000 });
        if (!await quickInput(win)) throw new Error('Quick Open did not open');
        await win.keyboard.type('Index.cshtml.cs');
        await pickQuick(win, /^Index\.cshtml\.cs/);
        await win.locator('.tab.active', { hasText: 'Index.cshtml.cs' }).waitFor({ timeout: 15000 });
        if (!await goToLine(win, 11)) throw new Error('Go to Line did not reach line 11 of Index.cshtml.cs');
        await win.keyboard.press('F9');
        await checkEventually('a breakpoint is set', () => win.locator('.codicon-debug-breakpoint').count(), n => n > 0);

        // By the command, not the F5 key: on the Windows runner the key once did nothing at all (no build, no session, no dialog; the
        // editor had the focus, run 53303742597). What is checked here is our Startup entry under netcoredbg, not VSCodium's keys
        await runCommand(win, 'Debug: Start Debugging');
        const toolbar = win.locator('.debug-toolbar');
        // The build (preLaunchTask) and the start under the debugger. The launch profile http says appPort (a free one, see above); without
        // it ASP.NET Core takes :5000. Asked for a static file, which does not reach the breakpoint.
        const probe = port => fetch(`http://localhost:${port}/favicon.ico`, { signal: AbortSignal.timeout(2000) }).then(() => port, () => undefined);
        // A deadline, not a count of rounds (a round is a second plus two probes of up to 2 s each). The start takes 7 to 15 s on the
        // runners; 90 s leave the time to say why within the check's budget (Windows CI run 53180295297: nothing answered in 150 s)
        let port;
        const deadline = Date.now() + 90000;
        while (!port && Date.now() < deadline) { port = await probe(appPort) ?? await probe(5000); if (!port) await win.waitForTimeout(1000); }
        const started = !!port && await toolbar.isVisible();
        if (!started) await f5Diagnostics(win, 'pw-fail-codium-f5-start.png');
        check('F5 starts Shop.Web under netcoredbg (the debug toolbar shows, the app answers)', started, `port ${port}`);
        // Known bug (found by this check, 2026-12-13, not fixed here): the configuration names the launch profile with `launchSettingsProfile`, which only
        // Microsoft's debugger (vsdbg) reads; netcoredbg ignores it, so the profile's applicationUrl, environmentVariables
        // (ASPNETCORE_ENVIRONMENT=Development) and commandLineArgs are lost under muhammad-sammy.csharp (Ctrl+F5 applies them, runWithoutDebugger.ts).
        check(`the app runs with its launch profile http (listens on its port, :${appPort})`, port === appPort, `listens on :${port}`);
        if (!started) return;
        // The request that stays at the breakpoint
        let answered = false;
        const request = fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(120000) }).then(r => r.status, e => String(e)).finally(() => { answered = true; });
        let stopped = false;
        for (let i = 0; i < 60 && !stopped; i++) { await win.waitForTimeout(1000); stopped = await win.locator('.debug-top-stack-frame-line, .debug-top-stack-frame').count() > 0; }
        const tab = await win.locator('.editor-group-container.active .tab.active').first().innerText().catch(() => '');
        // Where it stopped instead (an exception's text, the call stack), for a failure
        const elsewhere = async () => `${(await win.locator('.exception-widget').first().innerText().catch(() => '')).slice(0, 400)}\n` +
            (await win.locator('.debug-call-stack .monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ')).slice(0, 8).join(' | ');
        const atBreakpoint = stopped && /Index\.cshtml\.cs/.test(tab);
        check('netcoredbg stops at the breakpoint in Index.cshtml.cs when the page is asked for', atBreakpoint, `stopped ${stopped}, tab ${tab}${atBreakpoint ? '' : `\n${await elsewhere()}`}`);
        await win.waitForTimeout(2000); // deliberate: the request must NOT be answered while stopped; an answer would come within this
        check('the request waits at the breakpoint', !answered);
        await runCommand(win, 'Debug: Continue');
        check('after Continue the page answers 200', await request === 200, String(await request));
        await win.keyboard.press('Shift+F5');
        let gone = false;
        for (let i = 0; i < 30 && !gone; i++) { await win.waitForTimeout(1000); gone = !await toolbar.isVisible(); }
        check('Shift+F5 stops the debugging', gone);
    });
});
