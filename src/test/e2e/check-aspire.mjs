// .NET Aspire AppHost as the startup project (1.5 item 2; probe: docs/superpowers/plans/2026-12-17-aspire-probe.md on probe/aspire).
// Self-contained: its own HOME and DOTNET_CLI_HOME in the work folder; the Aspire templates (Aspire.ProjectTemplates 17.0.2) are installed
// there and `dotnet new aspire-starter -n AspireShop` makes the solution; the Aspire CLI 17.0.2 is a dotnet tool in the work folder
// (SOLUTION and ASPIRE_CLI, when set, name a starter folder and the folder of an `aspire` command instead). Variants (VARIANT):
//   open-vsx   (default, the one CI runs) the Open VSX C# extension (muhammad-sammy.csharp, csharp: 'open-vsx'): Set as Startup Project writes
//              a coreclr "Startup" whose serverReadyAction waits for the dashboard's login URL; F5 stops at a breakpoint in AppHost.cs and
//              the browser gets the dashboard with its token (not the first "Now listening on"); the services run in debug sessions of
//              their own (our IDE session endpoint, src/services/debug/aspire/ide) and F5 stops at a breakpoint in ApiService; Stop ends
//              everything; Ctrl+F5 the same, the services without the debugger
//   ms-aspire  Microsoft's VS Code (CODE_EXECUTABLE) with Microsoft's C# extension and Microsoft's Aspire extension (from EXT_DIR):
//              "Startup" is the Aspire extension's `aspire` configuration; F5 stops in AppHost.cs and in ApiService (a service the AppHost
//              starts), the dashboard opens with its token; Stop ends everything. Local only (CI does not install the Aspire extension)
//   ms-nocli   Microsoft's VS Code with Microsoft's C# extension only and no Aspire CLI on PATH: Set as Startup Project offers the Aspire CLI
//              as a global .NET tool (closed: nothing installed) and suggests the Aspire extension; F5's failed build offers it again
//   ms-install Microsoft's VS Code with Microsoft's C# extension and the Aspire CLI, without the Aspire extension (Marketplace access needed):
//              Set as Startup Project suggests the Aspire extension; its Install installs it from the Marketplace and "Startup" turns into
//              the `aspire` configuration without a reload. In a second profile of its own (no Aspire extension), Don't Ask Again on the
//              suggestion holds across Developer: Reload Window (Set as Startup Project again suggests nothing). Local only, like ms-aspire
// Windows: the browser checks are skipped (VS Code opens URLs through the Windows shell, which the check cannot watch; Linux has a fake
// xdg-open that logs them); the rest runs. The development certificate is created, not trusted, in the isolated home; nothing here runs
// `aspire run`, whose first run trusts it.
//   unset WAYLAND_DISPLAY; TMPDIR=... HEAVY_TIMEOUT=20m ~/.heavy.sh xvfb-run -n 98 -s '-screen 0 1600x1000x24' node check-aspire.mjs
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFile, execFileSync, execSync } from 'node:child_process';
import { promisify } from 'node:util';
import { request } from 'node:https';
import { delimiter, join } from 'node:path';
import { launch, openSolutionExplorer, settle, check, part, runCommand, rowByName, expandPath, contextMenu, quickItems, pickQuick, quickInput, tempRoot, waitForToast, clearToasts, isolateHome, modal, templateFramework, onBudget } from './lib.mjs';

const VARIANT = process.env.VARIANT ?? 'open-vsx';
const EXT_DIR = process.env.EXT_DIR;
if (VARIANT !== 'open-vsx' && (!EXT_DIR || !process.env.CODE_EXECUTABLE)) throw new Error(`${VARIANT} needs CODE_EXECUTABLE and EXT_DIR`);
const withCli = VARIANT !== 'ms-nocli';
const withAspireExtension = VARIANT === 'ms-aspire';
const windows = process.platform === 'win32';
console.log(`variant: ${VARIANT}`);

const work = mkdtempSync(join(tempRoot, 'aspire-pw-'));
const folder = join(work, 'AspireShop');
const ws = { work, folder };
const home = isolateHome(ws);
process.env.DOTNET_CLI_HOME = home;
process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
process.env.DOTNET_NOLOGO = '1';
// Each command the check waits for synchronously has a limit and says what it runs and how long it took: run synchronously, it keeps
// lib.mjs from answering run-check.mjs's budget, and on the Windows runner the check ran into the job's limit twice without a line
// (runs 51186640461, 51203784118)
const run = (command, cwd = work, timeout = 300000) => {
    const started = Date.now();
    console.log(`      run: ${command}`);
    const output = execSync(command, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: process.env, timeout, windowsHide: true });
    console.log(`      done in ${Math.round((Date.now() - started) / 1000)} s`);
    return output;
};
/** PowerShell (Windows: the process list and the ports, through WMI), with a limit */
const powershell = (command, ms = 60000) => execFileSync('powershell', ['-NoProfile', '-Command', command],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: ms, windowsHide: true });

