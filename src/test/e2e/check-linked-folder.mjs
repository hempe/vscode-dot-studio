// #190: a solution opened through a linked folder (macOS: the temp folder /var/... is a link to /private/var/...; Linux: `ln -s`;
// Windows: a junction). The build's processes resolve the link of their working folder, so MSBuild and the compiler report
// /real/Contoso/src/Shop.Core/Orders/Order.cs while the solution is open as /link/Contoso/...:
// - the build (Ctrl+Shift+B) runs by the real path, so it has only the sample's two warnings (through the link the Razor compiler
//   failed with CS0234 in Shop.Storefront's _Imports.razor, and a restore at times with "nuget.g.props already exists");
// - the Error List puts the build's two warnings (CS0168, CS8602) in their project Shop.Core with the file relative to it (not in
//   "Miscellaneous Files" under the real path), a double-click opens the file by the path it is open as (Quick Open then shows the same
//   editor, no second tab for the real path), and the Solution Explorer marks the nodes with problems;
// - the Testing view's tests get their gutter glyphs in the test file opened through the link (the PDB names the real path).
import { existsSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, runCommand, check, part, appFramework } from './lib.mjs';
import { testingView } from './lib-testing.mjs';
import { checkEventually } from './expect.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const ws = prepareWorkspace({});
const link = join(ws.work, 'Contoso-link');
symlinkSync(ws.folder, link, process.platform === 'win32' ? 'junction' : 'dir');
const { app, win } = await launch({ work: ws.work, folder: link });
const frameWith = async selector => {
    for (let i = 0; i < 60; i++) {
        for (const f of win.frames()) if (await f.locator(selector).count().catch(() => 0) > 0) return f;
        await win.waitForTimeout(500);
    }
    throw new Error(`no frame with ${selector}`);
};
const sep = process.platform === 'win32' ? '\\' : '/';
try {
    const tree = await openSolutionExplorer(win);

    await part('Error List', async () => {
        await win.keyboard.press('Control+Shift+b');
        const dll = join(link, `src/Shop.Web/bin/Debug/${tfm}/Shop.Web.dll`);
        for (let i = 0; i < 90 && !existsSync(dll); i++) await win.waitForTimeout(2000);
        await runCommand(win, 'Show Error List');
        const el = await frameWith('table tbody tr.row');
        // The build's two warnings. The build runs by the real path: through the link the Razor compiler adds an error CS0234 in
        // Shop.Storefront's _Imports.razor, and the restore sometimes failed with "The file ...nuget.g.props already exists" (a project
        // restored under both spellings at once)
        const rows = el.locator('tbody tr.row').filter({ hasText: /CS0168|CS8602/ });
        const cells = column => rows.locator(`td:nth-child(${column})`).allInnerTexts().then(texts => texts.map(t => t.trim()));
        await checkEventually('the build\'s two warnings are listed', () => cells(2), codes => JSON.stringify([...codes].sort()) === '["CS0168","CS8602"]');
        console.log(`Error List: ${JSON.stringify((await el.locator('tbody tr.row').allInnerTexts()).map(t => t.replace(/\s+/g, ' ').slice(0, 300)))}`);
        check('both are in the project Shop.Core, not in Miscellaneous Files', JSON.stringify(await cells(4)) === '["Shop.Core","Shop.Core"]', JSON.stringify(await cells(4)));
        const files = await cells(5);
        check('the files are relative to the project', JSON.stringify([...files].sort()) === JSON.stringify([`Orders${sep}Order.cs`, `Pricing${sep}PriceCalculator.cs`]), JSON.stringify(files));
        // VS Code writes a Windows drive letter in lower case (c:\...): Windows paths compare without case
        const sameStart = (path, start) => process.platform === 'win32' ? path.toLowerCase().startsWith(start.toLowerCase()) : path.startsWith(start);
        const paths = await rows.locator('td[title]').evaluateAll(cells => cells.map(c => c.title).filter(t => /\.cs$/.test(t)));
        check('their full paths are the linked ones', paths.length === 2 && paths.every(p => sameStart(p, link)), JSON.stringify({ paths, link }));
        const all = await el.locator('tbody tr.row').allInnerTexts();
        check('nothing else: no CS0234 from the Razor compiler, no restore error, no row in Miscellaneous Files', all.length === 2, JSON.stringify(all));
        await checkEventually('the Solution Explorer marks the nodes with problems', () => tree.locator('.node-name.diagnostic-warning, .node-name.diagnostic-error').count(), n => n > 0);

        await el.locator('tbody tr.row', { hasText: 'CS0168' }).dblclick();
        await checkEventually('a double-click opens Order.cs', () => win.locator('.tab[aria-label*="Order.cs"]').count(), n => n === 1);
        await checkEventually('at line 15', () => win.locator('.statusbar').getByText(/Ln 15,/).count(), n => n > 0);
        // By the path the folder is open as: Quick Open (which knows the linked path) finds the same editor, no second tab of Order.cs
        await win.keyboard.press('Control+p');
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await win.keyboard.type(`Orders${sep}Order.cs`);
        await win.locator('.quick-input-list .monaco-list-row', { hasText: 'Order.cs' }).first().click({ timeout: 15000 });
        const orderTabs = () => win.locator('.tab .label-name').filter({ hasText: /^Order\.cs$/ }).count();
        await checkEventually('by the linked path: Quick Open shows the same editor, not a second Order.cs', orderTabs, n => n === 1, { timeout: 10000 });
    });

    await part('Testing view: gutter glyphs in a test file opened through the link', async () => {
        const t = testingView(win);
        await win.locator('.activitybar [role=tab]:has(a[aria-label^="Testing"])').click();
        await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
        let entries = [];
        await t.waitFor(async () => { entries = await t.walk(); return entries.some(e => e.key.startsWith('Shop.Core.Tests >') && e.name === 'OrderTests'); }, 240);
        check('the tests of Shop.Core.Tests are discovered', entries.some(e => e.key.startsWith('Shop.Core.Tests >') && e.name === 'OrderTests'), JSON.stringify(entries.map(e => e.key).slice(0, 20)));
        await win.keyboard.press('Control+p');
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await win.keyboard.type('OrderTests.cs');
        await win.locator('.quick-input-list .monaco-list-row', { hasText: 'OrderTests.cs' }).first().click({ timeout: 15000 });
        await checkEventually('OrderTests.cs is open', () => win.locator('.tab[aria-label*="OrderTests.cs"]').count(), n => n > 0);
        const glyphs = () => win.locator('.editor-instance .margin-view-overlays [class*="testing-run-glyph"], .editor-instance .glyph-margin-widgets [class*="testing-run-glyph"]').count();
        await checkEventually('its tests have their gutter glyphs', glyphs, n => n > 0, { timeout: 30000 });
    });
} finally { await app.close(); }
