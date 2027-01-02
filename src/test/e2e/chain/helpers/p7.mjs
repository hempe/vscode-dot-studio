// P7's helpers (chapter 6 and the side tours S-test-frameworks, S-code-coverage, S-netfx): the Testing view (lib-testing.mjs, loaded when
// a step runs), the run's time estimate in the status bar, the debugger's paused state, the Solution Explorer's menu items of tests and the
// process list. Everything through `ctx`: a chapter imports no lib at the top level (list-ids.mjs imports the chapters under Vitest).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { writeFileWhenFree } from '../../files.mjs';
import { json } from '../steps-lib.mjs';

/** lib-testing.mjs's view of the Testing view */
export const testing = async ctx => (await import('../../lib-testing.mjs')).testingView(ctx.win);
export const hasResult = entry => ['passed', 'failed', 'errored', 'error', 'skipped'].includes(entry?.state);
export const brief = entries => JSON.stringify(entries.map(e => `${e.key} [${e.state}]`));
export const notRun = e => e.state === 'unset' || e.state === '';

/**
 * Files written into the workspace (paths below it), each again until it can be written (files.mjs's writeFileWhenFree): on Windows the C#
 * server's BuildHost reads a project file it reloads while the step writes it (EBUSY: S-netfx.3 on Legacy.App.csproj right after the reset
 * restored it). `options` go to writeFileWhenFree (seconds, interval, write).
 */
export async function writeFiles(ctx, files, options = {}) {
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(ctx.at(path)), { recursive: true });
        await writeFileWhenFree(ctx.at(path), text, { seconds: 60, ...options });
    }
}

/**
 * writeFileSync of a project or solution file (a path below the workspace, or an absolute one), again until it can be written (at most
 * `seconds`): on Windows a file the C# server or an MSBuild node has open is busy a while (EBUSY, EPERM: 6.15 on Shop.Core.Tests.csproj,
 * S-test-frameworks.8 on MSTestMtp.csproj). Another error is thrown at once; the last EBUSY/EPERM when it is still busy at the end.
 */
export async function writeWhenFree(ctx, path, text, seconds = 60) {
    const full = isAbsolute(path) ? path : ctx.at(path);
    let busy, failed;
    const written = await ctx.waitFor(() => {
        try {
            writeFileSync(full, text);
            return true;
        } catch (error) {
            if (error?.code === 'EBUSY' || error?.code === 'EPERM') busy = error;
            else failed = error;
            return !!failed;
        }
    }, seconds);
    if (failed) throw failed;
    if (!written) throw busy;
}

/** The run's time estimate in the status bar (VS Code gives the item the id <extension id>.<item id>) */
export const estimate = ctx => ctx.win.locator('.statusbar-item[id$="shinobi.testRunEstimate"]');
const estimateText = async ctx => (await estimate(ctx).innerText({ timeout: 200 }).catch(() => '')).replace(/\s+/g, ' ').trim();

/** Starts a run with `start` and collects the texts of the status bar's estimate until it is gone (the run ended): { texts, gone } */
export async function collectRun(ctx, start, seconds = 300) {
    const texts = [];
    let appeared = false;
    await start();
    await ctx.waitFor(async () => {
        const now = await estimateText(ctx);
        if (now) { appeared = true; if (texts.at(-1) !== now) texts.push(now); return false; }
        return appeared && await estimate(ctx).count() === 0;
    }, seconds, 100);
    return { texts, gone: appeared && await estimate(ctx).count() === 0 };
}

/** The Solution Explorer's menu item `action` on the row `name` below `path` (its frame looked up anew: the view is made again after the Testing view) */
export async function fromTree(ctx, path, name, action) {
    const tree = await ctx.tree();
    await ctx.L.expandPath(ctx.win, tree, path);
    await ctx.L.contextMenu(ctx.win, tree, name, [action]);
}

