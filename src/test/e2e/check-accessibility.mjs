// Accessibility of the webviews (#94, docs/accessibility.md), in the real VS Code on a copy of the sample:
// - axe-core (lib/axe.mjs; WCAG 2.x A/AA and axe's best practices) in every view: the Solution Explorer, the Error List, the NuGet
//   manager, the wizards (Add New Item, Add New Project, Add New Scaffolded Item), Project and File Properties, Configuration Manager,
//   Configure Startup Projects, Options, Exception Settings, Publish, the OpenAPI form and the Entity Framework form; what axe finds
//   fails the check unless it is in ACCEPTED below with its reason.
// - Keyboard only: Tab goes through each form without a trap, and every control it reaches shows where the focus is; the tree's keys
//   (arrows, Home/End, type-to-find) as VS Code's tree, with the focused row as the tree's active descendant; a dropdown opens with
//   Enter, its highlighted option is its active descendant, Escape closes it and leaves the focus on it.
// - One Tab stop per list (#202): Exception Settings' tree, the Error List's rows, the NuGet manager's tabs and package list, the wizards'
//   template lists each have one stop (the view a handful in all, not one per exception), and their arrow keys move inside (LIST_KEYS).
// - High Contrast Dark and Light: the tree's focus (solid) and selection (dotted) are outlines in the theme's contrast colour (the themes
//   have no selection background), buttons have borders, and axe again; forced colours (Windows' contrast themes, emulated where the
//   webview's frame gets it): the selection keeps an outline.
// PW_A11Y_DUMP=1 prints every finding with its elements; PW_A11Y_OUT=<file> writes them as JSON.
import { writeFileSync } from 'node:fs';
import {
    prepareWorkspace, prepareFixture, launch, openSolutionExplorer, openNuGetManager, findFrame, contextMenu, isolateHome, check, part, runCommand,
    pickQuick, expandPath, settle, screenshotFailure, rowByName, closeHint, runAxe,
} from './lib.mjs';
import { checkEventually } from './expect.mjs';

const dump = !!process.env.PW_A11Y_DUMP;
const out = process.env.PW_A11Y_OUT;
const report = {};

/** Accepted findings: view ('*' for all) -> rule -> why it stays */
const ACCEPTED = {
    '*': {
        // A webview is a part of VS Code's window (a view in the side bar or panel, an editor tab), not a page: VS Code names it by its
        // view or tab title, and its own views have no level-one heading either
        'page-has-heading-one': 'a view or editor tab of VS Code, named by its title (VS Code\'s own views have no h1)',
        // WCAG 2.2's 24 px targets: the toolbar's buttons are VS Code's action-bar size (22 px, as every view toolbar of VS Code), and
        // native checkboxes keep the size the browser gives them (WCAG's exception for user agent controls)
        'target-size': 'VS Code\'s own density (22 px action buttons and rows); native checkboxes are exempt as user agent controls',
    },
    'Options': {
        // The Options page tree is nested (an item holds its sub-items): axe counts the sub-items' text as the item's visible text
        'label-content-name-mismatch': 'a nested tree item is named by its own row; axe counts its sub-items\' rows as its visible text',
    },
};

async function audit(view, frame) {
    const violations = await runAxe(frame);
    report[view] = violations;
    const accepted = { ...ACCEPTED['*'], ...(ACCEPTED[view.replace(/ \(.*\)$/, '')] ?? {}) };
    for (const v of violations) {
        const ok = !!accepted[v.rule];
        console.log(`${ok ? 'ACCEPTED' : 'AXE'}  ${view}: ${v.rule} (${v.impact}) ${v.help} - ${v.nodes.length} element(s)${ok ? `: ${accepted[v.rule]}` : ''}`);
        if (dump || !ok) for (const n of v.nodes.slice(0, dump ? 20 : 3)) console.log(`        ${n.target}  ${n.html}\n          ${n.summary}`);
    }
    const open = violations.filter(v => !accepted[v.rule]);
    check(`${view}: no axe violations (outside the accepted ones)`, open.length === 0, open.map(v => `${v.rule} (${v.impact}, ${v.nodes.length})`).join(', '));
}

