// Chapter 11, the UI sweep, on Contoso: every view of the extension opened once more, and each looked at the way check-accessibility.mjs
// and check-ui-polish.mjs do:
// - accessibility (#94, docs/accessibility.md): axe-core in the view (what it finds fails unless it is accepted below with its reason);
//   keyboard only, Tab goes through the view without a trap and every control it reaches shows the focus; a dropdown by its keys; the
//   tree's ARIA and keys; High Contrast Dark and Light: the tree's focus and selection outlines, the wizard's selected template and buttons;
// - visual polish (lib-ui-polish.mjs's auditPage) in four colour themes: Default Dark Modern, Default Light Modern, Default High
//   Contrast and Fili.VSCode2026 Dark (from Open VSX, installed into the run's own extensions folder: `launch.install`): contrast, overflow,
//   alignment, the font; then the rules the views agree on (the primary button right-most, one button height).
// The two checks opened each view once per check and VS Code three times; here each view is opened once and both look at it.
//
// Fixtures -> how they enter the chain: chapter 2's checkpoint (Contoso as the sample, with its EF Core DbContext in Shop.Web and
// Labels.resx). Each step closes its editors; the colour theme goes back to the chain's after every switch, so the marks keep the
// chain's profile. Not here (other workspaces): ui-polish's Endpoints Explorer, .http response and refactoring forms (src/__fixtures__/
// endpoints and refactorings), its .NET Tools, Configure Service Reference and Reverse Engineer pages (a tool manifest, a WCF reference
// and a database of their own).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildContoso, fresh, json } from '../steps-lib.mjs';

/** lib-ui-polish.mjs (the audit in the page), loaded when a step runs: a chapter imports no lib at the top level (list-ids.mjs) */
const P = () => import('../../lib-ui-polish.mjs');

const FILI = 'FiliArrochada.fili-vscode2026';
const THEMES = [
    { id: 'dark', name: 'Default Dark Modern', cls: /dark_modern/ },
    { id: 'light', name: 'Default Light Modern', cls: /light_modern/ },
    { id: 'hc', name: 'Default High Contrast', cls: /hc_black/ },
    { id: 'fili', name: 'Fili.VSCode2026 Dark', cls: /fili/i },
];
const HC = [{ name: 'Default High Contrast', cls: /hc_black/ }, { name: 'Default High Contrast Light', cls: /hc_light/ }];

/** check-accessibility.mjs's accepted axe findings: view ('*' for all) -> rule -> why it stays */
const ACCEPTED = {
    '*': {
        'page-has-heading-one': 'a view or editor tab of VS Code, named by its title (VS Code\'s own views have no h1)',
        'target-size': 'VS Code\'s own density (22 px action buttons and rows); native checkboxes are exempt as user agent controls',
    },
    'Options': {
        'label-content-name-mismatch': 'a nested tree item is named by its own row; axe counts its sub-items\' rows as its visible text',
    },
};

const settingsFile = ctx => join(ctx.ws.work, 'profile', 'User', 'settings.json');
const chainTheme = () => process.env.THEME || 'Default Dark Modern';
/** Switches the colour theme (user settings) and waits until the window has it (the workbench names the theme's file in a class) */
async function setTheme(ctx, name, cls) {
    const file = settingsFile(ctx);
    let settings = {};
    try { settings = JSON.parse(readFileSync(file, 'utf8')); } catch { /* none yet */ }
    writeFileSync(file, JSON.stringify({ ...settings, 'workbench.colorTheme': name }, null, 2));
    const classes = () => ctx.win.evaluate(() => [...document.querySelector('.monaco-workbench')?.classList ?? []].join(' '));
    if (cls && !await ctx.waitFor(async () => cls.test(await classes()), 20, 250)) throw new Error(`the window did not turn to ${name}: ${await classes()}`);
}
const backToChainTheme = ctx => setTheme(ctx, chainTheme());
/** Until the webview's page has the theme's colours (VS Code hands them to the page a moment after the window) */
const frameHasTheme = (ctx, frame, theme) => ctx.waitFor(async () => {
    const attrs = await frame.evaluate(() => `${document.body.dataset.vscodeThemeId ?? ''}|${document.body.dataset.vscodeThemeName ?? ''}`).catch(() => '');
    return attrs.includes(theme.name.replace(/^Default /, ''));
}, 10, 250);

