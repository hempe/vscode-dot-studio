// Helpers for the checks of the Testing view (VS Code's own view: plain DOM in the window, not a webview). Rows are read with their
// place in the tree (the names of their parents), so tests of the same name in several projects (FailsOnPurpose, SumsTheLines) are told
// apart: a key is `Project > Namespace > Class > Test`, as the view nests them.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { runCommand } from './lib.mjs';

export const STATES = /testing-(passed|failed|errored|error|queued|running|skipped|unset)-icon/;

export function testingView(win) {
    const tab = win.locator('.activitybar [role=tab]:has(a[aria-label^="Testing"])');
    const list = win.locator('.part.sidebar .pane-body .monaco-list').first();
    const rows = win.locator('.part.sidebar .pane-body .monaco-list-row');

    const show = async () => {
        if (await tab.getAttribute('aria-expanded') !== 'true') await tab.click();
        await win.waitForTimeout(500);
    };
    const rowTexts = () => rows.allInnerTexts().catch(() => []);
    const notBuilt = async () => (await rowTexts()).filter(t => t.includes('not built yet')).length;

    /** The focused row: its level, name (without a run's duration), description and state */
    const focused = () => win.locator('.part.sidebar .pane-body .monaco-list-row.focused').first().evaluate(e => {
        // The label holds the name and, in a span of its own, the description and a run's duration ("not built yet", "8.0ms")
        const description = e.querySelector('.test-label-description');
        const label = description?.parentElement ?? e.querySelector('.label-name');
        const name = label ? [...label.childNodes].filter(n => n !== description).map(n => n.textContent).join('') : e.innerText;
        return {
            index: e.getAttribute('data-index'),
            level: Number(e.getAttribute('aria-level') ?? 0),
            expanded: e.getAttribute('aria-expanded'),
            name: name.replace(/\s+/g, ' ').trim(),
            description: (description?.textContent ?? '').replace(/\s+/g, ' ').trim(),
            text: e.innerText.replace(/\s+/g, ' ').trim(),
            state: [...e.querySelectorAll('.codicon')].map(c => c.className).join(' ').match(/testing-(passed|failed|errored|error|queued|running|skipped|unset)-icon/)?.[1] ?? '',
        };
    }, undefined, { timeout: 2000 }).catch(() => undefined);

    /**
     * Every row of the view, in tree order, opened down to the leaves: { key (the names from the top, joined by ' > '), name, level,
     * description, state }. The list is virtual (only the rows on screen are in the page), so it is walked with the keys: the focused
     * row is read, opened with Right when it is closed, then Down; the walk ends when Down no longer moves.
     */
    const walk = async (steps = 200) => {
        await show();
        const entries = [];
        const stack = [];
        await list.focus();
        await win.keyboard.press('Home');
        await win.waitForTimeout(150);
        let last;
        for (let i = 0; i < steps; i++) {
            const row = await focused();
            if (!row) break;
            if (last && row.index === last.index) break;
            last = row;
            stack.length = Math.max(0, row.level - 1);
            stack.push(row.name);
            entries.push({ ...row, key: stack.join(' > ') });
            if (row.expanded === 'false') {
                await win.keyboard.press('ArrowRight');
                // A busy machine draws the opened row's children late
                await win.waitForTimeout(200);
            }
            await win.keyboard.press('ArrowDown');
            await win.waitForTimeout(40);
        }
        if (process.env.PW_VERBOSE) console.log(JSON.stringify(entries.map(e => `${e.key} [${e.state}] ${e.description}`)));
        return entries;
    };

    /** The leaves (tests and cases) of a walk whose key starts with one of the prefixes (all when none is given) */
    const leaves = (entries, ...prefixes) => entries.filter((e, i) => (entries[i + 1]?.level ?? 0) <= e.level
        && (prefixes.length === 0 || prefixes.some(prefix => e.key.startsWith(prefix))));

    /** The entries of a walk whose name (the row's label) is `name` */
    const named = (entries, name) => entries.filter(e => e.name === name);

    const waitFor = async (condition, seconds) => {
        for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
            if (await condition()) return true;
            await win.waitForTimeout(500);
        }
        return false;
    };

    /** A run is going on: the view's Cancel button shows */
    const running = () => win.locator('.part.sidebar .codicon-testing-cancel-icon, .part.sidebar [aria-label^="Cancel Test Run"]').first().isVisible().catch(() => false);
    /** Waits until a run started (or `startSeconds` passed) and then until it ended */
    const waitForRunEnd = async (seconds = 300, startSeconds = 20) => {
        if (!await waitFor(running, startSeconds)) console.log(`      (no Cancel Test Run button seen within ${startSeconds} s: the run ended already or did not start)`);
        const ended = await waitFor(async () => !await running(), seconds);
        await win.waitForTimeout(1000);
        return ended;
    };

    /** Test: Clear All Results: every row back to "not run" */
    const clearResults = async () => {
        await runCommand(win, 'Test: Clear All Results');
        await win.waitForTimeout(1000);
    };

    /** The row's inline action (hovered: "Run Test", "Debug Test"), else the same entry of its context menu */
    const rowAction = async (row, label) => {
        await row.scrollIntoViewIfNeeded().catch(() => {});
        await row.hover();
        await win.waitForTimeout(400);
        const action = row.locator(`.action-label[aria-label^="${label}"]`).first();
        if (await action.isVisible().catch(() => false)) {
            await action.click();
            return;
        }
        await row.click({ button: 'right' });
        const item = win.locator('.context-view .monaco-menu:visible .action-item').filter({ has: win.locator('.action-label', { hasText: new RegExp(`^${label}$`) }) }).last();
        await item.waitFor({ timeout: 8000 });
        await win.waitForTimeout(600);
        await item.hover();
        await win.waitForTimeout(200);
        await item.click();
    };

    /**
     * The row of `key` (as in a walk) brought into view: the walk is repeated up to that row and the focused row returned. The key's
     * names are matched in order, from the top
     */
    const rowOf = async key => {
        const wanted = key.split(' > ');
        await show();
        await list.focus();
        await win.keyboard.press('Home');
        await win.waitForTimeout(150);
        const stack = [];
        let last;
        for (let i = 0; i < 300; i++) {
            const row = await focused();
            if (!row || (last && row.index === last.index)) break;
            last = row;
            stack.length = Math.max(0, row.level - 1);
            stack.push(row.name);
            if (stack.join(' > ') === wanted.join(' > ')) return win.locator('.part.sidebar .pane-body .monaco-list-row.focused').first();
            // only the rows on the way are opened
            if (row.expanded === 'false' && wanted.slice(0, stack.length).join(' > ') === stack.join(' > ')) {
                await win.keyboard.press('ArrowRight');
                await win.waitForTimeout(200);
            }
            await win.keyboard.press('ArrowDown');
            await win.waitForTimeout(40);
        }
        throw new Error(`no row ${key} in the Testing view`);
    };

    /** The text of every terminal in the window: the Test Results panel shows a run's output in one */
    const outputText = async () => (await win.locator('.xterm-rows').allInnerTexts().catch(() => [])).join('\n');

    /**
     * The whole output of the last run in the Test Results panel: its terminal draws only the lines on screen, so it is scrolled with the
     * mouse wheel from the top to the end while the lines are collected (lines repeat; this is for searching)
     */
    const resultsOutput = async () => {
        await runCommand(win, 'Focus on Test Results View');
        await win.waitForTimeout(1500);
        const terminals = win.locator('.part.panel .xterm');
        const texts = [];
        for (let i = 0; i < await terminals.count(); i++) {
            const terminal = terminals.nth(i);
            const box = await terminal.boundingBox().catch(() => null);
            if (!box || box.height < 20) continue;
            await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
            for (let j = 0; j < 20; j++) await win.mouse.wheel(0, -5000);
            await win.waitForTimeout(300);
            let previous = '';
            for (let j = 0, same = 0; j < 400 && same < 3; j++) {
                const now = await terminal.locator('.xterm-rows').innerText().catch(() => '');
                same = now === previous ? same + 1 : 0;
                previous = now;
                texts.push(now);
                await win.mouse.wheel(0, Math.max(box.height * 0.7, 60));
                await win.waitForTimeout(120);
            }
        }
        // screens apart by a form feed: a wrapped line is whole in one screen (they overlap), not across two
        return texts.join('\n\f\n');
    };

    /** Runs `start`, waits for the run's end, then walks the view until every leaf `ready(entries)` accepts it; the last walk */
    const runAndRead = async (start, ready, seconds = 300) => {
        await start();
        await waitForRunEnd(seconds);
        let entries = [];
        await waitFor(async () => { entries = await walk(); return ready(entries); }, 60);
        return entries;
    };

    return { tab, list, rows, show, rowTexts, notBuilt, focused, walk, leaves, named, waitFor, running, waitForRunEnd, clearResults, rowAction, rowOf, outputText, resultsOutput, runAndRead };
}

