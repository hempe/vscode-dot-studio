// Side tour S-dotnet-watch (check-dotnet-watch.mjs; chapter 7's 7.13/7.14 make the GIF with the plain sample): docs/run-and-debug.md,
// "Start with dotnet watch (Hot Reload)", on Contoso with a page that shows a Razor string, a string set in C# and its process id, and the
// profiles on free ports. Without the C# extension (as the old check).
// - Debug > Start with dotnet watch (Hot Reload) on Shop.Web: a terminal "Shop.Web (watch)" with the flame icon; its process is
//   `dotnet watch run --project ...Shop.Web.csproj --launch-profile http --non-interactive --configuration Debug --framework <tfm>` (read
//   from the process list); the app answers on the profile's port; Linux: the profile's launchBrowser opens the browser (the stand-in
//   xdg-open records the URL; Windows: suppressed)
// - a Razor string and a C# string changed and saved: the terminal says so, the page shows both, the same process
// - a rude edit restarts the app; keys reach dotnet watch (typed text changes nothing; Ctrl+R restarts the app)
// - started again: the previous one ends, one terminal; Release in the configuration dropdown: `--configuration Release`
// - closing the terminal or Ctrl+C in it leaves no dotnet watch or Shop.Web process of this copy and frees the port (#66)
// - a failed start (Shop.Worker with a global.json asking for a missing SDK) keeps its terminal with the reason, no notification
// - a file added to wwwroot while it runs (#152): a notification names the cause with Start Again (a forced exit on Linux and macOS when
//   the SDK does not crash: a stand-in `dotnet` first on the terminals' PATH prints the crash and exits with 1, once)
// - .NET: Start with dotnet watch (Hot Reload) from the palette: the startup project; with the https profile the certificate is checked;
//   without a startup project a pick of the startable projects
// - a .NET Framework project (fixture net-framework, net48, in a VS Code of its own): the message that dotnet watch cannot hot reload it
// CHAIN_DOTNET_ROOT (as chapter 7): Microsoft's SDK first for VS Code and its terminals (dotnet watch of a source-built SDK 11 crashes a
// net10 app, #132). Without it on a source-built SDK 11, the steps that run Shop.Web under dotnet watch are XFAIL #132 (WATCH_SOURCE_BUILT).
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collapseAll, json, recorded } from '../steps-lib.mjs';
import { browserEnv, browserStandIn, chainSdk, freePort, openedUrls, portFree, runOutside, startupText, WATCH_SOURCE_BUILT } from '../helpers/p8.mjs';

const windows = process.platform === 'win32';
const sdk = chainSdk();
/** #152's stand-in dotnet, first on the terminals' PATH only (Linux and macOS) */
const TERMINAL_BIN = join(tmpdir(), `shinobi-chain-watch-${process.pid}`);
const CRASH_ONCE = join(TERMINAL_BIN, 'crash-once');
const CRASH_TOAST = /a new static file \(in wwwroot, or a new \.css next to a page or component\) made it crash/;
const WEB = 'src/Shop.Web';
const INDEX = `${WEB}/Pages/Index.cshtml`;
const INDEX_MODEL = `${WEB}/Pages/Index.cshtml.cs`;

function crashStandIn() {
    if (windows) return;
    mkdirSync(TERMINAL_BIN, { recursive: true });
    const realDotnet = sdk ? join(sdk, 'dotnet') : execFileSync('sh', ['-c', 'command -v dotnet'], { encoding: 'utf8' }).trim();
    writeFileSync(join(TERMINAL_BIN, 'dotnet'), [
        '#!/bin/sh',
        `if [ "$1" = watch ] && [ -f '${CRASH_ONCE}' ]; then`,
        `  rm -f '${CRASH_ONCE}'`,
        '  echo "dotnet watch ❌ An unexpected error occurred: System.InvalidOperationException: Unexpected true - file HotReloadMSBuildWorkspace.cs line 158" >&2',
        '  echo "   at Microsoft.CodeAnalysis.Contract.Fail(String message, Int32 lineNumber, String filePath)" >&2',
        '  echo "   at Microsoft.CodeAnalysis.ExternalAccess.HotReload.Api.HotReloadMSBuildWorkspace.UpdateFileContentAsync(IEnumerable\\`1 changedFiles, CancellationToken cancellationToken)" >&2',
        '  exit 1',
        'fi',
        `exec '${realDotnet}' "$@"`,
        '',
    ].join('\n'));
    chmodSync(join(TERMINAL_BIN, 'dotnet'), 0o755);
}

