// Chapter 3, part b: the rest of the Error List (check-error-list.mjs, moved in nearly as it was: its assertions recorded with ctx.record).
// On chapter 3's Contoso, built with its two warnings (CS0168 in Order.cs line 15, CS8602 in PriceCalculator.cs line 9): the column
// filters, the code's link to its documentation, the Warnings toggle, Enter on a row, the problems of one node (the hint on a node's
// name and the chip); then a build with an error and a #warning with a URL (Broken.cs): the panel tab's badge, the Errors toggle, the
// rows' own context menu (#137), Tab stops (#202), the help pages and links (#138), Go To Location. Websites are recorded in VS Code's
// main process (Electron's shell.openExternal replaced) instead of a browser starting. The last step takes Broken.cs out and builds again.
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generatorsNotLoaded221 } from '../../lib/sdk.mjs';
import { fresh, json, recorded } from '../steps-lib.mjs';
import { build, codes, errorList, openedAt, openedUrls, recordOpenedUrls, statusBarText, statusText, toggles } from '../helpers/p3.mjs';

const BROKEN = 'src/Shop.Core/Broken.cs';
const BROKEN_TEXT = '#warning see https://example.com/help\nnamespace Shop.Core;\n\npublic static class Broken\n{\n    public static int Value() => "not a number";\n}\n';
const HEADER = 'Severity\tCode\tDescription\tProject\tFile\tLine';

/** The Error List shown (Show Error List) with at least `count` rows */
async function shownList(ctx, count = 2) {
    await ctx.L.runCommand(ctx.win, 'Show Error List');
    const list = await errorList(ctx, 30);
    if (!list) throw new Error('the Error List did not show');
    await ctx.waitFor(async () => (await codes(list)).length >= count, 60, 250);
    return list;
}
const marked = async ctx => (await ctx.tree()).locator('.node-name.diagnostic-warning').count().catch(() => 0);
const rowOf = (list, code) => list.locator('tbody tr.row', { hasText: code });
/**
 * #221: with a source-built .NET SDK 11 (some Linux distributions' packages), on a .NET 11 project the C# language server (on the .NET 10
 * runtime) cannot load .NET 11's source generators, so the editor adds CS8795 and CS9113 for Shop.Worker's [LoggerMessage] method to
 * the build's two warnings: the slugs that count the rows are a known issue there. Microsoft's SDK builds the generators so the server
 * loads them: there they count (lib/sdk.mjs generatorsNotLoaded221 reads the targeting pack's generators)
 */
const generatorsNotRun = (ctx, ...slugs) => {
    if (generatorsNotLoaded221(ctx.L.appFrameworkMajor())) for (const slug of slugs) ctx.knownIssue(slug, 221, 'the language server on .NET 10 does not run the source-built SDK 11\'s source generators (CS8795, CS9113 in Shop.Worker)');
};
/** VS Code's question before it opens a website that is not trusted (in the page: window.dialogStyle custom): Open */
const pressOpen = async ctx => { const ask = await ctx.L.modal(ctx.win, 5); if (ask) await ask.press('Open'); return ask; };
/**
 * What the page shows of context menus, for a row menu that came up empty (3.29 on Windows CI, run 51729166862: labels [] while the
 * Copy through the same menu worked): every `.context-view` and `.monaco-menu` (also in shadow roots) with its labels and HTML, and
 * where the focus is; "no menu element" when there is none
 */