/** In the page: the elements Tab reaches (in document order: no view sets a positive tabindex). A group of radio buttons is one stop
 *  (its checked one; the arrow keys move inside it), as the browser has it */
const TABBABLE = `[...document.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')]
    .filter(e => e.tabIndex >= 0 && !e.disabled && !e.closest('[inert]') && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden')
    .filter(e => !(e.type === 'radio' && !e.checked && e.name && document.querySelector('input[type=radio][name="' + e.name + '"]:checked')))`;

/**
 * Tab through the frame from its first control (at most `limit` presses): each control the focus lands on must show it (an outline, a
 * box shadow, or for our checkboxes the outline of the box drawn over the invisible input), and the focus must move on each press (no trap).
 */
async function tabWalk(win, frame, view, limit = 40) {
    const total = await frame.evaluate(`${TABBABLE}.length`);
    if (!total) { check(`${view}: Tab reaches its controls`, false, 'no control to tab to'); return; }
    // The focus into the page (the webview's frame) at its start, then Tab
    await frame.evaluate(() => { document.body.tabIndex = -1; document.body.focus(); });
    await frame.locator('body').focus();
    const seen = [];
    const unmarked = [];
    let stuck = 0;
    for (let i = 0; i < Math.min(total, limit); i++) {
        await win.keyboard.press('Tab');
        const now = await frame.evaluate(() => {
            const el = document.activeElement;
            if (!el || el === document.body || !document.hasFocus()) return undefined;
            const shows = e => {
                const cs = getComputedStyle(e);
                const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 && !/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(cs.outlineColor);
                return outline || (cs.boxShadow !== 'none' && cs.boxShadow !== '');
            };
            const box = el.matches('input[type=checkbox]') && el.nextElementSibling;
            // a text box or dropdown whose frame (its own border, or its wrapper's) takes the focus colour, as vscrui's do
            const probe = document.createElement('span');
            probe.style.color = 'var(--vscode-focusBorder)';
            document.body.append(probe);
            const focusColor = getComputedStyle(probe).color;
            probe.remove();
            const framed = e => !!e && (() => { const cs = getComputedStyle(e); return cs.borderTopStyle !== 'none' && parseFloat(cs.borderTopWidth) > 0 && cs.borderTopColor === focusColor; })();
            const name = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.id || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 50);
            const key = `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} "${name}"`;
            // a mark of its own, to tell two controls of the same name apart
            if (!el.dataset.a11yWalk) el.dataset.a11yWalk = String(Math.random());
            return { key, id: el.dataset.a11yWalk, visible: shows(el) || (!!box && shows(box)) || framed(el) || framed(el.parentElement) || framed(el.parentElement?.parentElement) };
        });
        if (!now) break; // the focus left the page after its last control
        if (seen.length && seen.at(-1).id === now.id) { stuck++; if (stuck > 1) break; continue; }
        seen.push(now);
        if (!now.visible) unmarked.push(now.key);
    }
    const distinct = new Set(seen.map(s => s.id)).size;
    // what was not reached (within the presses), to tell a control Tab skips from the last press leaving the page
    const missed = total > limit ? [] : await frame.evaluate(`${TABBABLE}.filter(e => !e.dataset.a11yWalk).map(e => e.outerHTML.slice(0, 120))`);
    console.log(`TAB   ${view}: ${distinct} of ${total} controls reached${total > limit ? ` (the first ${limit} presses)` : ''}${missed.length ? `; not reached: ${missed.join(' | ')}` : ''}`);
    check(`${view}: Tab moves through its controls (no trap)`, stuck <= 1 && distinct >= Math.min(total, limit),
        `reached ${distinct} of ${Math.min(total, limit)}: ${seen.map(s => s.key).join(' | ').slice(0, 400)}`);
    check(`${view}: every control Tab reaches shows the focus`, unmarked.length === 0, [...new Set(unmarked)].join(', ').slice(0, 400));
}

