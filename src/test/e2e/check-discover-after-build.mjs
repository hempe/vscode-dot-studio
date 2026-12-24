// manual-testing.md, "the new settings": `shinobi.tests.discoverAfterBuild`. On: after a build (Ctrl+Shift+B) the Testing view lists the
// tests of the test projects; off: they stay "not built yet" until the refresh button, which builds and discovers.
// manual-testing.md, "Run all on an unbuilt solution": restored only, Run All Tests builds, runs and fills the tree (the last part).
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, check, part, runCommand, appFramework } from './lib.mjs';
import { testingView, brief } from './lib-testing.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

for (const discover of [true, false]) await part(`discoverAfterBuild: ${discover}`, async () => {
    console.log(`discoverAfterBuild: ${discover}`);
    const ws = prepareWorkspace({ 'shinobi.tests.discoverAfterBuild': discover });
    const { app, win } = await launch(ws);
    try {
        await openSolutionExplorer(win);
        await win.locator('.activitybar [role=tab]:has(a[aria-label="Testing"])').click();
        const rows = () => win.locator('.pane-body .monaco-list-row').allInnerTexts();
        const notBuilt = async () => (await rows()).filter(t => t.includes('not built yet')).length;
        // The test projects are listed (not built yet) a moment after the view opens
        for (let i = 0; i < 40 && await notBuilt() < 3; i++) await win.waitForTimeout(500);
        check('three test projects are listed, none built yet', await notBuilt() === 3, JSON.stringify(await rows()));
        // Two refreshes run at the start (the Testing view opening, the solution loading); a second one still evaluating the projects when
        // the build ends finds them built and discovers them, rightly. The build starts after both: slow machines (CI) need longer
        await win.waitForTimeout(process.env.CI ? 30000 : 5000);

        await win.keyboard.press('Control+Shift+b');
        const dll = join(ws.folder, `tests/Shop.Core.Tests/bin/Debug/${tfm}/Shop.Core.Tests.dll`);
        for (let i = 0; i < 90 && !existsSync(dll); i++) await win.waitForTimeout(2000);
        if (discover) {
            for (let i = 0; i < 60 && await notBuilt() > 0; i++) await win.waitForTimeout(1000);
            check('after the build the tests are discovered', await notBuilt() === 0, JSON.stringify(await rows()));
        } else {
            await win.waitForTimeout(15000); // deliberate: with discovery off nothing may be discovered after the build; it would come within this
            check('after the build nothing is discovered', await notBuilt() === 3, JSON.stringify(await rows()));
            await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
            for (let i = 0; i < 90 && await notBuilt() > 0; i++) await win.waitForTimeout(1000);
            check('the refresh button builds and discovers', await notBuilt() === 0, JSON.stringify(await rows()));
        }
    } finally { await app.close(); }
});

// manual-testing.md, "Run all on an unbuilt solution": the sample without bin and obj, restored only (as on CI): the three test projects say
// "not built yet"; Run All Tests (the palette) builds them, the results come (passed, FailsOnPurpose failed in each project) and the tree fills in
await part('Run All Tests on an unbuilt solution', async () => {
    const ws = prepareWorkspace({});
    execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
    const { app, win } = await launch(ws);
    try {
        await openSolutionExplorer(win);
        const t = testingView(win);
        await t.show();
        for (let i = 0; i < 40 && await t.notBuilt() < 3; i++) await win.waitForTimeout(500);
        check('restored only: the three test projects say "not built yet"', await t.notBuilt() === 3, JSON.stringify(await t.rowTexts()));
        check('no test is listed yet', (await t.rowTexts()).length === 3, JSON.stringify(await t.rowTexts()));
        // The refreshes at the start (the view opening, the solution loading) end before the run, as they would for a user
        await win.waitForTimeout(process.env.CI ? 20000 : 5000);
        await runCommand(win, 'Test: Run All Tests');
        await t.waitForRunEnd(480);
        let entries = [];
        const failing = () => entries.filter(e => e.name === 'FailsOnPurpose');
        await t.waitFor(async () => { entries = await t.walk(); return failing().length >= 3 && failing().every(e => e.state === 'failed'); }, 90);
        check('the projects are built: none says "not built yet"', await t.notBuilt() === 0, JSON.stringify(await t.rowTexts()));
        const leaves = t.leaves(entries);
        check('the tree filled in: the tests of all three projects are listed', ['Shop.Core.Tests', 'Shop.Core.XUnit2Tests', 'Shop.Core.NUnitTests'].every(p => t.leaves(entries, `${p} >`).length >= 3), brief(leaves));
        check('FailsOnPurpose failed in all three projects', failing().length >= 3 && failing().every(e => e.state === 'failed'), brief(failing()));
        for (const [project, name] of [['Shop.Core.Tests', 'RejectsZeroQuantity'], ['Shop.Core.XUnit2Tests', 'NoDiscountBelowTen'], ['Shop.Core.NUnitTests', 'SumsTheLines']]) {
            const test = leaves.find(e => e.key.startsWith(`${project} >`) && e.name === name);
            check(`${project}: ${name} passed`, test?.state === 'passed', brief(test ? [test] : leaves));
        }
    } finally { await app.close(); }
});