const menuDom = ctx => ctx.win.evaluate(() => {
    const all = [];
    const walk = root => {
        for (const element of root.querySelectorAll('*')) {
            if (element.matches('.context-view, .monaco-menu')) all.push(element);
            if (element.shadowRoot) walk(element.shadowRoot);
        }
    };
    walk(document);
    const shown = element => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== 'hidden'; };
    const active = document.activeElement;
    const lines = [`focus: ${active ? `${active.tagName.toLowerCase()}.${String(active.className).replace(/\s+/g, '.')}` : '(none)'}; window focused: ${document.hasFocus()}`];
    if (!all.length) lines.push('no menu element');
    for (const element of all) {
        const labels = [...element.querySelectorAll('.action-label')].map(label => label.textContent.trim()).filter(Boolean);
        lines.push(`${element.className} shown=${shown(element)} labels=${JSON.stringify(labels)}`, element.outerHTML.slice(0, 6000));
    }
    return lines.join('\n');
}).catch(error => `(the page did not answer: ${String(error).split('\n')[0]})`);
/** Saves a screenshot and the menus' DOM next to the chain's failure screenshots (CHAIN_OUT; PW_SHOTS or the temp folder locally) */
async function saveMenuState(ctx, name) {
    const dir = process.env.CHAIN_OUT ?? ctx.L.shotsDir;
    mkdirSync(dir, { recursive: true });
    const dom = await menuDom(ctx);
    writeFileSync(join(dir, `${name}.txt`), dom);
    await ctx.win.screenshot({ path: join(dir, `${name}.png`), timeout: 15000 }).catch(() => {});
    return dom.split('\n')[0] + (dom.includes('\nno menu element') ? '; no menu element' : '');
}
const clipboardText = ctx => ctx.app.evaluate(({ clipboard }) => clipboard.readText());
const clearClipboard = ctx => ctx.app.evaluate(({ clipboard }) => clipboard.writeText('nothing yet'));

