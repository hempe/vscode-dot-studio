// PROBE (probe/2.1-sharpdbg, not for master): side tour S-sharpdbg-probe. The gaps of issue #165 seen in the real VS Code, with the
// Open VSX C# extension and whichever adapter PW_DEBUG_ADAPTER names (none: its netcoredbg; lib/launch.mjs puts it into the user setting
// shinobi.probe.debugAdapter, src/services/debug/ownDebugger/pipeTransportProbe.ts passes it as pipeTransport). On the debug-console
// fixture with Hello/Program.cs replaced by the probe app below. Each step records what it saw; a "failed" assertion is a finding.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { json, quickOpen, recorded } from '../steps-lib.mjs';
import { debugConsoleText, runOutside, stopDebugging } from '../helpers/p8.mjs';

const PROGRAM = readFileSync(join(import.meta.dirname, '../../../../../scripts/probes/sharpdbg/Probe/Program.cs'), 'utf8');
const LINES = Object.fromEntries(PROGRAM.split('\n').flatMap((l, i) => { const m = /\/\/ L:(\w+)/.exec(l); return m ? [[m[1], i + 1]] : []; }));
const ALT = !!process.env.PW_DEBUG_ADAPTER;
const FILTER_ALL = ALT ? 'All Exceptions' : 'all';
const s = n => `S-sharpdbg-probe.${n}`;

