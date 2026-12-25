// The language tours, one per language of scripts/languages.js (its `tour`: S-chinese, S-german...): VS Code in that display language
// (`launch.locale`: the language's pack, MS-CEINTL.vscode-language-pack-..., in the run's extensions folder, VS Code started once to
// register it, then every start with --locale=<code>; runner/session.mjs) on Contoso with the C# extension. The extension speaks the
// language where VS Code does:
// - the manifest (package.nls.<code>.json): the activity bar entry and the side bar's title, a command in the palette, the tree's context
//   menu, a setting's description in the Settings editor;
// - the webviews (l10n/bundle.l10n.<code>.json, handed into the page): the tree's toolbar, a row's problems and its hint, the Error List,
//   the NuGet manager's tabs, the Project Properties pages, the Add New Item wizard, the Options tab, a file's Properties tab (F4);
// - the extension host (t()): Add Solution Folder's input box and the error for a taken name; the Ctrl+. entry of an enhanced
//   refactoring and its form.
// The steps of the old check-chinese.mjs and the first part of check-refactorings-chinese.mjs (on Contoso's IDiscount instead of the
// refactorings fixture). The expected texts are read from the language's two files by their keys, so the tour follows a changed wording;
// a text left English there fails the step, except the words Visual Studio keeps in that language too (the language's `sameAsEnglish`
// in scripts/languages.js: German "Build", "Updates"); code words (project and file names, setting keys) stay English. No image: the
// docs have no translated screenshot; PW_LANG_SHOTS=<folder> keeps one of each screen the tour looks at, for a person to read for cut-off
// or wrong words.
// Not a chapter itself (side/chinese.mjs, side/german.mjs... are): no lib.mjs at the top level (list-ids.mjs).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fresh, json, contosoOutputs, recorded } from './steps-lib.mjs';

/** lib-refactor.mjs (Ctrl+. and the forms), loaded when a step runs */
const R = () => import('../lib-refactor.mjs');
/** scripts/languages.js: the languages besides English */
const languages = createRequire(import.meta.url)('../../../../scripts/languages.js');

