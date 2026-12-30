// Side tour S-tree-basics: the Solution Explorer's everyday Visual Studio basics on Contoso, without the C# extension (as the checks it
// replaces ran): check-file-nesting.mjs (fileNesting off / default / web, and changed while the window runs), check-vs-basics.mjs (the log,
// Collapse All, Sync with Active Document, type-to-find, Add Existing Item, Edit Project File, Copy Full Path, Open in Terminal, Ctrl+[,
// multi-select Delete / Cut and Paste / Build) and check-nested-projects.mjs (a project inside another project's folder, Directory.Build.props
// and .targets). A side tour, not a part of chapter 2: chapter 2 runs in CI's start job that every lane waits for, and these checks need
// neither the C# extension nor chapter 2's build.
//
// Fixtures -> how they enter the chain: the checks' prepareWorkspace files are written by the steps (setup steps, or the step itself when it
// is a detour); the three launches of check-file-nesting with fileNesting default / off / web are one window whose workspace setting the
// steps change (each a detour: the reset takes the setting and site.min.js out again); check-vs-basics' isolateHome is the side tour's own
// HOME (launch.ownHome: the trash of Delete is below it); check-nested-projects' `dotnet sln add` before the start runs in its setup step.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { focusedRow, fresh, json, quickOpen, rowNames, runIn, tfm } from '../steps-lib.mjs';
import { recorded } from '../steps-lib.mjs';

/** The workspace's .vscode/settings.json with `values` merged in (written in place) */
function setWorkspaceSettings(ctx, values) {
    const file = ctx.at('.vscode/settings.json');
    let current = {};
    try { current = JSON.parse(readFileSync(file, 'utf8')); } catch { current = {}; }
    mkdirSync(ctx.at('.vscode'), { recursive: true });
    writeFileSync(file, JSON.stringify({ ...current, ...values }, null, 2));
}
const selected = async tree => (await tree.locator('.tree-node.selected .node-name').allTextContents()).map(t => t.trim());
const statusBar = ctx => ctx.win.locator('.part.statusbar').innerText().catch(() => '');
const chordWaiting = text => /waiting for second key/i.test(text);
/** Whether the status bar shows a chord waiting for its second key within a second of the first (none: false) */
const chordShows = ctx => ctx.waitFor(async () => chordWaiting(await statusBar(ctx)), 1, 100);
const toolbar = async ctx => ctx.L.solutionToolbar(ctx.win, await ctx.tree());
/** Collapse All (in the toolbar's row or its ... menu) until only the solution's own rows show */
async function collapse(ctx) {
    const tree = await ctx.tree();
    await (await toolbar(ctx)).click('Collapse All');
    await ctx.waitFor(async () => json(await rowNames(tree)) === json(['Contoso', 'Solution Items', 'src', 'tests']) || (await rowNames(tree)).length <= 6, 15, 200);
    await ctx.L.settle(ctx.win, tree, 800, 15000);
}
/** Closes every editor, unsaved ones without saving */
const closeEditors = ctx => fresh(ctx);

// --- check-file-nesting -----------------------------------------------------------------------------------------------------------------

const NESTING_PATH = ['Contoso', 'src', 'Shop.Web', 'Pages', 'wwwroot', 'js'];
/** One mode of check-file-nesting's first loop: the setting written, the rows read once they show the mode's nesting */
async function nestingMode(ctx, mode) {
    writeFileSync(ctx.at('src/Shop.Web/wwwroot/js/site.min.js'), '// minified\n');
    setWorkspaceSettings(ctx, { 'shinobi.solutionExplorer.fileNesting': mode });
    const tree = await ctx.tree();
    const L = ctx.L;
    const info = async () => ({ index: await L.rowInfo(tree, 'Index.cshtml'), code: await L.rowInfo(tree, 'Index.cshtml.cs'), site: await L.rowInfo(tree, 'site.js'), min: await L.rowInfo(tree, 'site.min.js') });
    const shows = ({ index, code, site, min }) => {
        if (!index || !site) return false;
        const pages = mode === 'off' ? code && code.depth === index.depth && !index.expandable : index.expandable && code === null;
        const js = mode === 'web' ? site.expandable && min === null : min && min.depth === site.depth && !site.expandable;
        return pages && js;
    };
    await collapse(ctx);
    await L.expandPath(ctx.win, tree, NESTING_PATH);
    // the setting reaches the tree a moment after the file is written: the rows once they show it (or what they show after 30 s)
    await ctx.waitFor(async () => shows(await info()), 30, 300);
    const { index, code, site, min } = await info();
    if (mode === 'off') {
        ctx.record('next-to-index', !!code && code.depth === index?.depth, JSON.stringify({ index, code }));
        ctx.record('nothing-nested', !!index && !index.expandable);
    } else {
        ctx.record('hidden-under-index', !!index?.expandable && code === null, JSON.stringify({ index, code }));
        await L.expandPath(ctx.win, tree, ['Index.cshtml']);
        let nested;
        await ctx.waitFor(async () => !!(nested = await L.rowInfo(tree, 'Index.cshtml.cs')), 10, 200);
        ctx.record('one-level-deeper', !!nested && nested.depth > index.depth, JSON.stringify({ index, nested }));
    }
    if (mode === 'web') ctx.record('min-nested', !!site?.expandable && min === null, JSON.stringify({ site, min }));
    else ctx.record('min-next-to-site', !!site && !!min && min.depth === site.depth && !site.expandable, JSON.stringify({ site, min }));
}

// --- check-vs-basics --------------------------------------------------------------------------------------------------------------------