function tools(ctx) {
    const { win, L } = ctx;
    const waitFor = (condition, seconds) => ctx.waitFor(condition, seconds, 250);
    const toolbar = () => win.locator('.debug-toolbar');
    const paused = async () => await win.locator('.monaco-editor .debug-top-stack-frame-line').count() > 0;
    const statusLine = async () => Number((await win.locator('.statusbar').innerText().catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0);
    const editor = () => win.locator('.editor-group-container.active .monaco-editor').first();
    /** The cursor to a line of the active editor: Quick Open's ":<line>" (Ctrl+G's box lost its keys to the Debug Console's input) */
    const goto = async line => {
        const marker = Object.entries(LINES).find(([, l]) => l === line)?.[0];
        const view = editor().locator('.view-line', { hasText: `// L:${marker}` }).first();
        if (marker && await view.count()) { await view.click({ position: { x: 40, y: 5 } }).catch(() => {}); await waitFor(async () => await statusLine() === line, 2); }
        for (let attempt = 0; attempt < 3 && await statusLine() !== line; attempt++) {
            await L.runCommand(win, 'View: Focus Active Editor Group');
            await win.keyboard.press('Control+p');
            await win.locator('.quick-input-widget input').first().waitFor({ timeout: 5000 }).catch(() => {});
            await win.keyboard.type(`:${line}`);
            await win.keyboard.press('Enter');
            await waitFor(async () => await statusLine() === line, 3);
        }
        return await statusLine() === line;
    };
    const variables = async () => (await win.locator('.debug-variables .monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
    const expandLocals = () => waitFor(async () => {
        const locals = win.locator('.debug-variables .monaco-list-row[aria-expanded="false"]').filter({ hasText: /^\s*Locals\s*$/ }).first();
        if (await locals.count()) await locals.click().catch(() => {});
        return (await variables()).some(v => /^text\b/.test(v));
    }, 20);
    const expandVariable = async name => {
        const row = win.locator('.debug-variables .monaco-list-row[aria-expanded="false"]').filter({ hasText: new RegExp(`^\\s*${name}\\b`) }).first();
        if (await row.count()) await row.click().catch(() => {});
        await win.waitForTimeout(700); // deliberate: the children are fetched from the adapter (a short pause; the rows are read after)
    };
    /** Types an expression into the Debug Console's input and returns the rows that came after it */
    const repl = async expression => {
        await L.runCommand(win, 'Debug: Focus on Debug Console View');
        const before = (await win.locator('.repl .monaco-list-row').allInnerTexts().catch(() => [])).length;
        const input = win.locator('.repl-input-wrapper .monaco-editor textarea, .repl-input-wrapper .native-edit-context').first();
        await input.click({ timeout: 2000 }).catch(() => {}); // the Focus command already puts the keyboard there
        await win.keyboard.type(expression);
        await win.keyboard.press('Enter');
        await waitFor(async () => (await win.locator('.repl .monaco-list-row').allInnerTexts().catch(() => [])).length >= before + 2, 8);
        const rows = await win.locator('.repl .monaco-list-row').allInnerTexts().catch(() => []);
        return rows.slice(before).join(' | ').replace(/\s+/g, ' ');
    };
    const breakpointRows = async () => {
        await L.runCommand(win, 'Debug: Focus on Breakpoints View');
        return (await win.locator('.debug-breakpoints .monaco-list-row').allInnerTexts().catch(() => [])).map(x => x.replace(/\s+/g, ' ').trim());
    };
    /** Remove All Breakpoints through the Breakpoints view's own title button (the palette entry left breakpoints behind) */
    const removeAll = async () => {
        await L.runCommand(win, 'Debug: Focus on Breakpoints View');
        const pane = win.locator('.pane').filter({ has: win.locator('.debug-breakpoints') }).first();
        await pane.hover().catch(() => {});
        const button = pane.locator('.pane-header .codicon-close-all, .pane-header [aria-label="Remove All Breakpoints"]').first();
        if (await button.count()) await button.click().catch(() => {});
        else await L.runCommand(win, 'Debug: Remove All Breakpoints');
        await waitFor(async () => !(await breakpointRows()).some(r => /Program\.cs/.test(r)), 5);
    };
    const f5 = async () => {
        await L.runCommand(win, 'Debug: Start Debugging');
        const t = Date.now();
        const stopped = await waitFor(paused, 180);
        return { stopped, seconds: Math.round((Date.now() - t) / 100) / 10, line: await statusLine() };
    };
    /** Each step on its own (a failed step resets the workspace and stops debugging): Program.cs open, only a breakpoint on `line`, F5 */
    const fresh = async line => {
        await stopDebugging(ctx);
        await removeAll();
        await quickOpen(ctx, 'Hello/Program.cs');
        await goto(line);
        await L.runCommand(win, 'View: Focus Active Editor Group');
        await win.keyboard.press('F9');
        return f5();
    };
    return { waitFor, toolbar, paused, statusLine, editor, goto, variables, expandLocals, expandVariable, repl, f5, fresh, removeAll, breakpointRows };
}

export default {
    id: 'S-sharpdbg-probe', title: `Probe: #165 gaps in VS Code with ${ALT ? process.env.PW_DEBUG_ADAPTER : 'netcoredbg'}`,
    from: 'fixture:debug-console', fixture: { folder: 'Hello', settings: { 'shinobi.debug.console': 'internalConsole' }, files: { 'Hello/Program.cs': PROGRAM } },
    leaves: 'Hello, nothing running',
    launch: { csharp: 'open-vsx', args: ['--password-store=basic'] },
    steps: [
        {
            id: s(1), title: 'Hello the startup project; Program.cs open; a breakpoint on L:locals; F5 stops there', budget: 420,
            run: async ctx => {
                const { win, L } = ctx;
                const t = tools(ctx);
                const restore = await runOutside('dotnet', ['build', 'Demo.slnx'], { cwd: ctx.ws.folder, seconds: 200 });
                if (restore.code !== 0) ctx.note(`dotnet build: ${restore.out.slice(-500)}`);
                const tree = await ctx.tree();
                await L.expandPath(win, tree, ['Demo']);
                let labels = [];
                await ctx.waitFor(async () => (labels = await L.menuLabels(win, tree, 'Hello')).includes('Set as Startup Project'), 40, 2000);
                if (labels.includes('Set as Startup Project')) await L.contextMenu(win, tree, 'Hello', ['Set as Startup Project']);
                for (let i = 0; i < 3 && !(await L.editorTabs(win)).includes('Program.cs'); i++) {
                    await win.keyboard.press('Control+p');
                    await win.keyboard.type('Program.cs');
                    await win.waitForTimeout(1200); // deliberate: Quick Open's list fills (a pause of the retry loop)
                    await win.keyboard.press('Enter');
                    await ctx.waitFor(async () => (await L.editorTabs(win)).includes('Program.cs'), 3, 250);
                }
                await t.goto(LINES.locals);
                await win.keyboard.press('F9');
                const r = await t.f5();
                ctx.record('f5-stops-at-the-breakpoint', r.stopped && r.line === LINES.locals, json(r));
            },
            expect: recorded(['f5-stops-at-the-breakpoint']),
        },
        {
            id: s(2), title: 'Variables and the Debug Console: Nullable<T>, a string\'s members, statics, [DebuggerDisplay], [DebuggerTypeProxy], LINQ', budget: 240,
            run: async ctx => {
                const t = tools(ctx);
                await t.expandLocals();
                const vars = await t.variables();
                ctx.record('variables', vars.some(v => /^text\b/.test(v)), json(vars));
                ctx.record('debuggerdisplay-in-variables', vars.some(v => /Order 42 \(4 lines\)/.test(v)), json(vars.filter(v => /^order\b/.test(v))));
                await t.expandVariable('basket');
                const afterBasket = await t.variables();
                ctx.record('debuggertypeproxy-in-variables', afterBasket.some(v => /ProxyCount/.test(v)), json(afterBasket));
                await t.expandVariable('counter');
                const afterCounter = await t.variables();
                ctx.record('static-members-node', afterCounter.some(v => /Static members/.test(v)), json(afterCounter));
                for (const [slug, expression, expected] of [
                    ['string-length', 'text.Length', /\b5\b/], ['nullable-value', 'maybe.Value', /\b5\b/], ['nullable-hasvalue', 'none.HasValue', /false/],
                    ['static-field', 'Counter.Instances', /\b3\b/], ['linq', 'order.Lines.Where(x => x > 2).Count()', /\b2\b/], ['interpolation', '$"{order.Id}-{text}"', /42-hello/],
                ]) {
                    const out = await t.repl(expression);
                    ctx.record(slug, expected.test(out.replace(expression, '')), out.slice(0, 300));
                }
            },
            expect: recorded(['variables', 'debuggerdisplay-in-variables', 'debuggertypeproxy-in-variables', 'static-members-node', 'string-length', 'nullable-value', 'nullable-hasvalue', 'static-field', 'linq', 'interpolation']),
        },
        {
            id: s(3), title: 'A logpoint in the loop (Debug: Add Logpoint...), then Run to Cursor (Debug: Run to Cursor) after the loop', budget: 180,
            run: async ctx => {
                const { win, L } = ctx;
                const t = tools(ctx);
                const start = await t.fresh(LINES.first);
                ctx.note(`start: ${json(start)}`);
                await t.removeAll();
                await quickOpen(ctx, 'Hello/Program.cs');
                await t.goto(LINES.loop);
                await L.runCommand(win, 'Debug: Add Logpoint...');
                await win.locator('.breakpoint-widget').first().waitFor({ timeout: 5000 }).catch(() => {});
                await win.keyboard.type('LOGPOINT i={i}');
                await win.keyboard.press('Enter');
                ctx.note(`breakpoints with the logpoint: ${json(await t.breakpointRows())}`);
                await quickOpen(ctx, 'Hello/Program.cs');
                ctx.note(`cursor moved: ${await t.goto(LINES.cursor)}`);
                const before = Date.now();
                await L.runCommand(win, 'Debug: Run to Cursor');
                const reached = await t.waitFor(async () => await t.paused() && await t.statusLine() === LINES.cursor, 20);
                ctx.record('run-to-cursor', reached, `line ${await t.statusLine()} (cursor ${LINES.cursor}) after ${Date.now() - before} ms`);
                const text = await debugConsoleText(ctx, 'LOGPOINT');
                const logs = text.split('\n').filter(l => /LOGPOINT/.test(l));
                ctx.record('logpoint', logs.length >= 10 && /i=9/.test(text), json(logs.slice(-3)));
                ctx.record('logpoint-did-not-stop', reached, 'a stop in the loop would have stopped Run to Cursor before the cursor');
                await debugConsoleText(ctx, '');
            },
            expect: recorded(['run-to-cursor', 'logpoint', 'logpoint-did-not-stop']),
        },
        {
            id: s(4), title: 'Exception: the "all" filter ticked while paused; Continue stops at IOE-MARK with its message in the exception widget', budget: 180,
            run: async ctx => {
                const { win, L } = ctx;
                const t = tools(ctx);
                ctx.note(`start: ${json(await t.fresh(LINES.first))}`);
                await t.removeAll();
                await L.runCommand(win, 'Debug: Focus on Breakpoints View');
                const row = win.locator('.debug-breakpoints .monaco-list-row').filter({ hasText: new RegExp(`^\\s*${FILTER_ALL}`) }).first();
                await row.waitFor({ timeout: 10000 }).catch(() => {});
                const rows = (await win.locator('.debug-breakpoints .monaco-list-row').allInnerTexts().catch(() => [])).map(x => x.trim());
                ctx.record('filters-shown', await row.count() > 0, json(rows));
                await row.locator('input[type=checkbox], .monaco-checkbox, [role=checkbox]').first().click().catch(() => {});
                await win.waitForTimeout(500); // deliberate: VS Code sends setExceptionBreakpoints on the tick
                await L.runCommand(win, 'Debug: Continue');
                const widget = await t.waitFor(async () => /MARK/.test(await win.locator('.exception-widget').allInnerTexts().then(x => x.join(' ')).catch(() => '')), 20);
                const text = (await win.locator('.exception-widget').allInnerTexts().catch(() => [])).join(' ').replace(/\s+/g, ' ');
                ctx.record('exception-widget-message', widget && /IOE-MARK caught in user code/.test(text), text.slice(0, 300));
                ctx.record('exception-stop-line', await t.statusLine() === LINES.ioe, `line ${await t.statusLine()} (throw ${LINES.ioe})`);
                await row.locator('input[type=checkbox], .monaco-checkbox, [role=checkbox]').first().click().catch(() => {});
                ctx.record('stop', await stopDebugging(ctx));
            },
            expect: recorded(['filters-shown', 'exception-widget-message', 'exception-stop-line', 'stop']),
        },
        {
            id: s(5), title: 'Hit count: Debug: Add Conditional Breakpoint... on the loop, Hit Count 3; F5 stops with i = 2', budget: 300,
            run: async ctx => {
                const { win, L } = ctx;
                const t = tools(ctx);
                await stopDebugging(ctx);
                await t.removeAll();
                await quickOpen(ctx, 'Hello/Program.cs');
                await t.goto(LINES.loop);
                await L.runCommand(win, 'Debug: Add Conditional Breakpoint...');
                const widget = win.locator('.breakpoint-widget').first();
                await widget.waitFor({ timeout: 5000 }).catch(() => {});
                // the widget's kind: Expression / Hit Count / Log Message (a select box)
                const select = widget.locator('select').first();
                if (await select.count()) await select.selectOption({ label: 'Hit Count' }).catch(async () => {
                    await select.focus(); await win.keyboard.press('ArrowDown'); await win.keyboard.press('Enter');
                });
                await widget.locator('.inputContainer, .monaco-editor').first().click().catch(() => {});
                await win.keyboard.type('3');
                await win.keyboard.press('Enter');
                ctx.note(`breakpoints: ${json(await t.breakpointRows())}`);
                const r = await t.f5();
                const out = r.stopped ? await t.repl('i') : '';
                ctx.record('hit-count-stops-at-the-third-hit', r.stopped && r.line === LINES.loop && /\b2\b/.test(out.replace(/^i\b/, '')), `${json(r)} i: ${out}`);
                await t.removeAll();
                ctx.record('stop', await stopDebugging(ctx));
            },
            expect: recorded(['hit-count-stops-at-the-third-hit', 'stop']),
        },
    ],
};
