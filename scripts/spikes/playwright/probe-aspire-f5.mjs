// Probe (not a check, not in CI): an Aspire starter solution (`dotnet new aspire-starter`, Aspire 17) in the Solution Explorer, and F5 /
// Ctrl+F5 on its AppHost. Measures, does not build anything (docs/superpowers/plans/2026-12-17-aspire-probe.md):
// - the four projects show; Set as Startup Project is offered on the AppHost (and its launch profiles), not on ServiceDefaults
// - F5 (our "Startup" coreclr configuration): the AppHost builds and starts, a breakpoint in AppHost.cs is hit, the dashboard comes up
//   (its login URL with the token in the Debug Console), what the browser would open (serverReadyAction, a fake xdg-open logs it)
// - a request to ApiService's /weatherforecast: does a breakpoint in ApiService's Program.cs stop the debugger (the service is a child
//   process that DCP starts)?
// - Stop ends the AppHost and its children (DCP, ApiService, Web), Ctrl+F5 starts it without the debugger
// Variants (environment):
//   CSHARP=ms        Microsoft's C# extension (ms-dotnettools.csharp, vsdbg) from EXT_MS (a folder with the unpacked extension and the
//                    .NET runtime extension); needs CODE_EXECUTABLE (Microsoft's VS Code: vsdbg refuses other builds)
//   CSHARP=open-vsx  the Open VSX one (muhammad-sammy.csharp, netcoredbg) from ~/.vscode-oss/extensions, in Code - OSS
//   ASPIRE_EXT=<dir> also Microsoft's Aspire extension (microsoft-aspire.aspire-vscode) from that folder; F5 then uses an `aspire`
//                    launch configuration instead of our "Startup"
//   ASPIRE_CLI=<dir> the folder of the `aspire` command (Aspire 17's AppHost does not build without the Aspire CLI on PATH)
//   SOLUTION=<dir>   the Aspire starter solution to copy (without bin/obj)
// Run it in its own Xvfb display:
//   unset WAYLAND_DISPLAY; HEAVY_TIMEOUT=20m ~/.heavy.sh xvfb-run -n 98 -s '-screen 0 1600x1000x24' node probe-aspire-f5.mjs
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { request } from 'node:https';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { launch, openSolutionExplorer, settle, check, part, runCommand, rows, rowByName, expandPath, menuLabels, contextMenu, quickItems, pickQuick, quickInput, tempRoot } from './lib.mjs';

const MODE = process.env.CSHARP ?? 'ms';
const ASPIRE_EXT = process.env.ASPIRE_EXT;
const SOLUTION = process.env.SOLUTION ?? '/tmp/aspire-probe/src/AspireShop';
const ASPIRE_CLI = process.env.ASPIRE_CLI ?? '/tmp/aspire-probe/cli';
console.log(`variant: C# ${MODE}${ASPIRE_EXT ? ' + Aspire extension' : ''}; VS Code ${process.env.CODE_EXECUTABLE ?? 'Code - OSS'}`);

const work = mkdtempSync(join(tempRoot, 'aspire-pw-'));
const folder = join(work, 'AspireShop');
cpSync(SOLUTION, folder, { recursive: true, filter: src => !/[\\/](bin|obj|\.vscode)$/.test(src) });
mkdirSync(join(folder, '.vscode'), { recursive: true });
writeFileSync(join(folder, '.vscode/settings.json'), JSON.stringify({ 'shinobi.debug.console': 'internalConsole' }, null, 2));
const ws = { work, folder };

// The extensions of the variant, linked into the test profile's extensions folder
const extensions = join(work, 'extensions');
mkdirSync(extensions, { recursive: true });
const linkAll = dir => { for (const e of readdirSync(dir).filter(n => !n.endsWith('.json'))) symlinkSync(join(dir, e), join(extensions, e)); };
if (MODE === 'ms') linkAll(process.env.EXT_MS ?? '/tmp/aspire-probe/ext-ms');
else {
    const root = join(homedir(), '.vscode-oss/extensions');
    for (const prefix of ['muhammad-sammy.csharp-', 'ms-dotnettools.vscode-dotnet-runtime-']) {
        const found = readdirSync(root).filter(n => n.startsWith(prefix)).sort().pop();
        symlinkSync(join(root, found), join(extensions, found));
    }
}
if (ASPIRE_EXT) linkAll(ASPIRE_EXT);
console.log(`extensions: ${readdirSync(extensions).join(', ')}`);

