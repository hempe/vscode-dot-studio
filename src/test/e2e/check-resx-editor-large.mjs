// docs/resx-editor.md on a large file: Strings.resx with 3000 entries and two culture files (de complete, fr with every third entry), the
// size of a real application's strings. Measured in the editor's page, with limits a person would call slow:
// - the table shows all 3000 rows within 15 s of the double-click
// - the filter: after the last key, the one matching row within 1 s; cleared, all rows again within 3 s (about 1-1.5 s here)
// - typing into a value: 20 keys at full speed, each shown within 100 ms on average and no main-thread task of 250 ms or longer in between
// - the typed value is saved into Strings.resx
// The numbers are printed (MEASURE lines) to compare runs.
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, check, part, runCommand, expandPath, rowByName, waitForFileContent, key,
} from './lib.mjs';

const COUNT = 3000;
const entry = (name, value) => `  <data name="${name}" xml:space="preserve">\n    <value>${value}</value>\n  </data>\n`;
const file = entries => `<?xml version="1.0" encoding="utf-8"?>\n<root>\n  <resheader name="resmimetype">\n    <value>text/microsoft-resx</value>\n  </resheader>\n${entries}</root>\n`;
const names = Array.from({ length: COUNT }, (_, i) => `Key${String(i).padStart(4, '0')}`);
const dir = 'src/Shop.Web/Resources';
const ws = prepareWorkspace({}, {
    [`${dir}/Strings.resx`]: file(names.map((n, i) => entry(n, `Text number ${i} of the application`)).join('')),
    [`${dir}/Strings.de.resx`]: file(names.map((n, i) => entry(n, `Text Nummer ${i} der Anwendung`)).join('')),
    [`${dir}/Strings.fr.resx`]: file(names.filter((_, i) => i % 3 === 0).map(n => entry(n, `Texte ${n}`)).join('')),
});
const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Resources']);
    let editor;

    await part('opens with all rows', async () => {
        const start = Date.now();
        await rowByName(tree, 'Strings.resx').dblclick();
        for (let i = 0; i < 60 && !editor; i++) {
            for (const frame of win.frames()) {
                if (await frame.locator('.rx-header h1').innerText({ timeout: 200 }).catch(() => '') === 'Strings.resx') editor = frame;
            }
            if (!editor) await win.waitForTimeout(500); // deliberate: the poll interval of the loop that looks for the editor frame (60 tries, 30 s)
        }
        check('Strings.resx opens in the resource editor', !!editor);
        const shown = await editor?.waitForFunction(count => document.querySelectorAll('tbody tr').length === count, COUNT, { timeout: 30000 }).then(() => true, () => false);
        const seconds = (Date.now() - start) / 1000;
        console.log(`MEASURE open: ${seconds.toFixed(1)} s to ${COUNT} rows`);
        check(`the table shows all ${COUNT} rows within 15 s`, !!shown && seconds < 15, `${seconds.toFixed(1)} s`);
    });

    await part('the filter', async () => {
        const filter = editor.getByLabel('Filter', { exact: true });
        await filter.fill('Key274');
        await editor.waitForFunction(() => document.querySelectorAll('tbody tr').length === 10, null, { timeout: 30000 });
        // The last key, then the time until the table has the one row left
        const start = await editor.evaluate(() => performance.now());
        await filter.press('9');
        await editor.waitForFunction(() => document.querySelectorAll('tbody tr').length === 1, null, { timeout: 30000 });
        const ms = await editor.evaluate(begin => performance.now() - begin, start);
        console.log(`MEASURE filter: ${Math.round(ms)} ms from the last key to the one row`);
        check('the filter shows the matching row within 1 s of the last key', ms < 1000 && await editor.getByTestId('row-Key2749').count() === 1, `${Math.round(ms)} ms`);
        const back = await editor.evaluate(() => performance.now());
        await filter.fill('');
        await editor.waitForFunction(count => document.querySelectorAll('tbody tr').length === count, COUNT, { timeout: 30000 });
        const clearMs = await editor.evaluate(begin => performance.now() - begin, back);
        console.log(`MEASURE filter cleared: ${Math.round(clearMs)} ms to ${COUNT} rows again`);
        check(`clearing it shows all ${COUNT} rows within 3 s`, clearMs < 3000, `${Math.round(clearMs)} ms`);
    });

    await part('typing into a value', async () => {
        const cell = editor.getByTestId('value-Key1500-de');
        await cell.scrollIntoViewIfNeeded();
        await cell.click();
        await cell.press(key('Control+End'));
        // Main-thread tasks of 50 ms and more (the Long Tasks API) while typing
        await editor.evaluate(() => {
            window.__longTasks = [];
            new PerformanceObserver(list => { for (const e of list.getEntries()) window.__longTasks.push(e.duration); }).observe({ type: 'longtask' });
        });
        const typed = ' schnell getippt.xyz';
        const expected = `Text Nummer 1500 der Anwendung${typed}`;
        const start = Date.now();
        await win.keyboard.type(typed);
        await editor.waitForFunction(([id, value]) => document.querySelector(`[data-testid="${id}"]`)?.value === value, ['value-Key1500-de', expected], { timeout: 30000 });
        const perKey = (Date.now() - start) / typed.length;
        const longest = Math.max(0, ...await editor.evaluate(() => window.__longTasks));
        console.log(`MEASURE typing: ${perKey.toFixed(0)} ms per key on average, longest task ${Math.round(longest)} ms`);
        check(`${typed.length} keys typed into a value: each within 100 ms on average`, perKey < 100, `${perKey.toFixed(0)} ms`);
        check('no main-thread task of 250 ms or longer while typing', longest < 250, `${Math.round(longest)} ms`);
        await cell.press('Enter');
        await runCommand(win, 'File: Save');
        const saved = await waitForFileContent(join(ws.folder, dir, 'Strings.de.resx'), text => text.includes(`<value>${expected}</value>`));
        check('the typed value is saved into Strings.de.resx', saved.ok);
    });
} finally {
    await app.close();
}
