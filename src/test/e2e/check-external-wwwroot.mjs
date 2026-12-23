// #140, from a team's real solution: a UI project's build step deletes the startup project's whole wwwroot folder and moves its own build
// output folder into place as the new wwwroot (hundreds of files: one rename of a folder, not copies), while the startup app runs. In
// Visual Studio this crashed the running app for them. The check does the delete and the move from its own Node process (outside VS Code),
// ROUNDS times in a row (default 3, the second right after the first), on Shop.Web of the sample with Shop.Web > wwwroot and wwwroot/css
// open in the tree, while the app runs:
// - started with F5 (the C# extension's debugger; Show All Files on),
// - started with `dotnet run` outside VS Code (Show All Files off),
// - started with Debug > Start with dotnet watch (Hot Reload) (Show All Files off).
// After the rounds: the tree shows the new wwwroot (its folders, css, assets with its FILES files), a file written into the new wwwroot
// afterwards shows too (its folder is watched again), Show All Files keeps its state, the window answers, the app still runs (the same process, or a restart noted) and serves the new files: /css/site.css and the moved-in
// /ui/version.txt (a file the app's build never saw: MapStaticAssets may not serve it, which is noted, not failed). A 404 while the folder is
// replaced is noted. At the end, the app stopped: a build lists an error written from outside into Shop.Web, and after the fix no error.
// The dotnet watch part first adds one file to wwwroot alone. dotnet watch (SDK 10.0.405, Windows) crashes on an added file in wwwroot
// (docs/roadmap.md, "Upstream fixes we can contribute"): exactly that crash is an XFAIL line, not a failure; any other end fails.
// FILES=500 makes the moved folder bigger, ROUNDS=5 the rounds more. PW_LOG=shinobi.dotnet-studio=trace keeps the extension's log.
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { execFileSync, execSync, spawn } from 'node:child_process';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, settle, check, part, runCommand, contextMenu, clearToasts, screenshotFailure, terminalText } from './lib.mjs';
import { treeMatchesDisk, openErrorList, startBuild } from './lib-external-changes.mjs';
import { checkEventually } from './expect.mjs';
import { knownWatchCrash } from './upstream-crashes.mjs';

const FILES = Number(process.env.FILES ?? 300);
const ROUNDS = Number(process.env.ROUNDS ?? 3);
const windows = process.platform === 'win32';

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

const port = await freePort();
const profileUrl = `http://localhost:${port}`;
// The Open VSX C# extension's debugger (netcoredbg) ignores launchSettingsProfile: the app starts on ASP.NET Core's default port
const DEFAULT_URL = 'http://localhost:5000';

// With SDK 11 as the default, dotnet watch (11.0.101) starts the net10.0 app with its startup hook for System.Runtime 11 and the app exits
// with code 134 before it answers (found on Linux 2026-12-23): there, PARTS="F5,dotnet run,Error List" leaves the dotnet watch part out
const ws = prepareWorkspace({}, {});
const web = join(ws.folder, 'src/Shop.Web');
const wwwroot = join(web, 'wwwroot');
// The page shows the app's process id: a restart shows as a new one
const indexPage = join(web, 'Pages/Index.cshtml');
writeFileSync(indexPage, readFileSync(indexPage, 'utf8').replace('</h1>', '</h1>\n    <p id="pid">@System.Environment.ProcessId</p>'));
const settingsFile = join(web, 'Properties/launchSettings.json');
const settings = JSON.parse(readFileSync(settingsFile, 'utf8'));
settings.profiles.http.applicationUrl = profileUrl;
settings.profiles.https.applicationUrl = `https://localhost:${await freePort()};${profileUrl}`;
writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
// No browser and no keyring on the desktop
const bin = join(ws.work, 'bin');
mkdirSync(bin, { recursive: true });
writeFileSync(join(bin, 'xdg-open'), '#!/bin/sh\nexit 0\n');
chmodSync(join(bin, 'xdg-open'), 0o755);
process.env.PATH = `${bin}${windows ? ';' : ':'}${process.env.PATH}`;
process.env.DBUS_SESSION_BUS_ADDRESS = 'disabled:';
if (windows) process.env.DOTNET_WATCH_SUPPRESS_LAUNCH_BROWSER = '1';

