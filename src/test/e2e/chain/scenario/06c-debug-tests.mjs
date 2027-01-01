// Chapter 6, part c: debugging tests with the C# extension's coreclr debugger (check-debug-tests.mjs), on Contoso. A breakpoint is set in
// a test before the debugger starts; each way of starting stops there (the debug toolbar, the call stack with the test method, the paused
// line, a local in the Variables view), and after Continue the result shows in the Testing view: Debug Test from the editor gutter's menu
// (Microsoft.Testing.Platform: the test app launched in the debugger), from the Testing view's menu (VSTest: the test host attached, both
// theory cases stop), Debug Tests in the Solution Explorer's menu of a project, and Run Tests / Debug Tests on the solution, a folder and
// a file (Shop.Core.XUnit2Tests gets the folders Extra and More, so that a folder or a file is not the whole project).
//
// Fixtures -> how they enter the chain: 6.20 writes Extra/ExtraTests.cs and More/MoreTests.cs into Shop.Core.XUnit2Tests (kept by the
// marks of the steps after it); 6.30 deletes them and every breakpoint again.
import { existsSync } from 'node:fs';
import { json, recorded, removeWhenFree } from '../steps-lib.mjs';
import { brief, debuggerOf, fromTree, hasResult, openAt, testing, writeFiles } from '../helpers/p7.mjs';

const extraTests = (name, first, second) => `namespace Shop.Core.XUnit2Tests.${name};

public class ${name}Tests
{
    [Fact]
    public void ${first}()
    {
        var sum = 2 + 3;
        Assert.Equal(5, sum);
    }

    [Fact]
    public void ${second}() => Assert.Equal(1, 3 - 2);
}
`;
// The line of `Assert.Equal(5, sum)` in both files
const EXTRA_LINE = 9;
const PROJECTS = ['Shop.Core.Tests', 'Shop.Core.XUnit2Tests', 'Shop.Core.NUnitTests'];
const TARGETS = {
    extraFolder: { label: 'the folder Extra (VSTest)', path: ['Contoso', 'tests', 'Shop.Core.XUnit2Tests'], name: 'Extra', prefix: 'Shop.Core.XUnit2Tests > Shop.Core.XUnit2Tests.Extra >' },
    moreFile: { label: 'the file MoreTests.cs (VSTest)', path: ['Contoso', 'tests', 'Shop.Core.XUnit2Tests', 'More'], name: 'MoreTests.cs', prefix: 'Shop.Core.XUnit2Tests > Shop.Core.XUnit2Tests.More >' },
    catalogFolder: { label: 'the folder Catalog (Microsoft.Testing.Platform)', path: ['Contoso', 'tests', 'Shop.Core.Tests'], name: 'Catalog', prefix: 'Shop.Core.Tests > Shop.Core.Tests.Catalog >' },
    pricingFile: { label: 'the file PriceCalculatorTests.cs (Microsoft.Testing.Platform)', path: ['Contoso', 'tests', 'Shop.Core.Tests', 'Pricing'], name: 'PriceCalculatorTests.cs', prefix: 'Shop.Core.Tests > Shop.Core.Tests.Pricing > PriceCalculatorTests >' },
    productFile: { label: 'the file ProductTests.cs (Microsoft.Testing.Platform)', path: ['Contoso', 'tests', 'Shop.Core.Tests', 'Catalog'], name: 'ProductTests.cs', prefix: 'Shop.Core.Tests > Shop.Core.Tests.Catalog > ProductTests >' },
};
const allDone = (t, prefix) => entries => t.leaves(entries, prefix).length >= 2 && t.leaves(entries, prefix).every(hasResult);
/** The tests below `prefix` have results, no other test has one (recorded as `<slug>-mine` and `<slug>-others`) */
function onlyThese(ctx, t, slug, entries, prefix, minimum = 2) {
    const mine = t.leaves(entries, prefix);
    const others = t.leaves(entries).filter(e => !e.key.startsWith(prefix));
    ctx.record(`${slug}-mine`, mine.length >= minimum && mine.every(hasResult), brief(mine));
    ctx.record(`${slug}-others`, others.length >= 10 && !others.some(hasResult), brief(others.filter(hasResult)));
    return mine;
}
/** The state of the test `name` (the first of that name) in a walk */
const stateOf = (entries, name) => entries.find(e => e.name === name)?.state;

