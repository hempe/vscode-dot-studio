// docs/run-and-debug.md, "Fast up-to-date check" (#162): F5 and Build skip `dotnet build` while nothing the build reads changed since
// it last succeeded, as Visual Studio does. In the real VS Code with the C# extension, on the Contoso sample:
// - Build on Shop.Core (the Solution Explorer's menu) builds: the log says "building" and that the build was recorded
// - Build again: skipped; the status bar says "Build skipped: Shop.Core is up to date", the log "up to date, not built", no build ran
// - a changed file of Shop.Core: Build builds again, and the log names the file
// - F5 on Shop.Web: the first F5 builds; after Stop, the second starts without the build (the log, the status bar) and the app answers,
//   also after a SQLite database appeared in its project folder (what the app writes there); the times from F5 to the app's answer are printed, with the
//   check on and with `shinobi.build.fastUpToDateCheck` off (which builds before every start)
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { prepareWorkspace, extensionsHome, launch, openSolutionExplorer, settle, check, part, runCommand, contextMenu, expandPath, screenshotFailure } from './lib.mjs';
import { checkEventually } from './expect.mjs';

const portFree = port => new Promise(resolve => {
    const server = createServer().once('error', () => resolve(false)).once('listening', () => server.close(() => resolve(true)));
    server.listen(port, 'localhost');
});
const answers = url => fetch(url, { signal: AbortSignal.timeout(3000) }).then(r => r.status > 0, () => false);

const ws = prepareWorkspace({ 'shinobi.debug.console': 'internalConsole' });
// A port of its own instead of the profile's 5184, which other checks' Shop.Web may hold at the same time
const PORT = await new Promise(resolve => {
    const server = createServer().listen(0, 'localhost', () => {
        const { port } = server.address();
        server.close(() => resolve(port));
    });
});
const PROFILE_URL = `http://localhost:${PORT}`;
const launchSettings = join(ws.folder, 'src/Shop.Web/Properties/launchSettings.json');
writeFileSync(launchSettings, readFileSync(launchSettings, 'utf8').replaceAll('http://localhost:5184', PROFILE_URL));
// No browser and no keyring on the desktop: a fake xdg-open first in PATH, no session bus
const bin = join(ws.work, 'bin');
mkdirSync(bin, { recursive: true });
writeFileSync(join(bin, 'xdg-open'), '#!/bin/sh\nexit 0\n');
chmodSync(join(bin, 'xdg-open'), 0o755);
process.env.PATH = `${bin}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH}`;
process.env.DBUS_SESSION_BUS_ADDRESS = 'disabled:';

/** The extension's log files (Output > Shinobi .NET Studio and its other channels) and their texts so far */
const logFiles = () => {
    const found = new Map();
    const walk = dir => {
        let entries = [];
        try { entries = readdirSync(dir); } catch { return; }
        for (const entry of entries) {
            const full = join(dir, entry);
            if (statSync(full).isDirectory()) walk(full);
            else if (/[\\/]exthost[\\/]shinobi\.dotnet-studio[\\/]/i.test(full)) found.set(full, readFileSync(full, 'utf8'));
        }
    };
    walk(join(ws.work, 'profile', 'logs'));
    return found;
};
const logText = () => [...logFiles().values()].join('\n');
/** Where each log file ends now */
const logMark = () => new Map([...logFiles()].map(([file, text]) => [file, text.length]));
/** What the log files got since `mark` (a file that appeared since: all of it) */
const logSince = mark => [...logFiles()].map(([file, text]) => text.slice(mark.get(file) ?? 0)).join('\n');
/** The fast up-to-date check's lines, one per check, with the project lines below */
const checkLines = text => text.split('\n').filter(line => /Fast up-to-date check of|is (not )?up to date|cannot be checked|changed$|Build of .* ended/.test(line)).join('\n');
const statusBar = win => win.locator('.statusbar').innerText({ timeout: 1000 }).catch(() => '');

check(`port ${PORT} (Shop.Web's profile in this run) is free before the run`, await portFree(PORT));
execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
// One C# extension, as in check-first-run: Microsoft's in VS Code when it is installed. With both (CI links the Open VSX one too when
// another check of the job needs it) each registers coreclr: F5 started the app under the Open VSX one's netcoredbg without the launch
// profile (port 5000, Production), so it never answered on the profile's URL (Linux CI run 51969580691)
const msInstalled = !!process.env.CODE_EXECUTABLE && existsSync(join(extensionsHome, '.vscode', 'extensions'))
    && readdirSync(join(extensionsHome, '.vscode', 'extensions')).some(name => name.startsWith('ms-dotnettools.csharp-'));
const { app, win } = await launch(ws, { csharp: true, ...(msInstalled ? { microsoftOnly: true } : {}), args: ['--password-store=basic'] });

/** Builds Shop.Core from its menu and waits until its build ended (the log says so); the log's text the build added */
const buildShopCore = async tree => {
    const before = logMark();
    await contextMenu(win, tree, 'Shop.Core', ['Build']);
    let added = '';
    await checkEventually('the build of Shop.Core was checked', async () => /Fast up-to-date check of Shop\.Core\.csproj/.test(added = logSince(before)), Boolean, { timeout: 30000 });
    if (/Fast up-to-date check of Shop\.Core\.csproj[^\n]*: building/.test(added)) {
        await checkEventually('the build of Shop.Core ended', async () => /Build of Shop\.Core\.csproj ended/.test(added = logSince(before)), Boolean, { timeout: 180000 });
    }
    return added;
};

