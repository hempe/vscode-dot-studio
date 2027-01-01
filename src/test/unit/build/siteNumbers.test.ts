/**
 * scripts/site-numbers-lib.mjs: the website's test numbers come from CI runs and count only what ran and passed (Vitest's summary line,
 * dotnet test's result line, the chain's summary.json, the kept checks' RESULT lines), and go between the page's markers. The fixtures
 * (src/__fixtures__/site-numbers) are excerpts of real job logs and a lane's summary.json. The module is ESM, so each case runs in a
 * node child process (as chainLanes.test.ts).
 */
import { execFile } from 'child_process';
import { readFileSync } from 'fs';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

const repo = resolve(__dirname, '../../../..');
const libUrl = pathToFileURL(join(repo, 'scripts', 'site-numbers-lib.mjs')).href;
const fixtures = join(repo, 'src', '__fixtures__', 'site-numbers');
const fixture = (name: string) => readFileSync(join(fixtures, name), 'utf8');

/** Runs `body` with `lib` (the module) and `input` (JSON given here) in node; resolves to what `body` returns */
function run(body: string, input: unknown = null): Promise<any> {
    const script = `import * as lib from ${JSON.stringify(libUrl)};
const input = JSON.parse(process.env.SITE_NUMBERS_INPUT);
const result = await (async () => { ${body} })();
process.stdout.write(JSON.stringify(result));`;
    return new Promise((ok, fail) => execFile(process.execPath, ['--input-type=module', '-e', script], {
        maxBuffer: 10 * 1024 * 1024, env: { ...process.env, SITE_NUMBERS_INPUT: JSON.stringify(input) },
    }, (error, stdout, stderr) => error ? fail(new Error(stderr || String(error))) : ok(JSON.parse(stdout))));
}