if (process.env.SOLUTION) {
    cpSync(process.env.SOLUTION, folder, { recursive: true, filter: src => !/[\\/](bin|obj|\.vscode)$/.test(src) });
} else {
    run('dotnet new install Aspire.ProjectTemplates::17.0.2');
    run(`dotnet new aspire-starter -n AspireShop -o "${folder}"${templateFramework()}`);
}
mkdirSync(join(folder, '.vscode'), { recursive: true });
writeFileSync(join(folder, '.vscode/settings.json'), JSON.stringify({ 'shinobi.debug.console': 'internalConsole' }, null, 2));
const solutionFile = readdirSync(folder).find(name => /^AspireShop\.slnx?$/.test(name));
let ASPIRE_CLI = process.env.ASPIRE_CLI;
if (!ASPIRE_CLI) {
    ASPIRE_CLI = join(work, 'aspire-cli');
    run(`dotnet tool install Aspire.Cli --version 17.0.2 --tool-path "${ASPIRE_CLI}"`);
}
// The HTTPS development certificate (Linux: in the isolated home; Windows: the runner's own store, which HOME does not move): the AppHost's
// https profile and the dashboard need one. Linux: created, not trusted. Windows: the C# extension checks it before a launch whose
// applicationUrl is https and shows a modal "Security Warning ... no trusted development certificate was found" that holds the launch
// until answered (CI run 50538612427: F5 never started); Yes would raise Windows' own trust prompt. On a GitHub runner (an administrator)
// the check trusts the certificate in LocalMachine\Root, which raises no prompt, as a developer's machine has it trusted (Visual Studio
// trusts it on install). Elsewhere on Windows the check trusts nothing. Since 1.5.0 the coreclr "Startup" carries "checkForDevCert": false,
// so the modal must not appear there (checked); with the Aspire extension's configuration it is answered with Cancel and named in the output.
// (macOS: the keychain of the check's own HOME, lib/home.mjs: linked on CI; a local Mac has none there, so the check ends here and says why)
if (process.platform === 'darwin' && process.env.GITHUB_ACTIONS !== 'true') {
    console.log('SKIP  macOS outside CI: dotnet dev-certs needs a login keychain, which the check\'s own HOME does not have (lib/home.mjs)');
    process.exit(0);
}
if (process.platform === 'darwin') {
    // macOS runner: with the login keychain linked (lib/home.mjs) dev-certs waited 5 minutes without an answer (run 51607484126), likely
    // the keychain asking to be unlocked; a minute, then the check ends and says so
    try { run('dotnet dev-certs https', work, 60000); } catch (error) {
        console.log(`SKIP  macOS: dotnet dev-certs https did not create the certificate within a minute (${error.code ?? error.status}): the runner's login keychain did not take it; the AppHost's https profile needs it`);
        process.exit(0);
    }
} else run('dotnet dev-certs https');
if (windows && process.env.GITHUB_ACTIONS === 'true') {
    console.log('      trusting the development certificate in LocalMachine\\Root');
    powershell([
        "$c = Get-ChildItem Cert:\\CurrentUser\\My | Where-Object { $_.Extensions.Oid.Value -contains '1.3.6.1.4.1.311.84.1.1' } | Sort-Object NotAfter | Select-Object -Last 1",
        "$s = New-Object System.Security.Cryptography.X509Certificates.X509Store('Root', 'LocalMachine')",
        "$s.Open('ReadWrite'); $s.Add($c); $s.Close()",
    ].join('; '));
    const trusted = (() => { try { run('dotnet dev-certs https --check --trust', work, 60000); return true; } catch { return false; } })();
    console.log(`      the runner's HTTPS development certificate trusted in LocalMachine\\Root; dotnet dev-certs https --check --trust: ${trusted ? 'trusted' : 'not trusted'}`);
}

// The extensions of the variant: the Open VSX C# extension through launch (CI installs it), the others linked from EXT_DIR
if (VARIANT !== 'open-vsx') {
    const extensions = join(work, 'extensions');
    mkdirSync(extensions, { recursive: true });
    for (const prefix of ['ms-dotnettools.csharp-', 'ms-dotnettools.vscode-dotnet-runtime-', ...(withAspireExtension ? ['microsoft-aspire.aspire-vscode-'] : [])]) {
        const found = readdirSync(EXT_DIR).filter(n => n.startsWith(prefix)).sort().pop();
        if (!found) throw new Error(`no ${prefix}* in ${EXT_DIR}`);
        symlinkSync(join(EXT_DIR, found), join(extensions, found), 'junction');
    }
    console.log(`extensions: ${readdirSync(extensions).join(', ')}`);
}

