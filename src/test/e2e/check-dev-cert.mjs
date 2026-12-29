// docs/run-and-debug.md "HTTPS development certificate", in the real VS Code with the C# extension, on Shop.Web with its `https` launch profile.
// The certificate store is never the user's: VS Code, the C# extension and every `dotnet` they start get a HOME (and DOTNET_CLI_HOME) of
// their own in the run's folder, with DOTNET_GENERATE_ASPNET_CERTIFICATE=false so .NET's first run creates no certificate there. On Linux
// `dotnet dev-certs https` keeps the certificate and its trust below HOME (~/.dotnet/corefx, ~/.aspnet/dev-certs/trust, ~/.pki/nssdb).
// On Windows the store is the user's registry, which HOME does not move: the check does not create, trust or remove a certificate there,
// it reads the runner's state and needs one that is not trusted (a fresh runner has none or an untrusted one); trusting raises Windows' own
// security prompt, which only a person can answer.
// - F5 starts at once and asks: the notification says there is no certificate (Linux: the sentence that trusting is partial there, with
//   the dotnet-dev-certs link) with Trust Certificate / Not Now / Don't Ask Again; the debug session starts while it is unanswered
// - once per window: after Not Now, Ctrl+F5 and Start New Instance check nothing; Developer: Reload Window: F5 asks again
// - Linux: Trust Certificate runs `dotnet dev-certs https --trust` in the "HTTPS certificate" terminal, its output says what was done and
//   the certificate is partly trusted; the next F5 checks again and asks nothing; Trust HTTPS Development Certificate says partial
// - Don't Ask Again: kept across Reload Window, F5 asks nothing; the Trust command still works (Linux: it trusts in the terminal)
// - `shinobi.debug.checkDevCertificate: false`: F5 and Ctrl+F5 check nothing; the `http` profile with the setting on: nothing either;
//   back to `https`: F5 asks (the check is live)
// - Linux: a `dotnet dev-certs` that does not answer does not hold up the start (a dotnet shim first in PATH)
// - `dotnet` missing from VS Code's PATH: Ctrl+F5 shows nothing about the certificate
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import { prepareWorkspace, repo, launch, openSolutionExplorer, settle, check, part, runCommand, toasts, waitForToast, clearToasts,
    terminalText, contextMenu, expandPath, pickQuick, screenshotFailure } from './lib.mjs';

const linux = process.platform === 'linux';
const windows = process.platform === 'win32';
// Ports of their own (the sample's 5184 is used by other checks)
const HTTPS_URL = 'https://localhost:7341;http://localhost:5341';
const HTTP_URL = 'http://localhost:5342';
const sample = join(repo, 'scripts/screenshots/sample');
const launchJson = profile => readFileSync(join(sample, '.vscode/launch.json'), 'utf8').replace('"launchSettingsProfile": "http"', `"launchSettingsProfile": "${profile}"`);
const launchSettings = () => {
    const settings = JSON.parse(readFileSync(join(sample, 'src/Shop.Web/Properties/launchSettings.json'), 'utf8'));
    settings.profiles.https.applicationUrl = HTTPS_URL;
    settings.profiles.http.applicationUrl = HTTP_URL;
    return JSON.stringify(settings, null, 2);
};
// The package cache lib.mjs gives the checks (shared by them, never the user's): a cache in each run's HOME would download every package again
const packages = process.env.NUGET_PACKAGES;

/** A copy of the sample with Shop.Web on `profile`, and the environment of its own certificate store */
function workspace(profile, settings = {}) {
    const ws = prepareWorkspace(settings, { '.vscode/launch.json': launchJson(profile), 'src/Shop.Web/Properties/launchSettings.json': launchSettings() });
    const home = join(ws.work, 'home');
    mkdirSync(home, { recursive: true });
    // No browser and no keyring: a fake xdg-open, no session bus
    const bin = join(ws.work, 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'xdg-open'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(bin, 'xdg-open'), 0o755);
    const env = {
        HOME: home, DOTNET_CLI_HOME: home, DOTNET_GENERATE_ASPNET_CERTIFICATE: 'false', DOTNET_NOLOGO: '1', NUGET_PACKAGES: packages,
        DBUS_SESSION_BUS_ADDRESS: 'disabled:', PATH: `${bin}${delimiter}${process.env.PATH}`,
    };
    execFileSync('dotnet', ['restore', 'Contoso.slnx'], { cwd: ws.folder, stdio: 'ignore', env: { ...process.env, ...env } });
    return { ws, env, bin };
}

