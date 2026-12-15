// DotRush drop-in probe (issue #27, branch dotrush; not a CI check): run and debug through dot-studio with DotRush's debugger (clrdbg).
// Run like probe-dotrush-basics.mjs. Shop.Web's profile "http" gets a port of its own (5391; other agents' runs use 5184), its environment
// a marker (PROBE_MARKER) the page cannot show, so the app's output is read for "Hosting environment: Development" and the port.
// - F5 (the startup project Shop.Web: http): the app listens on the profile's port, the Debug Console says which launch profile clrdbg
//   applied from which file, a breakpoint in IndexModel.OnGet stops when the page is asked for, Continue, Shift+F5 ends it
// - Start Without Debugging (Ctrl+F5): the app listens on the profile's port, Shift+F5 ends it
// - Attach to Process...: Shop.Web started outside (dotnet Shop.Web.dll on 5392), picked in the list, the breakpoint stops a request
import { execSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, settle, check, part, runCommand, pickQuick, quickInput, screenshotFailure } from './lib.mjs';

const PORT = 5391;
const ATTACH_PORT = 5392;
const ws = prepareWorkspace({ 'shinobi.debug.console': 'internalConsole' });
console.log(`work folder: ${ws.work}`);
const settingsFile = join(ws.folder, 'src/Shop.Web/Properties/launchSettings.json');
writeFileSync(settingsFile, readFileSync(settingsFile, 'utf8').replaceAll('5184', String(PORT)));
process.env.DBUS_SESSION_BUS_ADDRESS = 'disabled:';
execSync('dotnet build src/Shop.Web/Shop.Web.csproj', { cwd: ws.folder, stdio: 'ignore' });

const portFree = port => new Promise(resolve => {
    const server = createServer().once('error', () => resolve(false)).once('listening', () => server.close(() => resolve(true)));
    server.listen(port, 'localhost');
});
const answers = port => fetch(`http://localhost:${port}/favicon.ico`, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false);
for (const port of [PORT, ATTACH_PORT, 5000]) check(`port ${port} is free before the run`, await portFree(port));

const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
const waitFor = async (condition, seconds) => {
    for (let i = 0; i < seconds * 2; i++) {
        if (await condition()) return true;
        await win.waitForTimeout(500);
    }
    return false;
};
const toolbar = win.locator('.debug-toolbar');
const output = async () => {
    if (!await win.locator('.repl').isVisible().catch(() => false)) await win.keyboard.press('Control+Shift+y');
    return (await win.locator('.repl .monaco-list-row').allInnerTexts().catch(() => [])).join('\n');
};
const terminal = async () => (await win.locator('.terminal-wrapper .xterm-rows').allInnerTexts().catch(() => [])).join('\n');
const stop = async () => {
    const button = win.locator('.debug-toolbar .codicon-debug-stop, .debug-toolbar .codicon-debug-disconnect').first();
    if (await button.isVisible().catch(() => false)) await button.click(); else await win.keyboard.press('Shift+F5');
    return waitFor(async () => !await toolbar.isVisible().catch(() => false), 30);
};
const breakpointIn = async (file, line) => {
    await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
    await win.keyboard.press('Control+p');
    if (!await quickInput(win, 3)) await win.locator('.command-center').first().click({ timeout: 5000 });
    await win.keyboard.type(file);
    await pickQuick(win, new RegExp(`^${file.replace(/\./g, '\\.')}`));
    await win.waitForTimeout(1500);
    await win.keyboard.press('Control+g');
    await win.keyboard.type(String(line));
    await win.keyboard.press('Enter');
    await win.keyboard.press('F9');
    await win.waitForTimeout(500);
};
/** Asks for the page and waits for the stop at the breakpoint; continues; true when it stopped and the page then answered */
const stopsAtBreakpoint = async (port, label) => {
    let answered = false;
    const request = fetch(`http://localhost:${port}/`, { signal: AbortSignal.timeout(120000) }).then(r => r.status, e => String(e)).finally(() => { answered = true; });
    const stopped = await waitFor(async () => await win.locator('.debug-top-stack-frame-line, .debug-top-stack-frame').count() > 0, 60);
    const tab = await win.locator('.editor-group-container.active .tab.active').first().innerText().catch(() => '');
    check(`${label}: stops at the breakpoint in Index.cshtml.cs when the page is asked for`, stopped && /Index\.cshtml\.cs/.test(tab), `stopped ${stopped}, tab ${tab}`);
    if (!stopped) await screenshotFailure(win);
    check(`${label}: the request waits at the breakpoint`, !answered || !stopped);
    await win.keyboard.press('F5');
    const status = await request;
    check(`${label}: after Continue the page answers 200`, status === 200, String(status));
};

