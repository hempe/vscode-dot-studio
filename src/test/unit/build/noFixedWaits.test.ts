/**
 * Unit tests wait for the thing, never for a fixed time (docs/roadmap.md 1.6). A test that sleeps 150 ms and then asserts once
 * fails on a slow CI runner as soon as the awaited effect takes 160 ms. This test scans the unit tests for that shape:
 *
 * - a sleep: `setTimeout(resolve, n)` / `new Promise(r => setTimeout(r, n))`, or a call of a helper defined with one on the same
 *   line (`const settle = () => new Promise(r => setTimeout(r, 100));` makes every `await settle()` a sleep too),
 * - followed within {@link WINDOW} lines by an `expect(` with no `waitFor` in between.
 *
 * Fix it with `waitFor(() => expect(...))` from `@testing-library/react` (waits until the assertion passes, with a deadline) or
 * with jest fake timers (`jest.useFakeTimers()` + `await jest.advanceTimersByTimeAsync(ms)`) when the test waits for a timer of
 * the code under test. A sleep that is meant (it simulates slow work in a mock, or the test checks that something did NOT happen)
 * carries `// deliberate: <why>` on its line; on a helper's definition the comment covers all its calls. A sleep on a line with
 * `for (` / `while (`, or right inside a block opened by one, is the pause of a polling loop (check, wait, check again) and is fine.
 */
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
