/**
 * src/test/e2e/chain/lanes.mjs and lanes.json: the chain's CI lanes (chain.yml). lanes.json must fit the real scenario (every main
 * chapter in exactly one lane or skipped, side tours no lane names go to the `rest` lane), the matrix per system, the report of the lanes'
 * summaries. The module is ESM, so each case runs in a node child process (as chainRunner.test.ts).
 */
import { execFile } from 'child_process';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

const chain = resolve(__dirname, '../../e2e/chain');
const lanesUrl = pathToFileURL(join(chain, 'lanes.mjs')).href;
const scenarioUrl = pathToFileURL(join(chain, 'runner/scenario.mjs')).href;

/** Runs `body` with `lanes` (the module), `config` (lanes.json) and `ids` (the real scenario's chapter IDs) in node */
function run(body: string): Promise<any> {
    const script = `import * as lanes from ${JSON.stringify(lanesUrl)};
import { loadScenario } from ${JSON.stringify(scenarioUrl)};
import { readFileSync } from 'node:fs';
const config = JSON.parse(readFileSync(${JSON.stringify(join(chain, 'lanes.json'))}, 'utf8'));
const ids = (await loadScenario(${JSON.stringify(chain)})).map(c => c.id);
const result = await (async () => { ${body} })();
process.stdout.write(JSON.stringify(result));`;
    return new Promise((ok, fail) => execFile(process.execPath, ['--input-type=module', '-e', script], { maxBuffer: 10 * 1024 * 1024 },
        (error, stdout, stderr) => error ? fail(new Error(stderr || String(error))) : ok(JSON.parse(stdout))));
}

const fake = `({
    start: { name: 'start', chapters: '1,2', budget: { linux: 20, windows: 30, macos: 40 } },
    lanes: [
        { name: '3', chapters: '3', budget: { linux: 10, windows: 15, macos: 20 } },
        { name: '7', chapters: '7', env: { PW_TFM: 'net10.0' }, budget: { linux: 10, windows: 15, macos: 20 } },
        { name: 'side', rest: true, chapters: 'S-a', budget: { linux: 10, windows: 15, macos: 20 } },
        { name: 'vsx', chapters: 'S-vsx', csharp: 'open-vsx', budget: { linux: 5, windows: 5, macos: 5 } },
    ],
    skip: { 0: 'smoke' },
})`;
const fakeIds = `[0, 1, 2, 3, 7, 'S-a', 'S-b', 'S-vsx']`;

describe('chain lanes: lanes.json against the scenario', () => {
    it('puts every main chapter and side tour of the scenario into exactly one lane (or skip)', async () => {
        const r = await run(`
            const resolved = lanes.resolveLanes(config, ids);
            const all = [config.start, ...resolved].flatMap(l => l.chapters.split(',').filter(Boolean));
            const skipped = Object.keys(config.skip ?? {});
            return { errors: lanes.laneErrors(config, ids), missing: ids.map(String).filter(id => !all.includes(id) && !skipped.includes(id)), twice: all.filter((id, i) => all.indexOf(id) !== i) };`);
        expect(r).toEqual({ errors: [], missing: [], twice: [] });
    });

    it('keeps chapter 7 and the side tours of the debug lane on net10.0 and nothing else', async () => {
        const r = await run(`return lanes.matrix(config, ids, ['ubuntu-latest']).lanes.filter(l => Object.keys(l.env).length).map(l => [l.chapters, l.env]);`);
        expect(r).toEqual([['7', { PW_TFM: 'net10.0' }], ['S-debug-console,S-exceptions-vsdbg,S-blazor,S-startup-profiles,S-inline-values,S-dotnet-watch', { PW_TFM: 'net10.0' }]]);
    });
});

