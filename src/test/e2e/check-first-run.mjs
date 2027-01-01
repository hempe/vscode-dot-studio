// docs/troubleshooting.md, "A new machine: what's missing": someone new opens a folder and presses F5; each missing piece says what is
// missing and offers the fix. VS Code runs with a HOME of its own (no user NuGet.Config, no dotnet first-run state of the user's).
// - no .NET SDK (a PATH without dotnet): at open "The .NET SDK was not found" with Download .NET SDK (Linux: the download page is
//   opened); F5 does not start, a dialog says it again
// - a global.json asking for SDK 9.0.999: the message names that version and the installed ones, Download .NET SDK 9.0.999 (the 9.0
//   page), Open global.json opens the file; F5 does not start and says it again; global.json fixed: F5 builds without a reload
// - no C# extension: at open the warning with Install; F5 does not start and says which extension to install (not VS Code's
//   "Configured debug type 'coreclr' is not supported"); Ctrl+F5 runs the app without a debugger
// - the C# extension turned off (--disable-extension): at open and on F5 "is installed but turned off" with Show, not Install
// - a restore that a feed refuses (401): F5's build fails, the message names the feed and offers Enter Token...
// - a folder with projects and no solution: "Contoso (not saved)", F5 starts it; a folder with nothing .NET: the Solution Explorer
//   offers Create New Project... and Open Solution...
// The untrusted HTTPS development certificate is check-dev-cert.mjs.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, check, part, toasts, waitForToast, waitForNotification, modal, editorTabs, terminalBuffer, terminalText, startFeed, rowByName,
    extensionsHome,
} from './lib.mjs';
import { checkEventually } from './expect.mjs';

const linux = process.platform === 'linux';
const windows = process.platform === 'win32';
// The checks' own package cache (lib.mjs sets it on import), shared by the runs
const packages = process.env.NUGET_PACKAGES;
const SDK_MISSING = /The \.NET SDK was not found/;
const NEEDS_CSHARP = /A C# extension is needed/;
const F5_NEEDS_CSHARP = /F5 debugs with the debugger of (a|the) C# extension/;
// Ports of their own (the sample's 5184 is used by other checks)
const HTTP_URL = 'http://localhost:5393';

/**
 * One C# extension where the app must run: Microsoft's in VS Code when it is installed (Windows CI has both, and with both each registers
 * coreclr: Ctrl+F5 started a session but the app never answered, run 51750909277; the extension warns about the pair), else the Open VSX one
 */
const msInstalled = !!process.env.CODE_EXECUTABLE && existsSync(join(extensionsHome, '.vscode', 'extensions'))
    && readdirSync(join(extensionsHome, '.vscode', 'extensions')).some(name => name.startsWith('ms-dotnettools.csharp-'));
const oneCSharp = msInstalled ? { csharp: true, microsoftOnly: true } : { csharp: true };

/** The sample, its http profile on a port of its own */
function workspace(files = {}) {
    const ws = prepareWorkspace({}, files);
    const settingsFile = join(ws.folder, 'src/Shop.Web/Properties/launchSettings.json');
    const settings = JSON.parse(readFileSync(settingsFile, 'utf8'));
    for (const profile of Object.values(settings.profiles)) if (profile.applicationUrl) profile.applicationUrl = profile.applicationUrl.startsWith('https') ? `https://localhost:7393;${HTTP_URL}` : HTTP_URL;
    writeFileSync(settingsFile, JSON.stringify(settings, null, 2));
    return ws;
}

