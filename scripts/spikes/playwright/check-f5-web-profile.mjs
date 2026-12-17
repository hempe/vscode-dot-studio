// docs/run-and-debug.md: F5 on a web project starts it with its launch profile, in the real VS Code with the C# extension (its coreclr
// debugger). Shop.Web is the sample's startup project with the profile "http" (applicationUrl http://localhost:5184, ASPNETCORE_ENVIRONMENT
// Development). Microsoft's C# extension applies `launchSettingsProfile` itself; the Open VSX one (netcoredbg) ignores it and the app
// started on ASP.NET Core's default, port 5000, in Production (found 2026-12-15 with muhammad-sammy.csharp 11.10.5).
// - F5 builds and starts Shop.Web: it answers on the profile's port 5184, not on 5000
// - its output says "Hosting environment: Development" and "Now listening on: http://localhost:5184"
// - Stop (the debug toolbar's button) ends it (the port is free again)
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { prepareWorkspace, launch, openSolutionExplorer, settle, check, part, runCommand, screenshotFailure } from './lib.mjs';

const PROFILE_URL = 'http://localhost:5184';
const DEFAULT_URL = 'http://localhost:5000';

/** Whether nothing listens on the port (a listener of our own on it succeeds) */
const portFree = port => new Promise(resolve => {
    const server = createServer().once('error', () => resolve(false)).once('listening', () => server.close(() => resolve(true)));
    server.listen(port, 'localhost');
});
const answers = url => fetch(url, { signal: AbortSignal.timeout(3000) }).then(r => r.status > 0, () => false);

// The app's output in the Debug Console, where the check reads it (the integrated terminal, the default, shows it the same way)
const ws = prepareWorkspace({ 'shinobi.debug.console': 'internalConsole' });
// No browser and no keyring on the desktop: a fake xdg-open first in PATH, no session bus
const bin = join(ws.work, 'bin');
mkdirSync(bin, { recursive: true });
writeFileSync(join(bin, 'xdg-open'), '#!/bin/sh\nexit 0\n');
chmodSync(join(bin, 'xdg-open'), 0o755);
process.env.PATH = `${bin}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH}`;
process.env.DBUS_SESSION_BUS_ADDRESS = 'disabled:';

check('port 5184 (the profile\'s) is free before the run', await portFree(5184));
check('port 5000 (ASP.NET Core\'s default) is free before the run', await portFree(5000));
execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
const waitFor = async (condition, seconds) => {
    for (let i = 0; i < seconds * 2; i++) {
        if (await condition()) return true;
        await win.waitForTimeout(500);
    }
    return false;
};
/** The app's output: the Debug Console's rows (shown with Ctrl+Shift+Y when it is not). The console draws only the rows in view, and
 *  Microsoft's debugger (vsdbg) writes a "Loaded ..." line per assembly after the app's start, which pushed "Now listening on" out of view:
 *  a line is looked for with the console's filter, which keeps the matching rows only. */
const output = async (filter = '') => {
    if (!await win.locator('.repl').isVisible().catch(() => false)) await win.keyboard.press('Control+Shift+y');
    const input = win.locator('.panel .viewpane-filter input').first();
    if (await input.isVisible().catch(() => false) && await input.inputValue().catch(() => '') !== filter) {
        await input.fill(filter);
        await win.waitForTimeout(500);
    }
    return (await win.locator('.repl .monaco-list-row').allInnerTexts().catch(() => [])).join('\n');
};
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    const item = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
    const startup = async () => (await item.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    check('the startup project is "Shop.Web: http"', await waitFor(async () => await startup() === 'Shop.Web: http', 30), await startup());

    await part('F5 uses the launch profile', async () => {
        await runCommand(win, 'Debug: Start Debugging');
        // The build of the solution, the C# extension's debugger and the app's start
        const started = await waitFor(async () => await answers(PROFILE_URL) || await answers(DEFAULT_URL), 300);
        if (!started) await screenshotFailure(win);
        check('the app started', started, (await output()).slice(-1500));
        check(`it answers on the profile's ${PROFILE_URL}`, await answers(PROFILE_URL), (await output()).slice(-1500));
        check(`it does not answer on ${DEFAULT_URL}`, !await answers(DEFAULT_URL));
        let text = '';
        await waitFor(async () => /Hosting environment:/.test(text = await output('Hosting environment:')), 20);
        const environment = text.match(/Hosting environment:\s*(\w+)/)?.[1];
        let listening = '';
        await waitFor(async () => /Now listening on:/.test(listening = await output('Now listening on:')), 10);
        console.log(`      environment: ${environment}; listening: ${listening.match(/Now listening on:\s*(\S+)/g)?.join(', ')}`);
        const all = await output();
        check('the output says "Hosting environment: Development"', environment === 'Development', text || all.slice(-1500));
        check(`the output says "Now listening on: ${PROFILE_URL}"`, listening.includes(`Now listening on: ${PROFILE_URL}`), listening || all.slice(-1500));
    });

    await part('Stop ends the app', async () => {
        // The debug toolbar's Stop (the palette's "Debug: Stop" can match Start Debugging, which asks to start another instance)
        const stop = win.locator('.debug-toolbar .codicon-debug-stop').first();
        if (await stop.isVisible().catch(() => false)) await stop.click(); else await win.keyboard.press('Shift+F5');
        check('the app\'s port is free again', await waitFor(async () => await portFree(5184) && await portFree(5000), 30));
    });
} finally {
    // A web app left behind by a failed stop: ended by the port it holds (Linux), the app this run started
    for (const port of [5184, 5000]) {
        if (process.platform !== 'win32' && !await portFree(port)) {
            const pid = execSync(`ss -ltnpH 'sport = :${port}' || true`, { encoding: 'utf8' }).match(/pid=(\d+)/)?.[1];
            const cwd = pid ? execSync(`readlink /proc/${pid}/cwd || true`, { encoding: 'utf8' }).trim() : '';
            if (pid && cwd.startsWith(ws.folder)) process.kill(Number(pid));
        }
    }
    await app.close();
}
