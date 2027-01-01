// docs/run-and-debug.md, "Builds wait for the C# extension's restore": right after a solution opens, the C# extension's language server
// restores it (`dotnet restore` as its child process). A build started meanwhile restored the same projects at the same time, and on
// Windows with an empty package folder NuGet's extraction then failed ("Cannot create a file when that file already exists"). Visual
// Studio does not build during its restore; neither do we. In the real VS Code with the C# extension (Roslyn server), on the Contoso
// sample without obj folders and with an empty package folder of its own (NUGET_PACKAGES), so the server's restore downloads and takes a while:
// - Ctrl+Shift+B while the server restores: the status bar says "Waiting for the C# extension's restore…", the build starts only once the
//   server's restore is complete (our log's "Build waited" comes after the C# log's "Restore complete"), and it succeeds
// - Ctrl+Shift+B again (nothing restores, the server idle: its reload after the first build is over): no wait, no status bar item
// - F5 while the server restores (a second window on a fresh copy): the same wait before the Startup configuration's build, which succeeds
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { prepareWorkspace, launch, check, part, screenshotFailure, terminalText } from './lib.mjs';
import { checkEventually } from './expect.mjs';

const WAITING = /Waiting for the C# extension's restore/;
const WAITED = /Build waited \d+ ms for the C# extension's load and restore: waited/g;
const count = (text, pattern) => (text.match(pattern) ?? []).length;

