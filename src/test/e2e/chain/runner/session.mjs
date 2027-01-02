// One VS Code for the whole run (launch() of lib.mjs), restarted only after a hang or a crash; the guarded window a step drives; the
// reset of the window after a failed step (dialogs, debugging, processes the step started, editors). run.mjs starts lib.mjs's watchdog
// without the hang limit before the first launch(): it would end the whole run at a hung call, the runner restarts instead.
import { cpSync, existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as L from '../../lib.mjs';
import { extensionWithoutRefactorings } from '../../lib-refactor.mjs';
import { emulateLinuxWindow, fitWindow, LINUX_SIDEBAR_WIDTH, sidebarWidth, sizeWindow } from './capture.mjs';
import { descendantsOf, kill, processTable, strangersBelow, toKill } from './processes.mjs';
import { ownHomeEnv } from './fixtures.mjs';
import { instrumentPlaywright } from './timing.mjs';

/**
 * The profile of every chain run (capture.sh's settings): the tested state and the photographed state are the same. THEME picks the
 * colour theme (default Default Dark Modern). The chapter's own launch.userSettings and a checkpoint's settings come on top.
 */
export const chainProfile = (env = process.env) => ({
    'workbench.colorTheme': env.THEME || 'Default Dark Modern',
    'workbench.tips.enabled': false,
    'git.enabled': false,
    'editor.minimap.enabled': false,
    'editor.cursorBlinking': 'solid',
    'terminal.integrated.cursorBlinking': false,
    'window.title': '${rootName}',
    'window.restoreWindows': 'none',
    'testing.automaticallyOpenTestResults': 'neverOpen',
    'telemetry.telemetryLevel': 'off',
    'update.mode': 'none',
    'extensions.autoCheckUpdates': false,
    'extensions.autoUpdate': false,
});

const firstLine = error => String(error?.message ?? error).split('\n')[0];
const within = (promise, ms, fallback) => Promise.race([Promise.resolve(promise).catch(() => fallback), new Promise(resolve => setTimeout(() => resolve(fallback), ms))]);

/** A view of a Playwright object that refuses every use once `state.revoked` is set: a step past its budget keeps running in the
 *  background (a promise cannot be cancelled), and must not click into the steps after it */
export function guard(target, state) {
    return new Proxy(target, {
        get(t, key) {
            if (state.revoked) throw new Error(`step ${state.step} is over: it ran out of its budget or the window was reset`);
            const value = Reflect.get(t, key, t);
            return typeof value === 'function' ? value.bind(t) : value;
        },
    });
}

/** launch.offline: the window's network off, every host name but localhost resolves to nothing (check-tree-icons.mjs's switch) */
export const OFFLINE_ARG = '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1';

/** launch.executable: a path, or env:<NAME> (the path in that variable: CI downloads VSCodium and names it); undefined without one */
export function resolveExecutable(executable, env = process.env) {
    if (!executable) return undefined;
    const m = /^env:(.+)$/.exec(executable);
    const path = m ? env[m[1]] : executable;
    if (!path) throw new Error(`launch.executable ${executable}: ${m[1]} is not set (mark the side tour with needs: ['env:${m[1]}'])`);
    if (!existsSync(path)) throw new Error(`launch.executable ${executable}: no file ${path}`);
    return path;
}

export class Session {
    /**
     * ws: { work, folder } (the workspace copy, a git repository); launchOptions: launch()'s (MSBUILDDISABLENODEREUSE=1 is added);
     * capture: { vsix } for a capture run: the extension installed from the .vsix (no Extension Development Host in the title), the
     * window at 0,0 and 1600x1000, the side bar 423 px wide
     */
    constructor(ws, launchOptions = {}, { capture, vsix } = {}) {
        this.ws = ws;
        this.launchOptions = launchOptions;
        this.capture = capture;
        // launch.vsix: true → the build under test packed once per run (run.mjs gives the function)
        this.packVsix = vsix;
        this.app = undefined;
        this.win = undefined;
        this.closed = true;
    }

    get settingsFile() { return join(this.ws.work, 'profile', 'User', 'settings.json'); }

    /** Starts VS Code on the workspace; `userSettings`: the settings of the checkpoint (on a restart) */
    async start(userSettings = {}) {
        const options = this.launchOptions;
        // MSBuild nodes that outlive a build keep files in obj open: on Windows the reset's git clean could not delete them
        // (ownHome: a home folder of the run's own, fixtures.mjs: the user's NuGet.Config is never read)
        const env = { ...(options.ownHome ? ownHomeEnv(this.ws) : {}), ...(options.env ?? {}), MSBUILDDISABLENODEREUSE: '1' };
        const installed = join(this.ws.work, 'extensions', '.shinobi-from-vsix');
        if (this.capture && !existsSync(installed)) {
            // the C# extension linked first: VS Code registers the folder's extensions once (at the install) and drops a link made after
            // that (lib.mjs linkCSharp), so a link made by launch() after the install never loaded C# in a capture run
            const csharp = options.csharp ?? true;
            if (csharp) L.linkCSharp(this.ws, csharp, { microsoftOnly: options.microsoftOnly });
            await L.installExtension(this.ws, this.capture.vsix);
            writeFileSync(installed, this.capture.vsix);
        }
        // locale: VS Code in another display language (the language tours, S-chinese, S-german...): the language pack installed into the
        // run's extensions folder and VS Code started once to register it (lib/language.mjs), the first time only; every start then gets
        // --locale
        if (options.locale) await this.setUpLocale(options);
        // install: extensions from the gallery in the run's extensions folder (chapter 11's third-party colour theme), the first time only
        if (options.install?.length) await this.setUpExtensions(options);
        // executable: another editor (VSCodium) instead of CODE_EXECUTABLE / Code - OSS
        const executable = resolveExecutable(options.executable);
        // vsix: the extension installed from a .vsix as a user installs it (not the development copy), once per workspace copy
        if (options.vsix && !this.capture) await this.setUpVsix(options, executable);
        const { ownHome, locale, install, vsix, noFolder, offline, executable: named, extensionCopy, ...launchOptions } = options;
        void ownHome; void install; void named;
        const { app, win } = await L.launch(noFolder ? { ...this.ws, folder: null } : this.ws, {
            ...launchOptions, userSettings: { ...chainProfile(), ...(options.userSettings ?? {}), ...userSettings }, env,
            ...(executable ? { executable } : {}),
            // no OS keyring on CI's Linux runner (no desktop's secret service): without this VS Code's "An OS keyring couldn't be
            // identified" dialog covered the Publish tab at the first secret (8.17, run 51665817193); the refactoring checks do the same
            args: ['--password-store=basic', ...(options.args ?? []), ...(locale ? [`--locale=${locale}`] : []), ...(offline ? [OFFLINE_ARG] : [])],
            // a capture run as capture.sh: with the C# extension (its CodeLens and no hint that one is missing)
            ...(this.capture ? { extensionPath: null, csharp: options.csharp ?? true } : {}),
            ...(vsix ? { extensionPath: null } : {}),
            // extensionCopy: the extension from a changed copy of the repository (without-refactorings: its refactoring assemblies renamed)
            ...(extensionCopy ? { extensionPath: this.extensionCopy(extensionCopy) } : {}),
        });
        this.app = app;
        this.win = win;
        this.closed = false;
        // fixed pauses and locator waits measured by caller (runner/timing.mjs), once per run
        instrumentPlaywright(win);
        this.pid = app.process()?.pid;
        app.once('close', () => { this.closed = true; });
        win.once('crash', () => { this.closed = true; });
        if (!this.capture && process.platform === 'darwin') {
            // the same layout as Linux's 1600x1000 Xvfb screen (fitWindow); what macOS allows is said, it does not fail the start
            // (no maximize: on a small screen that only gives the size the window already has)
            const fit = await fitWindow(app, win, { modes: ['bounds', 'content'] }).catch(error => ({ ok: false, said: [String(error)] }));
            if (!fit.ok) {
                // the runner's screen is lower: the page laid out as Linux's window all the same (emulateLinuxWindow)
                const emulated = await emulateLinuxWindow(win).catch(error => ({ ok: false, size: String(error) }));
                console.log(`NOTE  the window is ${fit.size?.width}x${fit.size?.height}, not 1600x1000 (screen ${fit.screen?.width}x${fit.screen?.height}): ${fit.said.join('; ')}; ${emulated.ok ? 'the page is laid out at 1440x900 as on Linux (emulated)' : `emulating 1440x900 failed: ${JSON.stringify(emulated.size)}`}`);
            }
            // the side bar as wide as on Linux (the profile keeps the width of the window's first, narrower size)
            const sideBar = win.locator('.part.sidebar');
            if (await sideBar.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)
                && ((await sideBar.boundingBox())?.width ?? LINUX_SIDEBAR_WIDTH) < LINUX_SIDEBAR_WIDTH - 1) {
                await sidebarWidth(win, LINUX_SIDEBAR_WIDTH).catch(error => console.log(`NOTE  the side bar stays narrower than ${LINUX_SIDEBAR_WIDTH} px: ${String(error).split('\n')[0]}`));
            }
        }
        if (this.capture) {
            await sizeWindow(app, win);
            await L.openSolutionExplorer(win);
            await sidebarWidth(win);
        }
        return this;
    }

    /** launch.extensionCopy: the copy of the extension (lib-refactor.mjs's extensionWithoutRefactorings: directories linked, the server
     *  extension copied with Shinobi.Refactorings.dll renamed), made once per workspace copy in its work folder */
    extensionCopy(kind) {
        if (kind !== 'without-refactorings') throw new Error(`launch.extensionCopy ${kind}: unknown`);
        const copy = join(this.ws.work, 'extension');
        return existsSync(join(copy, 'package.json')) ? copy : extensionWithoutRefactorings(this.ws);
    }

    /** launch.vsix: the .vsix (true: the build under test, packed once per run) installed into the run's extensions folder, once per copy;
     *  the C# extension linked first (VS Code registers the folder's extensions at the first install and drops a link made later) */
    async setUpVsix(options, executable) {
        const marker = join(this.ws.work, 'extensions', '.shinobi-from-vsix');
        if (existsSync(marker)) return;
        const file = options.vsix === true ? this.packVsix?.() : options.vsix;
        if (!file) throw new Error('launch.vsix: true needs the run\'s packed .vsix (run.mjs)');
        if (options.csharp) L.linkCSharp(this.ws, options.csharp, { microsoftOnly: options.microsoftOnly });
        await L.installExtension(this.ws, file, executable ? { executable } : {});
        writeFileSync(marker, file);
    }

    /** The language pack of `options.locale` in the run's profile, once per workspace copy (a marker in its extensions folder) */
    async setUpLocale(options) {
        L.uiLanguage(options.locale); // throws for a code scripts/languages.js does not know
        const marker = join(this.ws.work, 'extensions', '.shinobi-locale');
        if (existsSync(marker)) return;
        await L.displayLanguage(this.ws, options.locale, { csharp: options.csharp ?? false });
        writeFileSync(marker, options.locale);
    }

    /** The extensions of `options.install` in the run's extensions folder, once per workspace copy (a marker each); the C# extension
     *  linked first: VS Code registers the folder's extensions at the first install and drops a link made later (lib.mjs linkCSharp) */
    async setUpExtensions(options) {
        if (options.csharp) L.linkCSharp(this.ws, options.csharp, { microsoftOnly: options.microsoftOnly });
        for (const id of options.install) {
            const marker = join(this.ws.work, 'extensions', `.shinobi-installed-${id}`);
            if (existsSync(marker)) continue;
            await L.installExtension(this.ws, id);
            writeFileSync(marker, id);
        }
    }

    /** The pids below VS Code now (the baseline of a step, for the reset) */
    processes() {
        return this.pid ? new Set(descendantsOf(processTable(), this.pid)) : new Set();
    }

    /** Kills what was started below VS Code since `before` (dotnet run, watch, test hosts, terminals' shells); returns "pid command" of each */
    killStartedSince(before) {
        if (!this.pid) return [];
        const table = processTable();
        sayStrangers(table, this.pid);
        const pids = toKill(table, this.pid, before);
        kill(pids, table);
        return pids.map(pid => `${pid} ${table.find(p => p.pid === pid)?.cmd.slice(0, 100) ?? ''}`);
    }

    /** Whether the window still answers within `ms` */
    async responsive(ms = 10000) {
        if (this.closed || !this.win) return false;
        return within(this.win.evaluate(() => 1).then(v => v === 1), ms, false);
    }

    /** A screenshot of the window; when the page does not answer (a hung renderer), Electron's own capture of the window from the
     *  main process (the last frame the compositor drew) */
    async screenshot(path) {
        if (!this.win || this.closed) return undefined;
        const page = await within(this.win.screenshot({ path, timeout: 15000 }).then(() => path), 20000, undefined);
        if (page) return page;
        const png = await within(this.app.evaluate(async ({ BrowserWindow }) => {
            const [window] = BrowserWindow.getAllWindows();
            return window ? (await window.webContents.capturePage()).toPNG().toString('base64') : undefined;
        }), 15000, undefined);
        if (!png) return undefined;
        writeFileSync(path, Buffer.from(png, 'base64'));
        return path;
    }

    /** Copies the window's logs (VS Code's and every extension's: the newest session folder) to `dest` */
    copyLogs(dest) {
        const logs = join(this.ws.work, 'profile', 'logs');
        try {
            const newest = readdirSync(logs).map(name => join(logs, name)).filter(p => statSync(p).isDirectory()).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
            if (newest) { cpSync(newest, dest, { recursive: true }); return dest; }
        } catch { /* no logs */ }
        return undefined;
    }

    /** The Solution Explorer's frame (opens the view) */
    async tree() {
        return L.openSolutionExplorer(this.win);
    }

    /**
     * The window back to a calm state before the workspace is reset: dialogs and quick picks closed, debugging stopped, every editor
     * closed without saving (VS Code would otherwise ask about, or later reload, files that git puts back)
     */
    async calm() {
        const win = this.win;
        const say = [];
        for (let i = 0; i < 3; i++) await win.keyboard.press('Escape').catch(() => {});
        // a dialog of the step is there already: looked for once, not waited for (L.modal(win, 1) made every reset 1 s longer)
        const dialog = await win.locator('.monaco-dialog-box').count().catch(() => 0) ? await L.modal(win, 1).catch(() => undefined) : undefined;
        if (dialog) {
            const cancel = dialog.buttons.find(b => /^(Cancel|Close|No|Don't Save|OK)$/.test(b)) ?? dialog.buttons.at(-1);
            say.push(`dialog "${dialog.text.slice(0, 80)}" answered ${cancel}`);
            if (cancel) await dialog.press(cancel).catch(() => {});
        }
        const toolbar = win.locator('.debug-toolbar');
        for (let i = 0; i < 5 && await toolbar.isVisible().catch(() => false); i++) {
            if (i === 0) say.push('debugging stopped');
            await L.runCommand(win, 'Debug: Stop').catch(() => {});
            await toolbar.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
        }
        if ((await win.locator('.tabs-container .tab, .modal-editor-part').count().catch(() => 0)) > 0) {
            // the Save question comes only for an editor with unsaved changes (L.modal(win, 2) every time made each reset 2 s longer)
            const dirty = await win.locator('.tabs-container .tab.dirty').count().catch(() => 1);
            await L.runCommand(win, 'View: Close All Editors').catch(() => {});
            const save = dirty ? await L.modal(win, 2).catch(() => undefined) : undefined;
            if (save) {
                say.push('unsaved editors closed without saving');
                await save.press(save.buttons.find(b => /Don't Save|Do not save/i.test(b)) ?? save.buttons.at(-1)).catch(() => {});
            }
        }
        await L.clearToasts(win).catch(() => {});
        return say;
    }

    /** Opens the files (paths in the workspace) with Quick Open */
    async reopen(editors) {
        for (const file of editors ?? []) {
            await L.openQuickInput(this.win, 'Control+p');
            await this.win.keyboard.type(file);
            await L.pickQuick(this.win, new RegExp(file.split('/').pop().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 15);
        }
    }

    /** Ends VS Code: close, and kill what is left of its tree (a hung window does not close) */
    async stop() {
        const pid = this.pid;
        const table = pid ? processTable() : [];
        if (pid) sayStrangers(table, pid);
        const tree = pid ? descendantsOf(table, pid) : [];
        if (this.app && !this.closed) await within(this.app.close(), 20000, undefined);
        kill([...tree, ...(pid ? [pid] : [])].filter(p => { try { process.kill(p, 0); return true; } catch { return false; } }), table);
        this.closed = true;
        this.app = undefined;
        this.win = undefined;
        this.pid = undefined;
    }
}

/** Says the old processes whose parent id is now that of a process below VS Code (processes.mjs isChildOf): they are not killed */
function sayStrangers(table, pid) {
    for (const p of strangersBelow(table, pid)) console.log(`NOTE  not killed: ${p.pid} ${p.cmd.slice(0, 120)} (its parent id ${p.ppid} is now another process's, below VS Code)`);
}

export { firstLine, within };
export const workspaceHasSolution = folder => existsSync(folder) && readdirSync(folder).some(name => /\.(sln|slnx|slnf)$/.test(name));
