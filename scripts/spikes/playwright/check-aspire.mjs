// .NET Aspire AppHost as the startup project (1.5 item 2; probe: docs/superpowers/plans/2026-12-17-aspire-probe.md on probe/aspire).
// Local only for now (needs the Aspire CLI, its templates and a starter solution; not in CI). Variants (VARIANT):
//   open-vsx   (default) Code - OSS with the Open VSX C# extension (muhammad-sammy.csharp from ~/.vscode-oss): Set as Startup Project writes
//              a coreclr "Startup" whose serverReadyAction waits for the dashboard's login URL; F5 stops at a breakpoint in AppHost.cs and
//              the browser gets the dashboard with its token (not the first "Now listening on"); Stop ends everything; Ctrl+F5 the same
//   ms-aspire  Microsoft's VS Code (CODE_EXECUTABLE) with Microsoft's C# extension and Microsoft's Aspire extension (from EXT_DIR):
//              "Startup" is the Aspire extension's `aspire` configuration; F5 stops in AppHost.cs and in ApiService (a service the AppHost
//              starts), the dashboard opens with its token; Stop ends everything
//   ms-nocli   Microsoft's VS Code with Microsoft's C# extension only and no Aspire CLI on PATH: Set as Startup Project warns that the
//              AppHost needs the Aspire CLI (with the install command) and suggests the Aspire extension; F5's failed build warns again
// Environment: SOLUTION (the `dotnet new aspire-starter -n AspireShop` folder), ASPIRE_CLI (folder of the `aspire` command), EXT_DIR (a folder with
// ms-dotnettools.csharp, its .NET runtime extension and microsoft-aspire.aspire-vscode), OPEN_VSX_EXT_DIR (default ~/.vscode-oss/extensions). Give the run its own HOME, DOTNET_CLI_HOME and TMPDIR (the Aspire
// CLI trusts the development certificate of HOME on its first run), e.g.
//   unset WAYLAND_DISPLAY; HOME=... TMPDIR=... HEAVY_TIMEOUT=20m ~/.heavy.sh xvfb-run -n 98 -s '-screen 0 1600x1000x24' node check-aspire.mjs
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { request } from 'node:https';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { launch, openSolutionExplorer, settle, check, part, runCommand, rowByName, expandPath, contextMenu, quickItems, pickQuick, quickInput, tempRoot, waitForToast, clearToasts } from './lib.mjs';

const VARIANT = process.env.VARIANT ?? 'open-vsx';
const SOLUTION = process.env.SOLUTION;
const ASPIRE_CLI = process.env.ASPIRE_CLI;
const EXT_DIR = process.env.EXT_DIR;
if (!SOLUTION || !ASPIRE_CLI) throw new Error('SOLUTION and ASPIRE_CLI are needed (see the header)');
if (VARIANT !== 'open-vsx' && (!EXT_DIR || !process.env.CODE_EXECUTABLE)) throw new Error(`${VARIANT} needs CODE_EXECUTABLE and EXT_DIR`);
const withCli = VARIANT !== 'ms-nocli';
const withAspireExtension = VARIANT === 'ms-aspire';
console.log(`variant: ${VARIANT}`);

const work = mkdtempSync(join(tempRoot, 'aspire-pw-'));
const folder = join(work, 'AspireShop');
cpSync(SOLUTION, folder, { recursive: true, filter: src => !/[\\/](bin|obj|\.vscode)$/.test(src) });
mkdirSync(join(folder, '.vscode'), { recursive: true });
writeFileSync(join(folder, '.vscode/settings.json'), JSON.stringify({ 'shinobi.debug.console': 'internalConsole' }, null, 2));
const ws = { work, folder };

