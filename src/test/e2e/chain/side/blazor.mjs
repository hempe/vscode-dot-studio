// Side tour S-blazor (check-blazor-wasm-debug.mjs): docs/run-and-debug.md, "Blazor WebAssembly": F5 on a Blazor WebAssembly app debugs
// its code in the browser, with the C# extension and a Chromium-based browser (locally whatever the C# extension finds first; on GitHub's
// runners Edge). The apps come from `dotnet new` (blazorwasm, and blazor -int WebAssembly) in one .slnx; their Counter page counts once a
// second (Greeter.Next from a timer), so breakpoints hit without a click in the browser. A lift and shift: Microsoft's C# extension and the
// Open VSX one each in a VS Code of its own that the steps start and close (the tour's own window stays idle).
// Microsoft's C# extension:
// - Set as Startup Project on the standalone WasmApp asks for the profile; with "other" launch.json's Startup is a blazorwasm entry with
//   that profile's page (http://localhost:5299/counter) and the browser
// - F5 stops in Counter.razor's @code and in Greeter.cs, both in the browser's code; Stop ends the app (#80)
// - Ctrl+F5 starts it without the debugger: it answers on 5299, opens the page in the default browser (a stand-in xdg-open), no stop
// - the server of the Blazor Web App (WebApp): F5 stops in its Program.cs and, after Continue, in WebApp.Client's Counter.razor
// The Open VSX C# extension (netcoredbg), which debugs the browser's code only through the app's debugging proxy (#78):
// - with .NET 11's template (the Gateway, no proxy): a message says so, F5 runs the app without stopping, Stop ends it (only where the
//   template has the Gateway, as the old check)
// - with the DevServer package: F5 turns csharp.wasm.debug.useVSDbg off in the workspace and stops in Counter.razor
// Microsoft's debugger works only in Microsoft's VS Code (CODE_EXECUTABLE: CI): its steps need it, locally they are NOT RUN.
// CI on Linux: Edge's sandbox helper set up, and how long the browser takes to open its DevTools port (the C# extension waits 30 s).
import { execSync, spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { json, recorded } from '../steps-lib.mjs';
import { answers, portFree } from '../helpers/p8.mjs';
import { keepOwnWindow } from '../helpers/p1-find.mjs';
// PW_CSHARP_HOST: the Open VSX steps run with vscode-roslyn-host instead (lib/launch.mjs links only the host): its Blazor debugger
import { HOST } from '../helpers/host-loads.mjs';

/** The apps (made once by the first step) and the VS Codes of the steps */
let SRC;
let LINES = {};
let MS;
let OVSX;
const sh = (command, cwd) => execSync(command, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
const killLeftovers = work => { try { execSync(process.platform === 'win32' ? 'exit 0' : `pkill -f "${work}" || true`); } catch { /* none */ } };
async function closeRun(run) {
    if (!run) return;
    await run.app.close().catch(() => {});
    killLeftovers(run.ws.work);
}
process.once('exit', () => { for (const run of [MS, OVSX]) if (run) killLeftovers(run.ws.work); });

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

/** A copy of the apps with a stand-in xdg-open that writes down the URL; the VS Code started on it (its env set for the launch only) */
async function startOn(ctx, options) {
    const { L } = ctx;
    // a short name: macOS puts VS Code's IPC socket into the profile folder (lib/ipcHandle.mjs; 'shinobi-pw-blazor-' is one too many)
    const work = mkdtempSync(join(L.tempRoot, 'shinobi-pwb-'));
    const folder = join(work, 'Blazor');
    cpSync(SRC, folder, { recursive: true });
    mkdirSync(join(folder, '.vscode'), { recursive: true });
    writeFileSync(join(folder, '.vscode/settings.json'), JSON.stringify({ 'shinobi.debug.console': 'internalConsole' }, null, 2));
    const bin = join(work, 'bin');
    mkdirSync(bin, { recursive: true });
    const opened = join(work, 'opened.txt');
    writeFileSync(join(bin, 'xdg-open'), `#!/bin/sh\necho "$1" >> "${opened}"\n`);
    chmodSync(join(bin, 'xdg-open'), 0o755);
    const saved = { PATH: process.env.PATH, DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS };
    process.env.PATH = `${bin}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH}`;
    process.env.DBUS_SESSION_BUS_ADDRESS = 'disabled:';
    let launched;
    try { launched = await L.launch({ work, folder }, { ...options, args: ['--password-store=basic'] }); } finally {
        for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
    const ws = { work, folder, opened };
    const tree = await L.openSolutionExplorer(launched.win);
    await L.settle(launched.win, tree);
    await L.expandPath(launched.win, tree, ['Blazor']);
    return { ...launched, ws, tree };
}

/** The debugging of one VS Code window: breakpoints, F5, where it stopped (its assertions recorded into the step's ctx) */
function debugging(ctx, run) {
    const { win, ws } = run;
    const waitFor = (condition, seconds) => ctx.waitFor(condition, seconds, 500);
    const editor = () => win.locator('.editor-group-container.active .monaco-editor').first();
    const glyphs = () => editor().locator('.glyph-margin-widgets [class*="codicon-debug-breakpoint"]').count();
    const openFile = async (file, line) => {
        await win.keyboard.press('Control+p');
        await win.keyboard.type(file);
        await win.waitForTimeout(1500); // deliberate: Quick Open's list fills
        await win.keyboard.press('Enter');
        await win.waitForTimeout(2000); // deliberate: the file opens
        await win.keyboard.press('Control+g');
        await win.keyboard.type(String(line));
        await win.keyboard.press('Enter');
        await win.waitForTimeout(500); // deliberate: the cursor moves to the line
    };
    const setBreakpoint = async (file, line) => {
        await openFile(file, line);
        const before = await glyphs();
        // each file gets one breakpoint: one already there (Remove All Breakpoints did not reach it) would be toggled off by F9
        if (before > 0) {
            ctx.record('a-breakpoint-in-at-line-already', true, `${file}:${line}`);
            return;
        }
        await editor().locator('.view-lines').first().focus().catch(() => {});
        await win.keyboard.press('F9');
        ctx.record('a-breakpoint-in-at-line', await waitFor(async () => await glyphs() > before, 5), `${file}:${line}`);
    };
    /**
     * The breakpoint slug the step's files never needed, recorded as not applicable: "already" when every breakpoint was new (the old
     * check's case), the new one when every file had its breakpoint already (S-blazor.8 after .7 set Counter.razor's on .NET 11's
     * template, run 52831485440)
     */
    const breakpointsDone = () => {
        const unset = slug => /^not recorded/.test(ctx.recorded(slug).detail ?? '');
        if (unset('a-breakpoint-in-at-line-already')) ctx.notApplicable('a-breakpoint-in-at-line-already', 'no breakpoint was set before');
        else if (unset('a-breakpoint-in-at-line')) ctx.notApplicable('a-breakpoint-in-at-line', 'every breakpoint was set already');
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
    const stopsAt = async (label, file, line, where, seconds = 300) => {
        let now;
        const stopped = await waitFor(async () => { now = await state(); return now.paused && now.tab === file && now.line === line; }, seconds);
        const pausedRow = now.stack.find(row => /paused on breakpoint/i.test(row)) ?? 'not on screen';
        const inServer = now.stack.some(row => /^(\.NET Application Server|Main Thread|Thread\b|<No name>).*paused/i.test(row));
        ctx.record('stops-in-at-line', stopped, `${label}: ${json(now)}`);
        ctx.record('in-the-s-code', stopped && (where === 'server' ? inServer : !inServer), `${label} (${where}, ${pausedRow}): ${json(now.stack)}`);
        return stopped;
    };
    const stop = async port => {
        await ctx.L.runCommand(win, 'Debug: Stop');
        ctx.record('stop-ends-the-debugging', await waitFor(async () => !await toolbar.isVisible().catch(() => false), 60));
        ctx.record('the-app-is-gone-port-free', await waitFor(() => portFree(port), 30), String(port));
    };
    /**
     * Continue from the stop at `file`:`line`: the debug toolbar's Continue (the session it shows is the paused one, else it would show
     * Pause), until the window is no longer paused there. F5 pressed once in S-blazor.6 left the server paused in Program.cs for the
     * next three minutes (PR #220, run 52785300314): a key goes where the focus is, the button does not depend on it
     */
    const resume = async (file, line) => {
        const stillThere = async () => { const now = await state(); return now.paused && now.tab === file && now.line === line; };
        for (let attempt = 1; attempt <= 3; attempt++) {
            await continueButton.click({ timeout: 5000 }).catch(() => win.keyboard.press('F5'));
            if (await waitFor(async () => !await stillThere(), 10)) {
                if (attempt > 1) ctx.note(`Continue took ${attempt} clicks to leave ${file}:${line}`);
                return true;
            }
        }
        ctx.note(`still paused in ${file}:${line} after three clicks on Continue: ${json(await state())}`);
        return false;
    };
    /**
     * Waits for the stop in the browser's code (`stopsAt`), the page of `url` looked at after a minute without one: a page that did not
     * load (ERR_CONNECTION_REFUSED: the C# extension opened the browser before the app listened, #183) is reloaded; whatever else it shows
     * is noted, so a failure says what the browser had (PR #220, run 52785300314: S-blazor.4 waited five minutes with no stop and no clue)
     */
    const stopsInBrowserAt = async (label, file, line, url, seconds = 300) => {
        const atLine = async () => { const now = await state(); return now.paused && now.tab === file && now.line === line; };
        if (!await waitFor(atLine, 60)) {
            const page = await browserPage(url);
            if (!page) ctx.note(`${label}: no stop after 60 s and no browser page of ${url} (by the DevTools ports of the running browsers)`);
            else if (/ERR_CONNECTION_REFUSED/.test(page.text)) {
                ctx.note(`XFAIL #183: ${label}: the page did not load by itself (ERR_CONNECTION_REFUSED); reloaded`);
                await page.reload();
            } else {
                ctx.note(`${label}: no stop after 60 s; the page shows: ${page.text.replace(/\s+/g, ' ').trim().slice(0, 300)}`);
                page.close();
            }
        }
        return stopsAt(label, file, line, 'browser', Math.max(seconds - 60, 30));
    };
    const startup = () => JSON.parse(readFileSync(join(ws.folder, '.vscode/launch.json'), 'utf8').replace(/^\s*\/\/.*$/gm, '')).configurations.find(c => c.name === 'Startup');
    return { waitFor, setBreakpoint, breakpointsDone, stopsAt, stopsInBrowserAt, resume, stop, state, startup };
}

/** Linux: the page whose URL matches in the browser F5 started (found by its DevTools port): its text and a reload */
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

const BREAKPOINT_SLUGS = ['a-breakpoint-in-at-line', 'a-breakpoint-in-at-line-already'];
const STOP_SLUGS = ['stops-in-at-line', 'in-the-s-code', 'stop-ends-the-debugging', 'the-app-is-gone-port-free'];

export default {
    id: 'S-blazor', title: 'Blazor WebAssembly: F5 debugs the browser\'s code (both C# extensions)',
    from: 'empty',
    leaves: 'nothing: the steps\' own VS Codes are closed',
    steps: [
        {
            id: 'S-blazor.1', title: 'The apps from dotnet new: WasmApp (standalone) and WebApp with WebApp.Client, a counter that ticks, profiles on 5297-5299', budget: 420,
            tour: { do: '`dotnet new blazorwasm` and `dotnet new blazor -int WebAssembly` in one Blazor.slnx; Counter.razor ticks by Greeter.Next.', expect: 'The solution restores.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const { L } = ctx;
                SRC = mkdtempSync(join(ctx.ws.work, 'blazor-src-'));
                sh(`dotnet new blazorwasm -n WasmApp -o WasmApp${L.templateFramework()}`, SRC);
                sh(`dotnet new blazor -int WebAssembly -n WebApp -o web${L.templateFramework()}`, SRC);
                renameSync(join(SRC, 'web', 'WebApp'), join(SRC, 'WebApp'));
                renameSync(join(SRC, 'web', 'WebApp.Client'), join(SRC, 'WebApp.Client'));
                rmSync(join(SRC, 'web'), { recursive: true, force: true });
                writeFileSync(join(SRC, 'WasmApp/Pages/Counter.razor'), counter('', 'WasmApp'));
                writeFileSync(join(SRC, 'WasmApp/Greeter.cs'), greeter('WasmApp'));
                writeFileSync(join(SRC, 'WasmApp/Properties/launchSettings.json'), JSON.stringify({ profiles: { http: profile(5298, 'counter'), other: profile(5299, 'counter') } }, null, 2));
                // no prerendering: the counter runs in the browser only, not first on the server
                writeFileSync(join(SRC, 'WebApp.Client/Pages/Counter.razor'), counter('@rendermode @(new InteractiveWebAssemblyRenderMode(prerender: false))', 'WebApp.Client'));
                writeFileSync(join(SRC, 'WebApp.Client/Greeter.cs'), greeter('WebApp.Client'));
                writeFileSync(join(SRC, 'WebApp/Properties/launchSettings.json'), JSON.stringify({ profiles: { http: profile(5297, 'counter') } }, null, 2));
                sh('dotnet new sln -n Blazor --format slnx', SRC);
                sh('dotnet sln Blazor.slnx add WasmApp/WasmApp.csproj WebApp/WebApp.csproj WebApp.Client/WebApp.Client.csproj', SRC);
                sh('dotnet restore Blazor.slnx', SRC);
                const lineOf = (file, text) => readFileSync(join(SRC, file), 'utf8').split(/\r?\n/).findIndex(line => line.includes(text)) + 1;
                LINES = { counter: lineOf('WasmApp/Pages/Counter.razor', 'Greeter.Next'), greeter: lineOf('WasmApp/Greeter.cs', 'return value + 1'), program: lineOf('WebApp/Program.cs', 'builder.Build()') };
            },
            expect: [{ id: 'S-blazor.1/apps', check: async () => ({ ok: !!SRC && LINES.counter > 0 && LINES.greeter > 0 && LINES.program > 0, detail: json(LINES) }) }],
        },
        {
            id: 'S-blazor.2', title: 'CI on Linux: the browser starts and opens its DevTools port (Edge\'s sandbox helper set up as its package does)', budget: 180,
            only: ['linux'], needs: ['env:CI'],
            tour: { do: '(the runner\'s Edge started as the JavaScript debugger starts it)', expect: 'Its DevTools port answers.' },
            run: async ctx => {
                const sandbox = '/opt/microsoft/msedge/msedge-sandbox';
                if (existsSync(sandbox)) {
                    try { execSync(`sudo -n chown root:root ${sandbox} && sudo -n chmod 4755 ${sandbox}`, { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (error) { ctx.note(`could not set up ${sandbox}: ${String(error.stderr ?? error).trim()}`); }
                }
                const candidates = ['microsoft-edge', 'microsoft-edge-stable', 'google-chrome', 'google-chrome-stable', 'chromium', 'brave'].flatMap(name => {
                    try { return [execSync(`command -v ${name}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()]; } catch { return []; }
                });
                const browser = candidates.find(file => existsSync(file));
                if (!browser) { ctx.record('the-browser-starts-and-opens-its', false, 'no Chromium-based browser found'); return; }
                const profileDir = mkdtempSync(join(ctx.ws.work, 'browser-probe-'));
                const port = 9333;
                const started = Date.now();
                const child = spawn(browser, [`--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check', '--disable-dev-shm-usage', 'about:blank'], { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
                let exited;
                child.on('exit', code => { exited = code; });
                let version;
                await ctx.waitFor(async () => exited !== undefined || !!(version = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(2000) }).then(r => r.json(), () => undefined)), 120, 250);
                ctx.record('the-browser-starts-and-opens-its', !!version, `${browser}: ${version ? `DevTools port open after ${((Date.now() - started) / 1000).toFixed(1)} s` : `exited ${exited}`}`);
                const killGroup = signal => { try { process.kill(-child.pid, signal); } catch { /* gone */ } };
                killGroup('SIGTERM');
                const portClosed = () => fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(1000) }).then(() => false, () => true);
                await ctx.waitFor(async () => exited !== undefined && await portClosed(), 15);
                killGroup('SIGKILL');
            },
            expect: recorded(['the-browser-starts-and-opens-its']),
        },
        {
            id: 'S-blazor.3', title: "Microsoft's C# extension: Set as Startup Project on WasmApp with its profile \"other\" writes a blazorwasm entry", budget: 300, needs: ['env:CODE_EXECUTABLE'],
            tour: { do: 'Open Blazor with Microsoft\'s C# extension; right-click **WasmApp** > **Set as Startup Project**, pick **other**.', expect: 'launch.json\'s Startup: type blazorwasm, the profile other with http://localhost:5299/counter, a Chromium browser, WasmApp\'s project.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const { L } = ctx;
                await closeRun(MS);
                MS = await startOn(ctx, { csharp: true, microsoftOnly: true });
                const d = debugging(ctx, MS);
                await L.contextMenu(MS.win, MS.tree, 'WasmApp', ['Set as Startup Project']);
                await L.pickQuick(MS.win, /^other\b/);
                let startup;
                await d.waitFor(async () => { try { startup = d.startup(); } catch { /* not yet */ } return startup?.type === 'blazorwasm' && startup?.launchSettingsProfile === 'other'; }, 60);
                ctx.record('launch-json-s-startup-is-a', startup?.type === 'blazorwasm', json(startup));
                ctx.record('with-the-profile-other-and-its', startup?.launchSettingsProfile === 'other' && startup?.url === 'http://localhost:5299/counter', json(startup));
                ctx.record('it-runs-the-profile-built-first', json(startup?.dotNetConfig?.args) === json(['run', '--launch-profile', 'other']) && startup?.dotNetConfig?.preLaunchTask === 'StartupPreBuild', json(startup?.dotNetConfig));
                ctx.record('a-chromium-based-browser', ['chrome', 'edge'].includes(startup?.browser), json(startup));
                // without it the C# extension took the first WebAssembly project of the workspace: WebApp.Client
                ctx.record('the-webassembly-project-is-named', startup?.projectPath === '${workspaceFolder}/WasmApp/WasmApp.csproj', json(startup));
            },
            expect: recorded(['launch-json-s-startup-is-a', 'with-the-profile-other-and-its', 'it-runs-the-profile-built-first', 'a-chromium-based-browser', 'the-webassembly-project-is-named']),
        },
        {
            id: 'S-blazor.4', title: "F5 on WasmApp stops in the browser's Counter.razor and Greeter.cs; Stop ends the app", budget: 480, needs: ['env:CODE_EXECUTABLE'],
            tour: { do: 'Breakpoints in Counter.razor (Greeter.Next) and Greeter.cs; **F5**; **F5** at the first stop; **Debug: Stop**.', expect: 'The debugger stops in both, in the browser\'s code; Stop frees port 5299.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                if (!MS) throw new Error('Microsoft\'s VS Code did not start');
                const { L } = ctx;
                const d = debugging(ctx, MS);
                await d.setBreakpoint('WasmApp/Pages/Counter.razor', LINES.counter);
                await d.setBreakpoint('WasmApp/Greeter.cs', LINES.greeter);
                d.breakpointsDone();
                await L.runCommand(MS.win, 'View: Show Run and Debug');
                await L.runCommand(MS.win, 'Debug: Start Debugging');
                if (await d.stopsInBrowserAt('F5 on WasmApp', 'Counter.razor', LINES.counter, /localhost:5299/)) {
                    await d.resume('Counter.razor', LINES.counter);
                    await d.stopsAt('Continue', 'Greeter.cs', LINES.greeter, 'browser', 60);
                }
                if (ctx.failing()) await keepOwnWindow(ctx, MS, MS.ws.work, 'microsoft');
                await d.stop(5299);
            },
            expect: recorded([...BREAKPOINT_SLUGS, ...STOP_SLUGS]),
        },
        {
            id: 'S-blazor.5', title: 'Ctrl+F5 starts WasmApp without the debugger: port 5299, the page in the default browser, no stop', budget: 360, needs: ['env:CODE_EXECUTABLE'],
            tour: { do: 'Press **Ctrl+F5**; **Debug: Stop**.', expect: 'The app answers on 5299; the default browser gets http://localhost:5299/counter; the breakpoints do not stop it.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                if (!MS) throw new Error('Microsoft\'s VS Code did not start');
                const { L } = ctx;
                const d = debugging(ctx, MS);
                rmSync(MS.ws.opened, { force: true });
                await MS.win.keyboard.press('Control+F5');
                ctx.record('ctrl-f5-the-app-answers-on', await d.waitFor(() => answers('http://localhost:5299/'), 240));
                const opened = await d.waitFor(async () => existsSync(MS.ws.opened), 30);
                const urls = opened ? readFileSync(MS.ws.opened, 'utf8').trim() : '';
                // the stand-in browser (an xdg-open that writes the URL down) is Linux's: Windows and macOS open the default browser through the
                // system (macOS's LaunchServices, run 51839554126), which a check cannot read
                if (process.platform === 'linux') ctx.record('the-profile-s-page-opens-in', /^http:\/\/localhost:5299\/counter$/m.test(urls), urls);
                else ctx.notApplicable('the-profile-s-page-opens-in', 'the stand-in browser that records the URL is Linux only');
                // the breakpoints are still set: without the debugger nothing stops
                await MS.win.waitForTimeout(8000); // deliberate: without the debugger nothing may stop; a stop would come within this
                ctx.record('ctrl-f5-it-does-not-stop', !(await d.state()).paused, json(await d.state()));
                await d.stop(5299);
                await L.runCommand(MS.win, 'Debug: Remove All Breakpoints');
            },
            expect: recorded(['ctrl-f5-the-app-answers-on', 'the-profile-s-page-opens-in', 'ctrl-f5-it-does-not-stop', 'stop-ends-the-debugging', 'the-app-is-gone-port-free']),
        },
        {
            id: 'S-blazor.6', title: 'The Blazor Web App: a hosted blazorwasm entry; F5 stops in the server\'s Program.cs, then in the client\'s Counter.razor', budget: 600, needs: ['env:CODE_EXECUTABLE'],
            tour: { do: 'Right-click **WebApp** > **Set as Startup Project**; breakpoints in WebApp/Program.cs and WebApp.Client\'s Counter.razor; **F5**, **F5**.', expect: 'A hosted blazorwasm entry with the server\'s URL and the client project; the stops in the server, then in the browser.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                if (!MS) throw new Error('Microsoft\'s VS Code did not start');
                const { L } = ctx;
                const d = debugging(ctx, MS);
                try {
                    // Run and Debug took the side bar: the Solution Explorer's webview is a new frame when it shows again
                    const explorer = await L.openSolutionExplorer(MS.win);
                    await L.settle(MS.win, explorer);
                    await L.contextMenu(MS.win, explorer, 'WebApp', ['Set as Startup Project']);
                    let startup;
                    await d.waitFor(async () => { try { startup = d.startup(); } catch { /* not yet */ } return startup?.hosted === true; }, 60);
                    ctx.record('launch-json-s-startup-is-a-hosted', startup?.type === 'blazorwasm' && startup?.hosted === true && /WebApp\.dll$/.test(startup?.program ?? ''), json(startup));
                    ctx.record('with-the-profile-s-url-for', startup?.env?.ASPNETCORE_URLS === 'http://localhost:5297', json(startup));
                    ctx.record('and-its-client-as-the-webassembly', startup?.projectPath === '${workspaceFolder}/WebApp.Client/WebApp.Client.csproj', json(startup));
                    await d.setBreakpoint('WebApp/Program.cs', LINES.program);
                    await d.setBreakpoint('WebApp.Client/Pages/Counter.razor', LINES.counter);
                    d.breakpointsDone();
                    await L.runCommand(MS.win, 'Debug: Start Debugging');
                    if (await d.stopsAt('F5 on WebApp', 'Program.cs', LINES.program, 'server')) {
                        await d.resume('Program.cs', LINES.program);
                        // #183: the C# extension opens the browser before the server listens; without the browser's own reload the page stays
                        // ERR_CONNECTION_REFUSED (known): reloaded there
                        await d.stopsInBrowserAt('the client', 'Counter.razor', LINES.counter, /localhost:5297/, 180);
                    }
                    if (ctx.failing()) await keepOwnWindow(ctx, MS, MS.ws.work, 'microsoft');
                    await d.stop(5297);
                    await L.runCommand(MS.win, 'Debug: Remove All Breakpoints');
                } finally {
                    await closeRun(MS);
                    MS = undefined;
                }
            },
            expect: recorded(['launch-json-s-startup-is-a-hosted', 'with-the-profile-s-url-for', 'and-its-client-as-the-webassembly', ...BREAKPOINT_SLUGS, ...STOP_SLUGS]),
        },
        {
            id: 'S-blazor.7', title: 'The Open VSX C# extension with .NET 11\'s template (no debugging proxy): a message says why; F5 runs the app without the browser debugger', budget: 480,
            tour: { do: 'Open Blazor with the Open VSX C# extension; **Set as Startup Project** on WasmApp, **http**; a breakpoint in Counter.razor; **F5**; **Debug: Stop**.', expect: '"... has no debugging proxy"; launch.json\'s Startup is dotnet-run; the app answers on 5298 and does not stop.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const { L } = ctx;
                await closeRun(OVSX);
                OVSX = await startOn(ctx, { csharp: 'open-vsx' });
                const projectFile = join(OVSX.ws.folder, 'WasmApp/WasmApp.csproj');
                OVSX.gateway = /Microsoft\.AspNetCore\.Components\.Gateway/.test(readFileSync(projectFile, 'utf8'));
                const slugs = ['a-message-says-that-wasmapp-has', 'launch-json-s-startup-runs-the', 'f5-the-app-answers-on-the', 'f5-it-does-not-stop-in', ...BREAKPOINT_SLUGS, 'stop-ends-the-debugging', 'the-app-is-gone-port-free'];
                if (!OVSX.gateway) {
                    // the DevServer (a template before .NET 11): the old check skipped this part too
                    for (const slug of slugs) ctx.notApplicable(slug, 'WasmApp has the DevServer (a template before .NET 11): not this case');
                    return;
                }
                const d = debugging(ctx, OVSX);
                await L.contextMenu(OVSX.win, OVSX.tree, 'WasmApp', ['Set as Startup Project']);
                await L.pickQuick(OVSX.win, /^http\b/);
                const toast = await L.waitForToast(OVSX.win, /has no debugging proxy/, 60);
                ctx.record('a-message-says-that-wasmapp-has', !!toast, toast ? '' : 'no toast');
                let startup;
                await d.waitFor(async () => { try { startup = d.startup(); } catch { /* not yet */ } return startup?.type === 'dotnet-run'; }, 60);
                ctx.record('launch-json-s-startup-runs-the', startup?.type === 'dotnet-run', json(startup));
                await L.clearToasts(OVSX.win);
                await d.setBreakpoint('WasmApp/Pages/Counter.razor', LINES.counter);
                d.breakpointsDone();
                await L.runCommand(OVSX.win, 'View: Show Run and Debug');
                await L.runCommand(OVSX.win, 'Debug: Start Debugging');
                ctx.record('f5-the-app-answers-on-the', await d.waitFor(() => answers('http://localhost:5298/'), 240));
                await OVSX.win.waitForTimeout(8000); // deliberate: nothing may stop in the browser's code; a stop would come within this
                ctx.record('f5-it-does-not-stop-in', !(await d.state()).paused, json(await d.state()));
                await d.stop(5298);
                await L.runCommand(OVSX.win, 'Debug: Remove All Breakpoints');
            },
            expect: recorded(['a-message-says-that-wasmapp-has', 'launch-json-s-startup-runs-the', 'f5-the-app-answers-on-the', 'f5-it-does-not-stop-in', ...BREAKPOINT_SLUGS, 'stop-ends-the-debugging', 'the-app-is-gone-port-free']),
        },
        {
            id: 'S-blazor.8', title: 'The Open VSX C# extension with the DevServer: F5 turns csharp.wasm.debug.useVSDbg off and stops in Counter.razor', budget: 480,
            tour: { do: '(WasmApp with the DevServer package) **Set Launch Profile...** / **Set as Startup Project** on WasmApp, **http**; **F5**; **Debug: Stop**.', expect: 'The workspace gets "csharp.wasm.debug.useVSDbg": false; the debugger stops in Counter.razor in the browser\'s code.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                if (!OVSX) throw new Error('the Open VSX VS Code did not start');
                const { L } = ctx;
                const d = debugging(ctx, OVSX);
                try {
                    const projectFile = join(OVSX.ws.folder, 'WasmApp/WasmApp.csproj');
                    if (OVSX.gateway) {
                        // the DevServer, as in .NET 10's template: it has the debugging proxy
                        writeFileSync(projectFile, readFileSync(projectFile, 'utf8').replace('Microsoft.AspNetCore.Components.Gateway', 'Microsoft.AspNetCore.Components.WebAssembly.DevServer'));
                        sh('dotnet restore WasmApp/WasmApp.csproj', OVSX.ws.folder);
                    }
                    const explorer = await L.openSolutionExplorer(OVSX.win);
                    await L.settle(OVSX.win, explorer);
                    // after the step before, WasmApp is the startup project already: its menu has Set Launch Profile... instead
                    await L.contextMenu(OVSX.win, explorer, 'WasmApp', [OVSX.gateway ? 'Set Launch Profile...' : 'Set as Startup Project']);
                    await L.pickQuick(OVSX.win, /^http\b/);
                    await d.waitFor(async () => { try { return d.startup()?.type === 'blazorwasm'; } catch { return false; } }, 60);
                    if (HOST) {
                        // vscode-roslyn-host's Blazor debugger brings its own proxy: nothing of the Open VSX extension's is turned off
                        ctx.record('no-usevsdbg-setting', !/useVSDbg/.test(readFileSync(join(OVSX.ws.folder, '.vscode/settings.json'), 'utf8')), readFileSync(join(OVSX.ws.folder, '.vscode/settings.json'), 'utf8'));
                    } else {
                        const settings = await d.waitFor(async () => /"csharp\.wasm\.debug\.useVSDbg":\s*false/.test(readFileSync(join(OVSX.ws.folder, '.vscode/settings.json'), 'utf8')), 30);
                        ctx.record('csharp-wasm-debug-usevsdbg-is-off', settings, readFileSync(join(OVSX.ws.folder, '.vscode/settings.json'), 'utf8'));
                    }
                    await d.setBreakpoint('WasmApp/Pages/Counter.razor', LINES.counter);
                    d.breakpointsDone();
                    await L.runCommand(OVSX.win, 'View: Show Run and Debug');
                    await L.runCommand(OVSX.win, 'Debug: Start Debugging');
                    await d.stopsAt('Open VSX: F5 on WasmApp', 'Counter.razor', LINES.counter, 'browser');
                    await d.stop(5298);
                } finally {
                    await closeRun(OVSX);
                    OVSX = undefined;
                }
            },
            expect: recorded([HOST ? 'no-usevsdbg-setting' : 'csharp-wasm-debug-usevsdbg-is-off', ...BREAKPOINT_SLUGS, ...STOP_SLUGS]),
        },
    ],
};
