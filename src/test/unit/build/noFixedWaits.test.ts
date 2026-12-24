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

import { readdirSync, readFileSync } from 'fs';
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
const E2E_WAIT = /\bwaitFor\w*\(|\buntil\w*\(|\bsettle\(|\.poll\(|\.toPass\(|\bcheckEventually\(|\bpasses\(|await\s+expect\(/;
const E2E_ASSERT = /(?<!function\s+)\bcheck\(|\bexpect\(|\bverify\(/;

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

/** The checks and their helpers: the .mjs files of the folder and of its lib/ (lib.mjs's modules) */
function e2eFiles(dir: string): string[] {
    const mjs = (folder: string) => readdirSync(folder).filter(name => name.endsWith('.mjs')).map(name => join(folder, name));
    return [...mjs(dir), ...mjs(join(dir, 'lib'))];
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

    const e2e = resolve(__dirname, '../../e2e');

    it('no check sleeps a fixed time and then checks once (use checkEventually / expect.poll / a waitFor, or mark it // deliberate: why)', () => {
        const offenders = e2eFiles(e2e).flatMap(file => e2eFixedWaits(readFileSync(file, 'utf8')).map(hit => `${relative(e2e, file)}:${hit}`));
        expect(offenders).toEqual([]);
    });

    it('every toPass in the checks has a timeout', () => {
        const offenders = e2eFiles(e2e).flatMap(file => toPassWithoutTimeout(readFileSync(file, 'utf8')).map(hit => `${relative(e2e, file)}:${hit}`));
        expect(offenders).toEqual([]);
    });
});
