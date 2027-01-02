// Chapter 6, part b: the Test Explorer beyond Run All (check-test-explorer.mjs, check-broken-build.mjs, check-discover-after-build.mjs),
// on Contoso after 6.1-6.5. Run Test on single tests in the Testing view (one xUnit v2 test, one NUnit case: every other test stays "not
// run"), Run Tests in the Solution Explorer's menu of a test project, a double-click on a failed test, a test project mapped to Release in
// the Configuration Manager (#148), xUnit v3 theory rows (a project of the step's own added to Contoso.slnx), a project that does not
// build (errored, the compiler's error line in the message), Cancel during a slow build (from the Testing view and from the Solution
// Explorer, #147), and shinobi.tests.discoverAfterBuild on and off, then Run All Tests on test projects that are restored only.
//
// Fixtures -> how they enter the chain: the steps write what they need into the workspace (Rows.Tests, Broken.cs, a slow target, the
// workspace setting) and are detours, so the workspace is Contoso again after each; a test project "restored only" is one whose bin
// folder the step deleted (bin is no part of a mark, so it stays deleted: the next run or refresh builds it again).
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { json, recorded, removeWhenFree, runIn, tfm } from '../steps-lib.mjs';
import { brief, collectRun, fromTree, hasResult, notRun, processes, testing, writeFiles, writeWhenFree } from '../helpers/p7.mjs';

const DONE = ['passed', 'failed', 'errored', 'error', 'skipped'];
const PROJECTS = ['Shop.Core.Tests', 'Shop.Core.XUnit2Tests', 'Shop.Core.NUnitTests'];

/** Runs `start`, waits for the run's end, then walks the view until the tests of `keys` have a result; the last walk */
async function runAndRead(ctx, t, start, keys, seconds = 240) {
    await start();
    await t.waitForRunEnd(seconds);
    let entries = [];
    await ctx.waitFor(async () => { entries = await t.walk(300); return keys.every(key => DONE.includes(entries.find(e => e.key === key)?.state)); }, 60, 1000);
    return entries;
}

/** The Testing view walked until each of Contoso's test projects shows its tests (discovery can end a moment after a refresh) */
async function walkAll(ctx, t) {
    let entries = [];
    const shown = () => PROJECTS.map(p => `${p} ${t.leaves(entries, `${p} >`).length}`).join(', ');
    if (!await ctx.waitFor(async () => { entries = await t.walk(300); return PROJECTS.every(p => t.leaves(entries, `${p} >`).length >= 3); }, 120, 1000)) {
        ctx.note(`not every test project shows its tests (leaves per project): ${shown()}`);
    }
    return entries;
}

/** The workspace's own setting (a detour takes it back): .vscode/settings.json with `values` on top */
async function workspaceSettings(ctx, values) {
    const file = ctx.at('.vscode', 'settings.json');
    let settings = {};
    try { settings = JSON.parse(readFileSync(file, 'utf8')); } catch { /* none yet */ }
    await writeFiles(ctx, { '.vscode/settings.json': `${JSON.stringify({ ...settings, ...values }, null, 4)}\n` });
}

/**
 * The test projects "restored only": their bin folders deleted and their project files saved again (an edit from outside: the Test
 * Explorer evaluates them again without a build and finds no output). On Windows a file a test host still holds is retried: up to 2
 * minutes (Windows CI 51822019723, 6.15 right after 6.14's discovery: ENOTEMPTY on NUnitTests/bin/Debug after rmSync's own retries)
 */
async function unbuild(ctx) {
    for (const project of PROJECTS) {
        await removeWhenFree(ctx, ctx.at('tests', project, 'bin'), 120);
        const file = ctx.at('tests', project, `${project}.csproj`);
        await writeWhenFree(ctx, file, `${readFileSync(file, 'utf8')}\n`);
    }
}