/** axe in the frame; the findings that are not accepted for the view */
async function axe(ctx, view, frame) {
    const violations = await ctx.L.runAxe(frame);
    const accepted = { ...ACCEPTED['*'], ...(ACCEPTED[view] ?? {}) };
    // the findings accepted for every view are VS Code's own density and naming (see ACCEPTED); a view's own ones are noted
    for (const v of violations.filter(v => ACCEPTED[view]?.[v.rule])) ctx.note(`${view}: accepted ${v.rule}: ${accepted[v.rule]}`);
    return violations.filter(v => !accepted[v.rule]).map(v => `${v.rule} (${v.impact}, ${v.nodes.length}: ${v.nodes.slice(0, 2).map(n => n.target).join(', ')})`);
}

/** check-accessibility.mjs's TABBABLE: the elements Tab reaches; a group of radio buttons is one stop */
const TABBABLE = `[...document.querySelectorAll('a[href], button, input, select, textarea, [tabindex]')]
    .filter(e => e.tabIndex >= 0 && !e.disabled && !e.closest('[inert]') && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== 'hidden')
    .filter(e => !(e.type === 'radio' && !e.checked && e.name && document.querySelector('input[type=radio][name="' + e.name + '"]:checked')))`;

/** Tab through the frame from its start (at most `limit` presses): { total, reached, stuck, unmarked, seen } (check-accessibility.mjs's tabWalk) */
async function tabWalk(ctx, frame, limit = 40) {
    const total = await frame.evaluate(`${TABBABLE}.length`);
    if (!total) return { total, reached: 0, stuck: 0, unmarked: [], seen: [] };
    await frame.evaluate(() => { document.body.tabIndex = -1; document.body.focus(); });
    await frame.locator('body').focus();
    const seen = [];
    const unmarked = [];
    let stuck = 0;
    for (let i = 0; i < Math.min(total, limit); i++) {
        await ctx.win.keyboard.press('Tab');
        const now = await frame.evaluate(() => {
            const el = document.activeElement;
            if (!el || el === document.body || !document.hasFocus()) return undefined;
            const shows = e => {
                const cs = getComputedStyle(e);
                const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 && !/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(cs.outlineColor);
                return outline || (cs.boxShadow !== 'none' && cs.boxShadow !== '');
            };
            const box = el.matches('input[type=checkbox]') && el.nextElementSibling;
            const probe = document.createElement('span');
            probe.style.color = 'var(--vscode-focusBorder)';
            document.body.append(probe);
            const focusColor = getComputedStyle(probe).color;
            probe.remove();
            const framed = e => !!e && (() => { const cs = getComputedStyle(e); return cs.borderTopStyle !== 'none' && parseFloat(cs.borderTopWidth) > 0 && cs.borderTopColor === focusColor; })();
            const name = (el.getAttribute('aria-label') || el.textContent || el.getAttribute('placeholder') || el.id || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 50);
            if (!el.dataset.a11yWalk) el.dataset.a11yWalk = String(Math.random());
            return { key: `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} "${name}"`, id: el.dataset.a11yWalk, visible: shows(el) || (!!box && shows(box)) || framed(el) || framed(el.parentElement) || framed(el.parentElement?.parentElement) };
        });
        if (!now) break;
        if (seen.length && seen.at(-1).id === now.id) { stuck++; if (stuck > 1) break; continue; }
        seen.push(now);
        if (!now.visible) unmarked.push(now.key);
    }
    return { total, limit, reached: new Set(seen.map(s => s.id)).size, stuck, unmarked: [...new Set(unmarked)], seen: seen.map(s => s.key) };
}
const tabOk = walk => walk.total > 0 && walk.stuck <= 1 && walk.reached >= Math.min(walk.total, walk.limit);

/** A dropdown by its keys (check-accessibility.mjs's dropdownKeys): { closes, opens, activeDescendant, escapes, focusStays } */
async function dropdownKeys(ctx, frame) {
    const { win } = ctx;
    const box = frame.getByRole('combobox').first();
    const expanded = () => box.getAttribute('aria-expanded', { timeout: 1000 }).catch(() => null);
    const out = {};
    await box.click();
    await win.keyboard.press('Escape');
    out.closes = await ctx.waitFor(async () => await expanded() === 'false', 5, 200);
    await win.keyboard.press('Enter');
    out.opens = await ctx.waitFor(async () => { const id = await box.getAttribute('aria-controls', { timeout: 1000 }); return !!id && await frame.locator(`[id="${id}"][role=listbox]`).count() === 1; }, 5, 200);
    await win.keyboard.press('ArrowDown');
    out.activeDescendant = await ctx.waitFor(async () => { const id = await box.getAttribute('aria-activedescendant', { timeout: 1000 }); return !!id && await frame.locator(`[id="${id}"][role=option]`).count() === 1; }, 5, 200);
    await win.keyboard.press('Escape');
    out.escapes = await ctx.waitFor(async () => await expanded() === 'false', 5, 200);
    out.focusStays = await box.evaluate(e => e === document.activeElement);
    return out;
}

