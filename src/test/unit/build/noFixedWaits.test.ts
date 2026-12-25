/**
 * Unit tests wait for the thing, never for a fixed time (docs/roadmap.md 1.6). A test that sleeps 150 ms and then asserts once
 * fails on a slow CI runner as soon as the awaited effect takes 160 ms. This test scans the unit tests for that shape:
 *
 * - a sleep: `setTimeout(resolve, n)` / `new Promise(r => setTimeout(r, n))`, or a call of a helper defined with one on the same
 *   line (`const settle = () => new Promise(r => setTimeout(r, 100));` makes every `await settle()` a sleep too),
 * - followed within {@link WINDOW} lines by an `expect(` with no `waitFor` in between.
 *
 * Fix it with `waitFor(() => expect(...))` from `@testing-library/react` (waits until the assertion passes, with a deadline) or
 * with Vitest's fake timers (`vi.useFakeTimers()` + `await vi.advanceTimersByTimeAsync(ms)`) when the test waits for a timer of
 * the code under test. A sleep that is meant (it simulates slow work in a mock, or the test checks that something did NOT happen)
 * carries `// deliberate: <why>` on its line; on a helper's definition the comment covers all its calls. A sleep on a line with
 * `for (` / `while (`, or right inside a block opened by one, is the pause of a polling loop (check, wait, check again) and is fine.
 */
import { describe, expect, it } from "vitest";

import { existsSync, readdirSync, readFileSync } from 'fs';
import { join, relative, resolve } from 'path';

/** How many lines after a sleep an `expect(` counts as "the assertion it waited for" */
const WINDOW = 5;