// The extensions of the variant, linked into the profile's extensions folder
const extensions = join(work, 'extensions');
mkdirSync(extensions, { recursive: true });
const link = (root, prefix) => {
    const found = readdirSync(root).filter(n => n.startsWith(prefix)).sort().pop();
    if (!found) throw new Error(`no ${prefix}* in ${root}`);
    symlinkSync(join(root, found), join(extensions, found));
};
if (VARIANT === 'open-vsx') {
    for (const prefix of ['muhammad-sammy.csharp-', 'ms-dotnettools.vscode-dotnet-runtime-']) link(process.env.OPEN_VSX_EXT_DIR ?? join(homedir(), '.vscode-oss/extensions'), prefix);
} else {
    for (const prefix of ['ms-dotnettools.csharp-', 'ms-dotnettools.vscode-dotnet-runtime-', ...(withAspireExtension ? ['microsoft-aspire.aspire-vscode-'] : [])]) link(EXT_DIR, prefix);
}
console.log(`extensions: ${readdirSync(extensions).join(', ')}`);

// A fake xdg-open that logs what VS Code opens externally; the Aspire CLI on PATH (or not); no session bus (no keyring)
const bin = join(work, 'bin');
mkdirSync(bin, { recursive: true });
const opened = join(work, 'opened.txt');
writeFileSync(join(bin, 'xdg-open'), `#!/bin/sh\necho "$@" >> '${opened}'\nexit 0\n`);
chmodSync(join(bin, 'xdg-open'), 0o755);
const pathWithout = process.env.PATH.split(':').filter(dir => !existsSync(join(dir, 'aspire'))).join(':');
process.env.PATH = `${bin}:${withCli ? `${ASPIRE_CLI}:` : ''}${pathWithout}`;
process.env.DBUS_SESSION_BUS_ADDRESS = 'disabled:';
execSync('dotnet restore AspireShop.sln', { cwd: folder, stdio: 'ignore' });

/** The processes of this run's solution and of the Aspire CLI's DCP (pid, command), not this script nor the editor */
const processes = () => execSync('ps -eo pid=,args=', { encoding: 'utf8' }).split('\n').map(l => l.trim()).filter(Boolean)
    .map(l => ({ pid: Number(l.split(' ')[0]), cmd: l.slice(l.indexOf(' ') + 1) }))
    .filter(p => p.pid !== process.pid && (p.cmd.includes(folder) || (p.cmd.includes(ASPIRE_CLI) && /\bdcp\b|Aspire\.Dashboard|aspire /.test(p.cmd)))
        && !p.cmd.includes('check-aspire') && !/--extensionDevelopmentPath|--inspect=|\/code(\s|$)|electron|--type=/.test(p.cmd));
const named = (list, name) => list.filter(p => p.cmd.includes(name));
/** The TCP ports a process listens on */
const portsOf = pid => [...execSync('ss -ltnpH || true', { encoding: 'utf8' }).matchAll(new RegExp(`:(\\d+)\\s+\\S+\\s+users:\\(\\("[^"]*",pid=${pid},`, 'g'))].map(m => Number(m[1]));
/** GET over https or http, accepting the development certificate; resolves with the status or the error */
const get = (url, ms = 5000) => new Promise(resolve => {
    if (url.startsWith('http:')) { fetch(url, { signal: AbortSignal.timeout(ms) }).then(r => resolve(r.status), e => resolve(`error ${e.message}`)); return; }
    const req = request(url, { rejectUnauthorized: false, timeout: ms }, res => { res.resume(); resolve(res.statusCode); });
    req.on('timeout', () => { req.destroy(); resolve('timeout'); });
    req.on('error', e => resolve(`error ${e.message}`));
    req.end();
});
const lineOf = (file, text) => readFileSync(join(folder, file), 'utf8').split('\n').findIndex(l => l.includes(text)) + 1;
const openedUrls = () => existsSync(opened) ? readFileSync(opened, 'utf8').split('\n').filter(Boolean) : [];
const launchJson = () => JSON.parse(readFileSync(join(folder, '.vscode/launch.json'), 'utf8').replace(/^\s*\/\/.*$/gm, ''));