/** TrustLevel of the valid HTTPS development certificate in that environment's store: None, Partial, Full, or 'none' without one */
function certState(env) {
    const r = spawnSync('dotnet', ['dev-certs', 'https', '--check-trust-machine-readable'], { env: { ...process.env, ...env }, encoding: 'utf8', timeout: 60000 });
    const json = (r.stdout ?? '').slice((r.stdout ?? '').indexOf('['));
    try {
        const certs = JSON.parse(json).filter(c => c.IsHttpsDevelopmentCertificate !== false && Date.parse(c.ValidityNotAfter) > Date.now());
        return certs.length ? (certs.find(c => c.TrustLevel === 'Full') ?? certs.find(c => c.TrustLevel === 'Partial') ?? certs[0]).TrustLevel : 'none';
    } catch {
        return `unreadable: ${(r.stdout ?? '') + (r.stderr ?? '')}`.slice(0, 300);
    }
}

const walk = dir => existsSync(dir) ? readdirSync(dir).flatMap(name => statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : [join(dir, name)]) : [];
/** The lines of the extension's log (Output > Shinobi .NET Studio, all window sessions) that match */
const logLines = (ws, pattern) => walk(join(ws.work, 'profile', 'logs')).filter(f => /shinobi/i.test(f) && f.endsWith('.log'))
    .flatMap(f => readFileSync(f, 'utf8').split(/\r?\n/)).filter(line => pattern.test(line));
/** How often the certificate was checked (each check logs its result) */
const checks = ws => logLines(ws, /HTTPS development certificate: |Checking the HTTPS development certificate failed/).length;

const CERT_TOAST = /HTTPS development certificate/;

/** One VS Code on the workspace; `fn` gets helpers, the window is closed afterwards (also on a failure) */
async function withVsCode({ ws, env }, options, fn) {
    const { app, win: first } = await launch(ws, { csharp: true, ...options,
        // --force-disable-user-env: VS Code would otherwise put the login shell's environment (its PATH) over this one
        args: ['--password-store=basic', '--force-disable-user-env'], env: { ...env, ...options.env } });
    let win = first;
    const until = async (condition, seconds) => {
        for (let i = 0; i < seconds * 2; i++) {
            if (await condition()) return true;
            await win.waitForTimeout(500);
        }
        return false;
    };
    const toolbar = () => win.locator('.debug-toolbar');
    const status = async () => (await win.locator('.statusbar-item[id$="shinobi.startupProject"]').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    /** Keys go to the workbench, not the Solution Explorer's webview */
    const focusEditorArea = async () => { await win.locator('.part.editor').click({ position: { x: 200, y: 200 }, timeout: 5000 }).catch(() => {}); };
    const press = async key => { await focusEditorArea(); await win.keyboard.press(key); };
    const stop = async () => {
        for (let i = 0; i < 3 && await toolbar().isVisible().catch(() => false); i++) {
            const button = win.locator('.debug-toolbar .codicon-debug-stop, .debug-toolbar .codicon-debug-disconnect').first();
            if (await button.isVisible().catch(() => false)) await button.click().catch(() => {}); else await press('Shift+F5');
            await until(async () => !await toolbar().isVisible().catch(() => false), 20);
        }
        // A failed start (no certificate: Kestrel stops) can leave VS Code's question about it
        await win.keyboard.press('Escape');
    };
    /** Stops the session a start began (after its build): waits for it first, or it would come after the stop */
    const stopStarted = async (seconds = 120) => {
        await until(async () => await toolbar().isVisible().catch(() => false), seconds);
        await stop();
    };
    /** Seconds until no new certificate notification: true when none came */
    const noCertToast = async seconds => !await waitForToast(win, CERT_TOAST, seconds);
    let tree;
    const ready = async () => {
        tree = await openSolutionExplorer(win);
        await settle(win, tree);
    };
    const reload = async () => {
        await runCommand(win, 'Developer: Reload Window');
        await win.waitForTimeout(3000);
        win = app.windows().at(-1);
        await win.waitForLoadState('domcontentloaded');
        await ready();
    };
    try {
        await ready();
        /** The HOME of VS Code's processes (Linux, /proc): what its terminals and every dotnet they start inherit. Electron's own processes
         *  have overwritten their environment block (the process title), so it is read from those below VS Code that kept theirs (the
         *  C# extension's language server, dotnet): every HOME found, joined; undefined when none was readable */
        const home = () => {
            const parents = new Map();
            for (const pid of readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
                try { parents.set(pid, readFileSync(`/proc/${pid}/stat`, 'utf8').replace(/^.*\) /s, '').split(' ')[1]); } catch { /* gone */ }
            }
            const below = new Set([String(app.process().pid)]);
            for (let grown = true; grown;) {
                grown = false;
                for (const [pid, parent] of parents) if (!below.has(pid) && below.has(parent)) { below.add(pid); grown = true; }
            }
            const homes = new Set();
            for (const pid of below) {
                try {
                    const value = readFileSync(`/proc/${pid}/environ`, 'utf8').split('\0').find(v => v.startsWith('HOME='));
                    if (value) homes.add(value.slice(5));
                } catch { /* gone or not ours */ }
            }
            return homes.size ? [...homes].join(', ') : undefined;
        };
        await fn({ win: () => win, tree: () => tree, until, toolbar, status, press, stop, stopStarted, noCertToast, reload, home });
    } finally {
        await stop().catch(() => {});
        await screenshotFailure(win);
        await app.close();
        leftovers(ws);
    }
}

