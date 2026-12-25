// docs/run-and-debug.md, "Startup profiles (several startup projects)", "Start, stop and debug" and "Start without debugging with the Open
// VSX C# extension", with the C# extension (CI: Microsoft's, vsdbg; locally and with CSHARP=open-vsx: muhammad-sammy.csharp, netcoredbg,
// where the extension runs "without debugging" projects itself). On the Contoso sample with a console app the check adds (Shop.Cli: writes
// started.json with its process id, whether a debugger is attached, its arguments and an environment variable, then loops) and Shop.Web
// on a free port (its `http` profile, launchBrowser on). A Directory.Build.targets logs every project's Build target into builds.log, so a
// build is counted; a stand-in xdg-open (and BROWSER) records the URLs a browser would get.
// The profile "Web and Cli" in Contoso.slnLaunch: Shop.Web Start, Shop.Cli StartWithoutDebugging.
// - Select Startup Profile...: the status bar's picker offers "Startup Profile..." only once the .slnLaunch exists; the toolbar's Debug
//   dropdown has it and lists "Single: Shop.Web" and the profile; picked, the view title and the framework dropdown name the profile; the
//   Run and Debug dropdown shows Startup and not the hidden "Web and Cli: Shop.Web"
// - F5: one build of each project, two debug sessions, the breakpoint in Shop.Web stops, Shop.Cli runs without a debugger (its breakpoint
//   is not hit, Debugger.IsAttached false; with netcoredbg its output is in the Debug Console); Shift+F5 ends both (port free, processes gone)
// - Ctrl+F5: both run without a debugger (Shop.Web answers although its breakpoint is set before it listens), the browser gets Shop.Web's URL;
//   killing Shop.Cli leaves Shop.Web running, Stop ends it
// - switching (manual-testing "Startup profiles, switching"): Single, the profile again: F5 still starts both and the Run and Debug dropdown
//   stays on Startup, also after a second start; Set as Startup Project on Shop.Cli goes back to single; deleting the .slnLaunch brings that
//   project back
// - Ctrl+F5 and the toolbar's Start arrow > Start Without Debugging run the single startup project without a debugger; the project menu's
//   Debug > Start New Instance starts it in the debugger (its breakpoint stops), Debug > Start Without Debugging does not
// - launch profile fields typed in the Properties tab's Debug page (manual-testing "A launch profile's fields edited in the tab"): Shop.Cli's
//   arguments and MARKER reach the program, Shop.Web answers on the App URL typed there
// A second and third start without .vscode (manual-testing "F5 on a startup profile ..." and "Startup fallback"):
// - no launch.json, no startup project ever set: Select Startup Profile... lists the profile only; picked, the Run and Debug dropdown shows
//   Startup, F5 builds once and starts both, Shift+F5 stops both; a launch.json as 0.1.1 wrote it (the project entries visible) with
//   "Web and Cli: Shop.Web" selected: picking the profile again selects Startup; Single in Configure Startup Projects: "F5 starts Shop.Web ..."
//   and F5 starts it without "Select a debugger"
// - the same without .vscode, the profile picked and its file deleted: the message names Shop.Web and F5 starts it
// CSHARP=open-vsx runs it with the Open VSX C# extension (manual-testing "Start without debugging with the Open VSX C# extension").
import { execSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, settle, check, part, runCommand, quickItems, pickQuick, contextMenu, expandPath,
    waitForToast, clearToasts, screenshotFailure, findFrame, menuLabels, rowByName, tempRoot, appFramework, solutionToolbar,
} from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

