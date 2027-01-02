/**
 * src/test/e2e/chain/runner/timing.mjs: where a chain run's time goes (2.3 plan, step 1). Exclusive time per kind (a pause inside a poll
 * counts once, as the poll), polls split into success and limit, the WARN line of a locator wait that ran into its limit, the call site
 * of a wait, the per-chapter table and the top sinks. ESM, so each case runs in a node child process (as chainRunner.test.ts).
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

/** A Timing on a clock the case moves by hand (`tick(s)` adds seconds); its WARN lines in `warned` */
const clock = `let now = 0; const tick = s => { now += s * 1000; }; const warned = []; const t = new T.Timing(() => now, { warn: line => warned.push(line) });`;

describe('chain timing', () => {
    it('splits a step into its kinds, counting a pause inside a poll once (as the poll), and the rest', async () => {
        const r = await run(`${clock}
            t.stepStart('S-x.1', 'S-x');
            await t.phase('launch', async () => { tick(10); });
            await t.phase('poll', async () => { tick(2); await t.phase('pause', async () => { tick(1); }, { ms: 1000 }); return true; });
            await t.phase('poll', async () => { tick(8); return false; }, { timeout: 8000 });
            await t.phase('pause', async () => { tick(3); }, { ms: 3000 });
            await t.phase('settle', async () => { tick(1.5); }, { what: 'settle' });
            tick(4);
            return t.stepEnd('done');`);
        expect(r.seconds).toBe(29.5);
        expect(r.kinds).toEqual({ launch: 10, 'poll-ok': 3, 'poll-timeout': 8, pause: 3, settle: 1.5 });
        expect(r.rest).toBe(4);
        const pauses = r.sites.filter((s: any) => s.kind === 'pause').map((s: any) => [s.limit, s.inside ?? null]);
        expect(pauses).toEqual(expect.arrayContaining([[1000, 'poll'], [3000, null]]));
    });

    it('a poll that throws ran to its limit; a locator wait that did so says where (WARN); outside a step nothing is counted', async () => {
        const r = await run(`${clock}
            await t.phase('pause', async () => { tick(5); });
            t.stepStart('1.1', 1);
            await t.phase('poll', async () => { tick(2); throw new Error('timeout'); }).catch(() => {});
            await t.phase('poll', async () => { tick(8); throw new Error('timeout'); }, { what: 'locator.waitFor hidden', timeout: 8000 }).catch(() => {});
            await t.phase('action', async () => { tick(30); throw new Error('timeout'); }, { what: 'locator.innerText', timeout: 30000 }).catch(() => {});
            await t.phase('action', async () => { tick(0.2); }, { what: 'locator.click' });
            return { step: t.stepEnd('done'), steps: t.steps.length, warned };`);
        expect(r.steps).toBe(1);
        expect(r.step.kinds).toEqual({ 'poll-timeout': 10, 'action-timeout': 30, action: 0.2 });
        expect(r.warned).toHaveLength(2);
        expect(r.warned[0]).toMatch(/^WARN {2}1\.1: locator\.waitFor hidden ran into its limit \(8000 ms\) after 8 s/);
        expect(r.warned[1]).toMatch(/locator\.innerText ran into its limit \(30000 ms\) after 30 s/);
        // an action that went through is the step's own work: summed, no site
        expect(r.step.sites.some((s: any) => s.kind === 'action')).toBe(false);
    });

    it('a wait of 5 s or more that came through says so (SLOW): where a step stood still also when it passed', async () => {
        const r = await run(`${clock}
            t.stepStart('2.19', 2);
            await t.phase('poll', async () => { tick(12); return true; }, { what: 'ctx.file', timeout: 60000 });
            await t.phase('poll', async () => { tick(3); return true; }, { what: 'ctx.waitFor' });
            await t.phase('reload', async () => { tick(6); }, { what: 'Developer: Reload Window' });
            await t.phase('action', async () => { tick(30); }, { what: 'locator.textContent' });
            t.stepEnd('done');
            return warned;`);
        expect(r).toHaveLength(3);
        expect(r[2]).toMatch(/^SLOW {2}2\.19: locator\.textContent took 30 s \(waiting for its element\)/);
        expect(r[0]).toMatch(/^SLOW {2}2\.19: ctx\.file came through after 12 s \(limit 60000 ms\) at /);
        expect(r[1]).toMatch(/^SLOW {2}2\.19: Developer: Reload Window took 6 s/);
    });

    it('names the call site of a wait: the first e2e frame and the chapter line that led to it', async () => {
        const root = resolve(__dirname, '../../e2e');
        // The stack goes into the evaluated code as JSON: a Windows root's backslashes (D:\a\...) would be escapes in a quoted literal
        const stack = [
            'Error',
            `    at Timing.phase (${root}/chain/runner/timing.mjs:60:20)`,
            `    at Page.waitForTimeout (${root}/chain/runner/timing.mjs:150:10)`,
            `    at settle (${root}/lib/tree.mjs:281:19)`,
            `    at async Object.run (${root}/chain/side/find.mjs:120:21)`,
        ].join('\n');
        const r = await run(`return T.callSite(${JSON.stringify(stack)}, ${JSON.stringify(root)});`);
        expect(r).toEqual({ caller: 'lib/tree.mjs:281', origin: 'chain/side/find.mjs:120' });
    });

    it('names the call site on Windows too: backslash paths, file:///D:/ URLs and a root with a drive letter', async () => {
        const r = await run(`const root = 'D:\\\\a\\\\repo\\\\src\\\\test\\\\e2e';
            const back = T.callSite(['Error',
                '    at expandPathOnce (D:\\\\a\\\\repo\\\\src\\\\test\\\\e2e\\\\lib\\\\tree.mjs:245:19)',
                '    at Object.run (d:\\\\a\\\\repo\\\\src\\\\test\\\\e2e\\\\chain\\\\side\\\\templates.mjs:249:29)',
            ].join('\\n'), root);
            const url = T.callSite(['Error',
                '    at settle (file:///D:/a/repo/src/test/e2e/lib/tree.mjs:281:19)',
                '    at async Object.run (file:///D:/a/repo/src/test/e2e/chain/side/templates.mjs:236:17)',
                '    at async file:///D:/a/repo/src/test/e2e/chain/runner/steps.mjs:100:23',
            ].join('\\n'), '/D:/a/repo/src/test/e2e');
            return { back, url };`);
        expect(r.back).toEqual({ caller: 'lib/tree.mjs:245', origin: 'chain/side/templates.mjs:249' });
        expect(r.url).toEqual({ caller: 'lib/tree.mjs:281', origin: 'chain/side/templates.mjs:236' });
    });

    it('a step past its budget says which waits were still running and where (STUCK); a step that ended says nothing', async () => {
        const r = await run(`${clock}
            t.stepStart('S-x.4', 'S-x');
            await t.phase('poll', async () => { tick(1); return true; }, { what: 'openSolutionExplorer' });
            // never comes back: the budget ends the step while it waits
            void t.phase('settle', () => { tick(2); return t.phase('action', () => new Promise(() => {}), { what: 'locator.allTextContents' }); }, { what: 'settle' });
            tick(417);
            const stuck = t.stepEnd('budget');
            t.stepStart('S-x.5', 'S-x');
            void t.phase('poll', () => new Promise(() => {}), { what: 'findFrame' });
            t.stepEnd('done');
            return { warned, stuck };`);
        expect(r.warned).toHaveLength(2);
        expect(r.warned[0]).toMatch(/^STUCK S-x\.4: settle still running after 419 s at /);
        expect(r.warned[1]).toMatch(/^STUCK S-x\.4: locator\.allTextContents still running after 417 s at /);
        expect(r.stuck.result).toBe('budget');
    });

    it("sums per chapter with the runner's own work, lists the top sinks and writes the table and its Markdown", async () => {
        const r = await run(`${clock}
            await t.runnerPhase('launch', 'S-x', undefined, async () => { tick(12); });
            t.stepStart('S-x.1', 'S-x');
            await t.phase('pause', async () => { tick(2); }, { ms: 2000 });
            await t.phase('pause', async () => { tick(2); }, { ms: 2000 });
            tick(1);
            t.stepEnd('done');
            await t.runnerPhase('mark', 'S-x', 'S-x.1', async () => { tick(0.5); });
            return { rows: T.perChapter(t), top: T.topSinks(t, 3), table: T.timingTable(t), md: T.timingMarkdown(t) };`);
        expect(r.rows).toEqual([{ chapter: 'S-x', steps: 1, stepSeconds: 5, kinds: { pause: 4 }, rest: 1, runner: { launch: 12, mark: 0.5 } }]);
        expect(r.top.map((v: any) => [v.kind, v.s, v.n])).toEqual([['runner launch', 12, 1], ['pause', 4, 2], ['rest', 1, 1]]);
        expect(r.table.some((l: string) => /^S-x\s+1\s+5/.test(l))).toBe(true);
        expect(r.table.some((l: string) => /^chapter\s+steps\s+step s\s+launch/.test(l))).toBe(true);
        expect(r.table.some((l: string) => /pause\s+2000/.test(l))).toBe(true);
        expect(r.md).toMatch(/\| S-x \| 1 \| 5 \| 4 \| 1 \| launch 12, mark 1 \|/);
    });
});