/** Ends what a start left running in the workspace (an app a stopped session did not take along, the shim's sleeping dev-certs); Linux */
function leftovers(ws) {
    if (process.platform !== 'linux') return;
    for (const pid of readdirSync('/proc').filter(name => /^\d+$/.test(name))) {
        try {
            if (readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes(ws.work)) {
                console.log(`      left running, ended: ${readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ').slice(0, 160)}`);
                process.kill(Number(pid));
            }
        } catch { /* gone */ }
    }
}

/** The buttons of a notification */
const buttons = toast => toast.locator('.monaco-button').allInnerTexts().then(all => all.map(t => t.trim()));

if (windows) {
    const state = certState({});
    console.log(`the runner's HTTPS development certificate: ${state}`);
    if (state === 'Full') {
        console.log('SKIP  the runner trusts its HTTPS development certificate: nothing would ask (the check does not remove it, that raises Windows\' prompt)');
        process.exit(0);
    }
}

// F5 asks; once per window; Not Now asks again after a reload; Linux: Trust Certificate
const a = workspace('https');
check('the isolated store has no HTTPS development certificate', windows || certState(a.env) === 'none', certState(a.env));
await withVsCode(a, {}, async ({ win, until, toolbar, status, press, stop, stopStarted, noCertToast, reload, tree, home }) => {
    check('the startup project is "Shop.Web: https"', await until(async () => await status() === 'Shop.Web: https', 30), await status());

    await part('F5 starts at once and asks', async () => {
        await press('F5');
        const toast = await waitForToast(win(), CERT_TOAST, 120);
        check('F5 shows the certificate notification', !!toast, JSON.stringify(await toasts(win())));
        if (!toast) { await stopStarted(); return; }
        const text = (await toast.innerText()).replace(/\s+/g, ' ');
        console.log(`      notification: ${text}`);
        check('it says the certificate is missing or untrusted', /There is no HTTPS development certificate|is not trusted/.test(text), text);
        const labels = await buttons(toast);
        check('its buttons are Trust Certificate, Not Now, Don\'t Ask Again', ['Trust Certificate', 'Not Now', 'Don\'t Ask Again'].every(b => labels.includes(b)), JSON.stringify(labels));
        if (linux) {
            check('Linux: it says trusting is only partial on Linux', /Trusting is only partial on Linux, browsers need manual steps/.test(text), text);
            const links = await toast.locator('a').evaluateAll(all => all.map(link => link.getAttribute('href') ?? link.textContent));
            check('Linux: it links the dotnet-dev-certs page', links.some(href => /learn\.microsoft\.com\/dotnet\/core\/tools\/dotnet-dev-certs/.test(href ?? '')) || /learn\.microsoft\.com\/dotnet\/core\/tools\/dotnet-dev-certs/.test(text), JSON.stringify(links));
        } else {
            check('not Linux: no sentence about Linux', !/Linux/.test(text), text);
        }
        // The start does not wait for the answer: the debug session comes while the notification is still there
        const started = await until(async () => await toolbar().isVisible().catch(() => false), 180);
        // VS Code hides a warning toast after a while (a slow debug start on Windows outlasted it, run 50488448594): then the unanswered
        // notification is in the notification center, and it is answered there
        let unanswered = toast;
        if (!await toast.isVisible().catch(() => false)) {
            await runCommand(win(), 'Notifications: Show Notifications');
            unanswered = win().locator('.notifications-center .notification-list-item', { hasText: CERT_TOAST }).first();
            if (await unanswered.isVisible().catch(() => false)) await unanswered.click();
        }
        check('the debug session starts while the notification is unanswered', started && await unanswered.isVisible().catch(() => false), `session ${started}, toast ${unanswered === toast}`);
        await unanswered.locator('.monaco-button', { hasText: 'Not Now' }).click();
        if (unanswered !== toast) await runCommand(win(), 'Notifications: Hide Notifications');
        await stopStarted();
    });

    await part('once per window: Ctrl+F5 and Start New Instance', async () => {
        const before = checks(a.ws);
        check('the check ran once so far', before === 1, `${before} checks`);
        await press('Control+F5');
        check('Ctrl+F5 does not ask again', await noCertToast(20), JSON.stringify(await toasts(win())));
        await stopStarted();
        await expandPath(win(), tree(), ['Contoso', 'src']);
        await contextMenu(win(), tree(), 'Shop.Web', ['Debug', 'Start New Instance']);
        check('Start New Instance does not ask again', await noCertToast(20), JSON.stringify(await toasts(win())));
        await until(async () => await toolbar().isVisible().catch(() => false), 60);
        await stopStarted();
        check('neither checked again', checks(a.ws) === before, `${checks(a.ws)} checks`);
    });

    await part('Not Now: asked again after Reload Window', async () => {
        await reload();
        await press('F5');
        const toast = await waitForToast(win(), CERT_TOAST, 120);
        check('after Reload Window F5 asks again', !!toast, JSON.stringify(await toasts(win())));
        if (!toast || !linux) {
            if (toast) console.log('NOTE  Trust Certificate is not pressed here: on Windows it raises Windows\' own security prompt (a person answers it)');
            await clearToasts(win());
            await stopStarted();
            return;
        }
        // Never the machine's store: Trust Certificate only when VS Code (and so the terminal) has the run's own HOME
        const vsHome = home();
        check('VS Code runs with the isolated HOME', vsHome === a.env.HOME, `${vsHome}`);
        if (vsHome !== a.env.HOME) throw new Error(`VS Code's HOME is ${vsHome}, not the run's ${a.env.HOME}: Trust Certificate not pressed`);
        await toast.locator('.monaco-button', { hasText: 'Trust Certificate' }).click();
        const tab = win().locator('.terminal-tabs-entry, .tabs-list .monaco-list-row, .single-terminal-tab').filter({ hasText: 'HTTPS certificate' });
        const row = win().locator('.tabs-list .monaco-list-row').filter({ hasText: 'HTTPS certificate' }).first();
        const named = async () => await tab.locator('visible=true').count() > 0
            || /HTTPS certificate/.test(await win().locator('.panel .composite.title, .terminal-tab').allInnerTexts().then(t => t.join(' ')).catch(() => ''));
        // The terminal panel shown: the debug session F5 started can come after the click and put the Debug Console (or the app's own
        // terminal) in front of it; in a window just reloaded the terminal view had then never been drawn, no tab and no text (CI run
        // 51969580691, Linux, VS Code 1.151 with Microsoft's C# extension)
        const opened = await until(async () => {
            if (await named()) return true;
            await runCommand(win(), 'Terminal: Focus Terminal').catch(() => {});
            return named();
        }, 30);
        if (!opened) await screenshotFailure(win());
        check('Trust Certificate opens the "HTTPS certificate" terminal', opened);
        let text = '';
        // Ours in front (with several terminals the app's own one can take over): its row in the tabs list clicked while its output is missing
        const done = await until(async () => {
            if (/trusted by some clients|SSL_CERT_DIR|successfully trusted/.test(text = (await terminalText(win())).replace(/\n/g, ' '))) return true;
            if (await row.isVisible().catch(() => false)) await row.click({ timeout: 2000 }).catch(() => {});
            else if (!await named()) await runCommand(win(), 'Terminal: Focus Terminal').catch(() => {});
            return false;
        }, 90);
        console.log(`      terminal: ${text.replace(/\s+/g, ' ').slice(0, 900)}`);
        check('it runs dotnet dev-certs https --trust', /dotnet dev-certs https --trust/.test(text), text.slice(0, 600));
        check('its output explains what was done (OpenSSL trust, SSL_CERT_DIR, partial)', done, text.slice(-600));
        check('the certificate is now trusted partly (the isolated store)', certState(a.env) === 'Partial', certState(a.env));
        await stopStarted();
    });

    if (linux) await part('Linux: after trusting, F5 asks nothing; the command says partial', async () => {
        const before = checks(a.ws);
        await press('F5');
        const again = await until(async () => checks(a.ws) > before, 60);
        if (!again) await screenshotFailure(win());
        check('F5 checks again after Trust Certificate', again, `${checks(a.ws)} checks; session ${await toolbar().isVisible().catch(() => false)}; ${JSON.stringify(await toasts(win()))}`);
        check('it logs the partial trust', logLines(a.ws, /HTTPS development certificate: partial/).length === 1, JSON.stringify(logLines(a.ws, /HTTPS development certificate/)));
        check('and asks nothing', await noCertToast(15), JSON.stringify(await toasts(win())));
        await until(async () => await toolbar().isVisible().catch(() => false), 120);
        await stopStarted();
        await runCommand(win(), '.NET: Trust HTTPS Development Certificate');
        const toast = await waitForToast(win(), /HTTPS development certificate is trusted/, 30);
        const text = toast ? (await toast.innerText()).replace(/\s+/g, ' ') : JSON.stringify(await toasts(win()));
        check('Trust HTTPS Development Certificate says it is trusted by some stores only (partial)', /trusted by some stores only \(partial\)/.test(text), text);
        check('with the Linux sentence', /Trusting is only partial on Linux/.test(text), text);
        await clearToasts(win());
    });
});