const SLEEP = /setTimeout\(\s*(resolve|res|r|done)\s*,/;
const HELPER = /(?:const|let|function)\s+(\w+)\s*(?:=|\()[^\n]*setTimeout\(\s*(?:resolve|res|r|done)\s*,/;
const DELIBERATE = /\/\/\s*deliberate:/;
const POLLING = /\b(for|while)\s*\(/;

/** The sleeps in a test file's source that are followed by an assertion without a waitFor: `line: text` for each */
export function fixedWaits(source: string): string[] {
    const lines = source.split('\n');
    const helpers = new Map<string, boolean>(); // name → deliberate
    for (const line of lines) {
        const m = HELPER.exec(line);
        if (m) helpers.set(m[1], DELIBERATE.test(line));
    }
    const calls = [...helpers].filter(([, deliberate]) => !deliberate).map(([name]) => name);
    const helperCall = calls.length ? new RegExp(`\\b(?:${calls.join('|')})\\(`) : undefined;
    const found: string[] = [];
    lines.forEach((line, i) => {
        const polling = POLLING.test(line) || (i > 0 && POLLING.test(lines[i - 1]) && /\{\s*$/.test(lines[i - 1]));
        if (DELIBERATE.test(line) || polling || HELPER.test(line)) return;
        if (!SLEEP.test(line) && !helperCall?.test(line)) return;
        for (const next of lines.slice(i + 1, i + 1 + WINDOW)) {
            if (/\bwaitFor\b/.test(next)) return;
            if (/\bexpect\(/.test(next)) { found.push(`${i + 1}: ${line.trim()}`); return; }
        }
    });
    return found;
}

/**
 * The Playwright checks (src/test/e2e/*.mjs) the same way. A sleep there is `win.waitForTimeout(n)`, a `sleep(...)` / `setTimeout`
 * promise, or a call of a helper defined with one; the assertion is a `check(` (lib.mjs) or a plain `expect(` / `verify(`. A wait in
 * between, or on the assertion's line, makes it fine: `waitFor...(` (Playwright's and lib.mjs's), `settle(`, `expect.poll`, `toPass`,
 * `checkEventually(`, `await expect(` (a locator assertion retries until its timeout), `until...(` and other one-line polling helpers
 * of a check (`const until = async (fn, s) => { for (...) ... }`). The rest of the sleep's own line counts as the
 * first line after it. Fix: `checkEventually` / `verify(... expect.poll ...)` from expect.mjs, or a lib.mjs wait for the state.
 * `// deliberate: <why>` and polling loops pass as in the unit tests.
 */
const E2E_SLEEP = /\.waitForTimeout\(|(?<![\w.])sleep\(|setTimeout\(\s*(?:resolve|res|r|done)\s*,/;
// the chain: ctx.file(...) waits for a file's content; an assertion is a step's `check: async ctx => ...` or a `ctx.record(...)`
const E2E_WAIT = /\bwaitFor\w*\(|\buntil\w*\(|\bsettle\(|\.poll\(|\.toPass\(|\bcheckEventually\(|\bpasses\(|await\s+expect\(|\bctx\.file\(/;
const E2E_ASSERT = /(?<!function\s+)\bcheck\(|\bexpect\(|\bverify\(|\bcheck:\s*async\b|\.record\(/;

export function e2eFixedWaits(source: string): string[] {
    const lines = source.split('\n');
    const helpers = new Map<string, boolean>(); // name → no sleep of its own (deliberate, or a polling loop: `until`)
    for (const line of lines) {
        const m = HELPER.exec(line);
        if (m) helpers.set(m[1], DELIBERATE.test(line) || POLLING.test(line));
    }
    const calls = [...helpers].filter(([, fine]) => !fine).map(([name]) => name);
    const pollers = [...helpers].filter(([, fine]) => fine).map(([name]) => name);
    const pollerCall = pollers.length ? new RegExp(`(?<![\\w.])(?:${pollers.join('|')})\\(`) : undefined;
    const helperCall = calls.length ? new RegExp(`(?<![\\w.])(?:${calls.join('|')})\\(`) : undefined;
    const found: string[] = [];
    lines.forEach((line, i) => {
        const code = line.replace(/\/\/.*$/, '');
        const polling = POLLING.test(code) || (i > 0 && POLLING.test(lines[i - 1]) && /\{\s*$/.test(lines[i - 1]));
        if (DELIBERATE.test(line) || polling || HELPER.test(line) || /^\s*(\*|\/\*)/.test(line)) return;
        const sleep = E2E_SLEEP.exec(code) ?? helperCall?.exec(code);
        if (!sleep) return;
        const rest = code.slice(sleep.index + sleep[0].length).replace(/^[^)]*\)\s*;?/, '');
        for (const next of [rest, ...lines.slice(i + 1, i + 1 + WINDOW)]) {
            if (E2E_WAIT.test(next) || pollerCall?.test(next)) return;
            if (E2E_SLEEP.test(next)) return; // the next sleep is looked at on its own
            if (E2E_ASSERT.test(next)) { found.push(`${i + 1}: ${line.trim()}`); return; }
        }
    });
    return found;
}

/** `toPass(` calls without a `timeout` in their arguments (Playwright's toPass has no default timeout: it retries forever) */
export function toPassWithoutTimeout(source: string): string[] {
    const found: string[] = [];
    const lines = source.split('\n');
    lines.forEach((line, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        for (const m of line.matchAll(/\.toPass\(/g)) {
            // the arguments up to the matching parenthesis, over the following lines too
            const text = [line.slice(m.index + m[0].length), ...lines.slice(i + 1, i + 10)].join('\n');
            let depth = 1, end = 0;
            while (end < text.length && depth > 0) { if (text[end] === '(') depth++; else if (text[end] === ')') depth--; end++; }
            if (!/\btimeout\b/.test(text.slice(0, end))) found.push(`${i + 1}: ${line.trim()}`);
        }
    });
    return found;
}

/**
 * The source with comments, strings, template-literal text and regex literals blanked out (same length, newlines kept), so brackets
 * and calls can be matched in code only. A template literal's `${...}` stays code.
 */
export function codeOnly(source: string): string {
    const out = source.split('');
    const blank = (from: number, to: number) => { for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' '; };
    const templates: number[] = []; // the brace depth at which each open `${` of a template literal goes back to its text
    let depth = 0;
    let i = 0;
    let lastCode = ''; // the last code character that is not a space: tells a regex literal from a division
    const n = source.length;
    const templateText = () => { // from i (in a template's text) to its end or its next `${`
        const start = i;
        while (i < n && source[i] !== '`') {
            if (source[i] === '\\') { i += 2; continue; }
            if (source[i] === '$' && source[i + 1] === '{') { blank(start, i); i += 2; templates.push(depth); depth++; lastCode = '{'; return; }
            i++;
        }
        blank(start, i);
        i++; // the closing backtick
        lastCode = '`';
    };
    while (i < n) {
        const c = source[i];
        if (c === '/' && source[i + 1] === '/') { const e = source.indexOf('\n', i); const end = e < 0 ? n : e; blank(i, end); i = end; continue; }
        if (c === '/' && source[i + 1] === '*') { const e = source.indexOf('*/', i + 2); const end = e < 0 ? n : e + 2; blank(i, end); i = end; continue; }
        if (c === '"' || c === "'") {
            let j = i + 1;
            while (j < n && source[j] !== c && source[j] !== '\n') j += source[j] === '\\' ? 2 : 1;
            blank(i + 1, j); i = j + 1; lastCode = c; continue;
        }
        if (c === '`') { i++; templateText(); continue; }
        if (c === '/' && (lastCode === '' || /[(,=:[!&|?{};+\-*%<>~^]/.test(lastCode) || /\b(return|typeof|of|in)\s*$/.test(source.slice(Math.max(0, i - 8), i)))) {
            let j = i + 1, inClass = false;
            while (j < n && source[j] !== '\n' && (inClass || source[j] !== '/')) {
                if (source[j] === '\\') j++;
                else if (source[j] === '[') inClass = true;
                else if (source[j] === ']') inClass = false;
                j++;
            }
            blank(i + 1, j); i = j + 1; lastCode = '/'; continue;
        }
        if (c === '{') depth++;
        if (c === '}') {
            depth--;
            if (templates.length && templates[templates.length - 1] === depth) { templates.pop(); i++; templateText(); continue; }
        }
        if (!/\s/.test(c)) lastCode = c;
        i++;
    }
    return out.join('');
}

/** The index just past the bracket that closes the one at `open` (in code from {@link codeOnly}) */
function closing(code: string, open: number): number {
    const pairs: Record<string, string> = { '(': ')', '{': '}', '[': ']' };
    const stack: string[] = [];
    for (let k = open; k < code.length; k++) {
        const c = code[k];
        if (pairs[c]) stack.push(pairs[c]);
        else if (c === ')' || c === '}' || c === ']') { stack.pop(); if (!stack.length) return k + 1; }
    }
    return code.length;
}

/** Playwright locator (and page) reads that wait for their element up to the action timeout, which the checks leave unset: forever */
const WAITING_READ = /\.(innerText|innerHTML|textContent|inputValue|getAttribute|isChecked|isEnabled|isDisabled|isEditable|evaluate)\s*\(/g;
/** Names the checks give a page, frame or the Electron app: their `evaluate` runs at once; a locator's waits for its element */
const PAGE_LIKE = /^(win|app|page|frame|f|manager|tree|wiz|pane|webview|electronApp)$/;
/** A polling loop of a check's own: a `for` / `while` that pauses (its reads are probes too); a `for...of` / `for...in` goes over items */
const LOOP = /(?<![\w$])(?:for|while)\s*\(/g;
/** A probe: the arguments of a polling call (its callback), or a check's own `function waitFor...` / `function until...` */
const PROBE_CALL = /(?<![\w$])(?:waitFor(?!Timeout|Function|Selector|Event|LoadState|URL|Navigation|Request|Response)\w*|until\w*|checkEventually|passes)\s*\(|\.poll\s*\(/g;
/** A check's own polling helper as an arrow function: `const waitForRoot = async (win, name) => ...` */
const PROBE_ARROW = /(?:const|let)\s+(?:waitFor|until)\w*\s*=\s*(?:async\s*)?(?:\([^()]*(?:\([^()]*\)[^()]*)*\)|\w+)\s*=>\s*/g;
/** Code that runs in the page (`el.getAttribute` there is the DOM's and does not wait) */
const IN_PAGE = /\.(?:evaluate|evaluateAll|evaluateHandle|\$eval|\$\$eval|waitForFunction)\s*\(/g;

/**
 * Locator reads without a `timeout` inside a probe: the arguments of `waitFor...(` / `until...(` / `checkEventually(` / `passes(` /
 * `expect.poll(` (the callback polled), the body of a check's own `waitFor...` / `until...` helper, or a `for` / `while` loop that
 * pauses (a polling loop). Such a read (`innerText()`, `textContent()`, `getAttribute()`, `inputValue()`, `isChecked()`, a
 * locator's `evaluate()`, ...) waits for its element without a limit when it is not there, so the probe never returns and a 15 s
 * wait hangs until the check's budget; a `.catch()` does not help (it only catches the error at the end). Each gets a short
 * `{ timeout }` (500-2000 ms; `evaluate(fn, arg, { timeout })`) so the probe returns and the poll goes on. `isVisible()` and
 * `count()` do not wait and pass; so do the `evaluate` of a page, frame or the app ({@link PAGE_LIKE}) and the code it runs in the page.
 */
export function probeReadSites(source: string): ProbeRead[] {
    const code = codeOnly(source);
    const regions: Array<[number, number]> = [];
    for (const m of code.matchAll(PROBE_CALL)) {
        const open = m.index + m[0].length - 1;
        if (/\bfunction\s+$/.test(code.slice(Math.max(0, m.index - 12), m.index))) { // a helper's definition: parameters and body
            const body = code.indexOf('{', closing(code, open));
            if (body >= 0) regions.push([open, closing(code, body)]);
        } else {
            regions.push([open, closing(code, open)]);
        }
    }
    for (const m of code.matchAll(LOOP)) {
        const header = closing(code, m.index + m[0].length - 1);
        if (/^\(\s*(?:const|let|var)?\s*[\w$[\]{}, ]+\s+(?:of|in)\s/.test(code.slice(m.index + m[0].length - 1, header))) continue; // goes over items
        const next = code.slice(header).search(/\S/) + header;
        let end: number;
        if (code[next] === '{') end = closing(code, next);
        else { const e = code.indexOf('\n', next); end = e < 0 ? code.length : e; }
        if (E2E_SLEEP.test(code.slice(m.index, end))) regions.push([m.index, end]);
    }
    for (const m of code.matchAll(PROBE_ARROW)) {
        const start = m.index + m[0].length;
        if (code[start] === '{') regions.push([start, closing(code, start)]);
        else { const e = code.indexOf('\n', start); regions.push([start, e < 0 ? code.length : e]); }
    }
    const inPage = [...code.matchAll(IN_PAGE)].map(m => {
        const open = m.index + m[0].length - 1;
        return [open, closing(code, open)] as const;
    });
    const reads: ProbeRead[] = [];
    for (const m of code.matchAll(WAITING_READ)) {
        const at = m.index;
        if (!regions.some(([a, b]) => at >= a && at < b) || inPage.some(([a, b]) => at >= a && at < b)) continue;
        if (m[1] === 'evaluate') { // a locator's evaluate waits for its element; a page's, a frame's or the app's does not
            const receiver = /([\w$]+)\s*$/.exec(code.slice(Math.max(0, at - 40), at));
            if (receiver && PAGE_LIKE.test(receiver[1])) continue;
        }
        const open = at + m[0].length - 1;
        const close = closing(code, open);
        if (!/\btimeout\b/.test(code.slice(open, close))) reads.push({ name: m[1], at, open, close });
    }
    return reads;
}

/** A read found by {@link probeReadSites}: the method, where it starts and its argument list's brackets (`(` at open, `)` before close) */
export interface ProbeRead { name: string; at: number; open: number; close: number }

/** {@link probeReadSites} as `line: text`, one entry per line */
export function probeReadsWithoutTimeout(source: string): string[] {
    const lines = source.split('\n');
    const found = new Set<string>();
    for (const read of probeReadSites(source)) {
        const line = source.slice(0, read.at).split('\n').length;
        found.add(`${line}: ${lines[line - 1].trim()}`);
    }
    return [...found];
}

/** The checks and their helpers: the .mjs files of the folder and of its lib/ (lib.mjs's modules), and the chain's (its runner, chapters,
 *  side tours, steps-lib.mjs and the packages' helpers) */
export function e2eFiles(dir: string): string[] {
    const mjs = (folder: string) => existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.mjs')).map(name => join(folder, name)) : [];
    const chain = join(dir, 'chain');
    return [...mjs(dir), ...mjs(join(dir, 'lib')), ...['', 'runner', 'scenario', 'side', 'helpers'].flatMap(sub => mjs(join(chain, sub)))];
}

function testFiles(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return entry.name === 'node_modules' || entry.name === 'e2e' ? [] : testFiles(path);
        return /\.(test|spec)\.tsx?$/.test(entry.name) ? [path] : [];
    });
}

describe('no fixed waits in unit tests', () => {
    it('finds a sleep followed by an assertion, through a helper too', () => {
        expect(fixedWaits('await new Promise(resolve => setTimeout(resolve, 100));\nexpect(x).toBe(1);')).toHaveLength(1);
        expect(fixedWaits('const settle = () => new Promise(r => setTimeout(r, 150));\nit("a", async () => {\n    await settle();\n    expect(x).toBe(1);\n});'))
            .toEqual(['3: await settle();']);
    });

    it('lets waitFor, deliberate sleeps, polling loops and sleeps without an assertion pass', () => {
        expect(fixedWaits('await new Promise(r => setTimeout(r, 10)); // deliberate: checks nothing more arrives\nexpect(x).toBe(1);')).toEqual([]);
        expect(fixedWaits('const settle = () => new Promise(r => setTimeout(r, 0)); // deliberate: flush\nawait settle();\nexpect(x).toBe(1);')).toEqual([]);
        expect(fixedWaits('for (let i = 0; i < 100 && !ready; i++) await new Promise(r => setTimeout(r, 10));\nexpect(ready).toBe(true);')).toEqual([]);
        expect(fixedWaits('while (!ready) {\n    await new Promise(r => setTimeout(r, 5));\n}\nexpect(ready).toBe(true);')).toEqual([]);
        expect(fixedWaits('await new Promise(r => setTimeout(r, 10));\nawait waitFor(() => expect(x).toBe(1));')).toEqual([]);
        expect(fixedWaits('await new Promise(r => setTimeout(r, 10));\na();\nb();\nc();\nd();\ne();\nexpect(x).toBe(1);')).toEqual([]);
    });

    it('no unit test sleeps a fixed time and then asserts once (use waitFor or fake timers, or mark it // deliberate: why)', () => {
        const src = resolve(__dirname, '../../..');
        const offenders = testFiles(src).filter(file => file !== __filename).flatMap(file =>
            fixedWaits(readFileSync(file, 'utf8')).map(hit => `${relative(src, file)}:${hit}`));
        expect(offenders).toEqual([]);
    });
});

describe('no fixed waits in the Playwright checks', () => {
    it('finds a waitForTimeout, sleep or setTimeout followed by a check or expect, on the same line too', () => {
        expect(e2eFixedWaits("await win.waitForTimeout(1500);\ncheck('saved', ok);")).toEqual(['1: await win.waitForTimeout(1500);']);
        expect(e2eFixedWaits("await win.keyboard.press('Enter'); await win.waitForTimeout(800); check('x', ok);")).toHaveLength(1);
        expect(e2eFixedWaits('const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));\nawait sleep(500);\nexpect(x).toBe(1);'))
            .toEqual(['2: await sleep(500);']);
        expect(e2eFixedWaits("await new Promise(r => setTimeout(r, 300));\nawait verify('x', () => expect(a).toBe(1));")).toHaveLength(1);
        // the chain's assertions: a step's check and ctx.record (ctx.file waits)
        expect(e2eFixedWaits("await ctx.win.waitForTimeout(800);\n},\nexpect: [{ id: '2.1/x', check: async ctx => ({ ok: await row.isVisible() }) }],")).toHaveLength(1);
        expect(e2eFixedWaits("await ctx.win.waitForTimeout(800);\nctx.record('saved', ok);")).toHaveLength(1);
        expect(e2eFixedWaits("await ctx.win.waitForTimeout(800);\nconst { ok } = await ctx.file('a.cs', 'x');\nctx.record('saved', ok);")).toEqual([]);
    });

    it('lets condition waits, deliberate pauses, polling loops and pauses before input pass', () => {
        expect(e2eFixedWaits("await win.waitForTimeout(500);\nawait checkEventually('saved', () => read());")).toEqual([]);
        expect(e2eFixedWaits("await win.waitForTimeout(500);\nawait verify('x', () => expect.poll(() => n()).toBe(1));")).toEqual([]);
        expect(e2eFixedWaits("await win.waitForTimeout(500);\nconst r = await waitForFileContent(f, 'x');\ncheck('x', r.ok);")).toEqual([]);
        expect(e2eFixedWaits('await win.waitForTimeout(500);\nawait expect(row).toBeVisible();')).toEqual([]);
        expect(e2eFixedWaits("await win.waitForTimeout(3000); // deliberate: nothing may arrive within 3 s\ncheck('no toast', none);")).toEqual([]);
        expect(e2eFixedWaits("for (let i = 0; i < 20 && !done(); i++) await win.waitForTimeout(500);\ncheck('done', done());")).toEqual([]);
        expect(e2eFixedWaits("await win.waitForTimeout(300);\nawait win.keyboard.type('x');\nawait settle(win, f);\ncheck('x', ok);")).toEqual([]);
        expect(e2eFixedWaits("await win.waitForTimeout(300);\nawait win.keyboard.press('Enter');")).toEqual([]);
        expect(e2eFixedWaits('const poll = async (fn, s) => { for (let i = 0; i < s * 4; i++) { if (await fn()) return true; await new Promise(r => setTimeout(r, 250)); } return false; };\n'
            + "await win.waitForTimeout(300);\ncheck('x', await poll(() => ok(), 10));")).toEqual([]);
    });

    it('finds a toPass without a timeout', () => {
        expect(toPassWithoutTimeout('await expect(async () => {\n    expect(1).toBe(1);\n}).toPass();')).toEqual(['3: }).toPass();']);
        expect(toPassWithoutTimeout('await expect(f).toPass({ intervals: [100] });')).toHaveLength(1);
        expect(toPassWithoutTimeout('await expect(f).toPass({ timeout: 10000 });\nawait expect(g).toPass({\n    intervals: [100],\n    timeout,\n});')).toEqual([]);
        expect(toPassWithoutTimeout('// `toPass()` retries forever')).toEqual([]);
    });

    it('finds a locator read without a timeout inside a probe', () => {
        expect(probeReadsWithoutTimeout("await until(async () => (await status.innerText()).includes('Ready'), 15);"))
            .toEqual(["1: await until(async () => (await status.innerText()).includes('Ready'), 15);"]);
        expect(probeReadsWithoutTimeout("await checkEventually('saved', async () => {\n    const v = await input.inputValue().catch(() => '');\n    return v;\n});"))
            .toEqual(["2: const v = await input.inputValue().catch(() => '');"]);
        expect(probeReadsWithoutTimeout("await expect.poll(() => row.getAttribute('aria-selected')).toBe('true');")).toHaveLength(1);
        expect(probeReadsWithoutTimeout("await waitFor(() => box.isChecked(), 10);")).toHaveLength(1);
        expect(probeReadsWithoutTimeout('async function until(fn) {\n    for (;;) { if (await label.textContent() === fn()) return; }\n}')).toEqual(['2: for (;;) { if (await label.textContent() === fn()) return; }']);
        expect(probeReadsWithoutTimeout('const waitForRoot = async (win, name) => {\n    return (await root.innerText()) === name;\n};')).toHaveLength(1);
        expect(probeReadsWithoutTimeout("await until(async () => `${await a.innerText()}` === 'x');")).toHaveLength(1);
        expect(probeReadsWithoutTimeout("for (let i = 0; i < 60 && !/x/.test(text); i++) { await win.waitForTimeout(1000); text = await body.innerText(); }"))
            .toHaveLength(1);
        expect(probeReadsWithoutTimeout('while (!(await row.getAttribute("class")).includes("on")) await sleep(250);')).toHaveLength(1);
        expect(probeReadsWithoutTimeout('await until(async () => await input.evaluate(e => !e.readOnly));')).toHaveLength(1);
        expect(probeReadsWithoutTimeout("await until(async () => await field('Url').evaluate(e => e.value) === 'x');")).toHaveLength(1);
    });

    it('lets reads with a timeout, reads outside probes, non-waiting calls and page code pass', () => {
        expect(probeReadsWithoutTimeout("await until(async () => (await status.innerText({ timeout: 1000 })).includes('Ready'), 15);")).toEqual([]);
        expect(probeReadsWithoutTimeout("await expect.poll(() => row.getAttribute('aria-selected', { timeout: 500 })).toBe('true');")).toEqual([]);
        expect(probeReadsWithoutTimeout("await checkEventually('x', () => input.inputValue({\n    timeout,\n}));")).toEqual([]);
        expect(probeReadsWithoutTimeout("const text = await status.innerText();\ncheck('ready', text === 'Ready');")).toEqual([]);
        expect(probeReadsWithoutTimeout("await until(async () => await row.isVisible() && await rows.count() > 2);")).toEqual([]);
        expect(probeReadsWithoutTimeout("await until(() => frame.evaluate(() => document.body.getAttribute('class') === 'x'));")).toEqual([]);
        expect(probeReadsWithoutTimeout("await win.waitForFunction(() => el.getAttribute('x'));\nawait page.waitForTimeout(100); a.innerText();")).toEqual([]);
        expect(probeReadsWithoutTimeout("// until(() => a.innerText())\nawait until(() => ok('.innerText()'), 5);")).toEqual([]);
        expect(probeReadsWithoutTimeout("await until(() => /\\(/.test(s) && t.split(')').length > 0);\nconst x = await a.innerText();")).toEqual([]);
        expect(probeReadsWithoutTimeout('for (const row of rows) names.push(await row.innerText());')).toEqual([]); // not a polling loop
        expect(probeReadsWithoutTimeout("for (let i = 0; i < 20; i++) { if (/x/.test(await a.innerText({ timeout: 1000 }))) break; await win.waitForTimeout(500); }")).toEqual([]);
        expect(probeReadsWithoutTimeout('await until(async () => await win.evaluate(() => 1) && await app.evaluate(() => 2));')).toEqual([]);
        expect(probeReadsWithoutTimeout('await until(async () => await input.evaluate(e => !e.readOnly, undefined, { timeout: 1000 }));')).toEqual([]);
    });

    const e2e = resolve(__dirname, '../../e2e');

    it('looks at the chain too: its runner, chapters, side tours and steps-lib.mjs', () => {
        const files = e2eFiles(e2e).map(file => relative(e2e, file).split('\\').join('/'));
        expect(files).toEqual(expect.arrayContaining(['chain/steps-lib.mjs', 'chain/run.mjs', 'chain/runner/steps.mjs', 'chain/scenario/00-smoke.mjs', 'chain/side/ef6.mjs']));
    });

    it('every locator read in a probe (waitFor, until, checkEventually, expect.poll) has a timeout', () => {
        const offenders = e2eFiles(e2e).flatMap(file => probeReadsWithoutTimeout(readFileSync(file, 'utf8')).map(hit => `${relative(e2e, file)}:${hit}`));
        expect(offenders).toEqual([]);
    });

    it('no check sleeps a fixed time and then checks once (use checkEventually / expect.poll / a waitFor, or mark it // deliberate: why)', () => {
        const offenders = e2eFiles(e2e).flatMap(file => e2eFixedWaits(readFileSync(file, 'utf8')).map(hit => `${relative(e2e, file)}:${hit}`));
        expect(offenders).toEqual([]);
    });

    it('every toPass in the checks has a timeout', () => {
        const offenders = e2eFiles(e2e).flatMap(file => toPassWithoutTimeout(readFileSync(file, 'utf8')).map(hit => `${relative(e2e, file)}:${hit}`));
        expect(offenders).toEqual([]);
    });
});