/** The processes of this copy: dotnet watch (its command line names the project's full path) and the app; { pid, cmd } */
function processes(folder) {
    let all;
    if (windows) {
        const text = execFileSync('powershell', ['-NoProfile', '-Command',
            'Get-CimInstance Win32_Process | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        all = JSON.parse(text).map(p => ({ pid: p.ProcessId, cmd: `${p.CommandLine ?? p.Name ?? ''}` }));
    } else if (process.platform === 'darwin') {
        all = execFileSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n')
            .map(line => /^\s*(\d+)\s+(.*)$/.exec(line)).filter(Boolean).map(m => ({ pid: Number(m[1]), cmd: m[2].trim() }));
    } else {
        all = readdirSync('/proc').filter(name => /^\d+$/.test(name)).map(pid => {
            try { return { pid: Number(pid), cmd: readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ').trim() }; } catch { return undefined; }
        }).filter(Boolean);
    }
    const lower = folder.toLowerCase().replace(/\\/g, '/');
    // not the extension's `dotnet msbuild -getProperty:TargetPath` of the project: it is no part of the run and ends by itself
    return all.filter(p => p.pid !== process.pid && p.cmd.toLowerCase().replace(/\\/g, '/').includes(lower) && /watch|Shop\.Web|Legacy\.App/i.test(p.cmd)
        && !/\bmsbuild\b.*-getProperty:/i.test(p.cmd));
}
/** dotnet watch itself, not the shell that runs it in the terminal (#66) */
const watchProcesses = folder => processes(folder).filter(p => /\bwatch\b/.test(p.cmd) && /--non-interactive/.test(p.cmd) && !/^\/bin\/sh -c /.test(p.cmd));
const killAll = folder => {
    for (const p of processes(folder)) {
        try { if (windows) execFileSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); else process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ }
    }
};
/** Runs a program for up to `seconds`; its exit code (or "still running") and all its output (a diagnostic) */
const runFor = (command, args, cwd, seconds) => new Promise(resolve => {
    let output = '';
    const child = spawn(command, args, { cwd, env: process.env, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', data => { output += data; });
    child.stderr.on('data', data => { output += data; });
    const timer = setTimeout(() => {
        try { if (windows) execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }); else process.kill(-child.pid, 'SIGKILL'); } catch { /* gone */ }
        resolve({ code: `still running after ${seconds} s`, output });
    }, seconds * 1000);
    child.on('error', error => { clearTimeout(timer); resolve({ code: String(error), output }); });
    child.on('close', code => { clearTimeout(timer); resolve({ code, output }); });
});
/** The extension's log lines (the log channel's files in the profile) that match */
const logLines = (work, pattern) => {
    const walk = dir => readdirSync(dir).flatMap(name => { const full = join(dir, name); return statSync(full).isDirectory() ? walk(full) : [full]; });
    const root = join(work, 'profile/logs');
    if (!existsSync(root)) return [];
    return walk(root).filter(f => f.endsWith('.log')).flatMap(f => readFileSync(f, 'utf8').split(/\r?\n/).filter(line => pattern.test(line)));
};

/** The helpers of the old check, bound to the step's ctx (the ports of the run in ctx.state.watch) */
async function tools(ctx) {
    const { win, L } = ctx;
    const folder = ctx.ws.folder;
    const url = `http://localhost:${ctx.state.watch?.httpPort}`;
    const waitFor = (condition, seconds) => ctx.waitFor(condition, seconds, 500);
    const page = async () => {
        const html = await fetch(url, { signal: AbortSignal.timeout(3000) }).then(r => r.text(), () => undefined);
        if (!html) return undefined;
        const value = id => html.match(new RegExp(`id="${id}">([^<]*)<`))?.[1];
        return { razor: value('razor'), code: value('code'), pid: Number(value('pid')) };
    };
    const terminalTabs = () => win.locator('.terminal-tabs-entry').evaluateAll(tabs => tabs.map(tab => ({
        name: tab.textContent.replace(/\s+/g, ' ').trim(), flame: !!tab.querySelector('.codicon-flame'),
    }))).catch(() => []);
    const watchTabs = async () => (await terminalTabs()).filter(tab => tab.name.includes('Shop.Web (watch)'));
    const closeWatchTerminal = async name => {
        // the notifications cover the right of the panel, where the tabs are
        await L.clearToasts(win);
        await win.locator('.terminal-tabs-entry').filter({ hasText: name }).first().click();
        await win.waitForTimeout(500); // deliberate: the tab becomes the active terminal before the command acts on it
        await L.runCommand(win, 'Terminal: Kill the Active Terminal Instance');
    };
    const newWatch = async (before = []) => {
        let found;
        await waitFor(async () => (found = watchProcesses(folder).find(p => !before.includes(p.pid))) !== undefined, 60);
        return found;
    };
    const tree = await ctx.tree();
    const startFromTree = async () => {
        await L.expandPath(win, tree, ['Contoso', 'src']);
        await L.contextMenu(win, tree, 'Shop.Web', ['Debug', 'Start with dotnet watch (Hot Reload)']);
    };
    const succeeded = async () => ((await L.terminalText(win)).match(/Hot reload succeeded|changes applied in \d+ ?ms/g) ?? []).length;
    const waitsForAFix = async () => /Fix the error to continue/.test(await L.terminalText(win));
    /** #114 (Windows): dotnet watch holds the source generator's dll, a rebuild waits for "Fix the error"; true when that is the case */
    const lockedByDotnetWatch = async () => {
        if (!windows) return false;
        await win.locator('.terminal-wrapper.active .xterm-screen').first().click().catch(() => {});
        await L.runCommand(win, 'Terminal: Select All').catch(() => {});
        await L.runCommand(win, 'Terminal: Copy Selection').catch(() => {});
        const all = await ctx.app.evaluate(({ clipboard }) => clipboard.readText()).catch(() => '');
        const joined = all.split(/\r?\n/).join('');
        const holders = [...new Set([...joined.matchAll(/locked by:\s*"([^"]+)"/g)].flatMap(m => [...m[1].matchAll(/\((\d+)\)/g)].map(p => Number(p[1]))))];
        const watching = watchProcesses(folder).map(p => p.pid);
        return /Shop\.Generators\.dll/.test(joined) && holders.some(pid => watching.includes(pid));
    };
    const edit = (path, from, to) => writeFileSync(ctx.at(path), readFileSync(ctx.at(path), 'utf8').replace(from, to));
    const setStartupProfile = profile => edit('.vscode/launch.json', /"launchSettingsProfile":\s*"\w+"/, `"launchSettingsProfile": "${profile}"`);
    const browserUrls = () => openedUrls(ctx).split(/\r?\n/).filter(Boolean);
    return { win, L, tree, folder, url, waitFor, page, terminalTabs, watchTabs, closeWatchTerminal, newWatch, startFromTree, succeeded, waitsForAFix, lockedByDotnetWatch, edit, setStartupProfile, browserUrls };
}

/** A key as written (Control stays Control on macOS too: keys.mjs), for the terminal's program */
const asWritten = (win, key) => win.keyboard.pressAsWritten ? win.keyboard.pressAsWritten(key) : win.keyboard.press(key);

/** #114: started again (a new dotnet watch loads the generator after its build), as a person would after "Fix the error" */
async function startAgain(ctx, t) {
    const oldWatch = watchProcesses(t.folder).map(p => p.pid);
    await t.startFromTree();
    ctx.state.watch.pid = (await t.newWatch(oldWatch))?.pid;
    ctx.record('114-started-again-the-app-answers', await t.waitFor(async () => (await t.page())?.pid > 0, 240), json(processes(t.folder)));
}

export default {
    id: 'S-dotnet-watch', title: 'Start with dotnet watch (Hot Reload)',
    from: 'contoso',
    leaves: 'Contoso with the edited page, nothing running',
    launch: {
        args: ['--password-store=basic'],
        env: {
            ...browserEnv(sdk ? [sdk] : []), ...(sdk ? { DOTNET_ROOT: sdk } : {}),
            ...(windows ? { DOTNET_WATCH_SUPPRESS_LAUNCH_BROWSER: '1' } : {}),
            // macOS: .NET opens URLs with /usr/bin/open; dotnet watch takes the browser from DOTNET_WATCH_BROWSER_PATH (the stand-in)
            ...(process.platform === 'darwin' ? { DOTNET_WATCH_BROWSER_PATH: browserEnv().BROWSER } : {}),
        },
        // the terminal tabs always show (their names and icons are read there); the stand-in dotnet of #152 for the terminals only
        userSettings: {
            'terminal.integrated.tabs.hideCondition': 'never', 'terminal.integrated.confirmOnKill': 'never',
            ...(windows ? {} : { [`terminal.integrated.env.${process.platform === 'darwin' ? 'osx' : 'linux'}`]: { PATH: `${TERMINAL_BIN}:\${env:PATH}` } }),
        },
    },
    steps: [
        {
            id: 'S-dotnet-watch.1', title: 'The page shows a Razor string, a C# string and its process id; the profiles on free ports; Shop.Web: http the startup project', budget: 300,
            tour: { do: '(Index.cshtml and IndexModel get the three values; launchSettings.json the ports of the run, launchBrowser on)', expect: 'The status bar says Shop.Web: http.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                browserStandIn();
                crashStandIn();
                const httpPort = await freePort();
                let httpsPort = await freePort();
                while (httpsPort === httpPort) httpsPort = await freePort();
                ctx.state.watch = { httpPort, httpsPort };
                writeFileSync(ctx.at(INDEX), readFileSync(ctx.at(INDEX), 'utf8').replace('</h1>',
                    '</h1>\n    <p id="razor">Razor one</p>\n    <p id="code">@Model.Message</p>\n    <p id="pid">@System.Environment.ProcessId</p>'));
                writeFileSync(ctx.at(INDEX_MODEL), `using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.RazorPages;

namespace Shop.Web.Pages;

public class IndexModel : PageModel
{
    public string Message { get; private set; } = "";

    public void OnGet()
    {
        Message = Greeting(1);
    }

    private static string Greeting(int n) => "Code one";
}
`);
                const settingsFile = ctx.at(WEB, 'Properties/launchSettings.json');
                const settings = JSON.parse(readFileSync(settingsFile, 'utf8'));
                settings.profiles.http.applicationUrl = `http://localhost:${httpPort}`;
                settings.profiles.http.launchBrowser = true;
                settings.profiles.https.applicationUrl = `https://localhost:${httpsPort};http://localhost:${httpPort}`;
                writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
                ctx.record('port-is-free-before-the-run', await portFree(httpPort), String(httpPort));
                const restore = await runOutside('dotnet', ['restore', 'Contoso.slnx'], { cwd: ctx.ws.folder, seconds: 300 });
                if (restore.code !== 0) ctx.note(`dotnet restore: ${restore.out.slice(-800)}`);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                ctx.record('the-startup-project-is-shop-web', await ctx.waitFor(async () => await startupText(ctx) === 'Shop.Web: http', 30), await startupText(ctx));
            },
            expect: recorded(['port-is-free-before-the-run', 'the-startup-project-is-shop-web']),
        },
        {
            id: 'S-dotnet-watch.2', title: 'Debug > Start with dotnet watch (Hot Reload): the watch process with its command line, the terminal with the flame, the page', budget: 420, knownIssue: WATCH_SOURCE_BUILT,
            tour: {
                do: 'Right-click **Shop.Web** > **Debug** > **Start with dotnet watch (Hot Reload)**.',
                expect: 'A terminal "Shop.Web (watch)" with the flame icon runs `dotnet watch run --project ...Shop.Web.csproj --launch-profile http --non-interactive --configuration Debug --framework ...`; the page shows Razor one and Code one.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const t = await tools(ctx);
                await t.startFromTree();
                const watch = await t.newWatch();
                ctx.state.watch.pid = watch?.pid;
                ctx.record('a-dotnet-watch-process-runs', !!watch, json(processes(t.folder)));
                const tfm = ctx.L.appFramework();
                const expected = ['watch run', '--project', 'Shop.Web.csproj', '--launch-profile http', '--non-interactive', '--configuration Debug', `--framework ${tfm}`];
                ctx.record('its-command-line-is-dotnet-watch', !!watch && expected.every(part => watch.cmd.includes(part)) && watch.cmd.indexOf('watch run') < watch.cmd.indexOf('--project'), watch?.cmd);
                const tabs = await t.watchTabs();
                ctx.record('a-terminal-shop-web-watch-with', tabs.length === 1 && tabs[0].flame, json(await t.terminalTabs()));
                // the build of the solution and the app's start
                const started = await t.waitFor(async () => (await t.page())?.pid > 0, 300);
                ctx.record('the-app-answers-on-the-profile', started, (await t.L.terminalText(t.win)).slice(-1500));
                ctx.state.watch.firstPid = (await t.page())?.pid;
                ctx.record('the-page-shows-razor-one-and', (await t.page())?.razor === 'Razor one' && (await t.page())?.code === 'Code one', json(await t.page()));
            },
            expect: recorded(['a-dotnet-watch-process-runs', 'its-command-line-is-dotnet-watch', 'a-terminal-shop-web-watch-with', 'the-app-answers-on-the-profile', 'the-page-shows-razor-one-and']),
        },
        {
            id: 'S-dotnet-watch.3', title: "The profile's launchBrowser opened the browser on its URL (Linux: the stand-in xdg-open)", budget: 60, only: ['linux'], knownIssue: WATCH_SOURCE_BUILT,
            tour: { do: '(the stand-in browser\'s log)', expect: 'It was asked to open the http profile\'s URL.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const t = await tools(ctx);
                ctx.record('the-browser-was-opened-on-launchbrowser', await t.waitFor(async () => t.browserUrls().some(u => u.startsWith(t.url)), 20), json(t.browserUrls()));
            },
            expect: recorded(['the-browser-was-opened-on-launchbrowser']),
        },
        {
            id: 'S-dotnet-watch.4', title: 'A Razor edit and a C# edit saved: applied while it runs, the same process', budget: 240, knownIssue: WATCH_SOURCE_BUILT,
            tour: { do: 'Change "Razor one" to "Razor two" in Index.cshtml, then "Code one" to "Code two" in Index.cshtml.cs, saving each.', expect: 'The terminal says each was applied; the page shows both; the same process serves it.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const t = await tools(ctx);
                const before = await t.succeeded();
                // dotnet watch loses a change saved right after the app first answers; a person saves later than that
                await t.win.waitForTimeout(10000); // deliberate: dotnet watch (SDK 10.0.114) loses a change saved right after the app first answers
                t.edit(INDEX, 'Razor one', 'Razor two');
                ctx.record('a-razor-edit-the-page-shows', await t.waitFor(async () => (await t.page())?.razor === 'Razor two', 60), json(await t.page()));
                ctx.record('the-terminal-says-the-edit-was', await t.waitFor(async () => await t.succeeded() > before, 20), (await t.L.terminalText(t.win)).slice(-1500));
                await t.win.waitForTimeout(3000); // deliberate: the Razor change settles before the next edit (as the old check)
                const afterRazor = await t.succeeded();
                t.edit(INDEX_MODEL, 'Code one', 'Code two');
                ctx.record('a-c-edit-the-page-shows', await t.waitFor(async () => (await t.page())?.code === 'Code two', 60), json(await t.page()));
                ctx.record('the-terminal-says-the-edit-was-2', await t.waitFor(async () => await t.succeeded() > afterRazor, 20), (await t.L.terminalText(t.win)).slice(-1500));
                ctx.record('the-same-process-serves-the-page', (await t.page())?.pid === ctx.state.watch.firstPid, `${ctx.state.watch.firstPid} -> ${(await t.page())?.pid}`);
            },
            expect: recorded(['a-razor-edit-the-page-shows', 'the-terminal-says-the-edit-was', 'a-c-edit-the-page-shows', 'the-terminal-says-the-edit-was-2', 'the-same-process-serves-the-page']),
        },
        {
            id: 'S-dotnet-watch.5', title: 'A rude edit (a parameter type changed) restarts the app; the same dotnet watch runs on', budget: 300, knownIssue: WATCH_SOURCE_BUILT,
            tour: { do: 'Change `Greeting(int n)` to `Greeting(long n)` and save.', expect: 'A new process serves the page with the edits; the same dotnet watch.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const t = await tools(ctx);
                const before = (await t.page())?.pid;
                t.edit(INDEX_MODEL, 'Greeting(int n)', 'Greeting(long n)');
                let now;
                const restarted = await t.waitFor(async () => (now = await t.page())?.pid > 0 && now.pid !== before || await t.waitsForAFix(), 180) && now?.pid > 0 && now.pid !== before;
                const locked = !restarted && await t.lockedByDotnetWatch();
                if (locked) ctx.note('#114: dotnet watch holds the source generator\'s dll on Windows (expected failure)');
                ctx.record('a-new-process-serves-the-page', restarted || locked, `${before} -> ${now?.pid}${locked ? ' (#114)' : ''}`);
                ctx.record('the-same-dotnet-watch-runs-on', watchProcesses(t.folder).some(p => p.pid === ctx.state.watch.pid), json(watchProcesses(t.folder)));
                if (locked) await startAgain(ctx, t);
                else ctx.notApplicable('114-started-again-the-app-answers', 'not needed: no #114 lock');
            },
            expect: recorded(['a-new-process-serves-the-page', 'the-same-dotnet-watch-runs-on', '114-started-again-the-app-answers']),
        },
        {
            id: 'S-dotnet-watch.6', title: 'Keys reach dotnet watch in its terminal: typed text changes nothing, Ctrl+R restarts the app', budget: 240, knownIssue: WATCH_SOURCE_BUILT,
            tour: { do: 'Click into the terminal; type `abc`, **Backspace**, **Enter**; press **Ctrl+R**.', expect: 'The same app answers after the typing; Ctrl+R starts a new process; dotnet watch runs on.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const t = await tools(ctx);
                await t.win.locator('.terminal-tabs-entry').filter({ hasText: 'Shop.Web (watch)' }).first().click();
                await t.win.locator('.terminal-wrapper.active .xterm-screen').first().click();
                await t.win.waitForTimeout(500); // deliberate: the terminal takes the keyboard after the click
                const before = (await t.page())?.pid;
                await t.win.keyboard.type('abc');
                await t.win.keyboard.press('Backspace');
                await t.win.keyboard.press('Enter');
                await t.win.waitForTimeout(3000); // deliberate: the keys must NOT restart the app or stop dotnet watch; a restart would come within this
                ctx.record('typed-text-backspace-and-enter-the', (await t.page())?.pid === before && watchProcesses(t.folder).some(p => p.pid === ctx.state.watch.pid), `${before} -> ${(await t.page())?.pid}`);
                await asWritten(t.win, 'Control+R');
                let now;
                const restarted = await t.waitFor(async () => (now = await t.page())?.pid > 0 && now.pid !== before || await t.waitsForAFix(), 120) && now?.pid > 0 && now.pid !== before;
                const locked = !restarted && await t.lockedByDotnetWatch();
                ctx.record('ctrl-r-restarts-the-app', restarted || locked, `${before} -> ${now?.pid}${locked ? ' (#114)' : ''}`);
                ctx.record('dotnet-watch-runs-on', watchProcesses(t.folder).some(p => p.pid === ctx.state.watch.pid), json(watchProcesses(t.folder)));
                if (locked) await startAgain(ctx, t);
                else ctx.notApplicable('114-started-again-the-app-answers', 'not needed: no #114 lock');
            },
            expect: recorded(['typed-text-backspace-and-enter-the', 'ctrl-r-restarts-the-app', 'dotnet-watch-runs-on', '114-started-again-the-app-answers']),
        },
        {
            id: 'S-dotnet-watch.7', title: 'Started again: the previous dotnet watch ends, a new app, one terminal', budget: 300, knownIssue: WATCH_SOURCE_BUILT,
            tour: { do: 'Right-click **Shop.Web** > **Debug** > **Start with dotnet watch (Hot Reload)** again.', expect: 'A new dotnet watch and app; one terminal "Shop.Web (watch)".', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const t = await tools(ctx);
                const before = (await t.page())?.pid;
                const oldWatch = watchProcesses(t.folder).map(p => p.pid);
                await t.startFromTree();
                const watch = await t.newWatch(oldWatch);
                ctx.state.watch.pid = watch?.pid;
                ctx.record('a-new-dotnet-watch-process', !!watch, json(processes(t.folder)));
                ctx.record('the-previous-dotnet-watch-has-ended', await t.waitFor(async () => !watchProcesses(t.folder).some(p => oldWatch.includes(p.pid)), 30), json(watchProcesses(t.folder)));
                let now;
                ctx.record('a-new-app-serves-the-page', await t.waitFor(async () => (now = await t.page())?.pid > 0 && now.pid !== before, 240), `${before} -> ${now?.pid}`);
                ctx.record('one-terminal-shop-web-watch', (await t.watchTabs()).length === 1, json(await t.terminalTabs()));
            },
            expect: recorded(['a-new-dotnet-watch-process', 'the-previous-dotnet-watch-has-ended', 'a-new-app-serves-the-page', 'one-terminal-shop-web-watch']),
        },
        {
            id: 'S-dotnet-watch.8', title: 'Release in the configuration dropdown: dotnet watch runs the Release build', budget: 420, knownIssue: WATCH_SOURCE_BUILT,
            tour: { do: 'Pick **Release** in the Solution Explorer\'s configuration dropdown; start with dotnet watch again; then **Debug** again.', expect: '`--configuration Release` and `-property:EnableHotReloadInRuntimeConfigDevFile=true` (#72); the app from bin/Release.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const t = await tools(ctx);
                const { win, L, tree } = t;
                await tree.getByRole('button', { name: 'Solution Configuration' }).click();
                await tree.getByRole('menuitemradio', { name: 'Release', exact: true }).click();
                await win.waitForTimeout(1500); // deliberate: lets the configuration change reach the extension before the start
                const before = (await t.page())?.pid;
                const oldWatch = watchProcesses(t.folder).map(p => p.pid);
                await t.startFromTree();
                const watch = await t.newWatch(oldWatch);
                ctx.state.watch.pid = watch?.pid;
                ctx.record('dotnet-watch-runs-with-configuration-release', !!watch && watch.cmd.includes('--configuration Release'), watch?.cmd);
                ctx.record('and-with-property-enablehotreloadinruntimeconfigdevfile-true', !!watch && watch.cmd.includes('-property:EnableHotReloadInRuntimeConfigDevFile=true'), watch?.cmd);
                await L.runCommand(win, 'View: Toggle Maximized Panel').catch(() => {});
                let text = '';
                const seen = new Set();
                let now;
                const answered = await t.waitFor(async () => {
                    for (const line of (await L.terminalText(win)).split('\n')) if (line.trim() && !seen.has(line)) { seen.add(line); text += `${line}\n`; }
                    return (now = await t.page())?.pid > 0 && now.pid !== before || !watchProcesses(t.folder).some(p => p.pid === watch?.pid);
                }, 240) && now?.pid > 0 && now.pid !== before;
                await L.runCommand(win, 'View: Toggle Maximized Panel').catch(() => {});
                let detail = `${before} -> ${now?.pid}; notifications ${json(await L.toasts(win))}; terminal:\n${text.slice(-4000)}`;
                if (!answered) {
                    const args = ['watch', 'run', '--project', ctx.at(WEB, 'Shop.Web.csproj'), '--launch-profile', 'http', '--non-interactive', '--configuration', 'Release', '--framework', ctx.L.appFramework(),
                        '-property:EnableHotReloadInRuntimeConfigDevFile=true'];
                    const { code, output } = await runFor('dotnet', args, ctx.at(WEB), 90);
                    detail += `\nthe same command outside VS Code ended with ${code}:\n${output.slice(-4000)}`;
                }
                ctx.record('the-app-answers-a-new-process', answered, detail);
                const app = processes(t.folder).find(p => !/\bwatch\b/.test(p.cmd) && /Shop\.Web/.test(p.cmd));
                ctx.record('the-app-is-the-release-build', answered && !!app && /[\\/]bin[\\/]Release[\\/]/.test(app.cmd), app?.cmd);
                await tree.getByRole('button', { name: 'Solution Configuration' }).click();
                await tree.getByRole('menuitemradio', { name: 'Debug', exact: true }).click();
                await win.waitForTimeout(1000); // deliberate: the configuration change reaches the extension
            },
            expect: recorded(['dotnet-watch-runs-with-configuration-release', 'and-with-property-enablehotreloadinruntimeconfigdevfile-true', 'the-app-answers-a-new-process', 'the-app-is-the-release-build']),
        },
        {
            id: 'S-dotnet-watch.9', title: 'Closing the terminal ends dotnet watch and the app, the port is free', budget: 300, knownIssue: WATCH_SOURCE_BUILT,
            tour: { do: 'Run **Terminal: Kill the Active Terminal Instance** on "Shop.Web (watch)".', expect: 'No "(watch)" terminal, no dotnet watch or Shop.Web process of this copy; the port is free.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const t = await tools(ctx);
                if (watchProcesses(t.folder).length === 0) {
                    // the Release run failed: a Debug run to close
                    await t.L.clearToasts(t.win);
                    await t.startFromTree();
                    ctx.state.watch.pid = (await t.newWatch())?.pid;
                    await t.waitFor(async () => (await t.page())?.pid > 0, 240);
                }
                ctx.record('dotnet-watch-and-the-app-run', processes(t.folder).length >= 2, json(processes(t.folder)));
                await t.closeWatchTerminal('Shop.Web (watch)');
                ctx.record('no-watch-terminal-is-left', await t.waitFor(async () => (await t.watchTabs()).length === 0, 15), json(await t.terminalTabs()));
                ctx.record('no-dotnet-watch-or-shop-web', await t.waitFor(async () => processes(t.folder).length === 0, 30), json(processes(t.folder)));
                ctx.record('port-is-free-again', await t.waitFor(() => portFree(ctx.state.watch.httpPort), 15));
            },
            expect: recorded(['dotnet-watch-and-the-app-run', 'no-watch-terminal-is-left', 'no-dotnet-watch-or-shop-web', 'port-is-free-again']),
        },
        {
            id: 'S-dotnet-watch.10', title: 'Ctrl+C in the terminal ends dotnet watch and the app and closes the terminal, without a failure message (#66, #152)', budget: 300, knownIssue: WATCH_SOURCE_BUILT,
            tour: { do: 'Start with dotnet watch; press **Ctrl+C** in its terminal.', expect: 'The terminal closes without "dotnet watch exited with code" or a crash notification; nothing is left; the port is free.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const t = await tools(ctx);
                const { win, L } = t;
                await L.clearToasts(win);
                await t.startFromTree();
                const watch = await t.newWatch();
                ctx.record('dotnet-watch-runs-and-the-app', !!watch && await t.waitFor(async () => (await t.page())?.pid > 0, 240), json(processes(t.folder)));
                await win.locator('.terminal-tabs-entry').filter({ hasText: 'Shop.Web (watch)' }).first().click();
                await win.locator('.terminal-wrapper.active .xterm-screen').first().click();
                await win.waitForTimeout(500); // deliberate: the terminal takes the keyboard after the click
                let text = '';
                const seen = new Set();
                await asWritten(win, 'Control+C');
                const closed = await t.waitFor(async () => {
                    for (const line of (await L.terminalText(win)).split('\n')) if (line.trim() && !seen.has(line)) { seen.add(line); text += `${line}\n`; }
                    return (await t.watchTabs()).length === 0;
                }, 30);
                ctx.record('the-terminal-closes', closed, `${json(await t.terminalTabs())}; terminal:\n${text.slice(-1500)}`);
                ctx.record('without-dotnet-watch-exited-with-code', !/exited with code/.test(text), text.slice(-1500));
                ctx.record('and-without-the-notification-of-dotnet', !(await L.toasts(win)).some(toast => CRASH_TOAST.test(toast)), json(await L.toasts(win)));
                ctx.record('no-dotnet-watch-or-shop-web', await t.waitFor(async () => processes(t.folder).length === 0, 30), json(processes(t.folder)));
                ctx.record('port-is-free-again', await t.waitFor(() => portFree(ctx.state.watch.httpPort), 15));
            },
            expect: recorded(['dotnet-watch-runs-and-the-app', 'the-terminal-closes', 'without-dotnet-watch-exited-with-code', 'and-without-the-notification-of-dotnet', 'no-dotnet-watch-or-shop-web', 'port-is-free-again']),
        },
        {
            id: 'S-dotnet-watch.11', title: 'A failed start (a global.json asking for a missing SDK) keeps its terminal with the reason; a key closes it (#66)', budget: 240,
            tour: { do: 'Put a global.json asking for SDK 99.0.100 into Shop.Worker; start Shop.Worker with dotnet watch; press **Enter** in its terminal.', expect: 'The terminal "Shop.Worker (watch)" stays with dotnet\'s reason and "dotnet watch exited with code N. Press any key to close the terminal."; no notification; the key closes it.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const t = await tools(ctx);
                const { win, L, tree } = t;
                const globalJson = ctx.at('src/Shop.Worker/global.json');
                writeFileSync(globalJson, JSON.stringify({ sdk: { version: '99.0.100', rollForward: 'disable' } }));
                try {
                    await L.clearToasts(win);
                    await L.expandPath(win, tree, ['Contoso', 'src']);
                    await L.contextMenu(win, tree, 'Shop.Worker', ['Debug', 'Start with dotnet watch (Hot Reload)']);
                    const workerTabs = async () => (await t.terminalTabs()).filter(tab => tab.name.includes('Shop.Worker (watch)'));
                    // Windows: the launcher's code for a missing SDK is 0x8000809B, said as "-2147450725 (0x8000809B)"; the line wraps: read joined
                    const said = windows
                        ? /dotnet watch exited with code -2147450725 \(0x8000809B\)\. Press any key to close the terminal\./
                        : /dotnet watch exited with code \d+\. Press any key to close the terminal\./;
                    ctx.record('the-terminal-says-dotnet-watch-exited', await t.waitFor(async () => said.test((await L.terminalText(win)).replace(/\n/g, '')), 60), (await L.terminalText(win)).slice(-1500));
                    ctx.record('and-keeps-dotnet-s-output-with', /99\.0\.100/.test(await L.terminalText(win)), (await L.terminalText(win)).slice(-1500));
                    await win.waitForTimeout(2000); // deliberate: the terminal must STAY open; a close would come within this
                    const tabs = await workerTabs();
                    ctx.record('the-terminal-shop-worker-watch-with', tabs.length === 1 && tabs[0].flame, json(await t.terminalTabs()));
                    ctx.record('no-terminated-with-exit-code-notification', !(await L.toasts(win)).some(text => /terminated with exit code/.test(text)), json(await L.toasts(win)));
                    ctx.record('no-notification-of-dotnet-watch-s', !(await L.toasts(win)).some(text => CRASH_TOAST.test(text)), json(await L.toasts(win)));
                    // (no clearToasts here: its Escape is a key, and a key closes the terminal)
                    await win.locator('.terminal-tabs-entry').filter({ hasText: 'Shop.Worker (watch)' }).first().click();
                    await win.locator('.terminal-wrapper.active .xterm-screen').first().click();
                    await win.waitForTimeout(500); // deliberate: the terminal takes the keyboard after the click
                    await win.keyboard.press('Enter');
                    ctx.record('a-key-closes-it', await t.waitFor(async () => (await workerTabs()).length === 0, 15), json(await t.terminalTabs()));
                } finally {
                    rmSync(globalJson, { force: true });
                }
            },
            expect: recorded(['the-terminal-says-dotnet-watch-exited', 'and-keeps-dotnet-s-output-with', 'the-terminal-shop-worker-watch-with', 'no-terminated-with-exit-code-notification',
                'no-notification-of-dotnet-watch-s', 'a-key-closes-it']),
        },
        {
            id: 'S-dotnet-watch.12', title: "A file added to wwwroot: dotnet watch's crash is named, Start Again starts it again (#152)", budget: 600, knownIssue: WATCH_SOURCE_BUILT,
            tour: {
                do: 'Start with dotnet watch; change wwwroot/css/site.css, then add a new .css next to it; click **Start Again** in the notification.',
                expect: 'When dotnet watch crashes on the added file (dotnet/sdk#55335) a notification names the cause with Start Again, which starts the same run again.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const t = await tools(ctx);
                const { win, L } = t;
                await L.clearToasts(win);
                await t.startFromTree();
                const watch = await t.newWatch();
                ctx.record('dotnet-watch-runs-and-the-app', !!watch && await t.waitFor(async () => (await t.page())?.pid > 0, 240), json(processes(t.folder)));
                await win.waitForTimeout(10000); // deliberate: dotnet watch loses changes made right after the app first answers
                const siteCss = ctx.at(WEB, 'wwwroot', 'css', 'site.css');
                const siteCssBefore = readFileSync(siteCss, 'utf8');
                writeFileSync(siteCss, `${siteCssBefore}\n/* edited while dotnet watch runs */\n`);
                await t.waitFor(async () => /Static asset changes applied|site\.css/.test((await L.terminalText(win)).replace(/\n/g, '')), 20);
                const added = ctx.at(WEB, 'wwwroot', 'css', `added-${Date.now()}.css`);
                writeFileSync(added, '/* added while dotnet watch runs */\n');
                let toast = await L.waitForToast(win, CRASH_TOAST, 45);
                let reproduced = !!toast;
                if (!toast) {
                    ctx.record('no-crash-dotnet-watch-runs-on', watchProcesses(t.folder).some(p => p.pid === watch?.pid), json(watchProcesses(t.folder)));
                    ctx.record('and-no-notification', !(await L.toasts(win)).some(text => CRASH_TOAST.test(text)), json(await L.toasts(win)));
                    await t.closeWatchTerminal('Shop.Web (watch)');
                    ctx.record('closed-nothing-is-left', await t.waitFor(async () => processes(t.folder).length === 0, 30), json(processes(t.folder)));
                    if (!windows) {
                        ctx.note('this SDK did not crash on the added file: the path is tested with a forced exit (the stand-in dotnet prints the crash and exits with 1)');
                        writeFileSync(CRASH_ONCE, '');
                        await t.startFromTree();
                        toast = await L.waitForToast(win, CRASH_TOAST, 45);
                        reproduced = !!toast;
                    }
                } else {
                    ctx.note('the SDK crashed on the added file (dotnet/sdk#55335): the real crash is named');
                    for (const slug of ['no-crash-dotnet-watch-runs-on', 'and-no-notification', 'closed-nothing-is-left']) ctx.notApplicable(slug, 'the SDK crashed: not this way');
                }
                if (!reproduced) {
                    // Windows without the crash: not reproduced in this run (the forced exit needs the stand-in dotnet of Linux and macOS)
                    for (const slug of ['a-notification-names-the-cause-dotnet', 'the-terminal-shows-the-crash-s', 'the-notification-has-start-again', 'start-again-a-new-dotnet-watch',
                        'the-app-answers-again', 'one-terminal-shop-web-watch-the', 'closed-nothing-is-left-2', 'no-crash-notification-after-a-stop']) { if (windows) ctx.notApplicable(slug, 'not reproduced on Windows in this run (the forced exit needs the stand-in dotnet of Linux and macOS)'); else ctx.record(slug, false, 'no notification'); }
                    rmSync(added, { force: true });
                    writeFileSync(siteCss, siteCssBefore);
                    return;
                }
                const toastText = (await toast.innerText()).replace(/\s+/g, ' ');
                ctx.record('a-notification-names-the-cause-dotnet',
                    /dotnet watch of Shop\.Web ended: a new static file \(in wwwroot, or a new \.css next to a page or component\) made it crash\. This is a known bug of the \.NET SDK \(dotnet\/sdk#55335\)/.test(toastText), toastText);
                const said = /dotnet watch exited with code 1\. Press any key to close the terminal\./;
                ctx.record('the-terminal-shows-the-crash-s', await t.waitFor(async () => said.test((await L.terminalText(win)).replace(/\n/g, '')), 20)
                    && /HotReloadMSBuildWorkspace|Microsoft\.DotNet\.Watch\./.test((await L.terminalText(win)).replace(/\n/g, '')), (await L.terminalText(win)).slice(-1500));
                const again = toast.getByRole('button', { name: 'Start Again' });
                ctx.record('the-notification-has-start-again', await again.count() === 1, toastText);
                const oldWatch = watchProcesses(t.folder).map(p => p.pid);
                await again.click();
                const restarted = await t.newWatch(oldWatch);
                ctx.record('start-again-a-new-dotnet-watch', !!restarted && ['Shop.Web.csproj', '--launch-profile http', '--configuration Debug'].every(part => restarted.cmd.includes(part)), restarted?.cmd);
                ctx.record('the-app-answers-again', await t.waitFor(async () => (await t.page())?.pid > 0, 240), json(processes(t.folder)));
                ctx.record('one-terminal-shop-web-watch-the', await t.waitFor(async () => (await t.watchTabs()).length === 1, 15), json(await t.terminalTabs()));
                await t.closeWatchTerminal('Shop.Web (watch)');
                ctx.record('closed-nothing-is-left-2', await t.waitFor(async () => processes(t.folder).length === 0, 30), json(processes(t.folder)));
                ctx.record('no-crash-notification-after-a-stop', !(await L.toasts(win)).some(text => CRASH_TOAST.test(text)), json(await L.toasts(win)));
                rmSync(added, { force: true });
                writeFileSync(siteCss, siteCssBefore);
            },
            expect: recorded(['dotnet-watch-runs-and-the-app', 'no-crash-dotnet-watch-runs-on', 'and-no-notification', 'closed-nothing-is-left', 'a-notification-names-the-cause-dotnet',
                'the-terminal-shows-the-crash-s', 'the-notification-has-start-again', 'start-again-a-new-dotnet-watch', 'the-app-answers-again', 'one-terminal-shop-web-watch-the',
                'closed-nothing-is-left-2', 'no-crash-notification-after-a-stop']),
        },
        {
            id: 'S-dotnet-watch.13', title: '.NET: Start with dotnet watch (Hot Reload) from the palette runs the startup project', budget: 180, knownIssue: WATCH_SOURCE_BUILT,
            tour: { do: 'Run **.NET: Start with dotnet watch (Hot Reload)**; close its terminal.', expect: 'dotnet watch runs Shop.Web with --launch-profile http in "Shop.Web (watch)".', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const t = await tools(ctx);
                await t.L.runCommand(t.win, '.NET: Start with dotnet watch (Hot Reload)');
                const watch = await t.newWatch();
                ctx.record('dotnet-watch-runs-shop-web-with', !!watch && watch.cmd.includes('Shop.Web.csproj') && watch.cmd.includes('--launch-profile http'), watch?.cmd);
                ctx.record('in-a-terminal-shop-web-watch', (await t.watchTabs()).length === 1, json(await t.terminalTabs()));
                await t.closeWatchTerminal('Shop.Web (watch)');
                ctx.record('closed-nothing-is-left-3', await t.waitFor(async () => processes(t.folder).length === 0, 30), json(processes(t.folder)));
            },
            expect: recorded(['dotnet-watch-runs-shop-web-with', 'in-a-terminal-shop-web-watch', 'closed-nothing-is-left-3']),
        },
        {
            id: 'S-dotnet-watch.14', title: 'From the palette with the https profile: the HTTPS development certificate is checked', budget: 180, knownIssue: WATCH_SOURCE_BUILT,
            tour: { do: 'Make **https** the startup profile; run **.NET: Start with dotnet watch (Hot Reload)**.', expect: 'dotnet watch runs with --launch-profile https; the log says the certificate was checked (a missing or untrusted one brings Trust Certificate).', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const t = await tools(ctx);
                const allCertLines = () => logLines(ctx.ws.work, /HTTPS development certificate: |Checking the HTTPS development certificate failed/);
                const earlier = allCertLines();
                const certLines = () => allCertLines().filter(line => !earlier.includes(line));
                t.setStartupProfile('https');
                ctx.record('the-startup-project-is-shop-web-2', await t.waitFor(async () => await startupText(ctx) === 'Shop.Web: https', 30), await startupText(ctx));
                await t.L.runCommand(t.win, '.NET: Start with dotnet watch (Hot Reload)');
                const watch = await t.newWatch();
                ctx.record('dotnet-watch-runs-with-launch-profile', !!watch && watch.cmd.includes('--launch-profile https'), watch?.cmd);
                ctx.record('the-https-certificate-is-checked-log', await t.waitFor(async () => certLines().length > 0, 30), json(certLines()));
                const state = certLines()[0]?.match(/certificate: (\w+)/)?.[1];
                if (state === 'none' || state === 'untrusted') {
                    const toast = await t.L.waitForToast(t.win, /HTTPS development certificate/, 15);
                    ctx.record('a-missing-or-untrusted-certificate-the', !!toast && /Trust Certificate/.test(await toast.innerText()), state);
                } else {
                    ctx.notApplicable('a-missing-or-untrusted-certificate-the', `the certificate is ${state}: no prompt to check`);
                }
                await t.closeWatchTerminal('Shop.Web (watch)');
                ctx.record('closed-nothing-is-left-4', await t.waitFor(async () => processes(t.folder).length === 0, 30), json(processes(t.folder)));
                t.setStartupProfile('http');
            },
            expect: recorded(['the-startup-project-is-shop-web-2', 'dotnet-watch-runs-with-launch-profile', 'the-https-certificate-is-checked-log', 'a-missing-or-untrusted-certificate-the', 'closed-nothing-is-left-4']),
        },
        {
            id: 'S-dotnet-watch.15', title: 'From the palette without a startup project: a pick of the startable projects', budget: 180, knownIssue: WATCH_SOURCE_BUILT,
            tour: { do: 'Empty launch.json\'s configurations; run **.NET: Start with dotnet watch (Hot Reload)**, pick **Shop.Web**.', expect: 'No startup project in the status bar; the pick lists Shop.Web and Shop.Worker, not Shop.Core; Shop.Web runs with its first profile.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const t = await tools(ctx);
                writeFileSync(ctx.at('.vscode/launch.json'), JSON.stringify({ version: '0.2.0', configurations: [] }, null, 4));
                ctx.record('no-startup-project-in-the-status', await t.waitFor(async () => !/Shop\.Web/.test(await startupText(ctx)), 30), await startupText(ctx));
                await t.L.runCommand(t.win, '.NET: Start with dotnet watch (Hot Reload)');
                let items = [];
                await t.waitFor(async () => (items = await t.L.quickItems(t.win)).some(i => i.startsWith('Shop.Web')), 15);
                const names = items.map(i => i.split(' ')[0]);
                ctx.record('the-pick-lists-shop-web-and', names.includes('Shop.Web') && names.includes('Shop.Worker'), json(items));
                ctx.record('not-the-class-library-shop-core', !names.includes('Shop.Core'), json(items));
                await t.win.locator('.quick-input-list .monaco-list-row').filter({ hasText: /^Shop\.Web/ }).first().click();
                const watch = await t.newWatch();
                ctx.record('the-picked-shop-web-runs-with', !!watch && watch.cmd.includes('Shop.Web.csproj') && watch.cmd.includes('--launch-profile http'), watch?.cmd);
                await t.closeWatchTerminal('Shop.Web (watch)');
                ctx.record('closed-nothing-is-left-5', await t.waitFor(async () => processes(t.folder).length === 0, 30), json(processes(t.folder)));
            },
            expect: recorded(['no-startup-project-in-the-status', 'the-pick-lists-shop-web-and', 'not-the-class-library-shop-core', 'the-picked-shop-web-runs-with', 'closed-nothing-is-left-5']),
        },
        {
            id: 'S-dotnet-watch.16', title: 'A .NET Framework project (net48, in a VS Code of its own): dotnet watch cannot hot reload it', budget: 240,
            tour: { do: 'Open the net-framework fixture; right-click **Legacy.App** > **Debug** > **Start with dotnet watch (Hot Reload)**.', expect: '"Legacy.App targets .NET Framework (net48), which dotnet watch cannot hot reload"; no watch terminal or process.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const { L } = ctx;
                killAll(ctx.ws.folder);
                const fw = L.prepareFixture('net-framework');
                // one solution file, or the window asks which one to open
                rmSync(join(fw.folder, 'NetFramework.sln'));
                const second = await L.launch(fw, { args: ['--password-store=basic'], userSettings: { 'terminal.integrated.tabs.hideCondition': 'never' } });
                try {
                    const tree = await L.openSolutionExplorer(second.win);
                    await L.settle(second.win, tree);
                    await L.expandPath(second.win, tree, ['NetFramework']);
                    await L.contextMenu(second.win, tree, 'Legacy.App', ['Debug', 'Start with dotnet watch (Hot Reload)']);
                    const toast = await L.waitForToast(second.win, /cannot hot reload/, 20);
                    ctx.record('legacy-app-targets-net-framework-net48', !!toast && /Legacy\.App targets \.NET Framework \(net48\), which dotnet watch cannot hot reload/.test(await toast.innerText()), toast ? await toast.innerText() : 'no message');
                    await second.win.waitForTimeout(2000); // deliberate: no watch terminal or process may start; one would come within this
                    const tabs = await second.win.locator('.terminal-tabs-entry').allTextContents().catch(() => []);
                    ctx.record('no-watch-terminal', !tabs.some(name => name.includes('(watch)')), json(tabs));
                    ctx.record('no-dotnet-watch-process', watchProcesses(fw.folder).length === 0, json(watchProcesses(fw.folder)));
                } finally {
                    await second.app.close();
                    killAll(fw.folder);
                    rmSync(fw.work, { recursive: true, force: true });
                }
            },
            expect: recorded(['legacy-app-targets-net-framework-net48', 'no-watch-terminal', 'no-dotnet-watch-process']),
        },
        {
            id: 'S-dotnet-watch.17', title: 'Clean-up: nothing of this copy runs', budget: 60,
            tour: { do: '(every terminal killed)', expect: 'No dotnet watch or Shop.Web process of this copy.' },
            run: async ctx => {
                await ctx.L.runCommand(ctx.win, 'Terminal: Kill All Terminals').catch(() => {});
                killAll(ctx.ws.folder);
            },
            expect: [{ id: 'S-dotnet-watch.17/nothing-runs', check: async ctx => ({ ok: await ctx.waitFor(() => processes(ctx.ws.folder).length === 0, 30), detail: json(processes(ctx.ws.folder)) }) }],
        },
    ],
};