describe('chain lanes: the rules', () => {
    it('finds a main chapter in no lane, one in two lanes, an unknown chapter and a missing budget', async () => {
        const r = await run(`const c = ${fake}; c.lanes[0].chapters = '3,2,9'; delete c.lanes[1].budget.windows;
            return lanes.laneErrors(c, [...${fakeIds}, 8]);`);
        expect(r).toEqual([
            'chapter 2 is in lane start and lane 3',
            'lane 3: no chapter 9 in the scenario',
            'lane 7: no budget for windows',
            'main chapter 8 is in no lane (lanes.json)',
        ]);
    });

    it('wants exactly one rest lane', async () => {
        const r = await run(`const c = ${fake}; c.lanes[2].rest = false; return lanes.laneErrors(c, ${fakeIds});`);
        expect(r).toEqual(['exactly one lane takes the side tours no lane names (rest: true)']);
    });

    it('sends a side tour no lane names to the rest lane', async () => {
        const r = await run(`return lanes.resolveLanes(${fake}, ${fakeIds}).map(l => [l.name, l.chapters]);`);
        expect(r).toEqual([['3', '3'], ['7', '7'], ['side', 'S-a,S-b'], ['vsx', 'S-vsx']]);
    });

    it('makes the matrix per system with its budget, the job limit and the lane\'s C# extension', async () => {
        const r = await run(`return lanes.matrix(${fake}, ${fakeIds}, ['ubuntu-latest', 'windows-latest']);`);
        expect(r.start).toEqual([
            { os: 'ubuntu-latest', system: 'linux', name: 'start', chapters: '1,2', budget: 20, timeout: 45, env: {}, csharp: '' },
            { os: 'windows-latest', system: 'windows', name: 'start', chapters: '1,2', budget: 30, timeout: 55, env: {}, csharp: '' },
        ]);
        expect(r.lanes.map((l: any) => `${l.system} ${l.name} ${l.chapters} ${l.budget} ${l.csharp}`)).toEqual([
            'linux 3 3 10 ', 'linux 7 7 10 ', 'linux side S-a,S-b 10 ', 'linux vsx S-vsx 5 open-vsx',
            'windows 3 3 15 ', 'windows 7 7 15 ', 'windows side S-a,S-b 15 ', 'windows vsx S-vsx 5 open-vsx',
        ]);
    });

    it('runs the chapters a dispatch names in one job per system, with the lanes\' settings for them', async () => {
        const r = await run(`const c = ${fake}; return [lanes.matrix(c, [], ['windows-latest'], { chapters: '1-7', budget: '60' }), lanes.matrix(c, [], ['ubuntu-latest'], { chapters: 'S-vsx' })];`);
        expect(r[0]).toEqual({ start: [], lanes: [{ os: 'windows-latest', system: 'windows', name: 'chapters', chapters: '1-7', budget: 60, timeout: 85, env: { PW_TFM: 'net10.0' }, csharp: '' }] });
        expect(r[1].lanes[0]).toMatchObject({ chapters: 'S-vsx', budget: 150, env: {}, csharp: 'open-vsx' });
    });

    it('refuses a matrix when lanes.json does not fit the scenario', async () => {
        await expect(run(`return lanes.matrix(${fake}, [...${fakeIds}, 12], ['ubuntu-latest']);`)).rejects.toThrow(/main chapter 12 is in no lane/);
    });
});

describe('chain lanes: the report', () => {
    const summaries = `({
        'chain-ubuntu-latest-3-10': { seconds: 600, counts: { pass: 5, fail: 1, 'not-run': 2 }, results: [
            { assertion: '3.2/run', title: 'Build', result: 'pass' },
            { assertion: '3.4/rows', title: 'The   Error List', result: 'fail', detail: 'no row\\nsecond line' }] },
        'chain-windows-latest-start': { seconds: 120, counts: { pass: 3, fail: 0, 'not-run': 0 }, results: [] },
        'chain-windows-latest-8': undefined,
    })`;

    it('lists each lane\'s counts and failed assertions, and a lane without a summary', async () => {
        const r = await run(`return lanes.report(${summaries});`);
        expect(r).toBe([
            '### The chain: 3 lane(s), 2 with failures',
            '',
            '- **linux, lane 3-10**: 5 passed, 1 failed, 2 not run, 0 known issues (XFAIL), 10 min',
            '  - `3.4/rows` The Error List: no row second line',
            '- **windows, lane 8**: no summary.json (the run did not get that far)',
            '- **windows, lane start**: 3 passed, 0 failed, 0 not run, 0 known issues (XFAIL), 2 min',
            '',
        ].join('\n'));
    });

    it('gives status.mjs a --linux or --windows argument per summary', async () => {
        const r = await run(`return lanes.statusArgs({ 'chain-windows-latest-8': '/w/8.json', 'chain-ubuntu-latest-start': '/l/s.json', 'chain-macos-latest-7': undefined, 'other': '/x.json' });`);
        expect(r).toEqual(['--linux', '/l/s.json', '--windows', '/w/8.json']);
    });
});
