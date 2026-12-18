// manual-testing.md, "Phase 2.5 (Error List table)": sort, search, code links, double-click to the line; the Warnings toggle also removes the
// markers from the Solution Explorer. The sample's build gives two warnings (CS0168 in Order.cs line 15, CS8602 in PriceCalculator.cs line 9).
// The column filters (the filter icon of Code, Project, File): each opens its list of values, unticking a value hides its rows and fills the
// icon, (Select all) brings them back. A click on a code opens its documentation in the browser: the URL is recorded in VS Code's main process
// (Electron's shell.openExternal replaced) instead of a browser starting, on every system.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, check, modal } from './lib.mjs';

const ws = prepareWorkspace({});
const { app, win } = await launch(ws);
// Websites VS Code opens are recorded in its main process instead of starting a browser
await app.evaluate(({ shell }) => {
    globalThis.__shinobiOpened = [];
    shell.openExternal = async url => { globalThis.__shinobiOpened.push(url); };
});
const openedUrls = () => app.evaluate(() => globalThis.__shinobiOpened ?? []);
const frameWith = async selector => {
    for (let i = 0; i < 60; i++) {
        for (const f of win.frames()) if (await f.locator(selector).count().catch(() => 0) > 0) return f;
        await win.waitForTimeout(500);
    }
    throw new Error(`no frame with ${selector}`);
};
try {
    const tree = await openSolutionExplorer(win);
    await win.keyboard.press('Control+Shift+b');
    const dll = join(ws.folder, 'src/Shop.Web/bin/Debug/net10.0/Shop.Web.dll');
    for (let i = 0; i < 90 && !existsSync(dll); i++) await win.waitForTimeout(2000);
    await win.keyboard.press('Control+Shift+p');
    await win.keyboard.type('Show Error List');
    await win.waitForTimeout(1000);
    await win.keyboard.press('Enter');
    const el = await frameWith('table tbody tr.row');
    const codes = async () => el.locator('tbody tr.row td:nth-child(2)').allInnerTexts();
    const marked = () => tree.locator('.node-name.diagnostic-warning').count();
    // The build's problems arrive a moment after the build ends
    for (let i = 0; i < 60 && (await codes()).length < 2; i++) await win.waitForTimeout(500);

    check('two warnings are listed', (await codes()).length === 2, JSON.stringify(await codes()));
    check('the toolbar counts 2 Warnings', (await el.locator('.toolbar .toggle').allInnerTexts()).some(t => /2 Warnings/.test(t)));
    check('the tree marks the nodes with warnings', await marked() > 0, JSON.stringify(await tree.locator('.node-name').evaluateAll(l => l.slice(0, 12).map(e => `${e.textContent} ${e.className}`))));

    // Sort: a click on the header orders by it, a second click reverses
    await el.getByRole('button', { name: 'Sort by Code' }).click();
    const first = await codes();
    await el.getByRole('button', { name: 'Sort by Code' }).click();
    const second = await codes();
    check('sorting by Code twice reverses the order', first.length === 2 && first[0] === second[1] && first[1] === second[0], JSON.stringify({ first, second }));

    // Search
    await el.getByLabel('Search Error List').fill('unused');
    await win.waitForTimeout(500);
    check('search "unused" leaves CS0168', JSON.stringify(await codes()) === '["CS0168"]', JSON.stringify(await codes()));
    await el.getByLabel('Search Error List').fill('');

    // Column filters: the filter icon of Code, Project and File opens its list of values; unticking one hides its rows
    const filterButton = column => el.getByRole('button', { name: `Filter ${column}`, exact: true });
    const menu = el.locator('.menu[role=menu]');
    const closeMenu = async () => { await el.getByLabel('Search Error List').click(); await win.waitForTimeout(300); };
    for (const [column, value, left] of [['code', 'CS0168', ['CS8602']], ['file', 'Orders/Order.cs', ['CS8602']], ['project', undefined, []]]) {
        await filterButton(column).click();
        const values = (await menu.locator('label').allInnerTexts()).map(v => v.trim());
        check(`the filter of ${column} lists its values`, values[0] === '(Select all)' && values.length >= 2 && (!value || values.includes(value)), JSON.stringify(values));
        // Project: both warnings are in Shop.Core, unticking it hides both
        const untick = value ?? values[1];
        await menu.locator('label', { hasText: untick }).locator('input').uncheck();
        await win.waitForTimeout(300);
        check(`unticking ${untick} in the ${column} filter hides its rows`, JSON.stringify((await codes()).sort()) === JSON.stringify(left), JSON.stringify(await codes()));
        await closeMenu();
        check(`the ${column} filter icon shows it is active`, /codicon-filter-filled/.test(await filterButton(column).getAttribute('class') ?? '') && /\bactive\b/.test(await filterButton(column).getAttribute('class') ?? ''),
            await filterButton(column).getAttribute('class'));
        check(`the other filter icons are not active`, (await el.locator('button.filter.active').count()) === 1, String(await el.locator('button.filter.active').count()));
        await filterButton(column).click();
        await menu.locator('label', { hasText: '(Select all)' }).locator('input').check();
        await win.waitForTimeout(300);
        await closeMenu();
        check(`(Select all) in the ${column} filter brings both back`, (await codes()).length === 2, JSON.stringify(await codes()));
        check(`and the ${column} filter icon is no longer active`, !/active/.test(await filterButton(column).getAttribute('class') ?? ''), await filterButton(column).getAttribute('class'));
    }

    // Code link: the documentation, opened in the browser
    const link = await el.locator('tbody tr.row a', { hasText: 'CS0168' }).getAttribute('title');
    check('the code is linked to its documentation', /learn\.microsoft\.com.*cs0168/i.test(link ?? ''), String(link));
    await el.locator('tbody tr.row a', { hasText: 'CS0168' }).click();
    // VS Code asks before it opens a website that is not a trusted domain (in the page: window.dialogStyle custom)
    const ask = await modal(win, 5);
    if (ask) {
        check('VS Code asks to open the documentation\'s website', /learn\.microsoft\.com/.test(ask.text), ask.text);
        await ask.press('Open');
    }
    let opened = [];
    for (let i = 0; i < 20 && !opened.length; i++) { await win.waitForTimeout(500); opened = await openedUrls(); }
    check('a click on the code opens its documentation in the browser', opened.length === 1 && /learn\.microsoft\.com.*cs0168/i.test(opened[0]), JSON.stringify(opened));

    // Double-click opens the file at the line
    await el.locator('tbody tr.row', { hasText: 'CS0168' }).dblclick();
    await win.waitForTimeout(2500);
    // On a failure: what the row says (project, file) and which rows the tree marks, to tell a path problem from a click problem
    const rowText = await el.locator('tbody tr.row', { hasText: 'CS0168' }).innerText().then(t => t.replace(/\s+/g, ' '), () => '');
    // The diagnostic's full path (the file cell's tooltip) against the solution's path the tree knows (in its node id)
    const diagnosticPath = await el.locator('tbody tr.row', { hasText: 'CS0168' }).locator('td[title]').evaluateAll(cells => cells.map(c => c.title).find(t => /[\\/]/.test(t) && /\.cs$/.test(t)) ?? '').catch(() => '');
    const solutionPath = await tree.locator('.tree-node.solution').first().getAttribute('data-vscode-context').catch(() => null)
        .then(c => { try { return JSON.parse(Buffer.from(JSON.parse(c).nodeId, 'base64url').toString()).path; } catch { return `(no node id: ${c})`; } });
    console.log(`diagnostic path: ${diagnosticPath}\nsolution path:   ${solutionPath}`);
    check('double-click opens Order.cs', await win.locator('.tab[aria-label*="Order.cs"]').count() > 0, `${rowText} | tabs ${JSON.stringify(await win.locator('.tab').allInnerTexts())}`);
    check('at line 15', await win.locator('.statusbar').getByText(/Ln 15,/).count() > 0, await win.locator('.statusbar').innerText().then(t => t.replace(/\s+/g, ' ').slice(0, 200)));

    // The Warnings toggle empties the list and takes the markers off the tree
    await el.locator('.toolbar .toggle', { hasText: 'Warnings' }).click();
    await win.waitForTimeout(1500);
    check('Warnings off: the list is empty', (await codes()).length === 0, JSON.stringify(await codes()));
    check('Warnings off: the tree has no markers', await marked() === 0, String(await marked()));
    await el.locator('.toolbar .toggle', { hasText: 'Warnings' }).click();
    await win.waitForTimeout(1500);
    check('Warnings on again: both are back', (await codes()).length === 2 && await marked() > 0);
} finally { await app.close(); }
