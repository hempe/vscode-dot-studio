// docs/run-and-debug.md, "Start with dotnet watch (Hot Reload)", in the real VS Code on a copy of the sample (Linux and Windows):
// - Debug > Start with dotnet watch (Hot Reload) on Shop.Web: a terminal "Shop.Web (watch)" with the flame icon; its process is
//   `dotnet watch run --project ...Shop.Web.csproj --launch-profile http --non-interactive --configuration Debug --framework net10.0`
//   (read from the process list: the terminal shows the program's output, not its command line); the app answers on the profile's port;
//   Linux: the profile's launchBrowser opens the browser (a stand-in xdg-open records the URL; Windows: suppressed, no browser on the runner)
// - a Razor string and a C# string changed and saved: "Hot reload succeeded" (SDK 10.0.1xx) or "C# and Razor changes applied" (10.0.4xx) in the terminal, the page shows both, the same process (pid)
// - a rude edit (a method's parameter type changed): the app restarts (a new pid) and shows the page
// - keys reach dotnet watch: typed text, Backspace and Enter change nothing; Ctrl+R restarts the app, dotnet watch runs on
// - started again: the previous app ends, one "Shop.Web (watch)" terminal, a new watch process
// - Release in the Solution Explorer's configuration dropdown: `--configuration Release`
// - closing the terminal (Terminal: Kill the Active Terminal Instance) leaves no dotnet watch or Shop.Web process of this copy
//   (Linux: /proc; Windows: Win32_Process, so Shop.Web.exe) and frees the port
// - Ctrl+C in the terminal ends dotnet watch and the app and closes the terminal, without the failure's message (it runs in sh / PowerShell, #66)
// - a failed start (Shop.Worker with a global.json that asks for an SDK that is not installed, so dotnet exits with an error, #66):
//   the terminal "Shop.Worker (watch)" with the flame icon stays open with the reason and "dotnet watch exited with code N. Press any
//   key to close the terminal.", no "terminated with exit code" notification; a key closes it
// - a file added to wwwroot while it runs (#152): dotnet watch of SDK 10.0.4xx may crash on it ("Unexpected true - file
//   HotReloadMSBuildWorkspace.cs", dotnet/sdk#55335; Windows CI); then a notification names the cause (a new static file, a
//   known .NET SDK bug) with Start Again, which starts the same run again (a new dotnet watch, the app answers, one terminal). When the
//   SDK runs on (Linux: inotify reports the file as updated), the path is tested with a forced exit on Linux and macOS: a stand-in
//   `dotnet` first on the terminals' PATH (terminal.integrated.env) prints the crash to stderr and exits with 1, once; on Windows the
//   check says it was not reproduced. The Ctrl+C and failed-start parts check that those ends get no such notification
// - .NET: Start with dotnet watch (Hot Reload) from the palette runs the startup project; with the `https` profile as startup profile it
//   checks the HTTPS certificate (its log line; a prompt when the certificate is missing or untrusted); without a startup project it asks
//   among the startable loaded projects
// - a .NET Framework project (fixture net-framework, net48): the message that dotnet watch cannot hot reload it, no terminal
// - #98, with shinobi.debug.hotReloadOnStartWithoutDebugging on: Ctrl+F5 runs the startup project under dotnet watch (its "(watch)"
//   terminal, --launch-profile http, the app answers) and starts no debug session; Ctrl+F5 again restarts it (a new dotnet watch, one terminal)
// The ports of the profiles are free ones picked for the run (other checks use 5184 and 7237).
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { execFileSync, execSync, spawn } from 'node:child_process';
import {
    prepareWorkspace, prepareFixture, launch, openSolutionExplorer, settle, check, part, runCommand, contextMenu, quickItems,
    terminalText, waitForToast, clearToasts, toasts, screenshotFailure, expandPath, appFramework,
} from './lib.mjs';
import { expectedFailure } from './lib-refactor.mjs';

// The sample's framework (written for net10.0, retargeted to appFramework())
const tfm = appFramework();

const windows = process.platform === 'win32';

