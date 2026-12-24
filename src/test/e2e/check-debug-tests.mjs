// docs/tests.md: debugging tests in the real VS Code with the C# extension (its coreclr debugger), on the Contoso sample. A breakpoint is set
// inside a test before the debugger starts; each way of starting must stop there (the debug toolbar, the call stack with the test method,
// the paused-line decoration, a local variable in the Variables view), and after Continue the test's result shows in the Testing view.
// - Microsoft.Testing.Platform (Shop.Core.Tests, xUnit v3): Debug Test from the editor gutter's menu on SumsTheLines; the test app itself
//   is launched in the debugger
// - VSTest (Shop.Core.XUnit2Tests, xUnit v2): Debug Test from the Testing view's menu on the theory TenPercentFromTen; VSTest starts the
//   test host paused and the debugger attaches to it (both cases stop)
// - Debug Tests in the Solution Explorer's menu on Shop.Core.XUnit2Tests (runTestsAt, its own code path): stops at the same breakpoint,
//   all of the project's tests report (FailsOnPurpose failed)
// manual-testing.md, "Visual Studio basics", its tests part: Run Tests and Debug Tests in the Solution Explorer's menus on the solution, a
// folder and a file (Shop.Core.XUnit2Tests gets two more folders, Extra and More, written by the check, so a folder or a file is not the
// whole project). Run Tests: the solution gives every project's tests a result, a folder or a file only its own tests (the results are
// cleared before each). Debug Tests: on a folder (VSTest) and a file (Microsoft.Testing.Platform) the debugger stops at a breakpoint in
// it, Continue, the results are only theirs; on the solution it stops at the breakpoint of TenPercentFromTen and every project reports.
import { execSync } from 'node:child_process';
import { prepareWorkspace, launch, openSolutionExplorer, check, part, pickMenu, settle, contextMenu, expandPath, runCommand } from './lib.mjs';
import { testingView, hasResult, brief } from './lib-testing.mjs';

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
const ws = prepareWorkspace({}, {
    'tests/Shop.Core.XUnit2Tests/Extra/ExtraTests.cs': extraTests('Extra', 'ExtraAdds', 'ExtraSubtracts'),
    'tests/Shop.Core.XUnit2Tests/More/MoreTests.cs': extraTests('More', 'MoreAdds', 'MoreSubtracts'),
});
// The restore before VS Code starts: the language server and the first build then find the packages
execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    const testingTab = win.locator('.activitybar [role=tab]:has(a[aria-label^="Testing"])');
    const showTesting = async () => { if (await testingTab.getAttribute('aria-expanded') !== 'true') await testingTab.click(); await win.waitForTimeout(500); };
    await showTesting();

    // The Testing view's rows (the Test Results panel has a list of its own)
    const rows = win.locator('.part.sidebar .pane-body .monaco-list-row');
    const rowTexts = () => rows.allInnerTexts().catch(() => []);
    const notBuilt = async () => (await rowTexts()).filter(t => t.includes('not built yet')).length;
    const read = () => rows.evaluateAll(l => l.map(e => ({
        text: e.innerText.replace(/\s+/g, ' ').trim(),
        state: [...e.querySelectorAll('.codicon')].map(c => c.className).join(' ').match(/testing-(passed|failed|error|queued|running|skipped|unset)-icon/)?.[1] ?? '',
    })));
    /** Every row of the Testing view: a virtual list, so the rows are collected while opening and walking down */
    const states = new Map();
    const walk = async () => {
        await showTesting();
        states.clear();
        const seen = new Map();
        await win.locator('.part.sidebar .pane-body .monaco-list').first().focus();
        await win.keyboard.press('Home');
        for (let i = 0; i < 60; i++) {
            await win.keyboard.press('ArrowRight');
            await win.waitForTimeout(120);
            await win.keyboard.press('ArrowDown');
            await win.waitForTimeout(40);
            // The row's name without the duration a run adds (SumsTheLines12ms)
            for (const row of await read()) {
                const name = row.text.replace(/\s*\d+(\.\d+)?\s*(ms|s|min)$/, '');
                seen.set(name, row);
                // Rows of the same name in several projects (FailsOnPurpose): all their states
                (states.get(name) ?? states.set(name, new Set()).get(name)).add(row.state);
            }
        }
        return seen;
    };
    const waitFor = async (condition, seconds) => {
        for (let i = 0; i < seconds * 2; i++) {
            if (await condition()) return true;
            await win.waitForTimeout(500);
        }
        return false;
    };
    const openFile = async (path, line) => {
        await win.keyboard.press('Control+p');
        await win.keyboard.type(path);
        await win.waitForTimeout(1200);
        await win.keyboard.press('Enter');
        await win.waitForTimeout(2000);
        await win.keyboard.press('Control+g');
        await win.keyboard.type(String(line));
        await win.keyboard.press('Enter');
        await win.waitForTimeout(500);
    };
    const editor = () => win.locator('.editor-group-container.active .monaco-editor').first();
    const breakpointGlyphs = () => editor().locator('.glyph-margin-widgets [class*="codicon-debug-breakpoint"]').count();
    /** A breakpoint at the cursor's line (F9: editor.debug.action.toggleBreakpoint) */
    const setBreakpoint = async () => {
        const before = await breakpointGlyphs();
        await editor().locator('.view-lines').first().focus().catch(() => {});
        await win.keyboard.press('F9');
        return waitFor(async () => await breakpointGlyphs() > before, 5);
    };

    const toolbar = win.locator('.debug-toolbar');
    const continueButton = toolbar.locator('.codicon-debug-continue');
    const texts = locator => locator.allInnerTexts().then(list => list.map(t => t.replace(/\s+/g, ' ').trim()), () => []);
    /** What shows while the debugger is paused: the toolbar, the call stack (its rows, the thread that stopped, the selected frame), the
     *  paused line (its decoration, the line the editor's cursor went to), the Variables view's rows */
    const pausedState = async () => ({
        toolbar: await toolbar.isVisible().catch(() => false),
        paused: await continueButton.isVisible().catch(() => false),
        callStack: await texts(win.locator('.debug-call-stack .monaco-list-row')),
        selectedFrame: await texts(win.locator('.debug-call-stack .monaco-list-row.selected, .debug-call-stack .monaco-list-row.focused')),
        pausedLine: await win.locator('.monaco-editor .debug-top-stack-frame-line').count() + await win.locator('.monaco-editor .codicon-debug-stackframe').count(),
        cursorLine: Number((await win.locator('.statusbar').innerText().catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0),
        variables: await texts(win.locator('.debug-variables .monaco-list-row')),
    });
    /** Opens the Locals scope when it shows collapsed (the Variables view opens the first scope by itself, but not always on CI) */
    const openLocals = async () => {
        const locals = win.locator('.debug-variables .monaco-list-row[aria-expanded="false"]').filter({ hasText: /^\s*Locals\s*$/ }).first();
        if (await locals.count()) await locals.click().catch(() => {});
    };
    /** Every row of the call stack: a virtual list where the stopped thread's frames can be below the rows on screen (a test host has a
     *  dozen threads), so it is scrolled down with the mouse wheel while the rows are collected */
    const allCallStack = async () => {
        const list = win.locator('.debug-call-stack .monaco-list').first();
        const box = await list.boundingBox().catch(() => null);
        const seen = new Set(await texts(win.locator('.debug-call-stack .monaco-list-row')));
        if (!box) return [...seen];
        await win.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 40));
        const stoppedThread = win.locator('.debug-call-stack .monaco-list-row').filter({ hasText: /paused on breakpoint/i }).first();
        let opened = false;
        for (let i = 0; i < 15; i++) {
            // The thread that stopped can show collapsed (seen after a launch): selected by a click and opened with Right when it scrolls into view
            if (!opened && await stoppedThread.isVisible().catch(() => false)) {
                opened = true;
                await stoppedThread.click().catch(() => {});
                await win.keyboard.press('ArrowRight');
                await win.waitForTimeout(1000);
                console.log(`      the stopped thread's row: ${await stoppedThread.getAttribute('aria-expanded', { timeout: 1000 }).catch(() => '?')}`);
            }
            for (const row of await texts(win.locator('.debug-call-stack .monaco-list-row'))) seen.add(row);
            await win.mouse.move(box.x + box.width / 2, box.y + Math.min(box.height / 2, 40));
            await win.mouse.wheel(0, 120);
            await win.waitForTimeout(150);
            for (const row of await texts(win.locator('.debug-call-stack .monaco-list-row'))) seen.add(row);
        }
        return [...seen];
    };
    const hasFrame = (state, method) => [...state.selectedFrame, ...state.callStack].some(f => f.includes(method));
    const hasVariable = (state, variable) => state.variables.some(v => v.startsWith(variable));
    /** Waits for the stop at the breakpoint in `method` (on `line`), with `variable` in the Variables view */
    const assertStopped = async (label, method, line, variable, seconds = 240) => {
        let state;
        const stopped = await waitFor(async () => { state = await pausedState(); return state.paused && state.pausedLine > 0; }, seconds);
        if (stopped) {
            // The Run and Debug view (its tab toggles the side bar: clicked only when it is not open)
            const debugTab = win.locator('.activitybar [role=tab]:has(a[aria-label^="Run and Debug"])');
            if (await debugTab.getAttribute('aria-expanded', { timeout: 3000 }).catch(() => 'true') !== 'true') await debugTab.click().catch(() => {});
            await waitFor(async () => { await openLocals(); state = await pausedState(); return hasVariable(state, variable); }, 30);
        }
        state = await pausedState();
        if (!hasFrame(state, method)) state.callStack = await allCallStack();
        console.log(`      ${label}: ${JSON.stringify({ ...state, callStack: state.callStack.slice(0, 4), variables: state.variables.slice(0, 6) })}`);
        check(`${label}: the debugger stops (the debug toolbar with Continue, the paused line marked)`, stopped, JSON.stringify(state));
        check(`${label}: at the breakpoint's line ${line}`, state.cursorLine === line, `the editor is at line ${state.cursorLine}`);
        check(`${label}: the call stack shows ${method}`, hasFrame(state, method), JSON.stringify(state));
        check(`${label}: the Variables view shows ${variable}`, hasVariable(state, variable), JSON.stringify(state.variables));
        return stopped;
    };
    /** Ends a debug session a failed part left behind (Shift+F5), so the next part starts clean */
    const stopLeftover = async () => {
        if (!await toolbar.isVisible().catch(() => false)) return;
        await runCommand(win, 'Debug: Stop');
        await waitFor(async () => !await toolbar.isVisible().catch(() => false), 30);
    };
    /** Continue until the debug session ends (a theory stops once per case); the number of stops continued */
    const continueToEnd = async (seconds = 180) => {
        let stops = 0;
        const end = Date.now() + seconds * 1000;
        while (Date.now() < end) {
            if (await continueButton.isVisible().catch(() => false)) {
                await continueButton.click().catch(() => {});
                stops++;
                await win.waitForTimeout(1500);
            } else if (!await toolbar.isVisible().catch(() => false)) {
                // Gone for a moment between the attach and the launch session too: ended only when it stays gone
                await win.waitForTimeout(3000);
                if (!await toolbar.isVisible().catch(() => false)) return { ended: true, stops };
            } else {
                await win.waitForTimeout(500);
            }
        }
        return { ended: false, stops };
    };

    await part('discovery', async () => {
        for (let i = 0; i < 60 && await notBuilt() < 3; i++) await win.waitForTimeout(500);
        await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
        check('the refresh builds and discovers the test projects', await waitFor(async () => await notBuilt() === 0 && (await rowTexts()).length >= 3, 240), JSON.stringify(await rowTexts()));
        let seen = await walk();
        for (let i = 0; i < 10 && !['SumsTheLines', 'TenPercentFromTen'].every(name => seen.has(name)); i++) {
            await win.waitForTimeout(3000);
            seen = await walk();
        }
        check('SumsTheLines (xUnit v3) and TenPercentFromTen (xUnit v2) are discovered', seen.has('SumsTheLines') && seen.has('TenPercentFromTen'), JSON.stringify([...seen.keys()]));
    });

    await part('Microsoft.Testing.Platform: Debug Test from the gutter', async () => {
        await stopLeftover();
        // Line 13: Assert.Equal(5m, order.Total), with the local `order`
        await openFile('Shop.Core.Tests/Orders/OrderTests.cs', 13);
        check('MTP: the breakpoint is set (F9)', await setBreakpoint());
        const lineTop = await editor().locator('.view-line').evaluateAll(lines => {
            const line = lines.find(l => /\bSumsTheLines\(/.test(l.textContent));
            return line ? parseFloat(line.style.top) : undefined;
        });
        // The test's glyph: on its attribute's line, the nearest above the method's
        const glyphs = editor().locator('.glyph-margin-widgets .cgmr[class*="testing-"]');
        const tops = await glyphs.evaluateAll(list => list.map(g => parseFloat(g.style.top)));
        const above = tops.filter(top => top <= lineTop);
        const index = above.length ? tops.indexOf(Math.max(...above)) : -1;
        check('MTP: the gutter has the test glyph of SumsTheLines', index >= 0, `line top ${lineTop}, glyph tops ${JSON.stringify(tops)}`);
        if (index < 0) return;
        // The glyph's menu has Debug Test; the palette's Debug Test at Cursor (the cursor is in the test) when the menu does not open
        await glyphs.nth(index).click({ button: 'right' });
        const menu = win.locator('.context-view .monaco-menu:visible');
        if (await menu.first().waitFor({ timeout: 5000 }).then(() => true, () => false)) {
            const labels = await texts(menu.last().locator('.action-label'));
            console.log(`      the glyph's menu: ${JSON.stringify(labels)}`);
            // The class's glyph shares the line of its first test's attribute: then the menu has a submenu per test
            await pickMenu(win, labels.includes('Debug Test') ? ['Debug Test'] : ['SumsTheLines', 'Debug Test']);
        } else {
            check('MTP: the test glyph\'s right-click opens its menu', false, 'no menu: Debug Test at Cursor instead');
            await editor().locator('.view-lines').first().click({ position: { x: 300, y: 5 } }).catch(() => {});
            await win.keyboard.press('Control+g');
            await win.keyboard.type('13');
            await win.keyboard.press('Enter');
            await runCommand(win, 'Test: Debug Test at Cursor');
        }
        if (!await assertStopped('MTP', 'SumsTheLines', 13, 'order')) return;
        const { ended, stops } = await continueToEnd();
        check('MTP: Continue ends the debug session', ended, `continued ${stops} stops`);
        const seen = await walk();
        check('MTP: SumsTheLines passed in the Testing view', seen.get('SumsTheLines')?.state === 'passed', JSON.stringify(seen.get('SumsTheLines')));
    });

    await part('VSTest: Debug Test from the Testing view', async () => {
        await stopLeftover();
        // Line 25: Assert.Equal(expected, ...) in the theory, with its parameter `quantity`
        await openFile('Shop.Core.XUnit2Tests/Pricing/BulkDiscountTests.cs', 25);
        check('VSTest: the breakpoint is set (F9)', await setBreakpoint());
        await walk();
        const row = rows.filter({ hasText: /^TenPercentFromTen/ }).first();
        await row.scrollIntoViewIfNeeded().catch(() => {});
        await row.click({ button: 'right' });
        await pickMenu(win, ['Debug Test']);
        if (!await assertStopped('VSTest', 'TenPercentFromTen', 25, 'quantity')) return;
        const { ended, stops } = await continueToEnd();
        check('VSTest: Continue ends the debug session', ended, `continued ${stops} stops`);
        check('VSTest: both theory cases stopped at the breakpoint', stops >= 2, `continued ${stops} stops`);
        const seen = await walk();
        check('VSTest: TenPercentFromTen passed in the Testing view', seen.get('TenPercentFromTen')?.state === 'passed', JSON.stringify(seen.get('TenPercentFromTen')));
    });

    await part('Debug Tests in the Solution Explorer', async () => {
        await stopLeftover();
        // The breakpoint in TenPercentFromTen from the part before stays set
        const frame = await openSolutionExplorer(win);
        await expandPath(win, frame, ['Contoso', 'tests']);
        await contextMenu(win, frame, 'Shop.Core.XUnit2Tests', ['Debug Tests']);
        // All tests of the project run: FailsOnPurpose's failed assertion stops first when it runs first (the C# debugger breaks on an
        // exception that user code does not handle, as Visual Studio does); such stops are continued until the breakpoint
        const paused = async seconds => waitFor(async () => { const s = await pausedState(); return s.paused && s.pausedLine > 0; }, seconds);
        for (let other = 0; other < 4 && await paused(240) && (await pausedState()).cursorLine !== 25; other++) {
            console.log(`      Solution Explorer: stopped at line ${(await pausedState()).cursorLine} first (${JSON.stringify((await pausedState()).selectedFrame)}), continued`);
            await continueButton.click();
            await win.waitForTimeout(2000); // deliberate: the pause of the polling loop: lets the debugger leave this stop before paused() waits for the next
        }
        if (!await assertStopped('Solution Explorer', 'TenPercentFromTen', 25, 'quantity')) return;
        const { ended, stops } = await continueToEnd();
        check('Solution Explorer: Continue ends the debug session', ended, `continued ${stops} stops`);
        const seen = await walk();
        check('Solution Explorer: NoDiscountBelowTen passed', seen.get('NoDiscountBelowTen')?.state === 'passed', JSON.stringify(seen.get('NoDiscountBelowTen')));
        // Only this project's FailsOnPurpose has run in this window: a failed one is its
        const failing = [...(states.get('FailsOnPurpose') ?? [])];
        check('Solution Explorer: FailsOnPurpose of the project failed', failing.includes('failed'), JSON.stringify(failing));
    });

    // Run Tests and Debug Tests on the solution, a folder and a file (manual-testing.md, "Visual Studio basics", the tests part)
    const t = testingView(win);
    const projects = ['Shop.Core.Tests', 'Shop.Core.XUnit2Tests', 'Shop.Core.NUnitTests'];
    const targets = {
        extraFolder: { label: 'the folder Extra (VSTest)', path: ['Contoso', 'tests', 'Shop.Core.XUnit2Tests'], name: 'Extra', prefix: 'Shop.Core.XUnit2Tests > Shop.Core.XUnit2Tests.Extra >' },
        moreFile: { label: 'the file MoreTests.cs (VSTest)', path: ['Contoso', 'tests', 'Shop.Core.XUnit2Tests', 'More'], name: 'MoreTests.cs', prefix: 'Shop.Core.XUnit2Tests > Shop.Core.XUnit2Tests.More >' },
        catalogFolder: { label: 'the folder Catalog (Microsoft.Testing.Platform)', path: ['Contoso', 'tests', 'Shop.Core.Tests'], name: 'Catalog', prefix: 'Shop.Core.Tests > Shop.Core.Tests.Catalog >' },
        pricingFile: { label: 'the file PriceCalculatorTests.cs (Microsoft.Testing.Platform)', path: ['Contoso', 'tests', 'Shop.Core.Tests', 'Pricing'], name: 'PriceCalculatorTests.cs', prefix: 'Shop.Core.Tests > Shop.Core.Tests.Pricing > PriceCalculatorTests >' },
        productFile: { label: 'the file ProductTests.cs (Microsoft.Testing.Platform)', path: ['Contoso', 'tests', 'Shop.Core.Tests', 'Catalog'], name: 'ProductTests.cs', prefix: 'Shop.Core.Tests > Shop.Core.Tests.Catalog > ProductTests >' },
    };
    /** The Solution Explorer's menu item on a row (its webview is made anew when the view shows again: the frame is looked up each time) */
    const fromTree = async (path, name, action) => {
        const frame = await openSolutionExplorer(win);
        await expandPath(win, frame, path);
        await contextMenu(win, frame, name, [action]);
    };
    /** The tests below `prefix` have results (at least `minimum` of them), no other test has one */
    const onlyThese = (label, entries, prefix, minimum = 2) => {
        const mine = t.leaves(entries, prefix);
        const others = t.leaves(entries).filter(e => !e.key.startsWith(prefix));
        check(`${label}: its tests have results`, mine.length >= minimum && mine.every(hasResult), brief(mine));
        check(`${label}: no other test has a result`, others.length >= 10 && !others.some(hasResult), brief(others.filter(hasResult)));
        return mine;
    };
    const allDone = prefix => entries => t.leaves(entries, prefix).length >= 2 && t.leaves(entries, prefix).every(hasResult);
    /** Continue at every stop until the test run has ended (a run of several projects has a debug session per project, with builds between them) */
    const continueUntilRunEnds = async (seconds = 400) => {
        let stops = 0;
        let quietSince = 0;
        for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
            if (await continueButton.isVisible().catch(() => false)) {
                await continueButton.click().catch(() => {});
                stops++;
                quietSince = 0;
                await win.waitForTimeout(1500);
                continue;
            }
            await t.show();
            if (await toolbar.isVisible().catch(() => false) || await t.running()) {
                quietSince = 0;
            } else if (!quietSince) {
                quietSince = Date.now();
            } else if (Date.now() - quietSince > 5000) {
                return { ended: true, stops };
            }
            await win.waitForTimeout(500);
        }
        return { ended: false, stops };
    };

    await part('Run Tests on a folder and a file', async () => {
        await stopLeftover();
        for (const target of [targets.extraFolder, targets.moreFile, targets.catalogFolder, targets.pricingFile]) {
            await t.clearResults();
            const entries = await t.runAndRead(() => fromTree(target.path, target.name, 'Run Tests'), allDone(target.prefix));
            onlyThese(`Run Tests on ${target.label}`, entries, target.prefix);
        }
    });

    await part('Run Tests on the solution', async () => {
        await stopLeftover();
        await t.clearResults();
        const entries = await t.runAndRead(() => fromTree(['Contoso'], 'Contoso', 'Run Tests'), all => projects.every(p => allDone(`${p} >`)(all)));
        for (const project of projects) {
            const mine = t.leaves(entries, `${project} >`);
            check(`Run Tests on the solution: every test of ${project} has a result`, mine.length >= 3 && mine.every(hasResult), brief(mine));
        }
        check('Run Tests on the solution: FailsOnPurpose failed in all three projects', entries.filter(e => e.name === 'FailsOnPurpose').length >= 3 && entries.filter(e => e.name === 'FailsOnPurpose').every(e => e.state === 'failed'), brief(entries.filter(e => e.name === 'FailsOnPurpose')));
    });

    /** Debug Tests from the tree's menu with a breakpoint at `line` of `file` in `method`: stops there, Continue to the end, the results */
    const debugFromTree = async (label, target, file, line, method, variable) => {
        await stopLeftover();
        await t.clearResults();
        await openFile(file, line);
        check(`${label}: the breakpoint is set (F9)`, await setBreakpoint());
        await fromTree(target.path, target.name, 'Debug Tests');
        if (!await assertStopped(label, method, line, variable)) return;
        const { ended, stops } = await continueUntilRunEnds();
        check(`${label}: Continue runs the tests to the end`, ended, `continued ${stops} stops`);
        let entries = [];
        await t.waitFor(async () => { entries = await t.walk(); return allDone(target.prefix)(entries); }, 60);
        const mine = onlyThese(label, entries, target.prefix);
        check(`${label}: ${method} passed`, mine.find(e => e.name === method)?.state === 'passed', brief(mine));
    };

    await part('Debug Tests on a folder', () => debugFromTree('Debug Tests on the folder Extra (VSTest)', targets.extraFolder, 'Shop.Core.XUnit2Tests/Extra/ExtraTests.cs', EXTRA_LINE, 'ExtraAdds', 'sum'));
    await part('Debug Tests on a file', () => debugFromTree('Debug Tests on the file ProductTests.cs (Microsoft.Testing.Platform)', targets.productFile, 'Shop.Core.Tests/Catalog/ProductTests.cs', 13, 'MapsToTheDto', 'this'));

    await part('Debug Tests on the solution', async () => {
        await stopLeftover();
        await t.clearResults();
        // The breakpoints of the parts before stay set (TenPercentFromTen, ExtraAdds, MapsToTheDto); the debugger also stops at the failed
        // assertions of FailsOnPurpose and the exception of MultipliesByQuantity. Each stop before TenPercentFromTen's is continued
        await fromTree(['Contoso'], 'Contoso', 'Debug Tests');
        const paused = async seconds => waitFor(async () => { const s = await pausedState(); return s.paused && s.pausedLine > 0; }, seconds);
        const atTarget = async () => { const s = await pausedState(); return s.cursorLine === 25 && hasFrame(s, 'TenPercentFromTen'); };
        const passed = [];
        for (let other = 0; other < 20 && await paused(300) && !await atTarget(); other++) {
            passed.push(`${(await pausedState()).cursorLine} ${JSON.stringify((await pausedState()).selectedFrame).slice(0, 80)}`);
            await continueButton.click();
            await win.waitForTimeout(2000); // deliberate: the pause of the polling loop: lets the debugger leave this stop before paused() waits for the next
        }
        console.log(`      Debug Tests on the solution: stopped first at ${JSON.stringify(passed)}`);
        if (!await assertStopped('Debug Tests on the solution', 'TenPercentFromTen', 25, 'quantity')) return;
        const { ended, stops } = await continueUntilRunEnds(600);
        check('Debug Tests on the solution: Continue runs the tests of every project to the end', ended, `continued ${stops} stops`);
        let entries = [];
        await t.waitFor(async () => { entries = await t.walk(); return projects.every(p => allDone(`${p} >`)(entries)); }, 60);
        for (const project of projects) {
            const mine = t.leaves(entries, `${project} >`);
            check(`Debug Tests on the solution: every test of ${project} has a result`, mine.length >= 3 && mine.every(hasResult), brief(mine));
        }
    });
} finally {
    await app.close();
}
