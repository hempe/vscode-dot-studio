// docs/run-and-debug.md, "Blazor WebAssembly": F5 on a Blazor WebAssembly app debugs its code in the browser, in the real VS Code with
// the C# extension and a Chromium-based browser (locally whatever findChromiumBrowser finds first; on GitHub's runners Edge on both
// systems). The apps come from `dotnet new` (blazorwasm, and blazor -int WebAssembly) of the SDK on PATH (11 on the runners) in one .slnx;
// their Counter page counts once a second (Greeter.Next from a timer), so breakpoints hit without a click in the browser.
// Microsoft's C# extension:
// - Set as Startup Project on the standalone WasmApp asks for the profile; with "other" launch.json's Startup is a blazorwasm entry
//   with that profile's page (http://localhost:5299/counter) and the browser
// - F5 stops in Counter.razor's @code and in Greeter.cs, both in the browser's code (not the server's session); Stop ends the app,
//   also .NET 11's development server on Linux (#80)
// - Ctrl+F5 starts it without the debugger: it answers on 5299, opens the page in the default browser (a fake xdg-open here), and does
//   not stop at the breakpoints
// - the server of the Blazor Web App (WebApp): F5 stops in its Program.cs and, after Continue, in WebApp.Client's Counter.razor
// The Open VSX C# extension (netcoredbg), which debugs the browser's code only through the app's debugging proxy (#78):
// - with .NET 11's template (the Gateway, no proxy): a message says so, F5 runs the app without stopping, Stop ends it
// - with the DevServer package (.NET 10's template; swapped in on SDK 11): F5 turns csharp.wasm.debug.useVSDbg off in the workspace and
//   stops in Counter.razor
// On GitHub's Ubuntu runner Edge's sandbox helper is not setuid root, and Edge aborts at start ("The SUID sandbox helper binary was
// found, but is not configured correctly", run 50534939658): the check sets it up as Edge's package does, and says how long the browser
// takes to open its DevTools port (the C# extension waits 30 s)
import { execSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { launch, openSolutionExplorer, settle, check, part, contextMenu, expandPath, goToLine, pickQuick, runCommand, screenshotFailure, tempRoot, waitForToast, clearToasts, templateFramework } from './lib.mjs';

// The apps, once; each VS Code gets a copy
const source = mkdtempSync(join(tempRoot, 'shinobi-blazor-src-'));
const sh = (command, cwd = source) => execSync(command, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
sh(`dotnet new blazorwasm -n WasmApp -o WasmApp${templateFramework()}`);
sh(`dotnet new blazor -int WebAssembly -n WebApp -o web${templateFramework()}`);
renameSync(join(source, 'web', 'WebApp'), join(source, 'WebApp'));
renameSync(join(source, 'web', 'WebApp.Client'), join(source, 'WebApp.Client'));
rmSync(join(source, 'web'), { recursive: true, force: true });
const counter = (renderMode, namespace) => `@page "/counter"
${renderMode}
<p role="status">Current count: @currentCount</p>

@code {
    private int currentCount = 0;
    private System.Threading.Timer? timer;

    protected override void OnInitialized()
    {
        timer = new System.Threading.Timer(_ => InvokeAsync(Tick), null, 1000, 1000);
    }

    private void Tick()
    {
        currentCount = ${namespace}.Greeter.Next(currentCount);
        StateHasChanged();
    }
}
`;
const greeter = namespace => `namespace ${namespace};

public static class Greeter
{
    public static int Next(int value)
    {
        return value + 1;
    }
}
`;
const inspectUri = '{wsProtocol}://{url.hostname}:{url.port}/_framework/debug/ws-proxy?browser={browserInspectUri}';
const profile = (port, launchUrl) => ({ commandName: 'Project', launchBrowser: true, ...(launchUrl && { launchUrl }), inspectUri, applicationUrl: `http://localhost:${port}`, environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' } });
writeFileSync(join(source, 'WasmApp/Pages/Counter.razor'), counter('', 'WasmApp'));
writeFileSync(join(source, 'WasmApp/Greeter.cs'), greeter('WasmApp'));
writeFileSync(join(source, 'WasmApp/Properties/launchSettings.json'), JSON.stringify({ profiles: { http: profile(5298, 'counter'), other: profile(5299, 'counter') } }, null, 2));
// No prerendering: the counter runs in the browser only, not first on the server
writeFileSync(join(source, 'WebApp.Client/Pages/Counter.razor'), counter('@rendermode @(new InteractiveWebAssemblyRenderMode(prerender: false))', 'WebApp.Client'));
writeFileSync(join(source, 'WebApp.Client/Greeter.cs'), greeter('WebApp.Client'));
writeFileSync(join(source, 'WebApp/Properties/launchSettings.json'), JSON.stringify({ profiles: { http: profile(5297, 'counter') } }, null, 2));
sh('dotnet new sln -n Blazor --format slnx');
sh('dotnet sln Blazor.slnx add WasmApp/WasmApp.csproj WebApp/WebApp.csproj WebApp.Client/WebApp.Client.csproj');
sh('dotnet restore Blazor.slnx');
const lineOf = (file, text) => readFileSync(join(source, file), 'utf8').split(/\r?\n/).findIndex(line => line.includes(text)) + 1;
const COUNTER_LINE = lineOf('WasmApp/Pages/Counter.razor', 'Greeter.Next');
const GREETER_LINE = lineOf('WasmApp/Greeter.cs', 'return value + 1');
const PROGRAM_LINE = lineOf('WebApp/Program.cs', 'builder.Build()');

const portFree = port => new Promise(resolve => {
    const server = createServer().once('error', () => resolve(false)).once('listening', () => server.close(() => resolve(true)));
    server.listen(port, 'localhost');
});
const answers = url => fetch(url, { signal: AbortSignal.timeout(3000) }).then(r => r.status > 0, () => false);

/** A copy of the apps with a fake xdg-open (Ctrl+F5's page must not reach the desktop's browser) that writes down the URL */
function workspace() {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pwb-'));
    const folder = join(work, 'Blazor');
    cpSync(source, folder, { recursive: true });
    mkdirSync(join(folder, '.vscode'), { recursive: true });
    writeFileSync(join(folder, '.vscode/settings.json'), JSON.stringify({ 'shinobi.debug.console': 'internalConsole' }, null, 2));
    const bin = join(work, 'bin');
    mkdirSync(bin, { recursive: true });
    const opened = join(work, 'opened.txt');
    writeFileSync(join(bin, 'xdg-open'), `#!/bin/sh\necho "$1" >> "${opened}"\n`);
    chmodSync(join(bin, 'xdg-open'), 0o755);
    process.env.PATH = `${bin}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH}`;
    process.env.DBUS_SESSION_BUS_ADDRESS = 'disabled:';
    return { work, folder, opened };
}

/** The debugging of one VS Code window: breakpoints, F5, where it stopped */
function debugging(win, folder) {
    // A deadline, not a count of rounds: a round of stopsAt's condition takes a second or more (Windows CI run 53180295297: its
    // "300 s" took 615 s and used up the check's budget)
    const waitFor = async (condition, seconds) => {
        const deadline = Date.now() + seconds * 1000;
        do {
            if (await condition()) return true;
            await win.waitForTimeout(500); // deliberate: the pause between two looks
        } while (Date.now() < deadline);
        return false;
    };
    const replRows = async () => (await win.locator('.repl .monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(-25);
    /** The Debug Console of every debug session still listed (its session pick), after a failure */
    const debugConsole = async () => {
        await runCommand(win, 'Debug: Focus on Debug Console View').catch(() => {});
        await win.waitForTimeout(500); // deliberate: the view's rows render
        const pick = win.locator('.debug-console .monaco-select-box, .repl-session-picker select, .panel .monaco-select-box').first();
        const sessions = await pick.locator('option').allInnerTexts().catch(() => []);
        if (sessions.length < 2) return { [sessions[0] ?? 'console']: await replRows() };
        const consoles = {};
        for (const session of sessions) {
            await pick.selectOption({ label: session }).catch(() => {});
            await win.waitForTimeout(300); // deliberate: the rows of the picked session render
            consoles[session] = await replRows();
        }
        return consoles;
    };
    const editor = () => win.locator('.editor-group-container.active .monaco-editor').first();
    const glyphs = () => editor().locator('.glyph-margin-widgets [class*="codicon-debug-breakpoint"]').count();
    // Waits for each step (Quick Open's row of the file, its tab, the line): typed before Go to Line opened, the digits went into the
    // file. By its path: WasmApp and WebApp.Client both have a Counter.razor
    const openFile = async (file, line) => {
        const name = file.split('/').pop();
        const folder = file.split('/').slice(0, -1).join('\\');
        const quick = win.locator('.quick-input-widget');
        const firstRow = async () => (await quick.locator('.quick-input-list .monaco-list-row').first().innerText({ timeout: 1000 }).catch(() => '')).replace(/\//g, '\\');
        await win.keyboard.press('Control+p');
        await quick.waitFor({ state: 'visible', timeout: 10000 });
        await win.keyboard.type(file);
        if (!await waitFor(async () => { const row = await firstRow(); return row.includes(name) && row.includes(folder); }, 15)) throw new Error(`Quick Open shows no ${file}`);
        await win.keyboard.press('Enter');
        if (!await waitFor(async () => (await win.locator('.tabs-container .tab.active .label-name').first().innerText({ timeout: 1000 }).catch(() => '')).trim() === name, 15)) throw new Error(`${file} did not open`);
        if (!await goToLine(win, line)) throw new Error(`Go to Line did not reach line ${line} of ${file}`);
    };
    const setBreakpoint = async (file, line) => {
        await openFile(file, line);
        const before = await glyphs();
        // each file gets one breakpoint: one already there (Remove All Breakpoints did not reach it) would be toggled off by F9
        if (before > 0) {
            check(`a breakpoint in ${file} at line ${line} (already set)`, true);
            return;
        }
        await editor().locator('.view-lines').first().focus().catch(() => {});
        await win.keyboard.press('F9');
        check(`a breakpoint in ${file} at line ${line}`, await waitFor(async () => await glyphs() > before, 5));
    };
    const continueButton = win.locator('.debug-toolbar .codicon-debug-continue');
    const toolbar = win.locator('.debug-toolbar');
    const state = async () => ({
        paused: await continueButton.isVisible().catch(() => false),
        tab: (await win.locator('.tabs-container .tab.active .label-name').first().innerText().catch(() => '')).trim(),
        line: Number((await win.locator('.statusbar').innerText().catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0),
        stack: (await win.locator('.debug-call-stack .monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim()),
    });
    /** Waits for the stop in `file` at `line`; `where` 'browser' or 'server' is told by the session that paused */
    const stopsAt = async (label, file, line, where, seconds = 180) => {
        let now;
        // The browser that never came up ("Unable to launch browser: ... Could not find any debuggable target", Linux CI run 52580225804)
        // ends the wait at once: nothing stops in the browser's code after that, and the time budget went on waiting
        let browserFailed = '';
        const stopped = await waitFor(async () => {
            now = await state();
            if (where === 'browser') browserFailed = (await win.locator('.monaco-dialog-box').filter({ hasText: /Unable to launch browser/ }).first().innerText({ timeout: 500 }).catch(() => '')).replace(/\s+/g, ' ').trim();
            return (now.paused && now.tab === file && now.line === line) || !!browserFailed;
        }, seconds) && !browserFailed;
        if (browserFailed) {
            console.log(`      ${label}: the browser did not start: ${browserFailed}`);
            await win.locator('.monaco-dialog-box').getByRole('button', { name: 'Cancel' }).first().click().catch(() => {});
        }
        // Whether the server paused: its session ".NET Application Server" or one of its threads ("Main Thread", "Thread #...", netcoredbg's
        // "<No name>") says so. The browser's session is "Wasm Managed Debugger" (Microsoft's) or "<page> « Startup" (the debugging proxy),
        // which can be below the rows on screen when the server has many threads
        const pausedRow = now.stack.find(row => /paused on breakpoint/i.test(row)) ?? 'not on screen';
        const inServer = now.stack.some(row => /^(\.NET Application Server|Main Thread|Thread\b|<No name>).*paused/i.test(row));
        console.log(`      ${label}: ${JSON.stringify({ ...now, stack: now.stack.slice(0, 6) })}`);
        let consoles = {};
        if (!stopped) {
            await screenshotFailure(win);
            consoles = await debugConsole();
            console.log(`      debug console: ${JSON.stringify(consoles)}`);
            console.log(`      processes: ${appProcesses()}`);
        }
        // Known (#232): with Microsoft's C# extension on Windows, its Wasm debugger's session sometimes ends by itself before the browser
        // connects ("The program 'WasmApp.dll' has exited with code 0"), and the extension ends the app with it
        const wasmEnded = !stopped && where === 'browser' && (consoles['Wasm Managed Debugger'] ?? []).some(row => /The program '[^']*' has exited with code 0\b/.test(row));
        if (wasmEnded) {
            console.log(`XFAIL ${label}: stops in ${file} at line ${line} (known issue #232: the C# extension's Wasm debugger ended by itself before the browser connected)`);
            return false;
        }
        check(`${label}: stops in ${file} at line ${line}`, stopped, browserFailed || JSON.stringify(now));
        if (stopped) check(`${label}: in the ${where}'s code (${pausedRow})`, where === 'server' ? inServer : !inServer, JSON.stringify(now.stack));
        return stopped;
    };
    const stop = async port => {
        await runCommand(win, 'Debug: Stop');
        const ended = await waitFor(async () => !await toolbar.isVisible().catch(() => false), 60);
        check('Stop ends the debugging', ended);
        if (port) check(`the app is gone (port ${port} free)`, await waitFor(() => portFree(port), 30));
    };
    return { waitFor, setBreakpoint, stopsAt, stop, state, startup: () => JSON.parse(readFileSync(join(folder, '.vscode/launch.json'), 'utf8').replace(/^\s*\/\/.*$/gm, '')).configurations.find(c => c.name === 'Startup') };
}

/**
 * CI: whether the browser F5 uses opens its DevTools port when started as the JavaScript debugger starts it, and how fast (the C#
 * extension waits 30 s, its `timeout`). On GitHub's Ubuntu runner Edge aborted at once (run 50534939658): its sandbox helper is not
 * setuid root there, as Edge's package would set it up. Linux only: Edge started fine on the Windows runner, and the probe's Edge,
 * outliving a kill of its first process there, broke F5's browser (run 50541641636)
 */
async function browserStartup() {
    const sandbox = '/opt/microsoft/msedge/msedge-sandbox';
    if (process.platform === 'linux' && existsSync(sandbox)) {
        try {
            execSync(`sudo -n chown root:root ${sandbox} && sudo -n chmod 4755 ${sandbox}`, { stdio: ['ignore', 'pipe', 'pipe'] });
            console.log(`NOTE  ${sandbox} set up as setuid root (the runner image's was not)`);
        } catch (error) {
            console.log(`NOTE  could not set up ${sandbox}: ${String(error.stderr ?? error).trim()}`);
        }
    }
    const candidates = ['microsoft-edge', 'microsoft-edge-stable', 'google-chrome', 'google-chrome-stable', 'chromium', 'brave'].flatMap(name => {
        try { return [execSync(`command -v ${name}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()]; } catch { return []; }
    });
    const browser = candidates.find(file => existsSync(file));
    if (!browser) { console.log('NOTE  browser: none found'); return; }
    const profileDir = mkdtempSync(join(tempRoot, 'shinobi-browser-probe-'));
    const port = 9333;
    const { spawn } = await import('node:child_process');
    const started = Date.now();
    const child = spawn(browser, [`--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check', '--disable-dev-shm-usage', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
    let output = '';
    child.stdout.on('data', d => { output += d; });
    child.stderr.on('data', d => { output += d; });
    let exited;
    child.on('exit', code => { exited = code; });
    let version;
    while (Date.now() - started < 120000 && exited === undefined && !version) {
        version = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) }).then(r => r.json(), () => undefined);
        if (!version) await new Promise(resolve => setTimeout(resolve, 250)); // deliberate: the pause of the polling loop above (until the port answers or 120 s)
    }
    console.log(`NOTE  browser ${browser}: ${version ? `DevTools port open after ${((Date.now() - started) / 1000).toFixed(1)} s (${version.Browser})` : exited !== undefined ? `exited with ${exited} after ${((Date.now() - started) / 1000).toFixed(1)} s` : 'no DevTools port after 120 s'}`);
    if (!version) console.log(output.split(/\r?\n/).slice(0, 30).map(line => `      ${line}`).join('\n'));
    check('the browser starts and opens its DevTools port (what the C# extension waits for)', !!version);
    // the whole browser (its own process group), and wait until it is gone: a browser left running made F5's browser fail to attach
    // ("It looks like a browser is already running from an old debug session", Windows, run 50541641636)
    const killGroup = signal => { try { process.kill(-child.pid, signal); } catch { /* gone */ } };
    killGroup('SIGTERM');
    const portClosed = () => fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) }).then(() => false, () => true);
    for (let i = 0; i < 30 && !(exited !== undefined && await portClosed()); i++) await new Promise(resolve => setTimeout(resolve, 500));
    killGroup('SIGKILL');
    rmSync(profileDir, { recursive: true, force: true, maxRetries: 5 });
}
if (process.env.CI && process.platform === 'linux') await browserStartup();

/**
 * Linux: the page whose URL matches `url` in the browser F5 started (found by its DevTools port, which its command line names): its
 * text and a reload; undefined when there is none
 */
async function browserPage(url) {
    if (process.platform !== 'linux') return undefined;
    let ps = '';
    try { ps = execSync('ps -eo args', { stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch { return undefined; }
    for (const port of new Set([...ps.matchAll(/--remote-debugging-port=([1-9]\d*)/g)].map(m => m[1]))) {
        const pages = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) }).then(r => r.json(), () => []);
        const page = Array.isArray(pages) ? pages.find(t => t.type === 'page' && url.test(t.url)) : undefined;
        if (!page) continue;
        const ws = new WebSocket(page.webSocketDebuggerUrl);
        if (!await new Promise(resolve => { ws.onopen = () => resolve(true); ws.onerror = () => resolve(false); })) continue;
        let id = 0;
        const send = (method, params = {}) => new Promise(resolve => {
            const current = ++id;
            const timer = setTimeout(() => resolve(undefined), 3000);
            ws.addEventListener('message', e => { const m = JSON.parse(e.data); if (m.id === current) { clearTimeout(timer); resolve(m.result); } });
            ws.send(JSON.stringify({ id: current, method, params }));
        });
        const text = (await send('Runtime.evaluate', { expression: 'document.body ? document.body.innerText : ""', returnByValue: true }))?.result?.value ?? '';
        return { text, reload: async () => { await send('Page.reload'); ws.close(); }, close: () => ws.close() };
    }
    return undefined;
}

/** Adds `trace: true` to launch.json's Startup (the JavaScript debugger writes its log into the window's logs) */
function traceBrowser(folder) {
    const file = join(folder, '.vscode/launch.json');
    const launchJson = JSON.parse(readFileSync(file, 'utf8').replace(/^\s*\/\/.*$/gm, ''));
    // and no module loads in the Debug Console of the app's and the Wasm debugger's sessions (they get dotNetConfig): what they say
    // before they end stays in the rows the check reads
    for (const configuration of launchJson.configurations) {
        if (configuration.name !== 'Startup') continue;
        configuration.trace = true;
        configuration.dotNetConfig = { ...configuration.dotNetConfig, logging: { moduleLoad: false } };
    }
    writeFileSync(file, JSON.stringify(launchJson, null, 4));
}

/** Runs a PowerShell script on Windows (-EncodedCommand: no quoting through cmd.exe); its output */
const powershell = script => execSync(`powershell.exe -NoProfile -NonInteractive -EncodedCommand ${Buffer.from(script, 'utf16le').toString('base64')}`,
    { stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 }).toString();

/** Windows, after a failure: the app's processes (dotnet, the browser F5 started) with their command lines and who listens on its ports */
function appProcesses() {
    if (process.platform !== 'win32') return '(Windows only)';
    try {
        return '\n' + powershell(`Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(dotnet|msedge|vsdbg)' } | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.Name) $($_.CommandLine)" }
Get-NetTCPConnection -State Listen -LocalPort 5297,5298,5299 -ErrorAction SilentlyContinue | ForEach-Object { "listen $($_.LocalAddress):$($_.LocalPort) pid $($_.OwningProcess)" }`)
            .split(/\r?\n/).filter(line => line.trim() && !/msedge.*--type=/.test(line)).map(line => `        ${line.slice(0, 400)}`).join('\n');
    } catch (error) {
        return `not listed: ${String(error.message).split('\n')[0]}`;
    }
}

/** The processes the check's VS Code left: on Windows the browser F5 started (the JavaScript debugger's profile in a shinobi-pwt- folder),
 *  which a failed session leaves running ("It looks like a browser is already running from an old debug session" in the next part,
 *  Windows CI run 53189849673) */
const killLeftovers = work => {
    try {
        if (process.platform === 'win32') powershell("Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'msedge.exe' -and $_.CommandLine -match 'shinobi-pwt-' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }");
        else execSync(`pkill -f "${work}" || true`, { stdio: 'ignore' });
    } catch { /* none */ }
};

// Microsoft's C# extension
{
    const ws = workspace();
    const { app, win } = await launch(ws, { csharp: true, microsoftOnly: true, args: ['--password-store=basic'] });
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        await expandPath(win, tree, ['Blazor']);
        const d = debugging(win, ws.folder);

        await part('standalone: Set as Startup Project writes a blazorwasm entry', async () => {
            await contextMenu(win, tree, 'WasmApp', ['Set as Startup Project']);
            await pickQuick(win, /^other\b/);
            let startup;
            await d.waitFor(async () => { try { startup = d.startup(); } catch { /* not yet */ } return startup?.type === 'blazorwasm' && startup?.launchSettingsProfile === 'other'; }, 60);
            console.log(`      Startup: ${JSON.stringify(startup)}`);
            check('launch.json\'s Startup is a blazorwasm entry', startup?.type === 'blazorwasm', JSON.stringify(startup));
            check('with the profile "other" and its page', startup?.launchSettingsProfile === 'other' && startup?.url === 'http://localhost:5299/counter', JSON.stringify(startup));
            check('it runs the profile, built first', JSON.stringify(startup?.dotNetConfig?.args) === JSON.stringify(['run', '--launch-profile', 'other']) && startup?.dotNetConfig?.preLaunchTask === 'StartupPreBuild', JSON.stringify(startup?.dotNetConfig));
            check('a Chromium-based browser', ['chrome', 'edge'].includes(startup?.browser), JSON.stringify(startup));
            // Without it the C# extension took the first WebAssembly project of the workspace: WebApp.Client ("program ... does not exist")
            check('the WebAssembly project is named', startup?.projectPath === '${workspaceFolder}/WasmApp/WasmApp.csproj', JSON.stringify(startup));
        });

        await part('standalone: F5 stops in the browser\'s .razor and .cs', async () => {
            await d.setBreakpoint('WasmApp/Pages/Counter.razor', COUNTER_LINE);
            await d.setBreakpoint('WasmApp/Greeter.cs', GREETER_LINE);
            // PW_LOG: the JavaScript debugger's trace of the browser (the C# extension passes `trace` on to it) in the window's logs
            if (process.env.PW_LOG) traceBrowser(ws.folder);
            await runCommand(win, 'View: Show Run and Debug');
            await runCommand(win, 'Debug: Start Debugging');
            if (await d.stopsAt('F5 on WasmApp', 'Counter.razor', COUNTER_LINE, 'browser')) {
                // Continue by its command: F5 goes to a webview that has the focus (Windows CI run 53189849673: the hosted part stayed at
                // Program.cs after "F5", and Ctrl+Shift+P found the focus in a webview)
                await runCommand(win, 'Debug: Continue');
                await d.stopsAt('Continue', 'Greeter.cs', GREETER_LINE, 'browser', 60);
            }
            await d.stop(5299);
            // Windows: a browser whose session failed outlives Stop; the next part's F5 would find it (see killLeftovers)
            if (process.platform === 'win32') killLeftovers(ws.work);
        });

        await part('standalone: Ctrl+F5 starts it without the debugger', async () => {
            rmSync(ws.opened, { force: true });
            await win.keyboard.press('Control+F5');
            const up = await d.waitFor(() => answers('http://localhost:5299/'), 240);
            check('Ctrl+F5: the app answers on the profile\'s port 5299', up);
            const opened = await d.waitFor(async () => existsSync(ws.opened), 30);
            const urls = opened ? readFileSync(ws.opened, 'utf8').trim() : '';
            if (process.platform !== 'win32') check('the profile\'s page opens in the default browser', /^http:\/\/localhost:5299\/counter$/m.test(urls), urls);
            // The breakpoints are still set: without the debugger nothing stops
            await win.waitForTimeout(8000); // deliberate: without the debugger nothing may stop; a stop would come within this
            check('Ctrl+F5: it does not stop at the breakpoints', !(await d.state()).paused, JSON.stringify(await d.state()));
            await d.stop(5299);
            await runCommand(win, 'Debug: Remove All Breakpoints');
        });

        await part('hosted: F5 on a Blazor Web App stops in the server and in the client', async () => {
            // Run and Debug took the side bar: the Solution Explorer's webview is a new frame when it shows again
            const explorer = await openSolutionExplorer(win);
            await settle(win, explorer);
            await contextMenu(win, explorer, 'WebApp', ['Set as Startup Project']);
            let startup;
            await d.waitFor(async () => { try { startup = d.startup(); } catch { /* not yet */ } return startup?.hosted === true; }, 60);
            console.log(`      Startup: ${JSON.stringify(startup)}`);
            check('launch.json\'s Startup is a hosted blazorwasm entry', startup?.type === 'blazorwasm' && startup?.hosted === true && /WebApp\.dll$/.test(startup?.program ?? ''), JSON.stringify(startup));
            check('with the profile\'s URL for the server', startup?.env?.ASPNETCORE_URLS === 'http://localhost:5297', JSON.stringify(startup));
            check('and its client as the WebAssembly project', startup?.projectPath === '${workspaceFolder}/WebApp.Client/WebApp.Client.csproj', JSON.stringify(startup));
            await d.setBreakpoint('WebApp/Program.cs', PROGRAM_LINE);
            await d.setBreakpoint('WebApp.Client/Pages/Counter.razor', COUNTER_LINE);
            await runCommand(win, 'Debug: Start Debugging');
            if (await d.stopsAt('F5 on WebApp', 'Program.cs', PROGRAM_LINE, 'server')) {
                await runCommand(win, 'Debug: Continue'); // by its command, not F5 (see the standalone part)
                // The C# extension opens the browser as soon as the server's session starts, here before the server listens (it stops in
                // Program.cs first): the page is ERR_CONNECTION_REFUSED, and only the browser's own reload of an error page (Chromium: with
                // growing pauses, only while the tab is visible) loads the app (#183; Linux, net10.0 and net11.0 alike; docs/roadmap.md,
                // "Upstream fixes we can contribute"). Without that reload: a known bug, and the check reloads the page itself
                const atCounter = async () => { const now = await d.state(); return now.paused && now.tab === 'Counter.razor' && now.line === COUNTER_LINE; };
                if (!await d.waitFor(atCounter, 60)) {
                    const page = await browserPage(/localhost:5297/);
                    if (page && /ERR_CONNECTION_REFUSED/.test(page.text)) {
                        console.log('XFAIL the client\'s page loads by itself after Continue (known: the C# extension opened the browser before the server listened, ERR_CONNECTION_REFUSED; reloaded now)');
                        await page.reload();
                    } else page?.close();
                }
                await d.stopsAt('the client', 'Counter.razor', COUNTER_LINE, 'browser', 120);
            }
            await d.stop(5297);
            await runCommand(win, 'Debug: Remove All Breakpoints');
        });
    } finally {
        await app.close();
        killLeftovers(ws.work);
    }
}

// The Open VSX C# extension (netcoredbg, no vsdbg)
{
    const ws = workspace();
    const { app, win } = await launch(ws, { csharp: 'open-vsx', args: ['--password-store=basic'] });
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        await expandPath(win, tree, ['Blazor']);
        const d = debugging(win, ws.folder);
        const projectFile = join(ws.folder, 'WasmApp/WasmApp.csproj');
        const gateway = /Microsoft\.AspNetCore\.Components\.Gateway/.test(readFileSync(projectFile, 'utf8'));
        if (!gateway) console.log('NOTE  WasmApp has the DevServer (an SDK before 11): the part without the debugging proxy is skipped');
        else await part('Open VSX: .NET 11\'s template (no debugging proxy) runs without the browser debugger and says why', async () => {
            await contextMenu(win, tree, 'WasmApp', ['Set as Startup Project']);
            await pickQuick(win, /^http\b/);
            const toast = await waitForToast(win, /has no debugging proxy/, 60);
            check('a message says that WasmApp has no debugging proxy', !!toast, toast ? '' : 'no toast');
            let startup;
            await d.waitFor(async () => { try { startup = d.startup(); } catch { /* not yet */ } return startup?.type === 'dotnet-run'; }, 60);
            check('launch.json\'s Startup runs the app without the browser debugger', startup?.type === 'dotnet-run', JSON.stringify(startup));
            await clearToasts(win);
            await d.setBreakpoint('WasmApp/Pages/Counter.razor', COUNTER_LINE);
            await runCommand(win, 'View: Show Run and Debug');
            await runCommand(win, 'Debug: Start Debugging');
            check('F5: the app answers on the profile\'s port 5298', await d.waitFor(() => answers('http://localhost:5298/'), 240));
            await win.waitForTimeout(8000); // deliberate: nothing may stop in the browser's code; a stop would come within this
            check('F5: it does not stop in the browser\'s code', !(await d.state()).paused, JSON.stringify(await d.state()));
            await d.stop(5298);
            await runCommand(win, 'Debug: Remove All Breakpoints');
        });
        if (gateway) {
            // the DevServer for the next part, as in .NET 10's template: it has the debugging proxy
            writeFileSync(projectFile, readFileSync(projectFile, 'utf8').replace('Microsoft.AspNetCore.Components.Gateway', 'Microsoft.AspNetCore.Components.WebAssembly.DevServer'));
            sh('dotnet restore WasmApp/WasmApp.csproj', ws.folder);
        }
        await part('Open VSX: F5 on WasmApp stops in the browser\'s .razor', async () => {
            // Run and Debug took the side bar: the Solution Explorer's webview is a new frame when it shows again
            const explorer = await openSolutionExplorer(win);
            await settle(win, explorer);
            // after the part before, WasmApp is the startup project already: its menu has Set Launch Profile... instead
            await contextMenu(win, explorer, 'WasmApp', [gateway ? 'Set Launch Profile...' : 'Set as Startup Project']);
            await pickQuick(win, /^http\b/);
            await d.waitFor(async () => { try { return d.startup()?.type === 'blazorwasm'; } catch { return false; } }, 60);
            const settings = await d.waitFor(async () => /"csharp\.wasm\.debug\.useVSDbg":\s*false/.test(readFileSync(join(ws.folder, '.vscode/settings.json'), 'utf8')), 30);
            check('csharp.wasm.debug.useVSDbg is off in the workspace', settings, readFileSync(join(ws.folder, '.vscode/settings.json'), 'utf8'));
            await d.setBreakpoint('WasmApp/Pages/Counter.razor', COUNTER_LINE);
            await runCommand(win, 'View: Show Run and Debug');
            await runCommand(win, 'Debug: Start Debugging');
            await d.stopsAt('Open VSX: F5 on WasmApp', 'Counter.razor', COUNTER_LINE, 'browser');
            await d.stop(5298);
        });
    } finally {
        await app.close();
        killLeftovers(ws.work);
    }
}
rmSync(source, { recursive: true, force: true });
