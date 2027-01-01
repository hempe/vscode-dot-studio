// Side tour S-startup-profiles (check-startup-profiles.mjs, Linux only as the old check: the browser stand-in is an xdg-open script,
// Shop.Web's process is found by its port with `ss`): docs/run-and-debug.md, "Startup profiles (several startup projects)", "Start, stop
// and debug" and "Start without debugging with the Open VSX C# extension", with the C# extension (CI: Microsoft's, vsdbg; locally the Open
// VSX one, netcoredbg, where the extension runs "without debugging" projects itself). On the Contoso sample with a console app (Shop.Cli:
// writes started.json with its process id, whether a debugger is attached, its arguments and an environment variable, then loops) and
// Shop.Web on a free port (its `http` profile, launchBrowser on); a Directory.Build.targets logs every project's Build target into
// builds.log; a stand-in xdg-open (and BROWSER) records the URLs a browser would get. The profile "Web and Cli" in Contoso.slnLaunch.
// A lift and shift: each of the old check's three VS Code starts (with the sample's .vscode; without .vscode twice) is a VS Code of its own
// that the steps start and close (the first workspace must exist before its VS Code starts: no launch.json ever, no startup project ever
// set); the tour's own window stays idle. The netcoredbg assertions run with the Open VSX C# extension only (as the old check: CSHARP=open-vsx).
// - Select Startup Profile...: the status bar's picker offers "Startup Profile..." only once the .slnLaunch exists; the toolbar's Debug
//   dropdown has it and lists "Single: Shop.Web" and the profile; picked, the view title and the framework dropdown name the profile; the
//   Run and Debug dropdown shows Startup and not the hidden "Web and Cli: Shop.Web"
// - F5: one build of each project, two debug sessions, the breakpoint in Shop.Web stops, Shop.Cli runs without a debugger; Shift+F5 ends both
// - Ctrl+F5: both run without a debugger, the browser gets Shop.Web's URL; killing Shop.Cli leaves Shop.Web running, Stop ends it
// - switching Single and the profile; Set as Startup Project on Shop.Cli goes back to single; deleting the .slnLaunch brings that project back
// - Ctrl+F5 and the toolbar's Start arrow > Start Without Debugging; the project menu's Debug > Start New Instance / Start Without Debugging
// - launch profile fields typed in the Properties tab's Debug page reach the program
// - without .vscode: the profile only, F5 builds once and starts both; a launch.json as 0.1.1 wrote it; Single in Configure Startup
//   Projects: "F5 starts Shop.Web ..."; the profile picked and its file deleted: the message names Shop.Web and F5 starts it
import { execSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { recorded } from '../steps-lib.mjs';

/** lib.mjs (ctx.L), set by each step: the chapter must not import it at the top level (list-ids.mjs) */
let L;
// launch's { csharp: true } where VS Code is Microsoft's (CI), else the Open VSX one (netcoredbg), as the old check with CSHARP=open-vsx
const csharp = process.env.CODE_EXECUTABLE ? true : 'open-vsx';
const PROFILE = 'Web and Cli';
/** The VS Codes of the steps: A with the sample's .vscode, B without */
let A;
let B;
async function closeRun(run) {
    if (!run?.s) return;
    try { run.s.killLeftovers(); } catch { /* gone */ }
    await run.s.app.close().catch(() => {});
}
process.once('exit', () => { for (const run of [A, B]) try { run?.s?.killLeftovers(); } catch { /* gone */ } });

/** A port nothing listens on */
const freePort = () => new Promise(resolve => {
    const server = createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});
const portFree = port => new Promise(resolve => {
    const server = createServer().once('error', () => resolve(false)).once('listening', () => server.close(() => resolve(true)));
    server.listen(port, 'localhost');
});
const answers = url => fetch(url, { signal: AbortSignal.timeout(3000) }).then(r => r.status > 0, () => false);
const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

const CLI = `using System.Diagnostics;
using System.Text.Json;

var info = new Dictionary<string, object?>
{
    ["pid"] = Environment.ProcessId,
    ["debuggerAttached"] = Debugger.IsAttached,
    ["args"] = args,
    ["marker"] = Environment.GetEnvironmentVariable("MARKER"),
    ["location"] = typeof(Marker).Assembly.Location,
};
Console.WriteLine("SHOP-CLI-STARTED");
File.WriteAllText("started.json", JsonSerializer.Serialize(info));
var counter = 0;
while (true)
{
    counter++; // breakpoint
    Thread.Sleep(300);
}

class Marker { }
`;
const CLI_LINE = CLI.split('\n').findIndex(line => line.includes('// breakpoint')) + 1;
// Shop.Web stops before it listens: a debugger attached means the port does not answer until Continue
const WEB_LINE = readFileSync(join(import.meta.dirname, '../../../../../scripts/screenshots/sample/src/Shop.Web/Program.cs'), 'utf8').split('\n').findIndex(line => line.startsWith('var app = builder.Build()')) + 1;

const slnLaunch = JSON.stringify([{
    Name: PROFILE,
    Projects: [
        { Path: 'src\\Shop.Web\\Shop.Web.csproj', Action: 'Start' },
        { Path: 'src\\Shop.Cli\\Shop.Cli.csproj', Action: 'StartWithoutDebugging' },
    ],
}], null, 2);

/** The sample with Shop.Cli, Shop.Web on `port`, the build log and the browser stand-in; `vscode: false` drops its .vscode folder's launch.json and tasks.json */
async function workspace({ vscode = true } = {}) {
    const port = await freePort();
    const ws = L.prepareWorkspace({}, {
        'src/Shop.Cli/Shop.Cli.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${L.appFramework()}</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n</Project>\n`,
        'src/Shop.Cli/CliMain.cs': CLI,
        'Directory.Build.targets': '<Project>\n  <Target Name="LogBuild" AfterTargets="Build">\n    <WriteLinesToFile File="$(MSBuildThisFileDirectory)builds.log" Lines="$(MSBuildProjectName)" />\n  </Target>\n</Project>\n',
    });
    const slnx = join(ws.folder, 'Contoso.slnx');
    // Without Shop.Api and Shop.Storefront: they come before Shop.Web, which must stay the first project that can be started (the fallback)
    writeFileSync(slnx, readFileSync(slnx, 'utf8').replace(/ *<Project Path="src\/Shop\.(Api|Storefront)\/[^"]*" \/>\r?\n/g, ''));
    writeFileSync(slnx, readFileSync(slnx, 'utf8').replace('    <Project Path="src/Shop.Worker/Shop.Worker.csproj" />', '    <Project Path="src/Shop.Worker/Shop.Worker.csproj" />\n    <Project Path="src/Shop.Cli/Shop.Cli.csproj" />'));
    // One profile (no question on Set as Startup Project), on a free port, the browser opened when it listens
    writeFileSync(join(ws.folder, 'src/Shop.Web/Properties/launchSettings.json'), JSON.stringify({
        profiles: { http: { commandName: 'Project', launchBrowser: true, applicationUrl: `http://localhost:${port}`, environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' } } },
    }, null, 2));
    if (!vscode) {
        rmSync(join(ws.folder, '.vscode/launch.json'));
        rmSync(join(ws.folder, '.vscode/tasks.json'));
    } else {
        // The sample's launch.json names the profile "http" and port of the original; the extension writes it again on start
    }
    // No browser and no keyring: a stand-in xdg-open first in PATH that records the URL
    const bin = join(ws.work, 'bin');
    mkdirSync(bin, { recursive: true });
    const opened = join(ws.work, 'opened.log');
    writeFileSync(join(bin, 'xdg-open'), `#!/bin/sh\necho "$@" >> '${opened}'\nexit 0\n`);
    chmodSync(join(bin, 'xdg-open'), 0o755);
    execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
    return { ...ws, port, url: `http://localhost:${port}`, opened, bin };
}

/** Starts VS Code on the workspace and returns the helpers the parts share */
async function start(ws) {
    const saved = { PATH: process.env.PATH, BROWSER: process.env.BROWSER, DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS };
    process.env.PATH = `${ws.bin}:${process.env.PATH}`;
    process.env.BROWSER = join(ws.bin, 'xdg-open');
    process.env.DBUS_SESSION_BUS_ADDRESS = 'disabled:';
    let launched;
    try { launched = await L.launch(ws, { csharp, ...(csharp === true ? { microsoftOnly: true } : {}), args: ['--password-store=basic'] }); } finally {
        for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
    const { app, win } = launched;
    /** Polls until the condition holds or `seconds` have passed (a deadline: a slow condition counted 500 ms per look before) */
    const waitFor = async (condition, seconds) => {
        const deadline = Date.now() + seconds * 1000;
        for (;;) {
            if (await condition()) return true;
            if (Date.now() >= deadline) return false;
            await win.waitForTimeout(250);
        }
    };
    const cliJson = join(ws.folder, 'src/Shop.Cli/started.json');
    const cli = () => { try { return JSON.parse(readFileSync(cliJson, 'utf8')); } catch { return undefined; } };
    const builds = () => { try { return readFileSync(join(ws.folder, 'builds.log'), 'utf8').split('\n').filter(Boolean); } catch { return []; } };
    /** The Solution Explorer's title with its description (shown first: Run and Debug takes the same side bar) */
    const header = async () => {
        const pane = win.locator('.pane-header', { hasText: 'Solution Explorer' }).first();
        if (!await pane.isVisible().catch(() => false)) await L.openSolutionExplorer(win).catch(() => {});
        return pane.innerText({ timeout: 3000 }).then(text => text.replace(/\s+/g, ' '), () => '');
    };
    const launchJson = () => { try { return readFileSync(join(ws.folder, '.vscode/launch.json'), 'utf8'); } catch { return ''; } };
    const opened = () => existsSync(ws.opened) ? readFileSync(ws.opened, 'utf8') : '';
    const toolbar = win.locator('.debug-toolbar');
    const paused = async () => await win.locator('.monaco-editor .debug-top-stack-frame-line').count() > 0;
    const editor = () => win.locator('.editor-group-container.active .monaco-editor').first();
    const statusLine = async () => Number((await win.locator('.statusbar').innerText({ timeout: 3000 }).catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0);
    /** The path of the active editor's file, from its breadcrumbs (src › Shop.Web › Program.cs) */
    const activeTab = async () => (await win.locator('.editor-group-container.active .breadcrumbs-control').first().innerText({ timeout: 3000 }).catch(() => '')).replace(/\s+/g, ' ');
    const shopWeb = () => {
        // The Shop.Web process this run started, by the port it holds (Linux)
        const pid = execSync(`ss -ltnpH 'sport = :${ws.port}' || true`, { encoding: 'utf8' }).match(/pid=(\d+)/)?.[1];
        return pid ? Number(pid) : undefined;
    };
    /** Opens a file with Ctrl+P (the editor area first: the keys must not go to the webview), the cursor at the line */
    const openFile = async (path, line) => {
        await win.locator('.part.editor').first().click({ position: { x: 300, y: 300 } }).catch(() => {});
        await win.keyboard.press('Control+p');
        await win.keyboard.type(path);
        await win.waitForTimeout(1200); // deliberate: Quick Open's list fills
        await win.keyboard.press('Enter');
        await win.waitForTimeout(1500); // deliberate: the file opens
        await win.keyboard.press('Control+g');
        await win.keyboard.type(String(line));
        await win.keyboard.press('Enter');
        await win.waitForTimeout(500);
    };
    const breakpointAt = async (path, line) => {
        await openFile(path, line);
        const glyphs = () => editor().locator('.glyph-margin-widgets [class*="codicon-debug-breakpoint"]').count();
        await editor().locator('.view-lines').first().focus().catch(() => {});
        await win.keyboard.press('F9');
        return waitFor(async () => await glyphs() > 0, 5);
    };
    /** A key for VS Code (F5, Ctrl+F5, Shift+F5) with the focus in the editor, not in a webview */
    const key = async combo => {
        // No quick pick or menu left open, then the editor's text focused (a key pressed elsewhere, such as in a webview, is lost)
        await win.keyboard.press('Escape');
        if (!await editor().isVisible().catch(() => false)) await openFile('Shop.Web/Program.cs', 1);
        const focused =() => win.evaluate(() => !!document.activeElement?.closest('.editor-group-container.active .monaco-editor'));
        for (let i = 0; i < 10 && !await focused(); i++) {
            await editor().locator('.view-lines').first().click({ position: { x: 5, y: 5 } }).catch(() => {});
            await win.waitForTimeout(300);
        }
        if (!await focused()) console.log(`      ${combo}: the editor did not take the focus`);
        await win.keyboard.press(combo);
    };
    /** The Run and Debug view's dropdown: the selected entry and the entries it lists (labels without the folder, "Startup (Contoso)" is
     *  "Startup"); `pick` selects the entry that matches. VS Code 1.138 draws it as a label that opens an action widget; older ones as a select */
    const runAndDebug = async pick => {
        await L.runCommand(win, 'View: Show Run and Debug');
        const plain = text => text.replace(/\s+/g, ' ').trim().replace(/\s*\(Contoso\)$/, '');
        const label = win.locator('.part.sidebar .start-debug-action-item-dropdown-label').first();
        const select = win.locator('.part.sidebar .start-debug-action-item select').first();
        for (let i = 0; i < 40 && !await label.isVisible().catch(() => false) && !await select.isVisible().catch(() => false); i++) await win.waitForTimeout(250); // deliberate: a pause of the polling loop
        if (await select.isVisible().catch(() => false)) {
            const options = (await select.locator('option').evaluateAll(all => all.map(o => o.textContent))).map(plain);
            if (pick) {
                const index = options.findIndex(o => pick.test(o));
                if (index >= 0) await select.selectOption({ index });
                await win.waitForTimeout(500);
            }
            return { selected: plain(await select.evaluate(s => s.options[s.selectedIndex]?.textContent ?? '')), options };
        }
        if (!await label.isVisible().catch(() => false)) return { selected: '', options: [] };
        await label.click();
        const rows = win.locator('.action-widget .monaco-list-row');
        await rows.first().waitFor({ timeout: 5000 }).catch(() => {});
        const options = (await rows.evaluateAll(all => all.map(r => (r.querySelector('.title') ?? r).textContent))).map(plain);
        const index = pick ? options.findIndex(o => pick.test(o)) : -1;
        if (index >= 0) await rows.nth(index).click(); else await win.keyboard.press('Escape');
        await win.waitForTimeout(500);
        return { selected: plain(await win.locator('.part.sidebar .start-debug-action-item-label').first().innerText({ timeout: 3000 }).catch(() => '')), options };
    };
    const showSolutionExplorer = () => L.openSolutionExplorer(win);
    /**
     * The debug sessions: the debug toolbar's session list, which it has with more than one session. The Call Stack has a row per
     * session too, but it is a virtual list: below a paused session's threads and frames (six rows on screen) the next session's row
     * is not in the page (#184: only Shop.Web found on .NET 11 with netcoredbg, three runs of three, while the toolbar listed both).
     * With one session (no list in the toolbar) its row in the Call Stack.
     */
    const sessions = async () => {
        await L.runCommand(win, 'View: Show Run and Debug');
        let listed = [];
        await waitFor(async () => (listed = await win.locator('.debug-toolbar select option').allInnerTexts().catch(() => [])).length > 1, 5);
        const rows = listed.length > 1 ? listed : await win.locator('.debug-call-stack .monaco-list-row .session').allInnerTexts().catch(() => []);
        return rows.map(t => t.replace(/\s+/g, ' ').trim());
    };
    const debugConsole = async filter => {
        if (!await win.locator('.repl').isVisible().catch(() => false)) await win.keyboard.press('Control+Shift+y');
        const input = win.locator('.panel .viewpane-filter input').first();
        if (await input.isVisible().catch(() => false) && await input.inputValue().catch(() => '') !== filter) {
            await input.fill(filter);
            await win.waitForTimeout(500);
        }
        return (await win.locator('.repl .monaco-list-row').allInnerTexts().catch(() => [])).join('\n');
    };
    /** Shift+F5 (Stop) until no session is left; whether everything ended */
    const stopAll = async () => {
        const pids = [cli()?.pid, shopWeb()].filter(Boolean);
        for (let i = 0; i < 3 && await toolbar.isVisible().catch(() => false); i++) {
            await key('Shift+F5');
            await waitFor(async () => !await toolbar.isVisible().catch(() => false), 15);
        }
        const ended = !await toolbar.isVisible().catch(() => false);
        const gone = await waitFor(async () => pids.every(pid => !alive(pid)) && await portFree(ws.port), 30);
        return { ended, gone, pids };
    };
    const killLeftovers = () => {
        for (const pid of [cli()?.pid, shopWeb()]) if (pid && alive(pid)) { console.log(`      killing ${pid}, still running`); try { process.kill(pid); } catch { /* gone */ } }
    };
    /** Picks an entry of Select Startup Profile... (from the palette) */
    const selectProfile = async pattern => {
        await L.runCommand(win, '.NET: Select Startup Profile...');
        await L.pickQuick(win, pattern);
        await win.waitForTimeout(1500);
    };
    /**
     * What this window shows when a start brought nothing (the runner's failure screenshot and logs are of its own window, not this one):
     * the debug toolbar, an open quick pick, the notifications, the focused element, the startup project's status bar item, the
     * terminal's last lines; a screenshot of this window into PW_SHOTS
     */
    const why = async label => {
        const text = async locator => (await locator.allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim()).filter(Boolean);
        const shot = join(process.env.PW_SHOTS ?? L.tempRoot, `startup-profiles-${label}.png`);
        await win.screenshot({ path: shot }).catch(() => {});
        return JSON.stringify({
            debugging: await toolbar.isVisible().catch(() => false),
            quickPick: await text(win.locator('.quick-input-widget:visible .quick-input-title, .quick-input-widget:visible .monaco-list-row')),
            notifications: await text(win.locator('.notification-toast-container .notification-list-item-message')),
            focus: await win.evaluate(() => { const e = document.activeElement; return e ? `${e.tagName}.${String(e.className).slice(0, 80)}` : ''; }).catch(() => ''),
            startup: await text(win.locator('.statusbar-item[id$="shinobi.startupProject"]')),
            terminal: (await L.terminalText(win).catch(() => '')).slice(-600),
            builds: builds(),
            launchJson: launchJson().replace(/\s+/g, ' ').slice(0, 1500),
            startupPreBuild: (() => { try { return JSON.stringify(JSON.parse(readFileSync(join(ws.folder, '.vscode/tasks.json'), 'utf8')).tasks?.filter(task => /^StartupPreBuild/.test(task.label)).map(task => task.args)); } catch (error) { return String(error); } })(),
            // every started.json below the workspace (a Shop.Cli that ran in another folder), and the Shop.Cli processes with their folder
            startedFiles: execSync(`find '${ws.folder}' -name started.json -not -path '*/node_modules/*' 2>/dev/null || true`, { encoding: 'utf8' }).trim().split('\n').filter(Boolean),
            processes: execSync("pgrep -af 'Shop\\.Cli' || true", { encoding: 'utf8' }).trim().split('\n').filter(Boolean)
                .map(line => { const pid = line.split(' ')[0]; try { return `${line.slice(0, 160)} (in ${readlinkSync(`/proc/${pid}/cwd`)})`; } catch { return line.slice(0, 160); } }),
            logs: (() => { const to = join(process.env.PW_SHOTS ?? L.tempRoot, `startup-profiles-${label}-logs`); try { cpSync(join(ws.work, 'profile', 'logs'), to, { recursive: true }); return to; } catch (error) { return String(error); } })(),
            shot,
        });
    };
    return {
        app, win, waitFor, cli, cliJson, builds, header, launchJson, opened, toolbar, paused, statusLine, activeTab, shopWeb, openFile, breakpointAt,
        key, runAndDebug, showSolutionExplorer, sessions, debugConsole, stopAll, killLeftovers, selectProfile, why,
    };
}

/** Shop.Web's menu > Debug > the entry; a submenu that did not open in time is tried again */
async function debugMenu(tree, entry) {
    const win = tree.page();
    const menus = win.locator('.context-view .monaco-menu:visible');
    const item = (menu, label) => menu.locator('.action-item').filter({ has: win.locator('.action-label', { hasText: new RegExp(`^${label}$`) }) }).first();
    for (let attempt = 1; ; attempt++) {
        await L.rowByName(tree, 'Shop.Web').click({ button: 'right' });
        await menus.first().waitFor({ timeout: 8000 }).catch(() => {});
        await win.waitForTimeout(600);
        const debug = item(menus.first(), 'Debug');
        await debug.hover().catch(() => {});
        await win.waitForTimeout(800);
        // The submenu opens on hover; where it did not, the keyboard opens it
        if (await menus.count() < 2) {
            await debug.click().catch(() => {});
            await win.waitForTimeout(800);
        }
        const target = item(menus.last(), entry);
        if (await menus.count() >= 2 && await target.isVisible().catch(() => false)) {
            await target.hover();
            await win.waitForTimeout(300);
            await target.click();
            return;
        }
        await win.screenshot({ path: join(process.env.PW_SHOTS ?? L.tempRoot, `pw-debug-menu-${attempt}.png`) }).catch(() => {});
        console.log(`      Debug > ${entry}: the submenu did not open (menus ${await menus.count()}, items ${JSON.stringify(await menus.last().locator('.action-label').allTextContents().catch(() => []))}), again`);
        for (let i = 0; i < 3; i++) await win.keyboard.press('Escape');
        if (attempt >= 3) throw new Error(`Shop.Web > Debug > ${entry} did not open`);
        await win.waitForTimeout(1000);
    }
}

const resetRun = (ws, s) => {
    rmSync(s.cliJson, { force: true });
    rmSync(join(ws.folder, 'builds.log'), { force: true });
};


const launchJson011 = () => `{
    "version": "0.2.0",
    "configurations": [
        {
            "name": "${PROFILE}: Shop.Web",
            "type": "coreclr",
            "request": "launch",
            "program": "\${workspaceFolder}/src/Shop.Web/bin/Debug/${L.appFramework()}/Shop.Web.dll",
            "launchSettingsProfile": "http",
            "cwd": "\${workspaceFolder}/src/Shop.Web",
            "console": "integratedTerminal",
            "stopAtEntry": false
        },
        {
            "name": "${PROFILE}: Shop.Cli",
            "type": "coreclr",
            "request": "launch",
            "program": "\${workspaceFolder}/src/Shop.Cli/bin/Debug/${L.appFramework()}/Shop.Cli.dll",
            "cwd": "\${workspaceFolder}/src/Shop.Cli",
            "console": "integratedTerminal",
            "stopAtEntry": false,
            "noDebug": true
        }
    ],
    "compounds": [
        {
            "name": "Startup",
            "configurations": ["${PROFILE}: Shop.Web", "${PROFILE}: Shop.Cli"],
            "preLaunchTask": "StartupPreBuild",
            "stopAll": true
        }
    ]
}
`;

const FALLBACK = /F5 starts Shop\.Web, the first project of the solution that can be started/;
const SELECT_DEBUGGER = /C#|\.NET|coreclr|Select (a )?debugger/i;

export default {
    id: 'S-startup-profiles', title: 'Startup profiles: several startup projects, F5 and Ctrl+F5, switching, without .vscode',
    from: 'empty', only: ['linux'],
    leaves: 'nothing: the steps\' own VS Codes are closed',
    steps: [
        {
            id: 'S-startup-profiles.1', title: 'Contoso with Shop.Cli (Shop.Web on a free port, a build log, the browser stand-in) in a VS Code of its own; the startup project is Shop.Web', budget: 360,
            tour: { do: '(the sample with Shop.Cli, without Shop.Api and Shop.Storefront; VS Code started on it)', expect: 'The status bar says Shop.Web.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                L = ctx.L;
                await closeRun(A);
                const ws = await workspace();
                A = { ws, s: await start(ws) };
                const { win } = A.s;
                const tree = await A.s.showSolutionExplorer();
                await L.settle(win, tree);
                const item = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
                const statusText = async () => (await item.innerText({ timeout: 3000 }).catch(() => '')).replace(/\s+/g, ' ').trim();
                ctx.record('the-startup-project-is-shop-web', await A.s.waitFor(async () => await statusText() === 'Shop.Web', 60), await statusText());
            },
            expect: recorded(['the-startup-project-is-shop-web']),
        },
        {
            id: 'S-startup-profiles.2', title: 'Select Startup Profile... is offered once Contoso.slnLaunch exists; picked from the toolbar\'s Debug dropdown, the profile shows everywhere', budget: 240,
            tour: { do: 'Click the status bar item; write **Contoso.slnLaunch** (the profile Web and Cli); click it again; pick **Startup Profile...** in the toolbar\'s Debug dropdown > **Web and Cli**.', expect: 'The picker offers Startup Profile... only with the file; the view title says Debug · Web and Cli, the framework dropdown the profile; launch.json the Startup compound; Run and Debug shows Startup.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                L = ctx.L;
                const { ws, s } = A ?? {};
                if (!s) throw new Error('the first VS Code (with .vscode) did not start');
                const { win } = s;
                let tree = await s.showSolutionExplorer();
                const item = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
                await item.click();
                const before = await L.quickItems(win);
                await win.keyboard.press('Escape');
                ctx.record('without-a-slnlaunch-the-status-bar', before.length > 0 && !before.some(i => /Startup Profile/.test(i)), JSON.stringify(before));
                writeFileSync(join(ws.folder, 'Contoso.slnLaunch'), slnLaunch);
                await win.waitForTimeout(2000);
                let after = [];
                await s.waitFor(async () => {
                    await item.click();
                    after = await L.quickItems(win);
                    await win.keyboard.press('Escape');
                    return after.some(i => /Startup Profile/.test(i));
                }, 20);
                ctx.record('with-contoso-slnlaunch-it-offers-startup', after.some(i => /Startup Profile/.test(i)), JSON.stringify(after));
                // The toolbar's Debug dropdown (Solution Configuration) has Startup Profile..., which opens the same pick
                tree = await s.showSolutionExplorer();
                await tree.getByRole('button', { name: 'Solution Configuration' }).click();
                const entry = tree.getByRole('menuitem', { name: 'Startup Profile...' });
                ctx.record('the-toolbar-s-debug-dropdown-has', await entry.waitFor({ timeout: 5000 }).then(() => true, () => false));
                await entry.click();
                await s.waitFor(async () => (await L.quickItems(win)).length > 0, 10);
                const items = await L.quickItems(win);
                ctx.record('it-lists-single-shop-web-and', items.some(i => /^Single: Shop\.Web/.test(i)) && items.some(i => i.startsWith(PROFILE)), JSON.stringify(items));
                await L.pickQuick(win, new RegExp(`^${PROFILE}`));
                ctx.record('the-view-title-names-the-profile', await s.waitFor(async () => (await s.header()).includes(`Debug · ${PROFILE}`), 20), await s.header());
                const framework = tree.getByRole('button', { name: 'Target Framework or Startup Profile' });
                ctx.record('the-framework-dropdown-shows-the-profile', await s.waitFor(async () => (await framework.innerText({ timeout: 3000 }).catch(() => '')).includes(PROFILE), 10), await framework.innerText({ timeout: 3000 }).catch(() => ''));
                ctx.record('launch-json-has-the-startup-compound', await s.waitFor(async () => /"compounds"[\s\S]*"Startup"/.test(s.launchJson()) && s.launchJson().includes(`${PROFILE}: Shop.Cli`), 20), s.launchJson());
                // Shop.Web opens the browser (serverReadyAction): the C# extension's own modal certificate check is off in its entry
                const webEntry = s.launchJson().match(new RegExp(`\\{[^{}]*"name": "${PROFILE}: Shop\\.Web"[\\s\\S]*?"presentation"`))?.[0] ?? '';
                ctx.record('shop-web-has-serverreadyaction-and-checkfordevcert', webEntry.includes('"serverReadyAction"') && webEntry.includes('"checkForDevCert": false'), webEntry);
                const dropdown = await s.runAndDebug();
                console.log(`      Run and Debug: ${JSON.stringify(dropdown)}`);
                ctx.record('the-run-and-debug-dropdown-shows', dropdown.selected === 'Startup', JSON.stringify(dropdown));
                ctx.record('it-does-not-list-shop-web', !dropdown.options.some(o => o.startsWith(`${PROFILE}:`)), JSON.stringify(dropdown.options));
            },
            expect: recorded(['without-a-slnlaunch-the-status-bar', 'with-contoso-slnlaunch-it-offers-startup', 'the-toolbar-s-debug-dropdown-has', 'it-lists-single-shop-web-and', 'the-view-title-names-the-profile', 'the-framework-dropdown-shows-the-profile', 'launch-json-has-the-startup-compound', 'shop-web-has-serverreadyaction-and-checkfordevcert', 'the-run-and-debug-dropdown-shows', 'it-does-not-list-shop-web']),
        },
        {
            id: 'S-startup-profiles.3', title: 'F5 on the profile: one build, two sessions, Shop.Web stops at its breakpoint, Shop.Cli runs without a debugger; Shift+F5 ends both', budget: 600,
            tour: { do: 'Set breakpoints in Shop.Web\'s Program.cs and Shop.Cli\'s loop; **F5**; **F5** again; **Shift+F5**.', expect: 'Each project built once; Shop.Web stops at its breakpoint, Shop.Cli runs without a debugger; after Continue Shop.Web answers; Shift+F5 ends both apps.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                L = ctx.L;
                const { ws, s } = A ?? {};
                if (!s) throw new Error('the first VS Code (with .vscode) did not start');
                const { win } = s;
                let tree = await s.showSolutionExplorer();
                const item = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
                ctx.record('a-breakpoint-in-shop-web-before', await s.breakpointAt('Shop.Web/Program.cs', WEB_LINE));
                ctx.record('a-breakpoint-in-shop-cli-s', await s.breakpointAt('Shop.Cli/CliMain.cs', CLI_LINE));
                resetRun(ws, s);
                await s.key('F5');
                const stopped = await s.waitFor(s.paused, 300);
                if (!stopped) await L.screenshotFailure(win);
                ctx.record('f5-stops-at-the-breakpoint-in', stopped && /Shop\.Web/.test(await s.activeTab()) && await s.statusLine() === WEB_LINE, `${await s.activeTab()} Ln ${await s.statusLine()}`);
                ctx.record('shop-cli-runs-started-json', await s.waitFor(async () => !!s.cli(), 60));
                ctx.record('shop-cli-runs-without-a-debugger', s.cli()?.debuggerAttached === false, JSON.stringify(s.cli()));
                const builds = s.builds();
                console.log(`      builds: ${JSON.stringify(builds)}`);
                ctx.record('f5-built-the-solution-once-each', builds.filter(b => b === 'Shop.Web').length === 1 && builds.filter(b => b === 'Shop.Cli').length === 1 && builds.filter(b => b === 'Shop.Core').length === 1, JSON.stringify(builds));
                const sessions = await s.sessions();
                console.log(`      sessions: ${JSON.stringify(sessions)}`);
                ctx.record('two-debug-sessions-one-per-project', sessions.length === 2 && sessions.some(n => n.includes('Shop.Web')) && sessions.some(n => n.includes('Shop.Cli')), JSON.stringify(sessions));
                if (csharp === 'open-vsx') {
                    // the Debug Console shows the focused session's output: Shop.Cli's session picked in the debug toolbar, Shop.Web's again after
                    const focusSession = async name => {
                        const options = await win.locator('.debug-toolbar select option').allInnerTexts().catch(() => []);
                        const index = options.findIndex(o => o.includes(name));
                        if (index >= 0) await win.locator('.debug-toolbar select').first().selectOption({ index }).catch(() => {});
                    };
                    await focusSession('Shop.Cli');
                    ctx.record('netcoredbg-shop-cli-s-output-is', await s.waitFor(async () => (await s.debugConsole('SHOP-CLI-STARTED')).includes('SHOP-CLI-STARTED'), 20), await s.debugConsole(''));
                    await focusSession('Shop.Web');
                } else ctx.notApplicable('netcoredbg-shop-cli-s-output-is', 'Microsoft\'s debugger: a netcoredbg assertion (the old check ran it only with CSHARP=open-vsx)');
                // Continue: Shop.Web listens; Shop.Cli's breakpoint never stops it
                await s.key('F5');
                ctx.record('after-continue-shop-web-answers', await s.waitFor(() => answers(ws.url), 60));
                await win.waitForTimeout(2000); // deliberate: the breakpoint must NOT stop it; a stop would come within this
                ctx.record('the-breakpoint-in-shop-cli-is', !await s.paused(), `${await s.activeTab()} Ln ${await s.statusLine()}`);
                const { ended, gone, pids } = await s.stopAll();
                ctx.record('shift-f5-ends-both-sessions', ended);
                ctx.record('and-both-apps-processes-gone-port', gone);
            },
            expect: recorded(['a-breakpoint-in-shop-web-before', 'a-breakpoint-in-shop-cli-s', 'f5-stops-at-the-breakpoint-in', 'shop-cli-runs-started-json', 'shop-cli-runs-without-a-debugger', 'f5-built-the-solution-once-each', 'two-debug-sessions-one-per-project', 'netcoredbg-shop-cli-s-output-is', 'after-continue-shop-web-answers', 'the-breakpoint-in-shop-cli-is', 'shift-f5-ends-both-sessions', 'and-both-apps-processes-gone-port']),
        },
        {
            id: 'S-startup-profiles.4', title: 'Ctrl+F5 on the profile: both without a debugger, the browser gets Shop.Web\'s URL; Shop.Cli killed, Shop.Web runs on', budget: 480,
            tour: { do: 'Press **Ctrl+F5**; end Shop.Cli\'s process; **Stop**.', expect: 'Shop.Web answers without stopping, Shop.Cli runs without a debugger, the browser is asked for Shop.Web\'s URL; after Shop.Cli ends Shop.Web still runs.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                L = ctx.L;
                const { ws, s } = A ?? {};
                if (!s) throw new Error('the first VS Code (with .vscode) did not start');
                const { win } = s;
                let tree = await s.showSolutionExplorer();
                const item = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
                resetRun(ws, s);
                rmSync(ws.opened, { force: true });
                await s.key('Control+F5');
                ctx.record('ctrl-f5-shop-web-answers-its', await s.waitFor(() => answers(ws.url), 300));
                ctx.record('ctrl-f5-shop-cli-runs-without', await s.waitFor(async () => s.cli()?.debuggerAttached === false, 60), JSON.stringify(s.cli()));
                ctx.record('nothing-paused', !await s.paused());
                ctx.record('the-browser-gets', await s.waitFor(async () => s.opened().includes(`localhost:${ws.port}`), 30), s.opened() || '(no call)');
                if (csharp === 'open-vsx') {
                    ctx.record('netcoredbg-shop-web-s-output-is', await s.waitFor(async () => (await s.debugConsole('Now listening on')).includes(ws.url), 20), await s.debugConsole(''));
                } else ctx.notApplicable('netcoredbg-shop-web-s-output-is', 'Microsoft\'s debugger: a netcoredbg assertion (the old check ran it only with CSHARP=open-vsx)');
                // A project that ends on its own leaves the others running
                const cliPid = s.cli()?.pid;
                process.kill(cliPid);
                ctx.record('shop-cli-killed', await s.waitFor(async () => !alive(cliPid), 10));
                await win.waitForTimeout(3000); // deliberate: Shop.Web must keep running after Shop.Cli ends; a stop would come within this
                ctx.record('shop-web-still-answers', await answers(ws.url));
                ctx.record('its-session-stays-the-debug-toolbar', await s.toolbar.isVisible().catch(() => false));
                const { ended, gone } = await s.stopAll();
                ctx.record('stop-ends-shop-web', ended && gone);
            },
            expect: recorded(['ctrl-f5-shop-web-answers-its', 'ctrl-f5-shop-cli-runs-without', 'nothing-paused', 'the-browser-gets', 'netcoredbg-shop-web-s-output-is', 'shop-cli-killed', 'shop-web-still-answers', 'its-session-stays-the-debug-toolbar', 'stop-ends-shop-web']),
        },
        {
            id: 'S-startup-profiles.5', title: 'Switching between Single and the profile; Set as Startup Project on Shop.Cli; the .slnLaunch deleted', budget: 900,
            tour: { do: '**Select Startup Profile...** > Single: Shop.Web, then the profile; F5 twice; **Set as Startup Project** on Shop.Cli; the profile again; delete Contoso.slnLaunch.', expect: 'The title and launch.json follow each choice; F5 on the profile starts both, Run and Debug stays on Startup; with the file deleted Shop.Cli is the startup project again.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                L = ctx.L;
                const { ws, s } = A ?? {};
                if (!s) throw new Error('the first VS Code (with .vscode) did not start');
                const { win } = s;
                let tree = await s.showSolutionExplorer();
                const item = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
                await s.selectProfile(/^Single: Shop\.Web/);
                ctx.record('single-the-view-title-has-no', await s.waitFor(async () => !(await s.header()).includes(PROFILE), 20), await s.header());
                ctx.record('single-launch-json-has-the-single', await s.waitFor(async () => !/"compounds"[\s\S]*"Startup"/.test(s.launchJson()) && /Shop\.Web\.dll/.test(s.launchJson()), 20), s.launchJson());
                await s.selectProfile(new RegExp(`^${PROFILE}`));
                ctx.record('the-profile-again-the-view-title', await s.waitFor(async () => (await s.header()).includes(PROFILE), 20), await s.header());
                for (const round of ['first', 'second']) {
                    resetRun(ws, s);
                    await s.key('F5');
                    // The breakpoint in Shop.Web stops it
                    const stopped = await s.waitFor(s.paused, 300);
                    ctx.record('start-after-switching-f5-stops-in', stopped && /Shop\.Web/.test(await s.activeTab()), await s.activeTab());
                    ctx.record('start-shop-cli-runs', await s.waitFor(async () => !!s.cli(), 60));
                    const dropdown = await s.runAndDebug();
                    ctx.record('start-the-run-and-debug-dropdown', dropdown.selected === 'Startup', JSON.stringify(dropdown));
                    await s.key('F5');
                    const { ended, gone } = await s.stopAll();
                    ctx.record('start-shift-f5-ends-both', ended && gone);
                }
                tree = await s.showSolutionExplorer();
                await L.expandPath(win, tree, ['Contoso', 'src']);
                await L.contextMenu(win, tree, 'Shop.Cli', ['Set as Startup Project']);
                ctx.record('set-as-startup-project-on-shop', await s.waitFor(async () => !(await s.header()).includes(PROFILE), 20), await s.header());
                ctx.record('launch-json-starts-shop-cli', await s.waitFor(async () => /Shop\.Cli\.dll/.test(s.launchJson()) && !/"compounds"[\s\S]*"Startup"/.test(s.launchJson()), 20), s.launchJson());
                await s.selectProfile(new RegExp(`^${PROFILE}`));
                // the view title names the profile at once, launch.json gets its compound about 1.5 s later (the frameworks are looked up):
                // deleted before that, the single Shop.Cli entry of Set as Startup Project still on disk passed the wait below, the compound
                // came after it and the deletion's rewrite after Ctrl+F5 had started it ("Could not find launch configuration", S-startup-profiles.6,
                // Linux CI on .NET 11)
                const profileWritten = await s.waitFor(async () => (await s.header()).includes(PROFILE) && /"compounds"[\s\S]*"Startup"/.test(s.launchJson()), 20);
                ctx.record('the-profile-once-more', profileWritten, `${await s.header()} ${s.launchJson().replace(/\s+/g, ' ').slice(0, 400)}`);
                rmSync(join(ws.folder, 'Contoso.slnLaunch'));
                ctx.record('the-slnlaunch-deleted-shop-cli-the', await s.waitFor(async () => /Shop\.Cli\.dll/.test(s.launchJson()) && !/"compounds"[\s\S]*"Startup"/.test(s.launchJson()), 30), s.launchJson());
                ctx.record('and-the-view-title-has-no', await s.waitFor(async () => !(await s.header()).includes(PROFILE), 20), await s.header());
            },
            expect: recorded(['single-the-view-title-has-no', 'single-launch-json-has-the-single', 'the-profile-again-the-view-title', 'start-after-switching-f5-stops-in', 'start-shop-cli-runs', 'start-the-run-and-debug-dropdown', 'start-shift-f5-ends-both', 'set-as-startup-project-on-shop', 'launch-json-starts-shop-cli', 'the-profile-once-more', 'the-slnlaunch-deleted-shop-cli-the', 'and-the-view-title-has-no']),
        },
        {
            id: 'S-startup-profiles.6', title: 'Ctrl+F5, the toolbar\'s Start Without Debugging and the project menu\'s Debug > Start New Instance / Start Without Debugging', budget: 900,
            tour: { do: '**Ctrl+F5**; the Start arrow > **Start Without Debugging**; on Shop.Web **Debug** > **Start New Instance**, then **Start Without Debugging**.', expect: 'Shop.Cli runs without a debugger twice; Start New Instance starts Shop.Web in the debugger (its breakpoint stops), Start Without Debugging without.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                L = ctx.L;
                const { ws, s } = A ?? {};
                if (!s) throw new Error('the first VS Code (with .vscode) did not start');
                const { win } = s;
                let tree = await s.showSolutionExplorer();
                const item = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
                // Shop.Cli is the startup project now (above); its breakpoint is set
                resetRun(ws, s);
                await s.key('Control+F5');
                const ctrlF5 = await s.waitFor(async () => s.cli()?.debuggerAttached === false, 180);
                ctx.record('ctrl-f5-runs-shop-cli-without', ctrlF5, ctrlF5 ? JSON.stringify(s.cli()) : `started.json ${JSON.stringify(s.cli())}; ${await s.why('6-ctrl-f5')}`);
                await win.waitForTimeout(2000); // deliberate: without the debugger nothing may stop; a stop would come within this
                ctx.record('ctrl-f5-its-breakpoint-does-not', !await s.paused());
                let result = await s.stopAll();
                ctx.record('ctrl-f5-stop-ends-it', result.ended && result.gone);

                resetRun(ws, s);
                tree = await s.showSolutionExplorer();
                await L.solutionToolbar(win, tree).start('Start Without Debugging'); // Start's arrow, or the ... menu when Start moved there (#141)
                ctx.record('the-toolbar-s-start-arrow-start', await s.waitFor(async () => s.cli()?.debuggerAttached === false, 180), JSON.stringify(s.cli()));
                await win.waitForTimeout(2000); // deliberate: without the debugger nothing may stop; a stop would come within this
                ctx.record('its-breakpoint-does-not-stop-it', !await s.paused());
                result = await s.stopAll();
                ctx.record('stop-ends-it', result.ended && result.gone);

                // The project menu's Debug submenu on Shop.Web (not the startup project)
                tree = await s.showSolutionExplorer();
                await L.expandPath(win, tree, ['Contoso', 'src']);
                const labels = await L.menuLabels(win, tree, 'Shop.Web', 'Debug');
                ctx.record('shop-web-s-debug-submenu-has', labels.includes('Start New Instance') && labels.includes('Start Without Debugging'), JSON.stringify(labels));
                resetRun(ws, s);
                await debugMenu(tree, 'Start New Instance');
                const stopped = await s.waitFor(s.paused, 300);
                ctx.record('debug-start-new-instance-on-shop', stopped && /Shop\.Web/.test(await s.activeTab()), await s.activeTab());
                ctx.record('shop-cli-the-startup-project-is', !s.cli());
                await s.key('F5');
                ctx.record('after-continue-it-answers', await s.waitFor(() => answers(ws.url), 60));
                result = await s.stopAll();
                ctx.record('stop-ends-it-2', result.ended && result.gone);

                tree = await s.showSolutionExplorer();
                await debugMenu(tree, 'Start Without Debugging');
                ctx.record('debug-start-without-debugging-on-shop', await s.waitFor(() => answers(ws.url), 300));
                ctx.record('nothing-paused', !await s.paused());
                result = await s.stopAll();
                ctx.record('stop-ends-it-3', result.ended && result.gone);
            },
            expect: recorded(['ctrl-f5-runs-shop-cli-without', 'ctrl-f5-its-breakpoint-does-not', 'ctrl-f5-stop-ends-it', 'the-toolbar-s-start-arrow-start', 'its-breakpoint-does-not-stop-it', 'stop-ends-it', 'shop-web-s-debug-submenu-has', 'debug-start-new-instance-on-shop', 'shop-cli-the-startup-project-is', 'after-continue-it-answers', 'stop-ends-it-2', 'debug-start-without-debugging-on-shop', 'nothing-paused', 'stop-ends-it-3']),
        },
        {
            id: 'S-startup-profiles.7', title: 'Launch profile fields typed in the Properties tab\'s Debug page reach the program', budget: 600,
            tour: { do: 'On Shop.Cli **Properties** > **Debug**: **New profile** Run, arguments `--alpha beta`, `MARKER=from-the-tab`; on Shop.Web the App URL; **F5** on each.', expect: 'Shop.Cli gets the arguments and MARKER; Shop.Web answers on the new App URL, not on the old one.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                L = ctx.L;
                const { ws, s } = A ?? {};
                if (!s) throw new Error('the first VS Code (with .vscode) did not start');
                const { win } = s;
                let tree = await s.showSolutionExplorer();
                const item = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
                // Shop.Cli (the startup project) gets a profile with arguments and an environment variable, Shop.Web's http profile another URL
                tree = await s.showSolutionExplorer();
                await L.expandPath(win, tree, ['Contoso', 'src']);
                await L.contextMenu(win, tree, 'Shop.Cli', ['Properties']);
                let page = await L.findFrame(win, /Shop\.Cli\s+Configuration: Debug/, 30);
                await page.getByRole('tab', { name: 'Debug' }).click();
                await page.getByRole('button', { name: 'New profile' }).click();
                const name = page.getByLabel('Profile name');
                await name.fill('Run');
                await name.press('Enter');
                const cliSettings = () => { try { return readFileSync(join(ws.folder, 'src/Shop.Cli/Properties/launchSettings.json'), 'utf8'); } catch { return ''; } };
                ctx.record('shop-cli-a-profile-run-from', await s.waitFor(async () => /"Run"\s*:/.test(cliSettings()), 20), cliSettings());
                await page.getByLabel('Command line arguments').fill('--alpha beta');
                await page.getByLabel('Command line arguments').press('Enter');
                await page.getByLabel('Environment variables').fill('MARKER=from-the-tab');
                await page.getByLabel('Command line arguments').click(); // the text area is written when it loses the focus
                ctx.record('the-arguments-and-marker-are-in', await s.waitFor(async () => cliSettings().includes('--alpha beta') && cliSettings().includes('from-the-tab'), 20), cliSettings());
                const newPort = await freePort();
                const newUrl = `http://localhost:${newPort}`;
                tree = await s.showSolutionExplorer();
                await L.contextMenu(win, tree, 'Shop.Web', ['Properties']);
                page = await L.findFrame(win, /Shop\.Web\s+Configuration: Debug/, 30);
                await page.getByRole('tab', { name: 'Debug' }).click();
                await page.getByLabel('App URL').fill(newUrl);
                await page.getByLabel('App URL').press('Enter');
                const webSettings = () => readFileSync(join(ws.folder, 'src/Shop.Web/Properties/launchSettings.json'), 'utf8');
                ctx.record('shop-web-s-app-url-in', await s.waitFor(async () => webSettings().includes(newUrl), 20), webSettings());
                await L.runCommand(win, 'View: Close All Editors');

                resetRun(ws, s);
                await s.key('F5');
                ctx.record('f5-on-shop-cli-starts-it', await s.waitFor(async () => !!s.cli(), 300), JSON.stringify(s.cli()));
                ctx.record('with-the-arguments-from-the-tab', JSON.stringify(s.cli()?.args) === JSON.stringify(['--alpha', 'beta']), JSON.stringify(s.cli()));
                ctx.record('and-marker-from-the-tab', s.cli()?.marker === 'from-the-tab', JSON.stringify(s.cli()));
                // Its breakpoint stops it: continue is not needed, Stop ends it
                let result = await s.stopAll();
                ctx.record('stop-ends-it', result.ended && result.gone);

                tree = await s.showSolutionExplorer();
                await L.contextMenu(win, tree, 'Shop.Web', ['Set as Startup Project']);
                await s.waitFor(async () => /Shop\.Web\.dll/.test(s.launchJson()), 20);
                await s.key('F5');
                // The breakpoint before it listens stops it: Continue
                if (await s.waitFor(s.paused, 300)) await s.key('F5');
                ctx.record('f5-on-shop-web-it-answers', await s.waitFor(() => answers(newUrl), 120));
                ctx.record('and-not-on-the-old-one', !await answers(ws.url));
                if (csharp === 'open-vsx') ctx.record('netcoredbg-now-listening-on-in-the', await s.waitFor(async () => (await s.debugConsole('Now listening on')).includes(newUrl), 20), await s.debugConsole(''));
                else ctx.notApplicable('netcoredbg-now-listening-on-in-the', 'Microsoft\'s debugger: a netcoredbg assertion (the old check ran it only with CSHARP=open-vsx)');
                const pid = execSync(`ss -ltnpH 'sport = :${newPort}' || true`, { encoding: 'utf8' }).match(/pid=(\d+)/)?.[1];
                result = await s.stopAll();
                ctx.record('stop-ends-it-2', result.ended && await s.waitFor(async () => await portFree(newPort), 30));
                if (pid && alive(Number(pid))) process.kill(Number(pid));
            },
            expect: recorded(['shop-cli-a-profile-run-from', 'the-arguments-and-marker-are-in', 'shop-web-s-app-url-in', 'f5-on-shop-cli-starts-it', 'with-the-arguments-from-the-tab', 'and-marker-from-the-tab', 'stop-ends-it', 'f5-on-shop-web-it-answers', 'and-not-on-the-old-one', 'netcoredbg-now-listening-on-in-the', 'stop-ends-it-2']),
        },
        {
            id: 'S-startup-profiles.12', title: 'An Executable launch profile on Shop.Cli: Set as Startup Project offers it; F5 and Ctrl+F5 start its program with its arguments and variable', budget: 600,
            tour: { do: 'Add an Executable profile "Tool" to Shop.Cli\'s launchSettings.json (its apphost, `--tool $(Configuration)`, MARKER); **Set as Startup Project** > Tool; **F5**, **Shift+F5**, **Ctrl+F5**.', expect: 'The pick shows Tool with its program as written; the Startup configuration starts the apphost; F5 debugs it (its breakpoint stops it), Ctrl+F5 runs it without a debugger, both with `--tool Debug` and MARKER.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                L = ctx.L;
                const { ws, s } = A ?? {};
                if (!s) throw new Error('the first VS Code (with .vscode) did not start');
                const { win } = s;
                try {
                    // Shop.Cli's launchSettings.json (the Run profile of the step before) gets an Executable profile: its own apphost with other
                    // arguments, an environment variable and the project folder as working directory (where it writes started.json)
                    const settingsPath = join(ws.folder, 'src/Shop.Cli/Properties/launchSettings.json');
                    // The Properties tab writes the file with a byte order mark (as dotnet new does): kept
                    const text = readFileSync(settingsPath, 'utf8');
                    const bom = text.startsWith('\uFEFF') ? '\uFEFF' : '';
                    const settings = JSON.parse(text.slice(bom.length));
                    settings.profiles.Tool = {
                        commandName: 'Executable', executablePath: '$(TargetDir)Shop.Cli', commandLineArgs: '--tool $(Configuration)',
                        workingDirectory: '$(ProjectDir)', environmentVariables: { MARKER: 'from-executable' },
                    };
                    writeFileSync(settingsPath, bom + JSON.stringify(settings, null, 2));
                    const tree = await s.showSolutionExplorer();
                    await L.expandPath(win, tree, ['Contoso', 'src']);
                    await L.contextMenu(win, tree, 'Shop.Cli', ['Set as Startup Project']);
                    await s.waitFor(async () => (await L.quickItems(win)).length > 0, 15);
                    const items = await L.quickItems(win);
                    ctx.record('offers-executable-profile', items.some(item => /^Tool\b.*\$\(TargetDir\)Shop\.Cli/.test(item)), JSON.stringify(items));
                    await L.pickQuick(win, /^Tool\b/);
                    const program = join(ws.folder, 'src/Shop.Cli/bin/Debug', L.appFramework(), 'Shop.Cli');
                    ctx.record('startup-starts-apphost', await s.waitFor(async () => s.launchJson().includes(JSON.stringify(program).slice(1, -1)) && /"launchSettingsProfile":\s*"Tool"/.test(s.launchJson()), 20), s.launchJson());

                    resetRun(ws, s);
                    await s.key('F5');
                    ctx.record('f5-runs-executable', await s.waitFor(async () => !!s.cli(), 300), JSON.stringify(s.cli()));
                    ctx.record('f5-debugger-attached', s.cli()?.debuggerAttached === true, JSON.stringify(s.cli()));
                    ctx.record('f5-profile-arguments', JSON.stringify(s.cli()?.args) === JSON.stringify(['--tool', 'Debug']), JSON.stringify(s.cli()));
                    ctx.record('f5-environment-variable', s.cli()?.marker === 'from-executable', JSON.stringify(s.cli()));
                    ctx.record('shop-cli-built-first', s.builds().includes('Shop.Cli'), JSON.stringify(s.builds()));
                    ctx.record('breakpoint-stops-it', await s.waitFor(s.paused, 60));
                    let result = await s.stopAll();
                    ctx.record('f5-stop-ends-it', result.ended && result.gone);

                    resetRun(ws, s);
                    await s.key('Control+F5');
                    ctx.record('ctrl-f5-without-debugger', await s.waitFor(async () => s.cli()?.debuggerAttached === false, 180), JSON.stringify(s.cli()));
                    ctx.record('ctrl-f5-same-arguments', JSON.stringify(s.cli()?.args) === JSON.stringify(['--tool', 'Debug']) && s.cli()?.marker === 'from-executable', JSON.stringify(s.cli()));
                    result = await s.stopAll();
                    ctx.record('ctrl-f5-stop-ends-it', result.ended && result.gone);
                } finally {
                    await closeRun(A);
                    A = undefined;
                }
            },
            expect: recorded(['offers-executable-profile', 'startup-starts-apphost', 'f5-runs-executable', 'f5-debugger-attached', 'f5-profile-arguments', 'f5-environment-variable',
                'shop-cli-built-first', 'breakpoint-stops-it', 'f5-stop-ends-it', 'ctrl-f5-without-debugger', 'ctrl-f5-same-arguments', 'ctrl-f5-stop-ends-it']),
        },
        {
            id: 'S-startup-profiles.8', title: 'Without .vscode: Select Startup Profile... lists only the profile; F5 builds once and starts both', budget: 600,
            tour: { do: 'Open Contoso without .vscode and with Contoso.slnLaunch; **.NET: Select Startup Profile...** > Web and Cli; **F5**; **Shift+F5**.', expect: 'launch.json is written with the compound; Run and Debug shows Startup only; both projects start after one build.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                L = ctx.L;
                await closeRun(B);
                B = undefined;
                {
                    const ws = await workspace({ vscode: false });
                    writeFileSync(join(ws.folder, 'Contoso.slnLaunch'), slnLaunch);
                    B = { ws, s: await start(ws) };
                    await L.settle(B.s.win, await B.s.showSolutionExplorer());
                }
                const { ws, s } = B;
                const { win } = s;
                await L.runCommand(win, '.NET: Select Startup Profile...');
                await s.waitFor(async () => (await L.quickItems(win)).length > 0, 15);
                const items = await L.quickItems(win);
                ctx.record('no-vscode-select-startup-profile-lists', items.length === 1 && items[0].startsWith(PROFILE), JSON.stringify(items));
                await L.pickQuick(win, new RegExp(`^${PROFILE}`));
                ctx.record('the-view-title-names-the-profile', await s.waitFor(async () => (await s.header()).includes(PROFILE), 30), await s.header());
                ctx.record('launch-json-is-written-with-the', await s.waitFor(async () => /"compounds"[\s\S]*"Startup"/.test(s.launchJson()), 30), s.launchJson());
                const dropdown = await s.runAndDebug();
                console.log(`      Run and Debug: ${JSON.stringify(dropdown)}`);
                ctx.record('the-run-and-debug-dropdown-shows', dropdown.selected === 'Startup', JSON.stringify(dropdown));
                ctx.record('it-does-not-list-shop-web', dropdown.options.length > 0 && !dropdown.options.some(o => o.startsWith(`${PROFILE}:`)), JSON.stringify(dropdown.options));
                resetRun(ws, s);
                await s.key('F5');
                ctx.record('f5-starts-shop-web', await s.waitFor(() => answers(ws.url), 300));
                ctx.record('and-shop-cli', await s.waitFor(async () => !!s.cli(), 60), JSON.stringify(s.cli()));
                const builds = s.builds();
                ctx.record('f5-built-the-solution-once-each', ['Shop.Web', 'Shop.Cli', 'Shop.Core'].every(p => builds.filter(b => b === p).length === 1), JSON.stringify(builds));
                const { ended, gone } = await s.stopAll();
                ctx.record('shift-f5-stops-both', ended && gone);
            },
            expect: recorded(['no-vscode-select-startup-profile-lists', 'the-view-title-names-the-profile', 'launch-json-is-written-with-the', 'the-run-and-debug-dropdown-shows', 'it-does-not-list-shop-web', 'f5-starts-shop-web', 'and-shop-cli', 'f5-built-the-solution-once-each', 'shift-f5-stops-both']),
        },
        {
            id: 'S-startup-profiles.9', title: 'Without .vscode: a launch.json as 0.1.1 wrote it; picking the profile selects Startup in Run and Debug', budget: 180,
            tour: { do: 'Write a launch.json with the 0.1.1 entries, select **Web and Cli: Shop.Web** in Run and Debug; pick the profile again.', expect: 'Run and Debug switches to Startup and hides the project entries.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                L = ctx.L;
                const { ws, s } = B ?? {};
                if (!s) throw new Error('the second VS Code (no .vscode) did not start');
                const { win } = s;
                writeFileSync(join(ws.folder, '.vscode/launch.json'), launchJson011());
                await win.waitForTimeout(3000); // deliberate: VS Code reads launch.json a moment after it is written, with no sign in the window; runAndDebug then selects in it (input)
                const before = await s.runAndDebug(new RegExp(`^${PROFILE}: Shop\\.Web$`));
                console.log(`      after selecting the 0.1.1 entry: ${JSON.stringify(before)}`);
                ctx.record('the-0-1-1-entry-shop', before.selected === `${PROFILE}: Shop.Web`, JSON.stringify(before));
                await s.selectProfile(new RegExp(`^${PROFILE}`));
                await s.waitFor(async () => s.launchJson().includes('"hidden": true'), 20);
                let after;
                // Startup is selected before VS Code has read the rewritten launch.json (the 0.1.1 file had a Startup compound too): the
                // entries are hidden once it has (Linux CI on .NET 11: still listed right after the selection)
                await s.waitFor(async () => { after = await s.runAndDebug(); return after.selected === 'Startup' && !after.options.some(o => o.startsWith(`${PROFILE}:`)); }, 20);
                ctx.record('selecting-the-profile-again-switches-the', after?.selected === 'Startup', JSON.stringify(after));
                ctx.record('and-hides-shop-web', !after?.options.some(o => o.startsWith(`${PROFILE}:`)), JSON.stringify(after?.options));
            },
            expect: recorded(['the-0-1-1-entry-shop', 'selecting-the-profile-again-switches-the', 'and-hides-shop-web']),
        },
        {
            id: 'S-startup-profiles.10', title: 'Without .vscode: Single in Configure Startup Projects names Shop.Web; F5 starts it without asking for a debugger', budget: 480,
            tour: { do: '**.NET: Configure Startup Projects** > **Single startup project**; **F5**.', expect: '"F5 starts Shop.Web, the first project of the solution that can be started ..."; F5 starts Shop.Web, not Shop.Cli, without "Select a debugger".', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                L = ctx.L;
                const { ws, s } = B ?? {};
                if (!s) throw new Error('the second VS Code (no .vscode) did not start');
                const { win } = s;
                await L.clearToasts(win);
                await L.runCommand(win, '.NET: Configure Startup Projects');
                const page = await L.findFrame(win, /Configure Startup Projects/, 30);
                ctx.record('configure-startup-projects-opens', !!page);
                await page.getByRole('radio', { name: 'Single startup project' }).click();
                const toast = await L.waitForToast(win, FALLBACK, 30);
                ctx.record('single-f5-starts-shop-web-the', !!toast, JSON.stringify(await win.locator('.notification-toast').allInnerTexts().catch(() => [])));
                await L.runCommand(win, 'View: Close All Editors');
                resetRun(ws, s);
                await s.key('F5');
                // An expected "no": VS Code opens "Select a debugger" at once on F5 when nothing resolves; 5 s of looking at the pick as it
                // is NOW (quickItems' default waited 15 s for a pick per look: 150 s per step, 2026-12-30)
                const asked = await s.waitFor(async () => (await L.quickItems(win, 0)).some(i => SELECT_DEBUGGER.test(i)), 5);
                ctx.record('f5-asks-no-select-a-debugger', !asked, JSON.stringify(await L.quickItems(win, 0)));
                if (asked) await win.keyboard.press('Escape');
                ctx.record('f5-starts-shop-web', await s.waitFor(() => answers(ws.url), 300));
                ctx.record('and-not-shop-cli', !s.cli());
                const { ended, gone } = await s.stopAll();
                ctx.record('stop-ends-it', ended && gone);
                await closeRun(B);
                B = undefined;
            },
            expect: recorded(['configure-startup-projects-opens', 'single-f5-starts-shop-web-the', 'f5-asks-no-select-a-debugger', 'f5-starts-shop-web', 'and-not-shop-cli', 'stop-ends-it']),
        },
        {
            id: 'S-startup-profiles.11', title: 'Without .vscode: the profile picked, then its file deleted: Shop.Web as the fallback', budget: 600,
            tour: { do: 'Open Contoso without .vscode and with Contoso.slnLaunch; pick the profile; delete Contoso.slnLaunch; **F5**.', expect: '"F5 starts Shop.Web, the first project ..."; launch.json starts Shop.Web; F5 starts it without "Select a debugger".', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                L = ctx.L;
                const ws = await workspace({ vscode: false });
                writeFileSync(join(ws.folder, 'Contoso.slnLaunch'), slnLaunch);
                const s = await start(ws);
                const { win } = s;
                try {
                await L.settle(win, await s.showSolutionExplorer());
                await s.selectProfile(new RegExp(`^${PROFILE}`));
                ctx.record('the-profile-is-picked-before-any', await s.waitFor(async () => (await s.header()).includes(PROFILE), 30), await s.header());
                await L.clearToasts(win);
                rmSync(join(ws.folder, 'Contoso.slnLaunch'));
                const toast = await L.waitForToast(win, FALLBACK, 30);
                ctx.record('deleting-the-slnlaunch-f5-starts-shop', !!toast, JSON.stringify(await win.locator('.notification-toast').allInnerTexts().catch(() => [])));
                ctx.record('launch-json-starts-shop-web', await s.waitFor(async () => /Shop\.Web\.dll/.test(s.launchJson()) && !/"compounds"[\s\S]*"Startup"/.test(s.launchJson()), 20), s.launchJson());
                resetRun(ws, s);
                await s.key('F5');
                // An expected "no": VS Code opens "Select a debugger" at once on F5 when nothing resolves; 5 s of looking at the pick as it
                // is NOW (quickItems' default waited 15 s for a pick per look: 150 s per step, 2026-12-30)
                const asked = await s.waitFor(async () => (await L.quickItems(win, 0)).some(i => SELECT_DEBUGGER.test(i)), 5);
                ctx.record('f5-asks-no-select-a-debugger', !asked, JSON.stringify(await L.quickItems(win, 0)));
                if (asked) await win.keyboard.press('Escape');
                ctx.record('f5-starts-shop-web', await s.waitFor(() => answers(ws.url), 300));
                const { ended, gone } = await s.stopAll();
                ctx.record('stop-ends-it', ended && gone);
                } finally {
                    await closeRun({ s });
                }
            },
            expect: recorded(['the-profile-is-picked-before-any', 'deleting-the-slnlaunch-f5-starts-shop', 'launch-json-starts-shop-web', 'f5-asks-no-select-a-debugger', 'f5-starts-shop-web', 'stop-ends-it']),
        },
    ],
};