const { app, win } = await launch(ws, { args: ['--password-store=basic'] });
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
        }
    });

    if (VARIANT === 'ms-nocli') {
        await part('hints without the Aspire CLI and the Aspire extension', async () => {
            const cli = await waitForToast(win, /builds only with the Aspire CLI/, 20);
            const text = cli ? (await cli.innerText()).replace(/\s+/g, ' ') : '';
            console.log(`      ${text}`);
            check('a warning says the AppHost needs the Aspire CLI, with the install command', !!cli && text.includes('curl -sSL https://aspire.dev/install.sh | bash') && /Copy Install Command/.test(text) && /get\.aspire\.dev/.test(text));
            const extension = await waitForToast(win, /Aspire extension to debug the services/, 20);
            check('the Aspire extension is suggested (Microsoft\'s C# extension, no Aspire extension)', !!extension, (await win.locator('.notification-toast').allInnerTexts()).join(' | '));
            await clearToasts(win);
            await runCommand(win, 'Debug: Start Debugging');
            const again = await waitForToast(win, /builds only with the Aspire CLI/, 300);
            check('F5: the build fails (ASPIRE009) and the warning comes again', !!again);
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
            const atAppHost = await waitFor(async () => { state = await pausedState(); return state.paused; }, 300);
            console.log(`      ${Math.round((Date.now() - started) / 1000)} s to the first stop: ${JSON.stringify(state)}`);
            check('the debugger stops at the breakpoint in AppHost.cs', atAppHost && state.file === 'AppHost.cs' && Math.abs(state.cursorLine - appHostLine) <= 1, JSON.stringify(state));
            if (atAppHost) await win.keyboard.press('F5');
            check('the browser gets the dashboard logged in (its login URL with the token)', await dashboardOpened(180));
            await waitFor(async () => named(processes(), 'AspireShop.ApiService').length > 0, 120);
            const api = named(processes(), 'AspireShop.ApiService/bin')[0] ?? named(processes(), 'AspireShop.ApiService')[0];
            check('ApiService runs', !!api);
            await win.waitForTimeout(5000);
            for (const port of api ? portsOf(api.pid) : []) {
                for (const scheme of ['http', 'https']) {
                    if (typeof await get(`${scheme}://localhost:${port}/health`, 3000) === 'number') { apiUrl = `${scheme}://localhost:${port}`; break; }
                }
                if (apiUrl) break;
            }
            console.log(`      ApiService URL: ${apiUrl}`);
        });

        await part('breakpoint in ApiService', async () => {
            if (!apiUrl) throw new Error('no ApiService URL');
            const pending = get(`${apiUrl}/weatherforecast`, 60000);
            let state;
            const stopped = await waitFor(async () => { state = await pausedState(); return state.paused; }, 30);
            console.log(`      after GET /weatherforecast: ${JSON.stringify(state)}`);
            if (withAspireExtension) {
                check('the debugger stops at the breakpoint in ApiService (a service the AppHost starts)', stopped && state.file === 'Program.cs', JSON.stringify(state));
            } else {
                // Documented: with a coreclr launch the services run without a debugger
                check('as documented, the services run without the debugger (coreclr launch)', !stopped, JSON.stringify(state));
            }
            if (stopped) await win.keyboard.press('F5');
            console.log(`      GET /weatherforecast -> ${await pending}`);
        });

        await part('Stop', () => stopAndCheckGone('F5'));

        await part('Ctrl+F5', async () => {
            const before = openedUrls().length;
            await runCommand(win, 'Debug: Run Without Debugging');
            check('Ctrl+F5: the browser gets the dashboard logged in', await dashboardOpened(240, before));
            check('Ctrl+F5: ApiService runs', await waitFor(async () => named(processes(), 'AspireShop.ApiService').length > 0, 120));
            await showRunAndDebug();
            await stopAndCheckGone('Ctrl+F5');
        });
    }
} finally {
    await app.close().catch(() => {});
    // Whatever this run started and is still there
    for (const p of processes()) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
    console.log(`work folder: ${work}`);
}
