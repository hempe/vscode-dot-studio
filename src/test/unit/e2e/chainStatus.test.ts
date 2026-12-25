/**
 * src/test/e2e/chain/status.mjs (`npm run chain:status`): per old check its IDs, how many are mapped, how many passed on Linux and on
 * Windows, and whether it is ready to delete (the migration plan, section 2). The module is ESM: each case runs in a node child process,
 * as chainRunner.test.ts does.
 */
import { execFile } from 'child_process';
import { resolve } from 'path';
import { pathToFileURL } from 'url';

const status = pathToFileURL(resolve(__dirname, '../../e2e/chain/status.mjs')).href;

function run(body: string): Promise<any> {
    const script = `import * as S from ${JSON.stringify(status)};
const result = await (async () => { ${body} })();
process.stdout.write(JSON.stringify(result));`;
    return new Promise((ok, fail) => execFile(process.execPath, ['--input-type=module', '-e', script], { maxBuffer: 10 * 1024 * 1024 },
        (error, stdout, stderr) => error ? fail(new Error(stderr || String(error))) : ok(JSON.parse(stdout))));
}

/** A summary.json's results */
const summary = (results: [string, string, string?][]) => JSON.stringify({
    results: results.map(([assertion, result, detail]) => ({ step: assertion.split('/')[0], assertion, title: 't', result, seconds: 1, ...(detail ? { detail } : {}) })),
});

const inventory = JSON.stringify({ checks: {
    a: { file: 'src/test/e2e/check-a.mjs', ids: ['a:one', 'a:two', 'a:three'] },
    b: { file: 'src/test/e2e/check-b.mjs', ids: ['b:one', 'b:two'] },
} });