/** A copy of Contoso without obj folders, opened with an empty package folder of its own (a cold restore); its logs */
async function coldWindow() {
    const ws = prepareWorkspace({ 'dotnet.server.useOmnisharp': false });
    const packages = join(ws.work, 'packages');
    mkdirSync(packages, { recursive: true });
    const logFiles = pattern => {
        const found = [];
        const walk = dir => {
            let entries = [];
            try { entries = readdirSync(dir); } catch { return; }
            for (const entry of entries) {
                const full = join(dir, entry);
                if (statSync(full).isDirectory()) walk(full);
                else if (pattern.test(full)) found.push(full);
            }
        };
        walk(join(ws.work, 'profile', 'logs'));
        return found;
    };
    const logs = pattern => logFiles(pattern).map(file => readFileSync(file, 'utf8')).join('\n');
    const { app, win } = await launch(ws, {
        csharp: true, args: ['--password-store=basic'],
        // For VS Code and what it starts (the language server's restore, the build)
        env: { NUGET_PACKAGES: packages, NUGET_HTTP_CACHE_PATH: join(ws.work, 'http-cache') },
    });
    return {
        ws, app, win,
        ourLog: () => logs(/[\\/]exthost[\\/]shinobi\.dotnet-studio[\\/]/i),
        csharpLog: () => logs(/[\\/]C#\.log$/),
        /** How long ago the C# extension last wrote its log (what the build's wait looks at to see the server reload a project) */
        csharpLogAge: () => Math.min(...logFiles(/[\\/]C#\.log$/).map(file => Date.now() - statSync(file).mtimeMs)),
        statusBar: () => win.locator('.statusbar').innerText({ timeout: 1000 }).catch(() => ''),
    };
}

/** Why a build did not wait: what our log says of the wait's decisions (debug level when PW_LOG asks for it) and, on Windows, which
 *  process runs the restore and what its parent is (the wait looks for a `dotnet restore` whose parent is the language server) */
function explainNoWait(w, label) {
    const ours = w.ourLog().split(/\r?\n/).filter(line => /LanguageServerRestore|Build waited|C# language server state/.test(line));
    console.log(`      ${label}: our log about the wait (${ours.length} lines):`);
    for (const line of ours.slice(-15)) console.log(`        ${line}`);
    if (process.platform !== 'win32') return;
    const script = "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'restore|CodeAnalysis\\.LanguageServer' } | ForEach-Object { "
        + "$parent = Get-CimInstance Win32_Process -Filter ('ProcessId=' + $_.ParentProcessId); "
        + "'{0} <- {1} [{2}] {3}' -f $_.ProcessId, $_.ParentProcessId, $parent.Name, $_.CommandLine }";
    try {
        const out = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
            { encoding: 'utf8', timeout: 30000, windowsHide: true });
        console.log(`      ${label}: restore and language server processes (pid <- parent [parent's name] command line):`);
        for (const line of out.split(/\r?\n/).filter(Boolean)) console.log(`        ${line.slice(0, 400)}`);
    } catch (error) {
        console.log(`      ${label}: no process list: ${error.message.split('\n')[0]}`);
    }
}

/** A build that failed: VS Code's question about it closed, the Problems panel's lines and the terminal's last lines */
async function explainFailedBuild(w) {
    const box = w.win.locator('.monaco-dialog-box');
    if (await box.isVisible().catch(() => false)) await box.getByRole('button', { name: 'Abort', exact: true }).click().catch(() => {});
    const terminal = await terminalText(w.win);
    console.log(`      the build's terminal:\n${terminal.split('\n').filter(line => line.trim()).slice(-25).map(line => `        ${line}`).join('\n')}`);
    await w.win.keyboard.press('Control+Shift+m');
    const problems = await w.win.locator('.markers-panel').innerText({ timeout: 10000 }).catch(error => `(no Problems panel: ${error.message.split('\n')[0]})`);
    console.log(`      Problems:\n${problems.split('\n').filter(line => line.trim()).slice(0, 20).map(line => `        ${line.slice(0, 400)}`).join('\n')}`);
}

/** Waits until the C# extension's server runs its restore; then `start` (a build or F5), which must wait for it */
async function startDuringRestore(w, start, label) {
    await checkEventually(`${label}: the C# extension's server restores the solution`, async () => /Running dotnet restore on .*Contoso\.slnx/.test(w.csharpLog()),
        Boolean, { timeout: 180000 });
    check(`${label}: its restore is not complete yet`, !/Restore complete/.test(w.csharpLog()));
    const waitsBefore = count(w.ourLog(), WAITED);
    await start();
    const shown = await checkEventually(`${label}: the status bar says "Waiting for the C# extension's restore…"`, () => w.statusBar(), text => WAITING.test(text),
        // Windows: the wait asks PowerShell for the server's processes, which can take a while (see PROCESS_QUERY_TIMEOUT_MS)
        { timeout: 60000 });
    // When our wait ends, the server's restore is complete already
    let restoredFirst = false;
    await checkEventually(`${label}: the build waited (the log says so)`, async () => {
        if (count(w.ourLog(), WAITED) === waitsBefore) return false;
        restoredFirst = /Restore complete/.test(w.csharpLog());
        return true;
    }, Boolean, { timeout: shown.ok ? 300000 : 20000 });  // no wait shown: the build did not wait, no need to sit out the restore
    check(`${label}: the server's restore was complete before the build started`, restoredFirst);
    if (!shown.ok) explainNoWait(w, label);
    // Windows: how long PowerShell's first process query took (with debug logs, PW_LOG)
    for (const line of w.ourLog().split(/\r?\n/).filter(line => /first process query/.test(line))) console.log(`      ${label}: ${line}`);
    await checkEventually(`${label}: the status bar item is gone`, () => w.statusBar(), text => !WAITING.test(text), { timeout: 10000 });
}

const pressBuild = async win => {
    await win.locator('.part.editor').first().click({ position: { x: 600, y: 300 } });
    await win.keyboard.press('Control+Shift+b');
};

{
    const w = await coldWindow();
    try {
        await part('Ctrl+Shift+B during the C# extension\'s restore waits for it', async () => {
            await startDuringRestore(w, () => pressBuild(w.win), 'Ctrl+Shift+B');
            await checkEventually('the build succeeded', async () => /Build of Contoso\.slnx ended \(exit code 0\)/.test(w.ourLog()), Boolean, { timeout: 600000 });
            check('Shop.Web was built', existsSync(join(w.ws.folder, 'src/Shop.Web/bin/Debug')));
        });

        await part('Ctrl+Shift+B with nothing restoring builds at once', async () => {
            const waitsBefore = count(w.ourLog(), WAITED);
            const endsBefore = count(w.ourLog(), /Build of Contoso\.slnx ended/g);
            // Nothing restoring means the server is idle too: after the first build it reloads the projects whose obj and bin changed
            // (design-time builds), and a build started while its log is busy waits for that reload (languageServerRestore.ts,
            // reloadMaxMs). Its log quiet for 5 s (the wait's own limit is 3 s) is the moment a build has nothing to wait for.
            await checkEventually('the C# extension\'s server is idle (its log quiet for 5 s)', async () => w.csharpLogAge(), age => age > 5000,
                { timeout: 120000 });
            await pressBuild(w.win);
            let shown = false;
            await checkEventually('the build ran', async () => {
                shown ||= WAITING.test(await w.statusBar());
                return count(w.ourLog(), /Build of Contoso\.slnx ended/g) > endsBefore;
            }, Boolean, { timeout: 300000 });
            check('no wait in the log', count(w.ourLog(), WAITED) === waitsBefore);
            check('no "Waiting for the C# extension" in the status bar', !shown);
        });
    } catch (error) {
        await screenshotFailure(w.win);
        throw error;
    } finally {
        await w.app.close();
    }
}

{
    const w = await coldWindow();
    try {
        await part('F5 during the C# extension\'s restore waits for it before the build', async () => {
            await startDuringRestore(w, async () => {
                await w.win.locator('.part.editor').first().click({ position: { x: 600, y: 300 } });
                await w.win.keyboard.press('F5');
            }, 'F5');
            const built = await checkEventually('the Startup configuration\'s build ended', async () => /Build of Shop\.Web\.csproj ended \(exit code (\d+)\)/.exec(w.ourLog())?.[1],
                code => code !== undefined, { timeout: 600000 });
            check('the Startup configuration\'s build succeeded', built.value === '0', `exit code ${built.value}`);
            if (built.value !== '0') await explainFailedBuild(w);
            // The app started: stop it
            const toolbar = w.win.locator('.debug-toolbar');
            if (await toolbar.waitFor({ state: 'visible', timeout: 60000 }).then(() => true, () => false)) await w.win.keyboard.press('Shift+F5');
        });
    } catch (error) {
        await screenshotFailure(w.win);
        throw error;
    } finally {
        await w.app.close();
    }
}