/** The UI project's build output for a round: what the pages use (css/site.css, js/site.js, favicon.ico), ui/version.txt and FILES assets */
function uiOutput(round) {
    const out = join(ws.folder, 'ui-build', `dist-${round}`);
    for (const dir of ['css', 'js', 'ui', 'assets']) mkdirSync(join(out, dir), { recursive: true });
    writeFileSync(join(out, 'css/site.css'), `/* round ${round} */\nbody { margin: 0; }\n`);
    writeFileSync(join(out, 'js/site.js'), `// round ${round}\n`);
    writeFileSync(join(out, 'favicon.ico'), '');
    writeFileSync(join(out, 'ui/version.txt'), `round ${round}\n`);
    for (let i = 0; i < FILES; i++) writeFileSync(join(out, 'assets', `chunk-${round}-${i}.js`), `export const n = ${i};\n`);
    return out;
}

/** The build step: deletes wwwroot and moves the output into its place (tried again for 10 s when the system refuses: Windows, a handle) */
async function replaceWwwroot(round) {
    const out = uiOutput(round);
    const started = Date.now();
    for (let attempt = 1; ; attempt++) {
        try {
            rmSync(wwwroot, { recursive: true, force: true });
            renameSync(out, wwwroot);
            if (attempt > 1) console.log(`NOTE  round ${round}: the move succeeded at attempt ${attempt}, after ${Date.now() - started} ms`);
            return true;
        } catch (error) {
            if (Date.now() - started > 10000) {
                console.log(`NOTE  round ${round}: wwwroot could not be replaced: ${error.code ?? error.message}`);
                return false;
            }
            await sleep(250);
        }
    }
}

const fetchText = (url, ms = 3000) => fetch(url, { signal: AbortSignal.timeout(ms) }).then(async r => ({ status: r.status, text: await r.text() }), () => ({ status: 0, text: '' }));

// Restored before the start, as the other F5 checks do (its output on a failure)
try { execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, encoding: 'utf8', timeout: 300000 }); } catch (error) { console.log(`FAIL  dotnet restore: ${(error.stdout ?? '').slice(-1500)} ${(error.stderr ?? '').slice(-500)}`); process.exit(1); }
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });

/** The processes of this copy's app (and dotnet watch / dotnet run of it), { pid, cmd } */
function processes() {
    let all;
    if (windows) {
        const json = execFileSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId,Name,CommandLine | ConvertTo-Json -Compress'],
            { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 60000 });
        all = JSON.parse(json).map(p => ({ pid: p.ProcessId, cmd: `${p.CommandLine ?? p.Name ?? ''}` }));
    } else {
        all = readdirSync('/proc').filter(name => /^\d+$/.test(name)).map(pid => {
            try { return { pid: Number(pid), cmd: readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').join(' ').trim() }; } catch { return undefined; }
        }).filter(Boolean);
    }
    const folder = ws.folder.toLowerCase().replace(/\\/g, '/');
    return all.filter(p => p.pid !== process.pid && p.cmd.toLowerCase().replace(/\\/g, '/').includes(folder) && /Shop\.Web/i.test(p.cmd)
        && !/\bmsbuild\b.*-getProperty:/i.test(p.cmd) && !/MSBuild\.dll|VBCSCompiler|nodeReuse/i.test(p.cmd));
}
const killAll = () => {
    for (const p of processes()) {
        try { if (windows) execFileSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore', timeout: 30000 }); else process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ }
    }
};

let base;
/** The page of the running app: { status, pid } (pid undefined when it does not answer) */
const page = async () => {
    const { status, text } = await fetchText(base ?? profileUrl);
    return { status, pid: Number(text.match(/id="pid">(\d+)</)?.[1]) || undefined };
};
const appStarted = async (urls, seconds) => until(async () => {
    for (const url of urls) {
        if ((await fetchText(url)).text.includes('id="pid"')) { base = url; return true; }
    }
    return false;
}, seconds);

let tree;
const button = () => tree.getByRole('button', { name: 'Show All Files' });
// On a narrow side bar the toolbar moves Show All Files into its `...` menu (#141; on Windows CI, Segoe UI being wider, run 51428063327)
const moreItem = () => tree.getByRole('menuitemcheckbox', { name: /Show All Files/ });
const openMore = async () => {
    await tree.getByRole('button', { name: 'More', exact: true }).click({ timeout: 5000 });
    await moreItem().waitFor({ timeout: 5000 });
};
/** Show All Files' state, 'true' or 'false', from the button or the `...` menu ('' when neither shows it) */
const pressed = async () => {
    if (await button().isVisible().catch(() => false)) return button().getAttribute('aria-pressed', { timeout: 1000 }).catch(() => '');
    try {
        await openMore();
        return await moreItem().getAttribute('aria-checked', { timeout: 1000 });
    } catch {
        return '';
    } finally {
        await win.keyboard.press('Escape');
    }
};
const toggleShowAllFiles = async () => {
    if (await button().isVisible().catch(() => false)) return button().click({ timeout: 5000 });
    await openMore();
    await moreItem().click({ timeout: 5000 });
};

/**
 * The rounds while the app runs, and what the tree, the window and the app do after them. `whenDown`: asked when the app no longer
 * answers after the rounds; a known upstream crash it returns (upstream-crashes.mjs) ends the rounds' checks and is returned
 */
async function rounds(mode, { showAllFiles, whenDown }) {
    await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'wwwroot', 'css']);
    if ((await pressed()) !== String(showAllFiles)) await toggleShowAllFiles();
    await checkEventually(`[${mode}] Show All Files is ${showAllFiles ? 'on' : 'off'}`, pressed, state => state === String(showAllFiles));
    const first = await page();
    const statuses = [];
    // The app's answers during the rounds: a status per request, every 200 ms
    let polling = true;
    const poll = (async () => {
        while (polling) {
            statuses.push((await fetchText(`${base}/css/site.css`, 2000)).status);
            await sleep(200);
        }
    })();
    for (let round = 1; round <= ROUNDS; round++) {
        await replaceWwwroot(`${mode}-${round}`);
        // the second round right after the first; the others when the first events had time to come
        if (round !== 1) await sleep(1500);
    }
    await sleep(3000); // deliberate: the app's answers right after the last round are recorded before the checks below
    polling = false;
    await poll;
    const failed = statuses.filter(status => status !== 200);
    console.log(`NOTE  [${mode}] /css/site.css during the rounds: ${statuses.length} requests, ${failed.length} not 200 (${[...new Set(failed)].join(', ') || '-'})`);

    const last = `${mode}-${ROUNDS}`;
    await treeMatchesDisk(tree, `[${mode}] wwwroot shows the moved-in folder's entries`, ['Shop.Web', 'wwwroot'], wwwroot);
    await treeMatchesDisk(tree, `[${mode}] wwwroot/css (open before) shows its file`, ['Shop.Web', 'wwwroot', 'css'], join(wwwroot, 'css'));
    await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'wwwroot', 'assets']);
    await treeMatchesDisk(tree, `[${mode}] wwwroot/assets shows its ${FILES} files`, ['Shop.Web', 'wwwroot', 'assets'], join(wwwroot, 'assets'));
    // The new wwwroot is watched: a file written into it afterwards shows
    writeFileSync(join(wwwroot, 'late.txt'), 'late\n');
    await treeMatchesDisk(tree, `[${mode}] a file written into the new wwwroot afterwards shows`, ['Shop.Web', 'wwwroot'], wwwroot, 30000);
    await checkEventually(`[${mode}] Show All Files is still ${showAllFiles ? 'on' : 'off'}`, pressed, state => state === String(showAllFiles));
    // The window answers (the extension host did: it showed late.txt); and how long the rounds took it to answer
    const asked = Date.now();
    const answered = await Promise.race([win.evaluate(() => document.title).then(() => true), sleep(10000).then(() => false)]); // deliberate: a deadline for the answer, not a wait
    check(`[${mode}] the window answers`, answered, `no answer in ${Date.now() - asked} ms`);

    const now = await page();
    // dotnet watch may have ended on the file written above (a known upstream crash), and the app with it
    const crash = !now.pid && whenDown ? await whenDown() : null;
    if (crash) return crash;
    check(`[${mode}] the app still runs and answers`, !!now.pid, JSON.stringify({ first, now }));
    if (now.pid && first.pid && now.pid !== first.pid) console.log(`NOTE  [${mode}] the app restarted during the rounds: pid ${first.pid} -> ${now.pid}`);
    await checkEventually(`[${mode}] it serves the new /css/site.css`, () => fetchText(`${base}/css/site.css`), answer => answer.status === 200 && answer.text.includes(`round ${last}`),
        { timeout: 30000, detail: answer => `${answer.status} ${answer.text.slice(0, 60)}` });
    const version = await fetchText(`${base}/ui/version.txt`);
    console.log(`NOTE  [${mode}] /ui/version.txt (moved in, not in the app's build): ${version.status} ${version.text.trim().slice(0, 40)}`);
}