/** A dropdown (the shared Select, a combobox) by keyboard: Enter opens its list, Down highlights an option that is its active
 *  descendant, Escape closes the list and keeps the focus on it */
async function dropdownKeys(win, frame, view) {
    const box = frame.getByRole('combobox').first();
    // a click puts the window's focus into the page (after the Tab walk it may have left it) and opens the list; Escape closes it
    await box.click();
    await win.keyboard.press('Escape');
    await checkEventually(`${view}: (the dropdown closed again)`, () => box.getAttribute('aria-expanded', { timeout: 1000 }), expanded => expanded === 'false');
    await win.keyboard.press('Enter');
    const listOf = () => box.getAttribute('aria-controls', { timeout: 1000 }).then(id => id ? frame.locator(`[id="${id}"][role=listbox]`).count() : 0);
    await checkEventually(`${view}: Enter opens the dropdown's list`, listOf, n => n === 1);
    await win.keyboard.press('ArrowDown');
    await checkEventually(`${view}: the highlighted option is the dropdown's active descendant`,
        async () => { const id = await box.getAttribute('aria-activedescendant', { timeout: 1000 }); return id ? frame.locator(`[id="${id}"][role=option]`).count() : 0; }, n => n === 1);
    await win.keyboard.press('Escape');
    await checkEventually(`${view}: Escape closes it`, () => box.getAttribute('aria-expanded', { timeout: 1000 }), expanded => expanded === 'false');
    check(`${view}: the focus stays on the dropdown`, await box.evaluate(e => e === document.activeElement));
}

/** The focused element in the frame: { role, level, expanded, selected, text } */
const focusedIn = frame => frame.evaluate(() => {
    const e = document.activeElement;
    return e && e !== document.body ? {
        role: e.getAttribute('role') ?? e.tagName.toLowerCase(), level: e.getAttribute('aria-level'), expanded: e.getAttribute('aria-expanded'),
        selected: e.getAttribute('aria-selected'), text: (e.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 80),
    } : undefined;
});
/** How many elements of `selector` Tab reaches */
const stopsOf = (frame, selector) => frame.evaluate(`${TABBABLE}.filter(e => e.matches(${JSON.stringify(selector)})).length`);

/**
 * One Tab stop per list and its keys (#202), per view: at most `max` Tab stops in the whole view, the list's stops, and its keys. The
 * window's focus must be in the frame (a click on the list puts it there).
 */