export default {
    id: 3, title: 'Building', from: 'checkpoint-2',
    steps: [
        {
            id: '3.23', title: 'The Error List\'s column filters (Code, File, Project): a value unticked hides its rows, (Select all) brings them back', budget: 150,
            tour: {
                do: 'In the Error List click the filter icon of **Code**, untick **CS0168**, close it; open it again and tick **(Select all)**; the same for **File** (Orders/Order.cs) and **Project** (Shop.Core).',
                expect: 'Each filter lists (Select all) and its values; unticking hides those rows and fills the icon (only that one); (Select all) brings both rows back and the icon is plain again.',
                doc: 'docs/error-list.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const el = await shownList(ctx);
                // (File is relative to the project, with the system's separator: Orders\Order.cs on Windows, as Visual Studio writes it)
                const filterButton = column => el.getByRole('button', { name: `Filter ${column}`, exact: true });
                const menu = el.locator('.menu[role=group]');
                const closeMenu = async () => { await el.getByLabel('Search Error List').click(); await menu.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {}); };
                generatorsNotRun(ctx, 'untick-hides-rows', 'select-all-brings-back');
                for (const [column, value, left] of [['Code', 'CS0168', ['CS8602']], ['File', join('Orders', 'Order.cs'), ['CS8602']], ['Project', undefined, []]]) {
                    await filterButton(column).click();
                    await menu.locator('label').first().waitFor({ timeout: 5000 }).catch(() => {});
                    const values = (await menu.locator('label').allInnerTexts()).map(v => v.trim());
                    ctx.record('filter-lists-values', values[0] === '(Select all)' && values.length >= 2 && (!value || values.includes(value)), `${column}: ${json(values)}`);
                    // Project: both warnings are in Shop.Core, unticking it hides both
                    const untick = value ?? values[1];
                    await menu.locator('label', { hasText: untick }).locator('input').uncheck();
                    const hidden = await ctx.waitFor(async () => json([...await codes(el)].sort()) === json(left), 10, 200);
                    ctx.record('untick-hides-rows', hidden, `${column} ${untick}: ${json(await codes(el))}`);
                    await closeMenu();
                    const cls = await filterButton(column).getAttribute('class') ?? '';
                    ctx.record('filter-icon-active', /codicon-filter-filled/.test(cls) && /\bactive\b/.test(cls), `${column}: ${cls}`);
                    const active = await el.locator('button.filter.active').count();
                    ctx.record('other-icons-not-active', active === 1, `${column}: ${active} active`);
                    await filterButton(column).click();
                    await menu.locator('label', { hasText: '(Select all)' }).locator('input').check();
                    await closeMenu();
                    ctx.record('select-all-brings-back', await ctx.waitFor(async () => (await codes(el)).length === 2, 10, 200), `${column}: ${json(await codes(el))}`);
                    const after = await filterButton(column).getAttribute('class') ?? '';
                    ctx.record('icon-no-longer-active', !/active/.test(after), `${column}: ${after}`);
                }
            },
            expect: recorded(['filter-lists-values', 'untick-hides-rows', 'filter-icon-active', 'other-icons-not-active', 'select-all-brings-back', 'icon-no-longer-active']),
        },
        {
            id: '3.24', title: 'The code CS0168 links to its documentation; a click opens it in the browser', budget: 90,
            tour: { do: 'Click the code **CS0168** in the Error List (answer **Open**).', expect: 'The code is a link to its page on learn.microsoft.com; the browser opens it.', doc: 'docs/error-list.md' },
            run: async ctx => {
                await recordOpenedUrls(ctx);
                const el = await shownList(ctx);
                const code = el.locator('tbody tr.row a', { hasText: 'CS0168' });
                const link = await code.getAttribute('title', { timeout: 5000 }).catch(() => null);
                ctx.record('code-linked', /learn\.microsoft\.com.*cs0168/i.test(link ?? ''), String(link));
                // #138: a real link (Tab reaches it), its help page as href
                const href = await code.getAttribute('href', { timeout: 5000 }).catch(() => null);
                ctx.record('code-href', /^https:\/\/learn\.microsoft\.com\/.*cs0168$/i.test(href ?? ''), String(href));
                const before = (await openedUrls(ctx)).length;
                await code.click();
                const ask = await ctx.L.modal(ctx.win, 5);
                // (VS Code asks only for a domain it does not trust yet: the check asserted the question only when it came)
                if (ask) ctx.record('asks-to-open', /learn\.microsoft\.com/.test(ask.text), ask.text);
                else ctx.notApplicable('asks-to-open', 'VS Code did not ask (a domain it trusts already)');
                if (ask) await ask.press('Open');
                let opened = [];
                await ctx.waitFor(async () => (opened = (await openedUrls(ctx)).slice(before)).length > 0, 10, 250);
                ctx.record('click-opens-docs', opened.length === 1 && /learn\.microsoft\.com.*cs0168/i.test(opened[0]), json(opened));
            },
            expect: recorded(['code-linked', 'code-href', 'asks-to-open', 'click-opens-docs']),
        },
        {
            id: '3.25', title: 'The Warnings toggle empties the list and takes the markers off the tree; on again, both are back', budget: 90,
            tour: { do: 'Click **Warnings** in the Error List\'s toolbar, then again.', expect: 'Off: the list is empty and the tree has no warning markers; on: both are back.', doc: 'docs/error-list.md' },
            run: async ctx => {
                const el = await shownList(ctx);
                await ctx.waitFor(async () => await marked(ctx) > 0, 30, 250);
                generatorsNotRun(ctx, 'warnings-off-empty', 'warnings-on-back');
                await el.locator('.toolbar .toggle', { hasText: 'Warnings' }).click();
                ctx.record('warnings-off-empty', await ctx.waitFor(async () => (await codes(el)).length === 0, 10, 200), json(await codes(el)));
                ctx.record('warnings-off-no-markers', await ctx.waitFor(async () => await marked(ctx) === 0, 10, 200), `${await marked(ctx)} marked`);
                await el.locator('.toolbar .toggle', { hasText: 'Warnings' }).click();
                const back = await ctx.waitFor(async () => (await codes(el)).length === 2 && await marked(ctx) > 0, 15, 200);
                ctx.record('warnings-on-back', back, `${json(await codes(el))}, ${await marked(ctx)} marked`);
            },
            expect: recorded(['warnings-off-empty', 'warnings-off-no-markers', 'warnings-on-back']),
        },
        {
            id: '3.26', title: 'Enter on a selected row opens its file at the line', budget: 60,
            tour: { do: 'Click the **CS8602** row, press **Enter**.', expect: 'PriceCalculator.cs opens at line 9.', doc: 'docs/error-list.md' },
            run: async ctx => {
                await fresh(ctx);
                const el = await shownList(ctx);
                await rowOf(el, 'CS8602').click();
                await ctx.win.keyboard.press('Enter');
                ctx.record('enter-opens-file', await ctx.waitFor(async () => await ctx.win.locator('.tab[aria-label*="PriceCalculator.cs"]').count() > 0, 15, 250), json(await ctx.L.editorTabs(ctx.win)));
                ctx.record('at-line-9', await openedAt(ctx, 'PriceCalculator.cs', 9, 10), await statusBarText(ctx));
            },
            expect: recorded(['enter-opens-file', 'at-line-9']),
        },
        {
            id: '3.27', title: 'Problems of one node: the hint on Orders narrows the Error List to it; the chip shows the whole solution again', budget: 90,
            tour: {
                do: 'Expand **Shop.Core**, point at **Orders** and click its hint **1 warning**; then click the chip **Warnings in Orders** in the Error List.',
                expect: 'The list shows only CS0168, the chip names Orders and its warnings (#93) and the toggles count 1 Warning; the chip\'s click shows both warnings again.',
                doc: 'docs/error-list.md',
            },
            run: async ctx => {
                const el = await shownList(ctx);
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Core']);
                // lib.mjs makes the hint let clicks through (so it does not cover rows other steps click): here the hint is what is clicked
                const PASS_THROUGH = '.diagnostics-hint { pointer-events: none !important; }';
                await tree.evaluate(css => { for (const style of document.querySelectorAll('style')) if (style.textContent === css) style.remove(); }, PASS_THROUGH);
                try {
                    const orders = ctx.L.rowByName(tree, 'Orders').locator('.node-name').first();
                    const hintLink = tree.locator('.diagnostics-hint-link');
                    const hint = await ctx.waitFor(async () => {
                        await orders.hover();
                        return /^1 warning$/.test((await hintLink.innerText({ timeout: 2000 }).catch(() => '')).trim());
                    }, 20, 250);
                    ctx.record('hint-says-1-warning', hint, await hintLink.innerText({ timeout: 2000 }).catch(() => '(no hint)'));
                    await hintLink.click();
                } finally {
                    await ctx.L.addStyle(tree, PASS_THROUGH, 'pw-hint-pass-through');
                }
                const chip = el.locator('.toolbar .toggle.scope');
                generatorsNotRun(ctx, 'chip-click-whole-solution');
                ctx.record('narrows-to-orders', await ctx.waitFor(async () => json(await codes(el)) === '["CS0168"]', 15, 250), json(await codes(el)));
                ctx.record('chip-names-orders', (await chip.innerText({ timeout: 2000 }).catch(() => '')).trim() === 'Warnings in Orders', await chip.innerText({ timeout: 2000 }).catch(() => '(no chip)'));
                ctx.record('toggles-count-node', (await toggles(el)).some(text => /^1 Warning$/.test(text)), json(await toggles(el)));
                await chip.click();
                ctx.record('chip-click-whole-solution', await ctx.waitFor(async () => (await codes(el)).length === 2 && await chip.count() === 0, 15, 250), json(await codes(el)));
                await ctx.L.mouseOffTree(ctx.win, tree);
            },
            expect: recorded(['hint-says-1-warning', 'narrows-to-orders', 'chip-names-orders', 'toggles-count-node', 'chip-click-whole-solution']),
        },
        {
            id: '3.28', title: 'A build with an error and a #warning: the Error List\'s tab shows 1; the Errors toggle hides the error and the number', budget: 420,
            tour: {
                do: 'Add Broken.cs (a #warning with a URL and a string returned as an int); press **Ctrl+Shift+B**; click **Errors** in the Error List\'s toolbar, then again.',
                expect: 'The Error List\'s tab in the panel shows 1; Errors off hides CS0029 (the three warnings stay) and the tab\'s number; on again, CS0029 is back.',
                doc: 'docs/error-list.md',
            },
            run: async ctx => {
                await fresh(ctx);
                writeFileSync(ctx.at(BROKEN), BROKEN_TEXT);
                if (!await build(ctx, async () => /error 1 warning 3$/.test(await statusText(ctx)), 300)) ctx.note(`the status bar item says ${await statusText(ctx)}`);
                // The build showed its terminal in the panel: the Error List again. On a narrow window the panel's bar has no room for the Error
                // List's tab next to Problems, Output and Terminal: it sits in the bar's "..." (Additional Views), which shows no badges; VS Code
                // moves the shown view's tab into the bar, so the badge is read with the Error List shown, as a user sees it
                const el = await shownList(ctx, 4);
                const win = ctx.win;
                const tab = win.locator('.part.panel .composite-bar .action-item').filter({ has: win.locator('[aria-label^="Error List"]') });
                const badge = tab.locator('.badge-content');
                const badgeText = async () => (await badge.innerText({ timeout: 500 }).catch(() => '')).trim();
                const panelTabs = async () => json(await win.locator('.part.panel .composite-bar .action-item').evaluateAll(items =>
                    items.map(i => `${i.querySelector('.action-label')?.getAttribute('aria-label')}:${i.querySelector('.badge-content')?.textContent ?? ''}`)));
                ctx.record('tab-shows-1', await ctx.waitFor(async () => await badgeText() === '1', 15, 250), await panelTabs());
                await el.locator('.toolbar .toggle', { hasText: 'Error' }).click();
                ctx.record('errors-off-hides', await ctx.waitFor(async () => !(await codes(el)).includes('CS0029') && (await codes(el)).length === 3, 10, 200), json(await codes(el)));
                // the tab is in the bar and has no number (not: the tab is missing)
                ctx.record('tab-no-number', await ctx.waitFor(async () => await tab.count() === 1 && !await badgeText(), 10, 200), await panelTabs());
                await el.locator('.toolbar .toggle', { hasText: 'Error' }).click();
                ctx.record('errors-on-back', await ctx.waitFor(async () => (await codes(el)).includes('CS0029'), 10, 200), json(await codes(el)));
            },
            expect: recorded(['tab-shows-1', 'errors-off-hides', 'tab-no-number', 'errors-on-back']),
        },
        {
            id: '3.61', title: 'A link per severity in the hint (#93): "3 warnings" on Shop.Core narrows the Error List to its warnings, its name to all four', budget: 120,
            tour: {
                do: 'Point at **Shop.Core** (1 error, 3 warnings) and click **3 warnings** in its hint; then point at it again and click its name in the hint; click the chip.',
                expect: 'The hint has a link per severity; "3 warnings" lists its three warnings with the chip "Warnings in Shop.Core" (the toggles stay on, the tree keeps its markers); the name lists all four with the chip "Shop.Core"; the chip shows the whole solution again.',
                doc: 'docs/error-list.md',
            },
            run: async ctx => {
                const el = await shownList(ctx, 4);
                const win = ctx.win;
                const tree = await ctx.tree();
                await ctx.L.expandPath(win, tree, ['Contoso', 'src']);
                const chip = el.locator('.toolbar .toggle.scope');
                const chipText = async () => (await chip.innerText({ timeout: 1000 }).catch(() => '')).trim();
                // lib.mjs makes the hint let clicks through (so it does not cover rows other steps click): here the hint is what is clicked
                const PASS_THROUGH = '.diagnostics-hint { pointer-events: none !important; }';
                await tree.evaluate(css => { for (const style of document.querySelectorAll('style')) if (style.textContent === css) style.remove(); }, PASS_THROUGH);
                try {
                    const shopCore = ctx.L.rowByName(tree, 'Shop.Core').locator('.node-name').first();
                    const links = async () => (await tree.locator('.diagnostics-hint-link').allInnerTexts().catch(() => [])).map(text => text.trim());
                    ctx.record('link-per-severity', await ctx.waitFor(async () => {
                        await shopCore.hover();
                        return json(await links()) === '["1 error","3 warnings"]';
                    }, 20, 250), json(await links()));
                    await tree.locator('.diagnostics-hint-link', { hasText: '3 warnings' }).click();
                    ctx.record('narrows-to-warnings', await ctx.waitFor(async () => { const listed = await codes(el); return listed.length === 3 && !listed.includes('CS0029'); }, 15, 250), json(await codes(el)));
                    ctx.record('chip-warnings-in-shop-core', await ctx.waitFor(async () => await chipText() === 'Warnings in Shop.Core', 10, 250), await chipText() || '(no chip)');
                    ctx.record('toggles-stay-on', await ctx.waitFor(async () => {
                        const counted = await toggles(el);
                        return counted.includes('0 Errors') && counted.includes('3 Warnings');
                    }, 10, 250) && await el.locator('.toolbar .toggle', { hasText: 'Errors' }).getAttribute('aria-pressed') === 'true', json(await toggles(el)));
                    ctx.record('tree-keeps-markers', await tree.locator('.node-name.diagnostic-error').count() > 0, String(await tree.locator('.node-name.diagnostic-error').count()));
                    await ctx.L.mouseOffTree(win, tree);
                    await ctx.L.closeHint(win, tree);
                    const hintName = tree.locator('.diagnostics-hint-all');
                    ctx.record('hint-names-shop-core', await ctx.waitFor(async () => {
                        await shopCore.hover();
                        return (await hintName.innerText({ timeout: 1000 }).catch(() => '')).trim() === 'Shop.Core';
                    }, 20, 250), await tree.locator('.diagnostics-hint').innerText({ timeout: 1000 }).catch(() => '(no hint)'));
                    await hintName.click();
                    ctx.record('name-lists-all-four', await ctx.waitFor(async () => (await codes(el)).length === 4 && await chipText() === 'Shop.Core', 15, 250), `${json(await codes(el))} ${await chipText()}`);
                } finally {
                    await ctx.L.addStyle(tree, PASS_THROUGH, 'pw-hint-pass-through');
                }
                await chip.click();
                ctx.record('chip-whole-solution', await ctx.waitFor(async () => await chip.count() === 0 && (await codes(el)).length === 4, 15, 250), json(await codes(el)));
                await ctx.L.mouseOffTree(win, tree);
            },
            expect: recorded(['link-per-severity', 'narrows-to-warnings', 'chip-warnings-in-shop-core', 'toggles-stay-on', 'tree-keeps-markers',
                'hint-names-shop-core', 'name-lists-all-four', 'chip-whole-solution']),
        },
        {
            id: '3.29', title: 'A row\'s own context menu (Copy, Show Error Help, Go To Location); Copy and Ctrl+C copy the row, Ctrl+C a selected text', budget: 90,
            tour: {
                do: 'Right-click the **CS0168** row; **Copy**; click the **CS8602** row and press **Ctrl+C**; select its description and press **Ctrl+C**.',
                expect: 'The menu: Copy, Show Error Help, Go To Location (no Cut or Paste); Copy and Ctrl+C put the row with the column names on the clipboard; with text selected, Ctrl+C copies the text.',
                doc: 'docs/error-list.md',
            },
            run: async ctx => {
                const el = await shownList(ctx, 4);
                const win = ctx.win;
                // openContextMenu right-clicks again when no menu showed: on Windows CI the first right-click on the row opened none (run
                // 51719489300: the labels were [], while the Copy below, through the same helper, worked); then until its items are drawn
                const shownMenu = win.locator('.context-view .monaco-menu:visible');
                const menuItems = async () => (await shownMenu.last().locator('.action-label').allTextContents().catch(() => [])).map(label => label.trim()).filter(Boolean);
                // Windows CI (run 51729166862) still read [] after that: the step took 10 s, so a menu showed (openContextMenu returned)
                // but had no labels for 5 s. Each empty try saves a screenshot and the menus' DOM (rowmenu-3.29-<try>.png/.txt in the
                // run's artifact) and is noted; the menu is opened again, once more (the note tells a menu that closed at once, say
                // when the focus came late into the list, from one that never fills)
                const row = rowOf(el, 'CS0168').locator('td:nth-child(6)');
                let labels = [];
                const tries = [];
                for (let attempt = 1; attempt <= 2 && !labels.length; attempt++) {
                    if (attempt > 1) {
                        await win.keyboard.press('Escape');
                        await shownMenu.first().waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
                    }
                    const opened = await ctx.L.openContextMenu(win, row).then(() => 'opened', error => `not opened (${String(error).split('\n')[0]})`);
                    await ctx.waitFor(async () => (await menuItems()).length > 0, 5, 200);
                    labels = await menuItems();
                    if (!labels.length) tries.push(`try ${attempt}: ${opened}, ${await shownMenu.count()} shown, ${await saveMenuState(ctx, `rowmenu-3.29-${attempt}`)}`);
                }
                if (tries.length) ctx.note(`row menu empty: ${tries.join(' | ')}`);
                ctx.record('row-menu', json(labels) === json(['Copy', 'Show Error Help', 'Go To Location']), `${json(labels)}${tries.length ? ` after ${tries.join(' | ')}` : ''}`);
                await win.keyboard.press('Escape');
                await shownMenu.first().waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
                // Copy of the menu: the row with the column names, tab-separated, the file with its full path
                await clearClipboard(ctx);
                await ctx.L.contextMenuOn(win, rowOf(el, 'CS0168').locator('td:nth-child(6)'), ['Copy']);
                const rowCopied = text => {
                    const [header, line] = text.split('\n');
                    return header === HEADER && /^Warning\tCS0168\t[^\t]+\tShop\.Core\t[^\t]*Order\.cs\t15$/.test(line ?? '');
                };
                ctx.record('copy-row', await ctx.waitFor(async () => rowCopied(await clipboardText(ctx)), 10, 250), json(await clipboardText(ctx)));
                // Ctrl+C on the focused row (VS Code runs the page's copy)
                await clearClipboard(ctx);
                await rowOf(el, 'CS8602').locator('td:nth-child(6)').click();
                await win.keyboard.press('Control+c');
                const focusedCopied = text => text.split('\n')[0] === HEADER && /^Warning\tCS8602\t/.test(text.split('\n')[1] ?? '');
                ctx.record('ctrl-c-row', await ctx.waitFor(async () => focusedCopied(await clipboardText(ctx)), 10, 250), json(await clipboardText(ctx)));
                // Ctrl+C with selected text: the text (better than Visual Studio)
                await clearClipboard(ctx);
                const selected = await rowOf(el, 'CS8602').locator('td:nth-child(3)').evaluate(cell => {
                    const range = document.createRange();
                    range.selectNodeContents(cell);
                    getSelection().removeAllRanges();
                    getSelection().addRange(range);
                    return getSelection().toString();
                });
                await win.keyboard.press('Control+c');
                ctx.record('ctrl-c-text', await ctx.waitFor(async () => selected.length > 0 && await clipboardText(ctx) === selected, 10, 250), `${json(selected)} | ${json(await clipboardText(ctx))}`);
                await rowOf(el, 'CS8602').locator('td:nth-child(6)').click();
            },
            expect: recorded(['row-menu', 'copy-row', 'ctrl-c-row', 'ctrl-c-text']),
        },
        {
            id: '3.30', title: 'The rows are one Tab stop: the clicked row; End and Home move the focus and the stop', budget: 60,
            tour: { do: 'Click the **CS8602** row; press **End**, then **Home**.', expect: 'Only the clicked row is a Tab stop; End focuses the last row (and makes it the stop), Home the first.', doc: 'docs/error-list.md' },
            run: async ctx => {
                const el = await shownList(ctx, 4);
                await rowOf(el, 'CS8602').locator('td:nth-child(6)').click();
                const rowStops = () => el.evaluate(() => [...document.querySelectorAll('tbody tr.row')].filter(r => r.tabIndex >= 0).map(r => r.getAttribute('data-row-id')));
                const focusedRow = () => el.evaluate(() => document.activeElement?.closest('tr.row')?.getAttribute('data-row-id') ?? null);
                const rowIds = await el.evaluate(() => [...document.querySelectorAll('tbody tr.row')].map(r => r.getAttribute('data-row-id')));
                const clickedId = await rowOf(el, 'CS8602').getAttribute('data-row-id', { timeout: 2000 });
                ctx.record('one-tab-stop', await ctx.waitFor(async () => { const ids = await rowStops(); return ids.length === 1 && ids[0] === clickedId; }, 10, 200), json(await rowStops()));
                await ctx.win.keyboard.press('End');
                ctx.record('end-last-row', await ctx.waitFor(async () => { const focus = await focusedRow(); const stops = await rowStops(); return focus === rowIds.at(-1) && stops.length === 1 && stops[0] === focus; }, 10, 200),
                    json({ focus: await focusedRow(), stops: await rowStops(), last: rowIds.at(-1) }));
                await ctx.win.keyboard.press('Home');
                ctx.record('home-first-row', await ctx.waitFor(async () => await focusedRow() === rowIds[0], 10, 200), json({ focus: await focusedRow(), first: rowIds[0] }));
            },
            expect: recorded(['one-tab-stop', 'end-last-row', 'home-first-row']),
        },
        {
            id: '3.31', title: 'Show Error Help and the code link (Tab, Enter) open the help pages; a URL in a description is a link', budget: 90,
            tour: {
                do: 'Right-click **CS0168** > **Show Error Help**; click the **CS8602** row, press **Tab** and **Enter**; click the URL in the #warning\'s description.',
                expect: 'Each opens its page in the browser: CS0168\'s, CS8602\'s, https://example.com/help.',
                doc: 'docs/error-list.md',
            },
            run: async ctx => {
                await recordOpenedUrls(ctx);
                const el = await shownList(ctx, 4);
                const before = (await openedUrls(ctx)).length;
                const openedSince = async () => (await openedUrls(ctx)).slice(before);
                const waitOpened = async (count, test) => { let urls = []; const ok = await ctx.waitFor(async () => test(urls = await openedSince()), 10, 250); return { ok: ok && urls.length === count, urls }; };
                await ctx.L.contextMenuOn(ctx.win, rowOf(el, 'CS0168').locator('td:nth-child(6)'), ['Show Error Help']);
                await pressOpen(ctx);
                let got = await waitOpened(1, urls => urls.length >= 1 && /learn\.microsoft\.com.*cs0168/i.test(urls[0]));
                ctx.record('show-error-help', got.ok, json(got.urls));
                // #138: Tab from the focused row reaches its code link, Enter on it opens the page (not the file)
                await rowOf(el, 'CS8602').locator('td:nth-child(6)').click();
                await ctx.win.keyboard.press('Tab');
                const focused = await el.evaluate(() => document.activeElement?.getAttribute('href') ?? document.activeElement?.tagName);
                ctx.record('tab-reaches-link', /learn\.microsoft\.com.*cs8602/i.test(focused ?? ''), String(focused));
                await ctx.win.keyboard.press('Enter');
                await pressOpen(ctx);
                got = await waitOpened(2, urls => urls.length >= 2 && /cs8602/i.test(urls[1]));
                ctx.record('enter-on-link', got.ok, json(got.urls));
                // #138: a URL in a description is a link
                const descriptionLink = rowOf(el, 'CS1030').locator('td:nth-child(3) a');
                const descriptionHref = await descriptionLink.getAttribute('href', { timeout: 5000 }).catch(() => null);
                ctx.record('description-link', descriptionHref === 'https://example.com/help',
                    `${descriptionHref} | ${await rowOf(el, 'CS1030').innerText({ timeout: 2000 }).catch(() => '(no CS1030 row)')}`);
                if (descriptionHref) {
                    await descriptionLink.click();
                    await pressOpen(ctx);
                    got = await waitOpened(3, urls => urls.length >= 3 && /^https:\/\/example\.com\/help\/?$/.test(urls[2]));
                    ctx.record('description-link-opens', got.ok, json(got.urls));
                } else ctx.record('description-link-opens', false, 'no link to click');
            },
            expect: recorded(['show-error-help', 'tab-reaches-link', 'enter-on-link', 'description-link', 'description-link-opens']),
        },
        {
            id: '3.32', title: 'Go To Location opens the file at the line', budget: 60,
            tour: { do: 'Right-click the **CS0029** row > **Go To Location**.', expect: 'Broken.cs opens at line 6.', doc: 'docs/error-list.md' },
            run: async ctx => {
                const el = await shownList(ctx, 4);
                await ctx.L.contextMenuOn(ctx.win, rowOf(el, 'CS0029').locator('td:nth-child(6)'), ['Go To Location']);
                ctx.record('go-to-location', await ctx.waitFor(async () => await ctx.win.locator('.tab[aria-label*="Broken.cs"]').count() > 0, 15, 250), json(await ctx.L.editorTabs(ctx.win)));
                ctx.record('at-line-6', await openedAt(ctx, 'Broken.cs', 6, 10), await statusBarText(ctx));
            },
            expect: recorded(['go-to-location', 'at-line-6']),
        },
        {
            id: '3.33', title: 'Clean-up: Broken.cs gone, built again (0 errors, 2 warnings)', budget: 360, cleanup: '3.23',
            tour: { do: '(the sample as it was: Broken.cs deleted, **Ctrl+Shift+B**)', expect: 'The status bar item says 0 errors and 2 warnings.' },
            run: async ctx => {
                await fresh(ctx);
                rmSync(ctx.at(BROKEN), { force: true });
                await build(ctx, async () => await statusText(ctx) === 'error 0 warning 2', 300);
            },
            expect: [{ id: '3.33/sample-again', check: async ctx => ({ ok: !existsSync(ctx.at(BROKEN)) && await statusText(ctx) === 'error 0 warning 2', detail: await statusText(ctx) }) }],
        },
    ],
};