// Don't Ask Again
const b = workspace('https');
await withVsCode(b, {}, async ({ win, press, stop, stopStarted, noCertToast, reload, until, home }) => {
    await part('Don\'t Ask Again is kept across Reload Window', async () => {
        await press('F5');
        const toast = await waitForToast(win(), CERT_TOAST, 120);
        check('F5 asks', !!toast, JSON.stringify(await toasts(win())));
        if (!toast) { await stopStarted(); return; }
        await toast.locator('.monaco-button', { hasText: 'Don\'t Ask Again' }).click();
        await stopStarted();
        await reload();
        await press('F5');
        check('after Reload Window F5 asks nothing', await noCertToast(30), JSON.stringify(await toasts(win())));
        check('and does not check', checks(b.ws) === 1, `${checks(b.ws)} checks`);
        await stopStarted();
    });
    if (linux) await part('Don\'t Ask Again: the Trust command still works', async () => {
        if (home() !== b.env.HOME) throw new Error(`VS Code's HOME is ${home()}, not the run's ${b.env.HOME}: the Trust command not run`);
        await runCommand(win(), '.NET: Trust HTTPS Development Certificate');
        let text = '';
        const ran = await until(async () => /dotnet dev-certs https --trust/.test(text = (await terminalText(win())).replace(/\n/g, ' ')), 30);
        check('Trust HTTPS Development Certificate runs dotnet dev-certs https --trust in a terminal', ran, text.slice(0, 600));
        await until(async () => certState(b.env) === 'Partial', 60);
        check('the certificate is trusted partly afterwards', certState(b.env) === 'Partial', certState(b.env));
    });
    else console.log('NOTE  Windows: the Trust command after Don\'t Ask Again is not run (it raises Windows\' own security prompt)');
});

