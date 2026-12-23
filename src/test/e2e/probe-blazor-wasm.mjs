// Probe (roadmap 1.7 item 2): does the C# extension's `blazorwasm` debug type stop at client breakpoints with a Chromium browser that is
// not Chrome or Edge (Brave here), through the JavaScript debugger's `runtimeExecutable`?
//   EXT=ms|open-vsx  APP=wasm|web  BLZ_SRC=/tmp/blz/src  MS_EXT=/tmp/blz/ext-ms  BROWSER=/usr/bin/brave
// APP=wasm: a `dotnet new blazorwasm` app (WasmApp), standalone. APP=web: `dotnet new blazor -int WebAssembly` (WebApp + WebApp.Client),
// `hosted: true` with the server's dll. Both apps have Greeter.cs (Next) called from Counter.razor's IncrementCount (built beforehand).
// The browser listens on CDP port 9333 (browserConfig.port), where the probe clicks the counter's button.
import { chromium } from 'playwright-core';
import { cpSync, existsSync, mkdirSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdtempSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { launch, check, runCommand, tempRoot } from './lib.mjs';
import { checkEventually } from './expect.mjs';

const ext = process.env.EXT ?? 'ms';
const appKind = process.env.APP ?? 'wasm';
const src = process.env.BLZ_SRC ?? '/tmp/blz/src';
const browser = process.env.BROWSER ?? '/usr/bin/brave';

const work = mkdtempSync(join(tempRoot, 'blz-probe-'));
const folder = join(work, appKind === 'wasm' ? 'WasmApp' : 'WebApp');
cpSync(join(src, appKind === 'wasm' ? 'WasmApp' : 'WebApp'), folder, { recursive: true });
mkdirSync(join(work, 'extensions'), { recursive: true });
const link = (root, prefix) => {
    const found = readdirSync(root).filter(n => n.startsWith(prefix)).sort().pop();
    if (!found) throw new Error(`no ${prefix} in ${root}`);
    symlinkSync(join(root, found), join(work, 'extensions', found));
    console.log(`extension: ${found}`);
};
if (ext === 'ms') {
    const root = process.env.MS_EXT ?? '/tmp/blz/ext-ms';
    link(root, 'ms-dotnettools.csharp-');
    link(root, 'ms-dotnettools.vscode-dotnet-runtime-');
} else {
    link(join(homedir(), '.vscode-oss/extensions'), 'muhammad-sammy.csharp-');
    link(join(homedir(), '.vscode-oss/extensions'), 'ms-dotnettools.vscode-dotnet-runtime-');
}

// port: the legacy path (useVSDbg false) would talk to the browser through a pipe; with vsdbg the C# extension sets its own
const browserConfig = { runtimeExecutable: browser, userDataDir: join(work, 'browser-profile'), port: 9333 };
const config = appKind === 'wasm'
    ? { type: 'blazorwasm', request: 'launch', name: 'Blazor WASM', cwd: '${workspaceFolder}', browser: 'chrome', browserConfig }
    : {
        type: 'blazorwasm', request: 'launch', name: 'Blazor Web App', hosted: true, browser: 'chrome', browserConfig,
        program: '${workspaceFolder}/WebApp/bin/Debug/net10.0/WebApp.dll', cwd: '${workspaceFolder}/WebApp',
    };
mkdirSync(join(folder, '.vscode'), { recursive: true });
writeFileSync(join(folder, '.vscode/launch.json'), JSON.stringify({ version: '0.2.0', configurations: [config] }, null, 2));
writeFileSync(join(folder, '.vscode/settings.json'), JSON.stringify({ 'debug.internalConsoleOptions': 'neverOpen', ...(process.env.USE_VSDBG && { 'csharp.wasm.debug.useVSDbg': process.env.USE_VSDBG === 'true' }) }, null, 2));
console.log(`workspace ${folder}\n${JSON.stringify(config)}`);

const { app, win } = await launch({ work, folder }, { args: ['--password-store=basic'] });
let cdp;
const waitFor = async (condition, seconds) => {
    for (let i = 0; i < seconds * 2; i++) {
        if (await condition()) return true;
        await win.waitForTimeout(500);
    }
    return false;
};
const openFile = async (path, line) => {
    await win.keyboard.press('Control+p');
    await win.keyboard.type(path);
    await win.waitForTimeout(1500);
    await win.keyboard.press('Enter');
    await win.waitForTimeout(2000);
    await win.keyboard.press('Control+g');
    await win.keyboard.type(String(line));
    await win.keyboard.press('Enter');
    await win.waitForTimeout(500);
};
const editor = () => win.locator('.editor-group-container.active .monaco-editor').first();
const glyphs = () => editor().locator('.glyph-margin-widgets [class*="codicon-debug-breakpoint"]').count();
const setBreakpoint = async (path, line) => {
    await openFile(path, line);
    const before = await glyphs();
    await editor().locator('.view-lines').first().focus().catch(() => {});
    await win.keyboard.press('F9');
    return waitFor(async () => await glyphs() > before, 5);
};
const continueButton = win.locator('.debug-toolbar .codicon-debug-continue');
const paused = async () => {
    const isPaused = await continueButton.isVisible().catch(() => false);
    const line = Number((await win.locator('.statusbar').innerText().catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0);
    const tab = (await win.locator('.tabs-container .tab.active').innerText().catch(() => '')).trim();
    const marked = await win.locator('.monaco-editor .debug-top-stack-frame-line').count() + await win.locator('.monaco-editor .codicon-debug-stackframe').count();
    const stack = (await win.locator('.debug-call-stack .monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
    return { isPaused, marked, tab, line, stack: stack.slice(0, 8) };
};
const waitPaused = async (label, file, line, seconds) => {
    let state;
    const ok = await waitFor(async () => { state = await paused(); return state.isPaused && state.marked > 0 && state.tab.includes(file) && state.line === line; }, seconds);
    console.log(`      ${label}: ${JSON.stringify(state)}`);
    if (!ok) await win.screenshot({ path: `/tmp/blz/fail-${ext}-${appKind}-${Date.now()}.png` }).catch(() => {});
    check(`${label}: stops in ${file} at line ${line}`, ok, JSON.stringify(state));
    return ok;
};
const sessions = async () => (await win.locator('.debug-call-stack .monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());

try {
    await win.waitForTimeout(5000); // deliberate: the probe lets the C# extension load the projects before it sets breakpoints (input, not a check)
    const clientDir = appKind === 'wasm' ? '' : 'WebApp.Client/';
    check('breakpoint in Counter.razor @code', await setBreakpoint(`${clientDir}Pages/Counter.razor`, appKind === 'wasm' ? 16 : 17));
    check('breakpoint in Greeter.cs', await setBreakpoint(`${clientDir}Greeter.cs`, 7));
    if (appKind === 'web') check('breakpoint in the server\'s Program.cs', await setBreakpoint('WebApp/Program.cs', 10));
    // Run and Debug view, for the call stack
    await runCommand(win, 'View: Show Run and Debug');
    await runCommand(win, 'Debug: Start Debugging');
    if (appKind === 'web') {
        if (await waitPaused('server', 'Program.cs', 10, 240)) await win.keyboard.press('F5');
    }
    // The browser: the JavaScript debugger starts it with --remote-debugging-port (a port of its own choice) and our profile folder
    let cdpPort;
    const up = await waitFor(async () => {
        const ps = execSync('ps -eo args').toString().split('\n').find(l => l.includes(join(work, 'browser-profile')) && /--remote-debugging-port=\d+/.test(l));
        cdpPort = ps?.match(/--remote-debugging-port=(\d+)/)?.[1];
        return !!cdpPort && await fetch(`http://127.0.0.1:${cdpPort}/json/version`).then(r => r.ok, () => false);
    }, 240);
    console.log(`      browser CDP port ${cdpPort}`);
    check('the browser started with the CDP port', up, JSON.stringify(await paused()));
    if (!up) throw new Error('no browser');
    cdp = await chromium.connectOverCDP(`http://127.0.0.1:${cdpPort}`);
    let page;
    await waitFor(async () => { page = cdp.contexts().flatMap(c => c.pages()).find(p => /localhost/.test(p.url())); return !!page; }, 60);
    if (!page) await win.screenshot({ path: `/tmp/blz/fail-${ext}-${appKind}-${Date.now()}.png` }).catch(() => {});
    check('a page of the app is open', !!page, cdp.contexts().flatMap(c => c.pages()).map(p => p.url()).join(', '));
    console.log(`      page ${page?.url()}; sessions ${JSON.stringify(await sessions())}`);
    // Wait for Blazor to have rendered, then the Counter link (client-side routing)
    await page.getByRole('link', { name: 'Counter' }).click({ timeout: 120000 });
    await page.getByRole('button', { name: 'Click me' }).waitFor({ timeout: 60000 });
    // The client's debugger needs a moment to load the app's symbols and bind the breakpoints
    await win.waitForTimeout(8000);
    console.log(`      sessions ${JSON.stringify(await sessions())}`);
    void page.getByRole('button', { name: 'Click me' }).click({ noWaitAfter: true, timeout: 10000 }).catch(e => console.log(`      click: ${e.message.split('\n')[0]}`));
    if (await waitPaused('client .razor', 'Counter.razor', appKind === 'wasm' ? 16 : 17, 60)) {
        await win.keyboard.press('F5');
        if (await waitPaused('client .cs', 'Greeter.cs', 7, 30)) await win.keyboard.press('F5');
    }
    const { value: count } = await checkEventually('the click went through after Continue',
        () => page.locator('[role=status]').innerText({ timeout: 10000 }).catch(e => e.message), count => /Current count: 1/.test(count), { timeout: 15000 });
    console.log(`      page says: ${count}`);
    // Which browser ran: the process with our profile dir
    // (Chromium overwrites its /proc/<pid>/environ with its process title: the display is told by the X server's windows instead)
    const ps = execSync(`ps -eo pid,args | grep -F -- "--user-data-dir=${join(work, 'browser-profile')}" | grep -v -e grep -e -type= | head -1 || true`).toString().trim();
    console.log(`      browser: ${ps.slice(0, 160)}`);
    const pid = ps.split(/\s+/)[0];
    if (pid) {
        const windows = display => execSync(`DISPLAY=${display} xdotool search --pid ${pid} 2>/dev/null | wc -l || true`).toString().trim();
        console.log(`      browser windows on ${process.env.DISPLAY}: ${windows(process.env.DISPLAY)}, on :0: ${windows(':0')}`);
    }
} finally {
    await cdp?.close().catch(() => {});
    await runCommand(win, 'Debug: Stop').catch(() => {});
    await win.waitForTimeout(3000);
    await app.close().catch(() => {});
    // whatever of ours is left (the app, the browser)
    try { execSync(`pkill -f "${work}" || true`); } catch { /* none */ }
}
