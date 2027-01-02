/**
 * src/test/e2e/chain/runner: the pure parts of the chain runner (scenario validation and run plan, the summary, the checkpoint git
 * operations on a temp repository, the scenario key, the process filter of a reset). The modules are ESM, so each case runs in a node
 * child process, as files.test.ts does (so jsdom, the default environment, is fine: vitest.setup.ts needs its window).
 */
import { describe, expect, it } from "vitest";

import { execFile, execFileSync } from 'child_process';
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'fs';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

const runner = resolve(__dirname, '../../e2e/chain/runner');
const url = (name: string) => pathToFileURL(join(runner, name)).href;

/** Runs `body` (an async function body with `scenario`, `summary`, `checkpoints`, `processes` = the modules, `dir` = a fresh folder) in node */
function run(body: string): Promise<any> {
    const dir = mkdtempSync(join(tmpdir(), 'chain-runner-'));
    const script = `import * as scenario from ${JSON.stringify(url('scenario.mjs'))};
import * as summary from ${JSON.stringify(url('summary.mjs'))};
import * as checkpoints from ${JSON.stringify(url('checkpoints.mjs'))};
import * as processes from ${JSON.stringify(url('processes.mjs'))};
import * as fs from 'node:fs'; import { join } from 'node:path';
const dir = ${JSON.stringify(dir)};
const result = await (async () => { ${body} })();
process.stdout.write(JSON.stringify(result));`;
    return new Promise((ok, fail) => execFile(process.execPath, ['--input-type=module', '-e', script], { maxBuffer: 10 * 1024 * 1024 },
        (error, stdout, stderr) => error ? fail(new Error(stderr || String(error))) : ok(JSON.parse(stdout))));
}

/** A valid chapter with one step, as JS source (functions cannot go through JSON) */
const chapter = (overrides = '', step = '') => `({
    id: 2, title: 'Solution Explorer', from: 'checkpoint-1', leaves: 'Contoso built',
    steps: [{
        id: '2.4', title: 'Show All Files shows excluded files', budget: 60,
        tour: { do: 'Click **Show All Files**.', expect: 'Old/Old.cs appears greyed.', doc: 'docs/solution-explorer.md#show-all-files-and-linked-files' },
        run: async () => {},
        expect: [{ id: '2.4/excluded-greyed', check: async () => ({ ok: true }) }],
        capture: { file: 'docs/images/show-all-files.gif', crop: 'tree', gif: { until: '2.6' } },
        ${step}
    }, { id: '2.6', title: 'later', budget: 10, run: async () => {} }],
    ${overrides}
})`;
const one = `({ id: 1, title: 'From nothing', from: 'empty', leaves: 'Contoso', steps: [{ id: '1.1', title: 'New Project', budget: 30, run: async () => {} }] })`;