// The setting off, then the http profile
const c = workspace('https', { 'shinobi.debug.checkDevCertificate': false });
await withVsCode(c, {}, async ({ win, tree, press, stop, stopStarted, noCertToast, status, until, toolbar }) => {
    await part('checkDevCertificate off: F5 and Ctrl+F5 check nothing', async () => {
        check('the startup project is "Shop.Web: https"', await until(async () => await status() === 'Shop.Web: https', 30), await status());
        await press('F5');
        check('F5 asks nothing', await noCertToast(30), JSON.stringify(await toasts(win())));
        await until(async () => await toolbar().isVisible().catch(() => false), 120);
        await stopStarted();
        await press('Control+F5');
        check('Ctrl+F5 asks nothing', await noCertToast(20), JSON.stringify(await toasts(win())));
        await stopStarted();
        check('nothing was checked', checks(c.ws) === 0, `${checks(c.ws)} checks`);
    });
    await part('the http profile checks nothing; https does', async () => {
        writeFileSync(join(c.ws.folder, '.vscode/settings.json'), JSON.stringify({ 'shinobi.debug.checkDevCertificate': true }, null, 2));
        await expandPath(win(), tree(), ['Contoso', 'src']);
        await contextMenu(win(), tree(), 'Shop.Web', ['Set Launch Profile...']);
        await pickQuick(win(), /^http(\s|$)/);
        check('the startup project is "Shop.Web: http"', await until(async () => await status() === 'Shop.Web: http', 20), await status());
        await press('F5');
        check('F5 on http asks nothing', await noCertToast(30), JSON.stringify(await toasts(win())));
        await until(async () => await toolbar().isVisible().catch(() => false), 120);
        await stopStarted();
        await press('Control+F5');
        check('Ctrl+F5 on http asks nothing', await noCertToast(20), JSON.stringify(await toasts(win())));
        await stopStarted();
        check('nothing was checked', checks(c.ws) === 0, `${checks(c.ws)} checks`);
        await contextMenu(win(), tree(), 'Shop.Web', ['Set Launch Profile...']);
        await pickQuick(win(), /^https/);
        check('the startup project is "Shop.Web: https"', await until(async () => await status() === 'Shop.Web: https', 20), await status());
        await press('F5');
        check('back on https with the setting on, F5 asks', !!await waitForToast(win(), CERT_TOAST, 120), JSON.stringify(await toasts(win())));
        await clearToasts(win());
        await stopStarted();
    });
});