// A fake xdg-open that logs what VS Code opens externally (Linux); the Aspire CLI on PATH (or not); no session bus (no keyring)
const bin = join(work, 'bin');
mkdirSync(bin, { recursive: true });
const opened = join(work, 'opened.txt');
writeFileSync(join(bin, 'xdg-open'), `#!/bin/sh\necho "$@" >> '${opened}'\nexit 0\n`);
chmodSync(join(bin, 'xdg-open'), 0o755);
const pathWithout = process.env.PATH.split(delimiter).filter(dir => !['aspire', 'aspire.exe'].some(exe => existsSync(join(dir, exe)))).join(delimiter);
process.env.PATH = [bin, ...(withCli ? [ASPIRE_CLI] : []), pathWithout].join(delimiter);
process.env.DBUS_SESSION_BUS_ADDRESS = 'disabled:';
run(`dotnet restore ${solutionFile}`, folder);

/** All processes (pid, command line): ps on Linux, Win32_Process on Windows */
const PS_WINDOWS = 'Get-CimInstance Win32_Process | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress';
const parseWindows = json => JSON.parse(json).map(p => ({ pid: p.ProcessId, cmd: `${p.CommandLine ?? p.Name ?? ''}` }));
const parsePs = text => text.split('\n').map(l => l.trim()).filter(Boolean).map(l => ({ pid: Number(l.split(' ')[0]), cmd: l.slice(l.indexOf(' ') + 1) }));
const allProcesses = () => windows ? parseWindows(powershell(PS_WINDOWS)) : parsePs(execSync('ps -eo pid=,args=', { encoding: 'utf8', timeout: 30000 }));
const lower = text => text.toLowerCase().replace(/\\/g, '/');
/** The processes of this run's solution, of DCP (dcp, dcpctrl: from the Aspire CLI, or from the work folder's package cache, where the
 *  AppHost takes it) and of the dashboard (pid, command), not this script nor the editor. DCP is matched by its path: its command line
 *  does not name the solution, and it detaches from the AppHost that starts it */