/** Debug Tests from the tree's menu with a breakpoint at `line` of `file` in `method`: stops there, Continue to the end, the results */
async function debugFromTree(ctx, target, file, line, method, variable) {
    const t = await testing(ctx);
    const d = debuggerOf(ctx);
    await d.stopLeftover();
    await t.clearResults();
    await openAt(ctx, file, line);
    ctx.record('breakpoint-set', await d.setBreakpoint());
    await fromTree(ctx, target.path, target.name, 'Debug Tests');
    if (!await d.assertStopped('', method, line, variable)) return;
    const { ended, stops } = await d.continueUntilRunEnds(t);
    ctx.record('continue-to-end', ended, `continued ${stops} stops`);
    let entries = [];
    await ctx.waitFor(async () => { entries = await t.walk(300); return allDone(t, target.prefix)(entries); }, 60, 1000);
    const mine = onlyThese(ctx, t, 'only', entries, target.prefix);
    ctx.record('method-passed', mine.find(e => e.name === method)?.state === 'passed', brief(mine));
}
const STOPPED = ['stops', 'at-line', 'call-stack', 'variables'];

export default {
    id: 6, title: 'Tests', from: 'checkpoint-2',
    steps: [
        {
            id: '6.20', title: 'Shop.Core.XUnit2Tests gets the folders Extra and More; Refresh Tests builds and discovers the test projects', budget: 600,
            tour: {
                do: 'Add Extra/ExtraTests.cs and More/MoreTests.cs to Shop.Core.XUnit2Tests; click **Refresh Tests**.',
                expect: 'The test projects are built and discovered: SumsTheLines (xUnit v3) and TenPercentFromTen (xUnit v2) among them.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                await writeFiles(ctx, {
                    'tests/Shop.Core.XUnit2Tests/Extra/ExtraTests.cs': extraTests('Extra', 'ExtraAdds', 'ExtraSubtracts'),
                    'tests/Shop.Core.XUnit2Tests/More/MoreTests.cs': extraTests('More', 'MoreAdds', 'MoreSubtracts'),
                });
                const t = await testing(ctx);
                await t.show();
                await ctx.win.getByRole('button', { name: /Refresh Tests/i }).first().click();
                ctx.record('refresh-discovers', await ctx.waitFor(async () => await t.notBuilt() === 0 && (await t.rowTexts()).length >= 3, 240, 1000), json(await t.rowTexts()));
                let entries = [];
                const found = await ctx.waitFor(async () => {
                    entries = await t.walk(300);
                    return ['SumsTheLines', 'TenPercentFromTen', 'ExtraAdds', 'MoreAdds'].every(name => entries.some(e => e.name === name));
                }, 120, 2000);
                ctx.record('discovered', found, json(entries.map(e => e.name)));
            },
            expect: recorded(['refresh-discovers', 'discovered']),
        },
        {
            id: '6.21', title: 'Microsoft.Testing.Platform: Debug Test from the gutter\'s menu stops at the breakpoint in SumsTheLines', budget: 480,
            tour: {
                do: 'Open Shop.Core.Tests/Orders/OrderTests.cs at line 13, **F9**; right-click SumsTheLines\' test glyph in the gutter, **Debug Test**; **Continue**.',
                expect: 'The debugger stops at line 13 (SumsTheLines in the call stack, `order` in Variables); after Continue SumsTheLines passed.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const { win } = ctx;
                const t = await testing(ctx);
                const d = debuggerOf(ctx);
                await d.stopLeftover();
                await openAt(ctx, 'Shop.Core.Tests/Orders/OrderTests.cs', 13);
                ctx.record('breakpoint-set', await d.setBreakpoint());
                const editor = win.locator('.editor-group-container.active .monaco-editor').first();
                const lineTop = await editor.locator('.view-line').evaluateAll(lines => {
                    const line = lines.find(l => /\bSumsTheLines\(/.test(l.textContent));
                    return line ? parseFloat(line.style.top) : undefined;
                });
                const glyphs = editor.locator('.glyph-margin-widgets .cgmr[class*="testing-"]');
                const tops = await glyphs.evaluateAll(list => list.map(g => parseFloat(g.style.top)));
                const above = tops.filter(top => top <= lineTop);
                const index = above.length ? tops.indexOf(Math.max(...above)) : -1;
                ctx.record('test-glyph', index >= 0, `line top ${lineTop}, glyph tops ${json(tops)}`);
                if (index < 0) return;
                await glyphs.nth(index).click({ button: 'right' });
                const menu = win.locator('.context-view .monaco-menu:visible');
                if (await menu.first().waitFor({ timeout: 5000 }).then(() => true, () => false)) {
                    ctx.record('glyph-menu', true);
                    const labels = (await menu.last().locator('.action-label').allInnerTexts()).map(l => l.trim());
                    await ctx.L.pickMenu(win, labels.includes('Debug Test') ? ['Debug Test'] : ['SumsTheLines', 'Debug Test']);
                } else {
                    ctx.record('glyph-menu', false, 'no menu: Debug Test at Cursor instead');
                    await openAt(ctx, 'Shop.Core.Tests/Orders/OrderTests.cs', 13);
                    await ctx.L.runCommand(win, 'Test: Debug Test at Cursor');
                }
                if (!await d.assertStopped('', 'SumsTheLines', 13, 'order')) return;
                const { ended, stops } = await d.continueToEnd();
                ctx.record('continue-ends', ended, `continued ${stops} stops`);
                let entries = [];
                await ctx.waitFor(async () => { entries = await t.walk(300); return stateOf(entries, 'SumsTheLines') === 'passed'; }, 60, 1000);
                ctx.record('passed', stateOf(entries, 'SumsTheLines') === 'passed', json(entries.filter(e => e.name === 'SumsTheLines')));
            },
            expect: recorded(['breakpoint-set', 'test-glyph', 'glyph-menu', ...STOPPED, 'continue-ends', 'passed']),
        },
        {
            id: '6.22', title: 'VSTest: Debug Test from the Testing view\'s menu stops in both cases of the theory TenPercentFromTen', budget: 480,
            tour: {
                do: 'Open Shop.Core.XUnit2Tests/Pricing/BulkDiscountTests.cs at line 25, **F9**; right-click TenPercentFromTen in the Testing view, **Debug Test**; **Continue** at each stop.',
                expect: 'The debugger stops at line 25 (TenPercentFromTen, `quantity`) once per case; then it passed.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const { win } = ctx;
                const t = await testing(ctx);
                const d = debuggerOf(ctx);
                await d.stopLeftover();
                await openAt(ctx, 'Shop.Core.XUnit2Tests/Pricing/BulkDiscountTests.cs', 25);
                ctx.record('breakpoint-set', await d.setBreakpoint());
                const key = t.leaves(await t.walk(300)).find(e => e.name === 'TenPercentFromTen')?.key
                    ?? (await t.walk(300)).find(e => e.name === 'TenPercentFromTen')?.key;
                if (!key) throw new Error('no row TenPercentFromTen in the Testing view');
                const row = await t.rowOf(key);
                await row.click({ button: 'right' });
                await ctx.L.pickMenu(win, ['Debug Test']);
                if (!await d.assertStopped('', 'TenPercentFromTen', 25, 'quantity')) return;
                const { ended, stops } = await d.continueToEnd();
                ctx.record('continue-ends', ended, `continued ${stops} stops`);
                ctx.record('both-cases', stops >= 2, `continued ${stops} stops`);
                let entries = [];
                await ctx.waitFor(async () => { entries = await t.walk(300); return stateOf(entries, 'TenPercentFromTen') === 'passed'; }, 60, 1000);
                ctx.record('passed', stateOf(entries, 'TenPercentFromTen') === 'passed', json(entries.filter(e => e.name === 'TenPercentFromTen')));
            },
            expect: recorded(['breakpoint-set', ...STOPPED, 'continue-ends', 'both-cases', 'passed']),
        },
        {
            id: '6.23', title: 'Debug Tests in the Solution Explorer\'s menu of Shop.Core.XUnit2Tests stops at the same breakpoint', budget: 600,
            tour: {
                do: 'Right-click **Shop.Core.XUnit2Tests** in the Solution Explorer, **Debug Tests**; **Continue** at each stop.',
                expect: 'It stops at TenPercentFromTen\'s breakpoint; after the run NoDiscountBelowTen passed and FailsOnPurpose failed.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const t = await testing(ctx);
                const d = debuggerOf(ctx);
                await d.stopLeftover();
                await t.clearResults();
                await fromTree(ctx, ['Contoso', 'tests'], 'Shop.Core.XUnit2Tests', 'Debug Tests');
                // FailsOnPurpose's failed assertion stops first when it runs first (the debugger breaks on an exception user code does not
                // handle, as Visual Studio does): such stops are continued until the breakpoint
                for (let other = 0; other < 4 && await d.paused(240) && (await d.pausedState()).cursorLine !== 25; other++) {
                    ctx.note(`stopped at line ${(await d.pausedState()).cursorLine} first, continued`);
                    await d.continueButton.click();
                    await ctx.waitFor(async () => !await d.continueButton.isVisible().catch(() => false), 3, 100);
                }
                if (!await d.assertStopped('', 'TenPercentFromTen', 25, 'quantity')) return;
                const { ended, stops } = await d.continueToEnd();
                ctx.record('continue-ends', ended, `continued ${stops} stops`);
                let entries = [];
                await ctx.waitFor(async () => { entries = await t.walk(300); return allDone(t, 'Shop.Core.XUnit2Tests >')(entries); }, 90, 1000);
                const mine = t.leaves(entries, 'Shop.Core.XUnit2Tests >');
                ctx.record('passed', mine.find(e => e.name === 'NoDiscountBelowTen')?.state === 'passed', brief(mine));
                ctx.record('fails-on-purpose', mine.find(e => e.name === 'FailsOnPurpose')?.state === 'failed', brief(mine));
            },
            expect: recorded([...STOPPED, 'continue-ends', 'passed', 'fails-on-purpose']),
        },
        {
            id: '6.24', title: 'Run Tests on a folder and a file in the Solution Explorer: only their tests get results', budget: 900,
            tour: {
                do: '**Run Tests** in the Solution Explorer\'s menu of the folder Extra, the file MoreTests.cs, the folder Catalog and the file PriceCalculatorTests.cs (the results cleared before each).',
                expect: 'Each run gives its own tests results and no other test.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const t = await testing(ctx);
                await debuggerOf(ctx).stopLeftover();
                for (const target of [TARGETS.extraFolder, TARGETS.moreFile, TARGETS.catalogFolder, TARGETS.pricingFile]) {
                    await t.clearResults();
                    const entries = await t.runAndRead(() => fromTree(ctx, target.path, target.name, 'Run Tests'), allDone(t, target.prefix));
                    onlyThese(ctx, t, 'only', entries, target.prefix);
                }
            },
            expect: recorded(['only-mine', 'only-others']),
        },
        {
            id: '6.25', title: 'Run Tests on the solution in the Solution Explorer: every project\'s tests get results', budget: 600,
            tour: { do: '**Run Tests** in the solution\'s menu.', expect: 'Every test of the three projects has a result; FailsOnPurpose failed in each.', doc: 'docs/tests.md' },
            run: async ctx => {
                const t = await testing(ctx);
                await t.clearResults();
                const entries = await t.runAndRead(() => fromTree(ctx, ['Contoso'], 'Contoso', 'Run Tests'), all => PROJECTS.every(p => allDone(t, `${p} >`)(all)));
                for (const project of PROJECTS) {
                    const mine = t.leaves(entries, `${project} >`);
                    ctx.record('every-result', mine.length >= 3 && mine.every(hasResult), `${project}: ${brief(mine)}`);
                }
                const failing = entries.filter(e => e.name === 'FailsOnPurpose');
                ctx.record('fails-on-purpose', failing.length >= 3 && failing.every(e => e.state === 'failed'), brief(failing));
            },
            expect: recorded(['every-result', 'fails-on-purpose']),
        },
        {
            id: '6.26', title: 'Debug Tests on the folder Extra (VSTest) stops at its breakpoint; only its tests get results', budget: 480,
            tour: { do: 'A breakpoint in ExtraAdds (line 9); **Debug Tests** in the menu of the folder Extra; **Continue**.', expect: 'It stops at line 9 (`sum`); ExtraAdds passed; no test outside the folder ran.', doc: 'docs/tests.md' },
            run: ctx => debugFromTree(ctx, TARGETS.extraFolder, 'Shop.Core.XUnit2Tests/Extra/ExtraTests.cs', EXTRA_LINE, 'ExtraAdds', 'sum'),
            expect: recorded(['breakpoint-set', ...STOPPED, 'continue-to-end', 'only-mine', 'only-others', 'method-passed']),
        },
        {
            id: '6.27', title: 'Debug Tests on the file ProductTests.cs (Microsoft.Testing.Platform) stops at its breakpoint; only its tests get results', budget: 480,
            tour: { do: 'A breakpoint in MapsToTheDto (line 13); **Debug Tests** in the menu of ProductTests.cs; **Continue**.', expect: 'It stops at line 13 (`this`); MapsToTheDto passed; no test outside the file ran.', doc: 'docs/tests.md' },
            run: ctx => debugFromTree(ctx, TARGETS.productFile, 'Shop.Core.Tests/Catalog/ProductTests.cs', 13, 'MapsToTheDto', 'this'),
            expect: recorded(['breakpoint-set', ...STOPPED, 'continue-to-end', 'only-mine', 'only-others', 'method-passed']),
        },
        {
            id: '6.28', title: 'Debug Tests on the solution stops at TenPercentFromTen\'s breakpoint and runs every project to the end', budget: 900,
            tour: { do: '**Debug Tests** in the solution\'s menu; **Continue** at each stop.', expect: 'It stops at TenPercentFromTen (line 25); every test of the three projects gets a result.', doc: 'docs/tests.md' },
            run: async ctx => {
                const t = await testing(ctx);
                const d = debuggerOf(ctx);
                await d.stopLeftover();
                await t.clearResults();
                // The breakpoints of the steps before stay set (TenPercentFromTen, ExtraAdds, MapsToTheDto); the debugger also stops at the
                // failed assertions of FailsOnPurpose and the exception of MultipliesByQuantity. Each stop before TenPercentFromTen's is continued
                await fromTree(ctx, ['Contoso'], 'Contoso', 'Debug Tests');
                // At the target: line 25 of BulkDiscountTests.cs in the editor, or the frame in the call stack. The frame alone missed it: with
                // two test hosts under the debugger the stopped thread's frames were below the rows on screen, so both stops at
                // TenPercentFromTen were continued as "another stop" and the step waited for a third (Linux CI run 52580225804). Polled for
                // a moment: the editor and the call stack follow the Continue button
                const activeTab = async () => (await ctx.win.locator('.tabs-container .tab.active .label-name').first().innerText({ timeout: 1000 }).catch(() => '')).trim();
                const atTarget = () => ctx.waitFor(async () => {
                    const s = await d.pausedState();
                    return s.paused && s.cursorLine === 25 && (d.hasFrame(s, 'TenPercentFromTen') || await activeTab() === 'BulkDiscountTests.cs');
                }, 3, 200);
                for (let other = 0; other < 20 && await d.paused(300) && !await atTarget(); other++) {
                    await d.continueButton.click();
                    await ctx.waitFor(async () => !await d.continueButton.isVisible().catch(() => false), 3, 100);
                }
                if (!await d.assertStopped('', 'TenPercentFromTen', 25, 'quantity')) return;
                const { ended, stops } = await d.continueUntilRunEnds(t, 600);
                ctx.record('continue-to-end', ended, `continued ${stops} stops`);
                let entries = [];
                await ctx.waitFor(async () => { entries = await t.walk(300); return PROJECTS.every(p => allDone(t, `${p} >`)(entries)); }, 60, 1000);
                for (const project of PROJECTS) {
                    const mine = t.leaves(entries, `${project} >`);
                    ctx.record('every-result', mine.length >= 3 && mine.every(hasResult), `${project}: ${brief(mine)}`);
                }
            },
            expect: recorded([...STOPPED, 'continue-to-end', 'every-result']),
        },
        {
            id: '6.29', title: 'Clean-up: no debug session, no breakpoint, Extra and More deleted', budget: 120, cleanup: '6.20',
            tour: { do: '(Debug: Stop; Debug: Remove All Breakpoints; Extra and More deleted)', expect: 'Shop.Core.XUnit2Tests has its own tests only.' },
            run: async ctx => {
                const d = debuggerOf(ctx);
                await d.stopLeftover();
                await d.removeBreakpoints();
                for (const folder of ['Extra', 'More']) await removeWhenFree(ctx, ctx.at('tests/Shop.Core.XUnit2Tests', folder));
            },
            expect: [{ id: '6.29/folders-gone', check: async ctx => ({ ok: !existsSync(ctx.at('tests/Shop.Core.XUnit2Tests/Extra')) && !existsSync(ctx.at('tests/Shop.Core.XUnit2Tests/More')), detail: 'Extra or More is left' }) }],
        },
    ],
};
