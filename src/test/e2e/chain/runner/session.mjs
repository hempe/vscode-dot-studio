// One VS Code for the whole run (launch() of lib.mjs), restarted only after a hang or a crash; the guarded window a step drives; the
// reset of the window after a failed step (dialogs, debugging, processes the step started, editors). run.mjs starts lib.mjs's watchdog
// without the hang limit before the first launch(): it would end the whole run at a hung call, the runner restarts instead.
import { cpSync, existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as L from '../../lib.mjs';
import { sidebarWidth, sizeWindow } from './capture.mjs';
import { descendantsOf, kill, processTable, toKill } from './processes.mjs';
import { ownHomeEnv } from './fixtures.mjs';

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

export class Session {
    /**
     * ws: { work, folder } (the workspace copy, a git repository); launchOptions: launch()'s (MSBUILDDISABLENODEREUSE=1 is added);
     * capture: { vsix } for a capture run: the extension installed from the .vsix (no Extension Development Host in the title), the
     * window at 0,0 and 1600x1000, the side bar 423 px wide
     */
    constructor(ws, launchOptions = {}, { capture } = {}) {
        this.ws = ws;
        this.launchOptions = launchOptions;
        this.capture = capture;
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
        // locale: VS Code in another display language (the Chinese side tour): the language pack installed into the run's extensions
        // folder and VS Code started once to register it (lib/chinese.mjs), the first time only; every start then gets --locale
        if (options.locale) await this.setUpLocale(options);
        // install: extensions from the gallery in the run's extensions folder (chapter 11's third-party colour theme), the first time only
        if (options.install?.length) await this.setUpExtensions(options);
        const { app, win } = await L.launch(this.ws, {
            ...options, userSettings: { ...chainProfile(), ...(options.userSettings ?? {}), ...userSettings }, env,
            // no OS keyring on CI's Linux runner (no desktop's secret service): without this VS Code's "An OS keyring couldn't be
            // identified" dialog covered the Publish tab at the first secret (8.17, run 51665817193); the refactoring checks do the same
            args: ['--password-store=basic', ...(options.args ?? []), ...(options.locale ? [`--locale=${options.locale}`] : [])],
            // a capture run as capture.sh: with the C# extension (its CodeLens and no hint that one is missing)
            ...(this.capture ? { extensionPath: null, csharp: options.csharp ?? true } : {}),
        });
        this.app = app;
        this.win = win;
        this.closed = false;
        this.pid = app.process()?.pid;
        app.once('close', () => { this.closed = true; });
        win.once('crash', () => { this.closed = true; });
        if (this.capture) {
            await sizeWindow(app, win);
            await L.openSolutionExplorer(win);
            await sidebarWidth(win);
        }
        return this;
    }

    /** The language pack of `options.locale` in the run's profile, once per workspace copy (a marker in its extensions folder) */
    async setUpLocale(options) {
        if (options.locale !== 'zh-cn') throw new Error(`launch.locale ${options.locale}: only zh-cn has a language pack set-up (lib/chinese.mjs)`);
        const marker = join(this.ws.work, 'extensions', '.shinobi-locale');
        if (existsSync(marker)) return;
        await L.chinese(this.ws, { csharp: options.csharp ?? false });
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
        const pids = toKill(table, this.pid, before);
        kill(pids);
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
        const dialog = await L.modal(win, 1).catch(() => undefined);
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
            await L.runCommand(win, 'View: Close All Editors').catch(() => {});
            const save = await L.modal(win, 2).catch(() => undefined);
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
            await this.win.keyboard.press('Control+p');
            await this.win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
            await this.win.keyboard.type(file);
            await L.pickQuick(this.win, new RegExp(file.split('/').pop().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 15);
        }
    }

    /** Ends VS Code: close, and kill what is left of its tree (a hung window does not close) */
    async stop() {
        const pid = this.pid;
        const tree = pid ? descendantsOf(processTable(), pid) : [];
        if (this.app && !this.closed) await within(this.app.close(), 20000, undefined);
        kill([...tree, ...(pid ? [pid] : [])].filter(p => { try { process.kill(p, 0); return true; } catch { return false; } }));
        this.closed = true;
        this.app = undefined;
        this.win = undefined;
        this.pid = undefined;
    }
}

export { firstLine, within };
export const workspaceHasSolution = folder => existsSync(folder) && readdirSync(folder).some(name => /\.(sln|slnx|slnf)$/.test(name));