/** A state that is a result (not "not run", queued or running) */
export const hasResult = entry => ['passed', 'failed', 'errored', 'error', 'skipped'].includes(entry?.state);

/** `entries` in a short form for a failure's detail */
export const brief = entries => JSON.stringify(entries.map(e => `${e.key} [${e.state}]`));

/**
 * Linux: what decides whether the C# debugger (vsdbg) can attach to a test host, for the log of a Debug Test that did not stop. vsdbg
 * attaches through the .NET runtime's debugger pipes (clr-debug-pipe-<pid>-*) in the temp folder of the test host, so a test host
 * with another temp folder, the diagnostics switched off (DOTNET_EnableDiagnostics) or another runtime install times out
 * ("Failed to attach to process: Unknown Error: 0x80131c08"); ptrace_scope is listed as well
 */
export function attachDiagnostics() {
    if (process.platform !== 'linux') return '';
    const read = file => { try { return readFileSync(file, 'utf8'); } catch (error) { return `(${error.code})`; } };
    const environ = pid => read(`/proc/${pid}/environ`).split('\0').filter(v => /^(TMPDIR|TMP|TEMP|DOTNET_|COMPlus_|CORECLR_|VSTEST_)/.test(v));
    const exe = pid => { try { return readlinkSync(`/proc/${pid}/exe`); } catch (error) { return `(${error.code})`; } };
    const processes = execFileSync('ps', ['-eo', 'pid=,ppid=,args='], { encoding: 'utf8' }).split('\n').map(l => l.trim())
        .filter(l => /testhost|vsdbg|vstest\.console/i.test(l));
    const lines = [`ptrace_scope ${read('/proc/sys/kernel/yama/ptrace_scope').trim()}`, `TMPDIR of the check: ${process.env.TMPDIR ?? '(unset)'}`];
    for (const line of processes) {
        const pid = line.split(/\s+/)[0];
        lines.push(`${line.slice(0, 220)}\n        exe ${exe(pid)}; env ${JSON.stringify(environ(pid))}`);
    }
    const pipes = dir => { try { return readdirSync(dir).filter(n => /^clr-debug-pipe|^dotnet-diagnostic/.test(n)); } catch { return []; } };
    lines.push(`/tmp: ${JSON.stringify(pipes('/tmp'))}`);
    return lines.join('\n      ');
}