let external;
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    const startupItem = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
    await waitFor(async () => /Shop\.Web: http/.test(await startupItem.innerText().catch(() => '')), 30);
    console.log(`      status bar: ${JSON.stringify(await win.locator('.statusbar-item').evaluateAll(l => l.map(e => e.innerText.replace(/\s+/g, ' ').trim()).filter(Boolean)))}`);
    await breakpointIn('Index.cshtml.cs', 10);

    await part('F5', async () => {
        await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
        await win.keyboard.press('F5');
        await win.waitForTimeout(3000);
        console.log(`      after F5: quick input ${JSON.stringify(await win.locator('.quick-input-widget:visible .monaco-list-row').allInnerTexts().catch(() => []))}; toasts ${JSON.stringify(await win.locator('.notification-toast').allInnerTexts().catch(() => []))}`);
        const started = await waitFor(async () => await answers(PORT) || await answers(5000), 240);
        const text = `${await output()}\n${await terminal()}`;
        console.log(`      output:\n${text.split('\n').filter(l => /launch profile|applied|Hosting environment|Now listening|error|exception/i.test(l)).slice(0, 12).map(l => `        ${l}`).join('\n')}`);
        if (!started) {
            await screenshotFailure(win);
            console.log(text.slice(-2000));
            await runCommand(win, 'Notifications: Show Notifications');
            await win.waitForTimeout(1000);
            console.log(`      notifications: ${(await win.locator('.notifications-center .monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ')).join(' | ')}`);
            await runCommand(win, 'Notifications: Hide Notifications');
        }
        check('F5 starts Shop.Web under DotRush\'s debugger', started && await toolbar.isVisible());
        check(`on the profile's port ${PORT} (not on 5000)`, await answers(PORT) && !await answers(5000), `5000: ${await answers(5000)}`);
        check('in Development (the profile\'s environment)', /Hosting environment:\s*Development/.test(text), (text.match(/Hosting environment:\s*\w+/) ?? ['none'])[0]);
        if (!started) return;
        await stopsAtBreakpoint(await answers(PORT) ? PORT : 5000, 'F5');
        check('Shift+F5 ends the debugging', await stop());
        check('and the app (its port is free)', await waitFor(async () => await portFree(PORT) && await portFree(5000), 30));
    });

    await part('Start Without Debugging', async () => {
        await runCommand(win, 'Debug: Run Without Debugging');
        const started = await waitFor(async () => await answers(PORT) || await answers(5000), 180);
        check('Ctrl+F5 starts Shop.Web', started);
        check(`on the profile's port ${PORT}`, await answers(PORT));
        const text = `${await output()}\n${await terminal()}`;
        // A run without the debugger does not stop at the breakpoint
        const status = await fetch(`http://localhost:${await answers(PORT) ? PORT : 5000}/`, { signal: AbortSignal.timeout(20000) }).then(r => r.status, e => String(e));
        check('the breakpoint does not stop it (no debugger)', status === 200, `${status}; ${text.slice(-500)}`);
        check('Shift+F5 ends it', await stop() && await waitFor(async () => await portFree(PORT) && await portFree(5000), 30));
    });

    await part('Attach to Process', async () => {
        const dll = join(ws.folder, 'src/Shop.Web/bin/Debug/net10.0/Shop.Web.dll');
        external = spawn('dotnet', [dll], { cwd: join(ws.folder, 'src/Shop.Web'), env: { ...process.env, ASPNETCORE_URLS: `http://localhost:${ATTACH_PORT}` }, stdio: 'ignore' });
        check('Shop.Web runs outside VS Code', await waitFor(() => answers(ATTACH_PORT), 60));
        await runCommand(win, '.NET: Attach to Process...');
        await win.waitForTimeout(3000);
        const items = await (async () => { for (let i = 0; i < 30; i++) { const q = await win.locator('.quick-input-widget .monaco-list-row').allInnerTexts().catch(() => []); if (q.length && !q.some(t => /Attach to Process\.\.\./.test(t))) return q; await win.waitForTimeout(500); } return []; })();
        console.log(`      attach list: ${JSON.stringify(items.map(i => i.replace(/\s+/g, ' ')).slice(0, 5))}`);
        check('the list has Shop.Web with its pid', items.some(i => i.includes(String(external.pid)) || /Shop\.Web/.test(i)), JSON.stringify(items));
        await win.keyboard.type(String(external.pid));
        await win.waitForTimeout(800);
        await win.keyboard.press('Enter');
        check('the debugger attaches (the debug toolbar shows)', await waitFor(() => toolbar.isVisible().catch(() => false), 60));
        await stopsAtBreakpoint(ATTACH_PORT, 'Attach');
        check('Disconnect ends the debugging', await stop());
        check('and the app keeps running (a detach, not a kill)', await answers(ATTACH_PORT));
    });
} finally {
    external?.kill();
    for (const port of [PORT, 5000]) {
        if (!await portFree(port)) {
            const pid = execSync(`ss -ltnpH 'sport = :${port}' || true`, { encoding: 'utf8' }).match(/pid=(\d+)/)?.[1];
            const cwd = pid ? execSync(`readlink /proc/${pid}/cwd || true`, { encoding: 'utf8' }).trim() : '';
            if (pid && cwd.startsWith(ws.folder)) process.kill(Number(pid));
        }
    }
    await app.close();
}