try {
    tree = await openSolutionExplorer(win);
    await settle(win, tree);

    await part('F5 (debugger)', async () => {
        await runCommand(win, 'Debug: Start Debugging');
        if (!await appStarted([profileUrl, DEFAULT_URL], 300)) { await screenshotFailure(win); throw new Error('the app did not start with F5'); }
        console.log(`NOTE  [F5] the app answers on ${base}`);
        await rounds('F5', { showAllFiles: true });
        const stop = win.locator('.debug-toolbar .codicon-debug-stop').first();
        if (await stop.isVisible().catch(() => false)) await stop.click(); else await win.keyboard.press('Shift+F5');
        check('[F5] Stop ends the app', await until(async () => !(await page()).pid, 30));
    });

    await part('dotnet run outside VS Code', async () => {
        const run = spawn('dotnet', ['run', '--project', web, '--launch-profile', 'http', '--no-build'], { cwd: web, stdio: 'ignore', detached: !windows });
        try {
            if (!await appStarted([profileUrl], 180)) throw new Error('the app did not start with dotnet run');
            await rounds('dotnet run', { showAllFiles: false });
            check('[dotnet run] dotnet run still runs', run.exitCode === null, `exit code ${run.exitCode}`);
        } finally {
            try { if (windows) execFileSync('taskkill', ['/pid', String(run.pid), '/T', '/F'], { stdio: 'ignore', timeout: 30000 }); else process.kill(-run.pid, 'SIGKILL'); } catch { /* gone */ }
            killAll();
            await until(() => portFree(port), 30);
        }
    });

    await part('dotnet watch (Hot Reload)', async () => {
        const start = async () => {
            await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web']); // shown also when the part runs alone (PARTS=watch)
            await contextMenu(win, tree, 'Shop.Web', ['Debug', 'Start with dotnet watch (Hot Reload)']);
            if (!await appStarted([profileUrl], 300)) { await screenshotFailure(win); throw new Error(`the app did not start with dotnet watch: ${(await terminalText(win)).slice(-800)}`); }
        };
        /** dotnet watch's whole terminal buffer (the rows on the screen are only the end of a stack trace) */
        const buffer = async () => {
            await win.locator('.terminal-wrapper.active .xterm-screen').first().click().catch(() => {});
            await runCommand(win, 'Terminal: Select All').catch(() => {});
            await runCommand(win, 'Terminal: Copy Selection').catch(() => {});
            return (await app.evaluate(({ clipboard }) => clipboard.readText()).catch(() => '')) || terminalText(win);
        };
        /** Our terminal's line once dotnet watch has ended (within `seconds`) */
        const ended = seconds => until(async () => /dotnet watch exited with code/.test(await terminalText(win)), seconds);
        const overflow = text => /Too many changes at once/.test(text.replace(/\s+/g, ' ')) ? 'after the watcher\'s "Too many changes at once"' : 'without "Too many changes at once" before it';
        /** The known upstream crash in dotnet watch's output, printed as XFAIL; anything else that ended it fails */
        const judgeEnd = async when => {
            const all = await buffer();
            const crash = knownWatchCrash(all);
            if (crash) console.log(`XFAIL [dotnet watch] ${when}: ${crash.name}, ${overflow(all)} (known upstream crash, not ours: ${crash.entry})`);
            else check(`[dotnet watch] ${when}: dotnet watch runs on`, false, all.split(/\r?\n/).slice(-40).join('\n'));
            return crash;
        };
        try {
            await start();
            // One file added to wwwroot first, before the rounds: whether dotnet watch's crash on an added file needs the rounds (on
            // Windows its watcher reports "Too many changes at once" during them) or one added file is enough
            await sleep(10000); // deliberate: dotnet watch loses a change saved right after the app first answers (check-dotnet-watch.mjs)
            writeFileSync(join(wwwroot, 'early.txt'), 'early\n');
            const reported = await until(async () => /early\.txt/.test(await terminalText(win)), 20);
            if (await ended(10)) {
                if (!await judgeEnd('a single file added to wwwroot, before the rounds')) return;
                await start(); // again, for the rounds (it closes the ended terminal)
            } else {
                console.log(`NOTE  [dotnet watch] a single file added to wwwroot, before the rounds: ${reported ? 'reported' : 'not reported'} by dotnet watch, which runs on`);
            }
            const crash = await rounds('dotnet watch', { showAllFiles: false, whenDown: async () => await ended(10) ? judgeEnd('after the rounds and late.txt') : null });
            if (crash) return;
            const output = await terminalText(win);
            console.log(`NOTE  [dotnet watch] its last lines: ${output.trim().split('\n').slice(-6).join(' | ').slice(0, 600)}`);
            if (/exited with code|Exception/.test(output)) {
                const all = (await buffer()).split(/\r?\n/);
                const first = all.findIndex(line => /Exception|Unhandled|error/i.test(line));
                console.log(`NOTE  [dotnet watch] it ended; its output from the first error on:\n${all.slice(Math.max(0, first - 5), first + 40).map(line => `        ${line}`).join('\n')}`);
            }
        } finally {
            await clearToasts(win);
            const tab = win.locator('.terminal-tabs-entry').filter({ hasText: 'Shop.Web (watch)' }).first();
            if (await tab.isVisible().catch(() => false)) { await tab.click(); await runCommand(win, 'Terminal: Kill the Active Terminal Instance'); }
            if (!await until(() => portFree(port), 30)) killAll();
        }
    });

    await part('the Error List after a build, with wwwroot replaced', async () => {
        killAll();
        const broken = join(web, 'Services/Broken.cs');
        writeFileSync(broken, 'namespace Shop.Web.Services;\n\npublic class Broken\n{\n    public int Value = "not a number";\n}\n');
        await win.keyboard.press('Control+Shift+b');
        const listed = await openErrorList(win, 240);
        await checkEventually('the build lists the error written from outside (Services/Broken.cs)', listed, rows => rows.some(r => /^CS0029 .*Broken\.cs$/.test(r)), { timeout: 240000 });
        writeFileSync(broken, 'namespace Shop.Web.Services;\n\npublic class Broken\n{\n    public int Value = 42;\n}\n');
        const dll = join(web, 'bin/Debug/net10.0/Shop.Web.dll');
        const before = existsSync(dll) ? statSync(dll).mtimeMs : 0;
        // the first build may still run (it lists its errors before it ends): startBuild presses again until it builds
        if (!await startBuild(win, 240)) throw new Error('the build before did not end within 240 s: Ctrl+Shift+B asks which instance to terminate');
        await checkEventually('the build after the fix succeeds (Shop.Web.dll written)', () => existsSync(dll) && statSync(dll).mtimeMs > before, Boolean, { timeout: 240000 });
        // (Shop.Core is up to date, so its two warnings may or may not be listed again)
        await checkEventually('and the Error List lists no error, nothing of Broken.cs', listed, rows => !rows.some(r => /^CS0029|Broken\.cs/.test(r)), { timeout: 60000 });
    });
} finally {
    killAll();
    if (process.exitCode) console.log(`work folder: ${ws.work} (log: profile/logs/*/window1/exthost/shinobi.dotnet-studio/)`);
    await app.close();
    rmSync(join(ws.folder, 'ui-build'), { recursive: true, force: true });
}
