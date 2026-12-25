// manual-testing.md, "Phase 2.5 (Error List table)": sort, search, code links, double-click to the line; the Warnings toggle also removes the
// markers from the Solution Explorer. The sample's build gives two warnings (CS0168 in Order.cs line 15, CS8602 in PriceCalculator.cs line 9).
// The column filters (the filter icon of Code, Project, File): each opens its list of values, unticking a value hides its rows and fills the
// icon, (Select all) brings them back. A click on a code opens its documentation in the browser: the URL is recorded in VS Code's main process
// (Electron's shell.openExternal replaced) instead of a browser starting, on every system.
// Test audit 1.6: the Project column; Enter on a selected row opens the file at the line; Problems of one node (docs/error-list.md): the hint on
// Orders' name says "1 warning", a click on it narrows the list to CS0168 with the chip Warnings in Orders (1.9, #93) and the toggles' count 1 Warning, the chip
// shows the whole solution again; an error from a build (CS0029): the toolbar's 1 Error, the panel tab's badge 1, the Errors toggle hides it
// and the badge, and brings it back.
// Issues #137 and #138 (1.8): the code is a link with its help page as href, reachable with Tab, Enter on it opens the page; a URL in a
// description (a #warning in Broken.cs) is a link; a right-click on a row shows the Error List's own menu (Copy, Show Error Help, Go To
// Location; no Cut or Paste), Copy and Ctrl+C put the row with the column names on the clipboard, Ctrl+C with selected text the text;
// Show Error Help opens the help page, Go To Location the file at the line.
// Issue #93 (1.9): the hint on Shop.Core (1 error, 3 warnings) has a link per severity; "3 warnings" narrows the list to its warnings with the
// chip "Warnings in Shop.Core" and leaves the toggles and the tree's markers alone; the name in the hint lists all four.
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, rowByName, runCommand, check, modal, contextMenuOn, appFramework, mouseOffTree, closeHint } from './lib.mjs';
import { recordOpenedUrls, openedUrls } from './lib-refactor.mjs';
import { checkEventually } from './expect.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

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
    const dll = join(ws.folder, `src/Shop.Web/bin/Debug/${tfm}/Shop.Web.dll`);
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
    const menu = el.locator('.menu[role=group]');
    const closeMenu = async () => { await el.getByLabel('Search Error List').click(); await menu.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {}); };
    for (const [column, value, left] of [['Code', 'CS0168', ['CS8602']], ['File', join('Orders', 'Order.cs'), ['CS8602']], ['Project', undefined, []]]) {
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
    // #138: a real link (Tab reaches it), its help page as href
    const href = await el.locator('tbody tr.row a', { hasText: 'CS0168' }).getAttribute('href', { timeout: 5000 }).catch(() => null);
    check('the code is a link with the help page as its href', /^https:\/\/learn\.microsoft\.com\/.*cs0168$/i.test(href ?? ''), String(href));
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
    check('the chip names Orders and its warnings (the link was "1 warning", #93)', (await chip.innerText({ timeout: 2000 }).catch(() => '')).trim() === 'Warnings in Orders', await chip.innerText({ timeout: 2000 }).catch(() => '(no chip)'));
    check('the toggles count the node: 1 Warning', (await toggles()).some(text => /^1 Warning$/.test(text)), JSON.stringify(await toggles()));
    await chip.click();
    check('a click on the chip shows the whole solution again', await waitFor(async () => (await codes()).length === 2 && await chip.count() === 0, 15), JSON.stringify(await codes()));

    // An error: the toolbar counts it, the panel's tab shows the number, the Errors toggle hides it
    // the #warning (CS1030) has a URL in its description (#138)
    writeFileSync(join(ws.folder, 'src/Shop.Core/Broken.cs'), '#warning see https://example.com/help\nnamespace Shop.Core;\n\npublic static class Broken\n{\n    public static int Value() => "not a number";\n}\n');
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
    check('Errors off: CS0029 is hidden, the warnings stay', await waitFor(async () => !(await codes()).includes('CS0029') && (await codes()).length === 3, 10), JSON.stringify(await codes()));
    // the tab is in the bar and has no number (not: the tab is missing)
    check('and the tab shows no number', await waitFor(async () => await tab.count() === 1 && !await badgeText(), 10), await panelTabs());
    await el.locator('.toolbar .toggle', { hasText: 'Error' }).click();
    check('Errors on again: CS0029 is back', await waitFor(async () => (await codes()).includes('CS0029'), 10), JSON.stringify(await codes()));

    // #93: Shop.Core has 1 error and 3 warnings: its hint has a link per severity, "3 warnings" narrows the list to its warnings
    // (chip "Warnings in Shop.Core"), the name in the hint to all four; the toggles stay as they are
    await tree.evaluate(css => { for (const style of document.querySelectorAll('style')) if (style.textContent === css) style.remove(); }, PASS_THROUGH);
    const shopCore = rowByName(tree, 'Shop.Core').locator('.node-name').first();
    const links = async () => (await tree.locator('.diagnostics-hint-link').allInnerTexts().catch(() => [])).map(text => text.trim());
    check('the hint on Shop.Core has a link per severity: "1 error", "3 warnings"', await waitFor(async () => {
        await shopCore.hover();
        return JSON.stringify(await links()) === '["1 error","3 warnings"]';
    }, 20), JSON.stringify(await links()));
    await tree.locator('.diagnostics-hint-link', { hasText: '3 warnings' }).click();
    const severities = async () => el.locator('tbody tr.row td:first-child .codicon').evaluateAll(icons => icons.map(icon => icon.getAttribute('aria-label')));
    check('"3 warnings" narrows the Error List to Shop.Core\'s three warnings, without CS0029',
        await waitFor(async () => { const listed = await codes(); return listed.length === 3 && !listed.includes('CS0029'); }, 15), JSON.stringify(await codes()));
    check('the chip says "Warnings in Shop.Core"', await waitFor(async () => (await chip.innerText({ timeout: 2000 }).catch(() => '')).trim() === 'Warnings in Shop.Core', 10),
        await chip.innerText({ timeout: 2000 }).catch(() => '(no chip)'));
    check('the toggles count the narrowed list: 0 Errors, 3 Warnings, and stay on', await waitFor(async () => {
        const counted = await toggles();
        return counted.includes('0 Errors') && counted.includes('3 Warnings');
    }, 10) && await el.locator('.toolbar .toggle', { hasText: 'Errors' }).getAttribute('aria-pressed') === 'true', `${JSON.stringify(await toggles())} ${JSON.stringify(await severities())}`);
    check('the tree keeps its markers (the toggles did not change)', await tree.locator('.node-name.diagnostic-error').count() > 0, String(await tree.locator('.node-name.diagnostic-error').count()));
    await mouseOffTree(win, tree);
    await closeHint(win, tree);
    const hintName = tree.locator('.diagnostics-hint-all');
    check('the hint names Shop.Core as a link to all of its problems', await waitFor(async () => {
        await shopCore.hover();
        return (await hintName.innerText({ timeout: 1000 }).catch(() => '')).trim() === 'Shop.Core';
    }, 20), await tree.locator('.diagnostics-hint').innerText({ timeout: 1000 }).catch(() => '(no hint)'));
    await hintName.click();
    check('the name lists all four of Shop.Core\'s problems, chip "Shop.Core"', await waitFor(async () => (await codes()).length === 4
        && (await chip.innerText({ timeout: 1000 }).catch(() => '')).trim() === 'Shop.Core', 15), JSON.stringify(await codes()));
    await tree.addStyleTag({ content: PASS_THROUGH });
    await chip.click();
    check('the chip shows the whole solution again', await waitFor(async () => await chip.count() === 0, 15), JSON.stringify(await codes()));

    // #137: the rows' own context menu (in the page: window.menuStyle custom)
    const rowOf = code => el.locator('tbody tr.row', { hasText: code });
    const clipboardText = () => app.evaluate(({ clipboard }) => clipboard.readText());
    const clearClipboard = () => app.evaluate(({ clipboard }) => clipboard.writeText('nothing yet'));
    const HEADER = 'Severity\tCode\tDescription\tProject\tFile\tLine';
    await rowOf('CS0168').locator('td:nth-child(6)').click({ button: 'right' });
    const shownMenu = win.locator('.context-view .monaco-menu:visible');
    await shownMenu.first().waitFor({ timeout: 8000 }).catch(() => {});
    const labels = (await shownMenu.last().locator('.action-label').allTextContents().catch(() => [])).map(label => label.trim()).filter(Boolean);
    check('a right-click on a row shows the Error List\'s menu: Copy, Show Error Help, Go To Location (no Cut, no Paste)',
        JSON.stringify(labels) === JSON.stringify(['Copy', 'Show Error Help', 'Go To Location']), JSON.stringify(labels));
    await win.keyboard.press('Escape');
    await win.waitForTimeout(300); // deliberate: the menu's closing animation, before the next right-click

    // Copy of the menu: the row with the column names, tab-separated, the file with its full path
    await clearClipboard();
    await contextMenuOn(win, rowOf('CS0168').locator('td:nth-child(6)'), ['Copy']);
    const rowCopied = text => {
        const [header, line] = text.split('\n');
        return header === HEADER && /^Warning\tCS0168\t[^\t]+\tShop\.Core\t[^\t]*Order\.cs\t15$/.test(line ?? '');
    };
    await checkEventually('Copy puts the row with the column names on the clipboard', clipboardText, rowCopied, { timeout: 10000 });

    // Ctrl+C on the focused row (VS Code runs the page's copy)
    await clearClipboard();
    await rowOf('CS8602').locator('td:nth-child(6)').click();
    await win.keyboard.press('Control+c');
    await checkEventually('Ctrl+C on a focused row copies it the same way', clipboardText,
        text => text.split('\n')[0] === HEADER && /^Warning\tCS8602\t/.test(text.split('\n')[1] ?? ''), { timeout: 10000 });

    // Ctrl+C with selected text: the text (better than Visual Studio)
    await clearClipboard();
    const selected = await rowOf('CS8602').locator('td:nth-child(3)').evaluate(cell => {
        const range = document.createRange();
        range.selectNodeContents(cell);
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        return getSelection().toString();
    });
    await win.keyboard.press('Control+c');
    await checkEventually('Ctrl+C with selected text copies the text', clipboardText, text => text === selected && selected.length > 0, { timeout: 10000 });
    await rowOf('CS8602').locator('td:nth-child(6)').click();

    // #202: the rows are one Tab stop (the row last focused); Home and End move the focus and the stop
    const rowStops = () => el.evaluate(() => [...document.querySelectorAll('tbody tr.row')].filter(r => r.tabIndex >= 0).map(r => r.getAttribute('data-row-id')));
    const focusedRow = () => el.evaluate(() => document.activeElement?.closest('tr.row')?.getAttribute('data-row-id') ?? null);
    const rowIds = await el.evaluate(() => [...document.querySelectorAll('tbody tr.row')].map(r => r.getAttribute('data-row-id')));
    const clickedId = await rowOf('CS8602').getAttribute('data-row-id', { timeout: 2000 });
    await checkEventually('the rows are one Tab stop: the clicked row', rowStops, ids => ids.length === 1 && ids[0] === clickedId);
    await win.keyboard.press('End');
    await checkEventually('End: the last row has the focus and the Tab stop', async () => ({ focus: await focusedRow(), stops: await rowStops() }),
        v => v.focus === rowIds.at(-1) && v.stops.length === 1 && v.stops[0] === v.focus);
    await win.keyboard.press('Home');
    await checkEventually('Home: the first row', focusedRow, id => id === rowIds[0]);
    await rowOf('CS8602').locator('td:nth-child(6)').click();

    // Show Error Help: the code's help page, in the browser
    const openedCount = (await openedUrls(app)).length;
    const pressOpen = async () => { const ask = await modal(win, 5); if (ask) await ask.press('Open'); };
    const openedSince = async () => (await openedUrls(app)).slice(openedCount);
    await contextMenuOn(win, rowOf('CS0168').locator('td:nth-child(6)'), ['Show Error Help']);
    await pressOpen();
    await checkEventually('Show Error Help opens the code\'s help page', openedSince, urls => urls.length === 1 && /learn\.microsoft\.com.*cs0168/i.test(urls[0]), { timeout: 10000 });

    // #138: Tab from the focused row reaches its code link, Enter on it opens the page (not the file)
    await rowOf('CS8602').locator('td:nth-child(6)').click();
    await win.keyboard.press('Tab');
    const focused = await el.evaluate(() => document.activeElement?.getAttribute('href') ?? document.activeElement?.tagName);
    check('Tab from a row reaches its code link', /learn\.microsoft\.com.*cs8602/i.test(focused ?? ''), String(focused));
    await win.keyboard.press('Enter');
    await pressOpen();
    await checkEventually('Enter on the code link opens its help page', openedSince, urls => urls.length === 2 && /cs8602/i.test(urls[1]), { timeout: 10000 });

    // #138: a URL in a description is a link
    const descriptionLink = rowOf('CS1030').locator('td:nth-child(3) a');
    const descriptionHref = await descriptionLink.getAttribute('href', { timeout: 5000 }).catch(() => null);
    check('the URL in the #warning\'s description is a link', descriptionHref === 'https://example.com/help',
        `${descriptionHref} | ${await rowOf('CS1030').innerText({ timeout: 2000 }).catch(() => '(no CS1030 row)')}`);
    if (descriptionHref) {
        await descriptionLink.click();
        await pressOpen();
        await checkEventually('a click on it opens it in the browser', openedSince, urls => urls.length === 3 && /^https:\/\/example\.com\/help\/?$/.test(urls[2]), { timeout: 10000 });
    }

    // Go To Location: the file at the line
    await contextMenuOn(win, rowOf('CS0029').locator('td:nth-child(6)'), ['Go To Location']);
    check('Go To Location opens Broken.cs', await waitFor(async () => await win.locator('.tab[aria-label*="Broken.cs"]').count() > 0, 15), JSON.stringify(await win.locator('.tab').allInnerTexts()));
    check('at line 6', await waitFor(async () => await win.locator('.statusbar').getByText(/Ln 6,/).count() > 0, 10), await win.locator('.statusbar').innerText().then(t => t.replace(/\s+/g, ' ').slice(0, 200)));
} finally { await app.close(); }
