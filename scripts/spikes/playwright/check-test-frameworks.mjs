// docs/tests.md: MSTest and TUnit in the Test Explorer, in the real VS Code, on src/__fixtures__/test-frameworks: MSTestMtp (MSTest.Sdk on
// Microsoft.Testing.Platform, with Microsoft's coverage extension), MSTestVsTest (MSTest with Microsoft.NET.Test.Sdk on VSTest) and TUnitTests
// (TUnit, Microsoft.Testing.Platform only), three tests each, one failing on purpose; all test Numbers.Calculator.
// - the refresh builds the projects and the Testing view lists their tests
// - Run All Tests: two passed and one failed per project, the failed test's message in its row, the time estimate in the status bar
// - the editor's gutter: the class's glyph is on its declaration line with the class's state (failed), the first test's glyph on its own
//   line with its own state (passed); a click on the first test's glyph runs that test only (the estimate counts 1), the test passes
// - Run with Coverage of each project (its row's menu in the Testing view): Calculator.cs shows the lines its tests cover
import { prepareFixture, launch, openSolutionExplorer, check, part, runCommand, pickMenu } from './lib.mjs';

const projects = [
    { name: 'MSTestMtp', runner: 'MSTest on Microsoft.Testing.Platform', passing: ['MtpAdds', 'MtpSubtracts'], failing: 'MtpFailsOnPurpose', message: /Assertion failed\. Expected values to be equal/, single: 'MtpAdds', covered: 'Add and Subtract', hits: 6 },
    { name: 'MSTestVsTest', runner: 'MSTest on VSTest', passing: ['VsTestAdds', 'VsTestDivides'], failing: 'VsTestFailsOnPurpose', message: /Assertion failed\. Expected values to be equal/, single: 'VsTestAdds', covered: 'Add and Divide without its b == 0 branch', hits: 7 },
    { name: 'TUnitTests', runner: 'TUnit', passing: ['TUnitAdds', 'TUnitSubtracts'], failing: 'TUnitFailsOnPurpose', message: /Expected to be 5/, single: 'TUnitAdds', covered: 'Add and Subtract', hits: 6 },
];

