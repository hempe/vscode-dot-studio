// The Exception Settings side tours (check-exception-settings.mjs): Visual Studio's Exception Settings window (Ctrl+Alt+E) with each C#
// extension's debugger on src/__fixtures__/exception-settings (Demo: a console app that loops; each round it throws an
// InvalidOperationException caught in user code, and a Demo.OrderException and a NotSupportedException from user lambdas that Lib
// (optimized, no symbols: not user code) swallows, so both are user-unhandled). S-exceptions-vsdbg: Microsoft's C# extension (vsdbg runs
// only in Microsoft's VS Code: CODE_EXECUTABLE, so CI); S-exceptions-netcoredbg: the Open VSX one. Per debugger:
// - Ctrl+Alt+E and .NET: Exception Settings open the tab, a second call shows the same tab
// - every type continuing when user-unhandled (the category row's context menu): F5 runs without a stop; Break When Thrown on
//   InvalidOperationException set while it runs stops there from the next throw
// - user-unhandled per type (Continue When Unhandled in User Code in a row's context menu): every type breaking, then all but
//   Demo.OrderException (a "!" condition on the user-unhandled filter), then only Demo.OrderException (a list)
// - the next F5 applies the window from the first throw
// - All Exceptions ticked in the Breakpoints section during the session: every type stops; cleared again: the window's choices stay
// - from an exception stop, the Call Stack's Don't Break on This Exception Type and Break When This Exception Type Is Thrown
// - the settings survive Reload Window; Add (refused name, the added type checked), Delete in the row's menu, Restore to Default
// - with Microsoft's VS Code: what VS Code itself binds to Ctrl+Alt+E (Keyboard Shortcuts editor)
// S-exceptions-chinese: VS Code in Chinese, the tab's texts and the row's context menu.
// Not a chapter itself (side/exceptions-*.mjs are): no lib.mjs at the top level (list-ids.mjs).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fresh, json, recorded } from '../steps-lib.mjs';
import { runOutside } from './p8.mjs';
import { NETCOREDBG_MAC } from './p8-debug-console.mjs';

const IOE = 'System.InvalidOperationException';
const ORDER = 'Demo.OrderException';
const NSE = 'System.NotSupportedException';
const TYPES = { 'IOE-MARK': IOE, 'ORDER-MARK': ORDER, 'NSE-MARK': NSE };
/** Where a row is right-clicked: on the type name near the left; the row's middle can lie outside a narrow tab (CI's 1024x768 screen) */
const ON_NAME = { x: 170, y: 8 };
/** The line of each throw in the fixture's App/Program.cs (a stop the exception widget does not name) */
const THROW_LINES = { 14: IOE, 16: ORDER, 17: NSE };
/** The Breakpoints section's exception filters as each debugger names them */
const FILTERS = { microsoft: { all: 'All Exceptions', unhandled: 'User-Unhandled Exceptions' }, 'open-vsx': process.env.PW_DEBUG_ADAPTER
    // PROBE (probe/2.1-sharpdbg): SharpDbg and clrdbg name the filters as vsdbg does (the ids are netcoredbg's: all, user-unhandled)
    ? { all: 'All Exceptions', unhandled: 'User-Unhandled Exceptions' } : { all: 'all', unhandled: 'user-unhandled' } };
const FIXTURE = { folder: 'Demo', settings: { 'files.readonlyInclude': { '**/*.cs': true } } };

/** The attribute resume() puts on the exception widget of the stop it continues from */
const SEEN = 'data-chain-seen';

