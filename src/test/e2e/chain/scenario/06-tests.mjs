// Chapter 6, Tests, on Contoso with the C# extension: the Testing view finds the sample's three test projects (xUnit v3 on Microsoft.Testing
// Platform, xUnit v2 and NUnit on VSTest), Run All Tests gives each test its state (passed, failed with its message, errored, the
// parameterized cases), the status bar counts the run, and the failure's message in the editor opens its peek. Each image of capture.sh's
// chapter 6 scenes on Contoso is the `capture` of the step that reaches its state (1.9 plan, section 4; CM4): tests.png (6.2) and the
// site's tests.gif (6.4). Code coverage (code-coverage.gif, the site's coverage.png) is the side tour S-code-coverage, the missing runtime
// (tests-missing-runtime.png) the side tour S-test-frameworks: both need a folder of their own.
//
// Fixtures -> how they enter the chain: chapter 2's checkpoint (Contoso as the sample); the steps write nothing. A HOME of its own
// (`ownHome`): the test projects' restore never reads the user's NuGet.Config.
import { collapseAll, collapseTests, expandTests, fresh, json, quickOpen } from '../steps-lib.mjs';

/** lib-testing.mjs (the Testing view's walk), loaded when a step runs: a chapter imports no lib at the top level (list-ids.mjs) */
const testing = async ctx => (await import('../../lib-testing.mjs')).testingView(ctx.win);
const DONE = ['passed', 'failed', 'errored', 'error', 'skipped'];
const PROJECTS = ['Shop.Core.NUnitTests', 'Shop.Core.Tests', 'Shop.Core.XUnit2Tests'];
/** The Testing view's rows (VS Code's own view: plain DOM) */
const rows = ctx => ctx.win.locator('.part.sidebar .pane-body .monaco-list-row');
const rowTexts = async ctx => (await rows(ctx).allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
/** The run's time estimate in the status bar (VS Code gives the item the id <extension id>.<item id>) */
const estimate = ctx => ctx.win.locator('.statusbar-item[id$="shinobi.testRunEstimate"]');
const estimateText = async ctx => (await estimate(ctx).innerText({ timeout: 200 }).catch(() => '')).replace(/\s+/g, ' ').trim();
/** The failure's message VS Code draws after FailsOnPurpose's line (a content widget of the editor) */
const failureMessage = ctx => ctx.win.locator('.editor-group-container.active .monaco-editor [monaco-visible-content-widget] .content').filter({ hasText: /Assert\.Equal\(\) Failure: Values differ/ }).first();
/** A button of the Testing view's title bar by its label (VS Code adds the key binding in brackets: "Run Tests (Ctrl+; A)") */
const viewButton = (ctx, label) => ctx.win.locator('.part.sidebar').getByRole('button', { name: new RegExp(`^${label}( \\(|$)`) }).first();

/** The Testing view shown (its activity bar entry) and its three projects listed and built (a refresh builds them) */
async function testsDiscovered(ctx) {
    const t = await testing(ctx);
    await t.show();
    const listed = async () => { const texts = await rowTexts(ctx); return PROJECTS.every(p => texts.some(text => text.startsWith(p))); };
    await ctx.waitFor(listed, 120);
    if ((await rowTexts(ctx)).some(text => text.includes('not built yet'))) {
        await ctx.win.getByRole('button', { name: /Refresh Tests/i }).first().click();
        await ctx.waitFor(async () => !(await rowTexts(ctx)).some(text => text.includes('not built yet')), 300, 1000);
    }
    return t;
}

/** Starts a run with `start` and collects the texts of the status bar's estimate until it is gone (the run ended) */
async function collectRun(ctx, start, seconds = 300) {
    const texts = [];
    let appeared = false;
    await start();
    await ctx.waitFor(async () => {
        const now = await estimateText(ctx);
        if (now) { appeared = true; if (texts.at(-1) !== now) texts.push(now); return false; }
        return appeared && await estimate(ctx).count() === 0;
    }, seconds, 100);
    return { texts, gone: await estimate(ctx).count() === 0 };
}

export default {
    id: 6, title: 'Tests', from: 'checkpoint-2',
    leaves: 'Contoso as the sample, its tests run (7 of 17 fail on purpose)',
    launch: { csharp: true, ownHome: true },
    steps: [
        {
            id: '6.1', title: 'Run All Tests: the three test projects discovered, each test with its state', budget: 900,
            tour: {
                do: 'Open the **Testing** view; run **Test: Run All Tests**.',
                expect: 'Shop.Core.Tests (xUnit v3), Shop.Core.XUnit2Tests (xUnit v2) and Shop.Core.NUnitTests (NUnit) are listed; 10 of 17 pass: FailsOnPurpose fails in each project with its message, MultipliesByQuantity errors, the parameterized cases pass. The status bar counts the run and is gone at its end.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                await fresh(ctx);
                await ctx.tree();
                const t = await testsDiscovered(ctx);
                ctx.state.discovered = await rowTexts(ctx);
                // check-test-explorer.mjs: before any run every test is "not run" (discovery of a project can end a moment after its
                // "not built yet" went: walked until each project has its tests)
                let before = [];
                await ctx.waitFor(async () => { before = await t.walk(300); return PROJECTS.every(p => t.leaves(before, `${p} >`).length >= 3); }, 60, 1000);
                ctx.state.before = t.leaves(before);
                // OrderTests.cs open while the tests run: VS Code then draws the failure's message on its line (opened after the run, the
                // line had none in the chain's runs)
                await quickOpen(ctx, 'tests/Shop.Core.Tests/Orders/OrderTests.cs');
                ctx.state.run = await collectRun(ctx, () => ctx.L.runCommand(ctx.win, 'Test: Run All Tests'), 600);
                await t.waitForRunEnd(300, 5);
                let entries = [];
                await ctx.waitFor(async () => {
                    entries = await t.walk(300);
                    return t.leaves(entries).filter(e => /FailsOnPurpose/.test(e.name)).length >= 3 && t.leaves(entries).every(e => DONE.includes(e.state));
                }, 120, 2000);
                ctx.state.entries = entries;
                ctx.state.leaves = t.leaves(entries);
            },
            expect: [
                {
                    id: '6.1/three-projects',
                    check: async ctx => ({ ok: PROJECTS.every(p => ctx.state.discovered.some(t => t.startsWith(p))) && !ctx.state.discovered.some(t => t.includes('not built yet')), detail: json(ctx.state.discovered) }),
                },
                {
                    id: '6.1/passed',
                    check: async ctx => {
                        const state = name => ctx.state.leaves.filter(e => e.name === name).map(e => e.state);
                        const ok = state('SumsTheLines').includes('passed') && state('NoDiscountBelowTen').includes('passed') && state('RejectsZeroQuantity').includes('passed');
                        return { ok, detail: `SumsTheLines ${json(state('SumsTheLines'))} NoDiscountBelowTen ${json(state('NoDiscountBelowTen'))} RejectsZeroQuantity ${json(state('RejectsZeroQuantity'))}` };
                    },
                },
                {
                    id: '6.1/fails-on-purpose',
                    check: async ctx => {
                        const failing = ctx.state.leaves.filter(e => e.name === 'FailsOnPurpose');
                        // (its message: on its line in the editor, 6.2)
                        const ok = failing.length >= 3 && failing.every(e => e.state === 'failed');
                        return { ok, detail: json(failing.map(e => `${e.key} [${e.state}] ${e.description}`)) };
                    },
                },
                {
                    id: '6.1/errored',
                    check: async ctx => {
                        const states = ctx.state.leaves.filter(e => e.name === 'MultipliesByQuantity').map(e => e.state);
                        return { ok: states.some(s => s === 'error' || s === 'errored'), detail: json(states) };
                    },
                },
                {
                    id: '6.1/parameterized-cases',
                    check: async ctx => {
                        // xUnit v2's theory cases are named by their arguments, NUnit's TestCase rows below CountsQuantities by theirs (1, 3)
                        const cases = ctx.state.entries.filter(e => /^quantity: \d+, expected: \d+/.test(e.name) || / > CountsQuantities > /.test(e.key));
                        const ok = cases.some(e => /^quantity: 10, expected: 10/.test(e.name) && e.state === 'passed') && cases.filter(e => / > CountsQuantities > /.test(e.key) && e.state === 'passed').length >= 2;
                        return { ok, detail: json(cases.map(e => `${e.key} [${e.state}]`)) };
                    },
                },
                {
                    id: '6.1/status-bar-counts',
                    check: async ctx => ({ ok: ctx.state.run.texts.some(t => /^Tests: [1-9]\d*\/\d+ · /.test(t)) && ctx.state.run.gone, detail: json(ctx.state.run.texts) }),
                },
                {
                    // check-test-explorer.mjs
                    id: '6.1/not-run-before',
                    check: async ctx => {
                        const set = ctx.state.before.filter(e => e.state && e.state !== 'unset');
                        return { ok: ctx.state.before.length >= 9 && set.length === 0, detail: json(set.length ? set.map(e => `${e.key} [${e.state}]`) : ctx.state.before.map(e => e.key)) };
                    },
                },
                {
                    // check-test-time-estimate.mjs, its first run: no durations yet
                    id: '6.1/estimating-first',
                    check: async ctx => ({ ok: ctx.state.run.texts.some(t => /^Tests: 0\/\d+ · estimating…$/.test(t)), detail: json(ctx.state.run.texts) }),
                },
                {
                    id: '6.1/running-vstest',
                    check: async ctx => ({ ok: ctx.state.run.texts.some(t => /· running…$/.test(t)), detail: json(ctx.state.run.texts) }),
                },
            ],
        },
        {
            id: '6.2', title: 'The results beside the tests: the Testing view collapsed, OrderTests.cs with its gutter, the Test Results panel', budget: 120,
            tour: {
                do: 'Collapse the Testing view (**Ctrl+Left** in its list); open **OrderTests.cs**; run **Test Results: Focus on Test Results View**.',
                expect: 'The Testing view says 10/17 with the three projects; the editor marks SumsTheLines and RejectsZeroQuantity passed and FailsOnPurpose failed, with its message on the line; the panel shows the run\'s output.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                await (await testing(ctx)).show();
                await collapseTests(ctx);
                await quickOpen(ctx, 'tests/Shop.Core.Tests/Orders/OrderTests.cs');
                await ctx.L.runCommand(ctx.win, 'Test Results: Focus on Test Results View');
                await ctx.win.locator('.part.panel').waitFor({ state: 'visible', timeout: 15000 });
                // the cursor at the top of the file, as Quick Open leaves it, and the editor focused
                await ctx.win.locator('.editor-group-container.active .monaco-editor .view-lines').first().click({ position: { x: 5, y: 5 } });
                await ctx.win.keyboard.press('Control+Home');
                // the pointer off everything (pose's pointer: 'away' goes over the Solution Explorer first, which would show it)
                await ctx.pose({ toasts: 'clear' });
                await ctx.win.mouse.move(1000, 900);
            },
            expect: [
                {
                    id: '6.2/summary',
                    check: async ctx => {
                        const texts = await rowTexts(ctx);
                        const summary = (await ctx.win.locator('.part.sidebar .result-summary-container').innerText().catch(() => '')).replace(/\s+/g, ' ');
                        return { ok: /10\/17/.test(summary) && texts.length === 3 && PROJECTS.every(p => texts.some(t => t.startsWith(p))), detail: `${summary} ${json(texts)}` };
                    },
                },
                {
                    id: '6.2/gutter',
                    check: async ctx => {
                        const editor = ctx.win.locator('.editor-group-container.active .monaco-editor');
                        const ok = await ctx.waitFor(async () => await editor.locator('.codicon-testing-passed-icon').count() >= 2 && await editor.locator('.codicon-testing-failed-icon').count() >= 1, 30);
                        return { ok, detail: 'the gutter has no passed and failed tests' };
                    },
                },
                {
                    id: '6.2/message-on-line',
                    check: async ctx => {
                        const message = failureMessage(ctx);
                        const ok = await ctx.waitFor(async () => /Values differ/.test(await message.innerText({ timeout: 1000 }).catch(() => '')), 30);
                        return { ok, detail: await message.innerText().catch(() => '(no message)') };
                    },
                },
            ],
            capture: {
                file: 'docs/images/tests.png', panel: 'open',
                shows: async ctx => [
                    { name: 'OrderTests.cs in the editor', locator: ctx.win.locator('.tabs-container .tab.active', { hasText: 'OrderTests.cs' }) },
                    { name: 'the failed test in the gutter', locator: ctx.win.locator('.editor-group-container.active .monaco-editor .codicon-testing-failed-icon').first() },
                    { name: 'the failure\'s message on its line', locator: failureMessage(ctx) },
                ],
                volatile: async ctx => [
                    ctx.win.locator('.part.panel'),
                    ctx.win.locator('.part.sidebar .result-summary-container'),
                    ctx.win.locator('.part.sidebar .monaco-list-row .test-label-description'),
                ],
            },
        },
        {
            // (a GIF is recorded from its step's start: this step sets its first frame)
            id: '6.3', title: 'Shop.Core.Tests > Orders > OrderTests open in the Testing view, OrderTests.cs in the editor, no panel', budget: 120,
            tour: {
                do: 'Collapse the Testing view (**Ctrl+Left** in its list); open **Shop.Core.Tests** > **Shop.Core.Tests.Orders** > **OrderTests**; open **Shop.Core.Tests/Orders/OrderTests.cs**; close the panel.',
                expect: 'OrderTests shows its three tests, FailsOnPurpose failed.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                await fresh(ctx);
                await (await testing(ctx)).show();
                await collapseTests(ctx);
                // as capture.sh: the rows clicked open (OrderTests stays selected)
                await expandTests(ctx, ['Shop.Core.Tests', 'Shop.Core.Tests.Orders', 'OrderTests']);
                await quickOpen(ctx, 'tests/Shop.Core.Tests/Orders/OrderTests.cs');
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await ctx.win.mouse.move(1000, 900);
            },
            expect: [{
                id: '6.3/order-tests-open',
                check: async ctx => {
                    const texts = await rowTexts(ctx);
                    return { ok: ['SumsTheLines', 'RejectsZeroQuantity', 'FailsOnPurpose'].every(name => texts.some(t => t.startsWith(name))), detail: json(texts) };
                },
            }],
        },
        {
            id: '6.4', title: 'Run Tests in the Testing view: the status bar counts the run; the failure\'s message in the editor opens its peek', budget: 600,
            tour: {
                do: 'Click **Run Tests** in the Testing view\'s title bar; then click the message **Assert.Equal() Failure: Values differ** at FailsOnPurpose.',
                expect: 'The status bar counts the tests while they run ("Tests: n/17 · ..."); the peek shows Expected: 2, Actual: 1.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                await ctx.hold(1);
                // the pointer off the button once clicked: its tooltip would stay over the tree in the GIF and the tour video
                ctx.state.second = await collectRun(ctx, async () => { await viewButton(ctx, 'Run Tests').click(); await ctx.win.mouse.move(1000, 900); }, 400);
                await (await testing(ctx)).waitForRunEnd(300, 5);
                await ctx.hold(1);
                // the failure's message on its line opens the peek (as capture.sh clicked it); where VS Code draws no message on the
                // line (the chain's runs, 2026-12-24: the gutter has the failed test, the line no message), Go to Next Test Failure
                const message = failureMessage(ctx);
                if (await message.waitFor({ timeout: 30000 }).then(() => true, () => false)) await message.click();
                else {
                    ctx.note('no failure message drawn on the line: the peek through Test: Go to Next Test Failure');
                    await ctx.win.locator('.editor-group-container.active .monaco-editor .view-lines').first().click({ position: { x: 5, y: 5 } });
                    await ctx.L.runCommand(ctx.win, 'Test: Go to Next Test Failure');
                }
                ctx.state.peek = ctx.win.locator('.editor-group-container.active .peekview-widget').first();
                await ctx.state.peek.waitFor({ timeout: 15000 });
                await ctx.waitFor(async () => /Expected:\s*2/.test(await ctx.state.peek.innerText({ timeout: 1000 }).catch(() => '')), 15);
                await ctx.hold(3);
            },
            expect: [
                {
                    id: '6.4/status-bar-counts',
                    check: async ctx => ({ ok: ctx.state.second.texts.some(t => /^Tests: \d+\/\d+ · /.test(t)) && ctx.state.second.gone, detail: json(ctx.state.second.texts) }),
                },
                {
                    // check-test-time-estimate.mjs, its second run: the time left from the first run's durations
                    id: '6.4/time-left',
                    check: async ctx => ({ ok: ctx.state.second.texts.some(t => /^Tests: \d+\/\d+ · (less than a minute|about \d+ (min|h)( \d+ min)?) left$/.test(t)), detail: json(ctx.state.second.texts) }),
                },
                {
                    id: '6.4/no-estimating',
                    check: async ctx => ({ ok: ctx.state.second.texts.length > 0 && !ctx.state.second.texts.some(t => /estimating…/.test(t)), detail: json(ctx.state.second.texts) }),
                },
                {
                    id: '6.4/peek-expected-actual',
                    check: async ctx => {
                        const text = (await ctx.state.peek.innerText().catch(() => '')).replace(/\s+/g, ' ');
                        return { ok: /Expected:\s*2/.test(text) && /Actual:\s*1/.test(text), detail: text.slice(0, 300) };
                    },
                },
            ],
            capture: {
                file: 'site/assets/images/tests.gif', panel: 'closed', box: { x: 48, y: 35, width: 1052, height: 965 },
                shows: async ctx => [{ name: 'the peek with the failure', locator: ctx.state.peek }],
            },
        },
        {
            id: '6.5', title: 'Clean-up: the peek and the editors closed, the Testing view collapsed', budget: 60,
            tour: { do: '(Escape; close the editors; the Testing view collapsed)', expect: 'No editor is open.' },
            run: async ctx => {
                await fresh(ctx);
                await (await testing(ctx)).show();
                await collapseTests(ctx);
                await collapseAll(ctx, await ctx.tree());
            },
            expect: [{ id: '6.5/no-editor', check: async ctx => ({ ok: await ctx.win.locator('.tabs-container .tab').count() === 0, detail: 'an editor is still open' }) }],
        },
    ],
};