/** Opens a file with Quick Open and goes to `line` (Ctrl+G) */
export async function openAt(ctx, path, line) {
    const { win } = ctx;
    await win.keyboard.press('Control+p');
    await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
    await win.keyboard.type(path);
    const name = path.split('/').pop();
    await ctx.L.pickQuick(win, new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`), 15);
    await ctx.waitFor(async () => await win.locator('.tabs-container .tab.active', { hasText: name }).count() > 0, 15, 200);
    if (line) {
        await win.keyboard.press('Control+g');
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await win.keyboard.type(String(line));
        await win.keyboard.press('Enter');
        await ctx.waitFor(async () => Number((await win.locator('.statusbar').innerText({ timeout: 1000 }).catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0) === line, 10, 200);
    }
}

/** The command lines of the running processes (outside Windows with pid, parent and process group) */
export const processes = () => process.platform === 'win32'
    ? execFileSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.CommandLine)" }'], { encoding: 'utf8' }).split(/\r?\n/)
    : execFileSync('ps', ['-eo', 'pid,ppid,pgid,args'], { encoding: 'utf8' }).split('\n');

/**
 * The debugger as check-debug-tests.mjs drives it: the breakpoint at the cursor (F9), what shows while it is paused, the stop at a
 * breakpoint recorded as four assertions (`<prefix>stops`, `<prefix>at-line`, `<prefix>call-stack`, `<prefix>variables`), Continue to
 * the end of a session or of a whole test run.
 */
export function debuggerOf(ctx) {
    const { win } = ctx;
    const editor = () => win.locator('.editor-group-container.active .monaco-editor').first();
    const breakpointGlyphs = () => editor().locator('.glyph-margin-widgets [class*="codicon-debug-breakpoint"]').count();
    const toolbar = win.locator('.debug-toolbar');
    const continueButton = toolbar.locator('.codicon-debug-continue');
    const texts = locator => locator.allInnerTexts().then(list => list.map(t => t.replace(/\s+/g, ' ').trim()), () => []);
    const pausedState = async () => ({
        toolbar: await toolbar.isVisible().catch(() => false),
        paused: await continueButton.isVisible().catch(() => false),
        callStack: await texts(win.locator('.debug-call-stack .monaco-list-row')),
        selectedFrame: await texts(win.locator('.debug-call-stack .monaco-list-row.selected, .debug-call-stack .monaco-list-row.focused')),
        pausedLine: await win.locator('.monaco-editor .debug-top-stack-frame-line').count() + await win.locator('.monaco-editor .codicon-debug-stackframe').count(),
        cursorLine: Number((await win.locator('.statusbar').innerText({ timeout: 1000 }).catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0),
        variables: await texts(win.locator('.debug-variables .monaco-list-row')),
    });
    const openLocals = async () => {
        const locals = win.locator('.debug-variables .monaco-list-row[aria-expanded="false"]').filter({ hasText: /^\s*Locals\s*$/ }).first();
        if (await locals.count()) await locals.click().catch(() => {});
    };
    /** Every row of the call stack (a virtual list: scrolled with the wheel while the rows are collected; the stopped thread opened) */
    const allCallStack = async () => {
        const list = win.locator('.debug-call-stack .monaco-list').first();
        const box = await list.boundingBox().catch(() => null);
        const seen = new Set(await texts(win.locator('.debug-call-stack .monaco-list-row')));
        if (!box) return [...seen];
        await win.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 40));
        const stoppedThread = win.locator('.debug-call-stack .monaco-list-row').filter({ hasText: /paused on breakpoint/i }).first();
        let opened = false;
        for (let i = 0; i < 15; i++) {
            if (!opened && await stoppedThread.isVisible().catch(() => false)) {
                opened = true;
                await stoppedThread.click().catch(() => {});
                await win.keyboard.press('ArrowRight');
                await ctx.waitFor(async () => await stoppedThread.getAttribute('aria-expanded', { timeout: 500 }).catch(() => '') === 'true', 2, 200);
            }
            for (const row of await texts(win.locator('.debug-call-stack .monaco-list-row'))) seen.add(row);
            await win.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 40));
            await win.mouse.wheel(0, 120);
            await win.waitForTimeout(150); // the pause of the collecting loop: the list draws the rows the wheel brought in
            for (const row of await texts(win.locator('.debug-call-stack .monaco-list-row'))) seen.add(row);
        }
        return [...seen];
    };
    const hasFrame = (state, method) => [...state.selectedFrame, ...state.callStack].some(f => f.includes(method));
    const hasVariable = (state, variable) => state.variables.some(v => v.startsWith(variable));
    const paused = seconds => ctx.waitFor(async () => { const s = await pausedState(); return s.paused && s.pausedLine > 0; }, seconds);

    return {
        toolbar, continueButton, pausedState, hasFrame, paused,
        /** A breakpoint at the cursor's line (F9) */
        setBreakpoint: async () => {
            const before = await breakpointGlyphs();
            await editor().locator('.view-lines').first().focus().catch(() => {});
            await win.keyboard.press('F9');
            return ctx.waitFor(async () => await breakpointGlyphs() > before, 5, 200);
        },
        /** The stop at the breakpoint in `method` (on `line`) with `variable` in the Variables view, recorded under `prefix` */
        assertStopped: async (prefix, method, line, variable, seconds = 240) => {
            let state;
            const stopped = await ctx.waitFor(async () => { state = await pausedState(); return state.paused && state.pausedLine > 0; }, seconds);
            if (stopped) {
                const debugTab = win.locator('.activitybar [role=tab]:has(a[aria-label^="Run and Debug"])');
                if (await debugTab.getAttribute('aria-expanded', { timeout: 3000 }).catch(() => 'true') !== 'true') await debugTab.click().catch(() => {});
                await ctx.waitFor(async () => { await openLocals(); state = await pausedState(); return hasVariable(state, variable); }, 30);
            }
            state = await pausedState();
            if (!hasFrame(state, method)) state.callStack = await allCallStack();
            ctx.record(`${prefix}stops`, stopped, json(state));
            ctx.record(`${prefix}at-line`, state.cursorLine === line, `the editor is at line ${state.cursorLine}`);
            ctx.record(`${prefix}call-stack`, hasFrame(state, method), json(state));
            ctx.record(`${prefix}variables`, hasVariable(state, variable), json(state.variables));
            return stopped;
        },
        /** Ends a debug session left behind (Debug: Stop) */
        stopLeftover: async () => {
            if (!await toolbar.isVisible().catch(() => false)) return;
            await ctx.L.runCommand(win, 'Debug: Stop');
            await ctx.waitFor(async () => !await toolbar.isVisible().catch(() => false), 30);
        },
        /** Continue until the debug session ends (a theory stops once per case): { ended, stops } */
        continueToEnd: async (seconds = 180) => {
            let stops = 0;
            let goneSince = 0;
            const ended = await ctx.waitFor(async () => {
                if (await continueButton.isVisible().catch(() => false)) {
                    await continueButton.click().catch(() => {});
                    stops++;
                    goneSince = 0;
                    // until the debugger left this stop (the button goes), at most 1.5 s
                    await ctx.waitFor(async () => !await continueButton.isVisible().catch(() => false), 1.5, 100);
                    return false;
                }
                // gone for a moment between the attach and the launch session too: ended only when it stays gone 3 s
                if (await toolbar.isVisible().catch(() => false)) { goneSince = 0; return false; }
                if (!goneSince) goneSince = Date.now();
                return Date.now() - goneSince >= 3000;
            }, seconds, 300);
            return { ended, stops };
        },
        /** Continue at every stop until the test run has ended (a debug session per project, builds between them): { ended, stops } */
        continueUntilRunEnds: async (t, seconds = 400) => {
            let stops = 0;
            let quietSince = 0;
            const ended = await ctx.waitFor(async () => {
                if (await continueButton.isVisible().catch(() => false)) {
                    await continueButton.click().catch(() => {});
                    stops++;
                    quietSince = 0;
                    await ctx.waitFor(async () => !await continueButton.isVisible().catch(() => false), 1.5, 100);
                    return false;
                }
                await t.show();
                if (await toolbar.isVisible().catch(() => false) || await t.running()) { quietSince = 0; return false; }
                if (!quietSince) quietSince = Date.now();
                return Date.now() - quietSince > 5000;
            }, seconds, 500);
            return { ended, stops };
        },
        /** Every breakpoint removed (the workspace keeps them otherwise) */
        removeBreakpoints: () => ctx.L.runCommand(win, 'Debug: Remove All Breakpoints'),
    };
}
