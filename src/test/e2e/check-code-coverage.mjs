// Code coverage (docs/tests.md, "Code coverage") in the real VS Code, on src/__fixtures__/code-coverage: Calc (net8.0;net10.0) and
// Calc.Tests (xUnit v3 with xunit.runner.visualstudio and coverlet.collector, net8.0;net10.0), whose .runsettings leaves out Calc.Excluded.
// - Run with Coverage (Test: Run All Tests with Coverage): the Test Coverage view lists Calculator.cs and not Excluded.cs; the editor's
//   gutter marks 9 lines covered (Multiply is tested on net10.0 only: covered in the merged report) and Divide's missed
// - a build (Ctrl+Shift+B) clears it, and a normal Run All Tests does not bring it back
// - a Cobertura file a script writes into a new TestResults folder (shinobi.tests.coverageReports) shows by itself
// - editing and saving in the editor keeps it, a source file changed on disk (a pull) clears it
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { prepareFixture, launch, openSolutionExplorer, check, part, pickQuick, quickInput } from './lib.mjs';

const ws = prepareFixture('code-coverage');
const { app, win } = await launch(ws);
try {
    await openSolutionExplorer(win);
    await win.locator('.activitybar [role=tab]:has(a[aria-label="Testing"])').click();

    const coverageRows = () => win.locator('.test-coverage-list-item').allInnerTexts().catch(() => []);
    const gutter = async () => ({
        hit: await win.locator('.monaco-editor .coverage-deco-gutter.coverage-deco-hit').count(),
        miss: await win.locator('.monaco-editor .coverage-deco-gutter.coverage-deco-miss').count(),
    });
    /** The first and last line number the active editor draws */
    const linesOnScreen = async () => {
        const numbers = (await win.locator('.monaco-editor .margin .line-numbers').allInnerTexts().catch(() => [])).map(Number).filter(n => n > 0);
        return numbers.length ? `${Math.min(...numbers)}-${Math.max(...numbers)}` : 'none';
    };
    const goToLine = async line => {
        await win.keyboard.press('Control+g');
        await win.keyboard.type(String(line));
        await win.keyboard.press('Enter');
        await win.waitForTimeout(800);
    };
    const shown = async () => { const g = await gutter(); return g.hit + g.miss > 0; };
    const waitFor = async (condition, seconds) => {
        for (let i = 0; i < seconds * 2; i++) {
            if (await condition()) return true;
            await win.waitForTimeout(500);
        }
        return false;
    };
    const openCalculator = async () => {
        await win.keyboard.press('Control+p');
        await win.keyboard.type('Calculator.cs');
        await win.waitForTimeout(900);
        await win.keyboard.press('Enter');
        await win.waitForTimeout(1500);
    };
    /** Runs Run All Tests (with coverage or not) and waits until the run's time estimate in the status bar is gone */
    const runAll = async command => {
        const estimate = win.locator('.statusbar-item[id$="shinobi.testRunEstimate"]');
        // Picked by its exact name: the palette puts the recently used "... with Coverage" first
        await win.keyboard.press('Control+Shift+p');
        await quickInput(win, 8);
        await win.keyboard.type(command);
        await pickQuick(win, new RegExp(`^${command}(?! with)`));
        await waitFor(async () => await estimate.count() > 0, 120);
        return waitFor(async () => await estimate.count() === 0, 300);
    };

    await part('Run with Coverage', async () => {
        await openCalculator();
        check('Run All Tests with Coverage ends', await runAll('Test: Run All Tests with Coverage'));
        check('the editor marks covered and missed lines', await waitFor(shown, 60));
        const g = await gutter();
        console.log(`      gutter: ${JSON.stringify(g)}, lines on screen ${await linesOnScreen()}`);
        check('9 lines covered: Add, Subtract and Multiply (tested on net10.0 only, merged with net8.0)', g.hit === 9, JSON.stringify(g));
        // The editor draws only the lines on screen: a smaller window (Windows CI) ends above Divide
        await goToLine(27);
        const divide = await gutter();
        console.log(`      at Divide: ${JSON.stringify(divide)}, lines on screen ${await linesOnScreen()}`);
        // VS Code draws some missed lines of Divide (its branch line) differently: not counted one by one
        check('Divide\'s lines missed', divide.miss > 0, JSON.stringify(divide));
        await goToLine(1);
        await win.keyboard.press('Control+Shift+p');
        await quickInput(win, 8);
        await win.keyboard.type('Focus on Test Coverage View');
        await pickQuick(win, /Focus on Test Coverage View/);
        await waitFor(async () => (await coverageRows()).length > 0, 20);
        const rows = await coverageRows();
        console.log(`      coverage view: ${JSON.stringify(rows.map(r => r.replace(/\s+/g, ' ')))}`);
        check('the Test Coverage view lists Calculator.cs', rows.some(r => r.includes('Calculator.cs')), JSON.stringify(rows));
        check('Excluded.cs is left out (the .runsettings excludes Calc.Excluded)', !rows.some(r => r.includes('Excluded.cs')), JSON.stringify(rows));
        check('no test files (coverlet leaves the test assembly out)', !rows.some(r => r.includes('CalculatorTests.cs')), JSON.stringify(rows));
    });

    await part('a build clears it, a normal run does not bring it back', async () => {
        await openCalculator();
        await win.keyboard.press('Control+Shift+b');
        check('a build clears the coverage', await waitFor(async () => !await shown(), 60), JSON.stringify(await gutter()));
        // the build's terminal ends
        await win.waitForTimeout(15000); // deliberate: the build's task terminal has no end marker to wait for; Run All must start after it
        check('Run All Tests ends', await runAll('Test: Run All Tests'));
        await openCalculator();
        await win.waitForTimeout(2000); // deliberate: coverage must NOT come back; it would show within this
        check('a normal run shows no coverage', !await shown(), JSON.stringify(await gutter()));
    });

    await part('a script\'s report in TestResults shows by itself', async () => {
        const report = `<?xml version="1.0" encoding="utf-8"?>
<coverage line-rate="0.5" version="1.9"><sources><source>${join(ws.folder, 'Calc')}</source></sources><packages><package name="Calc"><classes>
<class name="Calc.Calculator" filename="Calculator.cs"><lines><line number="6" hits="1" branch="False" /><line number="7" hits="1" branch="False" /><line number="11" hits="0" branch="False" /></lines></class>
</classes></package></packages></coverage>`;
        mkdirSync(join(ws.folder, 'TestResults', 'a1b2'), { recursive: true });
        // dotnet test creates the folder first and writes the report at the end of the run
        await win.waitForTimeout(2000);
        writeFileSync(join(ws.folder, 'TestResults', 'a1b2', 'coverage.cobertura.xml'), report);
        // A file of that name outside TestResults is no report
        writeFileSync(join(ws.folder, 'Calc', 'coverage.cobertura.xml'), report.replace(/hits="0"/g, 'hits="1"'));
        await openCalculator();
        check('the editor shows the script\'s coverage', await waitFor(shown, 30), JSON.stringify(await gutter()));
        const g = await gutter();
        check('its 2 covered and 1 missed line', g.hit === 2 && g.miss === 1, JSON.stringify(g));
        const rows = await coverageRows();
        check('the Test Coverage view lists Calculator.cs at 2 of 3 lines', rows.some(r => /Calculator\.cs\s+66\.67%/.test(r)), JSON.stringify(rows));
    });
    await part('editing keeps it, a change on disk clears it', async () => {
        check('Run All Tests with Coverage ends', await runAll('Test: Run All Tests with Coverage'));
        await openCalculator();
        check('coverage is shown again', await waitFor(shown, 60));
        // An edit at the end of the file, saved
        await win.keyboard.press('Control+End');
        await win.keyboard.type('// edited\n');
        await win.keyboard.press('Control+s');
        await win.waitForTimeout(4000); // deliberate: the coverage must NOT be cleared by the save; a clear would come within this
        check('editing and saving keep the coverage', await shown(), JSON.stringify(await gutter()));
        // A pull changes another file
        const excluded = join(ws.folder, 'Calc', 'Excluded.cs');
        writeFileSync(excluded, readFileSync(excluded, 'utf8') + '\n// pulled\n');
        check('a file changed on disk clears the coverage', await waitFor(async () => !await shown(), 20), JSON.stringify(await gutter()));
    });

} finally {
    await app.close();
}