// The Aspire CLI first in PATH; a fake xdg-open that logs what VS Code opens externally; no session bus (no keyring)
const bin = join(work, 'bin');
mkdirSync(bin, { recursive: true });
const opened = join(work, 'opened.txt');
writeFileSync(join(bin, 'xdg-open'), `#!/bin/sh\necho "$@" >> '${opened}'\nexit 0\n`);
chmodSync(join(bin, 'xdg-open'), 0o755);
process.env.PATH = `${bin}:${ASPIRE_CLI}:${process.env.PATH}`;
process.env.DBUS_SESSION_BUS_ADDRESS = 'disabled:';
execSync('dotnet restore AspireShop.sln', { cwd: folder, stdio: 'ignore' });

/** The processes of this run's solution and of the Aspire CLI's DCP (pid, command), not this script */
const processes = () => execSync('ps -eo pid=,args=', { encoding: 'utf8' }).split('\n').map(l => l.trim()).filter(Boolean)
    .map(l => ({ pid: Number(l.split(' ')[0]), cmd: l.slice(l.indexOf(' ') + 1) }))
    .filter(p => p.pid !== process.pid && (p.cmd.includes(folder) || (p.cmd.includes(ASPIRE_CLI) && /\bdcp\b|Aspire\.Dashboard|aspire /.test(p.cmd))) && !p.cmd.includes('probe-aspire') && !/--extensionDevelopmentPath|--inspect=|\/code(\s|$)|electron/.test(p.cmd));
const named = (list, name) => list.filter(p => p.cmd.includes(name));
/** The TCP ports a process listens on */
const portsOf = pid => [...execSync(`ss -ltnpH || true`, { encoding: 'utf8' }).matchAll(new RegExp(`:(\\d+)\\s+\\S+\\s+users:\\(\\("[^"]*",pid=${pid},`, 'g'))].map(m => Number(m[1]));
/** GET over https or http, accepting the development certificate; resolves with the status or the error */
const get = (url, ms = 5000) => new Promise(resolve => {
    if (url.startsWith('http:')) { fetch(url, { signal: AbortSignal.timeout(ms) }).then(r => resolve(r.status), e => resolve(`error ${e.message}`)); return; }
    const req = request(url, { rejectUnauthorized: false, timeout: ms }, res => { res.resume(); resolve(res.statusCode); });
    req.on('timeout', () => { req.destroy(); resolve('timeout'); });
    req.on('error', e => resolve(`error ${e.message}`));
    req.end();
});
const lineOf = (file, text) => readFileSync(join(folder, file), 'utf8').split('\n').findIndex(l => l.includes(text)) + 1;