const LIST_KEYS = {
    'Exception Settings': {
        max: 12,
        async keys(win, frame, view) {
            check(`${view}: the tree is one Tab stop (not one per exception and checkbox)`, await stopsOf(frame, 'table.exceptions tr, table.exceptions input, table.exceptions button') === 1);
            await frame.locator('table.exceptions tr.root strong').click();
            const focused = () => focusedIn(frame);
            await checkEventually(`${view}: a click on the category row focuses it`, focused, f => f?.level === '1' && f.expanded === 'true', { detail: JSON.stringify });
            await win.keyboard.press('ArrowRight');
            await checkEventually(`${view}: Right on the open category: its first exception`, focused, f => f?.level === '2' && f.selected === 'true', { detail: JSON.stringify });
            const first = (await focused()).text;
            await win.keyboard.press('ArrowDown');
            await checkEventually(`${view}: Down: the next exception, selected`, focused, f => f?.level === '2' && f.text !== first && f.selected === 'true', { detail: JSON.stringify });
            check(`${view}: still one Tab stop after moving`, await stopsOf(frame, 'table.exceptions tr, table.exceptions input') === 1);
            await win.keyboard.press('End');
            const last = await frame.locator('table.exceptions tbody tr').last().evaluate(e => (e.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 80));
            await checkEventually(`${view}: End: the last exception`, focused, f => f?.text === last, { detail: JSON.stringify });
            await win.keyboard.press('ArrowLeft');
            await checkEventually(`${view}: Left on an exception: the category`, focused, f => f?.level === '1', { detail: JSON.stringify });
            await win.keyboard.press('ArrowLeft');
            await checkEventually(`${view}: Left on the open category closes it`, focused, f => f?.level === '1' && f.expanded === 'false', { detail: JSON.stringify });
            await win.keyboard.press('ArrowRight');
            await checkEventually(`${view}: Right opens it again`, focused, f => f?.level === '1' && f.expanded === 'true', { detail: JSON.stringify });
        },
    },
    'Error List': {
        max: 20,
        async keys(win, frame, view) {
            const rows = await frame.locator('tbody tr.row').count();
            check(`${view}: the rows are one Tab stop`, await stopsOf(frame, 'tbody tr.row') === Math.min(rows, 1), `${rows} rows`);
            if (rows < 2) { console.log(`NOTE  ${view}: ${rows} row(s), the arrow keys are covered by the unit tests`); return; }
            await frame.locator('tbody tr.row').first().click();
            const id = () => frame.evaluate(() => document.activeElement?.closest('tr.row')?.getAttribute('data-row-id') ?? null);
            const firstId = await frame.locator('tbody tr.row').first().getAttribute('data-row-id');
            await win.keyboard.press('ArrowDown');
            await checkEventually(`${view}: Down: the next row`, id, value => !!value && value !== firstId);
            check(`${view}: still one row Tab stop`, await stopsOf(frame, 'tbody tr.row') === 1);
            await win.keyboard.press('Home');
            await checkEventually(`${view}: Home: the first row`, id, value => value === firstId);
        },
    },
    'NuGet Package Manager': {
        max: 25,
        async keys(win, frame, view) {
            check(`${view}: the tabs are one Tab stop`, await stopsOf(frame, '[role=tab]') === 1);
            check(`${view}: the package list is one Tab stop (its rows and checkboxes are not stops)`, await stopsOf(frame, '[role=option], [role=option] input') === 0);
            const selectedTab = () => frame.locator('[role=tab][aria-selected=true]').first().innerText({ timeout: 1000 }).then(t => t.trim());
            const start = await selectedTab();
            await frame.locator('[role=tab][aria-selected=true]').first().click();
            await win.keyboard.press('ArrowRight');
            const focused = () => focusedIn(frame);
            await checkEventually(`${view}: Right opens the next tab and focuses it`, async () => ({ tab: await selectedTab(), focus: await focused() }),
                v => v.tab !== start && v.focus?.role === 'tab' && v.focus.text === v.tab, { detail: JSON.stringify });
            await win.keyboard.press('ArrowLeft');
            await checkEventually(`${view}: Left goes back`, selectedTab, tab => tab === start);
            check(`${view}: still one tab Tab stop`, await stopsOf(frame, '[role=tab]') === 1);
        },
    },
    'Add New Item': {
        max: 20,
        async keys(win, frame, view) {
            check(`${view}: the template list is one Tab stop`, await stopsOf(frame, '[role=listbox] [role=option]') === 1);
            const options = frame.locator('[role=listbox] [role=option]');
            await options.first().click();
            await win.keyboard.press('ArrowDown');
            const second = (await options.nth(1).innerText()).trim();
            await checkEventually(`${view}: Down selects the next template and focuses it`, () => focusedIn(frame),
                f => f?.role === 'option' && f.selected === 'true' && f.text === second.replace(/\s+/g, ' ').slice(0, 80), { detail: JSON.stringify });
            check(`${view}: still one Tab stop`, await stopsOf(frame, '[role=listbox] [role=option]') === 1);
        },
    },
};

