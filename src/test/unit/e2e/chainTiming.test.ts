/**
 * src/test/e2e/chain/runner/timing.mjs: where a chain run's time goes (2.3 plan, step 1). Exclusive time per kind (a pause inside a poll
 * counts once, as the poll), polls split into success and deadline, the call site of a pause, the per-chapter table. ESM, so each case
 * runs in a node child process (as chainRunner.test.ts).
 */
import { describe, expect, it } from "vitest";

import { execFile } from 'child_process';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

const timingUrl = pathToFileURL(join(resolve(__dirname, '../../e2e/chain/runner'), 'timing.mjs')).href;

function run(body: string): Promise<any> {
    const script = `import * as T from ${JSON.stringify(timingUrl)};
const result = await (async () => { ${body} })();
process.stdout.write(JSON.stringify(result));`;
    return new Promise((ok, fail) => execFile(process.execPath, ['--input-type=module', '-e', script], { maxBuffer: 10 * 1024 * 1024 },
        (error, stdout, stderr) => error ? fail(new Error(stderr || String(error))) : ok(JSON.parse(stdout))));
}

/** A Timing on a clock the case moves by hand: `tick(s)` adds seconds */
const clock = `let now = 0; const tick = s => { now += s * 1000; }; const t = new T.Timing(() => now);`;

describe('chain timing', () => {
    it('splits a step into its kinds, counting a pause inside a poll once (as the poll), and the rest', async () => {
        const r = await run(`${clock}
            t.stepStart('S-x.1', 'S-x');
            await t.phase('launch', async () => { tick(10); });
            await t.phase('poll', async () => { tick(2); await t.phase('pause', async () => { tick(1); }, { ms: 1000 }); return true; });
            await t.phase('poll', async () => { tick(8); return false; }, { timeout: 8000 });
            await t.phase('pause', async () => { tick(3); }, { ms: 3000 });
            tick(4);
            return t.stepEnd('done');`);
        expect(r.seconds).toBe(28);
        expect(r.kinds).toEqual({ launch: 10, 'poll-ok': 3, 'poll-timeout': 8, pause: 3 });
        expect(r.rest).toBe(4);
        expect(r.pauses.map((p: any) => [p.ms, p.inside ?? null])).toEqual([[1000, 'poll'], [3000, null]]);
        expect(r.polls.map((p: any) => p.ok)).toEqual([true, false]);
    });

    it('a poll that throws counts as one that ran to its deadline; outside a step nothing is counted', async () => {
        const r = await run(`${clock}
            await t.phase('pause', async () => { tick(5); });
            t.stepStart('1.1', 1);
            await t.phase('poll', async () => { tick(2); throw new Error('timeout'); }).catch(() => {});
            return { step: t.stepEnd('done'), steps: t.steps.length };`);
        expect(r.steps).toBe(1);
        expect(r.step.kinds).toEqual({ 'poll-timeout': 2 });
    });

    it('names the call site of a pause: the first e2e frame and the chapter line that led to it', async () => {
        const root = resolve(__dirname, '../../e2e');
        const r = await run(`return T.callSite([
            'Error',
            '    at Timing.phase (${root}/chain/runner/timing.mjs:60:20)',
            '    at Page.waitForTimeout (${root}/chain/runner/timing.mjs:150:10)',
            '    at settle (${root}/lib/tree.mjs:281:19)',
            '    at async Object.run (${root}/chain/side/find.mjs:120:21)',
        ].join('\\n'), ${JSON.stringify(root)});`);
        expect(r).toEqual({ caller: 'lib/tree.mjs:281', origin: 'chain/side/find.mjs:120' });
    });

    it("sums per chapter with the runner's own work, and prints a table with the top pause sites", async () => {
        const r = await run(`${clock}
            await t.runnerPhase('launch', 'S-x', undefined, async () => { tick(12); });
            t.stepStart('S-x.1', 'S-x');
            await t.phase('pause', async () => { tick(2); }, { ms: 2000 });
            tick(1);
            t.stepEnd('done');
            await t.runnerPhase('mark', 'S-x', 'S-x.1', async () => { tick(0.5); });
            return { rows: T.perChapter(t), table: T.timingTable(t) };`);
        expect(r.rows).toEqual([{ chapter: 'S-x', steps: 1, stepSeconds: 3, kinds: { pause: 2 }, rest: 1, runner: { launch: 12, mark: 0.5 } }]);
        expect(r.table.some((l: string) => /^S-x\s+1\s+3/.test(l))).toBe(true);
        expect(r.table.some((l: string) => /2000/.test(l))).toBe(true);
    });
});