/**
 * ui-polish's auditView: the view in each theme, each page entered and audited; the findings as "<page> / <theme>: <kind> <path> ..."
 * and the dark theme's layouts (for the rules the views agree on) in ctx.state.layouts
 */
async function polish(ctx, view, target, { pages = [['main', async () => {}]], base = '--vscode-editor-background' } = {}) {
    const { auditPage } = await P();
    const pageList = typeof pages === 'function' ? await pages(target) : pages;
    const found = [];
    try {
        for (const theme of THEMES) {
            await setTheme(ctx, theme.name, theme.cls);
            if (!target.main && !await frameHasTheme(ctx, target, theme)) ctx.note(`${view}: the page did not report ${theme.name}; audited anyway`);
            for (const [page, enter] of pageList) {
                await enter(target);
                // the page lays out after the theme's colours and the page's change (no event to wait for: two animation frames)
                if (!target.main) await target.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))).catch(() => {});
                const frame = target.main ? ctx.win : target;
                const { violations, layout, buttons, audited } = await frame.evaluate(auditPage, { base, scope: target.main, contrastOnly: !!target.main });
                const key = page === 'main' ? view : `${view} / ${page}`;
                // an audit that saw nothing (the page not shown yet, the wrong frame) proves nothing
                if (!audited) found.push(`${key} / ${theme.id}: nothing audited (no visible text or icon)`);
                (ctx.state.audited ??= {})[`${key} / ${theme.id}`] = audited;
                for (const v of violations) found.push(`${key} / ${theme.id}: ${v.kind} ${v.path} "${v.text}" ${v.detail}`);
                if (theme.id === 'dark') { (ctx.state.layouts ??= {})[key] = layout; (ctx.state.buttons ??= {})[key] = buttons; }
            }
        }
    } finally {
        await backToChainTheme(ctx);
    }
    return found;
}

/** A webview frame (not the Solution Explorer's) whose text matches, within `seconds` */
const frameOf = (ctx, pattern, seconds = 60) => ctx.L.findFrame(ctx.win, pattern, seconds);
const ready = (frame, selector, seconds = 60) => frame.locator(selector).first().waitFor({ state: 'attached', timeout: seconds * 1000 });
const tabs = (selector, options = {}) => async f => (await f.locator(selector).allInnerTexts()).map((name, i) => [name.trim(), async g => {
    await g.locator(selector).nth(i).click();
    if (options.after) await options.after(g);
}]);

/**
 * The views both checks look at: [step, view (the accessibility check's name), open(ctx) -> frame, a selector of its data, keys (try its
 * first dropdown by keyboard), polish (the ui-polish check's name, its pages and base), or polish: false]
 */