/** VS Code's own HOME (and the package cache, read from the real one unless given) */
function ownHome(ws, env = {}) {
    const home = join(ws.work, 'home');
    mkdirSync(home, { recursive: true });
    return {
        HOME: home, ...(windows ? { USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming'), LOCALAPPDATA: join(home, 'AppData', 'Local') } : {}),
        NUGET_PACKAGES: packages, DOTNET_CLI_TELEMETRY_OPTOUT: '1', DOTNET_NOLOGO: '1', DOTNET_GENERATE_ASPNET_CERTIFICATE: 'false', ...env,
    };
}

/** The PATH without dotnet: its folders left out (Linux: replaced by a folder of links to everything else in it), as check-dev-cert.mjs */
function pathWithoutDotnet(work) {
    const dirs = [];
    const seen = new Set();
    for (const dir of (process.env.PATH ?? '').split(delimiter).filter(Boolean)) {
        let real;
        try { real = realpathSync(dir); } catch { continue; }
        if (seen.has(real)) continue;
        seen.add(real);
        if (!['dotnet', 'dotnet.exe'].some(name => existsSync(join(real, name)))) { dirs.push(dir); continue; }
        if (windows) continue;
        const copy = join(work, 'no-dotnet', String(dirs.length));
        mkdirSync(copy, { recursive: true });
        for (const name of readdirSync(real).filter(n => n !== 'dotnet')) symlinkSync(join(real, name), join(copy, name));
        dirs.push(copy);
    }
    return dirs.join(delimiter);
}

const openedUrls = ws => existsSync(join(ws.work, 'opened-urls.log')) ? readFileSync(join(ws.work, 'opened-urls.log'), 'utf8') : '';
const toastText = async toast => toast ? (await toast.innerText()).replace(/\s+/g, ' ').trim() : '';
const buttons = async toast => toast ? (await toast.locator('.monaco-button').allInnerTexts()).map(b => b.trim()) : [];
const debugging = win => win.locator('.debug-toolbar').isVisible().catch(() => false);

/** Presses a notification's button (a link it opens: Linux only, the stand-in browser; VS Code may ask first for the domain) */
async function pressOpen(win, toast, label) {
    await toast.locator('.monaco-button', { hasText: label }).first().click();
    const ask = await modal(win, 3);
    if (ask && /open the external website/i.test(ask.text)) await ask.press('Open');
}

/** F5 and the modal it shows (or none within 20 s); the modal is closed */
async function f5Modal(win) {
    await win.keyboard.press('F5');
    const dialog = await modal(win, 20);
    const seen = dialog ? { text: dialog.text, buttons: dialog.buttons } : undefined;
    if (dialog) await dialog.press('Cancel').catch(() => win.keyboard.press('Escape'));
    return seen;
}

/** The extension log's lines of the builds' waits for the C# extension ("Build waited ... (load, restore, reload ... ms)"), for the output */
function buildWaits(ws) {
    const lines = [];
    const walk = dir => {
        let entries = [];
        try { entries = readdirSync(dir); } catch { return; }
        for (const entry of entries) {
            const full = join(dir, entry);
            if (statSync(full).isDirectory()) walk(full);
            else if (entry.endsWith('.NET Studio.log')) lines.push(...readFileSync(full, 'utf8').split(/\r?\n/).filter(line => /Build (waited|did not wait)/.test(line)));
        }
    };
    walk(join(ws.work, 'profile', 'logs'));
    return lines.join('; ') || 'none logged';
}

async function withVsCode(ws, options, body) {
    const { app, win } = await launch(ws, options);
    try {
        await openSolutionExplorer(win);
        await body(win, app);
    } finally {
        await app.close();
    }
}

await part('no .NET SDK', async () => {
    const ws = workspace();
    const path = pathWithoutDotnet(ws.work);
    // --force-disable-user-env: VS Code would otherwise put the login shell's environment (its PATH, with dotnet) over this one
    await withVsCode(ws, { csharp: true, args: ['--force-disable-user-env'], env: ownHome(ws, { PATH: path, ...(windows ? { Path: path } : {}) }) }, async win => {
        // The first VS Code of the run (a cold start: the C# extension's own messages without dotnet can push the toast into the
        // notification center, and the solution may load late): the toast or its row in the center, within 2 minutes
        const toast = await waitForNotification(win, SDK_MISSING, 120);
        check('at open: "The .NET SDK was not found" with Download .NET SDK', !!toast && (await buttons(toast)).includes('Download .NET SDK'), JSON.stringify(await toasts(win)));
        if (toast && linux) {
            await pressOpen(win, toast, 'Download .NET SDK');
            await checkEventually('Download .NET SDK opens dotnet.microsoft.com/download', () => openedUrls(ws), text => text.includes('https://dotnet.microsoft.com/download'), { timeout: 15000 });
        }
        const dialog = await f5Modal(win);
        check('F5 says it again in a dialog', SDK_MISSING.test(dialog?.text ?? '') && dialog.buttons.includes('Download .NET SDK'), JSON.stringify(dialog));
        check('and does not start', !(await debugging(win)) && !/Executing task/.test(await terminalText(win).catch(() => '')));
    });
});

await part('global.json asks for an SDK that is not installed', async () => {
    const ws = workspace({ 'global.json': JSON.stringify({ sdk: { version: '9.0.999', rollForward: 'disable' } }, null, 2) });
    await withVsCode(ws, { csharp: true, env: ownHome(ws) }, async win => {
        const toast = await waitForNotification(win, /global\.json asks for the \.NET SDK 9\.0\.999/, 90);
        const text = await toastText(toast);
        check('at open: the message names 9.0.999 and the installed SDKs', /9\.0\.999, which is not installed \(installed: \d+\.\d+\.\d+/.test(text), JSON.stringify(await toasts(win)));
        check('with Download .NET SDK 9.0.999 and Open global.json', ['Download .NET SDK 9.0.999', 'Open global.json'].every(label => text.includes(label)), text);
        if (toast) {
            await toast.locator('.monaco-button', { hasText: 'Open global.json' }).click();
            await checkEventually('Open global.json opens the file', () => editorTabs(win), tabs => tabs.includes('global.json'), { timeout: 15000 });
        }
        const dialog = await f5Modal(win);
        check('F5 does not start and says it in a dialog with the download', /9\.0\.999/.test(dialog?.text ?? '') && dialog.buttons.includes('Download .NET SDK 9.0.999'), JSON.stringify(dialog));
        if (linux) {
            await win.keyboard.press('F5');
            const again = await modal(win, 20);
            if (again) await again.press('Download .NET SDK 9.0.999');
            const ask = await modal(win, 3);
            if (ask && /open the external website/i.test(ask.text)) await ask.press('Open');
            await checkEventually('Download .NET SDK 9.0.999 opens the .NET 9.0 page', () => openedUrls(ws), text => text.includes('https://dotnet.microsoft.com/download/dotnet/9.0'), { timeout: 15000 });
        }
        // Fixed (the file removed): F5 starts the build without a reload
        rmSync(join(ws.folder, 'global.json'));
        await win.keyboard.press('F5');
        // Started: the build runs, the debugger is there, or the build waits for the C# extension (its status bar item shows only for a
        // build that started; the server reloads the solution once the SDK resolves, and a build waits for that since 2.0: Windows CI,
        // run 53151807555, was still waiting after 60 s)
        await checkEventually('global.json fixed: F5 starts (the build runs or the debugger is there), no dialog', async () => ({
            dialog: await win.locator('.monaco-dialog-box').isVisible().catch(() => false),
            started: await debugging(win) || /Executing task: dotnet build/.test(await terminalText(win).catch(() => ''))
                || /Waiting for the C# extension/.test(await win.locator('.part.statusbar').innerText({ timeout: 1000 }).catch(() => '')),
        }), state => state.started && !state.dialog, { timeout: 60000 });
        // how long F5 waited for the C# extension, and for what (its load, restore, reload: at most 30 s apart from a restore)
        console.log(`      builds' waits: ${buildWaits(ws)}`);
        await win.keyboard.press('Shift+F5');
    });
});

await part('no C# extension', async () => {
    const ws = workspace();
    // VS Code's own HOME, and nothing in the run's extensions folder: no C# extension anywhere
    await withVsCode(ws, { csharp: false, env: ownHome(ws) }, async win => {
        const toast = await waitForNotification(win, NEEDS_CSHARP, 90);
        check('at open: "A C# extension is needed" with Install', (await buttons(toast)).some(b => /^Install (ms-dotnettools|muhammad-sammy)\.csharp$/.test(b)), JSON.stringify(await toasts(win)));
        const dialog = await f5Modal(win);
        check('F5 says which extension the debugger needs, with Install', F5_NEEDS_CSHARP.test(dialog?.text ?? '') && dialog.buttons.some(b => /^Install (ms-dotnettools|muhammad-sammy)\.csharp$/.test(b)), JSON.stringify(dialog));
        check('not VS Code\'s "Configured debug type \'coreclr\' is not supported"', !/is not supported/.test(dialog?.text ?? ''), dialog?.text);
        await win.keyboard.press('Control+F5');
        await checkEventually('Ctrl+F5 runs the app without a debugger', async () => {
            try { return (await fetch(HTTP_URL)).status; } catch { return 0; }
        }, status => status === 200, { timeout: 180000 });
        await win.keyboard.press('Shift+F5');
    });
});

await part('the C# extension turned off', async () => {
    const ws = workspace();
    const id = 'muhammad-sammy.csharp';
    await withVsCode(ws, { csharp: 'open-vsx', env: ownHome(ws), args: ['--disable-extension', id] }, async win => {
        const toast = await waitForNotification(win, NEEDS_CSHARP, 90);
        check(`at open: ${id} is installed but turned off, with Show`, /is installed but turned off/.test(await toastText(toast)) && (await buttons(toast)).includes(`Show ${id}`), JSON.stringify(await toasts(win)));
        const dialog = await f5Modal(win);
        check('F5 says it is turned off, with Show (not Install)', /installed but turned off/.test(dialog?.text ?? '') && dialog.buttons.includes(`Show ${id}`) && !dialog.buttons.some(b => /^Install/.test(b)), JSON.stringify(dialog));
    });
});

await part('a feed that refuses the restore', async () => {
    const feedDir = join(prepareWorkspace().work, 'feed');
    mkdirSync(feedDir, { recursive: true });
    const feed = await startFeed(feedDir, { authorize: () => false });
    try {
        const ws = workspace({ 'nuget.config': `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="Contoso Private" value="${feed.url}" allowInsecureConnections="true" />\n  </packageSources>\n</configuration>\n` });
        // A package folder of its own: every package is asked of the feed
        await withVsCode(ws, { csharp: true, env: ownHome(ws, { NUGET_PACKAGES: join(ws.work, 'packages') }) }, async (win, app) => {
            await win.keyboard.press('F5');
            const ask = await modal(win, 120);
            if (ask && /preLaunchTask/.test(ask.text)) await ask.press('Abort');
            const toast = await waitForToast(win, /NuGet feed 'Contoso Private' needs credentials \(401 Unauthorized\)/, 60);
            check('F5\'s failed restore: the message names the feed and its 401', !!toast, JSON.stringify(await toasts(win)));
            check('with Enter Token...', (await buttons(toast)).includes('Enter Token...'), JSON.stringify(await buttons(toast)));
            // The terminal's rows in the page are only its last screen: the failed restore's 401 lines can have scrolled out of view
            // (run 51750909277), so its whole buffer is read then
            let seen = await terminalText(win).catch(() => '');
            if (!/NU1301|401 \(Unauthorized\)/.test(seen)) seen += `\n${await terminalBuffer(app, win)}`;
            check('the build\'s output names the 401', /NU1301|401 \(Unauthorized\)/.test(seen), seen.slice(-1500));
        });
    } finally { feed.close(); }
});

await part('a folder with projects and no solution', async () => {
    const ws = workspace();
    rmSync(join(ws.folder, 'Contoso.slnx'));
    const { app, win } = await launch(ws, { ...oneCSharp, env: ownHome(ws) });
    try {
        const tree = await openSolutionExplorer(win);
        await checkEventually('the Solution Explorer opens the projects as "Contoso (not saved)"', () => rowByName(tree, 'Contoso (not saved)').count(), n => n > 0, { timeout: 60000 });
        await win.keyboard.press('Control+F5');
        await checkEventually('Ctrl+F5 builds and runs its startup project', async () => {
            try { return (await fetch(HTTP_URL)).status; } catch { return 0; }
        }, status => status === 200, { timeout: 180000 });
        await win.keyboard.press('Shift+F5');
    } finally { await app.close(); }
});

await part('a folder with nothing .NET', async () => {
    const ws = workspace();
    const folder = join(ws.work, 'Website');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'index.html'), '<h1>Hello</h1>\n');
    const { app, win } = await launch({ work: ws.work, folder }, { csharp: true, env: ownHome(ws) });
    try {
        const tree = await openSolutionExplorer(win);
        await checkEventually('the Solution Explorer says there is no solution', () => tree.locator('.no-solution').innerText({ timeout: 2000 }).catch(() => ''), text => /No solution in this folder/.test(text), { timeout: 60000 });
        const labels = (await tree.locator('.no-solution button').allInnerTexts()).map(b => b.trim());
        check('and offers Create New Project... and Open Solution...', ['Create New Project...', 'Open Solution...'].every(b => labels.includes(b)), JSON.stringify(labels));
    } finally { await app.close(); }
});
