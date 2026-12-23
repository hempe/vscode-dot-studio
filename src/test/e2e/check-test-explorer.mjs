// manual-testing.md, "Test Explorer with VSTest projects": Shop.Core.Tests (Microsoft.Testing.Platform, xUnit v3), Shop.Core.XUnit2Tests (xUnit v2) and
// Shop.Core.NUnitTests (NUnit) are discovered, Run All Tests gives the right states (passed, failed with its message, error), parameterized cases
// are listed, and a click on a failed test opens its file at the line.
// "Test Explorer: running a single test, Run Tests from the Solution Explorer's menu": the Testing view's row action Run Test on one xUnit v2
// test and on one NUnit case runs that test only (every other test stays "not run"); Run Tests in the Solution Explorer's menu of
// Shop.Core.XUnit2Tests gives results to that project's tests only. Debugging tests: check-debug-tests.mjs.
// A test project mapped to Release in the Configuration Manager is built and run in Release (#148).
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, check, part, expandPath, contextMenu, runCommand, findFrame, waitForFileContent } from './lib.mjs';
import { testingView, brief } from './lib-testing.mjs';
import { checkEventually } from './expect.mjs';

const ws = prepareWorkspace({});
const { app, win } = await launch(ws, { args: ['--password-store=basic'] });
try {
    await openSolutionExplorer(win);
    await win.locator('.activitybar [role=tab]:has(a[aria-label="Testing"])').click();
    const notBuilt = async () => (await win.locator('.pane-body .monaco-list-row').allInnerTexts()).filter(t => t.includes('not built yet')).length;
    for (let i = 0; i < 40 && await notBuilt() < 3; i++) await win.waitForTimeout(500);
    await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
    for (let i = 0; i < 90 && (await notBuilt() > 0 || (await win.locator('.pane-body .monaco-list-row').count()) < 3); i++) await win.waitForTimeout(1000);
    check('the three test projects are discovered (built by the refresh)', await notBuilt() === 0);

    const t = testingView(win);
    const done = ['passed', 'failed', 'errored', 'error', 'skipped'];
    /** Runs `start`, then walks the view until the tests of `keys` have a result; the walk */
    const runAndRead = async (start, keys, seconds = 240) => {
        await start();
        await t.waitForRunEnd(seconds);
        let entries = [];
        await t.waitFor(async () => { entries = await t.walk(); return keys.every(key => done.includes(entries.find(e => e.key === key)?.state)); }, 60);
        return entries;
    };
    await part('Run Test on single tests in the Testing view', async () => {
        let entries = [];
        // Discovery of a project can end a moment after its "not built yet" went
        await t.waitFor(async () => { entries = await t.walk(); return ['Shop.Core.XUnit2Tests', 'Shop.Core.NUnitTests', 'Shop.Core.Tests'].every(p => t.leaves(entries, `${p} >`).length >= 3); }, 60);
        const leaves = t.leaves(entries);
        const xunit2 = leaves.find(e => e.key.startsWith('Shop.Core.XUnit2Tests >') && e.name === 'NoDiscountBelowTen');
        const nunitCase = leaves.find(e => e.key.startsWith('Shop.Core.NUnitTests >') && e.key.includes('> CountsQuantities >'));
        check('the xUnit v2 test NoDiscountBelowTen and an NUnit case of CountsQuantities are listed', !!xunit2 && !!nunitCase, brief(leaves));
        if (!xunit2 || !nunitCase) return;
        check('before any run every test is "not run"', leaves.every(e => e.state === 'unset' || e.state === ''), brief(leaves.filter(e => e.state && e.state !== 'unset')));

        entries = await runAndRead(async () => t.rowAction(await t.rowOf(xunit2.key), 'Run Test'), [xunit2.key]);
        const afterOne = t.leaves(entries);
        check('Run Test on NoDiscountBelowTen (xUnit v2, VSTest): it passed', afterOne.find(e => e.key === xunit2.key)?.state === 'passed', brief(afterOne.filter(e => e.key === xunit2.key)));
        const others1 = afterOne.filter(e => e.key !== xunit2.key && e.state && e.state !== 'unset');
        check('the other tests (also FailsOnPurpose and the theory\'s cases of the same project) stay "not run"', afterOne.length >= leaves.length && others1.length === 0, brief(others1));

        entries = await runAndRead(async () => t.rowAction(await t.rowOf(nunitCase.key), 'Run Test'), [nunitCase.key]);
        const afterTwo = t.leaves(entries);
        check(`Run Test on the NUnit case ${nunitCase.key}: it passed`, afterTwo.find(e => e.key === nunitCase.key)?.state === 'passed', brief(afterTwo.filter(e => e.key.includes('CountsQuantities'))));
        const others2 = afterTwo.filter(e => ![xunit2.key, nunitCase.key].includes(e.key) && e.state && e.state !== 'unset');
        check('the other tests (the other case of CountsQuantities too) stay "not run"', afterTwo.length >= leaves.length && others2.length === 0, brief(others2));
    });

    await part('Run Tests in the Solution Explorer\'s menu of a test project', async () => {
        await t.clearResults();
        const before = t.leaves(await t.walk());
        check('Clear All Results: every test is "not run" again', before.every(e => e.state === 'unset' || e.state === ''), brief(before));
        const projectKeys = t.leaves(before, 'Shop.Core.XUnit2Tests >').map(e => e.key);
        const entries = await runAndRead(async () => {
            // The Solution Explorer's webview is made anew when its view shows again after the Testing view: its frame is looked up now
            const frame = await openSolutionExplorer(win);
            await expandPath(win, frame, ['Contoso', 'tests']);
            await contextMenu(win, frame, 'Shop.Core.XUnit2Tests', ['Run Tests']);
        }, projectKeys);
        const mine = t.leaves(entries, 'Shop.Core.XUnit2Tests >');
        const others = t.leaves(entries).filter(e => !e.key.startsWith('Shop.Core.XUnit2Tests >'));
        check('Shop.Core.XUnit2Tests: every test has a result', mine.length >= 4 && mine.every(e => done.includes(e.state)), brief(mine));
        check('Shop.Core.XUnit2Tests: NoDiscountBelowTen passed, FailsOnPurpose failed', mine.find(e => e.name === 'NoDiscountBelowTen')?.state === 'passed' && mine.find(e => e.name === 'FailsOnPurpose')?.state === 'failed', brief(mine));
        check('the tests of the other two projects stay "not run"', others.length >= 6 && others.every(e => e.state === 'unset' || e.state === ''), brief(others));
    });

    await win.keyboard.press('Control+Shift+p');
    await win.keyboard.type('Test: Run All Tests');
    await win.waitForTimeout(1000);
    await win.keyboard.press('Enter');
    // Wait for the results: no row is running or queued any more
    const rows = win.locator('.pane-body .monaco-list-row');
    // The list is focused and taken to its top with the keys, not by a click on its first row: after the walks above the list is
    // scrolled and the first row in the page sits half under the view's header, which takes the click (Windows, run 50408482202)
    await t.show();
    await t.list.focus();
    await win.keyboard.press('Home');
    await win.waitForTimeout(300);
    const read = () => rows.evaluateAll(l => l.map(e => ({ text: e.innerText.replace(/\s+/g, ' '), state: [...e.querySelectorAll('.codicon')].map(c => c.className).join(' ').match(/testing-(passed|failed|error|queued|running)-icon/)?.[1] ?? '' })));
    for (let i = 0; i < 120; i++) {
        const now = await read();
        if (now.some(r => r.state === 'failed') && !now.some(r => r.state === 'queued' || r.state === 'running')) break;
        await win.waitForTimeout(1000);
    }
    // The view is a virtual list (only the rows on screen are in the page): the rows are collected while opening and walking down
    const seen = new Map();
    for (let i = 0; i < 200; i++) {
        // A busy machine draws the children of an opened row late: without a pause the walk goes past them
        await win.keyboard.press('ArrowRight');
        await win.waitForTimeout(120);
        await win.keyboard.press('ArrowDown');
        await win.waitForTimeout(30);
        if (i % 5 === 4) for (const row of await read()) seen.set(row.text, row);
    }
    await win.waitForTimeout(1000); // deliberate: lets the rows the walk's last keys opened render before the last read (the run itself was waited for above)
    for (const row of await read()) seen.set(row.text, row);
    const all = [...seen.values()];
    const states = name => all.filter(r => r.text.startsWith(name)).map(r => r.state);
    check('SumsTheLines passed (NUnit)', states('SumsTheLines').includes('passed'), JSON.stringify(states('SumsTheLines')));
    check('NoDiscountBelowTen passed (xUnit v2)', states('NoDiscountBelowTen').includes('passed'));
    check('RejectsZeroQuantity passed (xUnit v3)', states('RejectsZeroQuantity').includes('passed'));
    const failing = states('FailsOnPurpose');
    check('FailsOnPurpose failed in all three projects', failing.length >= 3 && failing.every(s => s === 'failed'), JSON.stringify(failing));
    check('a failed test carries its message', all.some(r => r.text.startsWith('FailsOnPurpose') && /Assert|Expected|Failure/i.test(r.text)));
    check('MultipliesByQuantity errored (the sample throws)', states('MultipliesByQuantity').includes('error'), JSON.stringify(states('MultipliesByQuantity')));
    check('parameterized cases are listed and passed (xUnit v2)', all.some(r => r.text.startsWith('quantity: 10, expected: 10') && r.state === 'passed'));
    // A click on a failed test opens its file at the line
    const failed = rows.filter({ hasText: /^FailsOnPurpose/ }).first();
    await failed.dblclick();
    await checkEventually('a double-click on a failed test opens its file', () => win.locator('.tab[aria-label*="OrderTests.cs"], .tab[aria-label*="BulkDiscountTests.cs"]').count(), n => n > 0, { timeout: 10000 });
    const lineOf = status => Number(status.match(/Ln (\d+)/)?.[1] ?? 0);
    await checkEventually('at the test\'s line', () => win.locator('.statusbar').innerText({ timeout: 1000 }).then(t => t.replace(/\s+/g, ' ')),
        status => lineOf(status) >= 14 && lineOf(status) <= 25, { detail: status => status.slice(0, 160) });

    // The Testing view's filter shows the matching rows opened, whatever the walk above reached on a busy machine
    // (a small editor, not an input field: clicked, then typed into)
    const filter = win.locator('.testing-filter-wrapper .suggest-input-container').first();
    await filter.click();
    await win.keyboard.press('Control+a');
    await win.keyboard.type('CountsQuantities');
    await win.waitForTimeout(2000);
    // The filtered rows opened down to the cases
    await rows.first().click().catch(() => {});
    for (let i = 0; i < 12; i++) { await win.keyboard.press('ArrowRight'); await win.waitForTimeout(150); await win.keyboard.press('ArrowDown'); }
    for (const row of await read()) seen.set(row.text, row);
    await filter.click();
    await win.keyboard.press('Control+a');
    await win.keyboard.press('Backspace');
    all.splice(0, all.length, ...seen.values());
    check('parameterized cases are listed and passed (NUnit)', all.some(r => /CountsQuantities/.test(r.text) && r.state === 'passed'), JSON.stringify(all.filter(r => /NUnit|Count/.test(r.text)).map(r => `${r.text.slice(0, 70)} [${r.state}]`)));

    // The 1.7 audit (#148): the Test Explorer builds and runs a test project in the configuration the Configuration Manager maps it to.
    // Shop.Core.XUnit2Tests set to Release under Debug|Any CPU; its Debug output deleted: Run Tests in the Solution Explorer builds it in
    // Release (not Debug again) and its tests get results from that build.
    await part('a test project mapped to Release in the Configuration Manager', async () => {
        const project = join(ws.folder, 'tests/Shop.Core.XUnit2Tests');
        await runCommand(win, '.NET: Configuration Manager...');
        const cm = await findFrame(win, /Configuration Manager[\s\S]*Shop\.Core\.XUnit2Tests/, 40);
        check('the Configuration Manager opens', !!cm);
        if (!cm) return;
        await cm.getByLabel('Shop.Core.XUnit2Tests configuration', { exact: true }).click();
        await cm.getByRole('option', { name: 'Release', exact: true }).click();
        const mapped = await waitForFileContent(join(ws.folder, 'Contoso.slnx'), /Shop\.Core\.XUnit2Tests\.csproj">\s*<BuildType Solution="Debug\|Any CPU" Project="Release" \/>/, { seconds: 15 });
        check('the solution builds Shop.Core.XUnit2Tests in Release under Debug', mapped.ok, mapped.text.slice(-600));
        rmSync(join(project, 'bin'), { recursive: true, force: true });
        await t.clearResults();
        const entries = await runAndRead(async () => {
            const frame = await openSolutionExplorer(win);
            await expandPath(win, frame, ['Contoso', 'tests']);
            await contextMenu(win, frame, 'Shop.Core.XUnit2Tests', ['Run Tests']);
        }, t.leaves(await t.walk(), 'Shop.Core.XUnit2Tests >').map(e => e.key));
        const mine = t.leaves(entries, 'Shop.Core.XUnit2Tests >');
        check('its tests get results (NoDiscountBelowTen passed, FailsOnPurpose failed)', mine.find(e => e.name === 'NoDiscountBelowTen')?.state === 'passed' && mine.find(e => e.name === 'FailsOnPurpose')?.state === 'failed', brief(mine));
        check('the run built it in Release (bin/Release), not in Debug (#148: bin/Debug again)', existsSync(join(project, 'bin/Release')) && !existsSync(join(project, 'bin/Debug')),
            `Release ${existsSync(join(project, 'bin/Release'))}, Debug ${existsSync(join(project, 'bin/Debug'))}`);
    });
} finally { await app.close(); }
