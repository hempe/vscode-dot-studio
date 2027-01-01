// Helpers of package P8 (chapter 7, run and debug, and its side tours): the browser stand-in, the startup project's status bar item,
// ports, the Debug Console. Through ctx only (no lib.mjs, no Playwright at the top level: list-ids.mjs imports the chapters under Vitest).
import { execSync, spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { appFrameworkMajor } from '../../frameworks.mjs';
import { watchCrashes132 } from '../../lib/sdk.mjs';

/**
 * The folder of the browser stand-in, first in PATH of the VS Code a chapter starts (launch.env): an `xdg-open` that records the URL
 * it gets in `opened.log` and opens nothing (no browser in the run's display, no keyring), as the old checks had it. Per run process, so
 * two runs on the machine never share the log. Made by `browserStandIn()` before anything could open a browser (VS Code looks the
 * command up when it runs it). Linux only: Windows opens URLs through the shell.
 */
export const BROWSER_BIN = join(tmpdir(), `shinobi-chain-browser-${process.pid}`);
export const OPENED_LOG = join(BROWSER_BIN, 'opened.log');
export function browserStandIn() {
    mkdirSync(BROWSER_BIN, { recursive: true });
    const script = join(BROWSER_BIN, 'xdg-open');
    if (!existsSync(script)) {
        writeFileSync(script, `#!/bin/sh\necho "$@" >> '${OPENED_LOG}'\nexit 0\n`);
        chmodSync(script, 0o755);
    }
    return script;
}
/** What the stand-in was asked to open so far */
export const openedUrls = ctx => [OPENED_LOG, ...(ctx ? [join(ctx.ws.work, 'opened-urls.log')] : [])]
    .map(log => existsSync(log) ? readFileSync(log, 'utf8') : '').join('\n');
// (launch() of lib.mjs puts its own catch-all stand-in first on Linux, which writes to <work>/opened-urls.log: both are read)
/** launch.env of a chapter with the stand-in: PATH (with `first` before it, e.g. an SDK), BROWSER, no session bus (no keyring) */
export function browserEnv(first = []) {
    return {
        PATH: [...first, BROWSER_BIN, process.env.PATH ?? ''].join(delimiter),
        BROWSER: join(BROWSER_BIN, 'xdg-open'),
        DBUS_SESSION_BUS_ADDRESS: 'disabled:',
    };
}

/** The startup project's item in the status bar and its text */
export const startupItem = ctx => ctx.win.locator('.statusbar-item[id$="shinobi.startupProject"]');
export const startupText = async ctx => (await startupItem(ctx).innerText({ timeout: 2000 }).catch(() => '')).replace(/\s+/g, ' ').trim();

/** Whether nothing listens on the port (a listener of our own on it succeeds) */
export const portFree = port => new Promise(resolve => {
    const server = createServer().once('error', () => resolve(false)).once('listening', () => server.close(() => resolve(true)));
    server.listen(port, 'localhost');
});
/** A port nothing listens on */
export const freePort = () => new Promise(resolve => {
    const server = createServer().listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
});
/** Whether the URL answers at all */
export const answers = url => fetch(url, { signal: AbortSignal.timeout(3000) }).then(r => r.status > 0, () => false);
export const alive = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

/** The process listening on the port (Linux, `ss`), undefined without one */
export function listenerOf(port) {
    if (process.platform !== 'linux') return undefined;
    const pid = execSync(`ss -ltnpH 'sport = :${port}' || true`, { encoding: 'utf8' }).match(/pid=(\d+)/)?.[1];
    return pid ? Number(pid) : undefined;
}
/** An app a failed step left behind on the port, ended when it runs from below `folder` (Linux) */
export function killListener(port, folder) {
    const pid = listenerOf(port);
    if (!pid) return;
    const cwd = (() => { try { return execSync(`readlink /proc/${pid}/cwd || true`, { encoding: 'utf8' }).trim(); } catch { return ''; } })();
    if (cwd.startsWith(folder)) try { process.kill(pid); } catch { /* gone */ }
}

/**
 * The Debug Console's text (shown with Ctrl+Shift+Y when it is not). It draws only the rows in view, and Microsoft's debugger writes a
 * "Loaded ..." line per assembly: a line is looked for with the console's filter, which keeps the matching rows only.
 */
export async function debugConsoleText(ctx, filter = '') {
    const { win } = ctx;
    if (!await win.locator('.repl').isVisible().catch(() => false)) await win.keyboard.press('Control+Shift+y');
    await win.locator('.repl').waitFor({ timeout: 5000 }).catch(() => {});
    const input = win.locator('.panel .viewpane-filter input').first();
    if (await input.isVisible().catch(() => false) && await input.inputValue().catch(() => '') !== filter) {
        await input.fill(filter);
        // the list follows the filter: wait until every row shown has it (or there is none)
        await ctx.waitFor(async () => (await win.locator('.repl .monaco-list-row').allInnerTexts().catch(() => [])).every(row => !filter || row.includes(filter)), 3, 200);
    }
    return (await win.locator('.repl .monaco-list-row').allInnerTexts().catch(() => [])).join('\n');
}

/** The debug toolbar shows (a session runs) */
export const debugging = ctx => ctx.win.locator('.debug-toolbar').isVisible().catch(() => false);
/** Ends every debug session with the toolbar's Stop (Shift+F5 when it has none) until no toolbar is left */
export async function stopDebugging(ctx, seconds = 30) {
    for (let i = 0; i < 4 && await debugging(ctx); i++) {
        const stop = ctx.win.locator('.debug-toolbar .codicon-debug-stop, .debug-toolbar .codicon-debug-disconnect').first();
        if (await stop.isVisible().catch(() => false)) await stop.click().catch(() => {}); else await ctx.win.keyboard.press('Shift+F5');
        await ctx.waitFor(async () => !await debugging(ctx), seconds / 2, 250);
    }
    return !await debugging(ctx);
}

/** The SDK chapter 7 puts first (CHAIN_DOTNET_ROOT: Microsoft's, #132), or undefined for the machine's */
export const chainSdk = () => process.env.CHAIN_DOTNET_ROOT || undefined;
/**
 * A step's knownIssue for a step that runs the app under dotnet watch (#132): only where the SDK in use (chainSdk(), else the PATH's
 * dotnet) is a source-built SDK 11 and the app targets an older .NET (lib/sdk.mjs); with Microsoft's SDK the step counts for real
 */
export const WATCH_SOURCE_BUILT = {
    on: ['linux', 'windows', 'macos'], issue: 132,
    why: 'dotnet watch of a source-built .NET SDK 11 ends a net10.0 app at its start (Microsoft\'s SDK does not)',
    when: () => watchCrashes132(appFrameworkMajor(), { root: chainSdk() }),
};
/** The environment of a program started outside VS Code: never on the desktop (no DISPLAY, no browser, no session bus), with the chapter's SDK */
export function outsideEnv(extra = {}) {
    const env = { ...process.env, BROWSER: 'true', DOTNET_WATCH_SUPPRESS_LAUNCH_BROWSER: '1', DBUS_SESSION_BUS_ADDRESS: 'disabled:', MSBUILDDISABLENODEREUSE: '1' };
    delete env.DISPLAY;
    delete env.WAYLAND_DISPLAY;
    const sdk = chainSdk();
    if (sdk) Object.assign(env, { DOTNET_ROOT: sdk, PATH: `${sdk}${delimiter}${env.PATH}` });
    return { ...env, ...extra };
}
/** Runs a command to its end (outsideEnv): { code, out } */
export function runOutside(command, args, { cwd, env = {}, seconds = 300 } = {}) {
    return new Promise(resolve => {
        const child = spawn(command, args, { cwd, env: outsideEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { out += d; });
        const timer = setTimeout(() => { child.kill('SIGKILL'); out += `\n(killed after ${seconds} s)`; }, seconds * 1000);
        child.on('error', error => { clearTimeout(timer); resolve({ code: -1, out: `${out}${error.message}` }); });
        child.on('close', code => { clearTimeout(timer); resolve({ code, out }); });
    });
}
/** Programs a step started (startProgram), ended by stopPrograms (also when the run process exits) */
const programs = new Set();
export function startProgram(file, args, { cwd, env = {} } = {}) {
    const windows = process.platform === 'win32';
    const child = spawn(file, args, { cwd, env: outsideEnv(env), stdio: 'ignore', detached: !windows });
    child.on('error', () => { /* the step's own checks say what is missing */ });
    programs.add(child);
    return child;
}
export function stopPrograms() {
    for (const child of programs) {
        if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' }).on('error', () => {});
        else try { process.kill(-child.pid); } catch { try { child.kill(); } catch { /* gone */ } }
    }
    programs.clear();
}
process.once('exit', stopPrograms);