const NOTES = Object.fromEntries(['n1', 'n2', 'n3', 'n4', 'n5'].map(n => [`src/Shop.Core/Notes/${n}.txt`, `${n}\n`]));
// A C# file indented by 4 with a line indented twice (line 6) for Ctrl+[
const INDENT = 'namespace Shop.Core;\n\npublic class Outer\n{\n    public int A;\n        public class Indented { }\n}\n';
/** What Add Existing Item copies in: outside the solution (the run's folder above the workspace), twice with the same name */
const extra = (ctx, which) => join(ctx.ws.work, 'extra', which, 'Extra.cs');
const catalogExtra = ctx => ctx.at('src/Shop.Core/Catalog/Extra.cs');
const readText = path => { try { return readFileSync(path, 'utf8'); } catch { return ''; } };
const clipboard = ctx => ctx.app.evaluate(({ clipboard: c }) => c.readText());

// --- check-nested-projects --------------------------------------------------------------------------------------------------------------

const lib = () => `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm()}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`;
const NESTED = () => ({
    'nest/Outer/Outer.csproj': lib(),
    'nest/Outer/Outer.cs': 'namespace Outer;\n\npublic class O { }\n',
    'nest/Outer/Inner/Inner.csproj': lib(),
    'nest/Outer/Inner/Foo.cs': 'namespace Inner;\n\npublic class Foo { }\n',
    'nest/Outer/Inner/Sub/Bar.cs': 'namespace Inner.Sub;\n\npublic class Bar { }\n',
    'src/Shop.Core/Gen/G1.cs': 'namespace Shop.Core.Gen;\n\npublic class G1 { }\n',
    'src/Shop.Worker/Gen/G2.cs': 'namespace Shop.Worker.Gen;\n\npublic class G2 { }\n',
    // An existing Directory.Build.props the projects below src import (edited by S-tree-basics.21)
    'src/Directory.Build.props': '<Project>\n</Project>\n',
});
/** Rows of the same name: the Inner project (the shallowest) and Outer's Inner folder (the deepest) */
const named = async (ctx, name, deeper) => (await ctx.L.rowsNamed(await ctx.tree(), name)).sort((a, b) => deeper ? b.depth - a.depth : a.depth - b.depth)[0]?.locator;
const chevron = locator => locator.locator('.expand-icon').first();
const opened = locator => chevron(locator).evaluate(e => !e.style.transform.includes('rotate(0deg)')).catch(() => false);
/** Clicks the row's chevron and waits until it turned (open or closed as asked) */
async function toggle(ctx, locator, open) {
    await chevron(locator).click();
    await ctx.waitFor(async () => await opened(locator) === open, 10, 200);
}

