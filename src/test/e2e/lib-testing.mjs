// Helpers for the checks of the Testing view (VS Code's own view: plain DOM in the window, not a webview). Rows are read with their
// place in the tree (the names of their parents), so tests of the same name in several projects (FailsOnPurpose, SumsTheLines) are told
// apart: a key is `Project > Namespace > Class > Test`, as the view nests them.
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, readlinkSync } from 'node:fs';
import { check, runCommand } from './lib.mjs';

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
                const now = await terminal.locator('.xterm-rows').innerText({ timeout: 1000 }).catch(() => '');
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
 * Linux: watches the processes of a Debug Test (vstest.console, the test host, vsdbg) from the click on, every 250 ms, for the log of
 * a Debug Test that did not stop (CI: "Failed to attach to process: Unknown Error: 0x80131c08", the .NET debugger's timeout). Per
 * process: when it came and went, its parent, executable, runtime (libcoreclr), temp folder and .NET variables, and whether its
 * debugger pipes (clr-debug-pipe-<pid>-*, which vsdbg attaches through) are in /tmp. `stop()` returns the lines.
 */
export function watchAttach() {
    if (process.platform !== 'linux') return { stop: () => '' };
    const started = Date.now();
    const read = file => { try { return readFileSync(file, 'utf8'); } catch (error) { return `(${error.code})`; } };
    const exe = pid => { try { return readlinkSync(`/proc/${pid}/exe`); } catch (error) { return `(${error.code})`; } };
    const seen = new Map();
    const tick = () => {
        let lines = [];
        try { lines = execFileSync('ps', ['-eo', 'pid=,ppid=,args='], { encoding: 'utf8' }).split('\n').map(l => l.trim()).filter(l => /testhost|vsdbg|vstest\.console/i.test(l)); } catch { return; }
        const at = ((Date.now() - started) / 1000).toFixed(1);
        const pipes = (() => { try { return readdirSync('/tmp').filter(n => n.startsWith('clr-debug-pipe-')); } catch { return []; } })();
        const alive = new Set();
        for (const line of lines) {
            const [pid, ppid] = line.split(/\s+/);
            alive.add(pid);
            const entry = seen.get(pid) ?? { pid, ppid, args: line.split(/\s+/).slice(2).join(' ').slice(0, 260), from: at };
            if (!entry.exe) {
                entry.exe = exe(pid);
                entry.env = read(`/proc/${pid}/environ`).split('\0').filter(v => /^(TMPDIR|TMP|TEMP|DOTNET_|COMPlus_|CORECLR_|VSTEST_)/.test(v));
            }
            const coreclr = read(`/proc/${pid}/maps`).split('\n').map(l => l.split(/\s+/).pop()).find(f => /libcoreclr\.so$/.test(f ?? ''));
            if (coreclr) entry.coreclr = coreclr;
            if (pipes.some(n => n.startsWith(`clr-debug-pipe-${pid}-`))) entry.pipes ??= at;
            seen.set(pid, entry);
        }
        for (const entry of seen.values()) if (!alive.has(entry.pid) && !entry.to) entry.to = at;
    };
    tick();
    const timer = setInterval(tick, 250);
    return {
        stop: () => {
            clearInterval(timer);
            tick();
            return [...seen.values()].map(e => `${e.pid} (parent ${e.ppid}, ${e.from} s to ${e.to ?? 'still running'}${e.to ? ' s' : ''}) ${e.args}\n        exe ${e.exe}; runtime ${e.coreclr ?? '(no libcoreclr seen)'}; debugger pipes in /tmp ${e.pipes ? `from ${e.pipes} s` : 'never seen'}; env ${JSON.stringify(e.env)}`).join('\n      ');
        },
    };
}

/**
 * The check that Debug Test of a VSTest test stops at its breakpoint. A known bug on GitHub's Ubuntu runner only (#68): there the
 * test host doesn't wait for the debugger and runs to the end (not reproduced in an Ubuntu 26.04 container with the same SDK and
 * C# extension), so there it is an expected failure (XFAIL, XPASS once fixed); everywhere else a plain check
 */
export function checkVsTestDebugStop(name, ok, detail = '') {
    if (process.env.GITHUB_ACTIONS && process.platform === 'linux') {
        const reason = "#68: the test host doesn't wait for the debugger on GitHub's Ubuntu runner only";
        console.log(`${ok ? 'XPASS' : 'XFAIL'}  ${name}${ok ? ` (${reason}: it stopped, the known bug may be fixed: make it a plain check)` : ` (${reason}) ${detail}`}`);
        return;
    }
    check(name, ok, detail);
}