/** The helpers of the old check, bound to the step's ctx; `kind` 'microsoft' (vsdbg) or 'open-vsx' (netcoredbg) */
function tools(ctx, kind) {
    const { win, L } = ctx;
    const round = () => { try { return Number(readFileSync(ctx.at('App/round.txt'), 'utf8')); } catch { return -1; } };
    const waitFor = (condition, seconds) => ctx.waitFor(condition, seconds, 250);
    const continueButton = () => win.locator('.debug-toolbar .codicon-debug-continue').first();
    const toolbar = () => win.locator('.debug-toolbar');
    const paused = () => continueButton().isVisible().catch(() => false);
    /** The exception widget's text at the stop (the type from the marker in its message) */
    const stopInfo = async () => {
        let text = '';
        await waitFor(async () => /-MARK/.test(text = (await win.locator(`.exception-widget:not([${SEEN}])`).allInnerTexts().catch(() => [])).join(' ').replace(/\s+/g, ' ').trim()), 10);
        const marker = Object.keys(TYPES).find(key => text.includes(key));
        return { type: marker ? TYPES[marker] : `? ${text.slice(0, 160)}`, text };
    };
    const nextStop = async seconds => await waitFor(paused, seconds) ? stopInfo() : undefined;
    /**
     * Continues from a stop. The stop's exception widget is marked first and resuming waits until that widget is gone: VS Code closes it
     * on continue and makes a new one for the next stop, which stopInfo reads (it skips marked ones). The two swallowed throws come
     * milliseconds apart, so "not paused" was rarely seen between two stops: waiting for it and then for no widget at all ran 5 s + 3 s
     * to the limit per stop (S-exceptions-netcoredbg: 50 times, 200 s a run, 2026-12-30)
     */
    const resume = async () => {
        const marked = await win.locator('.exception-widget').evaluateAll((widgets, seen) => {
            widgets.forEach(widget => widget.setAttribute(seen, ''));
            return widgets.length;
        }, SEEN).catch(() => 0);
        await continueButton().click();
        if (marked > 0) await waitFor(async () => await win.locator(`.exception-widget[${SEEN}]`).count() === 0, 5);
        else await waitFor(async () => !await paused(), 5);
    };
    const stops = async (count, seconds = 10) => {
        const types = [];
        for (let i = 0; i < count; i++) {
            const stop = await nextStop(seconds);
            if (!stop) break;
            types.push(stop.type);
            await resume();
        }
        return types;
    };
    /** After a change: a stop of the settings before (already on its way) is continued, then the stops of the new ones are read */
    const drain = async () => {
        await win.waitForTimeout(1500); // deliberate: a stop of the settings before may still be on its way; no state to wait for
        for (let i = 0; i < 3 && await paused(); i++) { await resume(); await win.waitForTimeout(700); }
    };
    const stopSession = async () => {
        // the toolbar's button: keys typed into the palette could go into the editor when a stop takes the focus
        if (await toolbar().isVisible().catch(() => false)) await win.locator('.debug-toolbar .codicon-debug-stop').first().click();
        await waitFor(async () => !await toolbar().isVisible().catch(() => false), 30);
        writeFileSync(ctx.at('App/round.txt'), '-1');
    };
    /** F5 (the launch configuration Demo App): whether the app runs in the debugger */
    const start = async () => {
        if (await toolbar().isVisible().catch(() => false)) await stopSession();
        // the keyboard out of the Exception Settings tab for the palette: a click on an empty spot of the status bar. A click into the
        // editor area at 300,200 landed on the tab's webview when it filled the area (S-exceptions-netcoredbg.10: 30 s to the limit, 2026-12-30)
        await L.freeFocus(win);
        await L.runCommand(win, 'Debug: Start Debugging');
        const running = await waitFor(async () => await toolbar().isVisible().catch(() => false), 60);
        const rounds = await waitFor(async () => round() >= 0, 60);
        return { ok: running && rounds, detail: `toolbar ${running}, round.txt ${round()}` };
    };

    const exceptionTabs = async () => (await L.editorTabs(win)).filter(name => name === 'Exception Settings').length;
    /**
     * Opens the tab, kept in a locked group of its own on the right: a stop opens Program.cs in the other group, the tab stays in view.
     * The two groups are made first and the tab opens in the right one (moving the webview's tab into a new group made none in the chain:
     * the tab stayed alone in a locked group and the next command's click timed out)
     */
    const openTab = async () => {
        const groups = win.locator('.editor-group-container');
        const inGroup = async i => (await groups.nth(i).locator('.tab .label-name').allTextContents().catch(() => [])).some(name => name.trim() === 'Exception Settings');
        if (!(await groups.count() >= 2 && await inGroup(1))) {
            await L.runCommand(win, 'View: Close All Editor Groups');
            await waitFor(async () => await groups.count() === 1, 5);
            await L.runCommand(win, 'View: Two Columns Editor Layout');
            await waitFor(async () => await groups.count() === 2, 5);
            // The tab opens in the active group: the second one must be active first. Focus Second Editor Group from the palette left
            // the first one active (the tab opened on the left, and the wait for it on the right ran its 10 s, 2026-12-30): a click into
            // the empty group if it is not
            const secondActive = async () => /\bactive\b/.test(await groups.nth(1).getAttribute('class').catch(() => '') ?? '');
            await L.runCommand(win, 'View: Focus Second Editor Group');
            if (!await waitFor(secondActive, 2)) await groups.nth(1).click().catch(() => {});
            await waitFor(secondActive, 5);
            await L.runCommand(win, '.NET: Exception Settings');
            await waitFor(() => inGroup(1), 10);
            await L.runCommand(win, 'View: Lock Editor Group');
        } else {
            await L.runCommand(win, '.NET: Exception Settings');
        }
        ctx.state.frame = await L.findFrame(win, /Common Language Runtime Exceptions/, 30);
        return ctx.state.frame;
    };
    /** The tab's frame, opened again when it is gone (a reset closes the editors, and the frame with them) */
    const ensureTab = async () => {
        if (!ctx.state.frame || await ctx.state.frame.locator('body').count().catch(() => -1) < 1) await openTab();
        return ctx.state.frame;
    };
    const frame = () => ctx.state.frame;
    const box = name => frame().getByLabel(`${name}: Break When Thrown`, { exact: true });
    const rowOf = name => frame().locator('tr').filter({ has: frame().locator('td', { hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( \\(added\\))?$`) }) }).first();
    const categoryRow = () => frame().locator('tr.root');
    const rowContext = async row => JSON.parse(await row.getAttribute('data-vscode-context'));
    const setThrown = async (name, value) => {
        await frame().getByLabel('Search', { exact: true }).fill(name);
        await waitFor(async () => await box(name).count() > 0, 3);
        if (await box(name).isChecked() !== value) await box(name).click();
        await waitFor(async () => await box(name).isChecked({ timeout: 1000 }) === value, 5);
        await frame().getByLabel('Search', { exact: true }).fill('');
    };
    const openRowMenu = async row => {
        await row.scrollIntoViewIfNeeded();
        const menu = win.locator('.context-view .monaco-menu:visible').first();
        // a menu a focus change closed at once (CI run 50923949819): right-click again
        for (let attempt = 0; attempt < 3; attempt++) {
            await row.click({ button: 'right', position: ON_NAME });
            if (await menu.waitFor({ timeout: 3000 }).then(() => true, () => false)) break;
        }
        await menu.waitFor({ timeout: 3000 });
        return menu;
    };
    const menuOf = async row => {
        const menu = await openRowMenu(row);
        const items = await menu.locator('.action-item').evaluateAll(items => items.map(item => ({
            label: item.querySelector('.action-label')?.textContent?.trim() ?? '',
        })).filter(item => item.label));
        await win.keyboard.press('Escape');
        await menu.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
        return items;
    };
    const setContinues = async (row, continues) => {
        if ((await rowContext(row)).exceptionContinuesUnhandled === continues) return;
        await openRowMenu(row);
        await L.pickMenu(win, ['Continue When Unhandled in User Code']);
        await waitFor(async () => (await rowContext(row)).exceptionContinuesUnhandled === continues, 5);
    };
    const callStackMenu = async () => {
        await L.runCommand(win, 'Debug: Focus on Call Stack View');
        const top = win.locator('.debug-call-stack .monaco-list-row').filter({ hasText: /Program|Main|<Main>|lambda/i }).first();
        await top.waitFor({ timeout: 10000 });
        await top.click({ button: 'right' });
        await win.locator('.context-view .monaco-menu:visible').first().waitFor({ timeout: 8000 });
        return top;
    };
    const callStackLabels = async () => {
        await callStackMenu();
        const labels = (await win.locator('.context-view .monaco-menu:visible .action-label').allTextContents()).map(text => text.trim()).filter(Boolean);
        await win.keyboard.press('Escape');
        return labels;
    };
    /** A filter of the Breakpoints section by its label ('all' or 'unhandled', each debugger's name for it): its row, tick and condition */
    const exceptionFilter = async which => {
        await L.runCommand(win, 'Debug: Focus on Breakpoints View');
        const label = FILTERS[kind][which];
        const row = win.locator('.debug-breakpoints .monaco-list-row').filter({ hasText: new RegExp(`^\\s*${label}`) }).first();
        await row.waitFor({ timeout: 10000 });
        const filter = row.locator('input[type=checkbox], [role=checkbox], .monaco-checkbox').first();
        const isChecked = async () => await filter.evaluate(e => e.checked === true || e.getAttribute('aria-checked') === 'true' || e.classList.contains('checked')).catch(() => false);
        /** Right-click > Edit Condition...: the menu item, its state read before it is clicked (or Escape when `type` is undefined) */
        const editCondition = async type => {
            const menu = win.locator('.context-view .monaco-menu:visible').first();
            for (let attempt = 0; attempt < 3; attempt++) {
                await row.click({ button: 'right' });
                if (await menu.waitFor({ timeout: 3000 }).then(() => true, () => false)) break;
            }
            const item = menu.locator('.action-item').filter({ hasText: /^Edit Condition/ }).first();
            const listed = await item.waitFor({ timeout: 5000 }).then(() => true, () => false);
            const disabled = listed && (/disabled/.test(await item.getAttribute('class') ?? '') || await item.locator('.action-label.disabled').count() > 0);
            if (type === undefined || !listed || disabled) {
                await win.keyboard.press('Escape');
                await menu.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
                return { listed, disabled };
            }
            const input = win.locator('.debug-breakpoints input:not([type=checkbox]), .debug-breakpoints textarea').first();
            // a click right after the menu shows is dropped (the menu stays open, no input): clicked again until the input shows
            for (let attempt = 0; attempt < 4 && await input.count() === 0; attempt++) {
                if (await item.isVisible().catch(() => false)) await item.click().catch(() => {});
                await input.waitFor({ timeout: 2000 }).catch(() => {});
            }
            await input.waitFor({ timeout: 3000 });
            await input.fill(type);
            await input.press('Enter');
            await waitFor(async () => await input.count() === 0, 5);
            return { listed, disabled, typed: await input.count() === 0 };
        };
        return {
            row,
            isChecked,
            set: async value => {
                if (await isChecked() !== value) await filter.click({ force: true });
                await waitFor(async () => await isChecked() === value, 5);
                return await isChecked() === value;
            },
            editCondition,
        };
    };
    const allExceptionsFilter = () => exceptionFilter('all');
    return {
        round, waitFor, toolbar, paused, nextStop, resume, stops, drain, stopSession, start, exceptionTabs, openTab, frame, box, rowOf, categoryRow,
        rowContext, setThrown, menuOf, setContinues, callStackMenu, callStackLabels, allExceptionsFilter, exceptionFilter, openRowMenu, ensureTab,
    };
}

const KINDS = {
    microsoft: { id: 'S-exceptions-vsdbg', label: 'vsdbg', title: "Exception Settings with Microsoft's debugger (vsdbg)", launch: { csharp: true, microsoftOnly: true }, needs: ['env:CODE_EXECUTABLE'] },
    'open-vsx': { id: 'S-exceptions-netcoredbg', label: 'netcoredbg', title: 'Exception Settings with the Open VSX debugger (netcoredbg)', launch: { csharp: 'open-vsx' } },
};

/** The side tour of one debugger */
export function exceptionTour(kind) {
    const { id, label, title, launch, needs } = KINDS[kind];
    const s = n => `${id}.${n}`;
    const netcoredbgMac = kind === 'open-vsx' ? { knownIssue: NETCOREDBG_MAC } : {};
    return {
        id, title, from: 'fixture:exception-settings', fixture: FIXTURE,
        leaves: 'the Demo app, nothing running, the exception settings as they came',
        launch: { ...launch, args: ['--password-store=basic'] },
        ...(needs ? { needs } : {}),
        steps: [
            {
                id: s(1), title: 'Demo built; Ctrl+Alt+E and .NET: Exception Settings open the tab, a second call the same tab; Visual Studio\'s columns, the note names the debugger', budget: 300,
                tour: {
                    do: 'Build **Demo.slnx**; press **Ctrl+Alt+E**, close the tab; run **.NET: Exception Settings** twice more.',
                    expect: `One tab Exception Settings: Break When Thrown, Exception, Additional Actions; the note names ${label}.`,
                    doc: 'docs/run-and-debug.md',
                },
                run: async ctx => {
                    const { win, L } = ctx;
                    const t = tools(ctx, kind);
                    const build = await runOutside('dotnet', ['build', 'Demo.slnx', '-v', 'q', '-nologo'], { cwd: ctx.ws.folder, seconds: 240 });
                    if (build.code !== 0) throw new Error(`dotnet build Demo.slnx failed: ${build.out.slice(-1500)}`);
                    await ctx.tree();
                    await win.locator('.part.editor').first().click({ position: { x: 300, y: 200 } }).catch(() => {});
                    await win.keyboard.press('Control+Alt+e');
                    const byKey = await t.waitFor(async () => await t.exceptionTabs() === 1, 15);
                    ctx.record('ctrl-alt-e-opens-the-exception', byKey, json(await L.editorTabs(win)));
                    if (byKey) await L.closeActiveEditor(win);
                    await t.openTab();
                    ctx.record('net-exception-settings-opens-the-tab', !!t.frame() && await t.exceptionTabs() === 1, json(await L.editorTabs(win)));
                    await t.openTab();
                    await t.openTab();
                    ctx.record('a-second-call-shows-the-same', await t.exceptionTabs() === 1, json(await L.editorTabs(win)));
                    const headers = (await t.frame().locator('th').allTextContents()).map(text => text.trim());
                    ctx.record('visual-studio-s-columns-break-when', json(headers) === json(['Break When Thrown', 'Exception', 'Additional Actions']), json(headers));
                    const note = await t.frame().locator('p.note').allTextContents();
                    ctx.record('the-note-names-the-debugger', note.join(' ').includes(kind === 'microsoft' ? 'Microsoft\'s debugger' : 'netcoredbg'), json(note));
                },
                expect: recorded(['ctrl-alt-e-opens-the-exception', 'net-exception-settings-opens-the-tab', 'a-second-call-shows-the-same', 'visual-studio-s-columns-break-when', 'the-note-names-the-debugger']),
            },
            {
                id: s(2), title: 'Every type continuing when user-unhandled: F5 runs without a stop; Break When Thrown set while it runs stops from the next throw', budget: 240,
                ...netcoredbgMac,
                tour: {
                    do: 'Right-click **Common Language Runtime Exceptions** > **Continue When Unhandled in User Code**; **F5**; tick **System.InvalidOperationException**.',
                    expect: 'The app runs without a stop; from the next throw it stops on InvalidOperationException only; the root row shows a dash.',
                    doc: 'docs/run-and-debug.md',
                },
                run: async ctx => {
                    const t = tools(ctx, kind);
                    await t.ensureTab();
                    await t.setContinues(t.categoryRow(), true);
                    ctx.record('the-category-row-shows-continue-when', (await t.categoryRow().innerText()).includes('Continue when unhandled in user code'));
                    const started = await t.start();
                    ctx.record('f5-starts-the-app-in-the', started.ok, started.detail);
                    // an expected "no": the Demo throws all three types every round (300 ms apart), so 3 s are about ten rounds without a stop
                    const quiet = await t.nextStop(3);
                    ctx.record('with-every-type-continuing-and-nothing', !quiet && t.round() > 2, `${quiet?.type ?? 'no stop'}, round ${t.round()}`);
                    await t.setThrown(IOE, true);
                    const after = await t.stops(3, 10);
                    ctx.record('break-when-thrown-on-set-while', after.length === 3 && after.every(type => type === IOE), json(after));
                    ctx.record('the-root-row-shows-the-dash', await t.frame().getByLabel('Common Language Runtime Exceptions: Break When Thrown', { exact: true }).evaluate(e => e.indeterminate));
                },
                expect: recorded(['the-category-row-shows-continue-when', 'f5-starts-the-app-in-the', 'with-every-type-continuing-and-nothing', 'break-when-thrown-on-set-while', 'the-root-row-shows-the-dash']),
            },
            {
                id: s(3), title: 'User-unhandled per type: every type breaking, all but Demo.OrderException ("!" condition), only Demo.OrderException (a list)', budget: 420,
                ...netcoredbgMac,
                tour: {
                    do: 'Stop; untick InvalidOperationException; **Add** Demo.OrderException and untick it; set the category back to breaking; F5 each time after switching **Continue When Unhandled in User Code** on Demo.OrderException, then on the others.',
                    expect: 'Both swallowed exceptions stop, the caught one not; then only NotSupportedException; then only Demo.OrderException.',
                    doc: 'docs/run-and-debug.md',
                },
                run: async ctx => {
                    const t = tools(ctx, kind);
                    await t.ensureTab();
                    // the choices are made with no session: a stop that takes the focus closes the row's context menu
                    await t.stopSession();
                    await t.setThrown(IOE, false);
                    // Add the custom type: as in Visual Studio it comes checked; cleared again here
                    await t.frame().getByRole('button', { name: 'Add', exact: true }).click();
                    const input = t.frame().getByLabel('Exception type to add', { exact: true });
                    await input.fill(ORDER);
                    await input.press('Enter');
                    await t.waitFor(async () => await t.box(ORDER).count() > 0, 5);
                    ctx.record('add-puts-in-the-list-checked', await t.box(ORDER).isChecked().catch(() => false));
                    await t.setThrown(ORDER, false);
                    await t.setContinues(t.categoryRow(), false);
                    const run = async count => {
                        await t.start();
                        const types = await t.stops(count, 15);
                        await t.stopSession();
                        return types;
                    };
                    const all = await run(6);
                    ctx.record('every-type-breaking-when-user-unhandled', all.includes(ORDER) && all.includes(NSE) && !all.includes(IOE), json(all));
                    const menu = await t.menuOf(t.rowOf(ORDER));
                    const item = menu.find(entry => entry.label === 'Continue When Unhandled in User Code');
                    ctx.record('a-row-s-context-menu-has', !!item && menu.some(entry => entry.label === 'Delete'), json(menu.map(entry => entry.label)));
                    await t.setContinues(t.rowOf(ORDER), true);
                    ctx.record('the-row-shows-continue-when-unhandled', (await t.rowOf(ORDER).innerText()).includes('Continue when unhandled in user code'));
                    const notOrder = await run(4);
                    ctx.record('measured-a-condition-on-the-user', notOrder.length === 4 && notOrder.every(type => type === NSE), json(notOrder));
                    await t.setContinues(t.categoryRow(), true);
                    await t.setContinues(t.rowOf(ORDER), false);
                    ctx.record('continues-when-user-unhandled-does-not', await t.waitFor(async () => (await t.rowContext(t.rowOf(NSE))).exceptionContinuesUnhandled === true
                        && (await t.rowContext(t.rowOf(ORDER))).exceptionContinuesUnhandled === false, 5));
                    const onlyOrder = await run(4);
                    ctx.record('measured-a-list-condition-on-the', onlyOrder.length === 4 && onlyOrder.every(type => type === ORDER), json(onlyOrder));
                },
                expect: recorded(['add-puts-in-the-list-checked', 'every-type-breaking-when-user-unhandled', 'a-row-s-context-menu-has', 'the-row-shows-continue-when-unhandled',
                    'measured-a-condition-on-the-user', 'continues-when-user-unhandled-does-not', 'measured-a-list-condition-on-the']),
            },
            {
                id: s(4), title: 'The next F5 applies the window from the first throw; All Exceptions in the Breakpoints section during the session', budget: 300,
                ...netcoredbgMac,
                tour: {
                    do: 'Tick InvalidOperationException; **F5**; while stopped tick **All Exceptions** in the Breakpoints section, continue; then clear it again.',
                    expect: 'The first stop is InvalidOperationException, Demo.OrderException stops as user-unhandled; with All Exceptions every type stops; cleared, the window\'s choices again.',
                    doc: 'docs/run-and-debug.md',
                },
                run: async ctx => {
                    const t = tools(ctx, kind);
                    await t.ensureTab();
                    await t.setThrown(IOE, true);
                    await t.start();
                    const first = await t.stops(4, 20);
                    ctx.record('the-next-f5-applies-the-window', first[0] === IOE && first.includes(ORDER) && !first.includes(NSE), json(first));
                    // while paused: a stop while typing into the palette would take the keys
                    await t.nextStop(15);
                    const filter = await t.allExceptionsFilter();
                    ctx.record('all-exceptions-ticked-in-the-breakpoints', await filter.set(true));
                    await t.resume();
                    await t.drain();
                    const ticked = await t.stops(6, 10);
                    ctx.record('all-exceptions-ticked-in-the-breakpoints-2', [IOE, ORDER, NSE].every(type => ticked.includes(type)), json(ticked));
                    await t.nextStop(15);
                    ctx.record('all-exceptions-cleared-again', await (await t.allExceptionsFilter()).set(false));
                    await t.resume();
                    await t.drain();
                    const cleared = await t.stops(6, 10);
                    ctx.record('cleared-again-the-window-s-choices', cleared.includes(IOE) && cleared.includes(ORDER) && !cleared.includes(NSE), json(cleared));
                },
                expect: recorded(['the-next-f5-applies-the-window', 'all-exceptions-ticked-in-the-breakpoints', 'all-exceptions-ticked-in-the-breakpoints-2', 'all-exceptions-cleared-again',
                    'cleared-again-the-window-s-choices']),
            },
            {
                id: s(5), title: "From an exception stop: the Call Stack's Don't Break on This Exception Type and Break When This Exception Type Is Thrown", budget: 300,
                ...netcoredbgMac,
                tour: {
                    do: 'Stopped on InvalidOperationException: right-click the top frame in **Call Stack** > **Don\'t Break on This Exception Type**; stopped on Demo.OrderException: **Break When This Exception Type Is Thrown**, later **Don\'t Break** again.',
                    expect: 'The window follows each choice (and selects the stopped type\'s row); the next stops follow the window.',
                    doc: 'docs/run-and-debug.md',
                },
                run: async ctx => {
                    const { win, L } = ctx;
                    const t = tools(ctx, kind);
                    await t.ensureTab();
                    let stop = await t.nextStop(10);
                    for (let i = 0; i < 4 && stop && stop.type !== IOE; i++) { await t.resume(); stop = await t.nextStop(10); }
                    ctx.record('stopped-on', stop?.type === IOE, json(stop));
                    const labels = await t.callStackLabels();
                    ctx.record('thrown-and-checked-the-call-stack', labels.includes('Don\'t Break on This Exception Type') && !labels.includes('Break When This Exception Type Is Thrown') && labels.includes('Exception Settings'), json(labels));
                    await t.callStackMenu();
                    await L.pickMenu(win, ['Don\'t Break on This Exception Type']);
                    await t.waitFor(async () => !await t.box(IOE).isChecked({ timeout: 1000 }), 5);
                    ctx.record('don-t-break-clears-in-the', !await t.box(IOE).isChecked());
                    const selected = await t.rowOf(IOE).getAttribute('aria-selected');
                    ctx.record('the-window-selects-the-stopped-type', selected === 'true', String(selected));
                    await t.resume();
                    const without = await t.stops(4, 10);
                    ctx.record('the-next-stops-leave-out', without.length > 0 && !without.includes(IOE), json(without));
                    stop = await t.nextStop(10);
                    ctx.record('stopped-on-user-unhandled', stop?.type === ORDER, json(stop));
                    const orderLabels = await t.callStackLabels();
                    ctx.record('user-unhandled-break-when-this-exception', orderLabels.includes('Break When This Exception Type Is Thrown') && orderLabels.includes('Don\'t Break on This Exception Type'), json(orderLabels));
                    await t.callStackMenu();
                    await L.pickMenu(win, ['Break When This Exception Type Is Thrown']);
                    await t.waitFor(async () => await t.box(ORDER).isChecked({ timeout: 1000 }), 5);
                    ctx.record('break-when-thrown-checks-in-the', await t.box(ORDER).isChecked());
                    await t.resume();
                    const thrown = await t.stops(3, 10);
                    ctx.record('now-stops-when-thrown-and-still', thrown.length === 3 && thrown.every(type => type === ORDER), json(thrown));
                    // checked, Demo.OrderException stops when thrown and then again as user-unhandled: Don't Break clears the column it stopped for
                    stop = await t.nextStop(10);
                    await t.callStackMenu();
                    await L.pickMenu(win, ['Don\'t Break on This Exception Type']);
                    const isThrownCleared = () => t.box(ORDER).isChecked({ timeout: 1000 }).then(checked => !checked, () => false);
                    const isContinues = async () => !!JSON.parse(await t.rowOf(ORDER).getAttribute('data-vscode-context', { timeout: 1000 }).catch(() => null) ?? '{}').exceptionContinuesUnhandled;
                    await t.waitFor(async () => await isThrownCleared() || await isContinues(), 5);
                    const thrownCleared = await isThrownCleared();
                    const continues = await isContinues();
                    ctx.record('don-t-break-clears-one-column', thrownCleared !== !!continues, `thrown cleared ${thrownCleared}, continues ${continues}`);
                    await t.resume();
                    await t.drain();
                    const after = await t.stops(3, 10);
                    ctx.record('keeps-stopping-by-the-other-column', after.length >= 1 && after.every(type => type === ORDER), json(after));
                    await t.stopSession();
                },
                expect: recorded(['stopped-on', 'thrown-and-checked-the-call-stack', 'don-t-break-clears-in-the', 'the-window-selects-the-stopped-type', 'the-next-stops-leave-out',
                    'stopped-on-user-unhandled', 'user-unhandled-break-when-this-exception', 'break-when-thrown-checks-in-the', 'now-stops-when-thrown-and-still', 'don-t-break-clears-one-column',
                    'keeps-stopping-by-the-other-column']),
            },
            {
                id: s(6), title: 'Reload Window keeps the settings', budget: 180,
                tour: { do: 'Tick InvalidOperationException; run **Developer: Reload Window**; open the tab again.', expect: 'InvalidOperationException still checked, Demo.OrderException still listed.', doc: 'docs/run-and-debug.md' },
                run: async ctx => {
                    const { win, L } = ctx;
                    const t = tools(ctx, kind);
                    await t.ensureTab();
                    await t.stopSession();
                    await t.setThrown(IOE, true);
                    await L.runCommand(win, 'Developer: Reload Window');
                    // the old window's workbench goes first: wait until the reloaded one shows the Solution Explorer again
                    await win.waitForTimeout(3000); // deliberate: the reload has begun; the waits below are for the new workbench
                    await win.locator('.monaco-workbench').waitFor({ timeout: 60000 });
                    await L.openSolutionExplorer(win);
                    ctx.state.frame = undefined;
                    // VS Code may bring the tab back by itself (a webview panel without a serializer does not): open it
                    await t.openTab();
                    ctx.record('after-reload-window-is-still-checked', !!t.frame() && await t.box(IOE).isChecked().catch(() => false) && await t.box(ORDER).count() === 1, '');
                },
                expect: recorded(['after-reload-window-is-still-checked']),
            },
            {
                id: s(7), title: 'Add (a name with a space refused, a nested type added checked), Delete in the row\'s menu, Restore to Default (Cancel keeps, Restore clears)', budget: 150,
                tour: {
                    do: '**Add** `not a type`, then `My.Other+Nested`; right-click it > **Delete**; right-click NotSupportedException; **Restore to Default**, **Cancel**; again, **Restore**.',
                    expect: 'The name with a space is refused; the nested type comes checked and goes with Delete; a type of the list has no Delete; Restore clears the choices and the added types.',
                    doc: 'docs/run-and-debug.md',
                },
                run: async ctx => {
                    const { win, L } = ctx;
                    const t = tools(ctx, kind);
                    await t.ensureTab();
                    const frame = t.frame();
                    await frame.getByRole('button', { name: 'Add', exact: true }).click();
                    const input = frame.getByLabel('Exception type to add', { exact: true });
                    await input.fill('not a type');
                    const problem = frame.locator('.add-row .problem');
                    await t.waitFor(async () => /full type name/.test(await problem.innerText({ timeout: 1000 }).catch(() => '')), 3);
                    const addButtons = frame.locator('.add-row button', { hasText: /^Add$/ });
                    ctx.record('add-refuses-a-name-with-a', /full type name/.test(await problem.innerText().catch(() => '')) && await addButtons.isDisabled(), await problem.innerText().catch(() => ''));
                    await input.fill('My.Other+Nested');
                    await input.press('Enter');
                    await t.waitFor(async () => await t.box('My.Other+Nested').count() > 0, 5);
                    ctx.record('a-nested-type-is-added-checked', await t.box('My.Other+Nested').isChecked().catch(() => false));
                    await t.openRowMenu(t.rowOf('My.Other+Nested'));
                    await L.pickMenu(win, ['Delete']);
                    ctx.record('delete-in-the-row-s-menu', await t.waitFor(async () => await t.box('My.Other+Nested').count() === 0, 5));
                    const catalogMenu = await t.menuOf(t.rowOf(NSE));
                    ctx.record('no-delete-for-a-type-of', !catalogMenu.some(entry => entry.label === 'Delete'), json(catalogMenu.map(entry => entry.label)));

                    await frame.getByRole('button', { name: 'Restore to Default', exact: true }).click();
                    let dialog = await L.modal(win);
                    ctx.record('restore-to-default-asks', !!dialog && /Restore the exception settings/.test(dialog.text), dialog?.text);
                    await dialog?.press('Cancel');
                    ctx.record('cancel-keeps-the-settings', await t.box(IOE).isChecked() && await t.box(ORDER).count() === 1);
                    await frame.getByRole('button', { name: 'Restore to Default', exact: true }).click();
                    dialog = await L.modal(win);
                    await dialog?.press('Restore');
                    ctx.record('restore-clears-the-choices-and-the', await t.waitFor(async () => await t.box(ORDER).count() === 0 && !await t.box(IOE).isChecked({ timeout: 1000 }), 5));
                },
                expect: recorded(['add-refuses-a-name-with-a', 'a-nested-type-is-added-checked', 'delete-in-the-row-s-menu', 'no-delete-for-a-type-of', 'restore-to-default-asks',
                    'cancel-keeps-the-settings', 'restore-clears-the-choices-and-the']),
            },
            kind === 'microsoft' ? {
                id: s(10), title: 'Break on specific exceptions: a condition on All Exceptions (Edit Condition...): a type, a list, "!", a list without commas refused', budget: 480,
                tour: {
                    do: 'In the Breakpoints section untick **User-Unhandled Exceptions**; right-click **All Exceptions** > **Edit Condition...**, type the condition, Enter, tick All Exceptions; **F5** for each: `System.InvalidOperationException`; `System.InvalidOperationException, Demo.OrderException`; `!Demo.OrderException`; `System.InvalidOperationException Demo.OrderException`.',
                    expect: 'User-Unhandled Exceptions was ticked and All Exceptions not; each run stops at the listed types only (with `!` at the others); the list without commas is refused and every type stops.',
                    doc: 'docs/run-and-debug.md#break-on-specific-exceptions',
                },
                run: async ctx => {
                    const t = tools(ctx, kind);
                    // the window as it came (Restore to Default before): every type follows the filters and their conditions
                    await t.stopSession();
                    const unhandled = await t.exceptionFilter('unhandled');
                    const all = await t.exceptionFilter('all');
                    ctx.record('the-filters-and-their-defaults', await unhandled.isChecked() && !await all.isChecked(), `user-unhandled ${await unhandled.isChecked()}, all ${await all.isChecked()}`);
                    // only All Exceptions stops: the swallowed types would stop as user-unhandled too
                    await unhandled.set(false);
                    const cases = [
                        ['a-single-type', IOE, [IOE]],
                        ['a-list-separated-by-commas', `${IOE}, ${ORDER}`, [IOE, ORDER]],
                        ['all-but-the-types-after', `!${ORDER}`, [IOE, NSE]],
                        ['a-list-without-commas-is-refused', `${IOE} ${ORDER}`, [IOE, ORDER, NSE]],
                    ];
                    for (const [slug, condition, expected] of cases) {
                        const edited = await (await t.exceptionFilter('all')).editCondition(condition);
                        await (await t.exceptionFilter('all')).set(true);
                        await t.start();
                        const seen = [];
                        for (let i = 0; i < 6; i++) {
                            const stop = await t.nextStop(15);
                            if (!stop) break;
                            // vsdbg's first stop of a session with a condition can come without the exception widget (measured: stopped at
                            // Program.cs line 14, the InvalidOperationException's throw, widget empty for 10 s): the type from the stopped line,
                            // the first frame in Program.cs (on .NET 11 the top row is "[External Code]", the throw's frame below it: run
                            // 52825558389, Linux and Windows)
                            if (stop.type.startsWith('?')) {
                                await ctx.L.runCommand(ctx.win, 'Debug: Focus on Call Stack View').catch(() => {});
                                const rows = ctx.win.locator('.debug-call-stack .monaco-list-row');
                                await ctx.waitFor(async () => await rows.count() > 0, 5, 250);
                                const frames = (await rows.allInnerTexts().catch(() => [])).map(text => text.replace(/\s+/g, ' '));
                                const top = frames.find(text => /Program\.cs \d+:/.test(text)) ?? frames[0] ?? '';
                                const line = /Program\.cs (\d+):/.exec(top)?.[1];
                                ctx.note(`a stop without the exception widget: ${frames.slice(0, 4).join(' | ')}`);
                                if (THROW_LINES[line]) stop.type = THROW_LINES[line];
                            }
                            seen.push(stop.type);
                            await t.resume();
                        }
                        await t.stopSession();
                        const types = [...new Set(seen)];
                        ctx.record(slug, edited.typed === true && seen.length === 6 && types.length === expected.length && expected.every(type => types.includes(type)),
                            `${condition}: ${json(seen)} (condition typed ${edited.typed})`);
                    }
                    // back as it came: no condition, All Exceptions off, User-Unhandled Exceptions on
                    await (await t.exceptionFilter('all')).editCondition('');
                    ctx.record('back-as-it-came', await (await t.exceptionFilter('all')).set(false) && await (await t.exceptionFilter('unhandled')).set(true));
                },
                expect: recorded(['the-filters-and-their-defaults', 'a-single-type', 'a-list-separated-by-commas', 'all-but-the-types-after', 'a-list-without-commas-is-refused', 'back-as-it-came']),
            } : {
                id: s(10), title: 'Break on specific exceptions with netcoredbg: the filters all and user-unhandled, Edit Condition... greyed out, all stops at every type', budget: 240,
                ...netcoredbgMac,
                tour: {
                    do: 'In the Breakpoints section right-click **all**; tick it; **F5**.',
                    expect: 'Neither all nor user-unhandled is ticked; Edit Condition... is greyed out; with all ticked every type stops (also the one caught in user code).',
                    doc: 'docs/run-and-debug.md#break-on-specific-exceptions',
                },
                run: async ctx => {
                    const t = tools(ctx, kind);
                    await t.stopSession();
                    const unhandled = await t.exceptionFilter('unhandled');
                    const all = await t.exceptionFilter('all');
                    ctx.record('the-filters-and-their-defaults', !await unhandled.isChecked() && !await all.isChecked(), `user-unhandled ${await unhandled.isChecked()}, all ${await all.isChecked()}`);
                    const menu = await all.editCondition();
                    ctx.record('edit-condition-is-greyed-out', menu.listed && menu.disabled, json(menu));
                    await all.set(true);
                    await t.start();
                    const seen = await t.stops(6, 15);
                    await t.stopSession();
                    ctx.record('all-stops-at-every-type', [IOE, ORDER, NSE].every(type => seen.includes(type)), json(seen));
                    ctx.record('back-as-it-came', await (await t.exceptionFilter('all')).set(false));
                },
                expect: recorded(['the-filters-and-their-defaults', 'edit-condition-is-greyed-out', 'all-stops-at-every-type', 'back-as-it-came']),
            },
            ...(kind === 'microsoft' ? [{
                id: s(8), title: "Ctrl+Alt+E in VS Code's own key bindings (Microsoft's VS Code)", budget: 90,
                tour: { do: 'Run **Preferences: Open Keyboard Shortcuts**, search `"ctrl+alt+e"`.', expect: 'Only .NET: Exception Settings is bound to it.', doc: 'docs/keyboard-shortcuts.md' },
                run: async ctx => {
                    const { win, L } = ctx;
                    await L.runCommand(win, 'Preferences: Open Keyboard Shortcuts');
                    // Microsoft's VS Code 1.151 opens it as a modal editor; a key in quotes lists the bindings of exactly that key
                    const search = win.getByPlaceholder('Type to search in keybindings').first();
                    await search.waitFor({ timeout: 15000 });
                    await search.click();
                    await win.keyboard.type('"ctrl+alt+e"');
                    const readRows = async () => (await win.locator('.keybindings-editor .monaco-list-row, .keybindings-table-container .monaco-list-row').allInnerTexts().catch(() => []))
                        .map(text => text.replace(/\s+/g, ' ').trim());
                    await ctx.waitFor(async () => { const listed = await readRows(); return listed.length < 10 && listed.some(text => /Exception Settings/.test(text)); }, 10, 250);
                    const rows = await readRows();
                    const others = rows.filter(text => !/Exception Settings/.test(text));
                    ctx.record('ctrl-alt-e-the-keyboard-shortcuts', rows.some(text => /Exception Settings/.test(text)), json(rows));
                    ctx.record('ctrl-alt-e-no-other-command', others.length === 0, json(others));
                    await L.closeActiveEditor(win);
                },
                expect: recorded(['ctrl-alt-e-the-keyboard-shortcuts', 'ctrl-alt-e-no-other-command']),
            }] : []),
            {
                id: s(9), title: 'Clean-up: no debug session, the tab closed', budget: 60,
                tour: { do: '(debugging stopped, the editors closed)', expect: 'Nothing runs.' },
                run: async ctx => {
                    const t = tools(ctx, kind);
                    await t.stopSession();
                    await ctx.L.runCommand(ctx.win, 'View: Unlock Editor Group').catch(() => {});
                    await fresh(ctx);
                    ctx.state.frame = undefined;
                },
                expect: [{ id: `${s(9)}/nothing-runs`, check: async ctx => ({ ok: !await ctx.win.locator('.debug-toolbar').isVisible().catch(() => false), detail: 'the debug toolbar still shows' }) }],
            },
        ],
    };
}

/** S-exceptions-chinese: VS Code in Chinese (the Open VSX C# extension; no debug session): the tab's texts and a row's context menu */
export function chineseExceptionTour() {
    const id = 'S-exceptions-chinese';
    return {
        id, title: 'Exception Settings in Chinese', from: 'fixture:exception-settings', fixture: FIXTURE,
        leaves: 'the Demo app in Chinese, the tab closed',
        launch: { csharp: 'open-vsx', locale: 'zh-cn' },
        steps: [
            {
                id: `${id}.1`, title: "Ctrl+Alt+E opens the tab with its Chinese texts; the row's context menu in Chinese", budget: 180,
                tour: { do: 'In VS Code in Chinese press **Ctrl+Alt+E**; right-click **System.InvalidOperationException**.', expect: 'The tab, its columns and buttons in Chinese; the row\'s menu in Chinese.', doc: 'docs/run-and-debug.md' },
                run: async ctx => {
                    const { win, L } = ctx;
                    // Not openSolutionExplorer: it looks for the activity bar item by its English label. Its rows mean the extension is
                    // active, so Ctrl+Alt+E's when clause holds
                    const hasRows = async () => {
                        for (const f of win.frames().filter(f => f.url().includes('fake.html'))) {
                            if (await f.locator('[data-vscode-context]').count().catch(() => 0) > 0) return true;
                        }
                        return false;
                    };
                    ctx.record('chinese-the-solution-explorer-shows-its', await ctx.waitFor(hasRows, 60));
                    await win.locator('.part.editor').first().click({ position: { x: 300, y: 200 } }).catch(() => {});
                    await win.keyboard.press('Control+Alt+e');
                    const nls = JSON.parse(readFileSync(join(L.repo, 'package.nls.zh-cn.json'), 'utf8'));
                    const frame = await L.findFrame(win, new RegExp(L.zh('Common Language Runtime Exceptions')), 30);
                    ctx.record('chinese-ctrl-alt-e-opens-the', !!frame);
                    if (!frame) throw new Error('the tab did not open');
                    const headers = (await frame.locator('th').allTextContents()).map(text => text.trim());
                    ctx.record('chinese-the-column-headers', json(headers) === json([L.zh('Break When Thrown'), L.zh('Exception'), L.zh('Additional Actions')]), json(headers));
                    ctx.record('chinese-the-tab-s-title', (await L.editorTabs(win)).includes(L.zh('Exception Settings')), json(await L.editorTabs(win)));
                    const body = await frame.locator('body').innerText();
                    ctx.record('chinese-the-buttons', [L.zh('Restore to Default'), L.zh('Show only checked')].every(text => body.includes(text)), body.slice(0, 400));
                    await frame.locator('tr').filter({ hasText: IOE }).first().click({ button: 'right', position: ON_NAME });
                    const menu = win.locator('.context-view .monaco-menu:visible').first();
                    await menu.waitFor({ timeout: 8000 });
                    const labels = (await menu.locator('.action-label').allTextContents()).map(text => text.trim()).filter(Boolean);
                    ctx.record('chinese-the-row-s-context-menu', labels.includes(nls['command.shinobi.debug.exceptionSettings.continueWhenUnhandled.title']), json(labels));
                    await win.keyboard.press('Escape');
                    await fresh(ctx);
                },
                expect: recorded(['chinese-the-solution-explorer-shows-its', 'chinese-ctrl-alt-e-opens-the', 'chinese-the-column-headers', 'chinese-the-tab-s-title', 'chinese-the-buttons', 'chinese-the-row-s-context-menu']),
            },
        ],
    };
}