/** A row's outline: { style, color, width } */
const outlineOf = (tree, name) => rowByName(tree, name).evaluate(e => { const cs = getComputedStyle(e); return { style: cs.outlineStyle, color: cs.outlineColor, width: cs.outlineWidth }; });
const shown = o => o.style !== 'none' && parseFloat(o.width) > 0 && !/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(o.color);
/** Waits for an element of the view (its data is there), up to 60 s */
const ready = async (frame, selector) => { await frame.locator(selector).first().waitFor({ state: 'attached', timeout: 60000 }); };

const ws = prepareWorkspace({});
isolateHome(ws);
const { app, win } = await launch(ws);
win.setDefaultTimeout(30000);
const closeAll = () => runCommand(win, 'View: Close All Editors');
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    await closeHint(win, tree);

    await part('Solution Explorer', async () => {
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web']);
        await settle(win, tree);
        await audit('Solution Explorer', tree);
    });

    await part('Solution Explorer: keyboard and ARIA', async () => {
        const treeEl = tree.getByRole('tree', { name: 'Solution Explorer' });
        check('the rows are in a tree named Solution Explorer', await treeEl.count() === 1);
        const active = () => treeEl.getAttribute('aria-activedescendant', { timeout: 1000 });
        const activeRow = async () => { const id = await active(); return id ? tree.locator(`[id="${id}"]`) : undefined; };
        const activeName = async () => { const row = await activeRow(); return row ? row.locator('.node-name').innerText().catch(() => '') : ''; };
        // a collapsed folder: the click selects it (and opens it after the double-click wait)
        await rowByName(tree, 'tests').click();
        await checkEventually('a click makes the row the tree\'s active descendant', activeName, name => name === 'tests');
        const attributes = async () => (await activeRow()).evaluate(e => Object.fromEntries([...e.attributes].filter(a => /^(role|aria-)/.test(a.name)).map(a => [a.name, a.value])));
        await checkEventually('the row is a tree item of level 2, expanded, selected, with its place among its siblings', attributes,
            a => a.role === 'treeitem' && a['aria-level'] === '2' && a['aria-expanded'] === 'true' && a['aria-selected'] === 'true' && a['aria-posinset'] === '3' && a['aria-setsize'] === '3',
            { detail: JSON.stringify });
        await win.keyboard.press('ArrowDown');
        await checkEventually('Down: the next row', activeName, name => name !== 'tests' && name.length > 0);
        await win.keyboard.press('End');
        const last = await tree.locator('[role=treeitem]').last().getAttribute('id');
        await checkEventually('End: the last row', active, id => id === last);
        await win.keyboard.press('Home');
        await checkEventually('Home: the first row', activeName, name => name === 'Contoso');
        await win.keyboard.press('ArrowRight');
        await checkEventually('Right on an open row: its first child', activeName, name => name === 'Solution Items');
        await win.keyboard.press('ArrowLeft');
        await checkEventually('Left on a closed row: its parent', activeName, name => name === 'Contoso');
        await win.keyboard.type('te');
        await checkEventually('typing "te" goes to the folder tests', activeName, name => name === 'tests');
        const focused = await tree.locator('.tree-node.focused').evaluate(e => getComputedStyle(e).outlineStyle);
        check('the focused row has an outline', focused !== 'none', focused);
        // Shift+F10 (the menu key): the focused row's context menu, as a right-click on it
        await win.keyboard.press('Shift+F10');
        const menu = win.locator('.context-view .monaco-menu:visible');
        const labels = async () => (await menu.count()) ? (await menu.last().locator('.action-label').allTextContents()).map(t => t.trim()).filter(Boolean) : [];
        await checkEventually('Shift+F10 opens the focused row\'s context menu (the solution folder tests: Add, Rename)', labels, l => l.includes('Add') && l.includes('Rename'), { detail: JSON.stringify });
        await win.keyboard.press('Escape');
    });

    // [name, open, a selector of its data, whether to try its first dropdown by keyboard]
    const views = [
        ['Error List', async () => { await runCommand(win, 'Show Error List'); return findFrame(win, /No errors, warnings or messages|Errors?/); }, '.empty, tr.row'],
        ['NuGet Package Manager', () => openNuGetManager(win), '[role=option]'],
        ['Add New Item', async () => { await contextMenu(win, tree, 'Shop.Core', ['Add', 'New Item...']); return findFrame(win, /Add New Item to/); }, '[role=listbox] [role=option]'],
        ['Add New Project', async () => { await contextMenu(win, tree, 'Contoso', ['Add', 'New Project...']); return findFrame(win, /Add New Project/); }, '[role=listbox] [role=option]', true],
        ['Project Properties', async () => { await contextMenu(win, tree, 'Shop.Web', ['Properties']); return findFrame(win, /Shop\.Web\s+Configuration: Debug/); }, '#property-OutputType', true],
        ['File Properties', async () => { await contextMenu(win, tree, 'appsettings.json', ['Properties']); return findFrame(win, /appsettings\.json\s+Project: Shop\.Web/); }, '#item-type'],
        ['Configuration Manager', async () => { await runCommand(win, '.NET: Configuration Manager...'); return findFrame(win, /Active solution configuration/); }, '#active-configuration'],
        ['Startup Projects', async () => { await contextMenu(win, tree, 'Contoso', ['Configure Startup Projects...']); return findFrame(win, /Configure Startup Projects/); }, '[role=combobox]'],
        ['Options', async () => { await runCommand(win, '.NET: Options...'); return findFrame(win, /Projects and Solutions/); }, '[role=tree]'],
        ['Exception Settings', async () => { await runCommand(win, '.NET: Exception Settings'); return findFrame(win, /Common Language Runtime Exceptions/); }, 'table.exceptions tbody tr'],
        ['Publish', async () => { await contextMenu(win, tree, 'Shop.Web', ['Publish...']); return findFrame(win, /Publish Shop\.Web/); }, 'button'],
        ['Add New Scaffolded Item', async () => { await contextMenu(win, tree, 'Shop.Web', ['Add', 'New Scaffolded Item...']); return findFrame(win, /Add New Scaffolded Item/); }, '[role=option]'],
        ['Add OpenAPI Reference', async () => {
            await contextMenu(win, tree, 'Shop.Web', ['Add', 'Service Reference...']);
            await pickQuick(win, /^OpenAPI/);
            return findFrame(win, /Code generation language/);
        }, '#namespace'],
    ];
    for (const [view, open, selector, keys] of views) {
        await part(view, async () => {
            const frame = await open();
            if (!frame) throw new Error(`${view} did not open`);
            await ready(frame, selector);
            await audit(view, frame);
            const list = LIST_KEYS[view];
            if (list) {
                const total = await frame.evaluate(`${TABBABLE}.length`);
                console.log(`STOPS ${view}: ${total} Tab stops`);
                check(`${view}: a handful of Tab stops, one per list (at most ${list.max})`, total <= list.max, `${total}`);
            }
            await tabWalk(win, frame, view);
            if (list) await list.keys(win, frame, view);
            if (keys) await dropdownKeys(win, frame, view);
            await closeAll();
        });
    }
} catch (error) {
    await screenshotFailure(win);
    throw error;
} finally {
    await app.close();
}

