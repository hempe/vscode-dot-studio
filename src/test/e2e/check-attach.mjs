// docs/run-and-debug.md "Attach to Process", in the real VS Code with the C# extension (Linux; on Windows the list comes from PowerShell and
// the ports from netstat, which the same check covers on the Windows runner).
// - after `dotnet build` (its build servers keep running) and with none of the solution's programs running: .NET: Attach to Process...
//   says to start the app first (when the machine runs no other .NET program; otherwise the part says so and only checks that the build
//   servers are not listed)
// - Shop.Web started without the debugger as its apphost and as `dotnet Shop.Web.dll` (each on a port of its own), and a program that is
//   not the solution's (a copy of Shop.Web's output renamed Aaa.Other, outside the solution): the picker lists ours as
//   `Shop.Web (pid N) :port` with the project as description and the command line below, the solution's first (Aaa.Other sorts before by
//   name, after by being no project of the solution); no build server, MSBuild, compiler or language server process
// - typing the port leaves that process only, typing the pid too
// - picking it starts a coreclr attach session (Disconnect in the toolbar, not Stop); a breakpoint in IndexModel.OnGet stops a request,
//   Continue answers it, Disconnect leaves the app running
// - the Solution Explorer toolbar's Start arrow > Attach to Process... opens the same picker
import { execFile, spawn } from 'node:child_process';
import { killTree } from './lib/process-tree.mjs';
import { copyFileSync, cpSync, existsSync, readdirSync, renameSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { prepareWorkspace, appFramework, tempRoot, launch, openSolutionExplorer, settle, check, part, runCommand, quickInput, pickQuick, toasts, waitForToast,
    clearToasts, screenshotFailure, solutionToolbar } from './lib.mjs';
import { checkEventually } from './expect.mjs';

const windows = process.platform === 'win32';
const ws = prepareWorkspace({});
const project = join(ws.folder, 'src', 'Shop.Web');
const build = await promisify(execFile)('dotnet', ['build', join(project, 'Shop.Web.csproj')], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
    .then(r => ({ ok: true, output: r.stdout }), e => ({ ok: false, output: `${e.stdout ?? ''}${e.stderr ?? ''}${e.message}` }));
check('Shop.Web builds', build.ok, build.output.slice(-1500));
const out = join(project, 'bin', 'Debug', appFramework());
const apphost = join(out, windows ? 'Shop.Web.exe' : 'Shop.Web');

// A .NET program that is not the solution's: Shop.Web's output under another name, outside the solution's folder
const other = join(ws.work, 'other');
cpSync(out, other, { recursive: true });
for (const name of readdirSync(other).filter(n => /^Shop\.Web\.(dll|runtimeconfig\.json|deps\.json|pdb)$/.test(n))) renameSync(join(other, name), join(other, name.replace('Shop.Web', 'Aaa.Other')));
copyFileSync(join(other, 'Aaa.Other.dll'), join(other, 'Shop.Web.dll')); // the assembly loads itself by its own name

const freePort = () => new Promise(resolve => { const server = createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); }); });
const answers = port => fetch(`http://127.0.0.1:${port}/favicon.ico`, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false);

const started = [];
const start = (file, args, port, cwd = tempRoot) => {
    const child = spawn(file, args, { cwd, env: { ...process.env, DOTNET_ENVIRONMENT: 'Development', ASPNETCORE_ENVIRONMENT: 'Development', ASPNETCORE_URLS: `http://127.0.0.1:${port}` }, stdio: 'ignore', detached: !windows });
    started.push({ child });
    return { child, port };
};
const stopAll = () => {
    for (const { child } of started) {
        if (windows) killTree(child.pid);
        else try { process.kill(-child.pid); } catch { child.kill(); }
    }
};

/** The picker's rows as { label, description, detail }, waiting for the list (the picker opens busy, PowerShell takes seconds on Windows) */
async function pickerRows(win, seconds = 90) {
    for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
        if (await win.locator('.quick-input-widget').isVisible().catch(() => false)) {
            const rows = await win.locator('.quick-input-widget .quick-input-list .monaco-list-row').evaluateAll(all => all.map(row => ({
                label: row.querySelector('.label-name')?.textContent?.trim() ?? '',
                description: row.querySelector('.label-description')?.textContent?.trim() ?? '',
                detail: row.querySelector('.quick-input-list-detail, .quick-input-list-label-meta')?.textContent?.trim() ?? '',
            })));
            if (rows.some(row => / \(pid \d+\)/.test(row.label))) return rows;
        }
        await win.waitForTimeout(500);
    }
    return [];
}