// Linux only: the browser stand-in is an xdg-open script, Shop.Web's process is found by its port with `ss`
if (process.platform !== 'linux') {
    console.log('SKIP  check-startup-profiles.mjs runs on Linux only (xdg-open stand-in, ss)');
    process.exit(0);
}
// launch's { csharp: true } (CI installs Microsoft's for it), or the Open VSX one with CSHARP=open-vsx
const csharp = process.env.CSHARP === 'open-vsx' ? 'open-vsx' : true;
const PROFILE = 'Web and Cli';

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
const WEB_LINE = readFileSync(join(import.meta.dirname, '../../../scripts/screenshots/sample/src/Shop.Web/Program.cs'), 'utf8').split('\n').findIndex(line => line.startsWith('var app = builder.Build()')) + 1;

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
    const ws = prepareWorkspace({}, {
        'src/Shop.Cli/Shop.Cli.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${tfm}</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n</Project>\n`,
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
    process.env.PATH = `${ws.bin}:${process.env.PATH}`;
    process.env.BROWSER = join(ws.bin, 'xdg-open');
    process.env.DBUS_SESSION_BUS_ADDRESS = 'disabled:';
    const { app, win } = await launch(ws, { csharp, args: ['--password-store=basic'] });
    const waitFor = async (condition, seconds) => {
        for (let i = 0; i < seconds * 2; i++) {
            if (await condition()) return true;
            await win.waitForTimeout(500);
        }
        return false;
    };
    const cliJson = join(ws.folder, 'src/Shop.Cli/started.json');
    const cli = () => { try { return JSON.parse(readFileSync(cliJson, 'utf8')); } catch { return undefined; } };
    const builds = () => { try { return readFileSync(join(ws.folder, 'builds.log'), 'utf8').split('\n').filter(Boolean); } catch { return []; } };
    /** The Solution Explorer's title with its description (shown first: Run and Debug takes the same side bar) */
    const header = async () => {
        const pane = win.locator('.pane-header', { hasText: 'Solution Explorer' }).first();
        if (!await pane.isVisible().catch(() => false)) await openSolutionExplorer(win).catch(() => {});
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
        await win.waitForTimeout(1200);
        await win.keyboard.press('Enter');
        await win.waitForTimeout(1500);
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
        await runCommand(win, 'View: Show Run and Debug');
        const plain = text => text.replace(/\s+/g, ' ').trim().replace(/\s*\(Contoso\)$/, '');
        const label = win.locator('.part.sidebar .start-debug-action-item-dropdown-label').first();
        const select = win.locator('.part.sidebar .start-debug-action-item select').first();
        for (let i = 0; i < 40 && !await label.isVisible().catch(() => false) && !await select.isVisible().catch(() => false); i++) await win.waitForTimeout(250);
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
    const showSolutionExplorer = () => openSolutionExplorer(win);
    /**
     * The debug sessions: the debug toolbar's session list, which it has with more than one session. The Call Stack has a row per
     * session too, but it is a virtual list: below a paused session's threads and frames (six rows on screen) the next session's row
     * is not in the page (#184: only Shop.Web found on .NET 11 with netcoredbg, three runs of three, while the toolbar listed both).
     * With one session (no list in the toolbar) its row in the Call Stack.
     */
    const sessions = async () => {
        await runCommand(win, 'View: Show Run and Debug');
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
        await runCommand(win, '.NET: Select Startup Profile...');
        await pickQuick(win, pattern);
        await win.waitForTimeout(1500);
    };
    return {
        app, win, waitFor, cli, cliJson, builds, header, launchJson, opened, toolbar, paused, statusLine, activeTab, shopWeb, openFile, breakpointAt,
        key, runAndDebug, showSolutionExplorer, sessions, debugConsole, stopAll, killLeftovers, selectProfile,
    };
}

/** Shop.Web's menu > Debug > the entry; a submenu that did not open in time is tried again */
async function debugMenu(tree, entry) {
    const win = tree.page();
    const menus = win.locator('.context-view .monaco-menu:visible');
    const item = (menu, label) => menu.locator('.action-item').filter({ has: win.locator('.action-label', { hasText: new RegExp(`^${label}$`) }) }).first();
    for (let attempt = 1; ; attempt++) {
        await rowByName(tree, 'Shop.Web').click({ button: 'right' });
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
        await win.screenshot({ path: join(process.env.PW_SHOTS ?? tempRoot, `pw-debug-menu-${attempt}.png`) }).catch(() => {});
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

// ---------------------------------------------------------------- with the sample's .vscode (Shop.Web the startup project)
{
    const ws = await workspace();
    const s = await start(ws);
    const { win } = s;
    try {
        let tree = await s.showSolutionExplorer();
        await settle(win, tree);
        const item = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
        const statusText = async () => (await item.innerText({ timeout: 3000 }).catch(() => '')).replace(/\s+/g, ' ').trim();
        check('the startup project is Shop.Web', await s.waitFor(async () => await statusText() === 'Shop.Web', 60), await statusText());

        await part('Select Startup Profile... only with the file', async () => {
            await item.click();
            const before = await quickItems(win);
            await win.keyboard.press('Escape');
            check('without a .slnLaunch the status bar\'s picker has no "Startup Profile..."', before.length > 0 && !before.some(i => /Startup Profile/.test(i)), JSON.stringify(before));
            writeFileSync(join(ws.folder, 'Contoso.slnLaunch'), slnLaunch);
            await win.waitForTimeout(2000);
            let after = [];
            await s.waitFor(async () => {
                await item.click();
                after = await quickItems(win);
                await win.keyboard.press('Escape');
                return after.some(i => /Startup Profile/.test(i));
            }, 20);
            check('with Contoso.slnLaunch it offers "Startup Profile..."', after.some(i => /Startup Profile/.test(i)), JSON.stringify(after));
            // The toolbar's Debug dropdown (Solution Configuration) has Startup Profile..., which opens the same pick
            tree = await s.showSolutionExplorer();
            await tree.getByRole('button', { name: 'Solution Configuration' }).click();
            const entry = tree.getByRole('menuitem', { name: 'Startup Profile...' });
            check('the toolbar\'s Debug dropdown has "Startup Profile..."', await entry.waitFor({ timeout: 5000 }).then(() => true, () => false));
            await entry.click();
            await s.waitFor(async () => (await quickItems(win)).length > 0, 10);
            const items = await quickItems(win);
            check(`it lists "Single: Shop.Web" and "${PROFILE}"`, items.some(i => /^Single: Shop\.Web/.test(i)) && items.some(i => i.startsWith(PROFILE)), JSON.stringify(items));
            await pickQuick(win, new RegExp(`^${PROFILE}`));
            check(`the view title names the profile (Debug · ${PROFILE})`, await s.waitFor(async () => (await s.header()).includes(`Debug · ${PROFILE}`), 20), await s.header());
            const framework = tree.getByRole('button', { name: 'Target Framework or Startup Profile' });
            check('the framework dropdown shows the profile', await s.waitFor(async () => (await framework.innerText({ timeout: 3000 }).catch(() => '')).includes(PROFILE), 10), await framework.innerText({ timeout: 3000 }).catch(() => ''));
            check('launch.json has the Startup compound with both projects', await s.waitFor(async () => /"compounds"[\s\S]*"Startup"/.test(s.launchJson()) && s.launchJson().includes(`${PROFILE}: Shop.Cli`), 20), s.launchJson());
            // Shop.Web opens the browser (serverReadyAction): the C# extension's own modal certificate check is off in its entry
            const webEntry = s.launchJson().match(new RegExp(`\\{[^{}]*"name": "${PROFILE}: Shop\\.Web"[\\s\\S]*?"presentation"`))?.[0] ?? '';
            check(`"${PROFILE}: Shop.Web" has "serverReadyAction" and "checkForDevCert": false`, webEntry.includes('"serverReadyAction"') && webEntry.includes('"checkForDevCert": false'), webEntry);
            const dropdown = await s.runAndDebug();
            console.log(`      Run and Debug: ${JSON.stringify(dropdown)}`);
            check('the Run and Debug dropdown shows Startup', dropdown.selected === 'Startup', JSON.stringify(dropdown));
            check(`it does not list "${PROFILE}: Shop.Web"`, !dropdown.options.some(o => o.startsWith(`${PROFILE}:`)), JSON.stringify(dropdown.options));
        });

        await part('F5 on the profile', async () => {
            check('a breakpoint in Shop.Web (before it listens)', await s.breakpointAt('Shop.Web/Program.cs', WEB_LINE));
            check('a breakpoint in Shop.Cli\'s loop', await s.breakpointAt('Shop.Cli/CliMain.cs', CLI_LINE));
            resetRun(ws, s);
            await s.key('F5');
            const stopped = await s.waitFor(s.paused, 300);
            if (!stopped) await screenshotFailure(win);
            check('F5 stops at the breakpoint in Shop.Web', stopped && /Shop\.Web/.test(await s.activeTab()) && await s.statusLine() === WEB_LINE, `${await s.activeTab()} Ln ${await s.statusLine()}`);
            check('Shop.Cli runs (started.json)', await s.waitFor(async () => !!s.cli(), 60));
            check('Shop.Cli runs without a debugger (Debugger.IsAttached false)', s.cli()?.debuggerAttached === false, JSON.stringify(s.cli()));
            const builds = s.builds();
            console.log(`      builds: ${JSON.stringify(builds)}`);
            check('F5 built the solution once (each project once)', builds.filter(b => b === 'Shop.Web').length === 1 && builds.filter(b => b === 'Shop.Cli').length === 1 && builds.filter(b => b === 'Shop.Core').length === 1, JSON.stringify(builds));
            const sessions = await s.sessions();
            console.log(`      sessions: ${JSON.stringify(sessions)}`);
            check('two debug sessions, one per project', sessions.length === 2 && sessions.some(n => n.includes('Shop.Web')) && sessions.some(n => n.includes('Shop.Cli')), JSON.stringify(sessions));
            if (csharp === 'open-vsx') {
                check('netcoredbg: Shop.Cli\'s output is in the Debug Console', await s.waitFor(async () => (await s.debugConsole('SHOP-CLI-STARTED')).includes('SHOP-CLI-STARTED'), 20), await s.debugConsole(''));
            }
            // Continue: Shop.Web listens; Shop.Cli's breakpoint never stops it
            await s.key('F5');
            check('after Continue Shop.Web answers', await s.waitFor(() => answers(ws.url), 60));
            await win.waitForTimeout(2000); // deliberate: the breakpoint must NOT stop it; a stop would come within this
            check('the breakpoint in Shop.Cli is not hit', !await s.paused(), `${await s.activeTab()} Ln ${await s.statusLine()}`);
            const { ended, gone, pids } = await s.stopAll();
            check('Shift+F5 ends both sessions', ended);
            check(`and both apps (processes ${pids.join(', ')} gone, port ${ws.port} free)`, gone);
        });

        await part('Ctrl+F5 on the profile', async () => {
            resetRun(ws, s);
            rmSync(ws.opened, { force: true });
            await s.key('Control+F5');
            check('Ctrl+F5: Shop.Web answers (its breakpoint does not stop it: no debugger)', await s.waitFor(() => answers(ws.url), 300));
            check('Ctrl+F5: Shop.Cli runs without a debugger', await s.waitFor(async () => s.cli()?.debuggerAttached === false, 60), JSON.stringify(s.cli()));
            check('nothing paused', !await s.paused());
            check(`the browser gets ${ws.url}`, await s.waitFor(async () => s.opened().includes(`localhost:${ws.port}`), 30), s.opened() || '(no call)');
            if (csharp === 'open-vsx') {
                check('netcoredbg: Shop.Web\'s output is in the Debug Console', await s.waitFor(async () => (await s.debugConsole('Now listening on')).includes(ws.url), 20), await s.debugConsole(''));
            }
            // A project that ends on its own leaves the others running
            const cliPid = s.cli()?.pid;
            process.kill(cliPid);
            check('Shop.Cli killed', await s.waitFor(async () => !alive(cliPid), 10));
            await win.waitForTimeout(3000); // deliberate: Shop.Web must keep running after Shop.Cli ends; a stop would come within this
            check('Shop.Web still answers', await answers(ws.url));
            check('its session stays (the debug toolbar)', await s.toolbar.isVisible().catch(() => false));
            const { ended, gone } = await s.stopAll();
            check('Stop ends Shop.Web', ended && gone);
        });

        await part('switching between Single and the profile', async () => {
            await s.selectProfile(/^Single: Shop\.Web/);
            check('Single: the view title has no profile', await s.waitFor(async () => !(await s.header()).includes(PROFILE), 20), await s.header());
            check('Single: launch.json has the single Startup configuration again', await s.waitFor(async () => !/"compounds"[\s\S]*"Startup"/.test(s.launchJson()) && /Shop\.Web\.dll/.test(s.launchJson()), 20), s.launchJson());
            await s.selectProfile(new RegExp(`^${PROFILE}`));
            check('the profile again: the view title names it', await s.waitFor(async () => (await s.header()).includes(PROFILE), 20), await s.header());
            for (const round of ['first', 'second']) {
                resetRun(ws, s);
                await s.key('F5');
                // The breakpoint in Shop.Web stops it
                const stopped = await s.waitFor(s.paused, 300);
                check(`${round} start after switching: F5 stops in Shop.Web`, stopped && /Shop\.Web/.test(await s.activeTab()), await s.activeTab());
                check(`${round} start: Shop.Cli runs`, await s.waitFor(async () => !!s.cli(), 60));
                const dropdown = await s.runAndDebug();
                check(`${round} start: the Run and Debug dropdown is on Startup`, dropdown.selected === 'Startup', JSON.stringify(dropdown));
                await s.key('F5');
                const { ended, gone } = await s.stopAll();
                check(`${round} start: Shift+F5 ends both`, ended && gone);
            }
            tree = await s.showSolutionExplorer();
            await expandPath(win, tree, ['Contoso', 'src']);
            await contextMenu(win, tree, 'Shop.Cli', ['Set as Startup Project']);
            check('Set as Startup Project on Shop.Cli: single again (no profile in the title)', await s.waitFor(async () => !(await s.header()).includes(PROFILE), 20), await s.header());
            check('launch.json starts Shop.Cli', await s.waitFor(async () => /Shop\.Cli\.dll/.test(s.launchJson()) && !/"compounds"[\s\S]*"Startup"/.test(s.launchJson()), 20), s.launchJson());
            await s.selectProfile(new RegExp(`^${PROFILE}`));
            check('the profile once more', await s.waitFor(async () => (await s.header()).includes(PROFILE), 20), await s.header());
            rmSync(join(ws.folder, 'Contoso.slnLaunch'));
            check('the .slnLaunch deleted: Shop.Cli (the single project set before) is back in launch.json', await s.waitFor(async () => /Shop\.Cli\.dll/.test(s.launchJson()) && !/"compounds"[\s\S]*"Startup"/.test(s.launchJson()), 30), s.launchJson());
            check('and the view title has no profile', await s.waitFor(async () => !(await s.header()).includes(PROFILE), 20), await s.header());
        });

        await part('Start Without Debugging and Start New Instance', async () => {
            // Shop.Cli is the startup project now (above); its breakpoint is set
            resetRun(ws, s);
            await s.key('Control+F5');
            check('Ctrl+F5 runs Shop.Cli without a debugger', await s.waitFor(async () => s.cli()?.debuggerAttached === false, 180), JSON.stringify(s.cli()));
            await win.waitForTimeout(2000); // deliberate: without the debugger nothing may stop; a stop would come within this
            check('Ctrl+F5: its breakpoint does not stop it', !await s.paused());
            let result = await s.stopAll();
            check('Ctrl+F5: Stop ends it', result.ended && result.gone);

            resetRun(ws, s);
            tree = await s.showSolutionExplorer();
            await solutionToolbar(win, tree).start('Start Without Debugging'); // Start's arrow, or the ... menu when Start moved there (#141)
            check('the toolbar\'s Start arrow > Start Without Debugging runs Shop.Cli without a debugger', await s.waitFor(async () => s.cli()?.debuggerAttached === false, 180), JSON.stringify(s.cli()));
            await win.waitForTimeout(2000); // deliberate: without the debugger nothing may stop; a stop would come within this
            check('its breakpoint does not stop it', !await s.paused());
            result = await s.stopAll();
            check('Stop ends it', result.ended && result.gone);

            // The project menu's Debug submenu on Shop.Web (not the startup project)
            tree = await s.showSolutionExplorer();
            await expandPath(win, tree, ['Contoso', 'src']);
            const labels = await menuLabels(win, tree, 'Shop.Web', 'Debug');
            check('Shop.Web\'s Debug submenu has Start New Instance and Start Without Debugging', labels.includes('Start New Instance') && labels.includes('Start Without Debugging'), JSON.stringify(labels));
            resetRun(ws, s);
            await debugMenu(tree, 'Start New Instance');
            const stopped = await s.waitFor(s.paused, 300);
            check('Debug > Start New Instance on Shop.Web starts it in the debugger (its breakpoint stops)', stopped && /Shop\.Web/.test(await s.activeTab()), await s.activeTab());
            check('Shop.Cli (the startup project) is not started', !s.cli());
            await s.key('F5');
            check('after Continue it answers', await s.waitFor(() => answers(ws.url), 60));
            result = await s.stopAll();
            check('Stop ends it', result.ended && result.gone);

            tree = await s.showSolutionExplorer();
            await debugMenu(tree, 'Start Without Debugging');
            check('Debug > Start Without Debugging on Shop.Web: it answers (its breakpoint does not stop it)', await s.waitFor(() => answers(ws.url), 300));
            check('nothing paused', !await s.paused());
            result = await s.stopAll();
            check('Stop ends it', result.ended && result.gone);
        });

        await part('launch profile fields from the Properties tab', async () => {
            // Shop.Cli (the startup project) gets a profile with arguments and an environment variable, Shop.Web's http profile another URL
            tree = await s.showSolutionExplorer();
            await expandPath(win, tree, ['Contoso', 'src']);
            await contextMenu(win, tree, 'Shop.Cli', ['Properties']);
            let page = await findFrame(win, /Shop\.Cli\s+Configuration: Debug/, 30);
            await page.getByRole('tab', { name: 'Debug' }).click();
            await page.getByRole('button', { name: 'New profile' }).click();
            const name = page.getByLabel('Profile name');
            await name.fill('Run');
            await name.press('Enter');
            const cliSettings = () => { try { return readFileSync(join(ws.folder, 'src/Shop.Cli/Properties/launchSettings.json'), 'utf8'); } catch { return ''; } };
            check('Shop.Cli: a profile "Run" from the Debug page', await s.waitFor(async () => /"Run"\s*:/.test(cliSettings()), 20), cliSettings());
            await page.getByLabel('Command line arguments').fill('--alpha beta');
            await page.getByLabel('Command line arguments').press('Enter');
            await page.getByLabel('Environment variables').fill('MARKER=from-the-tab');
            await page.getByLabel('Command line arguments').click(); // the text area is written when it loses the focus
            check('the arguments and MARKER are in launchSettings.json', await s.waitFor(async () => cliSettings().includes('--alpha beta') && cliSettings().includes('from-the-tab'), 20), cliSettings());
            const newPort = await freePort();
            const newUrl = `http://localhost:${newPort}`;
            tree = await s.showSolutionExplorer();
            await contextMenu(win, tree, 'Shop.Web', ['Properties']);
            page = await findFrame(win, /Shop\.Web\s+Configuration: Debug/, 30);
            await page.getByRole('tab', { name: 'Debug' }).click();
            await page.getByLabel('App URL').fill(newUrl);
            await page.getByLabel('App URL').press('Enter');
            const webSettings = () => readFileSync(join(ws.folder, 'src/Shop.Web/Properties/launchSettings.json'), 'utf8');
            check(`Shop.Web's App URL ${newUrl} in launchSettings.json`, await s.waitFor(async () => webSettings().includes(newUrl), 20), webSettings());
            await runCommand(win, 'View: Close All Editors');

            resetRun(ws, s);
            await s.key('F5');
            check('F5 on Shop.Cli starts it', await s.waitFor(async () => !!s.cli(), 300), JSON.stringify(s.cli()));
            check('with the arguments from the tab', JSON.stringify(s.cli()?.args) === JSON.stringify(['--alpha', 'beta']), JSON.stringify(s.cli()));
            check('and MARKER from the tab', s.cli()?.marker === 'from-the-tab', JSON.stringify(s.cli()));
            // Its breakpoint stops it: continue is not needed, Stop ends it
            let result = await s.stopAll();
            check('Stop ends it', result.ended && result.gone);

            tree = await s.showSolutionExplorer();
            await contextMenu(win, tree, 'Shop.Web', ['Set as Startup Project']);
            await s.waitFor(async () => /Shop\.Web\.dll/.test(s.launchJson()), 20);
            await s.key('F5');
            // The breakpoint before it listens stops it: Continue
            if (await s.waitFor(s.paused, 300)) await s.key('F5');
            check(`F5 on Shop.Web: it answers on the App URL from the tab (${newUrl})`, await s.waitFor(() => answers(newUrl), 120));
            check(`and not on the old one (${ws.url})`, !await answers(ws.url));
            if (csharp === 'open-vsx') check(`netcoredbg: "Now listening on: ${newUrl}" in the Debug Console`, await s.waitFor(async () => (await s.debugConsole('Now listening on')).includes(newUrl), 20), await s.debugConsole(''));
            const pid = execSync(`ss -ltnpH 'sport = :${newPort}' || true`, { encoding: 'utf8' }).match(/pid=(\d+)/)?.[1];
            result = await s.stopAll();
            check('Stop ends it', result.ended && await s.waitFor(async () => await portFree(newPort), 30));
            if (pid && alive(Number(pid))) process.kill(Number(pid));
        });

        await part('an Executable launch profile', async () => {
            // Shop.Cli's launchSettings.json (the Run profile of the part before) gets an Executable profile: its own apphost with other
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
            tree = await s.showSolutionExplorer();
            await expandPath(win, tree, ['Contoso', 'src']);
            await contextMenu(win, tree, 'Shop.Cli', ['Set as Startup Project']);
            await s.waitFor(async () => (await quickItems(win)).length > 0, 15);
            const items = await quickItems(win);
            check('Set as Startup Project on Shop.Cli offers the Executable profile "Tool" with its program', items.some(item => /^Tool\b.*\$\(TargetDir\)Shop\.Cli/.test(item)), JSON.stringify(items));
            await pickQuick(win, /^Tool\b/);
            const program = join(ws.folder, 'src/Shop.Cli/bin/Debug', tfm, 'Shop.Cli');
            check('the Startup configuration starts the apphost, with launchSettingsProfile "Tool"', await s.waitFor(async () => s.launchJson().includes(JSON.stringify(program).slice(1, -1)) && /"launchSettingsProfile":\s*"Tool"/.test(s.launchJson()), 20), s.launchJson());

            resetRun(ws, s);
            await s.key('F5');
            check('F5: the executable runs', await s.waitFor(async () => !!s.cli(), 300), JSON.stringify(s.cli()));
            check('with the debugger attached', s.cli()?.debuggerAttached === true, JSON.stringify(s.cli()));
            check('with the profile\'s arguments, $(Configuration) replaced', JSON.stringify(s.cli()?.args) === JSON.stringify(['--tool', 'Debug']), JSON.stringify(s.cli()));
            check('and its environment variable', s.cli()?.marker === 'from-executable', JSON.stringify(s.cli()));
            check('Shop.Cli was built first', s.builds().includes('Shop.Cli'), JSON.stringify(s.builds()));
            check('its breakpoint stops it', await s.waitFor(s.paused, 60));
            let result = await s.stopAll();
            check('Stop ends it', result.ended && result.gone);

            resetRun(ws, s);
            await s.key('Control+F5');
            check('Ctrl+F5: the executable runs without a debugger', await s.waitFor(async () => s.cli()?.debuggerAttached === false, 180), JSON.stringify(s.cli()));
            check('Ctrl+F5: with the same arguments and variable', JSON.stringify(s.cli()?.args) === JSON.stringify(['--tool', 'Debug']) && s.cli()?.marker === 'from-executable', JSON.stringify(s.cli()));
            result = await s.stopAll();
            check('Stop ends it', result.ended && result.gone);
        });
    } finally {
        s.killLeftovers();
        await s.app.close();
    }
}

/** launch.json as version 0.1.1 wrote a startup profile: the project entries visible in the Run and Debug view, the compound without an order */
const launchJson011 = `{
    "version": "0.2.0",
    "configurations": [
        {
            "name": "${PROFILE}: Shop.Web",
            "type": "coreclr",
            "request": "launch",
            "program": "\${workspaceFolder}/src/Shop.Web/bin/Debug/${appFramework()}/Shop.Web.dll",
            "launchSettingsProfile": "http",
            "cwd": "\${workspaceFolder}/src/Shop.Web",
            "console": "integratedTerminal",
            "stopAtEntry": false
        },
        {
            "name": "${PROFILE}: Shop.Cli",
            "type": "coreclr",
            "request": "launch",
            "program": "\${workspaceFolder}/src/Shop.Cli/bin/Debug/${appFramework()}/Shop.Cli.dll",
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

// ---------------------------------------------------------------- without .vscode: no launch.json, no startup project ever set
{
    const ws = await workspace({ vscode: false });
    writeFileSync(join(ws.folder, 'Contoso.slnLaunch'), slnLaunch);
    const s = await start(ws);
    const { win } = s;
    try {
        const tree = await s.showSolutionExplorer();
        await settle(win, tree);

        await part('no .vscode: F5 on the profile', async () => {
            await runCommand(win, '.NET: Select Startup Profile...');
            await s.waitFor(async () => (await quickItems(win)).length > 0, 15);
            const items = await quickItems(win);
            check('no .vscode: Select Startup Profile... lists the profile and no single project (none was set)', items.length === 1 && items[0].startsWith(PROFILE), JSON.stringify(items));
            await pickQuick(win, new RegExp(`^${PROFILE}`));
            check('the view title names the profile', await s.waitFor(async () => (await s.header()).includes(PROFILE), 30), await s.header());
            check('launch.json is written with the compound', await s.waitFor(async () => /"compounds"[\s\S]*"Startup"/.test(s.launchJson()), 30), s.launchJson());
            const dropdown = await s.runAndDebug();
            console.log(`      Run and Debug: ${JSON.stringify(dropdown)}`);
            check('the Run and Debug dropdown shows Startup', dropdown.selected === 'Startup', JSON.stringify(dropdown));
            check(`it does not list "${PROFILE}: Shop.Web" or "${PROFILE}: Shop.Cli"`, dropdown.options.length > 0 && !dropdown.options.some(o => o.startsWith(`${PROFILE}:`)), JSON.stringify(dropdown.options));
            resetRun(ws, s);
            await s.key('F5');
            check('F5 starts Shop.Web', await s.waitFor(() => answers(ws.url), 300));
            check('and Shop.Cli', await s.waitFor(async () => !!s.cli(), 60), JSON.stringify(s.cli()));
            const builds = s.builds();
            check('F5 built the solution once (each project once; bin and obj were not there)', ['Shop.Web', 'Shop.Cli', 'Shop.Core'].every(p => builds.filter(b => b === p).length === 1), JSON.stringify(builds));
            const { ended, gone } = await s.stopAll();
            check('Shift+F5 stops both', ended && gone);
        });

        await part('no .vscode: a launch.json of 0.1.1', async () => {
            writeFileSync(join(ws.folder, '.vscode/launch.json'), launchJson011);
            await win.waitForTimeout(3000); // deliberate: VS Code reads launch.json a moment after it is written, with no sign in the window; runAndDebug then selects in it (input)
            const before = await s.runAndDebug(new RegExp(`^${PROFILE}: Shop\\.Web$`));
            console.log(`      after selecting the 0.1.1 entry: ${JSON.stringify(before)}`);
            check(`the 0.1.1 entry "${PROFILE}: Shop.Web" is selected in the Run and Debug dropdown`, before.selected === `${PROFILE}: Shop.Web`, JSON.stringify(before));
            await s.selectProfile(new RegExp(`^${PROFILE}`));
            await s.waitFor(async () => s.launchJson().includes('"hidden": true'), 20);
            let after;
            await s.waitFor(async () => (after = await s.runAndDebug()).selected === 'Startup', 20);
            check('selecting the profile again switches the dropdown to Startup', after?.selected === 'Startup', JSON.stringify(after));
            check(`and hides "${PROFILE}: Shop.Web"`, !after?.options.some(o => o.startsWith(`${PROFILE}:`)), JSON.stringify(after?.options));
        });

        await part('no .vscode: Single in Configure Startup Projects', async () => {
            await clearToasts(win);
            await runCommand(win, '.NET: Configure Startup Projects');
            const page = await findFrame(win, /Configure Startup Projects/, 30);
            check('Configure Startup Projects opens', !!page);
            await page.getByRole('radio', { name: 'Single startup project' }).click();
            const toast = await waitForToast(win, FALLBACK, 30);
            check('Single: "F5 starts Shop.Web, the first project of the solution that can be started ..."', !!toast, JSON.stringify(await win.locator('.notification-toast').allInnerTexts().catch(() => [])));
            await runCommand(win, 'View: Close All Editors');
            resetRun(ws, s);
            await s.key('F5');
            const asked = await s.waitFor(async () => (await quickItems(win)).some(i => SELECT_DEBUGGER.test(i)), 5);
            check('F5 asks no "Select a debugger"', !asked, JSON.stringify(await quickItems(win)));
            if (asked) await win.keyboard.press('Escape');
            check('F5 starts Shop.Web', await s.waitFor(() => answers(ws.url), 300));
            check('and not Shop.Cli', !s.cli());
            const { ended, gone } = await s.stopAll();
            check('Stop ends it', ended && gone);
        });
    } finally {
        s.killLeftovers();
        await s.app.close();
    }
}

// ---------------------------------------------------------------- without .vscode: the profile picked, then its file deleted
{
    const ws = await workspace({ vscode: false });
    writeFileSync(join(ws.folder, 'Contoso.slnLaunch'), slnLaunch);
    const s = await start(ws);
    const { win } = s;
    try {
        const tree = await s.showSolutionExplorer();
        await settle(win, tree);
        await part('no .vscode: the .slnLaunch deleted', async () => {
            await s.selectProfile(new RegExp(`^${PROFILE}`));
            check('the profile is picked before any Set as Startup Project', await s.waitFor(async () => (await s.header()).includes(PROFILE), 30), await s.header());
            await clearToasts(win);
            rmSync(join(ws.folder, 'Contoso.slnLaunch'));
            const toast = await waitForToast(win, FALLBACK, 30);
            check('deleting the .slnLaunch: "F5 starts Shop.Web, the first project of the solution that can be started ..."', !!toast, JSON.stringify(await win.locator('.notification-toast').allInnerTexts().catch(() => [])));
            check('launch.json starts Shop.Web', await s.waitFor(async () => /Shop\.Web\.dll/.test(s.launchJson()) && !/"compounds"[\s\S]*"Startup"/.test(s.launchJson()), 20), s.launchJson());
            resetRun(ws, s);
            await s.key('F5');
            const asked = await s.waitFor(async () => (await quickItems(win)).some(i => SELECT_DEBUGGER.test(i)), 5);
            check('F5 asks no "Select a debugger"', !asked, JSON.stringify(await quickItems(win)));
            if (asked) await win.keyboard.press('Escape');
            check('F5 starts Shop.Web', await s.waitFor(() => answers(ws.url), 300));
            const { ended, gone } = await s.stopAll();
            check('Stop ends it', ended && gone);
        });
    } finally {
        s.killLeftovers();
        await s.app.close();
    }
}