const ws = prepareFixture('test-frameworks');
const { app, win } = await launch(ws, { args: ['--password-store=basic'] });
try {
    await openSolutionExplorer(win);
    await win.locator('.activitybar [role=tab]:has(a[aria-label="Testing"])').click();

    // The Testing view's rows (the Test Results panel has a list of its own)
    const rows = win.locator('.part.sidebar .pane-body .monaco-list-row');
    const rowTexts = () => rows.allInnerTexts().catch(() => []);
    const notBuilt = async () => (await rowTexts()).filter(t => t.includes('not built yet')).length;
    const read = () => rows.evaluateAll(l => l.map(e => ({
        text: e.innerText.replace(/\s+/g, ' ').trim(),
        state: [...e.querySelectorAll('.codicon')].map(c => c.className).join(' ').match(/testing-(passed|failed|error|queued|running|skipped|unset)-icon/)?.[1] ?? '',
    })));
    /** Every row of the Testing view: the view is a virtual list, so the rows are collected while opening and walking down */
    const walk = async () => {
        const seen = new Map();
        // The list is focused, not clicked (a click on a row with children toggles it); the keys then move through the tree
        await win.locator('.part.sidebar .pane-body .monaco-list').first().focus();
        await win.keyboard.press('Home');
        for (let i = 0; i < 40; i++) {
            await win.keyboard.press('ArrowRight');
            await win.waitForTimeout(120);
            await win.keyboard.press('ArrowDown');
            await win.waitForTimeout(40);
            // The row's name without the duration a run adds (MtpAdds12ms)
            for (const row of await read()) seen.set(row.text.replace(/\s*\d+(\.\d+)?\s*(ms|s|min)$/, ''), row);
        }
        if (process.env.PW_VERBOSE) { console.log(JSON.stringify([...seen.values()])); await win.screenshot({ path: `/tmp/pw-walk-${Date.now()}.png` }); }
        return seen;
    };
    const waitFor = async (condition, seconds) => {
        for (let i = 0; i < seconds * 2; i++) {
            if (await condition()) return true;
            await win.waitForTimeout(500);
        }
        return false;
    };
    // The run's time estimate in the status bar (VS Code gives the item the id <extension id>.<item id>)
    const estimate = win.locator('.statusbar-item[id$="shinobi.testRunEstimate"]');
    const estimateText = async () => (await estimate.innerText({ timeout: 200 }).catch(() => '')).replace(/\s+/g, ' ').trim();
    /** Starts a run with `start` and collects the estimate's texts until it is gone (the run ended) */
    const collectRun = async start => {
        await start();
        const texts = [];
        let appeared = false;
        for (let i = 0; i < 3000; i++) {
            const now = await estimateText();
            if (now) {
                appeared = true;
                if (texts.at(-1) !== now) texts.push(now);
            } else if (appeared && await estimate.count() === 0) {
                break;
            } else if (!appeared && i > 900) {
                break;
            }
            await win.waitForTimeout(100);
        }
        await win.waitForTimeout(1000);
        return { texts, ended: appeared && await estimate.count() === 0 };
    };

    await part('discovery', async () => {
        for (let i = 0; i < 60 && await notBuilt() < 3; i++) await win.waitForTimeout(500);
        check('the three test projects are listed, not built yet', await notBuilt() === 3, JSON.stringify(await rowTexts()));
        await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
        check('the refresh builds and discovers them', await waitFor(async () => await notBuilt() === 0 && (await rowTexts()).length >= 3, 180), JSON.stringify(await rowTexts()));
        // A project whose discovery ends after the others shows its tests a moment later: walked again until all are there
        const all = projects.flatMap(project => [...project.passing, project.failing]);
        let seen = await walk();
        for (let i = 0; i < 10 && !all.every(name => seen.has(name)); i++) {
            await win.waitForTimeout(3000);
            seen = await walk();
            console.log(`      walked again (${i + 1}): ${all.filter(name => !seen.has(name)).length} tests missing`);
        }
        for (const project of projects) {
            const missing = [...project.passing, project.failing].filter(name => !seen.has(name));
            check(`${project.runner}: its three tests are discovered`, missing.length === 0, `missing ${missing.join(', ')} in ${JSON.stringify([...seen.keys()])}`);
        }
    });

    await part('Run All Tests', async () => {
        const { texts, ended } = await collectRun(() => runCommand(win, 'Test: Run All Tests'));
        console.log(`      estimate: ${JSON.stringify(texts)}`);
        check('the status bar estimate counts the 9 tests', texts.some(t => /^Tests: \d+\/9 · /.test(t)), JSON.stringify(texts));
        check('it counts the results', texts.some(t => /^Tests: [1-9]\/9 · /.test(t)), JSON.stringify(texts));
        check('the estimate is gone when the run ends', ended);
        const seen = await walk();
        for (const project of projects) {
            const passed = project.passing.filter(name => seen.get(name)?.state === 'passed');
            check(`${project.runner}: two tests passed`, passed.length === 2, JSON.stringify(project.passing.map(name => seen.get(name))));
            const failed = seen.get(project.failing);
            check(`${project.runner}: ${project.failing} failed`, failed?.state === 'failed', JSON.stringify(failed));
            // The Test Results panel lists the failed test with its message
            const result = (await win.locator('.part.panel .monaco-list-row').filter({ hasText: project.failing }).first().innerText({ timeout: 5000 }).catch(() => '')).replace(/\s+/g, ' ');
            console.log(`      ${project.failing}: ${result}`);
            check(`${project.runner}: Test Results shows the failure's message`, project.message.test(result), result);
        }
    });

    await part('a single test from the gutter', async () => {
        for (const project of projects) {
            await win.keyboard.press('Control+p');
            await win.keyboard.type(`${project.name}/CalculatorTests.cs`);
            await win.waitForTimeout(1000);
            await win.keyboard.press('Enter');
            await win.waitForTimeout(2000);
            // The test's line (where its method is declared) and the class's declaration line
            const editor = win.locator('.editor-group-container.active .monaco-editor').first();
            const topOf = pattern => editor.locator('.view-line').evaluateAll((lines, source) => {
                const line = lines.find(l => new RegExp(source).test(l.textContent));
                return line ? parseFloat(line.style.top) : undefined;
            }, pattern);
            const lineTop = await topOf(`\\b${project.single}\\(`);
            const classTop = await topOf('\\bclass\\s+CalculatorTests\\b');
            // The glyphs show the last result's icon (testing-passed-icon, testing-failed-icon)
            const glyphs = editor.locator('.glyph-margin-widgets .cgmr[class*="testing-"]');
            const list = await glyphs.evaluateAll(all => all.map(g => ({ top: parseFloat(g.style.top), state: g.className.match(/testing-(passed|failed|error|skipped|unset|queued|running)-icon/)?.[1] ?? g.className })));
            const tops = list.map(g => g.top);
            // The class's glyph: on its declaration line (the editor draws spaces as no-break spaces: \s, not a space), with the class's state (one of its tests failed)
            const classGlyph = list.find(g => g.top === classTop);
            check(`${project.runner}: the class has its glyph on its declaration line, failed`, classGlyph?.state === 'failed', `class line top ${classTop}, glyphs ${JSON.stringify(list)}`);
            // The test's glyph: on the line of its attribute or its method, the nearest above the method's, and below the class's line
            const above = tops.filter(top => top <= lineTop && top > classTop);
            const index = above.length ? tops.indexOf(Math.max(...above)) : -1;
            check(`${project.runner}: the gutter has a test glyph at ${project.single}, not shared with the class`, index >= 0, `line top ${lineTop}, class line top ${classTop}, glyphs ${JSON.stringify(list)}`);
            if (index < 0) continue;
            check(`${project.runner}: ${project.single}'s glyph shows its own state (passed), not the class's`, list[index].state === 'passed', JSON.stringify(list[index]));
            const { texts, ended } = await collectRun(() => glyphs.nth(index).click());
            console.log(`      ${project.name} estimate: ${JSON.stringify(texts)}`);
            check(`${project.runner}: ${project.single}'s glyph runs that test only (the estimate counts 1)`, texts.length > 0 && texts.every(t => /^Tests: \d\/1 · /.test(t)), JSON.stringify(texts));
            check(`${project.runner}: the run ends`, ended);
            const seen = await walk();
            check(`${project.runner}: ${project.single} passed`, seen.get(project.single)?.state === 'passed', JSON.stringify(seen.get(project.single)));
            check(`${project.runner}: the failed test kept its result`, seen.get(project.failing)?.state === 'failed', JSON.stringify(seen.get(project.failing)));
            const other = project.passing.find(name => name !== project.single);
            check(`${project.runner}: ${other} kept its result`, seen.get(other)?.state === 'passed', JSON.stringify(seen.get(other)));
        }
    });

    await part('Run with Coverage', async () => {
        const gutter = async () => ({
            hit: await win.locator('.monaco-editor .coverage-deco-gutter.coverage-deco-hit').count(),
            miss: await win.locator('.monaco-editor .coverage-deco-gutter.coverage-deco-miss').count(),
        });
        /**
         * The project's row in the Test Explorer. The list draws only the rows in view: once a coverage run opened the Test Coverage view
         * below it, the last project's row is out of view in a smaller window (Windows CI) and not in the page; the keys move the focus
         * (and the view) down to it.
         */
        const explorer = win.locator('.part.sidebar .pane-body .monaco-list').first();
        const projectRow = async name => {
            const row = explorer.locator('.monaco-list-row').filter({ hasText: new RegExp(`^${name}(?![A-Za-z])`) }).first();
            if (await row.isVisible()) return row;
            await explorer.focus();
            await win.keyboard.press('Home');
            for (let i = 0; i < 60 && !await row.isVisible(); i++) {
                await win.keyboard.press('ArrowDown');
                await win.waitForTimeout(50);
            }
            return row;
        };
        for (const project of projects) {
            // The project's row in the Testing view, its menu's Run with Coverage
            const row = await projectRow(project.name);
            await row.click({ button: 'right' });
            const { texts, ended } = await collectRun(() => pickMenu(win, ['Run Test with Coverage']));
            console.log(`      ${project.name} estimate: ${JSON.stringify(texts)}`);
            check(`${project.runner}: Run with Coverage runs its 3 tests`, texts.some(t => /^Tests: \d\/3 · /.test(t)), JSON.stringify(texts));
            check(`${project.runner}: Run with Coverage ends`, ended);
            await win.keyboard.press('Control+p');
            await win.keyboard.type('Numbers/Calculator.cs');
            await win.waitForTimeout(1000);
            await win.keyboard.press('Enter');
            // The editor draws only the lines on screen: the Test Results panel closed, so that all of Calculator.cs fits (smaller windows on Windows CI)
            await win.locator('.part.panel .codicon-panel-close').first().click({ timeout: 2000 }).catch(() => {});
            const shown = await waitFor(async () => (await gutter()).hit > 0, 60);
            const g = await gutter();
            console.log(`      ${project.name} gutter: ${JSON.stringify(g)}`);
            check(`${project.runner}: Calculator.cs shows covered lines`, shown, JSON.stringify(g));
            check(`${project.runner}: ${project.hits} lines covered (${project.covered}), others missed`, g.hit === project.hits && g.miss > 0, JSON.stringify(g));
        }
    });
} finally {
    await app.close();
}