const NUGET_TABS = ['Installed', 'Updates', 'Consolidate', 'Browse'];
const nugetPage = tab => [tab, async f => {
    const button = f.getByRole('tab', { name: new RegExp(`^${tab}`) }).first();
    if (await button.count()) await button.click(); else await f.getByText(tab, { exact: true }).first().click().catch(() => {});
    // the lists loaded (not "Initializing..."), then the first package's details
    for (let i = 0; i < 120 && /Initializing\.\.\./.test(await f.locator('body').innerText({ timeout: 1000 }).catch(() => '')); i++) await f.waitForTimeout(500);
    await f.locator('.package-item, [role=option]').first().click({ timeout: 3000 }).catch(() => {});
}];
const VIEWS = [
    {
        n: 3, view: 'Error List', ready: '.empty, tr.row',
        open: async ctx => { await ctx.L.runCommand(ctx.win, 'Show Error List'); return frameOf(ctx, /No errors, warnings or messages|Errors?/); },
        polish: { name: 'Error List', base: '--vscode-panel-background' },
        tour: 'Run **Show Error List**.',
    },
    {
        n: 4, view: 'NuGet Package Manager', ready: '[role=option]',
        open: ctx => ctx.L.openNuGetManager(ctx.win),
        polish: { name: 'NuGet manager', pages: NUGET_TABS.map(nugetPage) },
        tour: 'Run **.NET: Open NuGet Package Manager for Solution**; go through its tabs.',
    },
    {
        n: 5, view: 'Add New Item', ready: '[role=listbox] [role=option]',
        open: async ctx => { await ctx.L.contextMenu(ctx.win, await ctx.tree(), 'Shop.Core', ['Add', 'New Item...']); return frameOf(ctx, /Add New Item to/); },
        polish: { name: 'Add New Item', pages: [['templates', async f => { await f.locator('[role=option]').nth(1).click().catch(() => {}); }]] },
        tour: 'Right-click **Shop.Core** > **Add** > **New Item...**.',
    },
    {
        n: 6, view: 'Add New Project', ready: '[role=listbox] [role=option]', keys: true,
        open: async ctx => { await ctx.L.contextMenu(ctx.win, await ctx.tree(), 'Contoso', ['Add', 'New Project...']); return frameOf(ctx, /Add New Project/); },
        polish: { name: 'Add New Project', pages: [['templates', async f => { await f.locator('[role=option]').nth(1).click().catch(() => {}); }]] },
        tour: 'Right-click **Contoso** > **Add** > **New Project...**.',
    },
    {
        n: 7, view: 'Project Properties', ready: '#property-OutputType', keys: true,
        open: async ctx => { await ctx.L.contextMenu(ctx.win, await ctx.tree(), 'Shop.Web', ['Properties']); return frameOf(ctx, /Shop\.Web\s+Configuration: Debug/); },
        polish: { name: 'Project Properties', pages: tabs('[role=tab]') },
        tour: 'Right-click **Shop.Web** > **Properties**; go through its pages.',
    },
    {
        n: 8, view: 'File Properties', ready: '#item-type',
        open: async ctx => {
            const tree = await ctx.tree();
            await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Web']);
            await ctx.L.contextMenu(ctx.win, tree, 'appsettings.json', ['Properties']);
            const f = await frameOf(ctx, /appsettings\.json\s+Project: Shop\.Web/);
            // once MSBuild has answered (the fields enabled, no "Asking MSBuild")
            if (f) await ctx.waitFor(async () => await f.locator('#item-type').isEnabled({ timeout: 1000 }).catch(() => false) && await f.getByText('Asking MSBuild', { exact: false }).count() === 0, 90);
            return f;
        },
        polish: { name: 'File Properties' },
        tour: 'Expand **Shop.Web**; right-click **appsettings.json** > **Properties**.',
    },
    {
        n: 9, view: 'Configuration Manager', ready: '#active-configuration',
        open: async ctx => { await ctx.L.runCommand(ctx.win, '.NET: Configuration Manager...'); return frameOf(ctx, /Active solution configuration/); },
        polish: { name: 'Configuration Manager' },
        tour: 'Run **.NET: Configuration Manager...**.',
    },
    {
        n: 10, view: 'Startup Projects', ready: '[role=combobox]',
        open: async ctx => { await ctx.L.contextMenu(ctx.win, await ctx.tree(), 'Contoso', ['Configure Startup Projects...']); return frameOf(ctx, /Configure Startup Projects/); },
        polish: { name: 'Configure Startup Projects' },
        tour: 'Right-click **Contoso** > **Configure Startup Projects...**.',
    },
    {
        n: 11, view: 'Options', ready: '[role=tree]',
        open: async ctx => { await ctx.L.runCommand(ctx.win, '.NET: Options...'); return frameOf(ctx, /Projects and Solutions/); },
        polish: { name: 'Options', pages: tabs('.op-tree .op-row') },
        tour: 'Run **.NET: Options...**; go through its pages.',
    },
    {
        n: 12, view: 'Exception Settings', ready: 'table.exceptions tbody tr',
        open: async ctx => { await ctx.L.runCommand(ctx.win, '.NET: Exception Settings'); return frameOf(ctx, /Common Language Runtime Exceptions/); },
        polish: {
            name: 'Exception Settings',
            pages: [
                ['main', async f => { await f.locator('tbody tr').nth(2).click().catch(() => {}); }],
                ['add', async f => {
                    if (!await f.getByLabel('Exception type to add', { exact: true }).count()) await f.getByRole('button', { name: 'Add', exact: true }).first().click();
                    await f.getByLabel('Exception type to add', { exact: true }).fill('not a type');
                }],
            ],
        },
        tour: 'Run **.NET: Exception Settings**; select a row; click **Add**.',
    },
    {
        n: 13, view: 'Publish', ready: 'button',
        open: async ctx => { await ctx.L.contextMenu(ctx.win, await ctx.tree(), 'Shop.Web', ['Publish...']); return frameOf(ctx, /Publish Shop\.Web/); },
        polish: { name: 'Publish' },
        tour: 'Right-click **Shop.Web** > **Publish...**.',
    },
    {
        n: 14, view: 'Add New Scaffolded Item', ready: '[role=option]',
        open: async ctx => { await ctx.L.contextMenu(ctx.win, await ctx.tree(), 'Shop.Web', ['Add', 'New Scaffolded Item...']); return frameOf(ctx, /Add New Scaffolded Item/); },
        polish: {
            name: 'Add New Scaffolded Item',
            // the list, then each scaffolder's page (Back returns to the list)
            pages: async f => [['list', async g => {
                const back = g.getByRole('button', { name: 'Back', exact: true });
                if (await back.count()) await back.click();
            }], ...(await f.locator('[role=option]').allInnerTexts()).map((name, i) => [name.split('\n')[0].trim(), async g => {
                const back = g.getByRole('button', { name: 'Back', exact: true });
                if (await back.count()) { await back.click(); await g.locator('[role=option]').first().waitFor({ timeout: 10000 }); }
                await g.locator('[role=option]').nth(i).click();
                await g.getByRole('button', { name: 'Add', exact: true }).click();
                await g.locator('h1', { hasText: /^Add / }).waitFor({ timeout: 20000 }).catch(() => {});
            }])],
        },
        tour: 'Right-click **Shop.Web** > **Add** > **New Scaffolded Item...**; open each scaffolder\'s page.',
    },
    {
        n: 15, view: 'Add OpenAPI Reference', ready: '#namespace',
        open: async ctx => {
            await ctx.L.contextMenu(ctx.win, await ctx.tree(), 'Shop.Web', ['Add', 'Service Reference...']);
            await ctx.L.pickQuick(ctx.win, /^OpenAPI/);
            return frameOf(ctx, /Code generation language/);
        },
        polish: false,
        tour: 'Right-click **Shop.Web** > **Add** > **Service Reference...** > **OpenAPI**.',
    },
    {
        n: 16, view: 'Entity Framework form', ready: 'input, [role=alert]',
        open: async ctx => { await ctx.L.contextMenu(ctx.win, await ctx.tree(), 'Shop.Web', ['Entity Framework', 'Add Migration...']); return frameOf(ctx, /Add Migration: Shop\.Web/); },
        polish: false, noDropdown: true,
        tour: 'Right-click **Shop.Web** > **Entity Framework** > **Add Migration...**.',
    },
    {
        n: 17, view: 'Resource editor', a11y: false, ready: 'body',
        open: async ctx => {
            const tree = await ctx.tree();
            await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Web', 'Resources']);
            await ctx.L.rowByName(tree, 'Labels.resx').dblclick();
            return frameOf(ctx, /Neutral value/, 30);
        },
        polish: { name: 'Resource editor' },
        tour: 'Expand **Shop.Web > Resources**; double-click **Labels.resx**.',
    },
];