const ours = list => list
    .filter(p => p.pid !== process.pid && (lower(p.cmd).includes(lower(folder))
        || ([ASPIRE_CLI, work].some(dir => lower(p.cmd).includes(lower(dir))) && /\bdcp(ctrl)?\b|Aspire\.Dashboard|aspire /i.test(p.cmd)))
        && !p.cmd.includes('check-aspire') && !/--extensionDevelopmentPath|--inspect=|[\\/]code(\.exe)?(\s|"|$)|electron|--type=|powershell/i.test(p.cmd));
const processes = () => ours(allProcesses());

/** Kills what this run left (async, each command with a limit): at the end of the check, and at run-check.mjs's budget kill (onBudget),
 *  which ends only the processes below the check, so not DCP */
const endLeftovers = async () => {
    const exec = promisify(execFile);
    const list = windows
        ? parseWindows((await exec('powershell', ['-NoProfile', '-Command', PS_WINDOWS], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 30000, windowsHide: true })).stdout)
        : parsePs((await exec('ps', ['-eo', 'pid=,args='], { encoding: 'utf8', timeout: 30000 })).stdout);
    const left = ours(list);
    console.log(`      ending what this run left: ${left.length ? left.map(p => `${p.pid} ${p.cmd.slice(0, 100)}`).join('; ') : 'nothing'}`);
    await Promise.all(left.map(async p => {
        try {
            if (windows) await exec('taskkill', ['/pid', String(p.pid), '/T', '/F'], { timeout: 10000, windowsHide: true }); else process.kill(p.pid, 'SIGKILL');
        } catch { /* gone */ }
    }));
};
onBudget(endLeftovers);
/** The processes whose command line names `name` (slashes either way), without builds and MSBuild evaluations of the project (DCP and the
 *  extension run `dotnet msbuild ... -getProperty:...` on it, which are not the running service) */
const named = (list, name) => list.filter(p => lower(p.cmd).includes(lower(name)) && !/\bmsbuild\b|MSBuild\.dll|\bdotnet(\.exe)?"?\s+build\b/i.test(p.cmd));
/** The TCP ports a process listens on */
const portsOf = pid => windows
    ? powershell(`Get-NetTCPConnection -State Listen -OwningProcess ${pid} -ErrorAction SilentlyContinue | Select-Object -ExpandProperty LocalPort`)
        .split(/\r?\n/).map(Number).filter(Boolean)
    : [...execSync('ss -ltnpH || true', { encoding: 'utf8', timeout: 30000 }).matchAll(new RegExp(`:(\\d+)\\s+\\S+\\s+users:\\(\\("[^"]*",pid=${pid},`, 'g'))].map(m => Number(m[1]));
/** GET over https or http, accepting the development certificate; resolves with the status or the error */
const get = (url, ms = 5000) => new Promise(resolve => {
    if (url.startsWith('http:')) { fetch(url, { signal: AbortSignal.timeout(ms) }).then(r => resolve(r.status), e => resolve(`error ${e.message}`)); return; }
    const req = request(url, { rejectUnauthorized: false, timeout: ms }, res => { res.resume(); resolve(res.statusCode); });
    req.on('timeout', () => { req.destroy(); resolve('timeout'); });
    req.on('error', e => resolve(`error ${e.message}`));
    req.end();
});
const lineOf = (file, text) => readFileSync(join(folder, file), 'utf8').split('\n').findIndex(l => l.includes(text)) + 1;
// Also lib.mjs's stand-in (launch() puts its own xdg-open and `gio open` first on PATH; Code - OSS locally opens through it)
const openedUrls = () => [opened, join(work, 'opened-urls.log')].flatMap(file => existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
const launchJson = () => JSON.parse(readFileSync(join(folder, '.vscode/launch.json'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));

const { app, win } = await launch(ws, { args: ['--password-store=basic'], ...(VARIANT === 'open-vsx' && { csharp: 'open-vsx' }) });
const waitFor = async (condition, seconds) => {
    for (let i = 0; i < seconds * 2; i++) {
        if (await condition()) return true;
        await win.waitForTimeout(500);
    }
    return false;
};
const openFile = async (path, line) => {
    await win.keyboard.press('Control+p');
    await win.keyboard.type(path);
    await win.waitForTimeout(1200);
    await win.keyboard.press('Enter');
    await win.waitForTimeout(2000);
    await win.keyboard.press('Control+g');
    await win.keyboard.type(String(line));
    await win.keyboard.press('Enter');
    await win.waitForTimeout(500);
};
const editor = () => win.locator('.editor-group-container.active .monaco-editor').first();
const setBreakpoint = async (path, line) => {
    await openFile(path, line);
    const glyphs = () => editor().locator('.glyph-margin-widgets [class*="codicon-debug-breakpoint"]').count();
    const before = await glyphs();
    await editor().locator('.view-lines').first().focus().catch(() => {});
    await win.keyboard.press('F9');
    return waitFor(async () => await glyphs() > before, 5);
};
const toolbar = win.locator('.debug-toolbar');
/** Windows: the C# extension's modal about an untrusted HTTPS development certificate holds the launch; Cancel, and say so */
let certificateWarningShown = false;
const answerCertificateWarning = async () => {
    const box = win.locator('.monaco-dialog-box').filter({ hasText: /trusted development certificate/ });
    if (await box.isVisible().catch(() => false)) {
        certificateWarningShown = true;
        console.log(`      the C# extension asks: ${(await box.innerText()).replace(/\s+/g, ' ')}; answered Cancel`);
        await box.getByRole('button', { name: 'Cancel', exact: true }).click().catch(() => {});
    }
};
const texts = locator => locator.allInnerTexts().then(list => list.map(t => t.replace(/\s+/g, ' ').trim()), () => []);
const pausedState = async () => ({
    paused: await toolbar.locator('.codicon-debug-continue').isVisible().catch(() => false),
    file: (await win.locator('.tabs-container .tab.active .label-name').first().textContent().catch(() => ''))?.trim(),
    cursorLine: Number((await win.locator('.statusbar').innerText().catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0),
    callStack: (await texts(win.locator('.debug-call-stack .monaco-list-row'))).slice(0, 12),
});
const showRunAndDebug = async () => {
    const tab = win.locator('.activitybar [role=tab]:has(a[aria-label^="Run and Debug"])');
    if (await tab.getAttribute('aria-expanded', { timeout: 3000 }).catch(() => 'true') !== 'true') await tab.click().catch(() => {});
};
const stopAll = async () => {
    for (let i = 0; i < 6 && await toolbar.isVisible().catch(() => false); i++) {
        const stop = toolbar.locator('.codicon-debug-stop, .codicon-debug-disconnect').first();
        if (await stop.isVisible().catch(() => false)) await stop.click().catch(() => {}); else await win.keyboard.press('Shift+F5');
        await win.waitForTimeout(2000);
    }
};
const stopAndCheckGone = async label => {
    await stopAll();
    const t = Date.now();
    const gone = await waitFor(async () => processes().length === 0, 60);
    console.log(`      ${Math.round((Date.now() - t) / 1000)} s until the processes were gone; left: ${JSON.stringify(processes().map(p => p.cmd.slice(0, 100)))}`);
    check(`${label}: Stop ends the AppHost, DCP and the services (within 60 s)`, gone);
};
/** Waits for the dashboard to be opened in the browser; true when the URL has the login token */
const dashboardOpened = async (seconds, before = 0) => {
    if (windows) {
        console.log('SKIP  the browser: VS Code opens URLs through the Windows shell, which the check cannot watch');
        return true;
    }
    await waitFor(async () => openedUrls().length > before, seconds);
    const urls = openedUrls().slice(before);
    console.log(`      opened externally: ${JSON.stringify(urls)}`);
    return urls.some(url => /^https:\/\/localhost:\d+\/login\?t=\w+/.test(url));
};
const appHostLine = lineOf('AspireShop.AppHost/AppHost.cs', 'builder.AddDotnetProject("apiservice"');
const apiLine = lineOf('AspireShop.ApiService/Program.cs', 'var forecast = Enumerable.Range');

try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    const status = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
    const startup = async () => (await status.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    await expandPath(win, tree, ['AspireShop']);
    await settle(win, tree);
    check('the tree shows AspireShop.AppHost', await rowByName(tree, 'AspireShop.AppHost').count() > 0);

    await part('Set as Startup Project', async () => {
        await contextMenu(win, tree, 'AspireShop.AppHost', ['Set as Startup Project']);
        console.log(`      profiles offered: ${JSON.stringify(await quickItems(win))}`);
        if (await quickInput(win, 1)) await pickQuick(win, /^https\b/);
        check('the startup project is "AspireShop.AppHost: https"', await waitFor(async () => await startup() === 'AspireShop.AppHost: https', 30), await startup());
        await waitFor(async () => existsSync(join(folder, '.vscode/launch.json')), 10);
        const config = launchJson().configurations.find(c => c.name === 'Startup');
        console.log(`      Startup: ${JSON.stringify(config)}`);
        if (withAspireExtension) {
            check('"Startup" is the Aspire extension\'s configuration with the project file and the profile',
                config?.type === 'aspire' && config.program === '${workspaceFolder}/AspireShop.AppHost/AspireShop.AppHost.csproj'
                && config.launchProfile === 'https' && config.dashboardBrowser === 'openExternalBrowser' && config.preLaunchTask === 'StartupPreBuild');
        } else {
            check('"Startup" is coreclr and opens the browser at the dashboard\'s login URL',
                config?.type === 'coreclr' && config.launchSettingsProfile === 'https' && /Login to the dashboard at/.test(config.serverReadyAction?.pattern ?? ''));
            check('"Startup" turns the C# extension\'s own certificate check off ("checkForDevCert": false)', config?.checkForDevCert === false);
        }
    });

    if (VARIANT === 'ms-install') {
        const SUGGESTION = /Aspire extension to debug the services/;
        /** The suggestion as a toast, or in the notification center once its toast has hidden itself; undefined after `seconds` */
        const suggestion = async (w, seconds) => {
            const deadline = Date.now() + seconds * 1000;
            while (Date.now() < deadline) {
                const toast = w.locator('.notification-toast').filter({ hasText: SUGGESTION }).first();
                if (await toast.count()) return toast;
                await runCommand(w, 'Notifications: Show Notifications').catch(() => {});
                const item = w.locator('.notifications-center .notification-list-item').filter({ hasText: SUGGESTION }).first();
                if (await item.isVisible({ timeout: 1000 }).catch(() => false)) return item;
                await w.keyboard.press('Escape');
                await w.waitForTimeout(1000);
            }
            return undefined;
        };
        const buttonsOf = async item => (await item.locator('.monaco-button').allInnerTexts().catch(() => [])).map(label => label.trim()).filter(Boolean);
        const startupType = () => { try { return launchJson().configurations.find(c => c.name === 'Startup')?.type; } catch { return undefined; } };

        await part('the suggestion\'s Install', async () => {
            const item = await suggestion(win, 30);
            const buttons = item ? await buttonsOf(item) : [];
            check('Set as Startup Project suggests the Aspire extension with Install, Not Now and Don\'t Ask Again',
                !!item && ['Install', 'Not Now', "Don't Ask Again"].every(label => buttons.includes(label)), JSON.stringify(buttons));
            if (!item) return;
            await win.evaluate(() => { window.shinobiBeforeInstall = true; });
            await item.getByRole('button', { name: 'Install', exact: true }).click();
            // VS Code asks once whether to trust a publisher that is not in its own list (microsoft-aspire is not): trust it
            const trust = await modal(win, 15);
            if (trust) {
                console.log(`      VS Code asks: ${trust.text}; buttons ${JSON.stringify(trust.buttons)}`);
                const label = trust.buttons.find(b => /Trust/i.test(b));
                if (label) await trust.press(label);
            }
            const installed = await waitFor(async () => existsSync(join(work, 'extensions')) && readdirSync(join(work, 'extensions')).some(n => n.startsWith('microsoft-aspire.aspire-vscode-')), 240);
            check('Install puts microsoft-aspire.aspire-vscode into the extensions folder (from the Marketplace)', installed, readdirSync(join(work, 'extensions')).join(', '));
            check('"Startup" turns into the Aspire extension\'s `aspire` configuration without a reload', await waitFor(async () => startupType() === 'aspire', 120), String(startupType()));
            check('the window was not reloaded (the mark set before Install is still in the page)', await win.evaluate(() => window.shinobiBeforeInstall === true).catch(() => false));
        });

        await part('Don\'t Ask Again across a reload', async () => {
            await app.close().catch(() => {});
            // A profile of its own without the Aspire extension (the first one has it now); the same solution, its launch.json written again
            const work2 = mkdtempSync(join(tempRoot, 'aspire-pw-dont-ask-'));
            const extensions2 = join(work2, 'extensions');
            mkdirSync(extensions2, { recursive: true });
            for (const prefix of ['ms-dotnettools.csharp-', 'ms-dotnettools.vscode-dotnet-runtime-']) {
                const found = readdirSync(EXT_DIR).filter(n => n.startsWith(prefix)).sort().pop();
                symlinkSync(join(EXT_DIR, found), join(extensions2, found), 'junction');
            }
            /** `probe()` until `ok(value)` holds or `seconds` pass (not tied to a window: the first one is closed); the last value */
            const poll = async (probe, ok, seconds) => {
                let value;
                for (let i = 0; i < seconds * 2; i++) {
                    value = await probe();
                    if (ok(value)) return value;
                    await new Promise(resolve => setTimeout(resolve, 500));
                }
                return value;
            };
            const second = await launch({ work: work2, folder }, { args: ['--password-store=basic'] });
            let w = second.win;
            const setStartup = async () => {
                const tree = await openSolutionExplorer(w);
                await settle(w, tree);
                await expandPath(w, tree, ['AspireShop']);
                // The AppHost is the startup project already (launch.json of the first profile), whose menu has no Set as Startup Project:
                // AspireShop.Web first
                const shown = async () => (await w.locator('.statusbar-item[id$="shinobi.startupProject"]').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
                for (const [project, expected] of [['AspireShop.Web', /^AspireShop\.Web\b/], ['AspireShop.AppHost', /^AspireShop\.AppHost: https$/]]) {
                    await contextMenu(w, tree, project, ['Set as Startup Project']);
                    if (await quickInput(w, 3)) await pickQuick(w, /^https\b/);
                    const now = await poll(shown, text => expected.test(text), 30);
                    check(`the startup project is ${project}`, expected.test(now), now);
                }
            };
            try {
                await setStartup();
                const item = await suggestion(w, 30);
                check('the second profile gets the suggestion', !!item);
                if (!item) return;
                await item.getByRole('button', { name: "Don't Ask Again", exact: true }).click();
                // A mark in the page that the reload takes away: the reloaded window is the one without it (the same page object or a new one)
                await w.evaluate(() => { window.shinobiBeforeReload = true; });
                await runCommand(w, 'Developer: Reload Window');
                const reloaded = async () => {
                    for (const page of second.app.windows().filter(p => !p.isClosed())) {
                        if (await page.evaluate(() => !window.shinobiBeforeReload && !!document.querySelector('.monaco-workbench')).catch(() => false)) return page;
                    }
                    return undefined;
                };
                const page = await poll(reloaded, found => !!found, 60);
                check('the window reloads', !!page);
                w = page ?? w;
                await setStartup();
                // The suggestion came within a few seconds of Set as Startup Project before the reload; the check is that nothing comes
                await w.waitForTimeout(15000); // deliberate: nothing must come within 15 s
                const again = await suggestion(w, 3);
                check('after Developer: Reload Window, Set as Startup Project suggests nothing (Don\'t Ask Again is kept)', !again, again ? await again.innerText() : '');
            } finally {
                await second.app.close().catch(() => {});
            }
        });
    } else if (VARIANT === 'ms-nocli') {
        await part('hints without the Aspire CLI and the Aspire extension', async () => {
            const offer = await modal(win, 20);
            console.log(`      ${offer?.text}`);
            check('the Aspire CLI is offered as a global .NET tool', !!offer && offer.text.includes('dotnet tool install -g Aspire.Cli --version 17.0.2') && offer.buttons.includes('Install Globally'), offer?.text);
            await win.keyboard.press('Escape');
            const extension = await waitForToast(win, /Aspire extension to debug the services/, 20);
            check('the Aspire extension is suggested (Microsoft\'s C# extension, no Aspire extension)', !!extension, (await win.locator('.notification-toast').allInnerTexts()).join(' | '));
            await clearToasts(win);
            await runCommand(win, 'Debug: Start Debugging');
            const again = await modal(win, 300);
            check('F5: the build fails (ASPIRE009) and the offer comes again', !!again && again.text.includes('Aspire.Cli'), again?.text);
            await win.keyboard.press('Escape');
            await stopAll();
        });
    } else {
        await part('breakpoints', async () => {
            check(`a breakpoint in AppHost.cs line ${appHostLine}`, await setBreakpoint('AspireShop.AppHost/AppHost.cs', appHostLine));
            check(`a breakpoint in ApiService Program.cs line ${apiLine}`, await setBreakpoint('AspireShop.ApiService/Program.cs', apiLine));
        });

        let apiUrl;
        await part('F5', async () => {
            const started = Date.now();
            await runCommand(win, 'Debug: Start Debugging');
            let state;
            const atAppHost = await waitFor(async () => { await answerCertificateWarning(); state = await pausedState(); return state.paused; }, 300);
            console.log(`      ${Math.round((Date.now() - started) / 1000)} s to the first stop: ${JSON.stringify(state)}`);
            if (!withAspireExtension) check('no modal certificate dialog of the C# extension held F5', !certificateWarningShown);
            check('the debugger stops at the breakpoint in AppHost.cs', atAppHost && state.file === 'AppHost.cs' && Math.abs(state.cursorLine - appHostLine) <= 1, JSON.stringify(state));
            if (atAppHost) await win.keyboard.press('F5');
            check('the browser gets the dashboard logged in (its login URL with the token)', await dashboardOpened(180));
            await waitFor(async () => named(processes(), 'AspireShop.ApiService').length > 0, 120);
            const api = named(processes(), 'AspireShop.ApiService/bin')[0] ?? named(processes(), 'AspireShop.ApiService')[0];
            check('ApiService runs', !!api);
            // The service listens a few seconds after it started (longer on a busy runner)
            await waitFor(async () => {
                for (const port of api ? portsOf(api.pid) : []) {
                    for (const scheme of ['http', 'https']) {
                        if (typeof await get(`${scheme}://localhost:${port}/health`, 3000) === 'number') { apiUrl = `${scheme}://localhost:${port}`; return true; }
                    }
                }
                return false;
            }, 60);
            console.log(`      ApiService process: ${api?.pid} ${api?.cmd.slice(0, 200)}; ports: ${JSON.stringify(api ? portsOf(api.pid) : [])}`);
            console.log(`      ApiService URL: ${apiUrl}`);
            if (!withAspireExtension) {
                // As in Visual Studio, each service is a session of its own, beside the AppHost's.
                // Web starts once ApiService is healthy (WaitFor in AppHost.cs) and is built first
                await showRunAndDebug();
                // The sessions as the Debug Console's session picker lists them (each session has a console of its own; the Call Stack
                // draws only the rows on screen, where the AppHost's threads come first)
                await runCommand(win, 'Debug Console: Focus on Debug Console View').catch(() => {});
                const sessionRows = () => win.locator('select.monaco-select-box').evaluateAll(selects => selects
                    .map(select => [...select.options].map(option => option.textContent?.trim() ?? ''))
                    .find(options => options.some(option => option.startsWith('Startup'))) ?? []).catch(() => []);
                let sessions = [];
                const both = await waitFor(async () => {
                    sessions = await sessionRows();
                    return ['AspireShop.ApiService', 'AspireShop.Web'].every(name => sessions.some(session => session.includes(name)));
                }, 120);
                console.log(`      debug sessions: ${JSON.stringify(sessions)}`);
                check('each service has a debug session of its own (AspireShop.ApiService, AspireShop.Web) beside the AppHost\'s', both && sessions.some(session => session.startsWith('Startup')), JSON.stringify(sessions));
            }
        });

        await part('breakpoint in ApiService', async () => {
            if (!apiUrl) throw new Error('no ApiService URL');
            const pending = get(`${apiUrl}/weatherforecast`, 60000);
            let state;
            const stopped = await waitFor(async () => { state = await pausedState(); return state.paused; }, 30);
            console.log(`      after GET /weatherforecast: ${JSON.stringify(state)}`);
            // Microsoft's Aspire extension, or our IDE session endpoint with the coreclr launch (the services start in debug sessions of their own)
            check('the debugger stops at the breakpoint in ApiService (a service the AppHost starts)', stopped && state.file === 'Program.cs', JSON.stringify(state));
            if (!withAspireExtension) {
                if (!windows) {
                    const api = named(processes(), 'AspireShop.ApiService')[0];
                    const parent = api ? execSync(`ps -o args= -p $(ps -o ppid= -p ${api.pid})`, { encoding: 'utf8', timeout: 30000 }).trim() : '';
                    console.log(`      ApiService's parent: ${parent.slice(0, 200)}`);
                    check('ApiService was started by the debugger (netcoredbg), not by DCP', /netcoredbg/i.test(parent), parent);
                }
            }
            if (stopped) await win.keyboard.press('F5');
            console.log(`      GET /weatherforecast -> ${await pending}`);
        });

        if (!withAspireExtension) {
            const apiPids = () => named(processes(), 'AspireShop.ApiService/bin').map(p => p.pid);
            /** After a restart: the ApiService processes of `before` end, a new one starts under the debugger and stops at the breakpoint */
            const apiDebuggedAgain = async (label, before) => {
                let api;
                const again = await waitFor(async () => {
                    const now = named(processes(), 'AspireShop.ApiService/bin');
                    api = now.find(p => !before.includes(p.pid));
                    return !!api && !now.some(p => before.includes(p.pid));
                }, 180);
                check(`${label}: the old ApiService ends and a new one starts`, again, JSON.stringify({ before, now: apiPids() }));
                if (!windows && api) {
                    const parent = execSync(`ps -o args= -p $(ps -o ppid= -p ${api.pid})`, { encoding: 'utf8', timeout: 30000 }).trim();
                    check(`${label}: the new ApiService was started by the debugger`, /netcoredbg/i.test(parent), parent);
                }
                let url;
                await waitFor(async () => {
                    for (const port of api ? portsOf(api.pid) : []) {
                        if (typeof await get(`http://localhost:${port}/health`, 3000) === 'number') { url = `http://localhost:${port}`; return true; }
                    }
                    return false;
                }, 60);
                if (!url) throw new Error(`${label}: no URL of the new ApiService`);
                const pending = get(`${url}/weatherforecast`, 60000);
                let state;
                const stopped = await waitFor(async () => { state = await pausedState(); return state.paused && state.file === 'Program.cs'; }, 30);
                console.log(`      ${label}, after GET /weatherforecast: ${JSON.stringify(state)}`);
                check(`${label}: the debugger stops at the breakpoint in ApiService again`, stopped, JSON.stringify(state));
                if (stopped) await win.keyboard.press('F5');
                console.log(`      GET /weatherforecast -> ${await pending}`);
            };

            // Restart with the service's session in focus (it stopped last): that service starts again, the AppHost keeps running
            await part('Restart on ApiService', async () => {
                const appHostBefore = named(processes(), 'AspireShop.AppHost/bin').map(p => p.pid);
                await runCommand(win, 'Debug: Restart');
                await apiDebuggedAgain('Restart on ApiService', apiPids());
                check('Restart on ApiService: the AppHost keeps running (the same process)',
                    appHostBefore.length > 0 && named(processes(), 'AspireShop.AppHost/bin').some(p => appHostBefore.includes(p.pid)));
            });

            // Restart with the AppHost's session in focus (its row in the Call Stack): the AppHost starts again with the same IDE session
            // endpoint, its old services end and the new AppHost's services are debugged again
            await part('Restart on the AppHost', async () => {
                const before = apiPids();
                const appHostBefore = named(processes(), 'AspireShop.AppHost/bin').map(p => p.pid);
                await showRunAndDebug();
                // The Call Stack's first row is the AppHost's session: selected with the keyboard (the list is scrolled to the service that stopped)
                await runCommand(win, 'Run and Debug: Focus on Call Stack View').catch(() => {});
                await win.keyboard.press('Home');
                await win.keyboard.press('Enter');
                const focused = await win.locator('.debug-call-stack .monaco-list-row.selected .session').first().innerText({ timeout: 5000 }).catch(() => '');
                console.log(`      selected in the Call Stack: ${focused.replace(/\s+/g, ' ')}`);
                await runCommand(win, 'Debug: Restart');
                // The AppHost.cs breakpoint may stop it again at the start
                let state;
                const atAppHost = await waitFor(async () => { state = await pausedState(); return state.paused && state.file === 'AppHost.cs'; }, 20);
                console.log(`      after Restart: ${JSON.stringify(state)}`);
                if (atAppHost) await win.keyboard.press('F5');
                check('Restart on the AppHost: a new AppHost process', await waitFor(async () => named(processes(), 'AspireShop.AppHost/bin').some(p => !appHostBefore.includes(p.pid)), 120),
                    JSON.stringify({ appHostBefore, now: named(processes(), 'AspireShop.AppHost/bin').map(p => p.pid) }));
                await apiDebuggedAgain('Restart on the AppHost', before);
            });
        }

        await part('Stop', () => stopAndCheckGone('F5'));

        await part('Ctrl+F5', async () => {
            const before = openedUrls().length;
            await runCommand(win, 'Debug: Run Without Debugging');
            await waitFor(async () => { await answerCertificateWarning(); return openedUrls().length > before; }, 20);
            check('Ctrl+F5: the browser gets the dashboard logged in', await dashboardOpened(240, before));
            check('Ctrl+F5: ApiService runs', await waitFor(async () => named(processes(), 'AspireShop.ApiService').length > 0, 120));
            await showRunAndDebug();
            await stopAndCheckGone('Ctrl+F5');
        });
    }
} finally {
    await app.close().catch(() => {});
    // Whatever this run started and is still there
    await endLeftovers().catch(error => console.log(`      no process list: ${error.message.split('\n')[0]}`));
    console.log(`work folder: ${work}`);
}