describe('chain runner: scenario validation', () => {
    it('accepts the module shape of the plan', async () => {
        const r = await run(`return scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: '02-b.mjs', chapter: ${chapter()} }]).errors;`);
        expect(r).toEqual([]);
    });

    it('fails on unknown keys of a chapter, a step, a tour, an expectation and a capture', async () => {
        const r = await run(`return scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: '02-b.mjs', chapter: ${chapter('colour: 1,', 'retry: 2,')} }]).errors;`);
        expect(r.join('\n')).toMatch(/02-b\.mjs: chapter 2: unknown key "colour"/);
        expect(r.join('\n')).toMatch(/step 2\.4: unknown key "retry"/);
        const nested = await run(`
            const c = ${chapter()}; c.steps[0].tour.note = 'x'; c.steps[0].expect[0].retries = 1; c.steps[0].capture.zoom = 2;
            return scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: '02-b.mjs', chapter: c }]).errors;`);
        expect(nested.join('\n')).toMatch(/step 2\.4: tour: unknown key "note"/);
        expect(nested.join('\n')).toMatch(/assertion 2\.4\/excluded-greyed: unknown key "retries"/);
        expect(nested.join('\n')).toMatch(/step 2\.4: capture: unknown key "zoom"/);
    });

    it('fails on duplicate step and assertion IDs, also across files', async () => {
        const r = await run(`
            const a = ${chapter()}; const b = ${chapter()};
            b.steps = [{ id: '2.4', title: 'again', budget: 5, run: async () => {}, expect: [{ id: '2.4/excluded-greyed', check: async () => ({ ok: true }) }] }];
            return scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: '02a-x.mjs', chapter: a }, { file: '02b-y.mjs', chapter: b }]).errors;`);
        expect(r.join('\n')).toMatch(/duplicate step ID 2\.4/);
        expect(r.join('\n')).toMatch(/duplicate assertion ID 2\.4\/excluded-greyed/);
    });

    it('fails on IDs that do not belong to their chapter or step, and on bad slugs', async () => {
        const r = await run(`
            const c = ${chapter()};
            c.steps[1].id = '3.1';
            c.steps[0].expect.push({ id: '2.5/x', check: async () => ({ ok: true }) }, { id: '2.4/Not A Slug', check: async () => ({ ok: true }) }, { id: '2.4/run', check: async () => ({ ok: true }) });
            return scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: '02-b.mjs', chapter: c }]).errors;`);
        const text = r.join('\n');
        expect(text).toMatch(/step ID 3\.1 is not <chapter>\.<n> of chapter 2/);
        expect(text).toMatch(/assertion ID 2\.5\/x is not 2\.4\/<slug>/);
        expect(text).toMatch(/assertion ID 2\.4\/Not A Slug is not 2\.4\/<slug>/);
        expect(text).toMatch(/assertion ID 2\.4\/run: the runner writes \/run, \/pose and \/capture itself/);
    });

    it('checks budgets, run/expect, capture regions and the gif range', async () => {
        const r = await run(`
            const c = ${chapter()};
            c.steps[0].budget = 0;
            c.steps[0].capture = { file: 'docs/images/a.png', crop: 'tree+nowhere', gif: { until: '2.9' } };
            c.steps[1] = { id: '2.6', title: 'nothing to do', budget: 5 };
            return scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: '02-b.mjs', chapter: c }]).errors;`);
        const text = r.join('\n');
        expect(text).toMatch(/step 2\.4: budget must be a positive number of seconds/);
        expect(text).toMatch(/step 2\.4: capture: unknown region "nowhere"/);
        expect(text).toMatch(/step 2\.4: capture: gif only for a \.gif file/);
        expect(text).toMatch(/step 2\.4: capture: gif\.until 2\.9 is no later step of chapter 2/);
        expect(text).toMatch(/step 2\.6: has neither run nor expect/);
    });

    it("checks a capture's pose and diff keys: shows and volatile are functions, allow names overlays, panel, scale, the image folder", async () => {
        const ok = await run(`const c = ${chapter()};
            c.steps[0].capture = { file: 'site/assets/images/hero.png', crop: 'tree', shows: () => [], volatile: () => [], allow: ['menu', 'toast'], panel: 'closed' };
            return scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: '02-b.mjs', chapter: c }]).errors;`);
        expect(ok).toEqual([]);
        const r = await run(`const c = ${chapter()};
            c.steps[0].capture = { file: 'out/a.png', shows: ['.row'], volatile: '.count', allow: ['menu', 'popup'], panel: 'half', scale: 0 };
            c.steps[0].expect.push({ id: '2.4/pose', check: async () => ({ ok: true }) });
            return scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: '02-b.mjs', chapter: c }]).errors;`);
        const text = r.join('\n');
        expect(text).toMatch(/capture: file must be in docs\/images\/ or site\/assets\/images\//);
        expect(text).toMatch(/capture: shows must be a function ctx => \[locators\]/);
        expect(text).toMatch(/capture: volatile must be a function ctx => \[locators\]/);
        expect(text).toMatch(/capture: allow lists overlays of toast, hover, menu, quickinput, dialog, debug/);
        expect(text).toMatch(/capture: panel is open or closed/);
        expect(text).toMatch(/capture: scale is a width in pixels/);
        expect(text).toMatch(/assertion ID 2\.4\/pose: the runner writes/);
    });

    it("checks a capture's box: a fixed part of the window in whole pixels, not together with crop", async () => {
        const ok = await run(`const c = ${chapter()};
            c.steps[0].capture = { file: 'site/assets/images/hero.png', box: { x: 48, y: 36, width: 1130, height: 964 } };
            return scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: '02-b.mjs', chapter: c }]).errors;`);
        expect(ok).toEqual([]);
        const r = await run(`const c = ${chapter()};
            c.steps[0].capture = { file: 'docs/images/a.png', crop: 'tree', box: { x: 0, y: 0, width: 10.5, height: 0 } };
            return scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: '02-b.mjs', chapter: c }]).errors;`);
        expect(r.join('\n')).toMatch(/capture: box is \{ x, y, width, height \} in whole pixels of the window/);
        expect(r.join('\n')).toMatch(/capture: box or crop, not both/);
    });

    it('starts side tours from their own fixtures (a folder of their own: the window title and the images show its name)', async () => {
        const r = await run(`const fixtures = await import(${JSON.stringify(url('fixtures.mjs'))});
            const c = ${chapter()}; c.id = 'S-fsharp-order'; c.from = 'fsharp-order'; c.steps = [{ id: 'S-fsharp-order.1', title: 'x', budget: 5, run: async () => {} }];
            return { errors: scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: 'side/fsharp-order.mjs', chapter: c }]).errors,
                folders: Object.fromEntries(Object.entries(fixtures.FIXTURES).map(([name, f]) => [name, f.folder])) };`);
        expect(r.errors).toEqual([]);
        expect(r.folders).toEqual({ empty: 'Start', contoso: 'Contoso', 'any-project-types': 'AnyProjectTypes', 'fsharp-order': 'FsOrder', 'shop-folder': 'Shop', 'entity-framework-6': 'Shop6', 'code-coverage': 'Coverage', 'test-frameworks': 'TestFrameworks' });
    });

    it('gives a chapter with ownHome a home folder in the run\'s work folder (never the user\'s NuGet.Config) and the shared packages folder', async () => {
        const r = await run(`const fixtures = await import(${JSON.stringify(url('fixtures.mjs'))});
            const os = await import('node:os');
            const env = fixtures.ownHomeEnv({ work: dir });
            return { env, dir, home: fs.existsSync(join(dir, 'home')), tmp: os.tmpdir() };`);
        expect(r.env.HOME).toBe(join(r.dir, 'home'));
        expect(r.home).toBe(true);
        expect(r.env.NUGET_PACKAGES).toBe(process.platform === 'win32' ? join(r.tmp, 'shinobi-chain-nuget-packages') : '/var/tmp/shinobi-chain-nuget-packages');
        expect(r.env.DOTNET_CLI_TELEMETRY_OPTOUT).toBe('1');
    });

    it('keeps the shared packages folder out of /tmp (RAM) and never takes the user\'s own package cache', async () => {
        const r = await run(`const fixtures = await import(${JSON.stringify(url('fixtures.mjs'))});
            const refused = (() => { try { fixtures.chainNuGetPackages({ CHAIN_NUGET_PACKAGES: '/home/u/.nuget/packages/' }, 'linux', '/home/u'); return ''; } catch (e) { return e.message; } })();
            return {
                linux: fixtures.chainNuGetPackages({}, 'linux', '/home/u'),
                chosen: fixtures.chainNuGetPackages({ CHAIN_NUGET_PACKAGES: '/var/tmp/x' }, 'linux', '/home/u'),
                refused,
            };`);
        expect(r.linux).toBe('/var/tmp/shinobi-chain-nuget-packages');
        expect(r.chosen).toBe('/var/tmp/x');
        expect(r.refused).toMatch(/must not be the user's package cache/);
    });

    it('checks that a chapter starts from a fixture or the checkpoint of an earlier chapter', async () => {
        const r = await run(`
            const c = ${chapter()}; c.from = 'checkpoint-7';
            const d = ${one}; d.from = 'somewhere';
            return scenario.validateScenario([{ file: '01-a.mjs', chapter: d }, { file: '02-b.mjs', chapter: c }]).errors;`);
        expect(r.join('\n')).toMatch(/chapter 1: from "somewhere" is not empty, contoso, any-project-types, fsharp-order, shop-folder, entity-framework-6, code-coverage, test-frameworks, fixture:<path> or checkpoint-<id>/);
        expect(r.join('\n')).toMatch(/chapter 2: from checkpoint-7, but no earlier chapter 7/);
    });

    it('joins the files of one chapter (02a-, 02b-) in file order; their from must agree', async () => {
        const r = await run(`
            const a = ${chapter()}; const b = ${chapter()};
            b.steps = [{ id: '2.50', title: 'drag', budget: 5, run: async () => {} }];
            const ok = scenario.validateScenario([{ file: '02b-y.mjs', chapter: b }, { file: '01-a.mjs', chapter: ${one} }, { file: '02a-x.mjs', chapter: a }]);
            const c = ${chapter()}; c.from = 'contoso'; c.steps = [{ id: '2.51', title: 'x', budget: 5, run: async () => {} }];
            const bad = scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: '02a-x.mjs', chapter: a }, { file: '02b-y.mjs', chapter: c }]);
            return { errors: ok.errors, chapters: ok.chapters.map(ch => ({ id: ch.id, files: ch.files, steps: ch.steps.map(s => s.id) })), bad: bad.errors };`);
        expect(r.errors).toEqual([]);
        expect(r.chapters).toEqual([
            { id: 1, files: ['01-a.mjs'], steps: ['1.1'] },
            { id: 2, files: ['02a-x.mjs', '02b-y.mjs'], steps: ['2.4', '2.6', '2.50'] },
        ]);
        expect(r.bad.join('\n')).toMatch(/02b-y\.mjs: chapter 2: from "contoso" differs from "checkpoint-1" of 02a-x\.mjs/);
    });

    it('accepts side tours S-<name> with step IDs S-<name>.<n>', async () => {
        const r = await run(`return scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} },
            { file: 'side/chinese.mjs', chapter: { id: 'S-chinese', title: 'Chinese', from: 'checkpoint-1', steps: [{ id: 'S-chinese.1', title: 'menus', budget: 5, run: async () => {} }] } }]).errors;`);
        expect(r).toEqual([]);
    });
});

describe('chain runner: run plan', () => {
    const chapters = `[
        { id: 0, from: 'contoso', steps: [] }, { id: 1, from: 'empty', steps: [] }, { id: 2, from: 'checkpoint-1', steps: [] },
        { id: 3, from: 'checkpoint-2', steps: [] }, { id: 4, from: 'checkpoint-3', steps: [] }, { id: 'S-chinese', from: 'checkpoint-2', steps: [] }]`;

    it('parses CHAPTERS lists and ranges', async () => {
        const r = await run(`return [scenario.parseChapterList('2-4'), scenario.parseChapterList('0, 2,5-6'), scenario.parseChapterList('S-chinese,3'), scenario.parseChapterList('')];`);
        expect(r).toEqual([[2, 3, 4], [0, 2, 5, 6], ['S-chinese', 3], []]);
    });

    it('runs the main chapters from 1 by default; the smoke chapter 0 only when asked or alone', async () => {
        const r = await run(`const c = ${chapters};
            const ids = plan => plan.map(p => p.chapter.id);
            return [ids(scenario.planRun(c, {}).run), ids(scenario.planRun(c, { chapters: '0' }).run), ids(scenario.planRun([c[0]], {}).run)];`);
        expect(r).toEqual([[1, 2, 3, 4], [0], [0]]);
    });

    it('START=N with a saved checkpoint of the chapter before restores it; without one runs the chapters before first', async () => {
        const r = await run(`const c = ${chapters};
            const show = plan => ({ restore: plan.restore, prefix: plan.prefix.map(p => p.chapter.id), run: plan.run.map(p => p.chapter.id) });
            return [show(scenario.planRun(c, { start: 3, hasCheckpoint: id => id === 2 })), show(scenario.planRun(c, { start: 3, hasCheckpoint: () => false })),
                    show(scenario.planRun(c, { chapters: 'S-chinese', hasCheckpoint: () => false })), show(scenario.planRun(c, { chapters: '2-3', start: 3, hasCheckpoint: () => false }))];`);
        expect(r[0]).toEqual({ restore: 2, prefix: [], run: [3, 4] });
        expect(r[1]).toEqual({ restore: null, prefix: [1, 2], run: [3, 4] });
        expect(r[2]).toEqual({ restore: null, prefix: [1, 2], run: ['S-chinese'] });
        expect(r[3]).toEqual({ restore: null, prefix: [1, 2], run: [3] });
    });

    it('the scenario key changes with the files of the chapters on the way to the checkpoint and with the fixture, not with later ones', async () => {
        const r = await run(`
            const files = [{ name: '01-a.mjs', text: 'one' }, { name: '02-b.mjs', text: 'two' }];
            const k = checkpoints.scenarioKey(files, 'fixture-1');
            return [k, checkpoints.scenarioKey([...files], 'fixture-1'), checkpoints.scenarioKey([files[0], { name: '02-b.mjs', text: 'TWO' }], 'fixture-1'),
                    checkpoints.scenarioKey(files, 'fixture-2'), checkpoints.scenarioKey([files[1], files[0]], 'fixture-1')];`);
        expect(r[0]).toMatch(/^[0-9a-f]{16}$/);
        expect(r[1]).toBe(r[0]);
        expect(r[2]).not.toBe(r[0]);
        expect(r[3]).not.toBe(r[0]);
        expect(r[4]).toBe(r[0]); // order of the list does not matter, the names do
    });

    it('hashes a fixture folder by its paths and contents, without bin and obj', async () => {
        const r = await run(`
            fs.mkdirSync(join(dir, 'p/bin'), { recursive: true }); fs.writeFileSync(join(dir, 'p/a.cs'), 'class A {}');
            const h1 = checkpoints.hashTree(dir);
            fs.writeFileSync(join(dir, 'p/bin/x.dll'), 'binary');
            const h2 = checkpoints.hashTree(dir);
            fs.writeFileSync(join(dir, 'p/a.cs'), 'class B {}');
            return [h1, h2, checkpoints.hashTree(dir)];`);
        expect(r[0]).toBe(r[1]);
        expect(r[2]).not.toBe(r[0]);
    });
});

describe('chain runner: summary', () => {
    it('a step\'s knownIssue on its systems: its failures and the not-run after them are XFAIL with the issue, passes stay passes; elsewhere nothing changes', async () => {
        const r = await run(`
            const results = [
                { step: 'S-x.2', assertion: 'S-x.2/run', title: 'F5', result: 'fail', seconds: 30, detail: 'locator.waitFor: Timeout' },
                { step: 'S-x.2', assertion: 'S-x.2/built', title: 'F5', result: 'pass', seconds: 0 },
                { step: 'S-x.2', assertion: 'S-x.2/stops', title: 'F5', result: 'not-run', seconds: 0, detail: 'the step failed before' },
                { step: 'S-x.2', assertion: 'S-x.2/only-linux', title: 'F5', result: 'not-run', seconds: 0, detail: 'n/a: Linux only' },
            ];
            const known = { on: ['macos'], issue: 192, why: 'netcoredbg starts no session on macOS' };
            return { mac: summary.withKnownIssue(results, known, 'macos'), linux: summary.withKnownIssue(results, known, 'linux'), none: summary.withKnownIssue(results, undefined, 'macos') };`);
        expect(r.mac.map((x: { result: string }) => x.result)).toEqual(['xfail', 'pass', 'xfail', 'not-run']);
        expect(r.mac[0].detail).toBe('#192 netcoredbg starts no session on macOS: locator.waitFor: Timeout');
        expect(r.mac[2].detail).toBe('#192 netcoredbg starts no session on macOS: the step failed before');
        expect(r.linux.map((x: { result: string }) => x.result)).toEqual(['fail', 'pass', 'not-run', 'not-run']);
        expect(r.none.map((x: { result: string }) => x.result)).toEqual(['fail', 'pass', 'not-run', 'not-run']);
    });

    it('a step\'s knownIssue with `when` applies only where it says true (a kind of .NET, e.g. a source-built SDK, #132)', async () => {
        const r = await run(`
            const results = [{ step: '7.13', assertion: '7.13/run', title: 'watch', result: 'fail', seconds: 30, detail: 'no page' }];
            const known = when => ({ on: ['linux', 'windows', 'macos'], issue: 132, why: 'source-built SDK 11', when: () => when });
            return { yes: summary.withKnownIssue(results, known(true), 'linux'), no: summary.withKnownIssue(results, known(false), 'linux') };`);
        expect(r.yes[0].result).toBe('xfail');
        expect(r.yes[0].detail).toBe('#132 source-built SDK 11: no page');
        expect(r.no[0].result).toBe('fail');
    });

    it('a step\'s knownIssue is validated: systems, an issue number and why', async () => {
        const r = await run(`
            const ok = scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: '02-b.mjs', chapter: ${chapter('', "knownIssue: { on: ['macos'], issue: 192, why: 'netcoredbg' },")} }]).errors;
            const bad = scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: '02-b.mjs', chapter: ${chapter('', "knownIssue: { on: ['mac'], issue: '192' },")} }]).errors;
            const when = scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: '02-b.mjs', chapter: ${chapter('', "knownIssue: { on: ['linux'], issue: 132, why: 'watch', when: () => true },")} }]).errors;
            const badWhen = scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: '02-b.mjs', chapter: ${chapter('', "knownIssue: { on: ['linux'], issue: 132, why: 'watch', when: true },")} }]).errors;
            return { ok, bad, when, badWhen };`);
        expect(r.ok).toEqual([]);
        expect(r.bad.join(' | ')).toMatch(/knownIssue/);
        expect(r.when).toEqual([]);
        expect(r.badWhen.join(' | ')).toMatch(/knownIssue.when must be a function/);
    });

    it('writes one PASS/FAIL line per assertion and exit code 1 when any failed', async () => {
        const r = await run(`
            const results = [
                { step: '6.3', assertion: '6.3/run', title: 'Run the tests', result: 'pass', seconds: 12.34 },
                { step: '6.4', assertion: '6.4/covered-lines', title: 'coverage shows covered lines', result: 'fail', seconds: 3, detail: 'no gutter\\nsecond line' },
                { step: '6.4', assertion: '6.4/uncovered', title: 'coverage shows covered lines', result: 'not-run', seconds: 0 },
            ];
            const s = summary.summarize(results, { started: 0, ended: 65000 });
            return { lines: s.lines, exitCode: s.exitCode, counts: s.counts, json: s.json };`);
        expect(r.lines).toEqual([
            'PASS  6.3/run Run the tests (12.3 s)',
            'FAIL  6.4/covered-lines coverage shows covered lines: no gutter second line',
            'SKIP  6.4/uncovered coverage shows covered lines (not run: the step failed before)',
        ]);
        expect(r.exitCode).toBe(1);
        expect(r.counts).toEqual({ pass: 1, fail: 1, 'not-run': 1, xfail: 0 });
        expect(r.json.seconds).toBe(65);
        expect(r.json.results[1]).toMatchObject({ step: '6.4', assertion: '6.4/covered-lines', result: 'fail', seconds: 3 });
    });

    it('exit code 1 when nothing ran: no result at all, or every assertion not run', async () => {
        const r = await run(`const none = summary.summarize([], { started: 0, ended: 1000 });
            const skipped = summary.summarize([{ step: '0.1', assertion: '0.1/run', title: 't', result: 'not-run', detail: 'only on windows' }], { started: 0, ended: 1000 });
            const known = summary.summarize([{ step: '0.1', assertion: '0.1/x', title: 't', result: 'xfail', detail: '#1' }], { started: 0, ended: 1000 });
            return [none.exitCode, none.json.nothingRan, skipped.exitCode, known.exitCode, known.json.nothingRan];`);
        expect(r).toEqual([1, true, 1, 0, false]);
    });

    it('exit code 0 when all passed, also with notes about restarts', async () => {
        const r = await run(`const s = summary.summarize([{ step: '0.1', assertion: '0.1/run', title: 't', result: 'pass', seconds: 1 }], { started: 0, ended: 1000, events: [{ type: 'restart', step: '0.6', reason: 'hang' }] });
            return { exitCode: s.exitCode, events: s.json.events };`);
        expect(r.exitCode).toBe(0);
        expect(r.events).toEqual([{ type: 'restart', step: '0.6', reason: 'hang' }]);
    });
});

describe('chain runner: checkpoints on a temp repository', () => {
    const hasGit = (() => { try { execFileSync('git', ['--version']); return true; } catch { return false; } })();
    (hasGit ? it : it.skip)('marks, resets (tracked edits, new files, settings; bin and obj stay) and tags', async () => {
        const r = await run(`
            const ws = join(dir, 'ws'); fs.mkdirSync(join(ws, 'src'), { recursive: true });
            fs.writeFileSync(join(ws, '.gitignore'), 'bin/\\nobj/\\n'); fs.writeFileSync(join(ws, 'src/a.cs'), 'one');
            const settings = join(dir, 'settings.json'); fs.writeFileSync(settings, '{"a":1}');
            checkpoints.initRepo(ws);
            checkpoints.mark(ws, 'checkpoint-1', { settingsFile: settings });
            fs.writeFileSync(join(ws, 'src/a.cs'), 'two'); fs.writeFileSync(join(ws, 'src/new.cs'), 'new');
            fs.mkdirSync(join(ws, 'src/bin'), { recursive: true }); fs.writeFileSync(join(ws, 'src/bin/x.dll'), 'built');
            fs.mkdirSync(join(ws, 'empty/dir'), { recursive: true }); fs.writeFileSync(settings, '{"a":2}');
            checkpoints.resetTo(ws, 'checkpoint-1', { settingsFile: settings });
            const after1 = { a: fs.readFileSync(join(ws, 'src/a.cs'), 'utf8'), newExists: fs.existsSync(join(ws, 'src/new.cs')),
                bin: fs.existsSync(join(ws, 'src/bin/x.dll')), settings: fs.readFileSync(settings, 'utf8'), emptyDir: fs.existsSync(join(ws, 'empty')) };
            fs.writeFileSync(join(ws, 'src/a.cs'), 'three');
            checkpoints.mark(ws, 'after-1.2', { settingsFile: settings });
            fs.rmSync(join(ws, 'src/a.cs'));
            checkpoints.resetTo(ws, 'after-1.2', { settingsFile: settings });
            return { after1, after2: fs.readFileSync(join(ws, 'src/a.cs'), 'utf8'), tags: [checkpoints.hasMark(ws, 'checkpoint-1'), checkpoints.hasMark(ws, 'after-1.2'), checkpoints.hasMark(ws, 'nope')],
                status: checkpoints.git(ws, ['status', '--porcelain']).trim() };`);
        expect(r.after1).toEqual({ a: 'one', newExists: false, bin: true, settings: '{"a":1}', emptyDir: false });
        expect(r.after2).toBe('three');
        expect(r.tags).toEqual([true, true, false]);
        expect(r.status).toBe('');
    });

    (hasGit ? it : it.skip)('a reset to a mark of another chapter keeps the running chapter\'s launch.userSettings on top (chapter 11: Fili\'s activity bar)', async () => {
        const r = await run(`
            const ws = join(dir, 'ws'); fs.mkdirSync(ws, { recursive: true }); fs.writeFileSync(join(ws, 'a.cs'), 'one');
            const settings = join(dir, 'settings.json'); fs.writeFileSync(settings, '{"theme":"x","workbench.activityBar.location":"top"}');
            checkpoints.initRepo(ws);
            checkpoints.mark(ws, 'checkpoint-2', { settingsFile: settings });
            fs.writeFileSync(settings, '{"theme":"y"}');
            checkpoints.resetTo(ws, 'checkpoint-2', { settingsFile: settings, userSettings: { 'workbench.activityBar.location': 'default' } });
            const merged = JSON.parse(fs.readFileSync(settings, 'utf8'));
            checkpoints.resetTo(ws, 'checkpoint-2', { settingsFile: settings, userSettings: {} });
            return { merged, plain: fs.readFileSync(settings, 'utf8') };`);
        expect(r.merged).toEqual({ theme: 'x', 'workbench.activityBar.location': 'default' });
        expect(r.plain).toBe('{"theme":"x","workbench.activityBar.location":"top"}');
    });

    (hasGit ? it : it.skip)('a checkpoint tarball restores the workspace with its marks and settings into another folder', async () => {
        const r = await run(`
            const ws = join(dir, 'a', 'Contoso'); fs.mkdirSync(join(ws, 'src/obj'), { recursive: true });
            fs.writeFileSync(join(ws, '.gitignore'), 'bin/\\nobj/\\n'); fs.writeFileSync(join(ws, 'src/a.cs'), 'one'); fs.writeFileSync(join(ws, 'src/obj/x'), 'big');
            const settings = join(dir, 'settings.json'); fs.writeFileSync(settings, '{"theme":"x"}');
            checkpoints.initRepo(ws);
            checkpoints.mark(ws, 'checkpoint-2', { settingsFile: settings });
            const tarball = join(dir, 'store', 'checkpoint-2-abc.tgz');
            checkpoints.saveTarball(ws, tarball);
            const target = join(dir, 'b', 'Contoso');
            checkpoints.restoreTarball(tarball, target);
            return { a: fs.readFileSync(join(target, 'src/a.cs'), 'utf8'), obj: fs.existsSync(join(target, 'src/obj/x')),
                mark: checkpoints.hasMark(target, 'checkpoint-2'), settings: checkpoints.markSettings(target, 'checkpoint-2'),
                status: checkpoints.git(target, ['status', '--porcelain']).trim(), file: checkpoints.tarballName('checkpoint-2', 'abc') };`);
        expect(r).toEqual({ a: 'one', obj: false, mark: true, settings: '{"theme":"x"}', status: '', file: 'checkpoint-2-abc.tgz' });
    });
});

describe('chain runner: where a reset goes (a clean-up step goes to the state its scene started from)', () => {
    const resets = JSON.stringify(url('resets.mjs'));

    it('a normal step and a detour go back to their own start; a clean-up to the start of its scene, with that start\'s processes', async () => {
        const r = await run(`
            const R = await import(${resets});
            const starts = new Map();
            R.noteStart(starts, { id: '7.3' }, { mark: 'after-7.2', before: new Set([1]) });
            R.noteStart(starts, { id: '7.7' }, { mark: 'after-7.6', before: new Set([1, 2]) });
            R.noteStart(starts, { id: '7.8' }, { mark: 'after-7.7', before: new Set([1, 2, 3]) });
            const own = { lastMark: 'after-7.7', before: new Set([1, 2, 3]), starts };
            const plain = (t) => ({ ...t, before: [...t.before] });
            return {
                normal: plain(R.resetTarget({ id: '7.7' }, own)),
                detour: plain(R.resetTarget({ id: '7.7', detour: true }, own)),
                cleanup: plain(R.resetTarget({ id: '7.8', cleanup: '7.3' }, own)),
                unknown: plain(R.resetTarget({ id: '7.8', cleanup: '7.4' }, own)),
            };`);
        expect(r.normal).toEqual({ mark: 'after-7.7', before: [1, 2, 3] });
        expect(r.detour).toEqual({ mark: 'after-7.7', before: [1, 2, 3] });
        expect(r.cleanup).toEqual({ mark: 'after-7.2', before: [1], cleanup: '7.3' });
        expect(r.unknown.mark).toBe('after-7.7');
        expect(r.unknown.note).toMatch(/7\.4 did not run/);
    });

    it('a clean-up step that fails resets the workspace to the files and settings of its scene\'s start (a temp repository)', async () => {
        const r = await run(`
            const R = await import(${resets});
            const ws = join(dir, 'ws'); fs.mkdirSync(ws);
            const settings = join(dir, 'settings.json');
            fs.writeFileSync(join(ws, 'launch.json'), 'sample'); fs.writeFileSync(settings, '{}');
            checkpoints.initRepo(ws);
            checkpoints.mark(ws, 'after-7.2', { settingsFile: settings });
            const starts = new Map();
            R.noteStart(starts, { id: '7.3' }, { mark: 'after-7.2', before: new Set() });
            // the scene: a profile written, a setting changed, both marked
            fs.writeFileSync(join(ws, 'launch.json'), 'compound'); fs.writeFileSync(join(ws, 'Contoso.slnLaunch.user'), 'Startup');
            fs.writeFileSync(settings, '{"a":1}');
            checkpoints.mark(ws, 'after-7.7', { settingsFile: settings });
            // the clean-up fails half-way
            fs.rmSync(join(ws, 'Contoso.slnLaunch.user'));
            const back = R.resetTarget({ id: '7.8', cleanup: '7.3' }, { lastMark: 'after-7.7', before: new Set(), starts });
            checkpoints.resetTo(ws, back.mark, { settingsFile: settings });
            return { mark: back.mark, launch: fs.readFileSync(join(ws, 'launch.json'), 'utf8'), user: fs.existsSync(join(ws, 'Contoso.slnLaunch.user')), settings: fs.readFileSync(settings, 'utf8') };`);
        expect(r).toEqual({ mark: 'after-7.2', launch: 'sample', user: false, settings: '{}' });
    });

    it('validates cleanup: an earlier step of the chapter, not with detour', async () => {
        const ok = await run(`const c = ${chapter()}; c.steps[1].cleanup = '2.4';
            return scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: '02-b.mjs', chapter: c }]).errors;`);
        expect(ok).toEqual([]);
        const r = await run(`const c = ${chapter()};
            c.steps[0].cleanup = '2.6';
            c.steps[1].cleanup = '2.4'; c.steps[1].detour = true;
            return scenario.validateScenario([{ file: '01-a.mjs', chapter: ${one} }, { file: '02-b.mjs', chapter: c }]).errors;`);
        const text = r.join('\n');
        expect(text).toMatch(/step 2\.4: cleanup must be the ID of an earlier step of its chapter/);
        expect(text).toMatch(/step 2\.6: cleanup and detour exclude each other/);
    });

    it('every step titled "Clean-up" of the main chapters names the start of its scene, except the ones that only close views', async () => {
        const r = await run(`
            const chapters = await scenario.loadScenario(${JSON.stringify(resolve(__dirname, '../../e2e/chain'))});
            return chapters.filter(c => /^\\d+$/.test(String(c.id))).flatMap(c => c.steps).filter(s => /^Clean-up\\b/i.test(s.title) && s.cleanup === undefined).map(s => s.id);`);
        // the view-only clean-ups: nothing in the workspace or below VS Code to undo
        expect(r).toEqual(['6.5', '7.16', '7.22']);
    });
});

describe('chain runner: what a reset kills', () => {
    it('parses ps output and picks the processes a step started below VS Code, not VS Code\'s own or the language servers', async () => {
        const r = await run(`
            const ps = [
                '  100     1 /usr/lib/electron42/electron /usr/lib/code/code.mjs --user-data-dir=/w/profile',
                '  101   100 /usr/lib/electron42/electron --type=zygote',
                '  102   100 /usr/lib/electron42/electron --type=utility --utility-sub-type=node.mojom.NodeService',
                '  110   102 /usr/bin/bash --init-file x',
                '  120   102 dotnet /w/extensions/ms-dotnettools.csharp-2.1/.roslyn/Microsoft.CodeAnalysis.LanguageServer.dll',
                '  130   110 dotnet run --project src/Shop.Web',
                '  131   130 /w/Contoso/src/Shop.Web/bin/Debug/net10.0/Shop.Web',
                '  140   102 /usr/bin/bash',
                '  200     1 something else',
            ].join('\\n');
            const table = processes.parseProcessTable(ps, 'linux');
            return { below: processes.descendantsOf(table, 100).sort(), kill: processes.toKill(table, 100, new Set([101, 102, 140])).sort() };`);
        expect(r.below).toEqual([101, 102, 110, 120, 130, 131, 140]);
        expect(r.kill).toEqual([110, 130, 131]);
    });

    it('parses the Windows process list (pid, parent, command line)', async () => {
        const r = await run(`
            const text = '4000 1 "C:\\\\VSCode\\\\Code.exe"\\r\\n4001 4000 "C:\\\\VSCode\\\\Code.exe" --type=utility\\r\\n4002 4001 C:\\\\dotnet\\\\dotnet.exe watch\\r\\n4003 4001 \\r\\n';
            return processes.parseProcessTable(text, 'win32');`);
        expect(r).toEqual([
            { pid: 4000, ppid: 1, cmd: '"C:\\VSCode\\Code.exe"' },
            { pid: 4001, ppid: 4000, cmd: '"C:\\VSCode\\Code.exe" --type=utility' },
            { pid: 4002, ppid: 4001, cmd: 'C:\\dotnet\\dotnet.exe watch' },
            { pid: 4003, ppid: 4001, cmd: '' },
        ]);
    });

    // Windows keeps a process's parent id after the parent ended and gives the id to new processes: the runner's own processes (or any
    // old one) looked like children of a process the step started, and a reset or stop killed them (six Windows chain jobs lost their
    // runner, "The hosted runner lost communication", e.g. run 53180295297)
    it('parses the start times of the Windows list and never takes in a process started before its "parent" (a reused parent id)', async () => {
        const r = await run(`
            const text = [
                '900 4 @100 C:\\\\actions-runner\\\\bin\\\\Runner.Listener.exe run',
                '1000 900 @200 C:\\\\actions-runner\\\\bin\\\\Runner.Worker.exe spawnclient',
                '1100 1000 @300 bash.exe -e run.sh',
                '1200 1100 @400 node run-check.mjs chain/run.mjs',
                '1300 1200 @500 node chain/run.mjs',
                '4000 1300 @600 "C:\\\\VSCode\\\\Code.exe"',
                '4001 4000 @610 "C:\\\\VSCode\\\\Code.exe" --type=utility',
                '7000 4001 @700 dotnet run --project src/Shop.Web',
                '7001 7000 @710 Shop.Web.exe',
                '7100 7000 @50 C:\\\\Windows\\\\old-service.exe',
                '7200 7000 @90 C:\\\\actions-runner\\\\bin\\\\Runner.Listener.exe',
            ].join('\\r\\n');
            const table = processes.parseProcessTable(text);
            return {
                first: table[0],
                below: processes.descendantsOf(table, 4000, { self: 1300 }).sort(),
                kill: processes.toKill(table, 4000, new Set([4001])).sort(),
                strangers: processes.strangersBelow(table, 4000, { self: 1300 }).map(p => p.pid).sort(),
                ancestors: [...processes.ancestorsOf(table, 1300)].sort(),
                guarded: processes.descendantsOf([...table.filter(p => p.pid !== 1300), { pid: 950, ppid: 4001, created: 700, cmd: 'x' },
                    { pid: 1300, ppid: 950, created: 800, cmd: 'node chain/run.mjs' }], 4001, { self: 1300 }).sort(),
            };`);
        expect(r.first).toEqual({ pid: 900, ppid: 4, created: 100, cmd: 'C:\\actions-runner\\bin\\Runner.Listener.exe run' });
        // 7000 got an id an ended process had: an old service and a runner listener name it as their parent
        expect(r.below).toEqual([4001, 7000, 7001]);
        expect(r.kill).toEqual([7000, 7001]);
        expect(r.strangers).toEqual([7100, 7200]);
        expect(r.ancestors).toEqual([1000, 1100, 1200, 1300, 900]);
        // this process and those above it are never below a root, even when their parent ids lead there
        expect(r.guarded).toEqual([7000, 7001]);
    });

    it('no check, chain file or CI step kills a tree with taskkill /T: every tree kill goes through lib/process-tree.mjs', () => {
        const repo = resolve(__dirname, '../../../..');
        const files: string[] = [];
        const walk = (dir: string) => {
            for (const name of readdirSync(dir)) {
                if (name === 'node_modules' || name.startsWith('.') && name !== '.github') continue;
                const path = join(dir, name);
                if (statSync(path).isDirectory()) walk(path);
                else if (/\.(mjs|js|sh|ya?ml)$/.test(name)) files.push(path);
            }
        };
        walk(join(repo, 'src/test/e2e'));
        walk(join(repo, '.github'));
        const offenders = files.filter(f => readFileSync(f, 'utf8').split('\n')
            .some(line => /taskkill/i.test(line) && /['"\s]\/{1,2}T\b/.test(line) && !/^\s*(\/\/|\/?\*|#)/.test(line)));
        expect(offenders.map(f => f.slice(repo.length + 1))).toEqual([]);
    });

    it('a list without start times (Linux, macOS) walks by parent ids alone', async () => {
        const r = await run(`
            const table = processes.parseProcessTable('10 1 a\\n11 10 b\\n12 11 c');
            return { child: processes.isChildOf(table[1], table[0]), below: processes.descendantsOf(table, 10, { self: 99 }) };`);
        expect(r).toEqual({ child: true, below: [11, 12] });
    });
});

describe('chain runner: P0 features for the migration', () => {
    const mod = (name: string) => JSON.stringify(url(name));
    const lib = JSON.stringify(pathToFileURL(resolve(__dirname, '../../e2e/chain/steps-lib.mjs')).href);

    it('starts a chapter from any fixture by its path, with a folder name of its own, settings, files and renames', async () => {
        const r = await run(`const fixtures = await import(${mod('fixtures.mjs')});
            const side = (from, fixture) => ({ file: 'side/cpm.mjs', chapter: { id: 'S-cpm', title: 'CPM', from, ...(fixture ? { fixture } : {}), steps: [{ id: 'S-cpm.1', title: 'x', budget: 5, run: async () => {} }] } });
            const errors = c => scenario.validateScenario([c]).errors;
            return {
                ok: errors(side('fixture:central-packages/cpm', { folder: "R&D/John's Projects", settings: { a: 1 }, files: { 'x.txt': 'x' }, rename: { 'a.sln': null, 'b.sln': 'c/b.sln' } })),
                missing: errors(side('fixture:central-packages/nothing-here')),
                up: errors(side('fixture:../secrets')),
                bad: errors(side('fixture:central-packages/cpm', { folder: '../out', colour: 1, files: { '/abs/x': 1 }, rename: { 'a': '../b' } })),
                stray: scenario.validateScenario([{ file: '01-a.mjs', chapter: { ...${one}, fixture: { folder: 'x' } } }]).errors,
                folder: fixtures.fixtureOf({ id: 'S-cpm', from: 'fixture:central-packages/cpm' }).folder,
                named: fixtures.fixtureOf({ id: 'S-cpm', from: 'fixture:central-packages/cpm', fixture: { folder: 'R&D/Shop' } }).folder,
                source: fixtures.fixtureOf({ id: 'S-cpm', from: 'fixture:central-packages/cpm' }).source,
            };`);
        expect(r.ok).toEqual([]);
        expect(r.missing.join('\n')).toMatch(/no folder src\/__fixtures__\/central-packages\/nothing-here/);
        expect(r.up.join('\n')).toMatch(/from fixture:\.\.\/secrets: no folder/);
        expect(r.bad.join('\n')).toMatch(/fixture: unknown key "colour"/);
        expect(r.bad.join('\n')).toMatch(/fixture: folder is a relative folder name/);
        expect(r.bad.join('\n')).toMatch(/fixture: files: \/abs\/x is no path below the folder/);
        expect(r.bad.join('\n')).toMatch(/fixture: files: \/abs\/x needs its text/);
        expect(r.bad.join('\n')).toMatch(/fixture: rename: a -> \.\.\/b is no path below the folder/);
        expect(r.stray.join('\n')).toMatch(/fixture options only with from: 'fixture:<path>'/);
        expect(r).toMatchObject({ folder: 'cpm', named: 'R&D/Shop', source: 'src/__fixtures__/central-packages/cpm' });
    });

    it('prepares a generic fixture: the copy moved into its folder (with parts), files renamed and deleted', async () => {
        const r = await run(`const fixtures = await import(${mod('fixtures.mjs')});
            const L = { prepareFixture: (name, settings, files) => {
                const work = fs.mkdtempSync(join(dir, 'w-')); const folder = join(work, name.split('/').pop());
                fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(join(folder, 'a.sln'), ''); fs.writeFileSync(join(folder, 'b.slnx'), '');
                fs.writeFileSync(join(folder, 'settings.json'), JSON.stringify(settings)); for (const [p, t] of Object.entries(files)) fs.writeFileSync(join(folder, p), t);
                return { work, folder }; } };
            const ws = fixtures.fixtureOf({ id: 'S-x', from: 'fixture:central-packages/cpm', fixture: { folder: "R&D/John's Projects", settings: { s: 1 }, files: { 'n.txt': 'n' }, rename: { 'a.sln': null, 'b.slnx': 'sub/B.slnx' } } }).prepare(L);
            const list = d => fs.readdirSync(d, { recursive: true }).map(String).sort();
            return { rel: ws.folder.slice(ws.work.length + 1), files: list(ws.folder), settings: fs.readFileSync(join(ws.folder, 'settings.json'), 'utf8') };`);
        expect(r.rel.split(/[\\/]/)).toEqual(['R&D', "John's Projects"]);
        expect(r.files).toEqual(['n.txt', 'settings.json', 'sub', join('sub', 'B.slnx')]);
        expect(JSON.parse(r.settings)).toEqual({ s: 1 });
    });

    it('checks the launch options: the known keys only, env of strings, vsix true or a path, executable a path or env:<NAME>, extensionCopy without-refactorings', async () => {
        const r = await run(`const c = ${one};
            c.launch = { csharp: true, ownHome: true, env: { HTTP_PROXY: 'http://127.0.0.1:1' }, vsix: true, executable: 'env:VSCODIUM_EXECUTABLE', noFolder: true, offline: true, locale: 'zh-cn', install: ['x.y'], extensionCopy: 'without-refactorings' };
            const good = scenario.validateScenario([{ file: '01-a.mjs', chapter: c }]).errors;
            const d = ${one}; d.launch = { offlne: true, env: { A: 1 }, vsix: 3, executable: '', extensionCopy: 'without-everything' };
            return { good, bad: scenario.validateScenario([{ file: '01-a.mjs', chapter: d }]).errors };`);
        expect(r.good).toEqual([]);
        expect(r.bad.join('\n')).toMatch(/launch: unknown key "offlne"/);
        expect(r.bad.join('\n')).toMatch(/launch: env maps names to strings/);
        expect(r.bad.join('\n')).toMatch(/launch: vsix is true/);
        expect(r.bad.join('\n')).toMatch(/launch: executable is a path or env:<NAME>/);
        expect(r.bad.join('\n')).toMatch(/launch: extensionCopy is 'without-refactorings'/);
    });

    it('marks steps and side tours per system and need; checks the names', async () => {
        const r = await run(`const c = ${one};
            c.only = ['linux']; c.needs = ['docker', 'sdk:8', 'runtime:9', 'cmd:xdotool', 'env:VSCODIUM_EXECUTABLE'];
            c.steps[0].only = ['windows', 'macos']; c.steps[0].needs = ['mono'];
            const good = scenario.validateScenario([{ file: '01-a.mjs', chapter: c }]).errors;
            const d = ${one}; d.only = ['win32']; d.steps[0].needs = ['dokker', 'sdk:eight']; d.steps[0].only = [];
            return { good, bad: scenario.validateScenario([{ file: '01-a.mjs', chapter: d }]).errors };`);
        expect(r.good).toEqual([]);
        expect(r.bad.join('\n')).toMatch(/chapter 1: only lists systems of linux, windows, macos/);
        expect(r.bad.join('\n')).toMatch(/step 1\.1: only lists systems/);
        expect(r.bad.join('\n')).toMatch(/step 1\.1: needs: unknown need "dokker"/);
        expect(r.bad.join('\n')).toMatch(/step 1\.1: needs: unknown need "sdk:eight"/);
    });

    it('says why a step does not run here (only, needs) and gives each of its assertions NOT RUN with that reason', async () => {
        const r = await run(`const needs = await import(${mod('needs.mjs')});
            const probed = [];
            const missing = needs.needsChecker(need => { probed.push(need); return need === 'docker' ? 'docker info failed' : undefined; });
            const step = { id: '7.30', title: 'X pointer', expect: [{ id: '7.30/hover' }], capture: { file: 'docs/images/x.png' } };
            return {
                linuxOnWindows: needs.skipReason({ only: ['linux'] }, { system: 'windows', missing }),
                two: needs.skipReason({ only: ['linux', 'macos'] }, { system: 'windows', missing }),
                runs: needs.skipReason({ only: ['linux'], needs: ['mono'] }, { system: 'linux', missing }) ?? null,
                docker: needs.skipReason({ needs: ['mono', 'docker'] }, { system: 'linux', missing }),
                again: needs.skipReason({ needs: ['docker'] }, { system: 'linux', missing }),
                probed,
                systems: [needs.systemOf('win32'), needs.systemOf('darwin'), needs.systemOf('linux')],
                results: needs.notRunResults(step, 'only linux'),
            };`);
        expect(r.linuxOnWindows).toBe('only linux');
        expect(r.two).toBe('only linux, macos');
        expect(r.runs).toBeNull();
        expect(r.docker).toBe('needs docker (docker info failed)');
        expect(r.again).toBe('needs docker (docker info failed)');
        expect(r.probed).toEqual(['mono', 'docker']);
        expect(r.systems).toEqual(['windows', 'macos', 'linux']);
        expect(r.results).toEqual([
            { step: '7.30', assertion: '7.30/run', title: 'X pointer', result: 'not-run', seconds: 0, detail: 'only linux' },
            { step: '7.30', assertion: '7.30/hover', title: 'X pointer', result: 'not-run', seconds: 0, detail: 'only linux' },
            { step: '7.30', assertion: '7.30/pose', title: 'X pointer', result: 'not-run', seconds: 0, detail: 'only linux' },
        ]);
    });

    it('declares recorded assertions by slug (recorded()): their IDs become <step>/<slug>, list-ids sees them', async () => {
        const r = await run(`const { recorded } = await import(${lib});
            const c = ${one}; c.steps[0].expect = [...recorded(['tab-opens', 'saved']), { id: '1.1/plain', check: async () => ({ ok: true }) }];
            const v = scenario.validateScenario([{ file: '01-a.mjs', chapter: c }]);
            const d = ${one}; d.steps[0].expect = recorded(['Bad Slug']);
            return { errors: v.errors, ids: v.chapters[0].steps[0].expect.map(e => e.id), bad: scenario.validateScenario([{ file: '01-a.mjs', chapter: d }]).errors };`);
        expect(r.errors).toEqual([]);
        expect(r.ids).toEqual(['1.1/tab-opens', '1.1/saved', '1.1/plain']);
        expect(r.bad.join('\n')).toMatch(/assertion ID 1\.1\/Bad Slug is not 1\.1\/<slug>/);
    });

    it('records assertions from inside run: a slug recorded in a loop passes only when all passed; early records count, undeclared ones fail', async () => {
        const r = await run(`const rec = await import(${mod('records.mjs')});
            const { recorded } = await import(${lib});
            const step = { id: '2.201', title: 'move', budget: 5, run: async () => {}, expect: recorded(['moved', 'renamed', 'never']) };
            scenario.validateScenario([{ file: '02-a.mjs', chapter: { id: 2, title: 'x', from: 'contoso', steps: [step] } }]);
            const records = new Map();
            rec.addRecord(records, 'moved', true, '[.slnx] moved');
            rec.addRecord(records, 'moved', false, '[.sln] still there');
            rec.addRecord(records, 'moved', true, '[x] fine');
            rec.addRecord(records, 'renamed', true, undefined);
            rec.addRecord(records, 'typo', true, 'x');
            const ctx = { recorded: slug => rec.recordOf(records, slug) };
            return {
                ids: step.expect.map(e => e.id),
                moved: rec.recordOf(records, 'moved'),
                renamed: rec.recordOf(records, 'renamed'),
                never: await step.expect[2].check(ctx),
                viaCheck: await step.expect[0].check(ctx),
                early: [rec.earlyRecord(records, step, step.expect[0]), rec.earlyRecord(records, step, step.expect[2]) ?? null, rec.earlyRecord(records, step, { id: '2.201/moved' }) ?? null],
                undeclared: rec.undeclaredRecords(records, step),
            };`);
        expect(r.ids).toEqual(['2.201/moved', '2.201/renamed', '2.201/never']);
        expect(r.moved).toEqual({ ok: false, detail: '[.sln] still there' });
        expect(r.renamed).toEqual({ ok: true });
        expect(r.never).toEqual({ ok: false, detail: "not recorded: the step's run never called ctx.record('never', ...)" });
        expect(r.viaCheck).toEqual(r.moved);
        expect(r.early).toEqual([{ ok: false, detail: '[.sln] still there', seconds: 0 }, null, null]);
        expect(r.undeclared).toEqual([{ step: '2.201', assertion: '2.201/typo', title: 'move', result: 'fail', seconds: 0, detail: "recorded (passed) but not declared: add 'typo' to the step's recorded([...])" }]);
    });

    it('a slug marked not applicable (ctx.notApplicable) is NOT RUN with "n/a: <reason>"; a real record of the same slug wins', async () => {
        const r = await run(`const rec = await import(${mod('records.mjs')});
            const records = new Map();
            rec.addNotApplicable(records, 'prompt', 'the certificate is trusted');
            rec.addNotApplicable(records, 'mixed', '[.sln] no lock');
            rec.addRecord(records, 'mixed', true, '[.slnx] restarted');
            return { prompt: rec.recordOf(records, 'prompt'), mixed: rec.recordOf(records, 'mixed') };`);
        expect(r.prompt).toEqual({ ok: true, notApplicable: true, detail: 'the certificate is trusted' });
        expect(r.mixed).toEqual({ ok: true, detail: '[.slnx] restarted' });
    });

    it('a slug with a known issue (ctx.knownIssue) that fails is XFAIL #N, one that passes stays a pass; the summary counts xfail apart and exits 0', async () => {
        const r = await run(`const rec = await import(${mod('records.mjs')});
            const sum = await import(${mod('summary.mjs')});
            const records = new Map();
            rec.addKnownIssue(records, 'stays', 210, 'the error stays while its editor is open');
            rec.addRecord(records, 'stays', false, '[CS0168] still listed');
            rec.addKnownIssue(records, 'fixed', 211, 'x');
            rec.addRecord(records, 'fixed', true, 'gone');
            const s = sum.summarize([{ step: '10.9', assertion: '10.9/stays', title: 't', result: 'xfail', detail: '#210: x' }, { step: '10.9', assertion: '10.9/run', title: 't', result: 'pass' }], { started: 0, ended: 1000 });
            return { stays: rec.recordOf(records, 'stays'), fixed: rec.recordOf(records, 'fixed'), counts: s.counts, exitCode: s.exitCode, line: s.lines[0] };`);
        expect(r.stays).toEqual({ ok: true, knownIssue: 210, detail: '#210 the error stays while its editor is open: [CS0168] still listed' });
        expect(r.fixed).toEqual({ ok: true, detail: 'gone (known issue #211 did not show)' });
        expect(r.counts).toEqual({ pass: 1, fail: 0, 'not-run': 0, xfail: 1 });
        expect(r.exitCode).toBe(0);
        expect(r.line).toMatch(/^XFAIL 10\.9\/stays t: #210: x/);
    });

    it('UNTIL=<step> must name a step of the run\'s chapters', async () => {
        const r = await run(`const seq = [{ chapter: { id: 4, steps: [{ id: '4.1' }, { id: '4.7' }] } }, { chapter: { id: 'S-cpm', steps: [{ id: 'S-cpm.2' }] } }];
            return [scenario.untilProblem(seq, '4.7') ?? null, scenario.untilProblem(seq, 'S-cpm.2') ?? null, scenario.untilProblem(seq, undefined) ?? null, scenario.untilProblem(seq, '5.1')];`);
        expect(r.slice(0, 3)).toEqual([null, null, null]);
        expect(r[3]).toBe('UNTIL=5.1: no such step in the chapters of this run (4, S-cpm)');
    });
});

describe('ctx.waitFor\'s poll (runner/poll.mjs)', () => {
    const withPoll = (body: string) => run(`const { poll } = await import(${JSON.stringify(url('poll.mjs'))}); ${body}`);

    it('a condition that never answers ends the wait at its end plus the grace, as a no, and says so', async () => {
        // S-editorconfig.1 (Linux CI 51855894645, 52806346401): one such call held the step 120 s, with no line saying where
        const r = await withPoll(`const hung = []; const start = Date.now();
            const ok = await poll(() => new Promise(() => {}), 0.2, 50, { graceMs: 100, onHung: s => hung.push(s) });
            return { ok, hung, ms: Date.now() - start };`);
        expect(r.ok).toBe(false);
        expect(r.hung).toEqual([0.2]);
        expect(r.ms).toBeGreaterThanOrEqual(250);
        expect(r.ms).toBeLessThan(2000);
    });

    it('a condition that turns true is a yes; one that throws is a no until the end, not hung', async () => {
        const r = await withPoll(`let n = 0; const hung = [];
            const yes = await poll(() => ++n >= 3, 5, 10);
            const no = await poll(() => { throw new Error('frame detached'); }, 0.1, 20, { graceMs: 50, onHung: s => hung.push(s) });
            return { yes, n, no, hung };`);
        expect(r).toEqual({ yes: true, n: 3, no: false, hung: [] });
    });

    it('a slow condition that answers within the grace still counts', async () => {
        const r = await withPoll(`return await poll(() => new Promise(resolve => setTimeout(() => resolve(true), 150)), 0.05, 10, { graceMs: 1000 });`);
        expect(r).toBe(true);
    });

    it('a step that is over ends the wait with its message', async () => {
        const r = await withPoll(`try { await poll(() => false, 5, 10, { stopped: () => true, stopMessage: 'step 2.4 is over' }); return 'went on'; }
            catch (error) { return error.message; }`);
        expect(r).toBe('step 2.4 is over');
    });
});