/** F5, then the time until the app answers on its profile's port; the log's text this start added. Stops the app. */
const startAndStop = async label => {
    const before = logMark();
    const started = Date.now();
    await runCommand(win, 'Debug: Start Debugging');
    let up = false;
    for (const deadline = Date.now() + 300000; !up && Date.now() < deadline;) {
        up = await answers(PROFILE_URL);
        if (!up) await win.waitForTimeout(200); // deliberate: a pause inside a polling loop with a deadline
    }
    const seconds = (Date.now() - started) / 1000;
    if (!up) await screenshotFailure(win);
    check(`${label}: the app answers on ${PROFILE_URL}`, up);
    console.log(`      ${label}: F5 to the app's answer ${seconds.toFixed(1)} s`);
    const added = logSince(before);
    const stop = win.locator('.debug-toolbar .codicon-debug-stop').first();
    if (await stop.isVisible().catch(() => false)) await stop.click(); else await win.keyboard.press('Shift+F5');
    await checkEventually(`${label}: the app ended`, () => portFree(PORT), Boolean, { timeout: 30000 });
    // The session's end (the debug toolbar gone), before the next F5
    await checkEventually(`${label}: the debug session ended`, async () => !await win.locator('.debug-toolbar').isVisible().catch(() => false), Boolean, { timeout: 30000 });
    return { seconds, log: added };
};

try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    await expandPath(win, tree, ['Contoso', 'src']);

    await part('Build: the second is skipped, a changed file builds again', async () => {
        const first = await buildShopCore(tree);
        check('the first Build builds (no build was recorded)', /Shop\.Core\.csproj[^\n]*: building/.test(first), checkLines(first));
        check('its success was recorded', /Build of Shop\.Core\.csproj ended \(exit code 0\): recorded/.test(first), checkLines(first));

        const second = await buildShopCore(tree);
        check('the second Build is skipped: up to date', /Shop\.Core\.csproj[^\n]*: up to date, not built/.test(second), checkLines(second));
        check('the log says why, per project', /Shop\.Core is up to date/.test(second) && /Shop\.Generators is up to date/.test(second), checkLines(second));
        check('no build ran', !/Build of Shop\.Core\.csproj ended/.test(second), checkLines(second));
        await checkEventually('the status bar says "Build skipped: Shop.Core is up to date"', () => statusBar(win), text => /Build skipped: Shop\.Core is up to date/.test(text), { timeout: 4000 });

        const order = join(ws.folder, 'src/Shop.Core/Orders/Order.cs');
        const later = Date.now() / 1000 + 2;
        utimesSync(order, later, later);
        const third = await buildShopCore(tree);
        check('after a change Build builds again, naming the file', /Shop\.Core is not up to date: Orders[\\/]Order\.cs changed/.test(third) && /: building/.test(third), checkLines(third));
    });

    await part('F5: the second start skips the build', async () => {
        const first = await startAndStop('first F5');
        check('the first F5 builds Shop.Web (its own build was not recorded yet)', /Shop\.Web\.csproj[^\n]*: building/.test(first.log), checkLines(first.log));
        await checkEventually('the first F5\'s build was recorded', async () => /Build of Shop\.Web\.csproj ended \(exit code 0\): recorded/.test(logText()), Boolean, { timeout: 30000 });
        const second = await startAndStop('second F5 (check on)');
        check('the second F5 skips the build: up to date', /Shop\.Web\.csproj[^\n]*: up to date, not built/.test(second.log), checkLines(second.log));
        check('the second F5 ran no build', !/Build of Shop\.Web\.csproj ended/.test(second.log), checkLines(second.log));
        // What the app writes into its folder as it runs (its connection string is "Data Source=shop.db"): no input of the build
        writeFileSync(join(ws.folder, 'src/Shop.Web/shop.db'), 'SQLite format 3');
        writeFileSync(join(ws.folder, 'src/Shop.Web/shop.db-wal'), '');
        const third = await startAndStop('third F5 (check on)');
        const fourth = await startAndStop('fourth F5 (check on)');
        check('the third F5, after the app wrote shop.db into its folder, skips the build too', /Shop\.Web\.csproj[^\n]*: up to date, not built/.test(third.log), checkLines(third.log));

        // The setting off: every F5 builds (the time Visual Studio's check saves)
        writeFileSync(join(ws.folder, '.vscode/settings.json'), JSON.stringify({ 'shinobi.debug.console': 'internalConsole', 'shinobi.build.fastUpToDateCheck': false }, null, 2));
        await win.waitForTimeout(1500); // deliberate: VS Code reads the changed settings file
        const off = await startAndStop('F5 with the check off');
        check('with the setting off F5 builds and the check says nothing', !/Fast up-to-date check of Shop\.Web/.test(off.log), checkLines(off.log));
        const off2 = await startAndStop('F5 with the check off, again');
        console.log(`      F5 with nothing changed: ${[second, third, fourth].map(run => run.seconds.toFixed(1)).join(' / ')} s with the check, ${[off, off2].map(run => run.seconds.toFixed(1)).join(' / ')} s without`);
    });
} finally {
    for (const port of [PORT]) {
        if (process.platform !== 'win32' && !await portFree(port)) {
            const pid = execSync(`ss -ltnpH 'sport = :${port}' || true`, { encoding: 'utf8' }).match(/pid=(\d+)/)?.[1];
            const cwd = pid ? execSync(`readlink /proc/${pid}/cwd || true`, { encoding: 'utf8' }).trim() : '';
            if (pid && cwd.startsWith(ws.folder)) process.kill(Number(pid));
        }
    }
    await app.close();
}
