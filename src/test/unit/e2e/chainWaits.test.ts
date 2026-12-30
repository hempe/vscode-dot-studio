/**
 * The chain's waits stay measurable (2.3 plan, step 1: the chain logs where its time goes). In the chain and the helpers it drives
 * VS Code with (src/test/e2e/chain, lib, lib-*.mjs, cpm-lib.mjs), two shapes hide time:
 *
 * - a raw fixed pause, `.waitForTimeout(n)`: new code says why with `ctx.pause(ms, why)`, or waits for the condition (`ctx.waitFor`,
 *   a locator's `waitFor`); a "nothing happens" check is `absentFor(ctx, present, ms)` (steps-lib.mjs, one stated minimum);
 * - a swallowed wait, `.waitFor(...).catch(() => {})`: when its element never comes or never goes it is a fixed wait of its whole
 *   timeout that nobody sees (the run log's WARN lines show it since). Wait only when there is something to wait for (look first), or
 *   use the result (`.then(() => true, () => false)`).
 *
 * The counts per file of today are in chainWaits.baseline.json: they may only go down. A file with more fails; a file with fewer
 * fails too, until its count in the baseline is lowered (so a removed one cannot come back unnoticed). `CHAIN_WAITS_UPDATE=1 npx
 * vitest run src/test/unit/e2e/chainWaits.test.ts` writes the current counts (only to lower them).
 */
import { describe, expect, it } from "vitest";

import { readdirSync, readFileSync, writeFileSync } from 'fs';
import { join, relative, resolve } from 'path';

const e2e = resolve(__dirname, '../../e2e');
const baselineFile = join(__dirname, 'chainWaits.baseline.json');

const PAUSE = /\.waitForTimeout\(/g;
// the waitFor's own parentheses (one level of nesting: `{ timeout: f(x) }`), then the catch that drops its failure
const SWALLOWED = /\.waitFor\((?:[^()\n]|\([^()\n]*\))*\)\.catch\(\s*\(\)\s*=>\s*(?:\{\s*\}|undefined|null|false)\s*\)/g;

/** The raw pauses and swallowed waits in a file's code (comments left out) */
export function waitCounts(source: string): { pauses: number; swallowed: number } {
    const code = source.split('\n').filter(line => !/^\s*(\/\/|\*|\/\*)/.test(line)).map(line => line.replace(/\s\/\/ .*$/, '')).join('\n');
    return { pauses: (code.match(PAUSE) ?? []).length, swallowed: (code.match(SWALLOWED) ?? []).length };
}

function files(): string[] {
    const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory()
        ? (e.name === 'node_modules' ? [] : walk(join(dir, e.name)))
        : e.name.endsWith('.mjs') ? [join(dir, e.name)] : []);
    const top = readdirSync(e2e).filter(name => /^(lib-.*|cpm-lib)\.mjs$/.test(name)).map(name => join(e2e, name));
    // timing.mjs patches waitForTimeout (it is the instrument, not a pause)
    return [...walk(join(e2e, 'chain')), ...walk(join(e2e, 'lib')), ...top].filter(f => !f.endsWith(join('runner', 'timing.mjs'))).sort();
}

function current(): Record<string, { pauses: number; swallowed: number }> {
    const out: Record<string, { pauses: number; swallowed: number }> = {};
    for (const file of files()) {
        const counts = waitCounts(readFileSync(file, 'utf8'));
        if (counts.pauses || counts.swallowed) out[relative(e2e, file).split('\\').join('/')] = counts;
    }
    return out;
}

describe('chain waits stay measurable', () => {
    it('finds the two shapes and leaves comments, ctx.pause and used results alone', () => {
        expect(waitCounts([
            'await win.waitForTimeout(500);',
            '// await win.waitForTimeout(500);',
            'await hint.waitFor({ state: \'hidden\', timeout: 5000 }).catch(() => {});',
            'await row.waitFor({ timeout: 3000 }).catch(() => undefined);',
            'if (await hint.waitFor({ timeout: 5000 }).then(() => true, () => false)) return;',
            'await ctx.pause(800, \'the cut reaches the extension\');',
            'const open = await menu.waitFor({ timeout: 1000 }).then(() => false, () => true) && await item.isVisible().catch(() => false);',
        ].join('\n'))).toEqual({ pauses: 1, swallowed: 2 });
    });

    const now = current();
    if (process.env.CHAIN_WAITS_UPDATE === '1') writeFileSync(baselineFile, `${JSON.stringify(now, null, 2)}\n`);
    const baseline: Record<string, { pauses: number; swallowed: number }> = JSON.parse(readFileSync(baselineFile, 'utf8'));

    it('no file has more raw pauses or swallowed waits than its baseline (use ctx.pause, absentFor or a wait for the condition)', () => {
        const over = Object.entries(now).flatMap(([file, c]) => {
            const b = baseline[file] ?? { pauses: 0, swallowed: 0 };
            return [
                ...(c.pauses > b.pauses ? [`${file}: ${c.pauses} waitForTimeout (baseline ${b.pauses})`] : []),
                ...(c.swallowed > b.swallowed ? [`${file}: ${c.swallowed} swallowed waitFor (baseline ${b.swallowed})`] : []),
            ];
        });
        expect(over).toEqual([]);
    });

    it('the baseline is not higher than today (lower it: CHAIN_WAITS_UPDATE=1)', () => {
        const under = Object.entries(baseline).flatMap(([file, b]) => {
            const c = now[file] ?? { pauses: 0, swallowed: 0 };
            return c.pauses < b.pauses || c.swallowed < b.swallowed ? [`${file}: now ${c.pauses}/${c.swallowed}, baseline ${b.pauses}/${b.swallowed}`] : [];
        });
        expect(under).toEqual([]);
    });
});