export default {
    id: 'S-tree-basics', title: 'Solution Explorer basics: file nesting, Visual Studio basics, nested projects', from: 'contoso',
    leaves: 'Contoso with the notes, Extra.cs, Indent.cs and the nested projects Outer and Inner (the side tour ends here)',
    launch: { ownHome: true },
    steps: [
        // --- check-file-nesting ---
        {
            id: 'S-tree-basics.1', title: 'fileNesting off: Index.cshtml.cs and site.min.js sit next to their files', budget: 120, detour: true,
            tour: { do: 'Set `shinobi.solutionExplorer.fileNesting` to `off`; open Shop.Web > Pages and wwwroot > js.', expect: 'Index.cshtml.cs next to Index.cshtml; site.min.js next to site.js.', doc: 'docs/settings.md' },
            run: async ctx => nestingMode(ctx, 'off'),
            expect: recorded(['next-to-index', 'nothing-nested', 'min-next-to-site']),
        },
        {
            id: 'S-tree-basics.2', title: 'fileNesting default: Index.cshtml.cs under Index.cshtml, site.min.js next to site.js', budget: 120, detour: true,
            tour: { do: 'Set `shinobi.solutionExplorer.fileNesting` to `default`; open Pages and js; open **Index.cshtml**.', expect: 'Index.cshtml.cs is nested under Index.cshtml; site.min.js is not nested.', doc: 'docs/settings.md' },
            run: async ctx => nestingMode(ctx, 'default'),
            expect: recorded(['hidden-under-index', 'one-level-deeper', 'min-next-to-site']),
        },
        {
            id: 'S-tree-basics.3', title: 'fileNesting web: site.min.js is nested under site.js too', budget: 120, detour: true,
            tour: { do: 'Set `shinobi.solutionExplorer.fileNesting` to `web`; open Pages and js.', expect: 'Index.cshtml.cs under Index.cshtml, site.min.js under site.js.', doc: 'docs/settings.md' },
            run: async ctx => nestingMode(ctx, 'web'),
            expect: recorded(['hidden-under-index', 'one-level-deeper', 'min-nested']),
        },
        {
            id: 'S-tree-basics.4', title: 'fileNesting changed while the window runs: the open folders keep their children', budget: 120, detour: true,
            tour: { do: 'With fileNesting `default` open Pages and wwwroot > js; set it to `off`.', expect: 'Index.cshtml.cs moves next to Index.cshtml; js still shows site.js, wwwroot css, js and favicon.ico.', doc: 'docs/settings.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                const L = ctx.L;
                setWorkspaceSettings(ctx, { 'shinobi.solutionExplorer.fileNesting': 'default' });
                await collapse(ctx);
                await L.expandPath(ctx.win, tree, NESTING_PATH);
                ctx.record('site-before', await ctx.waitFor(async () => !!await L.rowInfo(tree, 'site.js'), 15, 200));
                setWorkspaceSettings(ctx, { 'shinobi.solutionExplorer.fileNesting': 'off' });
                const nextTo = async () => (await L.rowInfo(tree, 'Index.cshtml.cs'))?.depth === (await L.rowInfo(tree, 'Index.cshtml'))?.depth;
                await ctx.waitFor(nextTo, 40, 300);
                await L.settle(ctx.win, tree, 3000, 40000);
                ctx.record('off-next-to-index', await nextTo());
                ctx.record('open-folders-keep-children', !!await L.rowInfo(tree, 'site.js'));
                ctx.record('wwwroot-children', !!await L.rowInfo(tree, 'css') && !!await L.rowInfo(tree, 'js') && !!await L.rowInfo(tree, 'favicon.ico'));
            },
            expect: recorded(['site-before', 'off-next-to-index', 'open-folders-keep-children', 'wwwroot-children']),
        },

        // --- check-vs-basics ---
        {
            id: 'S-tree-basics.5', title: 'Setup: notes, a badly indented C# file, two Extra.cs outside the solution', budget: 60,
            tour: { do: '(Shop.Core/Notes/n1-n5.txt, Shop.Core/Indent.cs; extra/first/Extra.cs and extra/second/Extra.cs next to the workspace folder)', expect: 'The files are there.' },
            run: async ctx => {
                for (const [path, text] of Object.entries({ ...NOTES, 'src/Shop.Core/Indent.cs': INDENT })) {
                    mkdirSync(join(ctx.at(path), '..'), { recursive: true });
                    writeFileSync(ctx.at(path), text);
                }
                for (const which of ['first', 'second']) {
                    mkdirSync(join(ctx.ws.work, 'extra', which), { recursive: true });
                    writeFileSync(extra(ctx, which), `namespace Shop.Core.Catalog;\n\npublic class Extra { } // ${which}\n`);
                }
            },
            expect: [{ id: 'S-tree-basics.5/written', check: async ctx => ({ ok: existsSync(ctx.at('src/Shop.Core/Notes/n5.txt')) && existsSync(extra(ctx, 'second')), detail: ctx.ws.work }) }],
        },
        {
            id: 'S-tree-basics.6', title: '.NET: Show Log, then Developer: Set Log Level... > Trace', budget: 120,
            tour: { do: 'Run **.NET: Show Log**; then **Developer: Set Log Level...** > Shinobi .NET Studio > **Trace**, click **Refresh**.', expect: 'Output > Shinobi .NET Studio with [info] lines, no [debug]/[trace] until Trace adds them.', doc: 'docs/troubleshooting.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await L.runCommand(win, '.NET: Show Log');
                const output = win.locator('.part.panel .output-view, .part.panel .monaco-editor').first();
                const outputText = async () => (await win.locator('.part.panel .view-lines').allInnerTexts().catch(() => [])).join('\n');
                ctx.record('show-log-opens-output', await ctx.waitFor(() => output.isVisible().catch(() => false), 15, 250));
                const channel = async () => (await win.locator('.part.panel select, .part.panel .monaco-select-box, .part.panel [aria-label*="Output"]').allInnerTexts().catch(() => [])).join(' ')
                    + (await win.locator('.part.panel select').evaluateAll(s => s.map(e => e.options[e.selectedIndex]?.text ?? '')).catch(() => [])).join(' ');
                const onChannel = await ctx.waitFor(async () => /Shinobi \.NET Studio/.test(await channel()), 10, 250);
                ctx.record('shinobi-channel', onChannel, await channel());
                ctx.record('info-lines', await ctx.waitFor(async () => /\[info\]/.test(await outputText()), 15, 250), (await outputText()).slice(0, 300));
                ctx.record('no-debug-at-default', !/\[(debug|trace)\]/.test(await outputText()), (await outputText()).slice(0, 300));

                await L.runCommand(win, 'Developer: Set Log Level...');
                await L.pickQuick(win, /Shinobi \.NET Studio/);
                await L.pickQuick(win, /^Trace/);
                // something that logs once the level is set (the tree read again): Refresh until a debug or trace line comes
                let seen = false;
                for (let i = 0; i < 6 && !seen; i++) {
                    await L.solutionToolbar(win, tree).click('Refresh').catch(() => {});
                    await L.runCommand(win, '.NET: Show Log');
                    seen = await ctx.waitFor(async () => /\[(debug|trace)\]/.test(await outputText()), 5, 250);
                }
                ctx.record('trace-adds-debug', seen, (await outputText()).slice(-400));
                await win.keyboard.press('Control+j'); // the panel closes again
            },
            expect: recorded(['show-log-opens-output', 'shinobi-channel', 'info-lines', 'no-debug-at-default', 'trace-adds-debug']),
        },
        {
            id: 'S-tree-basics.7', title: 'Collapse All; Sync with Active Document by Ctrl+[, S, the toolbar and the palette', budget: 180,
            tour: {
                do: 'Open Pages and Shop.Core.Tests, **Collapse All**; Ctrl+P **BulkDiscount.cs**, **Ctrl+Alt+L**, **Ctrl+[**, **S**; Collapse All, open Index.cshtml.cs, toolbar **Sync with Active Document**; Collapse All, open Worker.cs, **.NET: Sync with Active Document**.',
                expect: 'Collapse All leaves the solution and its top rows; each sync reveals and selects the open file (the nested Index.cshtml.cs too).',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Pages']);
                await L.expandPath(win, tree, ['Contoso', 'tests', 'Shop.Core.Tests']);
                const before = await ctx.waitFor(async () => (await rowNames(tree)).includes('Index.cshtml') && (await rowNames(tree)).includes('Catalog'), 15, 250);
                ctx.record('before-open', before, json(await rowNames(tree)));
                await L.solutionToolbar(win, tree).click('Collapse All');
                const top = ['Contoso', 'Solution Items', 'src', 'tests'];
                ctx.record('collapse-all-top-rows', await ctx.waitFor(async () => json(await rowNames(tree)) === json(top), 15, 250), json(await rowNames(tree)));

                // a file three folders down in Shop.Core, opened with Ctrl+P; the tree does not follow (trackActiveItem is off)
                await quickOpen(ctx, 'src/Shop.Core/Pricing/Discounts/BulkDiscount.cs');
                ctx.record('bulkdiscount-open', (await L.editorTabs(win)).includes('BulkDiscount.cs'), json(await L.editorTabs(win)));
                await L.settle(win, tree, 1000, 10000);
                ctx.record('tree-did-not-follow', !(await rowNames(tree)).includes('BulkDiscount.cs'), json(await rowNames(tree)));
                // the tree focused (Ctrl+Alt+L), then Visual Studio's chord
                await win.keyboard.press('Control+Alt+l');
                await ctx.waitFor(() => tree.evaluate(() => document.hasFocus()).catch(() => false), 10, 200);
                await win.keyboard.press('Control+BracketLeft');
                await win.keyboard.press('s');
                const revealed = await ctx.waitFor(async () => (await selected(tree)).includes('BulkDiscount.cs'), 15, 250);
                ctx.record('chord-reveals', revealed, `selected ${json(await selected(tree))}, rows ${json(await rowNames(tree))}`);
                const path = await rowNames(tree);
                ctx.record('through-discounts', ['Shop.Core', 'Pricing', 'Discounts', 'BulkDiscount.cs'].every(n => path.includes(n)), json(path));
                const row = L.rowByName(tree, 'BulkDiscount.cs');
                const inView = await ctx.waitFor(() => row.evaluate(e => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; }, undefined, { timeout: 1000 }).catch(() => false), 5, 200);
                ctx.record('scrolled-into-view', inView);

                // the toolbar's Sync button after another Collapse All
                await collapse(ctx);
                await quickOpen(ctx, 'src/Shop.Web/Pages/Index.cshtml.cs');
                await L.solutionToolbar(win, tree).click('Sync with Active Document');
                ctx.record('toolbar-sync-nested', await ctx.waitFor(async () => (await selected(tree)).includes('Index.cshtml.cs'), 15, 250), json(await selected(tree)));

                // and the palette's .NET: Sync with Active Document, from the editor
                await collapse(ctx);
                await quickOpen(ctx, 'src/Shop.Worker/Worker.cs');
                await L.runCommand(win, '.NET: Sync with Active Document');
                ctx.record('palette-sync', await ctx.waitFor(async () => (await selected(tree)).includes('Worker.cs'), 15, 250), json(await selected(tree)));
                await closeEditors(ctx);
            },
            expect: recorded(['before-open', 'collapse-all-top-rows', 'bulkdiscount-open', 'tree-did-not-follow', 'chord-reveals', 'through-discounts', 'scrolled-into-view', 'toolbar-sync-nested', 'palette-sync']),
        },
        {
            id: 'S-tree-basics.8', title: 'Type-to-find, Home and End in the tree', budget: 90,
            tour: { do: 'Open Contoso > src; press **Home**, type **Sh**, press **End**; after a second **Home** and **t**.', expect: 'Home focuses Contoso, "Sh" Shop.Api, End the last row, "t" the tests folder.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await collapse(ctx);
                await L.expandPath(win, tree, ['Contoso', 'src']);
                await L.settle(win, tree, 1000, 15000);
                // expandPath clicked src: the tree has the keyboard focus
                await win.keyboard.press('Home');
                ctx.record('home-first-row', await ctx.waitFor(async () => await focusedRow(tree) === 'Contoso', 10, 200), await focusedRow(tree));
                await win.keyboard.type('Sh', { delay: 80 });
                ctx.record('sh-finds-shop-api', await ctx.waitFor(async () => await focusedRow(tree) === 'Shop.Api', 10, 200), await focusedRow(tree));
                await win.keyboard.press('End');
                const all = await rowNames(tree);
                ctx.record('end-last-row', await ctx.waitFor(async () => await focusedRow(tree) === all.at(-1), 10, 200), `${await focusedRow(tree)} / ${all.at(-1)}`);
                // the typed text is forgotten after a second (SolutionTree.tsx): Home, then "t" once that passed
                const typedAt = Date.now();
                await ctx.waitFor(() => Date.now() - typedAt > 1200, 3, 100);
                await win.keyboard.press('Home');
                await win.keyboard.type('t');
                ctx.record('t-finds-tests', await ctx.waitFor(async () => await focusedRow(tree) === 'tests', 10, 200), await focusedRow(tree));
            },
            expect: recorded(['home-first-row', 'sh-finds-shop-api', 'end-last-row', 't-finds-tests']),
        },
        {
            id: 'S-tree-basics.9', title: 'Add Existing Item copies a file in; the same name again asks to replace it', budget: 150,
            tour: { do: 'Right-click **Catalog** > **Add** > **Existing Item...**, pick extra/first/Extra.cs; again with extra/second/Extra.cs: **Cancel**, then once more: **Replace**.', expect: 'Extra.cs copied into Catalog; the second asks "A file with the name \'Extra.cs\' already exists..."; Cancel keeps the first, Replace overwrites it; one Extra.cs row.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Catalog']);
                await L.settle(win, tree, 1000, 15000);
                const target = catalogExtra(ctx);
                await L.contextMenu(win, tree, 'Catalog', ['Add', 'Existing Item...']);
                await L.answerFileDialog(win, extra(ctx, 'first'));
                ctx.record('copies-into-folder', await ctx.waitFor(() => existsSync(target), 15, 250));
                ctx.record('with-its-text', (await ctx.file('src/Shop.Core/Catalog/Extra.cs', /first/, 15)).ok, readText(target));
                ctx.record('row-under-catalog', await ctx.waitFor(async () => (await rowNames(tree)).includes('Extra.cs'), 15, 250), json(await rowNames(tree)));

                await L.contextMenu(win, tree, 'Catalog', ['Add', 'Existing Item...']);
                await L.answerFileDialog(win, extra(ctx, 'second'));
                let question = await L.modal(win);
                ctx.record('asks-to-replace', /A file with the name 'Extra\.cs' already exists\. Do you want to replace it\?/.test(question?.text ?? ''), question?.text);
                await question?.press('Cancel');
                // Cancel writes nothing: the file is still the first one once the dialog is gone
                await ctx.waitFor(async () => !await win.locator('.monaco-dialog-box').isVisible().catch(() => false), 10, 200);
                ctx.record('cancel-leaves-it', /first/.test(readText(target)), readText(target));

                await L.contextMenu(win, tree, 'Catalog', ['Add', 'Existing Item...']);
                await L.answerFileDialog(win, extra(ctx, 'second'));
                question = await L.modal(win);
                await question?.press('Replace');
                ctx.record('replace-overwrites', (await ctx.file('src/Shop.Core/Catalog/Extra.cs', /second/, 10)).ok, readText(target));
                await L.settle(win, tree, 1000, 10000);
                ctx.record('one-extra-row', (await rowNames(tree)).filter(n => n === 'Extra.cs').length === 1, json(await rowNames(tree)));
            },
            expect: recorded(['copies-into-folder', 'with-its-text', 'row-under-catalog', 'asks-to-replace', 'cancel-leaves-it', 'replace-overwrites', 'one-extra-row']),
        },
        {
            id: 'S-tree-basics.10', title: 'Edit Project File opens the .csproj as text', budget: 60,
            tour: { do: 'Right-click **Shop.Core** > **Edit Project File**.', expect: 'Shop.Core.csproj opens in the text editor.', doc: 'docs/context-menus.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await L.contextMenu(win, tree, 'Shop.Core', ['Edit Project File']);
                ctx.record('opens-csproj', await ctx.waitFor(async () => (await L.editorTabs(win)).includes('Shop.Core.csproj'), 15, 250), json(await L.editorTabs(win)));
                const text = async () => (await win.locator('.editor-instance .view-lines').first().innerText().catch(() => '')).replace(/\u00a0/g, ' ');
                ctx.record('as-text', await ctx.waitFor(async () => /Project Sdk=/.test(await text()), 10, 250), (await text()).slice(0, 200));
                await closeEditors(ctx);
            },
            expect: recorded(['opens-csproj', 'as-text']),
        },
        {
            id: 'S-tree-basics.11', title: 'Copy Full Path on a folder and on a file', budget: 60,
            tour: { do: 'Right-click **Catalog** > **Copy Full Path**; right-click **Product.cs** > **Copy Full Path**.', expect: 'The clipboard has the folder\'s, then the file\'s full path.', doc: 'docs/context-menus.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await ctx.app.evaluate(({ clipboard: c }) => c.writeText('nothing yet'));
                await L.contextMenu(win, tree, 'Catalog', ['Copy Full Path']);
                const folder = ctx.at('src/Shop.Core/Catalog');
                let text = '';
                ctx.record('folder-path', await ctx.waitFor(async () => (text = await clipboard(ctx)) && L.samePath(text, folder), 10, 250), text);
                await L.contextMenu(win, tree, 'Product.cs', ['Copy Full Path']);
                const file = ctx.at('src/Shop.Core/Catalog/Product.cs');
                ctx.record('file-path', await ctx.waitFor(async () => (text = await clipboard(ctx)) && L.samePath(text, file), 10, 250), text);
            },
            expect: recorded(['folder-path', 'file-path']),
        },
        {
            // Visual Studio's spelling, not VS Code's c:\... (#65); the old check asked it on Windows only
            id: 'S-tree-basics.12', title: 'Copy Full Path on Windows: the drive letter in upper case', budget: 60, only: ['windows'],
            tour: { do: '(Windows) Right-click **Catalog** > **Copy Full Path**.', expect: 'The path starts with an upper-case drive letter (C:\\...).', doc: 'docs/context-menus.md' },
            run: async ctx => {
                await ctx.app.evaluate(({ clipboard: c }) => c.writeText('nothing yet'));
                await ctx.L.contextMenu(ctx.win, await ctx.tree(), 'Catalog', ['Copy Full Path']);
                let text = '';
                await ctx.waitFor(async () => (text = await clipboard(ctx)) !== 'nothing yet', 10, 250);
                ctx.record('drive-letter-upper', /^[A-Z]:\\/.test(text), text);
            },
            expect: recorded(['drive-letter-upper']),
        },
        {
            id: 'S-tree-basics.13', title: 'Open in Terminal opens a terminal in the folder', budget: 90,
            tour: { do: 'Right-click **Catalog** > **Open in Terminal**; type `pwd`.', expect: 'A terminal named Catalog whose working folder is src/Shop.Core/Catalog.', doc: 'docs/context-menus.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await L.contextMenu(win, tree, 'Catalog', ['Open in Terminal']);
                const tab = win.locator('.terminal-tabs-entry, .single-terminal-tab, .terminal-tab').filter({ hasText: 'Catalog' });
                const named = await ctx.waitFor(async () => await tab.count() > 0 || /Catalog/.test(await win.locator('.part.panel .composite.title, .part.panel').first().innerText({ timeout: 1000 }).catch(() => '')), 20, 250);
                ctx.record('terminal-named-catalog', named);
                const xterm = win.locator('.terminal-wrapper.active .xterm').first();
                await xterm.waitFor({ timeout: 15000 });
                const folder = ctx.at('src/Shop.Core/Catalog');
                const typed = async () => (await L.terminalText(win)).replace(/\s+/g, '').includes(folder.replace(/\s+/g, ''));
                // the shell's prompt first: pwd typed again until its answer shows (keys typed before the prompt can get lost)
                let ok = false;
                for (let i = 0; i < 4 && !ok; i++) {
                    await xterm.click();
                    await win.keyboard.type('pwd');
                    await win.keyboard.press('Enter');
                    ok = await ctx.waitFor(typed, 5 + i * 5, 250);
                }
                ctx.record('working-folder', ok, (await L.terminalText(win)).slice(-400));
            },
            expect: recorded(['terminal-named-catalog', 'working-folder']),
        },
        {
            // a Unix shell's cat -v shows what a key sends (PowerShell has no such tool): the old check skipped it on Windows
            id: 'S-tree-basics.14', title: 'Ctrl+[ in the terminal is Escape, no chord waits', budget: 60, only: ['linux', 'macos'],
            tour: { do: 'In the Catalog terminal run `cat -v`, press **Ctrl+[**, Enter.', expect: 'cat shows ^[; the status bar waits for no second key.', doc: 'docs/keyboard-shortcuts.md' },
            run: async ctx => {
                const { win, L } = ctx;
                await win.locator('.terminal-wrapper.active .xterm').first().click();
                await win.keyboard.type('cat -v');
                await win.keyboard.press('Enter');
                // cat is running once the terminal shows the typed command on a line of its own
                await ctx.waitFor(async () => /cat -v\s*$/.test((await L.terminalText(win)).trimEnd()), 5, 200);
                await win.keyboard.pressAsWritten('Control+BracketLeft');
                const chord = await chordShows(ctx);
                await win.keyboard.press('Enter');
                ctx.record('ctrl-bracket-is-escape', await ctx.waitFor(async () => /\^\[/.test(await L.terminalText(win)), 10, 250), (await L.terminalText(win)).slice(-300));
                ctx.record('terminal-no-chord', !chord, await statusBar(ctx));
                await win.keyboard.pressAsWritten('Control+c');
                await L.runCommand(win, 'Terminal: Kill All Terminals');
                await ctx.waitFor(async () => await win.locator('.terminal-wrapper .xterm').count() === 0, 10, 250);
            },
            expect: recorded(['ctrl-bracket-is-escape', 'terminal-no-chord']),
        },
        {
            id: 'S-tree-basics.15', title: 'Ctrl+[ in a C# editor outdents the line', budget: 60,
            tour: { do: 'Open **Indent.cs**, go to line 6 (Ctrl+G), press **Ctrl+[**, save.', expect: 'The line is outdented by one level; no chord waits for a second key.', doc: 'docs/keyboard-shortcuts.md' },
            run: async ctx => {
                const { win } = ctx;
                await quickOpen(ctx, 'src/Shop.Core/Indent.cs');
                await win.keyboard.press('Control+g');
                await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
                await win.keyboard.type('6');
                await win.keyboard.press('Enter');
                await ctx.waitFor(async () => /Ln 6\b/.test(await statusBar(ctx)), 5, 100);
                await win.keyboard.press('Control+BracketLeft');
                const chord = await chordShows(ctx);
                await win.keyboard.press('Control+s');
                // 8 spaces before, indented by 4 (VS Code's Outdent Line, editor.action.outdentLines)
                const { ok, text } = await ctx.file('src/Shop.Core/Indent.cs', t => t.split(/\r?\n/)[5] === '    public class Indented { }', 10);
                ctx.record('outdents', ok, JSON.stringify((text ?? '').split(/\r?\n/)[5]));
                ctx.record('editor-no-chord', !chord, await statusBar(ctx));
                await closeEditors(ctx);
            },
            expect: recorded(['outdents', 'editor-no-chord']),
        },
        {
            id: 'S-tree-basics.16', title: 'Multi-select: Shift+click three files, Delete asks once and moves them to the trash', budget: 90,
            tour: { do: 'Open Shop.Core > Notes; click **n1.txt**, Shift+click **n3.txt**; press **Delete**, **Delete**.', expect: '"Delete 3 items? They are moved to the trash."; n1-n3 gone, n4 and n5 stay.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Notes']);
                await L.settle(win, tree, 1000, 15000);
                await L.rowByName(tree, 'n1.txt').click();
                await ctx.waitFor(async () => (await selected(tree)).includes('n1.txt'), 5, 100);
                await L.rowByName(tree, 'n3.txt').click({ modifiers: ['Shift'] });
                const three = async () => json((await selected(tree)).filter(n => /^n\d/.test(n)).sort()) === '["n1.txt","n2.txt","n3.txt"]';
                ctx.record('shift-click-selects', await ctx.waitFor(three, 10, 200), json(await selected(tree)));
                await win.keyboard.press('Delete');
                const question = await L.modal(win);
                ctx.record('asks-once-three', /Delete 3 items\? They are moved to the trash\./.test(question?.text ?? ''), question?.text);
                await question?.press('Delete');
                const gone = ['n1', 'n2', 'n3'].map(n => ctx.at(`src/Shop.Core/Notes/${n}.txt`));
                ctx.record('files-gone', await ctx.waitFor(() => gone.every(f => !existsSync(f)), 15, 250));
                ctx.record('n4-n5-stay', existsSync(ctx.at('src/Shop.Core/Notes/n4.txt')) && existsSync(ctx.at('src/Shop.Core/Notes/n5.txt')));
                ctx.record('rows-go', await ctx.waitFor(async () => !(await rowNames(tree)).some(n => /^n[123]\.txt$/.test(n)), 15, 250), json(await rowNames(tree)));
            },
            expect: recorded(['shift-click-selects', 'asks-once-three', 'files-gone', 'n4-n5-stay', 'rows-go']),
        },
        {
            // the freedesktop trash of the side tour's own HOME (launch.ownHome); the old check looked on Linux only (Windows: the Recycle Bin)
            id: 'S-tree-basics.17', title: 'The deleted files are in the trash', budget: 30, only: ['linux'],
            tour: { do: '(Linux) Look in ~/.local/share/Trash/files.', expect: 'n1.txt, n2.txt and n3.txt are there.' },
            expect: [{
                id: 'S-tree-basics.17/in-the-trash',
                check: async ctx => {
                    const trash = join(ctx.ws.work, 'home', '.local/share/Trash/files');
                    const ok = await ctx.waitFor(() => ['n1', 'n2', 'n3'].every(n => existsSync(join(trash, `${n}.txt`))), 10, 250);
                    return { ok, detail: trash };
                },
            }],
        },
        {
            id: 'S-tree-basics.18', title: 'Multi-select: Ctrl+click two files, Cut, Paste on Catalog moves both', budget: 90,
            tour: { do: 'Click **n4.txt**, Ctrl+click **n5.txt**, **Ctrl+X**; right-click **Catalog** > **Paste**.', expect: 'n4.txt and n5.txt move from Notes into Catalog.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Notes']);
                await L.rowByName(tree, 'n4.txt').click();
                await ctx.waitFor(async () => (await selected(tree)).includes('n4.txt'), 5, 100);
                await L.rowByName(tree, 'n5.txt').click({ modifiers: ['ControlOrMeta'] });
                ctx.record('ctrl-click-adds', await ctx.waitFor(async () => json((await selected(tree)).filter(n => /^n\d/.test(n)).sort()) === '["n4.txt","n5.txt"]', 10, 200), json(await selected(tree)));
                await win.keyboard.press('Control+x');
                await L.contextMenu(win, tree, 'Catalog', ['Paste']);
                const moved = ['n4', 'n5'].map(n => ctx.at(`src/Shop.Core/Catalog/${n}.txt`));
                const ok = await ctx.waitFor(() => moved.every(existsSync), 15, 250);
                const question = ok ? undefined : await L.modal(win, 2);
                ctx.record('paste-moves-both', ok, question?.text ?? json(await selected(tree)));
                ctx.record('leave-notes', ['n4', 'n5'].every(n => !existsSync(ctx.at(`src/Shop.Core/Notes/${n}.txt`))));
            },
            expect: recorded(['ctrl-click-adds', 'paste-moves-both', 'leave-notes']),
        },
        {
            id: 'S-tree-basics.19', title: 'Multi-select: two projects, Build builds both', budget: 600,
            tour: { do: 'Ctrl+click **Shop.Web** and **Shop.Worker**; right-click > **Build**.', expect: 'Both projects build, one after the other in the task terminal.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await collapse(ctx);
                await L.expandPath(win, tree, ['Contoso', 'src']);
                await L.settle(win, tree, 1000, 15000);
                // two projects that do not reference each other (both reference Shop.Core); src, which expandPath selected, leaves the selection
                await L.rowByName(tree, 'src').click({ modifiers: ['ControlOrMeta'] });
                await L.rowByName(tree, 'Shop.Web').click({ modifiers: ['ControlOrMeta'] });
                await L.rowByName(tree, 'Shop.Worker').click({ modifiers: ['ControlOrMeta'] });
                const both = async () => { const all = await selected(tree); return all.length === 2 && all.includes('Shop.Web') && all.includes('Shop.Worker'); };
                ctx.record('ctrl-click-two-projects', await ctx.waitFor(both, 10, 200), json(await selected(tree)));
                await L.contextMenu(win, tree, 'Shop.Worker', ['Build']);
                // the task terminal is reused: the tasks it runs collected while the builds go on
                const tasks = new Set();
                const collect = async () => {
                    for (const m of (await L.terminalText(win)).replace(/\n/g, '').matchAll(new RegExp(String.raw`Executing task: ${L.DOTNET_IN_TERMINAL} build \S*?(Shop\.\w+)\.csproj`, 'g'))) tasks.add(m[1]);
                };
                const web = ctx.at(`src/Shop.Web/bin/Debug/${tfm()}/Shop.Web.dll`);
                const worker = ctx.at(`src/Shop.Worker/bin/Debug/${tfm()}/Shop.Worker.dll`);
                ctx.record('builds-shop-web', await ctx.waitFor(async () => { await collect(); return existsSync(web); }, 300, 300));
                ctx.record('builds-shop-worker', await ctx.waitFor(async () => { await collect(); return existsSync(worker); }, 300, 300));
                ctx.record('one-after-the-other', await ctx.waitFor(async () => { await collect(); return tasks.has('Shop.Web') && tasks.has('Shop.Worker'); }, 10, 300), json([...tasks]));
            },
            expect: recorded(['ctrl-click-two-projects', 'builds-shop-web', 'builds-shop-worker', 'one-after-the-other']),
        },

        // --- check-nested-projects ---
        {
            id: 'S-tree-basics.20', title: 'Setup: Outer and Inner (a project inside the other\'s folder) in the solution; Gen folders in Shop.Core and Shop.Worker', budget: 180,
            tour: { do: '(nest/Outer/Outer.csproj and nest/Outer/Inner/Inner.csproj with Foo.cs and Sub/Bar.cs, added to the solution root with `dotnet sln add --in-root`; Gen/G1.cs, Gen/G2.cs; an empty src/Directory.Build.props)', expect: 'Outer and Inner show at the solution\'s top.' },
            run: async ctx => {
                await fresh(ctx);
                for (const [path, text] of Object.entries(NESTED())) {
                    mkdirSync(join(ctx.at(path), '..'), { recursive: true });
                    writeFileSync(ctx.at(path), text);
                }
                ctx.state.slnAdd = await runIn(ctx, 'dotnet', ['sln', 'Contoso.slnx', 'add', '--in-root', join('nest', 'Outer', 'Outer.csproj'), join('nest', 'Outer', 'Inner', 'Inner.csproj')], { seconds: 120 });
            },
            expect: [{
                id: 'S-tree-basics.20/projects-shown',
                check: async ctx => {
                    const tree = await ctx.tree();
                    const ok = await ctx.waitFor(async () => { const all = await rowNames(tree); return all.includes('Outer') && all.includes('Inner'); }, 60, 300);
                    return { ok: ok && ctx.state.slnAdd?.code === 0, detail: `${ctx.state.slnAdd?.out?.slice(-300)}; ${json(await rowNames(tree))}` };
                },
            }],
        },
        {
            id: 'S-tree-basics.21', title: 'Exclude and Include in a nested project\'s folder edit the right project; the two Sub rows open on their own', budget: 180,
            tour: {
                do: 'Open Outer > Inner and the Inner project; Exclude **Foo.cs** under Outer > Inner, Include it again (Show All Files); Exclude Foo.cs under the Inner project; open and close the two **Sub** rows.',
                expect: 'Outer.csproj gets and loses `<Compile Remove="Inner\\Foo.cs" />`; Inner.csproj gets `<Compile Remove="Foo.cs" />`; each Sub opens and closes on its own.',
                doc: 'docs/solution-explorer.md#show-all-files-and-linked-files',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                const read = p => readText(ctx.at(p));
                await L.closeWorkbenchHover(win);
                await L.expandPath(win, tree, ['Contoso', 'Outer']);
                await L.settle(win, tree, 1000, 15000);
                await toggle(ctx, await named(ctx, 'Inner', true), true);
                await toggle(ctx, await named(ctx, 'Inner', false), true);
                await ctx.waitFor(async () => (await L.rowsNamed(tree, 'Foo.cs')).length === 2, 15, 250);
                await L.settle(win, tree, 1000, 15000);
                const inner = read('nest/Outer/Inner/Inner.csproj');
                await L.contextMenuOn(win, await named(ctx, 'Foo.cs', true), ['Exclude From Project']);
                ctx.record('exclude-under-outer', (await ctx.file('nest/Outer/Outer.csproj', /<Compile Remove="Inner\\Foo\.cs" \/>/, 20)).ok, read('nest/Outer/Outer.csproj'));
                ctx.record('inner-unchanged', read('nest/Outer/Inner/Inner.csproj') === inner);
                // Outer's Foo.cs is hidden now (Show All Files off): Include it with Show All Files on
                await L.solutionToolbar(win, tree).click('Show All Files');
                await ctx.waitFor(async () => (await L.rowsNamed(tree, 'Foo.cs')).length === 2, 15, 250);
                await L.settle(win, tree, 1000, 15000);
                await L.contextMenuOn(win, await named(ctx, 'Foo.cs', true), ['Include In Project']);
                ctx.record('include-takes-it-out', (await ctx.file('nest/Outer/Outer.csproj', t => !/Foo\.cs/.test(t), 20)).ok, read('nest/Outer/Outer.csproj'));
                await L.solutionToolbar(win, tree).click('Show All Files');
                await L.settle(win, tree, 1000, 15000);
                await L.contextMenuOn(win, await named(ctx, 'Foo.cs', false), ['Exclude From Project']);
                ctx.record('exclude-under-inner', (await ctx.file('nest/Outer/Inner/Inner.csproj', /<Compile Remove="Foo\.cs" \/>/, 20)).ok, read('nest/Outer/Inner/Inner.csproj'));
                ctx.record('not-outer', !/Foo\.cs/.test(read('nest/Outer/Outer.csproj')), read('nest/Outer/Outer.csproj'));

                const outerSub = await named(ctx, 'Sub', true), innerSub = await named(ctx, 'Sub', false);
                await toggle(ctx, outerSub, true);
                ctx.record('outer-sub-alone', await opened(outerSub) && !await opened(innerSub));
                await toggle(ctx, innerSub, true);
                await toggle(ctx, outerSub, false);
                ctx.record('inner-sub-stays', await opened(innerSub) && !await opened(outerSub));
            },
            expect: recorded(['exclude-under-outer', 'inner-unchanged', 'include-takes-it-out', 'exclude-under-inner', 'not-outer', 'outer-sub-alone', 'inner-sub-stays']),
        },
        {
            id: 'S-tree-basics.22', title: 'Directory.Build.props and .targets change the trees of the projects below without a reload', budget: 300,
            tour: {
                do: 'Open Shop.Core and Shop.Worker; add `DefaultItemExcludes Gen\\**` to src/Directory.Build.props, take it out; add src/Directory.Build.targets with `<Compile Remove="Gen\\**" />`, delete it.',
                expect: 'Both Gen folders go and come back each time.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                const gens = async () => (await L.rowsNamed(tree, 'Gen')).length;
                await L.expandPath(win, tree, ['src', 'Shop.Core', 'Shop.Worker']);
                await L.settle(win, tree, 1000, 15000);
                ctx.record('both-gen', await ctx.waitFor(async () => await gens() === 2, 15, 250), String(await gens()));
                // Directory.Build.props comes before the SDK's default items: there it takes DefaultItemExcludes (a Compile Remove would
                // remove nothing yet); Directory.Build.targets comes after them: there a Compile Remove works
                const props = ctx.at('src/Directory.Build.props');
                writeFileSync(props, '<Project>\n  <PropertyGroup>\n    <DefaultItemExcludes>$(DefaultItemExcludes);Gen\\**</DefaultItemExcludes>\n  </PropertyGroup>\n</Project>\n');
                ctx.record('props-takes-gen-out', await ctx.waitFor(async () => await gens() === 0, 60, 500));
                writeFileSync(props, '<Project>\n</Project>\n');
                ctx.record('props-removed-back', await ctx.waitFor(async () => await gens() === 2, 60, 500));
                const targets = ctx.at('src/Directory.Build.targets');
                writeFileSync(targets, '<Project>\n  <ItemGroup>\n    <Compile Remove="Gen\\**" />\n  </ItemGroup>\n</Project>\n');
                ctx.record('targets-takes-gen-out', await ctx.waitFor(async () => await gens() === 0, 60, 500));
                rmSync(targets);
                ctx.record('targets-deleted-back', await ctx.waitFor(async () => await gens() === 2, 60, 500));
            },
            expect: recorded(['both-gen', 'props-takes-gen-out', 'props-removed-back', 'targets-takes-gen-out', 'targets-deleted-back']),
        },
    ],
};