const THEORIES = `namespace Rows;

public class RowTests
{
    [Theory]
    [InlineData(1)]
    [InlineData(2)]
    [InlineData(-3)]
    public void IsPositive(int value) => Assert.True(value > 0, $"{value} is not positive");

    public static IEnumerable<object[]> Shapes()
    {
        // The failing row first: the passing one after it must not hide the failure
        yield return new object[] { new Shape(-1) };
        yield return new object[] { new Shape(2) };
    }

    [Theory]
    [MemberData(nameof(Shapes))]
    public void HasArea(Shape shape) => Assert.True(shape.Side > 0, $"{shape} has no area");
}

// Not serializable: xUnit cannot list HasArea's rows before the run, it finds them while it runs
public class Shape(int side)
{
    public int Side { get; } = side;
    public override string ToString() => $"Shape {Side}";
}
`;

const windows = process.platform === 'win32';
const sleeps = () => processes().filter(line => windows ? /ping(\.exe)?\s+-n 98 127\.0\.0\.1/.test(line) : /(^|\s|\/)sleep 97\b/.test(line));
/** Shop.Core.XUnit2Tests with a target that sleeps 97 s before its build (found in the process list by its own command line) */
async function slowProject(ctx) {
    const csproj = ctx.at('tests/Shop.Core.XUnit2Tests/Shop.Core.XUnit2Tests.csproj');
    const slow = windows ? 'ping -n 98 127.0.0.1 &gt; nul' : 'sleep 97';
    await writeWhenFree(ctx, csproj, readFileSync(csproj, 'utf8').replace('</Project>', `  <Target Name="SlowOnPurpose" BeforeTargets="Build">\n    <Exec Command="${slow}" />\n  </Target>\n</Project>`));
}
const builds = ctx => processes().filter(line => /dotnet(\.exe)?["]?\s+build\b/.test(line) && (line.includes(ctx.ws.folder) || line.includes('Shop.Core.XUnit2Tests')));
const cancelButton = ctx => ctx.win.locator('.part.sidebar .pane-header .action-label[aria-label^="Cancel Test Run"], .part.sidebar .codicon-testing-cancel-icon').first();

export default {
    id: 6, title: 'Tests', from: 'checkpoint-2',
    steps: [
        {
            id: '6.6', title: 'Run Test on single tests in the Testing view: one xUnit v2 test, one NUnit case; the others stay "not run"', budget: 600,
            tour: {
                do: 'Run **Test: Clear All Results**; in the Testing view click **Run Test** on Shop.Core.XUnit2Tests\' NoDiscountBelowTen, then on one case of Shop.Core.NUnitTests\' CountsQuantities.',
                expect: 'Each run gives only its test a result (passed); every other test stays "not run".',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const t = await testing(ctx);
                await t.show();
                await t.clearResults();
                const entries = await walkAll(ctx, t);
                const leaves = t.leaves(entries);
                const xunit2 = leaves.find(e => e.key.startsWith('Shop.Core.XUnit2Tests >') && e.name === 'NoDiscountBelowTen');
                const nunitCase = leaves.find(e => e.key.startsWith('Shop.Core.NUnitTests >') && e.key.includes('> CountsQuantities >'));
                ctx.record('listed', !!xunit2 && !!nunitCase, brief(leaves));
                if (!xunit2 || !nunitCase) return;
                const set = leaves.filter(e => !notRun(e));
                if (set.length) ctx.note(`after Clear All Results: ${brief(set)}`);

                const afterOne = t.leaves(await runAndRead(ctx, t, async () => t.rowAction(await t.rowOf(xunit2.key), 'Run Test'), [xunit2.key]));
                ctx.record('xunit2-passed', afterOne.find(e => e.key === xunit2.key)?.state === 'passed', brief(afterOne.filter(e => e.key === xunit2.key)));
                const others1 = afterOne.filter(e => e.key !== xunit2.key && !notRun(e));
                ctx.record('others-not-run', afterOne.length >= leaves.length && others1.length === 0, brief(others1));

                const afterTwo = t.leaves(await runAndRead(ctx, t, async () => t.rowAction(await t.rowOf(nunitCase.key), 'Run Test'), [nunitCase.key]));
                ctx.record('nunit-case-passed', afterTwo.find(e => e.key === nunitCase.key)?.state === 'passed', brief(afterTwo.filter(e => e.key.includes('CountsQuantities'))));
                const others2 = afterTwo.filter(e => ![xunit2.key, nunitCase.key].includes(e.key) && !notRun(e));
                ctx.record('others-not-run-2', afterTwo.length >= leaves.length && others2.length === 0, brief(others2));
            },
            expect: recorded(['listed', 'xunit2-passed', 'others-not-run', 'nunit-case-passed', 'others-not-run-2']),
        },
        {
            id: '6.7', title: 'Run Tests in the Solution Explorer\'s menu of Shop.Core.XUnit2Tests: only its tests get results', budget: 600,
            tour: {
                do: 'Run **Test: Clear All Results**; right-click **Shop.Core.XUnit2Tests** in the Solution Explorer, **Run Tests**.',
                expect: 'Its tests get results (NoDiscountBelowTen passed, FailsOnPurpose failed); the other two projects\' tests stay "not run".',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const t = await testing(ctx);
                await t.show();
                await t.clearResults();
                const before = t.leaves(await walkAll(ctx, t));
                ctx.record('cleared', before.length >= 9 && before.every(notRun), brief(before));
                const projectKeys = t.leaves(before, 'Shop.Core.XUnit2Tests >').map(e => e.key);
                const entries = await runAndRead(ctx, t, () => fromTree(ctx, ['Contoso', 'tests'], 'Shop.Core.XUnit2Tests', 'Run Tests'), projectKeys);
                const mine = t.leaves(entries, 'Shop.Core.XUnit2Tests >');
                const others = t.leaves(entries).filter(e => !e.key.startsWith('Shop.Core.XUnit2Tests >'));
                ctx.record('every-result', mine.length >= 4 && mine.every(e => DONE.includes(e.state)), brief(mine));
                ctx.record('passed-and-failed', mine.find(e => e.name === 'NoDiscountBelowTen')?.state === 'passed' && mine.find(e => e.name === 'FailsOnPurpose')?.state === 'failed', brief(mine));
                ctx.record('others-not-run', others.length >= 6 && others.every(notRun), brief(others));
                ctx.state.failedKey = mine.find(e => e.name === 'FailsOnPurpose' && e.state === 'failed')?.key;
            },
            expect: recorded(['cleared', 'every-result', 'passed-and-failed', 'others-not-run']),
        },
        {
            id: '6.8', title: 'A double-click on a failed test opens its file at the test\'s line', budget: 120,
            tour: { do: 'Double-click the failed **FailsOnPurpose** in the Testing view.', expect: 'Its file opens at the test\'s line.', doc: 'docs/tests.md' },
            run: async ctx => {
                const t = await testing(ctx);
                await t.show();
                const entries = await walkAll(ctx, t);
                const key = ctx.state.failedKey ?? t.leaves(entries).find(e => e.name === 'FailsOnPurpose' && e.state === 'failed')?.key;
                if (!key) throw new Error(`no failed FailsOnPurpose: ${brief(t.leaves(entries))}`);
                const row = await t.rowOf(key);
                await row.dblclick();
                const opened = await ctx.waitFor(async () => await ctx.win.locator('.tab[aria-label*="OrderTests.cs"], .tab[aria-label*="BulkDiscountTests.cs"]').count() > 0, 10);
                ctx.record('opens-file', opened, await ctx.win.locator('.tabs-container .tab').allInnerTexts().then(json, () => ''));
                const lineOf = status => Number(status.match(/Ln (\d+)/)?.[1] ?? 0);
                let status = '';
                const atLine = await ctx.waitFor(async () => { status = (await ctx.win.locator('.statusbar').innerText({ timeout: 1000 })).replace(/\s+/g, ' '); return lineOf(status) >= 14 && lineOf(status) <= 25; }, 10);
                ctx.record('at-line', atLine, status.slice(0, 160));
            },
            expect: recorded(['opens-file', 'at-line']),
        },
        {
            id: '6.9', title: 'A test project mapped to Release in the Configuration Manager is built and run in Release (#148)', budget: 600, detour: true,
            tour: {
                do: 'In the **Configuration Manager** set Shop.Core.XUnit2Tests to Release; delete its bin folder; **Run Tests** in its Solution Explorer menu.',
                expect: 'Contoso.slnx maps it to Release under Debug; its tests get results from a build in bin/Release, not bin/Debug.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const project = ctx.at('tests/Shop.Core.XUnit2Tests');
                await ctx.L.runCommand(ctx.win, '.NET: Configuration Manager...');
                const cm = await ctx.L.findFrame(ctx.win, /Configuration Manager[\s\S]*Shop\.Core\.XUnit2Tests/, 40);
                ctx.record('cm-opens', !!cm);
                if (!cm) return;
                await cm.getByLabel('Shop.Core.XUnit2Tests configuration', { exact: true }).click();
                await cm.getByRole('option', { name: 'Release', exact: true }).click();
                const mapped = await ctx.file('Contoso.slnx', /Shop\.Core\.XUnit2Tests\.csproj">\s*<BuildType Solution="Debug\|Any CPU" Project="Release" \/>/, 15);
                ctx.record('mapped-release', mapped.ok, mapped.text.slice(-600));
                rmSync(`${project}/bin`, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
                const t = await testing(ctx);
                await t.clearResults();
                // No tests listed before the run: with bin deleted the project has no build of its configuration, and the view lists it as
                // "not built yet" without tests (docs/tests.md). Waiting for its tests here (walkAll) ran its 120 s each run (2026-12-30);
                // the run below builds it in Release and the walk after it waits for both tests' results
                const mine = t.leaves(await t.runAndRead(() => fromTree(ctx, ['Contoso', 'tests'], 'Shop.Core.XUnit2Tests', 'Run Tests'),
                    entries => ['NoDiscountBelowTen', 'FailsOnPurpose'].every(name => DONE.includes(t.leaves(entries, 'Shop.Core.XUnit2Tests >').find(e => e.name === name)?.state)), 240),
                'Shop.Core.XUnit2Tests >');
                ctx.record('results', mine.find(e => e.name === 'NoDiscountBelowTen')?.state === 'passed' && mine.find(e => e.name === 'FailsOnPurpose')?.state === 'failed', brief(mine));
                ctx.record('built-in-release', existsSync(`${project}/bin/Release`) && !existsSync(`${project}/bin/Debug`), `Release ${existsSync(`${project}/bin/Release`)}, Debug ${existsSync(`${project}/bin/Debug`)}`);
            },
            expect: recorded(['cm-opens', 'mapped-release', 'results', 'built-in-release']),
        },
        {
            id: '6.10', title: 'xUnit v3 theory rows: each [InlineData] row its own result; a [MemberData] theory one test that fails with its row\'s message', budget: 600, detour: true,
            tour: {
                do: 'Add the project Rows.Tests (xUnit v3, a theory with three [InlineData] rows, one failing, and a [MemberData] theory) to Contoso.slnx; **Refresh Tests**; **Test: Run All Tests**.',
                expect: 'IsPositive lists its three rows: 1 and 2 passed, -3 failed with "-3 is not positive"; HasArea is one test, failed with "HasArea(shape: Shape -1): Shape -1 has no area".',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                await writeFiles(ctx, {
                    'tests/Rows.Tests/Rows.Tests.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm()}</TargetFramework>\n    <OutputType>Exe</OutputType>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include="xunit.v3" Version="3.2.2" />\n    <Using Include="Xunit" />\n  </ItemGroup>\n</Project>\n`,
                    'tests/Rows.Tests/RowTests.cs': THEORIES,
                });
                const restored = await runIn(ctx, 'dotnet', ['restore', 'tests/Rows.Tests/Rows.Tests.csproj'], { seconds: 240 });
                if (restored.code !== 0) throw new Error(`dotnet restore Rows.Tests: ${restored.out.slice(-800)}`);
                const slnx = readFileSync(ctx.at('Contoso.slnx'), 'utf8');
                await writeWhenFree(ctx, 'Contoso.slnx', slnx.replace('</Solution>', '  <Project Path="tests/Rows.Tests/Rows.Tests.csproj" />\n</Solution>'));
                const t = await testing(ctx);
                await t.show();
                await ctx.waitFor(async () => (await t.rowTexts()).some(text => text.startsWith('Rows.Tests')), 90);
                await ctx.win.getByRole('button', { name: /Refresh Tests/i }).first().click();
                const theory = name => `Rows.Tests > Rows > RowTests > ${name}`;
                let entries = [];
                await ctx.waitFor(async () => { entries = await t.walk(300); return t.leaves(entries, `${theory('IsPositive')} >`).length >= 3 && entries.some(e => e.key === theory('HasArea')); }, 300, 1000);
                const rows = () => t.leaves(entries, `${theory('IsPositive')} >`);
                ctx.record('three-rows', rows().length === 3, brief(entries.filter(e => e.key.startsWith('Rows.Tests'))));
                // Run All Tests, as the old check (a Run Test on the project's row gave the rows their states but left the Test Results panel without the messages)
                await ctx.L.runCommand(ctx.win, 'Test: Run All Tests');
                await t.waitForRunEnd(480);
                const area = () => t.leaves(entries, theory('HasArea'));
                await ctx.waitFor(async () => { entries = await t.walk(300); return rows().length >= 3 && rows().every(hasResult) && area().every(hasResult); }, 90, 1000);
                const row = value => rows().find(e => new RegExp(`(^|[^-\\d])${value.replace('-', '\\-')}\\)?$`).test(e.name));
                ctx.record('rows-passed', row('1')?.state === 'passed' && row('2')?.state === 'passed', brief(rows()));
                ctx.record('row-failed', row('-3')?.state === 'failed', brief(rows()));
                ctx.record('theory-failed', entries.find(e => e.key === theory('IsPositive'))?.state === 'failed', brief(entries.filter(e => e.key.startsWith(theory('IsPositive')))));
                // the Test Results panel (the chain's settings never open it by themselves; VS Code's default opens it on a failure)
                await ctx.L.runCommand(ctx.win, 'Test Results: Focus on Test Results View');
                const results = ctx.win.locator('.part.panel .monaco-list-row');
                const messages = async () => (await results.allInnerTexts().catch(() => [])).join(' | ').replace(/\s+/g, ' ');
                let message = '';
                await ctx.waitFor(async () => { message = await messages(); return /-3 is not positive/.test(message); }, 20);
                ctx.record('own-message', /-3 is not positive/.test(message) && !/(^|[^-])\b[12] is not positive/.test(message), message.slice(0, 400));
                ctx.record('member-data-one-test', area().length === 1, brief(area()));
                ctx.record('member-data-failed', entries.find(e => e.key === theory('HasArea'))?.state === 'failed', brief(entries.filter(e => e.key.startsWith(theory('HasArea')))));
                await ctx.waitFor(async () => { message = await messages(); return /HasArea\(shape: Shape -1\): Shape -1 has no area/.test(message); }, 20);
                ctx.record('member-data-message', /HasArea\(shape: Shape -1\): Shape -1 has no area/.test(message), message.slice(Math.max(0, message.indexOf('HasArea') - 20), message.indexOf('HasArea') + 300));
            },
            expect: recorded(['three-rows', 'rows-passed', 'row-failed', 'theory-failed', 'own-message', 'member-data-one-test', 'member-data-failed', 'member-data-message']),
        },
        {
            id: '6.11', title: 'A test project that does not build: errored, the compiler\'s error line in the message', budget: 600, detour: true,
            tour: {
                do: 'Write a syntax error into tests/Shop.Core.Tests/Broken.cs; run **Test: Run All Tests**; click the message in **Test Results**.',
                expect: 'Shop.Core.Tests is errored; the message "Build failed" has the error line with its code (CS1001 or the like) and Broken.cs(3,n).',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const { win } = ctx;
                const t = await testing(ctx);
                await t.show();
                await writeFiles(ctx, { 'tests/Shop.Core.Tests/Broken.cs': 'namespace Shop.Core.Tests;\n\npublic class Broken { void M( { } }\n' });
                await ctx.L.runCommand(win, 'Test: Run All Tests');
                const stateOf = () => t.rows.filter({ hasText: /^Shop\.Core\.Tests/ }).first().evaluate(e => ({ state: [...e.querySelectorAll('.codicon')].map(c => c.className).join(' ').match(/testing-(passed|failed|error|errored|queued|running|unset)-icon/)?.[1], text: e.innerText.replace(/\s+/g, ' ') }));
                let now = {};
                const errored = await ctx.waitFor(async () => { now = await stateOf(); return ['error', 'errored', 'failed'].includes(now.state); }, 120, 1000);
                ctx.record('errored', errored, json(now));
                await t.waitForRunEnd(240, 2);
                await ctx.L.runCommand(win, 'Focus on Test Results View');
                const panel = win.locator('.part.panel');
                const message = panel.locator('.monaco-list-row').filter({ hasText: /Build failed/ }).first();
                const listed = await message.waitFor({ timeout: 20000 }).then(() => true, () => false);
                ctx.record('build-failure-listed', listed, (await panel.innerText().catch(() => '')).slice(0, 800));
                if (!listed) return;
                await message.click();
                const shown = async () => `${await panel.innerText().catch(() => '')}\n${await win.locator('.test-output-peek, .peekview-widget').allInnerTexts().then(l => l.join('\n'), () => '')}`;
                let text = '';
                await ctx.waitFor(async () => { text = await shown(); return /error\s+CS\d+/.test(text); }, 15);
                const errorLine = text.split('\n').find(line => /error\s+CS\d+/.test(line)) ?? '';
                ctx.record('compiler-error', /error\s+CS1\d\d\d/.test(text), text.slice(0, 1500));
                ctx.record('file-and-line', /Broken\.cs\(3,\d+\)/.test(text), errorLine || text.slice(0, 1500));
                await win.keyboard.press('Escape');
            },
            expect: recorded(['errored', 'build-failure-listed', 'compiler-error', 'file-and-line']),
        },
        {
            id: '6.12', title: 'Cancel during a slow build stops dotnet build and the process tree under it; no test gets a result after it', budget: 600, detour: true,
            tour: {
                do: 'Give Shop.Core.XUnit2Tests a target that sleeps 97 s before its build; **Test: Run All Tests**; while it sleeps, click **Cancel Test Run** in the Testing view.',
                expect: 'Within 10 s `dotnet build` and the sleep under it are gone, the run ends, no test gets a result after Cancel.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const { win } = ctx;
                const t = await testing(ctx);
                await t.show();
                await slowProject(ctx);
                await t.clearResults();
                const tools = () => processes().filter(line => /\.exec\.cmd|nodemode/i.test(line));
                ctx.record('no-earlier-sleep', sleeps().length === 0, json(sleeps()));
                await ctx.L.runCommand(win, 'Test: Run All Tests');
                const sleeping = await ctx.waitFor(async () => sleeps().length > 0, 300, 1000);
                const before = { builds: builds(ctx), sleeps: sleeps(), tools: tools() };
                ctx.record('slow-build-runs', sleeping && before.builds.length > 0, json(before));
                if (!sleeping) return;
                if (!windows) {
                    // ps: pid ppid pgid args. A sleep in another process group ran in a worker process an earlier build left running
                    const group = line => line.trim().split(/\s+/)[2];
                    const buildPid = before.builds[0]?.trim().split(/\s+/)[0];
                    ctx.record('same-process-group', before.sleeps.every(line => group(line) === buildPid), json(before));
                } else ctx.record('same-process-group', true, 'Windows has no process groups: the old check skipped this there');
                await t.show();
                const resultsBefore = new Map(t.leaves(await t.walk(300)).filter(e => !['unset', '', 'skipped', 'queued', 'running'].includes(e.state)).map(e => [e.key, e.state]));
                const visible = await cancelButton(ctx).waitFor({ timeout: 10000 }).then(() => true, () => false);
                ctx.record('cancel-shown', visible);
                if (visible) await cancelButton(ctx).click(); else await ctx.L.runCommand(win, 'Test: Cancel Test Run');
                let after = {};
                const gone = await ctx.waitFor(async () => { after = { builds: builds(ctx), sleeps: sleeps(), tools: tools() }; return after.builds.length === 0 && after.sleeps.length === 0; }, 10, 250);
                ctx.record('build-gone', after.builds.length === 0, json(after.builds));
                ctx.record('sleep-gone', gone, json(after.sleeps));
                ctx.record('run-ended', await ctx.waitFor(async () => !await t.running(), 20));
                await win.waitForTimeout(3000); // deliberate: no test may get a result after Cancel; a late one would come within this
                const leaves = t.leaves(await t.walk(300));
                const results = leaves.filter(e => !['unset', '', 'skipped'].includes(e.state) && resultsBefore.get(e.key) !== e.state);
                ctx.record('no-result-after-cancel', leaves.length >= 9 && results.length === 0, brief(results.length ? results : leaves));
            },
            expect: recorded(['no-earlier-sleep', 'slow-build-runs', 'same-process-group', 'cancel-shown', 'build-gone', 'sleep-gone', 'run-ended', 'no-result-after-cancel']),
        },
        {
            id: '6.13', title: 'Cancel of Run Tests from the Solution Explorer stops dotnet build too (#147)', budget: 400, detour: true,
            tour: {
                do: 'With the slow target again, **Run Tests** in Shop.Core.XUnit2Tests\' Solution Explorer menu; **Cancel Test Run** while it sleeps.',
                expect: 'The Testing view shows Cancel for that run; within 10 s the build and its sleep are gone; no test of the project gets a result.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const { win } = ctx;
                const t = await testing(ctx);
                await slowProject(ctx);
                ctx.record('no-earlier-sleep', await ctx.waitFor(async () => sleeps().length === 0, 15), json(sleeps()));
                await t.show();
                await t.clearResults();
                await fromTree(ctx, ['Contoso', 'tests'], 'Shop.Core.XUnit2Tests', 'Run Tests');
                const sleeping = await ctx.waitFor(async () => sleeps().length > 0, 180, 1000);
                ctx.record('slow-build-runs', sleeping, json(builds(ctx)));
                if (!sleeping) return;
                await t.show();
                const visible = await cancelButton(ctx).waitFor({ timeout: 10000 }).then(() => true, () => false);
                ctx.record('cancel-shown', visible);
                if (visible) await cancelButton(ctx).click(); else await ctx.L.runCommand(win, 'Test: Cancel Test Run');
                let after = {};
                const gone = await ctx.waitFor(async () => { after = { builds: builds(ctx), sleeps: sleeps() }; return after.builds.length === 0 && after.sleeps.length === 0; }, 10, 250);
                ctx.record('gone', gone, json(after));
                await win.waitForTimeout(3000); // deliberate: no test may get a result after Cancel; a late one would come within this
                const leaves = t.leaves(await t.walk(300), 'Shop.Core.XUnit2Tests >');
                const results = leaves.filter(e => !['unset', '', 'skipped'].includes(e.state));
                ctx.record('no-result-after-cancel', leaves.length >= 4 && results.length === 0, brief(results.length ? results : leaves));
            },
            expect: recorded(['no-earlier-sleep', 'slow-build-runs', 'cancel-shown', 'gone', 'no-result-after-cancel']),
        },
        {
            id: '6.14', title: 'shinobi.tests.discoverAfterBuild on: after Build Solution the Testing view lists the tests', budget: 600, detour: true,
            tour: {
                do: 'Set `shinobi.tests.discoverAfterBuild` to true; the test projects restored only (their bin deleted); **Ctrl+Shift+B**.',
                expect: 'The three test projects say "not built yet"; after the build their tests are discovered.',
                doc: 'docs/settings.md',
            },
            run: async ctx => {
                const t = await testing(ctx);
                await t.show();
                await workspaceSettings(ctx, { 'shinobi.tests.discoverAfterBuild': true });
                await unbuild(ctx);
                ctx.record('not-built-yet', await ctx.waitFor(async () => await t.notBuilt() === 3, 60), json(await t.rowTexts()));
                await ctx.L.runCommand(ctx.win, 'View: Focus Active Editor Group').catch(() => {});
                await ctx.win.keyboard.press('Control+Shift+b');
                const dll = ctx.at(`tests/Shop.Core.Tests/bin/Debug/${tfm()}/Shop.Core.Tests.dll`);
                await ctx.waitFor(() => existsSync(dll), 300, 1000);
                ctx.record('discovered', await ctx.waitFor(async () => await t.notBuilt() === 0, 120, 1000), json(await t.rowTexts()));
            },
            expect: recorded(['not-built-yet', 'discovered']),
        },
        {
            id: '6.15', title: 'shinobi.tests.discoverAfterBuild off: a build discovers nothing; Refresh Tests builds and discovers', budget: 600, detour: true,
            tour: {
                do: 'Set `shinobi.tests.discoverAfterBuild` to false; the test projects restored only; **Ctrl+Shift+B**; then **Refresh Tests**.',
                expect: 'After the build they still say "not built yet"; the refresh builds and discovers them.',
                doc: 'docs/settings.md',
            },
            run: async ctx => {
                const t = await testing(ctx);
                await t.show();
                await workspaceSettings(ctx, { 'shinobi.tests.discoverAfterBuild': false });
                await unbuild(ctx);
                ctx.record('not-built-yet', await ctx.waitFor(async () => await t.notBuilt() === 3, 60), json(await t.rowTexts()));
                await ctx.L.runCommand(ctx.win, 'View: Focus Active Editor Group').catch(() => {});
                await ctx.win.keyboard.press('Control+Shift+b');
                const dll = ctx.at(`tests/Shop.Core.Tests/bin/Debug/${tfm()}/Shop.Core.Tests.dll`);
                await ctx.waitFor(() => existsSync(dll), 300, 1000);
                await ctx.win.waitForTimeout(15000); // deliberate: with discovery off nothing may be discovered after the build; it would come within this
                ctx.record('nothing-discovered', await t.notBuilt() === 3, json(await t.rowTexts()));
                await ctx.win.getByRole('button', { name: /Refresh Tests/i }).first().click();
                ctx.record('refresh-discovers', await ctx.waitFor(async () => await t.notBuilt() === 0, 180, 1000), json(await t.rowTexts()));
            },
            expect: recorded(['not-built-yet', 'nothing-discovered', 'refresh-discovers']),
        },
        {
            id: '6.16', title: 'Run All Tests on test projects that are restored only: built, run, the tree filled in', budget: 900, detour: true,
            tour: {
                do: 'The test projects restored only (their bin deleted); **Test: Run All Tests**.',
                expect: 'They say "not built yet" with no tests listed; the run builds them, fills the tree: FailsOnPurpose failed in all three, RejectsZeroQuantity, NoDiscountBelowTen and SumsTheLines passed.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const t = await testing(ctx);
                await t.show();
                await t.clearResults();
                await unbuild(ctx);
                // a window that starts on them (as after a clone): Reload Window, so the Test Explorer knows no tests of an earlier build
                await ctx.L.runCommand(ctx.win, 'Developer: Reload Window');
                await ctx.waitFor(async () => !!await ctx.L.openSolutionExplorer(ctx.win).catch(() => undefined), 120, 1000);
                await t.show();
                ctx.record('not-built-yet', await ctx.waitFor(async () => await t.notBuilt() === 3, 90), json(await t.rowTexts()));
                ctx.record('no-test-listed', (await t.rowTexts()).length === 3, json(await t.rowTexts()));
                await ctx.L.runCommand(ctx.win, 'Test: Run All Tests');
                await t.waitForRunEnd(480);
                let entries = [];
                const failing = () => entries.filter(e => e.name === 'FailsOnPurpose');
                await ctx.waitFor(async () => { entries = await t.walk(300); return failing().length >= 3 && failing().every(e => e.state === 'failed'); }, 120, 1000);
                ctx.record('built', await t.notBuilt() === 0, json(await t.rowTexts()));
                const leaves = t.leaves(entries);
                ctx.record('tree-filled', PROJECTS.every(p => t.leaves(entries, `${p} >`).length >= 3), brief(leaves));
                ctx.record('fails-on-purpose', failing().length >= 3 && failing().every(e => e.state === 'failed'), brief(failing()));
                for (const [project, name] of [['Shop.Core.Tests', 'RejectsZeroQuantity'], ['Shop.Core.XUnit2Tests', 'NoDiscountBelowTen'], ['Shop.Core.NUnitTests', 'SumsTheLines']]) {
                    const test = leaves.find(e => e.key.startsWith(`${project} >`) && e.name === name);
                    ctx.record('passed', test?.state === 'passed', brief(test ? [test] : leaves));
                }
            },
            expect: recorded(['not-built-yet', 'no-test-listed', 'built', 'tree-filled', 'fails-on-purpose', 'passed']),
        },
    ],
};