// The Entity Framework form: a project that uses EF Core (the fixture, not restored: the form shows while it looks for the DbContexts)
await part('Entity Framework form', async () => {
    const ef = prepareFixture('entity-framework');
    isolateHome(ef);
    const second = await launch(ef);
    second.win.setDefaultTimeout(30000);
    try {
        const tree = await openSolutionExplorer(second.win);
        await settle(second.win, tree);
        await expandPath(second.win, tree, ['Shop']);
        await settle(second.win, tree);
        await contextMenu(second.win, tree, 'Shop.Web', ['Entity Framework', 'Add Migration...']);
        const form = await findFrame(second.win, /Add Migration: Shop\.Web/, 60);
        if (!form) throw new Error('the Entity Framework form did not open');
        await ready(form, 'input, [role=alert]');
        await audit('Entity Framework form', form);
        await tabWalk(second.win, form, 'Entity Framework form');
    } catch (error) {
        await screenshotFailure(second.win);
        throw error;
    } finally { await second.app.close(); }
});

// High Contrast Dark and Light; forced colours in the dark one
for (const theme of ['Default High Contrast', 'Default High Contrast Light']) {
    await part(theme, async () => {
        const hc = prepareWorkspace({});
        isolateHome(hc);
        const third = await launch(hc, { userSettings: { 'workbench.colorTheme': theme } });
        third.win.setDefaultTimeout(30000);
        try {
            const tree = await openSolutionExplorer(third.win);
            await settle(third.win, tree);
            await closeHint(third.win, tree);
            await checkEventually(`${theme}: the webview knows the theme (body.vscode-high-contrast)`, () => tree.evaluate(() => document.body.className), c => /vscode-high-contrast/.test(c));
            await expandPath(third.win, tree, ['Contoso', 'src']);
            await settle(third.win, tree);
            await audit(`Solution Explorer (${theme})`, tree);
            // tests: selected with the focus (a solid outline); Ctrl+click on Solution Items moves the focus there, tests stays selected (dotted)
            await rowByName(tree, 'tests').click();
            await checkEventually(`${theme}: the focused row has a solid outline`, () => outlineOf(tree, 'tests'), o => shown(o) && o.style === 'solid', { detail: JSON.stringify });
            await rowByName(tree, 'Solution Items').click({ modifiers: ['Control'] });
            await checkEventually(`${theme}: a selected row without the focus has a dotted outline`, () => outlineOf(tree, 'tests'), o => shown(o) && o.style === 'dotted', { detail: JSON.stringify });
            check(`${theme}: a row neither selected nor focused has none`, !shown(await outlineOf(tree, 'src')), JSON.stringify(await outlineOf(tree, 'src')));

            await contextMenu(third.win, tree, 'Contoso', ['Add', 'New Project...']);
            const project = await findFrame(third.win, /Add New Project/);
            if (!project) throw new Error('Add New Project did not open');
            await ready(project, '[role=listbox] [role=option]');
            await project.locator('[role=listbox] [role=option]').first().click();
            await audit(`Add New Project (${theme})`, project);
            const selected = await project.locator('[role=option][aria-selected=true]').first().evaluate(e => getComputedStyle(e).outlineStyle).catch(() => 'no selected template');
            check(`${theme}: the selected template has an outline`, selected !== 'none' && selected !== 'no selected template', selected);
            const border = await project.locator('button.action').first().evaluate(e => getComputedStyle(e).borderTopColor);
            check(`${theme}: buttons have a visible border`, !/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(border), border);
            await runCommand(third.win, 'View: Close All Editors');

            if (theme === 'Default High Contrast') {
                // Forced colours (Windows' contrast themes): emulated in the window; only where the webview's frame gets it
                await third.win.emulateMedia({ forcedColors: 'active' });
                if (!await tree.evaluate(() => matchMedia('(forced-colors: active)').matches)) {
                    console.log('NOTE  forced colours: the emulation does not reach the webview\'s frame here; the High Contrast parts stand for it');
                } else {
                    await rowByName(tree, 'src').click({ modifiers: ['Control'] });
                    await checkEventually('forced colours: a selected row keeps an outline', () => outlineOf(tree, 'src'), shown, { detail: JSON.stringify });
                }
            }
        } catch (error) {
            await screenshotFailure(third.win);
            throw error;
        } finally { await third.app.close(); }
    });
}

if (out) writeFileSync(out, JSON.stringify(report, null, 2));