/** One view's step: opened, axe, Tab, a dropdown (keys), polish in the four themes; its editors closed */
function viewStep({ n, view, a11y = true, ready: selector, open, keys, polish: polishing, tour }) {
    const id = `11.${n}`;
    const expect = [];
    if (a11y) {
        expect.push(
            { id: `${id}/axe`, check: async ctx => ({ ok: ctx.state[id].axe.length === 0, detail: ctx.state[id].axe.join(', ') }) },
            { id: `${id}/tab-no-trap`, check: async ctx => { const w = ctx.state[id].tab; return { ok: tabOk(w), detail: `reached ${w.reached} of ${Math.min(w.total, w.limit ?? 40)}: ${w.seen.join(' | ').slice(0, 400)}` }; } },
            { id: `${id}/tab-focus-visible`, check: async ctx => ({ ok: ctx.state[id].tab.total > 0 && ctx.state[id].tab.unmarked.length === 0, detail: ctx.state[id].tab.unmarked.join(', ').slice(0, 400) }) },
        );
    }
    if (keys) expect.push({ id: `${id}/dropdown-keys`, check: async ctx => ({ ok: Object.values(ctx.state[id].keys).every(Boolean), detail: json(ctx.state[id].keys) }) });
    if (polishing) expect.push({ id: `${id}/polish`, check: async ctx => ({ ok: ctx.state[id].polish.length === 0, detail: `${ctx.state[id].polish.length} found: ${ctx.state[id].polish.slice(0, 6).join(' | ')}` }) });
    const what = [a11y && 'axe finds nothing outside the accepted findings, Tab goes through it showing the focus', keys && 'its first dropdown works by keys', polishing && 'no contrast, overflow, alignment or font problem in any of the four themes'].filter(Boolean).join('; ');
    return {
        id, title: `${view}: ${[a11y && 'accessibility', polishing && 'polish in four themes'].filter(Boolean).join(' and ')}`, budget: polishing?.pages ? 600 : 300,
        tour: { do: `${tour}${polishing ? ' Switch through the four colour themes.' : ''}`, expect: `${what[0].toUpperCase()}${what.slice(1)}.`, doc: 'docs/accessibility.md' },
        run: async ctx => {
            await fresh(ctx);
            const frame = await open(ctx);
            if (!frame) throw new Error(`${view} did not open`);
            await ready(frame, selector);
            const out = ctx.state[id] = {};
            if (a11y) {
                out.axe = await axe(ctx, view, frame);
                out.tab = await tabWalk(ctx, frame);
            }
            if (keys) out.keys = await dropdownKeys(ctx, frame);
            if (polishing) out.polish = await polish(ctx, polishing.name, frame, polishing);
            await fresh(ctx);
        },
        expect,
    };
}