const { app, win } = await launch(ws, { args: ['--password-store=basic'] });
const waitFor = async (condition, seconds) => {
    for (let i = 0; i < seconds * 2; i++) {
        if (await condition()) return true;
        await win.waitForTimeout(500);
    }
    return false;
};
/** Debug Console rows matching the filter (the console draws only the rows in view: its filter keeps the matching ones) */
const output = async (filter = '') => {
    if (!await win.locator('.repl').isVisible().catch(() => false)) await win.keyboard.press('Control+Shift+y');
    const input = win.locator('.panel .viewpane-filter input').first();
    if (await input.isVisible().catch(() => false) && await input.inputValue().catch(() => '') !== filter) {
        await input.fill(filter);
        await win.waitForTimeout(500);
    }
    return (await win.locator('.repl .monaco-list-row').allInnerTexts().catch(() => [])).join('\n');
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
    pausedLine: await win.locator('.monaco-editor .debug-top-stack-frame-line').count(),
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
const appHostLine = lineOf('AspireShop.AppHost/AppHost.cs', 'builder.AddDotnetProject("apiservice"');
const apiLine = lineOf('AspireShop.ApiService/Program.cs', 'var forecast = Enumerable.Range');
const webLine = lineOf('AspireShop.Web/Components/Pages/Weather.razor', 'forecasts = await WeatherApi.GetWeatherAsync');

try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    const status = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
    const startup = async () => (await status.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();

    await part('tree', async () => {
        await expandPath(win, tree, ['AspireShop']);
        await settle(win, tree);
        const names = (await rows(tree)).map(r => r.name);
        console.log(`      rows: ${JSON.stringify(names)}`);
        for (const p of ['AspireShop.AppHost', 'AspireShop.ServiceDefaults', 'AspireShop.ApiService', 'AspireShop.Web']) check(`the tree shows ${p}`, await rowByName(tree, p).count() > 0);
        console.log(`      startup project before any choice: "${await startup()}"`);
        const appHostMenu = await menuLabels(win, tree, 'AspireShop.AppHost');
        console.log(`      AppHost menu: ${JSON.stringify(appHostMenu)}`);
        check('Set as Startup Project is offered on the AppHost', appHostMenu.includes('Set as Startup Project'));
        const defaultsMenu = await menuLabels(win, tree, 'AspireShop.ServiceDefaults');
        check('Set as Startup Project is not offered on ServiceDefaults', !defaultsMenu.includes('Set as Startup Project'), JSON.stringify(defaultsMenu));
        const apiMenu = await menuLabels(win, tree, 'AspireShop.ApiService');
        console.log(`      ApiService offers Set as Startup Project: ${apiMenu.includes('Set as Startup Project')}`);
    });

    await part('startup', async () => {
        await contextMenu(win, tree, 'AspireShop.AppHost', ['Set as Startup Project']);
        const offered = await quickItems(win);
        console.log(`      profiles offered: ${JSON.stringify(offered)}`);
        check('the AppHost\'s launch profiles https and http are offered', offered.some(i => /^https\b/.test(i)) && offered.some(i => /^http\b/.test(i)), JSON.stringify(offered));
        if (await quickInput(win, 1)) await pickQuick(win, /^https\b/);
        check('the startup project is "AspireShop.AppHost: https"', await waitFor(async () => await startup() === 'AspireShop.AppHost: https', 30), await startup());
        const launchJson = join(folder, '.vscode/launch.json');
        await waitFor(async () => existsSync(launchJson), 10);
        console.log(`      launch.json:\n${existsSync(launchJson) ? readFileSync(launchJson, 'utf8').replace(/^/gm, '        ') : '(none)'}`);
        if (ASPIRE_EXT) {
            // The Aspire extension's own launch configuration beside ours
            const json = JSON.parse(readFileSync(launchJson, 'utf8').replace(/^\s*\/\/.*$/gm, ''));
            json.configurations.push({ type: 'aspire', request: 'launch', name: 'Aspire AppHost', program: '${workspaceFolder}/AspireShop.AppHost/AspireShop.AppHost.csproj' });
            writeFileSync(launchJson, JSON.stringify(json, null, 2));
        }
    });

    await part('breakpoints', async () => {
        check(`a breakpoint in AppHost.cs line ${appHostLine}`, await setBreakpoint('AspireShop.AppHost/AppHost.cs', appHostLine));
        check(`a breakpoint in ApiService Program.cs line ${apiLine}`, await setBreakpoint('AspireShop.ApiService/Program.cs', apiLine));
        check(`a breakpoint in Web Weather.razor line ${webLine}`, await setBreakpoint('AspireShop.Web/Components/Pages/Weather.razor', webLine));
    });

    let apiUrl;
    await part('F5', async () => {
        const started = Date.now();
        if (ASPIRE_EXT) {
            await runCommand(win, 'Debug: Select and Start Debugging');
            await pickQuick(win, /^Aspire AppHost/, 15);
        } else {
            await runCommand(win, 'Debug: Start Debugging');
        }
        // The AppHost's own breakpoint first (the build, the debugger's start)
        let state;
        const atAppHost = await waitFor(async () => { state = await pausedState(); return state.paused; }, 300);
        console.log(`      ${Math.round((Date.now() - started) / 1000)} s to the first stop: ${JSON.stringify(state)}`);
        // the statement spans two lines: the debugger may show its second
        check('the debugger stops at the breakpoint in AppHost.cs', atAppHost && state.file === 'AppHost.cs' && Math.abs(state.cursorLine - appHostLine) <= 1, JSON.stringify(state));
        if (atAppHost) await win.keyboard.press('F5');
        // The dashboard: its login line in the Debug Console
        let login = '';
        const dashboard = await waitFor(async () => /login\?t=/.test(login = await output('login?t=')), 180);
        const url = login.match(/https?:\/\/\S+\/login\?t=\w+/)?.[0];
        console.log(`      ${Math.round((Date.now() - started) / 1000)} s: dashboard lines: ${JSON.stringify(login.split('\n').filter(Boolean).slice(0, 4))}`);
        check('the Debug Console shows the dashboard\'s login URL with its token', dashboard && !!url, (await output('')).slice(-1500));
        if (url) console.log(`      GET ${url} -> ${await get(url)}`);
        await output('');
        // The services DCP started
        await waitFor(async () => named(processes(), 'AspireShop.ApiService').length > 0 && named(processes(), 'AspireShop.Web').length > 0, 120);
        const list = processes();
        console.log(`      processes: ${JSON.stringify(list.map(p => `${p.pid} ${p.cmd.slice(0, 140)}`), null, 1)}`);
        const api = named(list, 'AspireShop.ApiService/bin')[0] ?? named(list, 'AspireShop.ApiService')[0];
        check('ApiService runs (started by DCP)', !!api);
        await win.waitForTimeout(5000);
        const ports = api ? portsOf(api.pid) : [];
        console.log(`      ApiService ${api?.pid} listens on ${JSON.stringify(ports)}; its parent: ${api ? execSync(`ps -o ppid=,args= -p $(ps -o ppid= -p ${api.pid})`, { encoding: 'utf8' }).trim().slice(0, 120) : '-'}`);
        for (const port of ports) {
            for (const scheme of ['http', 'https']) {
                const status = await get(`${scheme}://localhost:${port}/health`, 3000);
                if (typeof status === 'number') { apiUrl = `${scheme}://localhost:${port}`; break; }
            }
            if (apiUrl) break;
        }
        console.log(`      ApiService URL: ${apiUrl}`);
        const xdg = existsSync(opened) ? readFileSync(opened, 'utf8').trim() : '';
        console.log(`      opened externally (serverReadyAction / launchBrowser): ${JSON.stringify(xdg.split('\n').filter(Boolean))}`);
        await showRunAndDebug();
        console.log(`      call stack (sessions) while running: ${JSON.stringify((await pausedState()).callStack)}`);
    });

    await part('breakpoint in ApiService', async () => {
        if (!apiUrl) throw new Error('no ApiService URL');
        const pending = get(`${apiUrl}/weatherforecast`, 60000);
        let state;
        const stopped = await waitFor(async () => { state = await pausedState(); return state.paused; }, 30);
        console.log(`      after GET /weatherforecast: ${JSON.stringify(state)}`);
        check('the debugger stops at the breakpoint in ApiService\'s Program.cs (a child process of the AppHost)', stopped && state.file === 'Program.cs', JSON.stringify(state));
        if (stopped) await win.keyboard.press('F5');
        console.log(`      GET /weatherforecast -> ${await pending}`);
    });

    await part('Stop', async () => {
        await stopAll();
        const t = Date.now();
        const gone = await waitFor(async () => processes().length === 0, 60);
        console.log(`      ${Math.round((Date.now() - t) / 1000)} s until the processes were gone; left: ${JSON.stringify(processes().map(p => p.cmd.slice(0, 100)))}`);
        check('Stop ends the AppHost, DCP and the services (within 60 s)', gone);
    });

    await part('Ctrl+F5', async () => {
        if (ASPIRE_EXT) {
            console.log('      (Aspire extension variant: Ctrl+F5 runs the selected configuration, "Aspire AppHost")');
        }
        await output('');
        await runCommand(win, 'Debug: Clear Console');
        await win.waitForTimeout(500);
        await runCommand(win, 'Debug: Run Without Debugging');
        let login = '';
        const dashboard = await waitFor(async () => /login\?t=/.test(login = await output('login?t=')), 240);
        console.log(`      dashboard lines: ${JSON.stringify(login.split('\n').filter(Boolean).slice(0, 2))}`);
        check('Ctrl+F5: the dashboard\'s login URL shows', dashboard, (await output('')).slice(-1500));
        const up = await waitFor(async () => named(processes(), 'AspireShop.ApiService').length > 0, 120);
        check('Ctrl+F5: ApiService runs', up);
        await showRunAndDebug();
        console.log(`      Ctrl+F5 call stack: ${JSON.stringify((await pausedState()).callStack)}`);
        await stopAll();
        const t = Date.now();
        const gone = await waitFor(async () => processes().length === 0, 60);
        console.log(`      Ctrl+F5 stop: ${Math.round((Date.now() - t) / 1000)} s until gone; left: ${JSON.stringify(processes().map(p => p.cmd.slice(0, 100)))}`);
        check('Ctrl+F5: Stop ends everything', gone);
    });
} finally {
    await app.close().catch(() => {});
    // Whatever this run started and is still there
    for (const p of processes()) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
    console.log(`work folder: ${work}`);
}
