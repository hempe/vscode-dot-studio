// manual-testing.md, "Review fixes, batch 6" (4), on a copy of src/__fixtures__/test-build-props: tests/Calc.Tests names only its framework,
// xunit, xunit.runner.visualstudio and Microsoft.NET.Test.Sdk come from tests/Directory.Build.props above it. The Testing view lists the
// project (and not the library src/Calc), Refresh discovers its test, Run All Tests passes it.
import { prepareFixture, launch, openSolutionExplorer, runCommand, check, part } from './lib.mjs';
import { testingView, brief } from './lib-testing.mjs';

const ws = prepareFixture('test-build-props');
const { app, win } = await launch(ws, { args: ['--password-store=basic'] });
try {
    await openSolutionExplorer(win);
    const t = testingView(win);
    await t.show();

    await part('the project is a test project', async () => {
        const listed = await t.waitFor(async () => (await t.rowTexts()).some(text => /Calc\.Tests/.test(text)), 60);
        check('the Testing view lists Calc.Tests (its test packages are in tests/Directory.Build.props)', !!listed, JSON.stringify(await t.rowTexts()));
        check('not the library Calc', !(await t.rowTexts()).some(text => /^Calc\b(?!\.Tests)/.test(text.trim())), JSON.stringify(await t.rowTexts()));
    });

    await part('discovery and run', async () => {
        await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
        let entries = [];
        const found = await t.waitFor(async () => { entries = await t.walk(); return t.leaves(entries).some(e => e.name === 'AddsTwoNumbers'); }, 240);
        check('Refresh builds it and discovers AddsTwoNumbers', !!found, brief(entries));
        entries = await t.runAndRead(() => runCommand(win, 'Test: Run All Tests'), list => t.leaves(list).some(e => e.name === 'AddsTwoNumbers' && e.state === 'passed'));
        check('Run All Tests: AddsTwoNumbers passed', t.leaves(entries).some(e => e.name === 'AddsTwoNumbers' && e.state === 'passed'), brief(entries));
    });
} finally {
    await app.close();
}
