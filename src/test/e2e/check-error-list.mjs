// manual-testing.md, "Phase 2.5 (Error List table)": sort, search, code links, double-click to the line; the Warnings toggle also removes the
// markers from the Solution Explorer. The sample's build gives two warnings (CS0168 in Order.cs line 15, CS8602 in PriceCalculator.cs line 9).
// The column filters (the filter icon of Code, Project, File): each opens its list of values, unticking a value hides its rows and fills the
// icon, (Select all) brings them back. A click on a code opens its documentation in the browser: the URL is recorded in VS Code's main process
// (Electron's shell.openExternal replaced) instead of a browser starting, on every system.
// Test audit 1.6: the Project column; Enter on a selected row opens the file at the line; Problems of one node (docs/error-list.md): the hint on
// Orders' name says "1 warning", a click on it narrows the list to CS0168 with the chip Orders and the toggles' count 1 Warning, the chip
// shows the whole solution again; an error from a build (CS0029): the toolbar's 1 Error, the panel tab's badge 1, the Errors toggle hides it
// and the badge, and brings it back.
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, rowByName, runCommand, check, modal } from './lib.mjs';
import { recordOpenedUrls, openedUrls } from './lib-refactor.mjs';
import { checkEventually } from './expect.mjs';

const ws = prepareWorkspace({});
const { app, win } = await launch(ws);
// Websites VS Code opens are recorded in its main process instead of starting a browser
await recordOpenedUrls(app);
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
    // runCommand waits for the palette and its row (typed at once, the text once went nowhere and the Error List never opened)
    await runCommand(win, 'Show Error List');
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
    await checkEventually('search "unused" leaves CS0168', codes, listed => JSON.stringify(listed) === '["CS0168"]');
    await el.getByLabel('Search Error List').fill('');

    // Column filters: the filter icon of Code, Project and File opens its list of values; unticking one hides its rows
    // (File is relative to the project, with the system's separator: Orders\Order.cs on Windows, as Visual Studio writes it)
    const filterButton = column => el.getByRole('button', { name: `Filter ${column}`, exact: true });
    const menu = el.locator('.menu[role=menu]');
    const closeMenu = async () => { await el.getByLabel('Search Error List').click(); await menu.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {}); };
    for (const [column, value, left] of [['code', 'CS0168', ['CS8602']], ['file', join('Orders', 'Order.cs'), ['CS8602']], ['project', undefined, []]]) {
        await filterButton(column).click();
        const values = (await menu.locator('label').allInnerTexts()).map(v => v.trim());
        check(`the filter of ${column} lists its values`, values[0] === '(Select all)' && values.length >= 2 && (!value || values.includes(value)), JSON.stringify(values));
        // Project: both warnings are in Shop.Core, unticking it hides both
        const untick = value ?? values[1];
        await menu.locator('label', { hasText: untick }).locator('input').uncheck();
        await checkEventually(`unticking ${untick} in the ${column} filter hides its rows`, codes, listed => JSON.stringify([...listed].sort()) === JSON.stringify(left));
        await closeMenu();
        check(`the ${column} filter icon shows it is active`, /codicon-filter-filled/.test(await filterButton(column).getAttribute('class') ?? '') && /\bactive\b/.test(await filterButton(column).getAttribute('class') ?? ''),
            await filterButton(column).getAttribute('class'));
        check(`the other filter icons are not active`, (await el.locator('button.filter.active').count()) === 1, String(await el.locator('button.filter.active').count()));
        await filterButton(column).click();
        await menu.locator('label', { hasText: '(Select all)' }).locator('input').check();
        await closeMenu();
        await checkEventually(`(Select all) in the ${column} filter brings both back`, codes, listed => listed.length === 2);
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
    for (let i = 0; i < 20 && !opened.length; i++) { await win.waitForTimeout(500); opened = await openedUrls(app); }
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
    await checkEventually('Warnings off: the list is empty', codes, listed => listed.length === 0);
    await checkEventually('Warnings off: the tree has no markers', marked, n => n === 0);
    await el.locator('.toolbar .toggle', { hasText: 'Warnings' }).click();
    await checkEventually('Warnings on again: both are back', async () => [(await codes()).length, await marked()], ([listed, markers]) => listed === 2 && markers > 0);

    const waitFor = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    const toggles = async () => (await el.locator('.toolbar .toggle').allInnerTexts()).map(text => text.replace(/\s+/g, ' ').trim());

    // The Project column names the project of the file
    const projects = await el.locator('tbody tr.row td:nth-child(4)').allInnerTexts();
    check('the Project column says Shop.Core for both', projects.length === 2 && projects.every(text => text.trim() === 'Shop.Core'), JSON.stringify(projects));

    // Enter on a selected row opens its file at the line, as a double-click does
    await el.locator('tbody tr.row', { hasText: 'CS8602' }).click();
    await win.keyboard.press('Enter');
    check('Enter on the CS8602 row opens PriceCalculator.cs', await waitFor(async () => await win.locator('.tab[aria-label*="PriceCalculator.cs"]').count() > 0, 15),
        JSON.stringify(await win.locator('.tab').allInnerTexts()));
    check('at line 9', await waitFor(async () => await win.locator('.statusbar').getByText(/Ln 9,/).count() > 0, 10), await win.locator('.statusbar').innerText().then(t => t.replace(/\s+/g, ' ').slice(0, 200)));

    // Problems of one node: the hint on a marked node's name narrows the list to that node, the chip shows the whole solution again
    await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
    // lib.mjs makes the hint let clicks through (so it does not cover rows other checks click): here the hint is what is clicked
    const PASS_THROUGH = '.diagnostics-hint { pointer-events: none !important; }';
    await tree.evaluate(css => { for (const style of document.querySelectorAll('style')) if (style.textContent === css) style.remove(); }, PASS_THROUGH);
    const orders = rowByName(tree, 'Orders').locator('.node-name').first();
    const hintLink = tree.locator('.diagnostics-hint-link');
    check('the hint on Orders says "1 warning"', await waitFor(async () => {
        await orders.hover();
        return /^1 warning$/.test((await hintLink.innerText({ timeout: 2000 }).catch(() => '')).trim());
    }, 20), await hintLink.innerText({ timeout: 2000 }).catch(() => '(no hint)'));
    await hintLink.click();
    await tree.addStyleTag({ content: PASS_THROUGH });
    const chip = el.locator('.toolbar .toggle.scope');
    check('a click on it narrows the Error List to Orders: CS0168 only', await waitFor(async () => JSON.stringify(await codes()) === '["CS0168"]', 15), JSON.stringify(await codes()));
    check('the chip names Orders', (await chip.innerText({ timeout: 2000 }).catch(() => '')).trim() === 'Orders', await chip.innerText({ timeout: 2000 }).catch(() => '(no chip)'));
    check('the toggles count the node: 1 Warning', (await toggles()).some(text => /^1 Warning$/.test(text)), JSON.stringify(await toggles()));
    await chip.click();
    check('a click on the chip shows the whole solution again', await waitFor(async () => (await codes()).length === 2 && await chip.count() === 0, 15), JSON.stringify(await codes()));

    // An error: the toolbar counts it, the panel's tab shows the number, the Errors toggle hides it
    writeFileSync(join(ws.folder, 'src/Shop.Core/Broken.cs'), 'namespace Shop.Core;\n\npublic static class Broken\n{\n    public static int Value() => "not a number";\n}\n');
    await win.locator('.part.editor').first().click();
    await win.keyboard.press('Control+Shift+b');
    check('after a build the error CS0029 is listed', await waitFor(async () => (await codes()).includes('CS0029'), 240), JSON.stringify(await codes()));
    check('the toolbar counts 1 Error', (await toggles()).some(text => /^1 Error$/.test(text)), JSON.stringify(await toggles()));
    // The build showed its terminal in the panel: the Error List again. On a narrow window (1024 px, CI's Windows runner) the panel's bar
    // has no room for the Error List's tab next to Problems, Output and Terminal: it sits in the bar's "..." (Additional Views), which
    // shows no badges; VS Code moves the shown view's tab into the bar, so the badge is read with the Error List shown, as a user sees it
    await runCommand(win, 'Show Error List');
    const tab = win.locator('.part.panel .composite-bar .action-item').filter({ has: win.locator('[aria-label^="Error List"]') });
    const badge = tab.locator('.badge-content');
    // every read in a polling loop gets a short timeout: without one, a missing element holds the loop until the check's budget ends
    const badgeText = async () => (await badge.innerText({ timeout: 500 }).catch(() => '')).trim();
    const panelTabs = async () => JSON.stringify(await win.locator('.part.panel .composite-bar .action-item').evaluateAll(items =>
        items.map(i => `${i.querySelector('.action-label')?.getAttribute('aria-label')}:${i.querySelector('.badge-content')?.textContent ?? ''}`)));
    check('the Error List\'s tab shows 1', await waitFor(async () => await badgeText() === '1', 15), await panelTabs());
    await el.locator('.toolbar .toggle', { hasText: 'Error' }).click();
    check('Errors off: CS0029 is hidden, the warnings stay', await waitFor(async () => !(await codes()).includes('CS0029') && (await codes()).length === 2, 10), JSON.stringify(await codes()));
    // the tab is in the bar and has no number (not: the tab is missing)
    check('and the tab shows no number', await waitFor(async () => await tab.count() === 1 && !await badgeText(), 10), await panelTabs());
    await el.locator('.toolbar .toggle', { hasText: 'Error' }).click();
    check('Errors on again: CS0029 is back', await waitFor(async () => (await codes()).includes('CS0029'), 10), JSON.stringify(await codes()));
} finally { await app.close(); }