/** A row's outline: { style, color, width } */
const outlineOf = (ctx, tree, name) => ctx.L.rowByName(tree, name).evaluate(e => { const cs = getComputedStyle(e); return { style: cs.outlineStyle, color: cs.outlineColor, width: cs.outlineWidth }; });
const shown = o => !!o && o.style !== 'none' && parseFloat(o.width) > 0 && !/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(o.color);

/** High Contrast Dark or Light: the tree's outlines, axe in the tree and the wizard, the selected template, the buttons' borders */
function highContrastStep(n, theme) {
    const id = `11.${n}`;
    const s = ctx => ctx.state[id];
    return {
        id, title: `${theme.name}: the tree's focus and selection are outlines; the wizard's selected template and buttons show`, budget: 240,
        tour: {
            do: `Switch to **${theme.name}**; click **tests**, Ctrl+click **Solution Items**; open **Add New Project**.`,
            expect: 'The focused row has a solid outline, a selected row without the focus a dotted one, others none; the selected template has an outline, buttons a border.',
            doc: 'docs/accessibility.md',
        },
        run: async ctx => {
            const out = ctx.state[id] = {};
            await fresh(ctx);
            await setTheme(ctx, theme.name, theme.cls);
            try {
                const tree = await ctx.tree();
                await ctx.L.closeHint(ctx.win, tree);
                await ctx.waitFor(async () => /vscode-high-contrast/.test(out.bodyClass = await tree.evaluate(() => document.body.className)), 15, 250);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                await ctx.L.settle(ctx.win, tree);
                out.treeAxe = await axe(ctx, 'Solution Explorer', tree);
                await ctx.L.rowByName(tree, 'tests').click();
                await ctx.waitFor(async () => { out.focused = await outlineOf(ctx, tree, 'tests'); return shown(out.focused) && out.focused.style === 'solid'; }, 10, 250);
                await ctx.L.rowByName(tree, 'Solution Items').click({ modifiers: ['Control'] });
                await ctx.waitFor(async () => { out.selected = await outlineOf(ctx, tree, 'tests'); return shown(out.selected) && out.selected.style === 'dotted'; }, 10, 250);
                out.plain = await outlineOf(ctx, tree, 'src');
                await ctx.L.contextMenu(ctx.win, tree, 'Contoso', ['Add', 'New Project...']);
                const project = await frameOf(ctx, /Add New Project/);
                if (!project) throw new Error('Add New Project did not open');
                await ready(project, '[role=listbox] [role=option]');
                await project.locator('[role=listbox] [role=option]').first().click();
                out.wizardAxe = await axe(ctx, 'Add New Project', project);
                out.template = await project.locator('[role=option][aria-selected=true]').first().evaluate(e => getComputedStyle(e).outlineStyle).catch(() => 'no selected template');
                out.border = await project.locator('button.action').first().evaluate(e => getComputedStyle(e).borderTopColor);
                await fresh(ctx);
                if (theme.name === 'Default High Contrast') {
                    // forced colours (Windows' contrast themes), emulated in the window; only where the webview's frame gets it
                    await ctx.win.emulateMedia({ forcedColors: 'active' });
                    try {
                        out.forced = await tree.evaluate(() => matchMedia('(forced-colors: active)').matches);
                        if (out.forced) {
                            await ctx.L.rowByName(tree, 'src').click({ modifiers: ['Control'] });
                            await ctx.waitFor(async () => shown(out.forcedOutline = await outlineOf(ctx, tree, 'src')), 10, 250);
                        } else {
                            ctx.note('forced colours: the emulation does not reach the webview\'s frame here; the High Contrast steps stand for it');
                        }
                    } finally {
                        await ctx.win.emulateMedia({ forcedColors: 'none' });
                    }
                }
            } finally {
                await backToChainTheme(ctx);
            }
        },
        expect: [
            { id: `${id}/webview-knows-theme`, check: async ctx => ({ ok: /vscode-high-contrast/.test(s(ctx).bodyClass), detail: s(ctx).bodyClass }) },
            { id: `${id}/focused-solid`, check: async ctx => ({ ok: shown(s(ctx).focused) && s(ctx).focused.style === 'solid', detail: json(s(ctx).focused) }) },
            { id: `${id}/selected-dotted`, check: async ctx => ({ ok: shown(s(ctx).selected) && s(ctx).selected.style === 'dotted', detail: json(s(ctx).selected) }) },
            { id: `${id}/others-none`, check: async ctx => ({ ok: !shown(s(ctx).plain), detail: json(s(ctx).plain) }) },
            { id: `${id}/axe`, check: async ctx => ({ ok: s(ctx).treeAxe.length === 0 && s(ctx).wizardAxe.length === 0, detail: `tree: ${s(ctx).treeAxe.join(', ')}; wizard: ${s(ctx).wizardAxe.join(', ')}` }) },
            { id: `${id}/template-outline`, check: async ctx => ({ ok: s(ctx).template !== 'none' && s(ctx).template !== 'no selected template', detail: s(ctx).template }) },
            { id: `${id}/button-border`, check: async ctx => ({ ok: !/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(s(ctx).border), detail: s(ctx).border }) },
            ...(theme.name === 'Default High Contrast' ? [{ id: `${id}/forced-colours`, check: async ctx => ({ ok: !s(ctx).forced || shown(s(ctx).forcedOutline), detail: `${s(ctx).forced ? 'emulated' : 'not reached'} ${json(s(ctx).forcedOutline)}` }) }] : []),
        ],
    };
}