const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
const until = async (condition, seconds) => {
    for (let i = 0; i < seconds * 2; i++) {
        if (await condition()) return true;
        await win.waitForTimeout(500);
    }
    return false;
};
const toolbar = win.locator('.debug-toolbar');
const TOOLING = /MSBuild\.dll|MSBuild\.exe|VBCSCompiler|Microsoft\.CodeAnalysis\.LanguageServer|rzls|[\\/]sdk[\\/]\d+\.\d+.*\.dll/i;
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);

    await part('nothing running: start the app first', async () => {
        await runCommand(win, '.NET: Attach to Process...');
        let message;
        let rows = [];
        for (const end = Date.now() + 90000; !message && rows.length === 0 && Date.now() < end;) {
            message = (await toasts(win)).find(text => /No running \.NET processes found/.test(text));
            if (!message) rows = await pickerRows(win, 1);
        }
        if (rows.length > 0) {
            // Another .NET program on this machine (a developer's, another run's): the message cannot come; at least none is tooling
            console.log(`NOTE  other .NET programs run on this machine, the "start the app first" message cannot show: ${JSON.stringify(rows.map(r => r.label))}`);
            check('no build server, compiler or language server is listed', !rows.some(row => TOOLING.test(row.detail)), JSON.stringify(rows));
            await win.keyboard.press('Escape');
        } else {
            check('the message says to start the app first', /Start the app first, then attach/.test(message ?? ''), JSON.stringify(await toasts(win)));
        }
        await clearToasts(win);
    });

    const [apphostPort, dllPort, otherPort] = [await freePort(), await freePort(), await freePort()];
    const viaApphost = start(apphost, [], apphostPort);
    const viaDotnet = start('dotnet', [join(out, 'Shop.Web.dll')], dllPort);
    const viaOther = start('dotnet', [join(other, 'Aaa.Other.dll')], otherPort, other);
    const ours = [['the apphost', viaApphost], ['dotnet Shop.Web.dll', viaDotnet]];
    check('the three programs answer on their ports', await until(async () => (await Promise.all([apphostPort, dllPort, otherPort].map(answers))).every(Boolean), 90),
        JSON.stringify(started.map(({ child }) => ({ pid: child.pid, exit: child.exitCode }))));

    // The breakpoint first: IndexModel.OnGet's closing brace (line 11)
    await part('a breakpoint in IndexModel.OnGet', async () => {
        await win.locator('.part.editor').click({ position: { x: 200, y: 200 } }).catch(() => {});
        await win.keyboard.press('Control+p');
        if (!await quickInput(win)) throw new Error('Quick Open did not open');
        await win.keyboard.type('Index.cshtml.cs');
        await pickQuick(win, /^Index\.cshtml\.cs/);
        await win.locator('.tab.active', { hasText: 'Index.cshtml.cs' }).waitFor({ timeout: 15000 });
        await win.waitForTimeout(1000);
        await win.keyboard.press('Control+g');
        await win.keyboard.type('11');
        await win.keyboard.press('Enter');
        await win.keyboard.press('F9');
        await checkEventually('a breakpoint is set in IndexModel.OnGet', () => win.locator('.codicon-debug-breakpoint, .codicon-debug-breakpoint-unverified').count(), n => n > 0);
    });

    await part('the palette lists the programs', async () => {
        await runCommand(win, '.NET: Attach to Process...');
        const rows = await pickerRows(win);
        console.log('picker:', JSON.stringify(rows, null, 1));
        for (const [how, { child, port }] of ours) {
            const row = rows.find(r => r.label.includes(`(pid ${child.pid})`));
            check(`${how}: listed as "Shop.Web (pid ${child.pid}) :${port}"`, !!row && new RegExp(`^Shop\\.Web \\(pid ${child.pid}\\)( :\\d+)*$`).test(row.label) && row.label.includes(` :${port}`), JSON.stringify(row));
            check(`${how}: the project Shop.Web as description`, row?.description === 'Shop.Web', JSON.stringify(row));
            check(`${how}: its command line below`, !!row && row.detail.includes(how === 'the apphost' ? 'Shop.Web' : 'Shop.Web.dll') && (how === 'the apphost' || /dotnet/.test(row.detail)), JSON.stringify(row));
        }
        const otherRow = rows.findIndex(r => r.label.includes(`(pid ${viaOther.child.pid})`));
        check('the program outside the solution is listed, without a project', otherRow >= 0 && rows[otherRow].description === '' && /^Aaa\.Other \(pid/.test(rows[otherRow].label), JSON.stringify(rows[otherRow]));
        const lastOurs = Math.max(...ours.map(([, { child }]) => rows.findIndex(r => r.label.includes(`(pid ${child.pid})`))));
        check('the solution\'s programs come first (Aaa.Other after Shop.Web)', otherRow > lastOurs, `Shop.Web up to row ${lastOurs}, Aaa.Other row ${otherRow}`);
        const firstWithout = rows.findIndex(r => !r.description);
        check('every program of the solution comes before every other', firstWithout < 0 || rows.slice(firstWithout).every(r => !r.description), JSON.stringify(rows.map(r => `${r.label} [${r.description}]`)));
        check('no build server, MSBuild, compiler or language server is listed', !rows.some(row => TOOLING.test(row.detail)), JSON.stringify(rows.filter(row => TOOLING.test(row.detail))));
    });

    await part('typing the port or the pid filters', async () => {
        const box = win.locator('.quick-input-widget .quick-input-box input');
        // The first label of each row (the detail line has a label of its own)
        const visible = async () => win.locator('.quick-input-widget .quick-input-list .monaco-list-row').evaluateAll(rows => rows.map(row => row.querySelector('.label-name')?.textContent?.trim() ?? ''));
        await box.fill(String(dllPort));
        await checkEventually(`typing the port ${dllPort} leaves its process only`, visible, byPort => byPort.length === 1 && byPort[0].includes(`(pid ${viaDotnet.child.pid})`));
        await box.fill(String(viaApphost.child.pid));
        // Like Visual Studio's filter, the typed text is looked for in the command line (the detail line) too: another program whose
        // command line holds the number stays (Windows CI run 50428156798: Runner.Worker for pid 820). Every row left holds the number
        const pid = String(viaApphost.child.pid);
        const rowTexts = () => win.locator('.quick-input-widget .quick-input-list .monaco-list-row').evaluateAll(rows => rows.map(row => row.textContent ?? ''));
        await checkEventually(`typing the pid ${pid} leaves its process`, async () => ({ byPid: await visible(), rows: await rowTexts() }),
            ({ byPid, rows }) => byPid.some(l => l.includes(`(pid ${pid})`)) && rows.every(text => text.includes(pid)),
            { detail: ({ rows }) => JSON.stringify(rows.map(text => text.slice(0, 200))) });
    });

    await part('picking it attaches and the breakpoint stops a request', async () => {
        const box = win.locator('.quick-input-widget .quick-input-box input');
        await box.fill(String(apphostPort));
        await win.waitForTimeout(800);
        await box.press('Enter');
        const attached = await until(async () => await toolbar.isVisible().catch(() => false), 90);
        check('a debug session starts', attached, JSON.stringify(await toasts(win)));
        if (!attached) return;
        // The toolbar shows before the session is the focused one: its actions (Disconnect for an attach) follow a moment later
        // (Windows CI read it 2 ms after the toolbar showed and failed, run 50408482202; Disconnect was there later and ended the session)
        const toolbarIcons = async () => win.locator('.debug-toolbar .codicon').evaluateAll(icons => icons.map(i => [...i.classList].find(c => c.startsWith('codicon-debug-')) ?? ''));
        const isAttach = async () => { const icons = await toolbarIcons(); return icons.includes('codicon-debug-disconnect') && !icons.includes('codicon-debug-stop'); };
        check('it is an attach (the toolbar has Disconnect, not Stop)', await until(isAttach, 15), JSON.stringify(await toolbarIcons()));
        const sessionName = await win.locator('.debug-call-stack .monaco-list-row .session, .debug-call-stack .monaco-list-row').first().innerText().catch(() => '');
        console.log(`      call stack: ${sessionName.replace(/\s+/g, ' ')}`);
        await win.waitForTimeout(3000);
        let answered = false;
        const request = fetch(`http://127.0.0.1:${apphostPort}/`, { signal: AbortSignal.timeout(120000) }).then(r => r.status, e => String(e)).finally(() => { answered = true; });
        const stopped = await until(async () => await win.locator('.debug-top-stack-frame-line, .debug-top-stack-frame').count() > 0, 60);
        const tab = await win.locator('.editor-group-container.active .tab.active').first().innerText().catch(() => '');
        check('the breakpoint in IndexModel.OnGet stops the request', stopped && /Index\.cshtml\.cs/.test(tab), `stopped ${stopped}, tab ${tab}`);
        check('the request waits at the breakpoint', !answered);
        await win.keyboard.press('F5');
        check('after Continue the page answers 200', await request === 200, String(await request));
        await win.locator('.debug-toolbar .codicon-debug-disconnect').first().click();
        check('Disconnect ends the session', await until(async () => !await toolbar.isVisible().catch(() => false), 30));
        check('and the app keeps running', await answers(apphostPort) && viaApphost.child.exitCode === null);
    });

    await part('the toolbar\'s Start arrow > Attach to Process...', async () => {
        // The Solution Explorer's frame again: the debug session's views can have replaced it
        const view = await openSolutionExplorer(win);
        // Start's arrow, or the toolbar's ... menu when Start moved there (#141)
        await solutionToolbar(win, view).start('Attach to Process...');
        const rows = await pickerRows(win);
        check('the picker lists Shop.Web', ours.every(([, { child }]) => rows.some(r => r.label.includes(`(pid ${child.pid})`))), JSON.stringify(rows.map(r => r.label)));
        await win.keyboard.press('Escape');
    });
} finally {
    await screenshotFailure(win);
    await app.close();
    stopAll();
}