const IDISCOUNT = 'src/Shop.Core/Pricing/Discounts/IDiscount.cs';
/** .13's abstract class (written by the step, a detour) */
const SHAPE = 'src/Shop.Core/Pricing/Shape.cs';
const text = async locator => (await locator.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const menuLabels = async ctx => (await ctx.win.locator('.context-view .monaco-menu:visible .action-label').allTextContents()).map(t => t.trim()).filter(Boolean);

/** The tour of a language of scripts/languages.js by its code (`zh-cn`, `de`) */
export function languageTour(code) {
    const { name, tour: ID, sameAsEnglish = [] } = languages.language(code);
    /** The language in the assertions' slugs (S-chinese.3/menu-chinese, S-german.3/menu-german) */
    const LANG = ID.replace(/^S-/, '');
    /** English words this language keeps (Visual Studio's own translation does too) */
    const same = new Set(sameAsEnglish);
    let translated;
    const files = ctx => (translated ??= ctx.L.translations(code, { same: sameAsEnglish }));
    /** A manifest text in the language, by its key in package.nls.<code>.json (throws when it is not translated: never English against English) */
    const nls = (ctx, key) => files(ctx).nls(key);
    /** A text of the extension host or a webview in the language, by its English key in l10n/bundle.l10n.<code>.json, {0}... filled in */
    const tr = (ctx, key, ...args) => files(ctx).text(key, ...args);
    /** The English words of `words` the language does not keep */
    const english = words => words.filter(word => !same.has(word));
    /** A screenshot of the window for the language review when PW_LANG_SHOTS names a folder (numbered in the order taken), else nothing */
    let shots = 0;
    async function shot(ctx, what) {
        const folder = process.env.PW_LANG_SHOTS;
        if (!folder) return;
        mkdirSync(folder, { recursive: true });
        await ctx.win.screenshot({ path: join(folder, `${String(++shots).padStart(2, '0')}-${code}-${what}.png`) }).catch(() => {});
    }

    /**
     * The Solution Explorer's frame, opened by its translated activity bar entry (lib.mjs's openSolutionExplorer and ctx.tree() look for
     * the English one); the problems hint lets clicks through, as openSolutionExplorer does
     */
    async function langTree(ctx) {
        const title = nls(ctx, 'viewContainer.shinobi-solution-explorer.title');
        const tab = ctx.win.locator(`.activitybar [role=tab]:has(a[aria-label^="${title}"])`);
        await tab.waitFor({ timeout: 20000 });
        if (!((await tab.getAttribute('aria-expanded')) === 'true' && await ctx.win.locator('.part.sidebar').isVisible())) await tab.click();
        let frame;
        await ctx.waitFor(async () => {
            for (const f of ctx.win.frames().filter(f => f.url().includes('fake.html'))) {
                if (await f.locator('[data-vscode-context]').count().catch(() => 0) > 0) { frame = f; return true; }
            }
            return false;
        }, 60);
        if (!frame) throw new Error('the Solution Explorer did not show any rows');
        await frame.addStyleTag({ content: '.diagnostics-hint { pointer-events: none !important; }' }).catch(() => {});
        return frame;
    }

    /** The palette's rows for a typed text; the palette closed again */
    async function paletteRows(ctx, typed) {
        await ctx.win.keyboard.press('Control+Shift+p');
        const widget = await ctx.L.quickInput(ctx.win, 8);
        await ctx.win.keyboard.type(typed);
        let rows = [];
        await ctx.waitFor(async () => (rows = (await widget.locator('.quick-input-list .monaco-list-row').allInnerTexts()).map(r => r.replace(/\s+/g, ' ').trim())).length > 0, 5, 200);
        await ctx.win.keyboard.press('Escape');
        return rows;
    }
    /** A command by its (translated) title in the palette */
    async function runPalette(ctx, title) {
        await ctx.win.keyboard.press('Control+Shift+p');
        await ctx.L.quickInput(ctx.win, 8);
        await ctx.win.keyboard.type(title);
        await ctx.L.pickQuick(ctx.win, new RegExp(escapeRegExp(title)), 10);
    }
    /** A webview frame for which `probe(frame)` is true (within `seconds`) */
    async function frameWhere(ctx, probe, seconds = 30) {
        let found;
        await ctx.waitFor(async () => {
            for (const f of ctx.win.frames()) if (await probe(f).catch(() => false)) { found = f; return true; }
            return false;
        }, seconds);
        return found;
    }

    return {
        id: ID, title: `VS Code in ${name}`, from: 'contoso',
        launch: { csharp: true, locale: code, ownHome: true },
        leaves: 'Contoso built, the language pack in the profile',
        steps: [
            {
                id: `${ID}.1`, title: `The language pack is registered; the activity bar entry and the side bar's title are ${name}`, budget: 120,
                tour: {
                    do: `Install the ${name} language pack, set the display language to **${code}** and restart; open the Solution Explorer.`,
                    expect: `Its activity bar entry and the side bar's title are ${name}; the tree shows Contoso.`,
                    doc: 'docs/README.md',
                },
                run: async ctx => { ctx.state.tree = await langTree(ctx); await shot(ctx, 'solution-explorer'); },
                expect: [
                    {
                        id: `${ID}.1/language-pack-registered`,
                        check: async ctx => {
                            const file = join(ctx.ws.work, 'profile', 'languagepacks.json');
                            const content = existsSync(file) ? readFileSync(file, 'utf8') : '';
                            return { ok: content.includes(`"${code}"`), detail: content.slice(0, 200) };
                        },
                    },
                    {
                        id: `${ID}.1/side-bar-title`,
                        check: async ctx => {
                            const title = nls(ctx, 'view.shinobi-solution-webview.name');
                            const headers = (await ctx.win.locator('.part.sidebar .title-label, .part.sidebar .pane-header .title').allInnerTexts()).map(t => t.trim());
                            return { ok: headers.some(h => h.toUpperCase().includes(title.toUpperCase())), detail: json(headers) };
                        },
                    },
                ],
            },
            {
                id: `${ID}.2`, title: `The palette lists the commands with their ${name} titles, also when typed in English`, budget: 60,
                tour: {
                    do: `Press **Ctrl+Shift+P**, type the ${name} title of Open NuGet Package Manager for Solution, then its English title.`,
                    expect: `Both list **.NET: <the ${name} title>**.`,
                },
                run: async ctx => {
                    ctx.state.title = nls(ctx, 'command.shinobi.openNuGetManagerForSolution.title');
                    ctx.state.typed = await paletteRows(ctx, ctx.state.title);
                    ctx.state.english = await paletteRows(ctx, 'Open NuGet Package Manager for Solution');
                },
                expect: [
                    { id: `${ID}.2/${LANG}-title`, check: async ctx => ({ ok: ctx.state.typed.some(r => r.includes(`.NET: ${ctx.state.title}`)), detail: json(ctx.state.typed.slice(0, 5)) }) },
                    { id: `${ID}.2/found-in-english`, check: async ctx => ({ ok: ctx.state.english.some(r => r.includes(ctx.state.title)), detail: json(ctx.state.english.slice(0, 5)) }) },
                ],
            },
            {
                id: `${ID}.3`, title: `A project's context menu is ${name}`, budget: 60,
                tour: { do: 'Right-click **Shop.Web**.', expect: `Build, Rebuild, Rename and Properties in ${name}; none of them in English.`, doc: 'docs/context-menus.md' },
                run: async ctx => {
                    const tree = await langTree(ctx);
                    await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                    await ctx.L.rowByName(tree, 'Shop.Web').click({ button: 'right' });
                    await ctx.win.locator('.context-view .monaco-menu:visible').first().waitFor({ timeout: 8000 });
                    ctx.state.labels = await menuLabels(ctx);
                    await shot(ctx, 'project-context-menu');
                    await ctx.win.keyboard.press('Escape');
                },
                expect: [
                    {
                        id: `${ID}.3/menu-${LANG}`,
                        check: async ctx => {
                            const wanted = ['build', 'rebuild', 'rename', 'properties'].map(c => nls(ctx, `command.shinobi.solutionExplorer.${c}.title`));
                            return { ok: wanted.every(w => ctx.state.labels.includes(w)), detail: `${json(wanted)} in ${json(ctx.state.labels)}` };
                        },
                    },
                    { id: `${ID}.3/no-english`, check: async ctx => ({ ok: !ctx.state.labels.some(l => english(['Build', 'Rebuild', 'Rename', 'Properties']).includes(l)), detail: json(ctx.state.labels) }) },
                ],
            },
            {
                id: `${ID}.4`, title: `The Settings editor describes a setting in ${name}`, budget: 60,
                tour: { do: 'Press **Ctrl+,** and search for `shinobi.solutionExplorer.previewSelectedItems`.', expect: `Its description is ${name}.`, doc: 'docs/settings.md' },
                run: async ctx => {
                    await ctx.win.keyboard.press('Control+,');
                    await ctx.win.locator('.settings-editor').first().waitFor({ timeout: 15000 });
                    // the search box takes the focus a moment after the editor shows
                    await ctx.waitFor(async () => await ctx.win.locator('.settings-editor .suggest-input-container .monaco-editor.focused, .settings-editor .search-container textarea:focus').count() > 0, 5, 200);
                    await ctx.win.keyboard.type('shinobi.solutionExplorer.previewSelectedItems');
                    const description = ctx.win.locator('.settings-editor .setting-item-contents .setting-item-description').first();
                    ctx.state.start = nls(ctx, 'config.shinobi.solutionExplorer.previewSelectedItems.markdownDescription').replace(/[`*]/g, '').slice(0, 12);
                    await ctx.waitFor(async () => (ctx.state.description = await text(description)).includes(ctx.state.start), 20);
                    await shot(ctx, 'settings-editor');
                    await fresh(ctx);
                },
                expect: [{ id: `${ID}.4/setting-description`, check: async ctx => ({ ok: ctx.state.description.includes(ctx.state.start), detail: ctx.state.description }) }],
            },
            {
                id: `${ID}.5`, title: `The tree's toolbar is ${name}`, budget: 60,
                tour: { do: 'Look at the Solution Explorer\'s toolbar (hover its buttons).', expect: `Show All Files, Collapse All and Sync with Active Document in ${name}.`, doc: 'docs/solution-explorer.md' },
                run: async ctx => { ctx.state.buttons = await ctx.L.solutionToolbar(ctx.win, await langTree(ctx)).names(); },
                expect: [
                    {
                        id: `${ID}.5/toolbar-${LANG}`,
                        check: async ctx => {
                            const wanted = ['Show All Files', 'Collapse All', 'Sync with Active Document'].map(k => tr(ctx, k));
                            return { ok: wanted.every(w => ctx.state.buttons.some(b => b?.startsWith(w))), detail: `${json(wanted)} in ${json(ctx.state.buttons)}` };
                        },
                    },
                    { id: `${ID}.5/no-english`, check: async ctx => ({ ok: !ctx.state.buttons.some(b => english(['Show All Files', 'Collapse All']).includes(b)), detail: json(ctx.state.buttons) }) },
                ],
            },
            {
                id: `${ID}.6`, title: `After a build a row's problems, its hint and the Error List are ${name}`, budget: 1200,
                tour: {
                    do: 'Press **Ctrl+Shift+B**; rest the mouse on **Shop.Core**; open the Error List from the palette.',
                    expect: `Shop.Core says "2 warnings" in ${name} to a screen reader (its name stays English), the hint links to the Error List in ${name}; the Error List's counts and columns are ${name}.`,
                    doc: 'docs/error-list.md',
                },
                run: async ctx => {
                    const { win, L } = ctx;
                    // not during the C# server's own restore of the fresh copy (Windows CI 51695117754: a build during it failed with 1 error,
                    // no Shop.Core.dll). steps-lib's csharpSettled reads the server's English log lines, which are in the display language here: wait for the
                    // restore's result instead, every project's obj/project.assets.json
                    const projects = ['src/Shop.Api', 'src/Shop.Core', 'src/Shop.Generators', 'src/Shop.Web', 'src/Shop.Worker', 'tests/Shop.Core.Tests'];
                    if (!await ctx.waitFor(() => projects.every(p => existsSync(ctx.at(p, 'obj', 'project.assets.json'))), 480, 1000)) ctx.note('the C# server\'s restore wrote no project.assets.json for every project');
                    await win.locator('.part.editor').first().click({ position: { x: 600, y: 300 } });
                    await win.keyboard.press('Control+Shift+b');
                    if (!await ctx.waitFor(() => contosoOutputs().every(p => existsSync(ctx.at(p))), 600, 1000)) throw new Error('the build wrote not every project\'s output (Shop.Core.dll and the rest)');
                    const tree = await langTree(ctx);
                    await L.expandPath(win, tree, ['Contoso', 'src']);
                    const row = L.rowByName(tree, 'Shop.Core');
                    // what the squiggle shows, for a screen reader: a visually hidden text after the name (since the accessibility pass, #94);
                    // the warnings arrive one by one after the build (the row says 1 个警告 for a moment)
                    ctx.state.expected = `, ${tr(ctx, '{0} warnings', 2)}`;
                    const said = async () => ((await row.locator('.visually-hidden').first().textContent({ timeout: 1000 }).catch(() => '')) ?? '').trim();
                    await ctx.waitFor(async () => (ctx.state.label = await said()) === ctx.state.expected, 90);
                    // The hint opens over the name (not the whole row): hovered until it shows
                    const hint = tree.locator('.diagnostics-hint');
                    await ctx.waitFor(async () => {
                        await row.locator('.node-name').first().hover({ timeout: 2000 }).catch(() => {});
                        return hint.isVisible().catch(() => false);
                    }, 20, 250);
                    ctx.state.hint = await text(hint);
                    ctx.state.hintLink = await tree.locator('.diagnostics-hint-link').getAttribute('title').catch(() => '');
                    await L.mouseOffTree(win, tree);
                    await L.closeHint(win, tree);
                    await runPalette(ctx, nls(ctx, 'command.shinobi.errorList.show.title'));
                    const list = await frameWhere(ctx, async f => await f.locator('.toolbar .toggle').count() > 0);
                    ctx.state.toggles = list ? (await list.locator('.toolbar .toggle').allInnerTexts()).map(t => t.trim()) : [];
                    ctx.state.headers = list ? (await list.locator('thead th').allInnerTexts()).map(t => t.trim()) : [];
                    await shot(ctx, 'error-list');
                },
                expect: [
                    { id: `${ID}.6/row-warnings`, check: async ctx => ({ ok: ctx.state.label === ctx.state.expected, detail: ctx.state.label }) },
                    { id: `${ID}.6/hint-${LANG}`, check: async ctx => ({ ok: ctx.state.hint.includes(tr(ctx, '{0} warnings', 2)) && ctx.state.hintLink === tr(ctx, 'Show the warnings in the Error List'), detail: `${ctx.state.hint} / ${ctx.state.hintLink}` }) },
                    { id: `${ID}.6/error-list-counts`, check: async ctx => ({ ok: ctx.state.toggles.includes(tr(ctx, '{0} Warnings', 2)) && ctx.state.toggles.includes(tr(ctx, '{0} Errors', 0)), detail: json(ctx.state.toggles) }) },
                    { id: `${ID}.6/error-list-columns`, check: async ctx => ({ ok: ['Code', 'Description', 'Project', 'File'].every(k => ctx.state.headers.some(h => h.startsWith(tr(ctx, k)))), detail: json(ctx.state.headers) }) },
                ],
            },
            {
                id: `${ID}.7`, title: `The NuGet manager's tabs are ${name}`, budget: 120,
                tour: { do: `Run Open NuGet Package Manager for Solution (its ${name} title) from the palette.`, expect: `Browse, Installed, Updates, Consolidate and Include prerelease in ${name}.`, doc: 'docs/nuget.md' },
                run: async ctx => {
                    await fresh(ctx);
                    await runPalette(ctx, nls(ctx, 'command.shinobi.openNuGetManagerForSolution.title'));
                    const tabs = ['Browse', 'Installed', 'Updates', 'Consolidate'].map(k => tr(ctx, k));
                    const page = await ctx.L.findFrame(ctx.win, new RegExp(tabs.slice(0, 3).join('\\s+')), 60);
                    ctx.state.tabs = tabs;
                    // Consolidate shows once the manager knows the solution has more than one project
                    ctx.state.body = '';
                    if (page) await ctx.waitFor(async () => { ctx.state.body = await text(page.locator('body')); return tabs.every(tab => ctx.state.body.includes(tab)); }, 30);
                    ctx.state.page = !!page;
                    await shot(ctx, 'nuget-manager');
                    await fresh(ctx);
                },
                expect: [
                    { id: `${ID}.7/tabs-${LANG}`, check: async ctx => ({ ok: ctx.state.page && ctx.state.tabs.every(tab => ctx.state.body.includes(tab)), detail: (ctx.state.body ?? '').slice(0, 300) }) },
                    { id: `${ID}.7/include-prerelease`, check: async ctx => ({ ok: (ctx.state.body ?? '').includes(tr(ctx, 'Include prerelease')), detail: (ctx.state.body ?? '').slice(0, 300) }) },
                    { id: `${ID}.7/no-english`, check: async ctx => ({ ok: ctx.state.page && !/\bBrowse\b|\bInstalled\b/.test(ctx.state.body), detail: (ctx.state.body ?? '').slice(0, 300) }) },
                ],
            },
            {
                id: `${ID}.8`, title: `Project Properties: the tab's title and its pages are ${name}`, budget: 120,
                tour: { do: `Right-click **Shop.Web** > Properties (its ${name} label).`, expect: `The tab "Shop.Web Properties" (as the translation has it) with Application, Build, Package and Debug in ${name}.`, doc: 'docs/project-properties.md' },
                run: async ctx => {
                    const tree = await langTree(ctx);
                    await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                    await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', [nls(ctx, 'command.shinobi.solutionExplorer.properties.title')]);
                    const configuration = escapeRegExp(tr(ctx, 'Configuration: {0}', 'Debug')).replace(/ /g, '\\s*');
                    const page = await ctx.L.findFrame(ctx.win, new RegExp(`Shop\\.Web\\s+${configuration}`), 40) ?? await ctx.L.findFrame(ctx.win, new RegExp(escapeRegExp(tr(ctx, 'Application'))), 5);
                    ctx.state.pages = page ? (await page.getByRole('tab').allTextContents()).map(t => t.trim()) : [];
                    ctx.state.tabs = (await ctx.win.locator('.tabs-container .tab .label-name').allTextContents()).map(t => t.trim());
                    await shot(ctx, 'project-properties');
                    await fresh(ctx);
                },
                expect: [
                    { id: `${ID}.8/tab-title`, check: async ctx => ({ ok: ctx.state.tabs.includes(tr(ctx, '{0} Properties', 'Shop.Web')), detail: json(ctx.state.tabs) }) },
                    { id: `${ID}.8/pages`, check: async ctx => ({ ok: ctx.state.pages.join(',') === ['Application', 'Build', 'Package', 'Debug'].map(k => tr(ctx, k)).join(','), detail: json(ctx.state.pages) }) },
                ],
            },
            {
                id: `${ID}.9`, title: `The Add New Item wizard is ${name}`, budget: 120,
                tour: { do: `Right-click **Shop.Web > Pages** > Add > New Item... (their ${name} labels).`, expect: `The wizard's title, search box and Add button are ${name}.`, doc: 'docs/templates.md' },
                run: async ctx => {
                    const tree = await langTree(ctx);
                    await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Web']);
                    await ctx.L.contextMenu(ctx.win, tree, 'Pages', [nls(ctx, 'submenu.shinobi.solutionExplorer.addToFolder.label'), nls(ctx, 'command.shinobi.solutionExplorer.addNewItem.title')]);
                    const wizard = await ctx.L.findFrame(ctx.win, new RegExp(escapeRegExp(tr(ctx, 'Add New Item to {0}', 'XX').split('XX')[0])), 60);
                    ctx.state.wizard = !!wizard;
                    ctx.state.search = wizard ? await wizard.getByPlaceholder(tr(ctx, 'Search templates')).count() : 0;
                    ctx.state.buttons = wizard ? await wizard.getByRole('button').allInnerTexts() : [];
                    await shot(ctx, 'add-new-item');
                    await fresh(ctx);
                },
                expect: [
                    { id: `${ID}.9/title`, check: async ctx => ({ ok: ctx.state.wizard, detail: `no frame with the ${name} title` }) },
                    { id: `${ID}.9/search-box`, check: async ctx => ({ ok: ctx.state.search > 0, detail: `${ctx.state.search} search box(es) "${tr(ctx, 'Search templates')}"` }) },
                    { id: `${ID}.9/add-button`, check: async ctx => ({ ok: ctx.state.buttons.map(b => b.trim()).includes(tr(ctx, 'Add')), detail: json(ctx.state.buttons) }) },
                ],
            },
            {
                id: `${ID}.10`, title: `The Options tab: page names and descriptions ${name}, setting keys English`, budget: 90,
                tour: { do: `Run .NET: Options (its ${name} title); open Projects and Solutions > General.`, expect: `The page names and Preview Selected Items' description are ${name}; the setting key stays English.`, doc: 'docs/settings.md' },
                run: async ctx => {
                    await runPalette(ctx, nls(ctx, 'command.shinobi.options.open.title'));
                    const options = await frameWhere(ctx, async f => f.url().includes('fake.html') && await f.getByRole('tree', { name: tr(ctx, 'Options pages') }).count() > 0);
                    ctx.state.options = !!options;
                    if (options) {
                        const projects = tr(ctx, 'Projects and Solutions');
                        await options.getByRole('treeitem', { name: projects }).getByRole('treeitem', { name: tr(ctx, 'General') }).click();
                        ctx.state.wantedHeading = `${projects} > ${tr(ctx, 'General')}`;
                        await ctx.waitFor(async () => (ctx.state.heading = await text(options.getByRole('heading', { level: 2 }))) === ctx.state.wantedHeading, 10, 200);
                        ctx.state.body = await text(options.locator('body'));
                    }
                    await shot(ctx, 'options');
                    await fresh(ctx);
                },
                expect: [
                    { id: `${ID}.10/opens`, check: async ctx => ({ ok: ctx.state.options, detail: `no frame with the ${name} tree of pages` }) },
                    { id: `${ID}.10/page-heading`, check: async ctx => ({ ok: ctx.state.heading === ctx.state.wantedHeading, detail: ctx.state.heading }) },
                    {
                        id: `${ID}.10/description-${LANG}`,
                        check: async ctx => {
                            const start = nls(ctx, 'config.shinobi.solutionExplorer.previewSelectedItems.markdownDescription').replace(/[`*]/g, '').slice(0, 12);
                            return { ok: (ctx.state.body ?? '').includes(start), detail: (ctx.state.body ?? '').slice(0, 600) };
                        },
                    },
                    { id: `${ID}.10/key-english`, check: async ctx => ({ ok: (ctx.state.body ?? '').includes('shinobi.solutionExplorer.previewSelectedItems'), detail: (ctx.state.body ?? '').slice(0, 600) }) },
                ],
            },
            {
                id: `${ID}.11`, title: `Add Solution Folder asks in ${name} and refuses a taken name with a ${name} message`, budget: 90,
                tour: { do: `Right-click **Contoso** > Add > New Solution Folder (their ${name} labels); type **src**.`, expect: `The prompt and placeholder are ${name}; the taken name gets a ${name} error message.`, doc: 'docs/solution-explorer.md' },
                run: async ctx => {
                    const tree = await langTree(ctx);
                    await ctx.L.contextMenu(ctx.win, tree, 'Contoso', [nls(ctx, 'submenu.shinobi.solutionExplorer.addToSolution.label'), nls(ctx, 'command.shinobi.solutionExplorer.addSolutionFolder.title')]);
                    const widget = await ctx.L.quickInput(ctx.win, 10);
                    ctx.state.prompt = widget ? await text(widget) : '';
                    ctx.state.placeholder = widget ? await widget.locator('.quick-input-box input').getAttribute('placeholder') : '';
                    await ctx.L.answerInput(ctx.win, 'src');
                    const error = await ctx.L.waitForToast(ctx.win, /src/, 15);
                    ctx.state.message = error ? await text(error) : '';
                    await shot(ctx, 'error-message');
                    await ctx.L.clearToasts(ctx.win);
                },
                expect: [
                    { id: `${ID}.11/prompt`, check: async ctx => ({ ok: ctx.state.prompt.includes(tr(ctx, 'Enter solution folder name')), detail: ctx.state.prompt }) },
                    { id: `${ID}.11/placeholder`, check: async ctx => ({ ok: ctx.state.placeholder === tr(ctx, 'Solution folder name'), detail: ctx.state.placeholder }) },
                    { id: `${ID}.11/error-${LANG}`, check: async ctx => ({ ok: ctx.state.message.includes(tr(ctx, 'Error adding solution folder: {0}', '').trim()) && !/already exists/i.test(ctx.state.message), detail: ctx.state.message }) },
                ],
            },
            {
                id: `${ID}.12`, title: `Ctrl+. on an interface offers Convert interface to abstract class... in ${name}; its form is ${name}; Cancel changes nothing`, budget: 420,
                tour: {
                    do: `Open **IDiscount.cs**, put the cursor on **IDiscount**, press **Ctrl+.** and pick the ${name} "Convert interface to abstract class..."; click Cancel (its ${name} label).`,
                    expect: `The entry and the form's heading and buttons are ${name} (the extension's own, not the server's English); the file is unchanged.`,
                    doc: 'docs/enhanced-refactorings.md#convert-abstract-class--interface',
                },
                run: async ctx => {
                    const r = await R();
                    const { win, ws } = ctx;
                    if (!await r.waitForCSharp(ws, win)) ctx.note('the C# server did not report the solution loaded');
                    const entry = new RegExp(`^${escapeRegExp(tr(ctx, 'Convert interface to abstract class...'))}`);
                    await r.cursorOnName(win, ws, IDISCOUNT, 'public interface IDiscount', 'IDiscount');
                    ctx.state.items = await r.codeActions(win, entry, 15);
                    await win.keyboard.press('Escape');
                    ctx.state.before = readFileSync(ctx.at(IDISCOUNT), 'utf8');
                    await r.runCodeAction(win, entry, 10);
                    const heading = new RegExp(escapeRegExp(tr(ctx, 'Convert to Abstract Class')));
                    const frame = await r.refactorForm(win, heading);
                    ctx.state.heading = await text(frame.locator('h1'));
                    ctx.state.buttons = (await frame.locator('.footer button').allInnerTexts()).map(label => label.trim());
                    await shot(ctx, 'refactor-form');
                    await r.clickClosing(frame.getByRole('button', { name: tr(ctx, 'Cancel'), exact: true }));
                    ctx.state.closed = await r.formClosed(win, heading);
                    await fresh(ctx);
                },
                expect: [
                    { id: `${ID}.12/entry-${LANG}`, check: async ctx => ({ ok: ctx.state.items.some(i => i.startsWith(tr(ctx, 'Convert interface to abstract class...'))) && !ctx.state.items.some(i => /^Convert interface to abstract class/.test(i)), detail: json(ctx.state.items) }) },
                    { id: `${ID}.12/form-heading`, check: async ctx => ({ ok: ctx.state.heading === tr(ctx, 'Convert to Abstract Class'), detail: ctx.state.heading }) },
                    { id: `${ID}.12/form-buttons`, check: async ctx => ({ ok: ctx.state.buttons.includes(tr(ctx, 'Cancel')) && !ctx.state.buttons.includes('Cancel'), detail: json(ctx.state.buttons) }) },
                    { id: `${ID}.12/cancel-changes-nothing`, check: async ctx => ({ ok: ctx.state.closed && readFileSync(ctx.at(IDISCOUNT), 'utf8') === ctx.state.before, detail: `closed ${ctx.state.closed}` }) },
                ],
            },
            {
                id: `${ID}.13`, title: `Ctrl+. on an abstract class offers Convert abstract class to interface... in ${name}; its form's heading, subtitle, buttons and hint are ${name}; Cancel changes nothing`, budget: 420, detour: true,
                tour: {
                    do: `Add **Shop.Core/Pricing/Shape.cs** with an abstract class Shape; put the cursor on **Shape**, press **Ctrl+.** and pick the ${name} "Convert abstract class to interface..."; click Cancel (its ${name} label).`,
                    expect: `Only the ${name} entry (not the English one); the form says "Shape" and "becomes an interface" in ${name}, with ${name} buttons and hint and no English; the files are unchanged.`,
                    doc: 'docs/enhanced-refactorings.md#convert-abstract-class--interface',
                },
                // check-refactorings-chinese.mjs's first part (on the refactorings fixture's Shape there; here a file of the same shape in
                // Contoso, gone again after the step: a detour)
                run: async ctx => {
                    const r = await R();
                    const { win, ws } = ctx;
                    await fresh(ctx);
                    ctx.record('server-loaded', await r.waitForCSharp(ws, win));
                    writeFileSync(ctx.at(SHAPE), 'namespace Shop.Core.Pricing;\n\npublic abstract class Shape\n{\n    public abstract decimal Area();\n}\n');
                    const english = 'Convert abstract class to interface...';
                    const entry = new RegExp(`^${escapeRegExp(tr(ctx, english))}`);
                    await r.cursorOnName(win, ws, SHAPE, 'public abstract class Shape', 'Shape');
                    // the C# server reads the new file a moment after it is written: codeActions asks again until the entry is there
                    const items = await r.codeActions(win, entry, 15);
                    await win.keyboard.press('Escape');
                    ctx.record(`entry-${LANG}`, items.some(item => entry.test(item)), json(items));
                    ctx.record('not-english', !items.some(item => /^Convert abstract class to interface/.test(item)), json(items));
                    const before = r.snapshot(ws);
                    await r.runCodeAction(win, entry, 10);
                    const heading = new RegExp(escapeRegExp(tr(ctx, 'Convert to Interface')));
                    const frame = await r.refactorForm(win, heading);
                    const h1 = await text(frame.locator('h1'));
                    ctx.record('form-heading', h1 === tr(ctx, 'Convert to Interface'), h1);
                    const subtitle = await text(frame.locator('.subtitle'));
                    ctx.record('form-subtitle', subtitle === `Shape ${tr(ctx, 'becomes an interface')}`, subtitle);
                    const buttons = (await frame.locator('.footer button').allInnerTexts()).map(label => label.trim());
                    ctx.record('form-buttons', json(buttons) === json([tr(ctx, 'Cancel'), tr(ctx, 'Convert')]), json(buttons));
                    const hint = await text(frame.locator('.hint'));
                    ctx.record('form-hint', hint === tr(ctx, 'Enter converts, Esc cancels'), hint);
                    const form = await text(frame.locator('form.rf'));
                    ctx.record('no-english', !/Convert to Interface|\bCancel\b/.test(form), form);
                    await r.clickClosing(frame.getByRole('button', { name: tr(ctx, 'Cancel'), exact: true }));
                    ctx.record('cancel-closes', await r.formClosed(win, heading));
                    await win.waitForTimeout(1000); // deliberate: Cancel writes nothing, so there is no state to wait for; no file may change within it
                    const changed = r.changedSince(ws, before);
                    ctx.record('cancel-changes-nothing', changed.length === 0, json(changed));
                    await fresh(ctx);
                },
                expect: recorded(['server-loaded', `entry-${LANG}`, 'not-english', 'form-heading', 'form-subtitle', 'form-buttons', 'form-hint', 'no-english', 'cancel-closes', 'cancel-changes-nothing']),
            },
            {
                id: `${ID}.14`, title: `F4 on Labels.resx: the Properties tab's header, groups, labels and badges are ${name}`, budget: 180,
                tour: {
                    do: 'Expand **Shop.Web > Resources**; select **Labels.resx** (it opens in the resource editor) and press **F4**.',
                    expect: `The tab's header names Labels.resx and its project in ${name}; Advanced, Build Action, Copy to Output Directory and the Default badge are ${name}.`,
                    doc: 'docs/file-properties.md',
                },
                // check-file-properties-more.mjs's last part (there on a Labels.resx it wrote into Shop.Core; here Contoso's own in Shop.Web)
                run: async ctx => {
                    const { win, L } = ctx;
                    await fresh(ctx);
                    const tree = await langTree(ctx);
                    await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Resources']);
                    const row = L.rowByName(tree, 'Labels.resx').locator('.node-name').first();
                    await row.click();
                    // the selection opens it in the resource editor (Preview Selected Items); F4 then opens the Properties beside it
                    const tabs = async () => (await win.locator('.tabs-container .tab .label-name').allTextContents()).map(t => t.trim());
                    if (!await ctx.waitFor(async () => (await tabs()).includes('Labels.resx'), 30)) ctx.note('Labels.resx did not open in the resource editor');
                    await row.click();
                    await win.keyboard.press('F4');
                    const project = escapeRegExp(tr(ctx, 'Project: {0}', 'Shop.Web')).replace(/ /g, '\\s*');
                    const page = await L.findFrame(win, new RegExp(`Labels\\.resx\\s+${project}`), 60);
                    ctx.record(`header-${LANG}`, !!page, json(await tabs()));
                    if (page) {
                        // MSBuild's answer enables the Build Action
                        await ctx.waitFor(async () => await page.locator('#item-type').isEnabled({ timeout: 1000 }).catch(() => false), 90);
                        const body = await text(page.locator('body'));
                        const wanted = ['Advanced', 'Build Action', 'Copy to Output Directory', 'Default'].map(key => tr(ctx, key));
                        ctx.record('groups-labels-badges', wanted.every(s => body.includes(s)), `${json(wanted)}: ${body.slice(0, 600)}`);
                    }
                    await shot(ctx, 'file-properties');
                    await fresh(ctx);
                },
                expect: recorded([`header-${LANG}`, 'groups-labels-badges']),
            },
        ],
    };
    }