describe('site numbers from CI runs (scripts/site-numbers-lib.mjs)', () => {
    it('reads Vitest\'s summary line through timestamps and colours, skipped and failed tests apart', async () => {
        expect(await run('return lib.vitestCounts(input);', fixture('vitest-shard.log'))).toEqual({ passed: 3034, failed: 0, skipped: 1 });
        expect(await run('return lib.vitestCounts(input);', fixture('vitest-shard-failed.log'))).toEqual({ passed: 2548, failed: 2, skipped: 10 });
        expect(await run('return lib.vitestCounts(input) ?? null;', 'no summary here')).toBeNull();
    });

    it('reads dotnet test\'s result line, summed over test projects', async () => {
        expect(await run('return lib.dotnetTestCounts(input);', fixture('build.log'))).toEqual({ passed: 209, failed: 0, skipped: 0 });
        const two = `${fixture('build.log')}\n2027-01-01T15:33:30.0Z Failed!  - Failed:     1, Passed:    10, Skipped:     2, Total:    13, Duration: 1 s - Other.Tests.dll (net10.0)\n`;
        expect(await run('return lib.dotnetTestCounts(input);', two)).toEqual({ passed: 219, failed: 1, skipped: 2 });
    });

    it('a kept check that passed without a PASS line skipped itself and is not counted as passed', async () => {
        expect(await run('return lib.keptCheckResults(input);', fixture('kept-checks.log'))).toEqual([
            { check: 'check-first-run.mjs', result: 'passed' },
            { check: 'check-ef6-servers.mjs', result: 'skipped' },
            { check: 'check-offline-feeds.mjs', result: 'failed' },
        ]);
    });

    it('counts kept checks once per system; a check that failed in one job stays failed', async () => {
        const log = fixture('kept-checks.log');
        const jobs = [
            { name: 'Kept checks (ubuntu-latest) / checks 0 (ubuntu-latest)', log },
            { name: 'Kept checks (ubuntu-latest) / checks 1 (ubuntu-latest)', log: '2027-01-01T1Z PASS  x\n2027-01-01T1Z RESULT check-offline-feeds.mjs passed 1 min\n' },
            { name: 'Kept checks (windows-latest) / checks 0 (windows-latest)', log: 'PASS  y\nRESULT check-first-run.mjs passed 2 min\n' },
        ];
        expect(await run('return lib.keptCounts(input);', jobs)).toEqual({
            Linux: { passed: 1, failed: 1, skipped: 1 },
            Windows: { passed: 1, failed: 0, skipped: 0 },
        });
    });

    it('counts the chain\'s passed assertions once per system, without the runner\'s own, and a failed step as a failure', async () => {
        const lane5 = JSON.parse(fixture('chain-summary.json'));
        // Another Linux lane ran 5.1 too (counted once), and one assertion that failed in the first lane passed here (still failed)
        const other = { results: [
            { assertion: '5.1/tab-opens', result: 'pass' },
            { assertion: '7.1/run', result: 'pass' },
            { assertion: '7.1/opens', result: 'pass' },
            { assertion: '7.2/known', result: 'xfail' },
        ] };
        const counts = await run('return lib.chainCounts(input);', {
            'chain-ubuntu-latest-5': lane5,
            'chain-ubuntu-latest-7': other,
            'chain-windows-latest-5': null, // no summary.json (JSON has no undefined)
            'checkpoints-ubuntu-latest': { results: [{ assertion: 'x/y', result: 'pass' }] },
        });
        expect(counts).toEqual({
            // 5.1/tab-opens, 5.1/four-pages, 5.1/one-tab-per-project, 7.1/opens; 5.6/run failed; not-run left out
            Linux: { passed: 4, failed: 1, xfail: 1, missing: 0 },
            Windows: { passed: 0, failed: 0, xfail: 0, missing: 1 },
        });
    });

    it('sums the unit tests\' shards per system', async () => {
        const jobs = [
            { name: 'Tests 1/3 (ubuntu-latest)', counts: { passed: 10, failed: 0, skipped: 1 } },
            { name: 'Tests 2/3 (ubuntu-latest)', counts: { passed: 5, failed: 1, skipped: 0 } },
            { name: 'Tests 1/1 (macos-latest)', counts: { passed: 14, failed: 0, skipped: 2 } },
            { name: 'Tests 3/3 (ubuntu-latest)', counts: undefined },
        ];
        expect(await run('return lib.sumPerSystem(input);', jobs)).toEqual({
            Linux: { passed: 15, failed: 1, skipped: 1 },
            macOS: { passed: 14, failed: 0, skipped: 2 },
        });
    });

    const ci = { id: 111, status: 'completed', conclusion: 'success', unit: { Windows: { passed: 2550, failed: 0 }, Linux: { passed: 3034, failed: 0 } }, csharp: { Linux: { passed: 209, failed: 0 }, Windows: { passed: 209, failed: 0 } } };
    const chain = { id: 222, status: 'completed', conclusion: 'success', chain: { Linux: { passed: 4543, failed: 0, missing: 0 }, Windows: { passed: 4088, failed: 0, missing: 0 } }, kept: { Linux: { passed: 47, failed: 0 }, Windows: { passed: 43, failed: 0 } } };

    it('writes the numbers per system with a link to the run', async () => {
        expect(await run('return lib.render(input.ci, input.chain);', { ci, chain })).toEqual({
            unitTests: '3,034 on Linux and 2,550 on Windows passed in <a href="https://github.com/hempe/vscode-dot-studio/actions/runs/111">CI run 111</a>',
            csharpTests: '209 on Linux and Windows passed in <a href="https://github.com/hempe/vscode-dot-studio/actions/runs/111">CI run 111</a>',
            realVsCode: '4,543 assertions and 47 checks on Linux and 4,088 assertions and 43 checks on Windows passed in <a href="https://github.com/hempe/vscode-dot-studio/actions/runs/222">chain run 222</a>',
        });
    });

    it('names what keeps a run off the page: not finished or not green, failures, lanes without a summary', async () => {
        expect(await run('return lib.problems(input.ci, input.chain);', { ci, chain })).toEqual([]);
        const red = { ...chain, status: 'in_progress', chain: { Linux: { passed: 1, failed: 2, missing: 1 } } };
        expect(await run('return lib.problems(input.ci, input.chain);', { ci, chain: red })).toEqual([
            'chain run 222 is in_progress',
            'chain assertions on Linux: 2 failed',
            'chain on Linux: 1 lane(s) without summary.json',
        ]);
        // Cancelled: a lane that never uploaded its summary is not in the counts at all
        expect(await run('return lib.problems(input.ci, input.chain);', { ci, chain: { ...chain, conclusion: 'cancelled' } })).toEqual(['chain run 222 is cancelled']);
    });

    it('fills the markers, finds placeholders left and the runs the page links to', async () => {
        const html = '<p><!--n:unitTests--><span class="todo">&lt;N&gt;</span><!--/n--> <!--n:realVsCode-->old<!--/n--> <!--n:other-->x<!--/n--></p>';
        expect(await run('return lib.placeholders(input);', html)).toEqual(['unitTests']);
        const filled = await run('return lib.fill(input, { unitTests: \'5 passed in <a href="https://github.com/hempe/vscode-dot-studio/actions/runs/111">CI run 111</a>\', realVsCode: \'<a href="https://github.com/hempe/vscode-dot-studio/actions/runs/222">r</a>\' });', html);
        expect(filled.unknown).toEqual(['other']);
        expect(await run('return lib.placeholders(input);', filled.html)).toEqual([]);
        expect(await run('return lib.linkedRuns(input);', filled.html)).toEqual({ ci: '111', chain: '222' });
    });

    it('site/index.html has a marker for each number the script writes', () => {
        const html = readFileSync(join(repo, 'site', 'index.html'), 'utf8');
        for (const key of ['unitTests', 'csharpTests', 'realVsCode', 'languages']) expect(html).toContain(`<!--n:${key}-->`);
    });
});