export default {
    id: 11, title: 'The UI sweep', from: 'checkpoint-2',
    // Fili's settings defaults move the activity bar to the top, where the steps do not look for the Solution Explorer's item
    launch: { csharp: true, ownHome: true, install: [FILI], userSettings: { 'workbench.activityBar.location': 'default' } },
    leaves: 'Contoso built, the chain\'s colour theme',
    steps: [
        {
            id: '11.1', title: 'Solution Explorer after a build: axe; the tree\'s ARIA and keys; polish in four themes', budget: 1200,
            tour: {
                do: 'Build the solution; expand **Shop.Web**, **Shop.Core > Orders**; click **tests**, then Down, End, Home, Right, Left, type **te**, **Shift+F10**; switch through the four colour themes.',
                expect: 'A tree named Solution Explorer whose focused row is its active descendant (level, expanded, selected, place among siblings), the keys move as in VS Code\'s trees, Shift+F10 opens the row\'s menu; no axe finding, no polish problem.',
                doc: 'docs/accessibility.md',
            },
            run: async ctx => {
                const out = ctx.state['11.1'] = {};
                const { win, L } = ctx;
                await fresh(ctx);
                if (!await buildContoso(ctx)) ctx.note('the build did not write every output; the tree may show fewer warnings');
                const tree = await ctx.tree();
                await L.closeHint(win, tree);
                await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Web']);
                await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Orders']).catch(() => {});
                await L.settle(win, tree);
                out.axe = await axe(ctx, 'Solution Explorer', tree);
                // the tree's ARIA and keys: from tests (a closed folder: the click selects it and opens it after the double-click wait)
                await L.expandPath(win, tree, ['Contoso']);
                const treeEl = tree.getByRole('tree', { name: 'Solution Explorer' });
                out.named = await treeEl.count() === 1;
                const active = () => treeEl.getAttribute('aria-activedescendant', { timeout: 1000 }).catch(() => null);
                const activeName = async () => { const id = await active(); return id ? (await tree.locator(`[id="${id}"] .node-name`).first().innerText().catch(() => '')).trim() : ''; };
                await L.rowByName(tree, 'tests').click();
                out.click = await ctx.waitFor(async () => await activeName() === 'tests', 5, 200);
                out.attributes = await ctx.waitFor(async () => {
                    const id = await active();
                    const a = id ? await tree.locator(`[id="${id}"]`).evaluate(e => Object.fromEntries([...e.attributes].filter(x => /^(role|aria-)/.test(x.name)).map(x => [x.name, x.value])), undefined, { timeout: 1000 }) : {};
                    out.attributeValues = a;
                    return a.role === 'treeitem' && a['aria-level'] === '2' && a['aria-expanded'] === 'true' && a['aria-selected'] === 'true' && a['aria-posinset'] === '3' && a['aria-setsize'] === '3';
                }, 5, 200);
                await win.keyboard.press('ArrowDown');
                out.down = await ctx.waitFor(async () => { const n = await activeName(); return n !== 'tests' && n.length > 0; }, 5, 200);
                await win.keyboard.press('End');
                const last = await tree.locator('[role=treeitem]').last().getAttribute('id');
                out.end = await ctx.waitFor(async () => await active() === last, 5, 200);
                await win.keyboard.press('Home');
                out.home = await ctx.waitFor(async () => await activeName() === 'Contoso', 5, 200);
                await win.keyboard.press('ArrowRight');
                out.right = await ctx.waitFor(async () => await activeName() === 'Solution Items', 5, 200);
                await win.keyboard.press('ArrowLeft');
                out.left = await ctx.waitFor(async () => await activeName() === 'Contoso', 5, 200);
                await win.keyboard.type('te');
                out.typed = await ctx.waitFor(async () => await activeName() === 'tests', 5, 200);
                out.outline = await tree.locator('.tree-node.focused').evaluate(e => getComputedStyle(e).outlineStyle);
                await win.keyboard.press('Shift+F10');
                const menu = win.locator('.context-view .monaco-menu:visible');
                await ctx.waitFor(async () => {
                    out.menu = await menu.count() ? (await menu.last().locator('.action-label').allTextContents()).map(t => t.trim()).filter(Boolean) : [];
                    return out.menu.includes('Add') && out.menu.includes('Rename');
                }, 5, 200);
                await win.keyboard.press('Escape');
                // polish of the tree with the build's marks, in the four themes
                await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Web']);
                out.polish = await polish(ctx, 'Solution Explorer', tree, { base: '--vscode-sideBar-background' });
            },
            expect: [
                { id: '11.1/axe', check: async ctx => ({ ok: ctx.state['11.1'].axe.length === 0, detail: ctx.state['11.1'].axe.join(', ') }) },
                { id: '11.1/tree-named', check: async ctx => ({ ok: ctx.state['11.1'].named, detail: 'no tree named Solution Explorer' }) },
                { id: '11.1/click-active-descendant', check: async ctx => ({ ok: ctx.state['11.1'].click, detail: 'tests is not the active descendant' }) },
                { id: '11.1/treeitem-attributes', check: async ctx => ({ ok: ctx.state['11.1'].attributes, detail: json(ctx.state['11.1'].attributeValues) }) },
                { id: '11.1/keys-move', check: async ctx => { const o = ctx.state['11.1']; return { ok: o.down && o.end && o.home && o.right && o.left, detail: json({ down: o.down, end: o.end, home: o.home, right: o.right, left: o.left }) }; } },
                { id: '11.1/type-to-find', check: async ctx => ({ ok: ctx.state['11.1'].typed, detail: 'typing te did not reach tests' }) },
                { id: '11.1/focus-outline', check: async ctx => ({ ok: ctx.state['11.1'].outline !== 'none', detail: ctx.state['11.1'].outline }) },
                { id: '11.1/shift-f10-menu', check: async ctx => ({ ok: ['Add', 'Rename'].every(l => (ctx.state['11.1'].menu ?? []).includes(l)), detail: json(ctx.state['11.1'].menu) }) },
                { id: '11.1/polish', check: async ctx => ({ ok: ctx.state['11.1'].polish.length === 0, detail: `${ctx.state['11.1'].polish.length} found: ${ctx.state['11.1'].polish.slice(0, 6).join(' | ')}` }) },
            ],
        },
        highContrastStep(2, HC[0]),
        ...VIEWS.map(viewStep),
        highContrastStep(18, HC[1]),
        {
            id: '11.19', title: 'The views agree: in every view with a row of dialog buttons the primary one is right-most, and its buttons have one height', budget: 30,
            tour: { do: '(compare the views of this chapter in Default Dark Modern)', expect: 'The primary button is the right-most of its row, the buttons of a view have one height.', doc: 'docs/accessibility.md' },
            expect: [
                {
                    id: '11.19/primary-rightmost',
                    check: async ctx => {
                        const bad = Object.entries(ctx.state.layouts ?? {}).filter(([, l]) => l.buttonBar !== 'none' && !l.buttonBar.primaryRightmost).map(([view, l]) => `${view}: ${json(l.buttonBar)}`);
                        return { ok: Object.keys(ctx.state.layouts ?? {}).length > 0 && bad.length === 0, detail: bad.join(' | ') || 'no layouts measured' };
                    },
                },
                {
                    id: '11.19/one-button-height',
                    check: async ctx => {
                        const bad = Object.entries(ctx.state.layouts ?? {}).filter(([, l]) => l.buttonBar !== 'none' && l.buttonHeights.length > 1).map(([view, l]) => `${view}: ${json(l.buttonHeights)}`);
                        return { ok: Object.keys(ctx.state.layouts ?? {}).length > 0 && bad.length === 0, detail: bad.join(' | ') || 'no layouts measured' };
                    },
                },
            ],
        },
    ],
};