/** A port nothing listens on now */
const freePort = () => new Promise(resolve => {
    const server = createServer().listen(0, 'localhost', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});
const portFree = port => new Promise(resolve => {
    const server = createServer().once('error', () => resolve(false)).once('listening', () => server.close(() => resolve(true)));
    server.listen(port, 'localhost');
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const until = async (condition, seconds) => {
    for (let i = 0; i < seconds * 2; i++) {
        if (await condition()) return true;
        await sleep(500);
    }
    return false;
};

const httpPort = await freePort();
let httpsPort = await freePort();
while (httpsPort === httpPort) httpsPort = await freePort();
const url = `http://localhost:${httpPort}`;

// Hot Reload on Start Without Debugging (#98) is on for this copy: nothing else here starts without debugging
const ws = prepareWorkspace({ 'shinobi.debug.hotReloadOnStartWithoutDebugging': true }, {});
const web = join(ws.folder, 'src/Shop.Web');
// The page shows a Razor string, a string set in C# and the app's process id
const indexPage = join(web, 'Pages/Index.cshtml');
// (after the heading, whatever it says: the sample's comes from Labels.resx)
writeFileSync(indexPage, readFileSync(indexPage, 'utf8').replace('</h1>',
    '</h1>\n    <p id="razor">Razor one</p>\n    <p id="code">@Model.Message</p>\n    <p id="pid">@System.Environment.ProcessId</p>'));
const indexModel = join(web, 'Pages/Index.cshtml.cs');
writeFileSync(indexModel, `using Microsoft.AspNetCore.Mvc;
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
const edit = (file, from, to) => writeFileSync(file, readFileSync(file, 'utf8').replace(from, to));
// The profiles on ports of this run; http opens the browser (dotnet watch does that, from the profile)
const settingsFile = join(web, 'Properties/launchSettings.json');
const settings = JSON.parse(readFileSync(settingsFile, 'utf8'));
settings.profiles.http.applicationUrl = url;
settings.profiles.http.launchBrowser = true;
settings.profiles.https.applicationUrl = `https://localhost:${httpsPort};${url}`;
writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
const launchJson = join(ws.folder, '.vscode/launch.json');
const setStartupProfile = profile => edit(launchJson, /"launchSettingsProfile":\s*"\w+"/, `"launchSettingsProfile": "${profile}"`);

// Linux: a stand-in xdg-open records the URLs the browser was asked to open; no session bus. Windows: no browser on the runner
const bin = join(ws.work, 'bin');
const opened = join(ws.work, 'opened.txt');
mkdirSync(bin, { recursive: true });
writeFileSync(join(bin, 'xdg-open'), `#!/bin/sh\necho "$@" >> '${opened}'\nexit 0\n`);
chmodSync(join(bin, 'xdg-open'), 0o755);
process.env.PATH = `${bin}${windows ? ';' : ':'}${process.env.PATH}`;
process.env.DBUS_SESSION_BUS_ADDRESS = 'disabled:';
if (windows) process.env.DOTNET_WATCH_SUPPRESS_LAUNCH_BROWSER = '1';
// macOS: .NET opens URLs with /usr/bin/open, not through PATH; dotnet watch takes the browser from DOTNET_WATCH_BROWSER_PATH (the stand-in)
if (process.platform === 'darwin') process.env.DOTNET_WATCH_BROWSER_PATH = join(bin, 'xdg-open');
const browserUrls = () => existsSync(opened) ? readFileSync(opened, 'utf8').split(/\r?\n/).filter(Boolean) : [];

// #152 (Linux and macOS): a stand-in dotnet first on the terminals' PATH only. While `crashOnce` exists, `dotnet watch ...` prints dotnet
// watch's crash on an added file to stderr and exits with 1 (and removes the file); everything else runs the real dotnet
const terminalBin = join(ws.work, 'terminal-bin');
const crashOnce = join(ws.work, 'crash-once');
if (!windows) {
    const realDotnet = execFileSync('sh', ['-c', 'command -v dotnet'], { encoding: 'utf8' }).trim();
    mkdirSync(terminalBin, { recursive: true });
    writeFileSync(join(terminalBin, 'dotnet'), [
        '#!/bin/sh',
        `if [ "$1" = watch ] && [ -f '${crashOnce}' ]; then`,
        `  rm -f '${crashOnce}'`,
        '  echo "dotnet watch ❌ An unexpected error occurred: System.InvalidOperationException: Unexpected true - file HotReloadMSBuildWorkspace.cs line 158" >&2',
        '  echo "   at Microsoft.CodeAnalysis.Contract.Fail(String message, Int32 lineNumber, String filePath)" >&2',
        '  echo "   at Microsoft.CodeAnalysis.ExternalAccess.HotReload.Api.HotReloadMSBuildWorkspace.UpdateFileContentAsync(IEnumerable\\`1 changedFiles, CancellationToken cancellationToken)" >&2',
        '  exit 1',
        'fi',
        `exec '${realDotnet}' "$@"`,
        '',
    ].join('\n'));
    chmodSync(join(terminalBin, 'dotnet'), 0o755);
}
const CRASH_TOAST = /a new static file \(in wwwroot, or a new \.css next to a page or component\) made it crash/;

/** The processes of this copy: dotnet watch (its command line names the project's full path) and the app; { pid, cmd } */
function processes(folder) {
    let all;
    if (windows) {
        const json = execFileSync('powershell', ['-NoProfile', '-Command',
            'Get-CimInstance Win32_Process | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
        all = JSON.parse(json).map(p => ({ pid: p.ProcessId, cmd: `${p.CommandLine ?? p.Name ?? ''}` }));
    } else if (process.platform === 'darwin') {
        // macOS has no /proc: ps lists the pid and the command line with its arguments
        all = execFileSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\n')
            .map(line => /^\s*(\d+)\s+(.*)$/.exec(line)).filter(Boolean).map(m => ({ pid: Number(m[1]), cmd: m[2].trim() }));
    } else {
        all = readdirSync('/proc').filter(name => /^\d+$/.test(name)).map(pid => {
            try { return { pid: Number(pid), cmd: readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ').trim() }; } catch { return undefined; }
        }).filter(Boolean);
    }
    const lower = folder.toLowerCase().replace(/\\/g, '/');
    // Not the extension's `dotnet msbuild -getProperty:TargetPath` of the project (a change of the solution configuration asks it for the
    // startup project's output): it names Shop.Web.csproj, is no part of the run and ends by itself
    return all.filter(p => p.pid !== process.pid && p.cmd.toLowerCase().replace(/\\/g, '/').includes(lower) && /watch|Shop\.Web|Legacy\.App/i.test(p.cmd)
        && !/\bmsbuild\b.*-getProperty:/i.test(p.cmd));
}
// dotnet watch itself, not the shell that runs it in the terminal (Linux: `/bin/sh -c <script> sh <message> dotnet watch run ...`, whose
// command line holds dotnet watch's; Windows: PowerShell with -EncodedCommand, whose command line does not), #66; processes() lists both
const watchProcesses = folder => processes(folder).filter(p => /\bwatch\b/.test(p.cmd) && /--non-interactive/.test(p.cmd) && !/^\/bin\/sh -c /.test(p.cmd));
const killAll = folder => {
    for (const p of processes(folder)) {
        try { if (windows) execFileSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore' }); else process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ }
    }
};

/** The TCP ports listened on, with their programs (a diagnostic) */
const listeners = () => {
    try {
        return windows
            ? execFileSync('powershell', ['-NoProfile', '-Command',
                'Get-NetTCPConnection -State Listen | ForEach-Object { "$($_.LocalAddress):$($_.LocalPort) $($_.OwningProcess) $((Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).ProcessName)" }'], { encoding: 'utf8' })
            : execFileSync('ss', ['-ltnp'], { encoding: 'utf8' });
    } catch (error) {
        return String(error);
    }
};

/** Runs a program for up to `seconds` (then ends it with what it started); its exit code (or "still running") and all its output */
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

/** The page's three values, or undefined while the app does not answer */
const page = async () => {
    const html = await fetch(url, { signal: AbortSignal.timeout(3000) }).then(r => r.text(), () => undefined);
    if (!html) return undefined;
    const value = id => html.match(new RegExp(`id="${id}">([^<]*)<`))?.[1];
    return { razor: value('razor'), code: value('code'), pid: Number(value('pid')) };
};

/** The extension's log lines (the log channel's files in the profile) that match */
const logLines = (work, pattern) => {
    const walk = dir => readdirSync(dir).flatMap(name => { const full = join(dir, name); return statSync(full).isDirectory() ? walk(full) : [full]; });
    const root = join(work, 'profile/logs');
    if (!existsSync(root)) return [];
    return walk(root).filter(f => f.endsWith('.log')).flatMap(f => readFileSync(f, 'utf8').split(/\r?\n/).filter(line => pattern.test(line)));
};

check(`port ${httpPort} is free before the run`, await portFree(httpPort));
// The SDK dotnet picks here (CI runners have several; the newest wins)
try { console.log(`      dotnet ${execFileSync('dotnet', ['--version'], { cwd: ws.folder, encoding: 'utf8' }).trim()}`); } catch { /* shown by the failures */ }
execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });

const { app, win } = await launch(ws, {
    args: ['--password-store=basic'],
    // The terminal tabs always show (also for one terminal): their names and icons are read there
    userSettings: {
        'terminal.integrated.tabs.hideCondition': 'never', 'terminal.integrated.confirmOnKill': 'never',
        // The stand-in dotnet of #152's forced exit, for the terminals only (the extension's own dotnet calls use the real one)
        ...(windows ? {} : { [`terminal.integrated.env.${process.platform === 'darwin' ? 'osx' : 'linux'}`]: { PATH: `${terminalBin}:\${env:PATH}` } }),
    },
});
const waitFor = async (condition, seconds) => {
    for (let i = 0; i < seconds * 2; i++) {
        if (await condition()) return true;
        await win.waitForTimeout(500);
    }
    return false;
};
/** The terminal tabs: { name, flame } */
const terminalTabs = async () => win.locator('.terminal-tabs-entry').evaluateAll(tabs => tabs.map(tab => ({
    name: tab.textContent.replace(/\s+/g, ' ').trim(),
    flame: !!tab.querySelector('.codicon-flame'),
})));
const watchTabs = async () => (await terminalTabs()).filter(tab => tab.name.includes('Shop.Web (watch)'));
/** Closes the "(watch)" terminal: its tab is made the active one, then Terminal: Kill the Active Terminal Instance */
const closeWatchTerminal = async name => {
    // The notifications cover the right of the panel, where the tabs are (the certificate prompt; a failed run's "terminated with exit code")
    await clearToasts(win);
    await win.locator('.terminal-tabs-entry').filter({ hasText: name }).first().click();
    await win.waitForTimeout(500);
    await runCommand(win, 'Terminal: Kill the Active Terminal Instance');
};
/** Waits for one dotnet watch process of this copy that is not one of `before`; returns it */
const newWatch = async (before = []) => {
    let found;
    await waitFor(async () => (found = watchProcesses(ws.folder).find(p => !before.includes(p.pid))) !== undefined, 60);
    return found;
};
const startFromTree = async tree => {
    await contextMenu(win, tree, 'Shop.Web', ['Debug', 'Start with dotnet watch (Hot Reload)']);
};

/** dotnet watch has given up on a failed build ("Fix the error to continue", in the terminal's rows on the screen) */
const waitsForAFix = async () => /Fix the error to continue/.test(await terminalText(win));
/**
 * #114: on Windows dotnet watch itself (SDK 11.0.101, its dotnet-watch.dll process) keeps the sample's source generator
 * (bin\Debug\netstandard2.0\Shop.Generators.dll) open, so a rebuild (a rude edit, Ctrl+R) cannot copy it (MSB3027 "The file is locked by:
 * .NET Host (<its pid>)") and waits for "Fix the error". Upstream: docs/superpowers/upstream/dotnet-sdk-watch-generator-lock.md. Prints
 * the terminal's last lines, the errors and the process holding the file; true when that is dotnet watch (then: expected failures, and
 * dotnet watch is started again so the parts after it have an app)
 */
const lockedByDotnetWatch = async () => {
    await screenshotFailure(win);
    // the whole terminal (the rows on the screen end with the build's summary)
    await win.locator('.terminal-wrapper.active .xterm-screen').first().click().catch(() => {});
    await runCommand(win, 'Terminal: Select All').catch(() => {});
    await runCommand(win, 'Terminal: Copy Selection').catch(() => {});
    const all = await app.evaluate(({ clipboard }) => clipboard.readText()).catch(() => '');
    // MSBuild breaks a long line at the console's width: the last 40 lines as they are, then the errors joined into one line each
    const lines = all.split(/\r?\n/);
    console.log(`      the terminal's last lines:\n${lines.slice(-40).map(line => `        ${line}`).join('\n')}`);
    const joined = lines.join('');
    console.log(`      the errors:\n${[...joined.matchAll(/error MSB\d+:.*?(?=error MSB\d+:|\d+ Warning\(s\)|\d+ Error\(s\)|$)/g)].map(m => `        ${m[0]}`).join('\n')}`);
    const holders = [...new Set([...joined.matchAll(/locked by:\s*"([^"]+)"/g)].flatMap(m => [...m[1].matchAll(/\((\d+)\)/g)].map(p => Number(p[1]))))];
    const everything = (() => { try { return windows ? JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,CommandLine | ConvertTo-Json -Compress'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60000 })).map(p => ({ pid: p.ProcessId, ppid: p.ParentProcessId, cmd: `${p.CommandLine ?? ''}` })) : []; } catch { return []; } })();
    for (const pid of holders) console.log(`      holds the file: ${pid} ${JSON.stringify(everything.find(p => p.pid === pid) ?? 'gone')}`);
    console.log(`      the .NET processes:\n${everything.filter(p => /dotnet|VBCSCompiler|MSBuild|Shop\./i.test(p.cmd)).map(p => `        ${p.pid} (parent ${p.ppid}) ${p.cmd.slice(0, 400)}`).join('\n')}`);
    const watching = watchProcesses(ws.folder).map(p => p.pid);
    return windows && /Shop\.Generators\.dll/.test(joined) && holders.some(pid => watching.includes(pid));
};
/** check, or an expected failure when dotnet watch held the generator (#114) */
const knownIf = locked => locked ? (name, ok, detail) => expectedFailure(name, ok, `${detail} (#114: dotnet watch holds the source generator's dll on Windows)`) : check;

try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    const item = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
    const startup = async () => (await item.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    check('the startup project is "Shop.Web: http"', await waitFor(async () => await startup() === 'Shop.Web: http', 30), await startup());
    await expandPath(win, tree, ['Contoso', 'src']);

    let watch;
    let firstPid;
    /** #114: started again (a new dotnet watch loads the generator after its build), as a person would after "Fix the error" */
    const startAgain = async () => {
        const oldWatch = watchProcesses(ws.folder).map(p => p.pid);
        await startFromTree(tree);
        watch = await newWatch(oldWatch);
        check('#114: started again, the app answers', await waitFor(async () => (await page())?.pid > 0, 240), JSON.stringify(processes(ws.folder)));
    };
    await part('Debug > Start with dotnet watch (Hot Reload)', async () => {
        await startFromTree(tree);
        watch = await newWatch();
        check('a dotnet watch process runs', !!watch, JSON.stringify(processes(ws.folder)));
        const expected = ['watch run', '--project', 'Shop.Web.csproj', '--launch-profile http', '--non-interactive', '--configuration Debug', `--framework ${tfm}`];
        check(`its command line is "dotnet watch run --project ...Shop.Web.csproj --launch-profile http --non-interactive --configuration Debug --framework ${tfm}"`,
            !!watch && expected.every(part => watch.cmd.includes(part)) && watch.cmd.indexOf('watch run') < watch.cmd.indexOf('--project'), watch?.cmd);
        const tabs = await watchTabs();
        check('a terminal "Shop.Web (watch)" with the flame icon', tabs.length === 1 && tabs[0].flame, JSON.stringify(await terminalTabs()));
        // The build of the solution and the app's start
        const started = await waitFor(async () => (await page())?.pid > 0, 300);
        if (!started) await screenshotFailure(win);
        check(`the app answers on the profile's ${url}`, started, (await terminalText(win)).slice(-1500));
        firstPid = (await page())?.pid;
        check('the page shows "Razor one" and "Code one"', (await page())?.razor === 'Razor one' && (await page())?.code === 'Code one', JSON.stringify(await page()));
        if (!windows) {
            check(`the browser was opened on ${url} (launchBrowser of the profile)`, await waitFor(async () => browserUrls().some(u => u.startsWith(url)), 20), JSON.stringify(browserUrls()));
        }
    });

    await part('edits are applied while it runs', async () => {
        // SDK 10.0.1xx: "Hot reload succeeded."; 10.0.4xx: "C# and Razor changes applied in 548ms." (CI has 10.0.4xx)
        const succeeded = async () => ((await terminalText(win)).match(/Hot reload succeeded|changes applied in \d+ ?ms/g) ?? []).length;
        const before = await succeeded();
        // dotnet watch (SDK 10.0.114) loses a change saved right after the app first answers: no "File updated", the page stays old
        // (also outside VS Code); a few seconds later every change is applied. A person saves later than that
        await win.waitForTimeout(10000);
        edit(indexPage, 'Razor one', 'Razor two');
        check('a Razor edit: the page shows "Razor two"', await waitFor(async () => (await page())?.razor === 'Razor two', 60), JSON.stringify(await page()));
        check('the terminal says the edit was applied ("Hot reload succeeded" or "changes applied")', await waitFor(async () => await succeeded() > before, 20), (await terminalText(win)).slice(-1500));
        await win.waitForTimeout(3000);
        const afterRazor = await succeeded();
        edit(indexModel, 'Code one', 'Code two');
        check('a C# edit: the page shows "Code two"', await waitFor(async () => (await page())?.code === 'Code two', 60), JSON.stringify(await page()));
        check('the terminal says the edit was applied again', await waitFor(async () => await succeeded() > afterRazor, 20), (await terminalText(win)).slice(-1500));
        check('the same process serves the page (no restart)', (await page())?.pid === firstPid, `${firstPid} -> ${(await page())?.pid}`);
    });

    await part('a rude edit restarts the app', async () => {
        const before = (await page())?.pid;
        const edited = Date.now();
        edit(indexModel, 'Greeting(int n)', 'Greeting(long n)');
        let now;
        const restarted = await waitFor(async () => (now = await page())?.pid > 0 && now.pid !== before || await waitsForAFix(), 180) && now?.pid > 0 && now.pid !== before;
        // #114: how long the restart takes (Windows CI: the bigger Shop.Web is built again), and what dotnet watch said when it did not
        console.log(`      the rude edit's restart: ${restarted ? `${Math.round((Date.now() - edited) / 1000)} s` : 'none (dotnet watch waits for a fix, or 180 s passed)'}`);
        const lockedByWatch = !restarted && await lockedByDotnetWatch();
        const known = knownIf(lockedByWatch);
        known('a new process serves the page', restarted, `${before} -> ${now?.pid}; the terminal: ${(await terminalText(win)).slice(-2500)}`);
        known('it still shows the edits', now?.razor === 'Razor two' && now?.code === 'Code two', JSON.stringify(now));
        check('the same dotnet watch runs on', watchProcesses(ws.folder).some(p => p.pid === watch?.pid), JSON.stringify(watchProcesses(ws.folder)));
        if (lockedByWatch) await startAgain();
    });

    await part('keys reach dotnet watch in its terminal', async () => {
        // The terminal is dotnet watch's console: typing does not disturb it, Ctrl+R restarts the app
        await win.locator('.terminal-tabs-entry').filter({ hasText: 'Shop.Web (watch)' }).first().click();
        await win.locator('.terminal-wrapper.active .xterm-screen').first().click();
        await win.waitForTimeout(500);
        const before = (await page())?.pid;
        await win.keyboard.type('abc');
        await win.keyboard.press('Backspace');
        await win.keyboard.press('Enter');
        await win.waitForTimeout(3000); // deliberate: the keys must NOT restart the app or stop dotnet watch; a restart would come within this
        check('typed text, Backspace and Enter: the same app answers and dotnet watch runs on',
            (await page())?.pid === before && watchProcesses(ws.folder).some(p => p.pid === watch?.pid), `${before} -> ${(await page())?.pid}`);
        await win.keyboard.pressAsWritten('Control+R');
        let now;
        // Ctrl+R builds again too: on Windows the same #114 lock (run 51441515232)
        const restarted = await waitFor(async () => (now = await page())?.pid > 0 && now.pid !== before || await waitsForAFix(), 120) && now?.pid > 0 && now.pid !== before;
        const lockedByWatch = !restarted && await lockedByDotnetWatch();
        knownIf(lockedByWatch)('Ctrl+R restarts the app (a new process)', restarted, `${before} -> ${now?.pid}`);
        check('dotnet watch runs on', watchProcesses(ws.folder).some(p => p.pid === watch?.pid), JSON.stringify(watchProcesses(ws.folder)));
        if (lockedByWatch) await startAgain();
    });

    await part('started again: a new terminal', async () => {
        const before = (await page())?.pid;
        const oldWatch = watchProcesses(ws.folder).map(p => p.pid);
        await startFromTree(tree);
        watch = await newWatch(oldWatch);
        check('a new dotnet watch process', !!watch, JSON.stringify(processes(ws.folder)));
        check('the previous dotnet watch has ended', await waitFor(async () => !watchProcesses(ws.folder).some(p => oldWatch.includes(p.pid)), 30), JSON.stringify(watchProcesses(ws.folder)));
        let now;
        check('a new app serves the page', await waitFor(async () => (now = await page())?.pid > 0 && now.pid !== before, 240), `${before} -> ${now?.pid}`);
        const tabs = await watchTabs();
        check('one terminal "Shop.Web (watch)"', tabs.length === 1, JSON.stringify(await terminalTabs()));
    });

    await part('Release in the configuration dropdown', async () => {
        await tree.getByRole('button', { name: 'Solution Configuration' }).click();
        await tree.getByRole('menuitemradio', { name: 'Release', exact: true }).click();
        await win.waitForTimeout(1500); // deliberate: lets the configuration change reach the extension before the start (input); newWatch below waits for the process
        const before = (await page())?.pid;
        const oldWatch = watchProcesses(ws.folder).map(p => p.pid);
        await startFromTree(tree);
        watch = await newWatch(oldWatch);
        check('dotnet watch runs with --configuration Release', !!watch && watch.cmd.includes('--configuration Release'), watch?.cmd);
        // #72: outside Debug, the property that keeps dotnet watch of SDK 11.0.101 from crashing (dotnet/sdk#57358)
        check('and with -property:EnableHotReloadInRuntimeConfigDevFile=true', !!watch && watch.cmd.includes('-property:EnableHotReloadInRuntimeConfigDevFile=true'), watch?.cmd);
        // The Release build is a first build of the solution. The wait ends when dotnet watch ends (CI run 50408482202: it exited with
        // code 1, and VS Code closed its terminal with the output, #66)
        // A taller terminal holds more of a crash's output before VS Code closes it (more rows are in the page)
        await runCommand(win, 'View: Toggle Maximized Panel').catch(() => {});
        let text = '';
        const seen = new Set();
        let now;
        const answered = await waitFor(async () => {
            // Every line seen while waiting, in order: VS Code closes the terminal of a failed dotnet watch, and the visible rows alone
            // held only the end of the stack trace (CI run 50423453023)
            for (const line of (await terminalText(win)).split('\n')) if (line.trim() && !seen.has(line)) { seen.add(line); text += `${line}\n`; }
            return (now = await page())?.pid > 0 && now.pid !== before || !watchProcesses(ws.folder).some(p => p.pid === watch?.pid);
        }, 240) && now?.pid > 0 && now.pid !== before;
        await runCommand(win, 'View: Toggle Maximized Panel').catch(() => {});
        const detail = `${before} -> ${now?.pid}; dotnet watch ${watchProcesses(ws.folder).some(p => p.pid === watch?.pid) ? 'runs' : 'has ended'}; `
            + `notifications ${JSON.stringify(await toasts(win))}; terminal:\n${text.slice(-6000)}`;
        let known = false;
        if (!answered) {
            // On CI (never here) dotnet watch exits with code 1 at this point and VS Code closes its terminal with the output: what still
            // runs and listens, then the same command outside VS Code with its whole output (CI runs 50408482202, 50423453023, 50428156798)
            console.log(`      still running: ${JSON.stringify(processes(ws.folder))}`);
            console.log(`      listening:\n${listeners()}`);
            const args = ['watch', 'run', '--project', join(web, 'Shop.Web.csproj'), '--launch-profile', 'http', '--non-interactive', '--configuration', 'Release', '--framework', tfm,
                '-property:EnableHotReloadInRuntimeConfigDevFile=true'];
            const { code, output } = await runFor('dotnet', args, web, 90);
            console.log(`      the same command outside VS Code (dotnet ${args.join(' ')}) ended with ${code}:\n${output.slice(-12000)}`);
            // SDK 11.0.101 (the runners' newest SDK, which dotnet picks) crashes in every configuration but Debug without the property
            // above (KeyNotFoundException '1021', dotnet/sdk#57358, #72): said in the failure, which it still is
            known = /The given key '1021' was not present in the dictionary/.test(text + output);
            if (known) console.log('      dotnet watch hit dotnet/sdk#57358 (KeyNotFoundException 1021) although the extension works around it (#72)');
        }
        check('the app answers (a new process)', answered, detail);
        if (answered) {
            const app = processes(ws.folder).find(p => !/\bwatch\b/.test(p.cmd) && /Shop\.Web/.test(p.cmd));
            check('the app is the Release build', !!app && /[\\/]bin[\\/]Release[\\/]/.test(app.cmd), app?.cmd);
        }
        await tree.getByRole('button', { name: 'Solution Configuration' }).click();
        await tree.getByRole('menuitemradio', { name: 'Debug', exact: true }).click();
        await win.waitForTimeout(1000);
    });

    await part('closing the terminal ends dotnet watch and the app', async () => {
        if (watchProcesses(ws.folder).length === 0) {
            // The Release run failed: a Debug run to close
            await clearToasts(win);
            await startFromTree(tree);
            watch = await newWatch();
            await waitFor(async () => (await page())?.pid > 0, 240);
        }
        check('dotnet watch and the app run before', processes(ws.folder).length >= 2, JSON.stringify(processes(ws.folder)));
        await closeWatchTerminal('Shop.Web (watch)');
        check('no "(watch)" terminal is left', await waitFor(async () => (await watchTabs()).length === 0, 15), JSON.stringify(await terminalTabs()));
        check(`no dotnet watch or Shop.Web process of this copy is left (${windows ? 'Shop.Web.exe' : 'Shop.Web'})`,
            await waitFor(async () => processes(ws.folder).length === 0, 30), JSON.stringify(processes(ws.folder)));
        check(`port ${httpPort} is free again`, await waitFor(() => portFree(httpPort), 15));
    });

    await part('Ctrl+C in the terminal ends dotnet watch and the app', async () => {
        await clearToasts(win);
        await startFromTree(tree);
        watch = await newWatch();
        check('dotnet watch runs and the app answers', !!watch && await waitFor(async () => (await page())?.pid > 0, 240), JSON.stringify(processes(ws.folder)));
        await win.locator('.terminal-tabs-entry').filter({ hasText: 'Shop.Web (watch)' }).first().click();
        await win.locator('.terminal-wrapper.active .xterm-screen').first().click();
        await win.waitForTimeout(500);
        // Every line seen until the terminal closes: Ctrl+C is a stop, not a failure, so no message and no key wait
        let text = '';
        const seen = new Set();
        await win.keyboard.pressAsWritten('Control+C');
        const closed = await waitFor(async () => {
            for (const line of (await terminalText(win)).split('\n')) if (line.trim() && !seen.has(line)) { seen.add(line); text += `${line}\n`; }
            return (await watchTabs()).length === 0;
        }, 30);
        check('the terminal closes', closed, `${JSON.stringify(await terminalTabs())}; terminal:\n${text.slice(-1500)}`);
        check('without "dotnet watch exited with code"', !/exited with code/.test(text), text.slice(-1500));
        check('and without the notification of dotnet watch\'s crash (#152)', !(await toasts(win)).some(toast => CRASH_TOAST.test(toast)), JSON.stringify(await toasts(win)));
        check('no dotnet watch or Shop.Web process of this copy is left', await waitFor(async () => processes(ws.folder).length === 0, 30), JSON.stringify(processes(ws.folder)));
        check(`port ${httpPort} is free again`, await waitFor(() => portFree(httpPort), 15));
    });

    await part('a failed start keeps its terminal and the reason', async () => {
        // dotnet itself fails in the project folder: no SDK of that version (exit code 155; the extension's own dotnet calls fall back)
        const globalJson = join(ws.folder, 'src/Shop.Worker/global.json');
        writeFileSync(globalJson, JSON.stringify({ sdk: { version: '99.0.100', rollForward: 'disable' } }));
        try {
            await clearToasts(win);
            await contextMenu(win, tree, 'Shop.Worker', ['Debug', 'Start with dotnet watch (Hot Reload)']);
            const workerTabs = async () => (await terminalTabs()).filter(tab => tab.name.includes('Shop.Worker (watch)'));
            // Windows: the launcher's code for a missing SDK is 0x8000809B, which PowerShell's $LASTEXITCODE has as -2147450725, said as
            // "-2147450725 (0x8000809B)"; the line wraps at the terminal's width (CI run 50534289010): the rows are read joined
            const said = windows
                ? /dotnet watch exited with code -2147450725 \(0x8000809B\)\. Press any key to close the terminal\./
                : /dotnet watch exited with code \d+\. Press any key to close the terminal\./;
            check('the terminal says "dotnet watch exited with code N. Press any key to close the terminal."',
                await waitFor(async () => said.test((await terminalText(win)).replace(/\n/g, '')), 60), (await terminalText(win)).slice(-1500));
            check('and keeps dotnet\'s output with the reason (the SDK 99.0.100 global.json asks for)', /99\.0\.100/.test(await terminalText(win)), (await terminalText(win)).slice(-1500));
            await win.waitForTimeout(2000); // deliberate: the terminal must STAY open; a close would come within this
            const tabs = await workerTabs();
            check('the terminal "Shop.Worker (watch)" with the flame icon stays open', tabs.length === 1 && tabs[0].flame, JSON.stringify(await terminalTabs()));
            check('no "terminated with exit code" notification', !(await toasts(win)).some(text => /terminated with exit code/.test(text)), JSON.stringify(await toasts(win)));
            check('no notification of dotnet watch\'s crash on an added file (another end stays silent, #152)', !(await toasts(win)).some(text => CRASH_TOAST.test(text)), JSON.stringify(await toasts(win)));
            // (no clearToasts here: its Escape is a key, and a key closes the terminal)
            await win.locator('.terminal-tabs-entry').filter({ hasText: 'Shop.Worker (watch)' }).first().click();
            // The key goes to the terminal itself (the tab list keeps the focus after the click on a tab)
            await win.locator('.terminal-wrapper.active .xterm-screen').first().click();
            await win.waitForTimeout(500);
            await win.keyboard.press('Enter');
            check('a key closes it', await waitFor(async () => (await workerTabs()).length === 0, 15), JSON.stringify(await terminalTabs()));
        } finally {
            rmSync(globalJson, { force: true });
        }
    });

    await part('a file added to wwwroot: dotnet watch\'s crash is named, Start Again starts it again (#152)', async () => {
        await clearToasts(win);
        await startFromTree(tree);
        watch = await newWatch();
        check('dotnet watch runs and the app answers', !!watch && await waitFor(async () => (await page())?.pid > 0, 240), JSON.stringify(processes(ws.folder)));
        // As on Windows CI (run 51439775004), where one added file was enough: a while after the app first answered
        await win.waitForTimeout(10000); // deliberate: dotnet watch loses changes made right after the app first answers (see the edits part)
        // As a frontend build or a person does: a stylesheet changed (applied as a static asset), then a new one next to it. Linux with
        // SDK 11.0.101 crashes on this as well (probe 2026-12-24: "Static asset changes applied", then "File added" and the crash)
        const siteCss = join(web, 'wwwroot', 'css', 'site.css');
        const siteCssBefore = readFileSync(siteCss, 'utf8');
        writeFileSync(siteCss, `${siteCssBefore}\n/* edited while dotnet watch runs */\n`);
        await waitFor(async () => /Static asset changes applied|site\.css/.test((await terminalText(win)).replace(/\n/g, '')), 20);
        const added = join(web, 'wwwroot', 'css', `added-${Date.now()}.css`);
        writeFileSync(added, '/* added while dotnet watch runs */\n');
        let toast = await waitForToast(win, CRASH_TOAST, 45);
        if (toast) {
            console.log('      the SDK crashed on the added file (dotnet/sdk#55335): the real crash is named');
        } else {
            console.log(`      what dotnet watch said:\n${(await terminalText(win)).split('\n').filter(line => /dotnet watch/.test(line)).slice(-8).map(line => `        ${line}`).join('\n')}`);
            check('no crash: dotnet watch runs on', watchProcesses(ws.folder).some(p => p.pid === watch?.pid), JSON.stringify(watchProcesses(ws.folder)));
            check('and no notification', !(await toasts(win)).some(text => CRASH_TOAST.test(text)), JSON.stringify(await toasts(win)));
            await closeWatchTerminal('Shop.Web (watch)');
            check('closed, nothing is left', await waitFor(async () => processes(ws.folder).length === 0, 30), JSON.stringify(processes(ws.folder)));
            if (windows) {
                console.log('      not reproduced in this run: this SDK did not crash on the added file; the forced exit needs the stand-in dotnet of Linux and macOS');
                rmSync(added, { force: true });
                writeFileSync(siteCss, siteCssBefore);
                return;
            }
            console.log('      this SDK did not crash on the added file: the path is tested with a forced exit (a stand-in dotnet prints the crash and exits with 1)');
            writeFileSync(crashOnce, '');
            await startFromTree(tree);
            toast = await waitForToast(win, CRASH_TOAST, 45);
        }
        const toastText = toast ? (await toast.innerText()).replace(/\s+/g, ' ') : JSON.stringify(await toasts(win));
        check('a notification names the cause: "dotnet watch of Shop.Web ended: a new static file (in wwwroot, or a new .css next to a page or component) made it crash. This is a known bug of the .NET SDK (dotnet/sdk#55335)..."',
            !!toast && /dotnet watch of Shop\.Web ended: a new static file \(in wwwroot, or a new \.css next to a page or component\) made it crash\. This is a known bug of the \.NET SDK \(dotnet\/sdk#55335\)/.test(toastText), toastText);
        if (!toast) return;
        const said = /dotnet watch exited with code 1\. Press any key to close the terminal\./;
        // (the rows on the screen: the crash's first line may have scrolled off above its stack trace, Windows CI run 51645354221)
        check('the terminal shows the crash\'s stack trace and "dotnet watch exited with code 1"',
            await waitFor(async () => said.test((await terminalText(win)).replace(/\n/g, '')), 20)
                && /HotReloadMSBuildWorkspace|Microsoft\.DotNet\.Watch\./.test((await terminalText(win)).replace(/\n/g, '')),
            (await terminalText(win)).slice(-1500));
        const again = toast.getByRole('button', { name: 'Start Again' });
        check('the notification has Start Again', await again.count() === 1, toastText);
        const oldWatch = watchProcesses(ws.folder).map(p => p.pid);
        await again.click();
        watch = await newWatch(oldWatch);
        check('Start Again: a new dotnet watch with the same command line (Shop.Web, --launch-profile http, Debug)',
            !!watch && ['Shop.Web.csproj', '--launch-profile http', '--configuration Debug'].every(part => watch.cmd.includes(part)), watch?.cmd);
        check('the app answers again', await waitFor(async () => (await page())?.pid > 0, 240), JSON.stringify(processes(ws.folder)));
        check('one terminal "Shop.Web (watch)" (the ended one closed)', await waitFor(async () => (await watchTabs()).length === 1, 15), JSON.stringify(await terminalTabs()));
        await closeWatchTerminal('Shop.Web (watch)');
        check('closed, nothing is left', await waitFor(async () => processes(ws.folder).length === 0, 30), JSON.stringify(processes(ws.folder)));
        check('no crash notification after a stop', !(await toasts(win)).some(text => CRASH_TOAST.test(text)), JSON.stringify(await toasts(win)));
        rmSync(added, { force: true });
        writeFileSync(siteCss, siteCssBefore);
    });

    await part('palette: runs the startup project', async () => {
        await runCommand(win, '.NET: Start with dotnet watch (Hot Reload)');
        watch = await newWatch();
        check('dotnet watch runs Shop.Web with its startup profile http', !!watch && watch.cmd.includes('Shop.Web.csproj') && watch.cmd.includes('--launch-profile http'), watch?.cmd);
        check('in a terminal "Shop.Web (watch)"', (await watchTabs()).length === 1, JSON.stringify(await terminalTabs()));
        await closeWatchTerminal('Shop.Web (watch)');
        check('closed, nothing is left', await waitFor(async () => processes(ws.folder).length === 0, 30), JSON.stringify(processes(ws.folder)));
    });

    await part('Ctrl+F5 with Hot Reload on Start Without Debugging (#98)', async () => {
        await clearToasts(win);
        // The editor area has the focus (a focused terminal would take the key)
        const ctrlF5 = async () => {
            await win.locator('.part.editor').first().click().catch(() => undefined);
            await win.keyboard.press('Control+F5');
        };
        await ctrlF5();
        watch = await newWatch();
        check('Ctrl+F5 runs Shop.Web under dotnet watch with its startup profile http',
            !!watch && watch.cmd.includes('Shop.Web.csproj') && watch.cmd.includes('--launch-profile http'), watch?.cmd ?? JSON.stringify(processes(ws.folder)));
        check('in a terminal "Shop.Web (watch)"', await waitFor(async () => (await watchTabs()).length === 1, 15), JSON.stringify(await terminalTabs()));
        check('the app answers', await waitFor(async () => (await page())?.pid > 0, 240), (await terminalText(win)).slice(-1500));
        check('no debug session', await win.locator('.debug-toolbar').isVisible().catch(() => false) === false);
        const first = watch.pid;
        await ctrlF5();
        watch = await newWatch([first]);
        check('Ctrl+F5 again restarts it: a new dotnet watch, the first one ended',
            !!watch && await waitFor(async () => !watchProcesses(ws.folder).some(p => p.pid === first), 15), JSON.stringify(watchProcesses(ws.folder)));
        check('one terminal "Shop.Web (watch)"', await waitFor(async () => (await watchTabs()).length === 1, 15), JSON.stringify(await terminalTabs()));
        check('the app answers again', await waitFor(async () => (await page())?.pid > 0, 240), (await terminalText(win)).slice(-1500));
        await closeWatchTerminal('Shop.Web (watch)');
        check('closed, nothing is left', await waitFor(async () => processes(ws.folder).length === 0, 30), JSON.stringify(processes(ws.folder)));
    });

    await part('palette: an https profile checks the certificate', async () => {
        // The profile's logs folder also holds the logs of the template's first run: only lines that come now count
        const allCertLines = () => logLines(ws.work, /HTTPS development certificate: |Checking the HTTPS development certificate failed/);
        const earlier = allCertLines();
        const certLines = () => allCertLines().filter(line => !earlier.includes(line));
        setStartupProfile('https');
        check('the startup project is "Shop.Web: https"', await waitFor(async () => await startup() === 'Shop.Web: https', 30), await startup());
        await runCommand(win, '.NET: Start with dotnet watch (Hot Reload)');
        watch = await newWatch();
        check('dotnet watch runs with --launch-profile https', !!watch && watch.cmd.includes('--launch-profile https'), watch?.cmd);
        check('the HTTPS certificate is checked (log line)', await waitFor(async () => certLines().length > 0, 30), JSON.stringify(certLines()));
        const state = certLines()[0]?.match(/certificate: (\w+)/)?.[1];
        console.log(`      certificate: ${state}`);
        if (state === 'none' || state === 'untrusted') {
            const toast = await waitForToast(win, /HTTPS development certificate/, 15);
            check('a missing or untrusted certificate: the prompt with Trust Certificate', !!toast && /Trust Certificate/.test(await toast.innerText()), state);
        }
        await closeWatchTerminal('Shop.Web (watch)');
        check('closed, nothing is left', await waitFor(async () => processes(ws.folder).length === 0, 30), JSON.stringify(processes(ws.folder)));
        setStartupProfile('http');
    });

    await part('palette without a startup project: a pick of the startable projects', async () => {
        writeFileSync(launchJson, JSON.stringify({ version: '0.2.0', configurations: [] }, null, 4));
        check('no startup project in the status bar', await waitFor(async () => !/Shop\.Web/.test(await startup()), 30), await startup());
        await runCommand(win, '.NET: Start with dotnet watch (Hot Reload)');
        let items = [];
        await waitFor(async () => (items = await quickItems(win)).some(i => i.startsWith('Shop.Web')), 15);
        const names = items.map(i => i.split(' ')[0]);
        check('the pick lists Shop.Web and Shop.Worker', names.includes('Shop.Web') && names.includes('Shop.Worker'), JSON.stringify(items));
        check('not the class library Shop.Core', !names.includes('Shop.Core'), JSON.stringify(items));
        await win.locator('.quick-input-list .monaco-list-row').filter({ hasText: /^Shop\.Web/ }).first().click();
        watch = await newWatch();
        check('the picked Shop.Web runs with its first profile', !!watch && watch.cmd.includes('Shop.Web.csproj') && watch.cmd.includes('--launch-profile http'), watch?.cmd);
        await closeWatchTerminal('Shop.Web (watch)');
        check('closed, nothing is left', await waitFor(async () => processes(ws.folder).length === 0, 30), JSON.stringify(processes(ws.folder)));
    });

} finally {
    await app.close();
    killAll(ws.folder);
}

// .NET Framework: dotnet watch cannot hot reload it
const fw = prepareFixture('net-framework');
// One solution file, or the window asks which one to open
rmSync(join(fw.folder, 'NetFramework.sln'));
const second = await launch(fw, { args: ['--password-store=basic'], userSettings: { 'terminal.integrated.tabs.hideCondition': 'never' } });
try {
    await part('a .NET Framework project: the message', async () => {
        const tree = await openSolutionExplorer(second.win);
        await settle(second.win, tree);
        await expandPath(second.win, tree, ['NetFramework']);
        await contextMenu(second.win, tree, 'Legacy.App', ['Debug', 'Start with dotnet watch (Hot Reload)']);
        const toast = await waitForToast(second.win, /cannot hot reload/, 20);
        check('"Legacy.App targets .NET Framework (net48), which dotnet watch cannot hot reload"',
            !!toast && /Legacy\.App targets \.NET Framework \(net48\), which dotnet watch cannot hot reload/.test(await toast.innerText()), toast ? await toast.innerText() : 'no message');
        await second.win.waitForTimeout(2000); // deliberate: no watch terminal or process may start; one would come within this
        const tabs = await second.win.locator('.terminal-tabs-entry').allTextContents().catch(() => []);
        check('no "(watch)" terminal', !tabs.some(t => t.includes('(watch)')), JSON.stringify(tabs));
        check('no dotnet watch process', watchProcesses(fw.folder).length === 0, JSON.stringify(watchProcesses(fw.folder)));
    });
} finally {
    await second.app.close();
    killAll(fw.folder);
}