describe('chain:status', () => {
    it('counts mapped and passed IDs per system; a check is ready only when every ID passed on both', async () => {
        const r = await run(`
            const coverage = { '02.json': { 'a:one': 'step:2.1/shown', 'a:two': ['step:2.1/shown', 'step:2.2'], 'a:three': 'unit:x.test.ts::y', 'b:one': 'step:2.3/gone' } };
            const linux = ${summary([['2.1/shown', 'pass'], ['2.2/run', 'pass'], ['2.2/rows', 'pass'], ['2.3/gone', 'pass']])};
            const windows = ${summary([['2.1/shown', 'pass'], ['2.2/run', 'pass'], ['2.2/rows', 'fail', 'no row'], ['2.3/gone', 'pass']])};
            const s = S.computeStatus(${inventory}, coverage, { linux: [linux], windows: [windows] }, { exists: f => !f.endsWith('check-b.mjs') });
            return s.checks.map(c => ({ name: c.name, deleted: c.deleted, ids: c.ids, mapped: c.mapped, linux: c.linux, windows: c.windows, ready: c.ready }));`);
        expect(r).toEqual([
            { name: 'a', deleted: false, ids: 3, mapped: 3, linux: 3, windows: 2, ready: false },
            { name: 'b', deleted: true, ids: 2, mapped: 1, linux: 1, windows: 1, ready: false },
        ]);
    });

    it('is ready when every target passed on both systems; unit:, dropped: and dup: count as their target', async () => {
        const r = await run(`
            const coverage = { 'side-x.json': { 'b:one': 'dropped:asked 12-27', 'b:two': 'dup:a:one', 'a:one': 'step:2.1/shown' } };
            const both = ${summary([['2.1/shown', 'pass']])};
            const s = S.computeStatus(${inventory}, coverage, { linux: [both], windows: [both] });
            return { b: s.checks.find(c => c.name === 'b').ready, a: s.checks.find(c => c.name === 'a').ready, totals: s.totals };`);
        expect(r).toEqual({ b: true, a: false, totals: { checks: 2, ids: 5, mapped: 3, linux: 3, windows: 3, ready: 1 } });
    });

    it('a step: target without a result, a step with none, and a dup: cycle are not passed', async () => {
        const r = await run(`
            const coverage = { '01.json': { 'a:one': 'step:9.9/never', 'a:two': 'step:9.8', 'a:three': 'dup:b:one', 'b:one': 'dup:a:three', 'b:two': 'step:1.1/x' } };
            const s = S.computeStatus(${inventory}, coverage, { linux: [${summary([['1.1/x', 'not-run', 'needs docker (no docker)']])}], windows: [] });
            return Object.fromEntries(s.checks.flatMap(c => c.detail).map(row => [row.id, row.linux.status]));`);
        expect(r).toEqual({ 'a:one': 'missing', 'a:two': 'missing', 'a:three': 'missing', 'b:one': 'missing', 'b:two': 'fail' });
    });

    it('a not-run of an only step counts as passed and is listed for review', async () => {
        const r = await run(`
            const coverage = { '02.json': { 'b:one': 'step:2.5/hover', 'b:two': 'step:2.5/hover' } };
            const linux = ${summary([['2.5/hover', 'pass']])};
            const windows = ${summary([['2.5/hover', 'not-run', 'only linux']])};
            const s = S.computeStatus(${inventory}, coverage, { linux: [linux], windows: [windows] });
            return { ready: s.checks.find(c => c.name === 'b').ready, only: s.reliesOnOnly.map(o => o.id + ' ' + o.system), text: S.formatTable(s).includes('Relies on only') };`);
        expect(r).toEqual({ ready: true, only: ['b:one windows', 'b:two windows'], text: true });
    });

    it('a not-run "n/a: ..." (ctx.notApplicable: the old check skipped it too) counts like only, but an ID never passed anywhere is not ready', async () => {
        const r = await run(`
            const coverage = { '02.json': { 'b:one': 'step:2.5/cert', 'b:two': 'step:2.6/lock' } };
            const linux = ${summary([['2.5/cert', 'not-run', 'n/a: the certificate is trusted: no prompt to check'], ['2.6/lock', 'not-run', 'n/a: no #114 lock']])};
            const windows = ${summary([['2.5/cert', 'pass'], ['2.6/lock', 'not-run', 'n/a: no #114 lock']])};
            const s = S.computeStatus(${inventory}, coverage, { linux: [linux], windows: [windows] });
            const b = s.checks.find(c => c.name === 'b');
            return { ready: b.ready, statuses: b.detail.map(row => row.id + ' ' + row.linux.status + ' ' + row.windows.status), neverPassed: s.neverPassed, only: s.reliesOnOnly.length };`);
        expect(r).toEqual({ ready: false, statuses: ['b:one only pass', 'b:two only only'], neverPassed: ['b:two'], only: 3 });
    });

    it('an xfail (a known issue) counts like a not-run of an only step: ready only with a real pass on another system', async () => {
        const r = await run(`
            const coverage = { '10.json': { 'b:one': 'step:10.9/stays', 'b:two': 'step:10.9/gone' } };
            const linux = ${summary([['10.9/stays', 'pass'], ['10.9/gone', 'xfail', '#210: x']])};
            const windows = ${summary([['10.9/stays', 'xfail', '#210: x'], ['10.9/gone', 'xfail', '#210: x']])};
            const s = S.computeStatus(${inventory}, coverage, { linux: [linux], windows: [windows] });
            const b = s.checks.find(c => c.name === 'b');
            return { ready: b.ready, statuses: b.detail.map(row => row.id + ' ' + row.linux.status + ' ' + row.windows.status), neverPassed: s.neverPassed };`);
        expect(r).toEqual({ ready: false, statuses: ['b:one pass xfail', 'b:two xfail xfail'], neverPassed: ['b:two'] });
    });

    it('a list of targets split by system: the target only the other system runs does not turn a real pass into "only"', async () => {
        const r = await run(`
            const coverage = { 'side.json': { 'b:one': ['step:S-x.2/written', 'step:S-x.3/written'], 'b:two': ['step:S-x.2/a', 'step:S-x.3/a'] } };
            const linux = ${summary([['S-x.2/written', 'pass'], ['S-x.3/written', 'not-run', 'only windows'], ['S-x.2/a', 'fail'], ['S-x.3/a', 'not-run', 'only windows']])};
            const windows = ${summary([['S-x.2/written', 'not-run', 'only linux'], ['S-x.3/written', 'pass'], ['S-x.2/a', 'not-run', 'only linux'], ['S-x.3/a', 'pass']])};
            const s = S.computeStatus(${inventory}, coverage, { linux: [linux], windows: [windows] });
            const b = s.checks.find(c => c.name === 'b');
            return { statuses: b.detail.map(row => row.id + ' ' + row.linux.status + ' ' + row.windows.status), neverPassed: s.neverPassed };`);
        expect(r).toEqual({ statuses: ['b:one pass pass', 'b:two fail pass'], neverPassed: [] });
    });

    it('several summaries of one system merge: a pass in any of them counts, otherwise the last result', async () => {
        const r = await run(`
            const m = S.mergeSummaries([${summary([['1.1/a', 'pass'], ['1.1/b', 'fail']])}, ${summary([['1.1/a', 'fail'], ['1.1/b', 'not-run', 'the step failed before'], ['3.1/c', 'pass']])}]);
            return { results: Object.fromEntries([...m.results].map(([k, v]) => [k, v.result])), steps: Object.fromEntries([...m.steps].map(([k, v]) => [k, [...v]])) };`);
        expect(r).toEqual({ results: { '1.1/a': 'pass', '1.1/b': 'not-run', '3.1/c': 'pass' }, steps: { '1.1': ['1.1/a', '1.1/b'], '3.1': ['3.1/c'] } });
    });

    it('a check\'s detail names the target that did not pass', async () => {
        const r = await run(`
            const coverage = { '02.json': { 'a:one': ['step:2.1/shown', 'step:2.2/rows'] } };
            const s = S.computeStatus(${inventory}, coverage, { linux: [${summary([['2.1/shown', 'pass'], ['2.2/rows', 'fail', 'no row']])}] });
            return S.formatCheck(s, 'a');`);
        expect(r).toContain('a:one');
        expect(r).toContain('linux   fail: step:2.2/rows → fail (fail: no row)');
        expect(r).toContain('(no target)');
    });

    it('reads its arguments; repeated --linux and --windows add files', async () => {
        const r = await run(`
            const ok = S.parseArgs(['--linux', 'a.json', '--linux', 'b.json', '--windows', 'c.json', '--check', 'drag-drop']);
            let bad; try { S.parseArgs(['--mac', 'x']); } catch (e) { bad = e.message; }
            return { ok, bad };`);
        expect(r.ok).toEqual({ linux: ['a.json', 'b.json'], windows: ['c.json'], json: false, ready: false, check: 'drag-drop' });
        expect(r.bad).toMatch(/unknown argument --mac/);
    });

    it('runs on the repository\'s own inventory and coverage maps', async () => {
        const r = await run(`
            const { readFileSync, readdirSync } = await import('node:fs');
            const chain = ${JSON.stringify(resolve(__dirname, '../../e2e/chain'))};
            const inv = JSON.parse(readFileSync(chain + '/assertions.json', 'utf8'));
            const coverage = Object.fromEntries(readdirSync(chain + '/coverage').filter(n => n.endsWith('.json')).map(n => [n, JSON.parse(readFileSync(chain + '/coverage/' + n, 'utf8'))]));
            const s = S.computeStatus(inv, coverage, {});
            return { checks: s.checks.length, mapped: s.totals.mapped > 0, ready: s.totals.ready };`);
        expect(r.checks).toBeGreaterThan(100);
        expect(r.mapped).toBe(true);
        expect(r.ready).toBe(0);
    });
});