// Linux: a dev-certs that does not answer does not hold up the start
if (linux) {
    const e = workspace('https');
    const realDotnet = realpathSync(execFileSync('which', ['dotnet'], { encoding: 'utf8' }).trim());
    const marks = join(e.ws.work, 'dev-certs');
    writeFileSync(join(e.bin, 'dotnet'), `#!/bin/sh\nif [ "$1" = dev-certs ]; then date +%s%N > "${marks}.started"; sleep 100; date +%s%N > "${marks}.ended"; exit 1; fi\nexec "${realDotnet}" "$@"\n`);
    chmodSync(join(e.bin, 'dotnet'), 0o755);
    await withVsCode(e, {}, async ({ win, press, stop, stopStarted, noCertToast, until, toolbar }) => {
        await part('a dev-certs that hangs does not delay the start', async () => {
            await press('F5');
            check('the check started', await until(async () => existsSync(`${marks}.started`), 60));
            const started = await until(async () => await toolbar().isVisible().catch(() => false), 90);
            check('the debug session starts while dotnet dev-certs has not answered', started && !existsSync(`${marks}.ended`), `session ${started}, ended ${existsSync(`${marks}.ended`)}`);
            check('nothing is shown meanwhile', await noCertToast(5), JSON.stringify(await toasts(win())));
            await stop();
        });
    });
}

// dotnet missing from VS Code's PATH: the folders that hold it are left out (Linux: replaced by a folder of links to everything else in it)
{
    const f = workspace('https');
    const noDotnet = join(f.ws.work, 'no-dotnet');
    const dirs = [];
    const seen = new Set();
    for (const dir of process.env.PATH.split(delimiter).filter(Boolean)) {
        const real = (() => { try { return realpathSync(dir); } catch { return undefined; } })();
        if (!real || seen.has(real)) continue;
        seen.add(real);
        if (!['dotnet', 'dotnet.exe'].some(name => existsSync(join(real, name)))) { dirs.push(dir); continue; }
        if (windows) continue;
        const copy = join(noDotnet, String(dirs.length));
        mkdirSync(copy, { recursive: true });
        for (const name of readdirSync(real).filter(n => n !== 'dotnet')) symlinkSync(join(real, name), join(copy, name));
        dirs.push(copy);
    }
    const path = [f.bin, ...dirs].join(delimiter);
    const found = spawnSync(windows ? 'where' : 'which', ['dotnet'], { env: { ...process.env, PATH: path }, encoding: 'utf8' });
    check('dotnet is not on the PATH given to VS Code', found.status !== 0, found.stdout);
    await withVsCode(f, { csharp: false, env: { PATH: path, ...(windows ? { Path: path } : {}) } }, async ({ win, press, stop, stopStarted, noCertToast, status, until }) => {
        await part('dotnet missing: nothing about the certificate', async () => {
            check('the startup project is "Shop.Web: https"', await until(async () => await status() === 'Shop.Web: https', 30), await status());
            await press('Control+F5');
            check('the check ran and failed quietly', await until(async () => logLines(f.ws, /Checking the HTTPS development certificate failed/).length > 0, 30),
                JSON.stringify(logLines(f.ws, /HTTPS|DevCert/)));
            check('Ctrl+F5 shows nothing about the certificate', await noCertToast(10) && !(await toasts(win())).some(t => /dev-certs|certificate/i.test(t)), JSON.stringify(await toasts(win())));
            await stop();
        });
    });
}
