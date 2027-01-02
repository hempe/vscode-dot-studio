// Chapter 2, the Solution Explorer, on Contoso (scripts/screenshots/sample) with the C# extension (Sync Namespaces and the namespace
// question of a drag need its language server): the tree, Add New Item on the solution, the New Project wizard, the project menu,
// type-to-find, Sync Namespaces, Show All Files with Include/Exclude, drag and drop, and the Solution Explorer as a section of VS Code's
// Explorer. Each image of capture.sh's chapter 2 scenes is the `capture` of the step that reaches its state (1.9 plan, section 4; CM1).
//
// Fixtures -> how they enter the chain: the chapter starts from a fresh copy of Contoso (`from: 'contoso'`, not chapter 1's checkpoint:
// the images show the sample, its folder name in the title bar). What a scene added to the sample (capture.sh's work-copy files: the
// files with wrong namespaces, Legacy/Old.cs, Coupon.cs, the tools solution folder) is written by a setup step before the step with
// the image and taken out again by a clean-up step after it, so the steps after them see the plain sample.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { below, collapseAll, csharpSettled, editorText, focusedRow, fresh, isOpen, json, names, openToSrc, quickOpen, rowNames, debugOutput, sampleText } from '../steps-lib.mjs';

/**
 * Type-to-find in the Solution Explorer (as a person navigates, and as capture.sh's scene did): types the name and waits until its row
 * has the focus. The tree joins letters typed within 1 s into one search (SolutionTree.tsx), so a name typed sooner after the one
 * before first lets that second pass.
 */
async function typeToFind(ctx, tree, name) {
    const since = Date.now() - (ctx.state.lastTyped ?? 0);
    if (since < 1100) await new Promise(resolve => setTimeout(resolve, 1100 - since));
    await ctx.win.keyboard.type(name);
    ctx.state.lastTyped = Date.now();
    if (!await ctx.waitFor(async () => await focusedRow(tree) === name, 10, 200)) throw new Error(`type-to-find "${name}" focused ${await focusedRow(tree)}`);
}

/** The frame of a webview editor whose text matches */
const frameWith = (ctx, pattern, seconds = 60) => ctx.L.findFrame(ctx.win, pattern, seconds);
/** The New Project wizard's frame (its search box) */
async function newProjectWizard(ctx, seconds = 120) {
    let found;
    await ctx.waitFor(async () => {
        for (const frame of ctx.win.frames().filter(f => f.url().includes('fake.html'))) {
            if (await frame.getByText('Create a New Project').count().catch(() => 0) > 0 && await frame.getByPlaceholder('Search templates').count().catch(() => 0) > 0) { found = frame; return true; }
        }
        return false;
    }, seconds);
    return found;
}
// (1 s: with no editor open the read waited the default 30 s, so a 20 s ctx.waitFor on it took 30: 2.19, 2026-12-29)
const activeTab = ctx => ctx.win.locator('.tabs-container .tab.active .label-name').first().textContent({ timeout: 1000 }).then(t => t.trim(), () => '');
const slnx = ctx => readFileSync(ctx.at('Contoso.slnx'), 'utf8');
/** The modal dialog (window.dialogStyle custom) once it shows */
const dialog = ctx => ctx.win.locator('.monaco-dialog-box');
async function dialogText(ctx, seconds = 30) {
    if (!await dialog(ctx).waitFor({ timeout: seconds * 1000 }).then(() => true, () => false)) return '';
    return (await dialog(ctx).innerText()).replace(/\s+/g, ' ');
}

// --- the files capture.sh's scenes wrote into the work copy ---------------------------------------------------------------------

const SYNC_FILES = {
    '.editorconfig': '[*.cs]\ndotnet_diagnostic.IDE0130.severity = warning\ndotnet_style_namespace_match_folder = true\n',
    'src/Shop.Core/Orders/Shipment.cs': 'namespace Shop.Core.Legacy;\n\npublic record Shipment(string Carrier, decimal Cost);\n',
    'src/Shop.Core/Pricing/ShippingCost.cs': 'using Shop.Core.Legacy;\n\nnamespace Shop.Core.Pricing;\n\npublic static class ShippingCost\n{\n    public static decimal Of(Shipment shipment) => shipment.Cost;\n}\n',
};
const OLD_CS = 'namespace Shop.Core.Legacy;\n\npublic static class Old\n{\n}\n';
const CORE_PROJECT = 'src/Shop.Core/Shop.Core.csproj';
const removeLine = /<Compile Remove="Legacy\\Old\.cs" \/>/;
const COUPON = 'namespace Shop.Core;\n\npublic record Coupon(string Code, decimal Percent);\n';
/** A file of the sample as the repository has it (what a clean-up step puts back) */
/** A file of the sample as the copy has it (retargeted to the run's framework: steps-lib.mjs sampleText) */
const sampleFile = sampleText;
/** The C# files of the sample's projects (paths in the workspace), without bin and obj: a sync also edits the files that use a namespace */
const sampleSources = ctx => {
    const root = `${ctx.L.repo}/scripts/screenshots/sample`;
    const walk = dir => readdirSync(`${root}/${dir}`, { withFileTypes: true }).flatMap(e => e.isDirectory() ? (['bin', 'obj'].includes(e.name) ? [] : walk(`${dir}/${e.name}`)) : e.name.endsWith('.cs') ? [`${dir}/${e.name}`] : []);
    return [...walk('src'), ...walk('tests')];
};
const writeFiles = (ctx, files) => { for (const [path, text] of Object.entries(files)) writeFileSync(ctx.at(path), text); };

/** The Solution Explorer's frame with rows, wherever the view is (no activity bar item when it is a section of the Explorer) */
async function treeFrame(ctx) {
    for (const frame of ctx.win.frames().filter(f => f.url().includes('fake.html'))) {
        if (await frame.locator('[data-vscode-context]').count().catch(() => 0) > 0) return frame;
    }
    return undefined;
}
/** The view container (its id) the tree's iframe is drawn over */
async function containerOf(ctx, frame) {
    const box = await (await frame.frameElement()).boundingBox();
    if (!box) return '';
    return ctx.win.evaluate(({ x, y }) => {
        for (const name of ['sidebar', 'auxiliarybar', 'panel']) {
            const element = document.querySelector(`.part.${name}`);
            const r = element?.getBoundingClientRect();
            if (r && r.width > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
                return [...element.querySelectorAll('.content > .composite[id]')].find(c => c.offsetParent !== null)?.id ?? '';
            }
        }
        return '';
    }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
}
const OWN_CONTAINER = 'workbench.view.extension.shinobi-solution-explorer';
const EXPLORER = 'workbench.view.explorer';
/** Ctrl+Alt+L (Focus Solution Explorer) until the tree's rows are visible in `container`; the frame or undefined */
async function showTreeIn(ctx, container, seconds = 30) {
    let frame;
    let tries = 0;
    const ok = await ctx.waitFor(async () => {
        if (tries++ % 6 === 0) await ctx.win.keyboard.press('Control+Alt+L');
        frame = await treeFrame(ctx);
        return !!frame && await frame.locator('[data-vscode-context]').first().isVisible().catch(() => false) && await containerOf(ctx, frame) === container;
    }, seconds, 500);
    return ok ? frame : undefined;
}
const sectionHeader = ctx => ctx.win.locator(`[id="${EXPLORER}"] .pane-header`, { hasText: /^Solution Explorer/i }).first();

export default {
    id: 2, title: 'Solution Explorer', from: 'contoso',
    leaves: 'Contoso built (Debug), as the sample: the files the scenes added are gone again, the Solution Explorer in the side bar',
    launch: { csharp: true },
    steps: [
        {
            id: '2.1', title: 'Contoso opens in the Solution Explorer with its solution folders and projects', budget: 180,
            tour: { do: 'Open the Contoso folder; expand **Contoso** and **src**.', expect: 'The solution Contoso with src, tests and Solution Items; src lists Shop.Api, Shop.Core, Shop.Generators, Shop.Storefront, Shop.Web and Shop.Worker.', doc: 'docs/solution-explorer.md' },
            run: async ctx => ctx.L.expandPath(ctx.win, await ctx.tree(), ['Contoso', 'src']),
            expect: [{
                id: '2.1/folders-and-projects',
                check: async ctx => {
                    const tree = await ctx.tree();
                    const wanted = ['Solution Items', 'src', 'tests', 'Shop.Api', 'Shop.Core', 'Shop.Generators', 'Shop.Storefront', 'Shop.Web', 'Shop.Worker'];
                    const ok = await ctx.waitFor(async () => { const all = await names(tree); return wanted.every(n => all.includes(n)); }, 60);
                    return { ok, detail: json(await names(tree)) };
                },
            }],
        },
        {
            id: '2.2', title: 'Build Solution (Ctrl+Shift+B) builds every project', budget: 600,
            tour: { do: 'Press **Ctrl+Shift+B**.', expect: 'The build runs in a terminal; every project has its output.', doc: 'docs/configuration-manager.md#how-builds-use-it' },
            run: async ctx => {
                // not during the C# server's own restore of the fresh copy (a build then failed on Shop.Api: no project.assets.json)
                if (!await csharpSettled(ctx)) ctx.note('the C# server did not finish loading and restoring the solution');
                await ctx.win.keyboard.press('Control+Shift+b');
            },
            expect: [{
                id: '2.2/outputs',
                check: async ctx => {
                    const outputs = [debugOutput('src/Shop.Web', 'Shop.Web'), debugOutput('src/Shop.Core', 'Shop.Core'), debugOutput('src/Shop.Api', 'Shop.Api'), debugOutput('tests/Shop.Core.Tests', 'Shop.Core.Tests')];
                    const ok = await ctx.waitFor(() => outputs.every(p => existsSync(ctx.at(p))), 540, 2000);
                    return { ok, detail: `missing: ${outputs.filter(p => !existsSync(ctx.at(p))).join(', ')}` };
                },
            }],
        },
        {
            id: '2.3', title: 'Add New Item on the solution lists the solution-level templates; EditorConfig file selected', budget: 120,
            tour: {
                do: 'Right-click **Contoso** > **Add** > **New Item...**, click **EditorConfig file**.',
                expect: 'The wizard "Add New Item to Contoso" lists plain files and solution-level templates (no C# items); the selected template says what it creates.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.contextMenu(ctx.win, tree, 'Contoso', ['Add', 'New Item...']);
                const wizard = await frameWith(ctx, /Add New Item to Contoso/);
                if (!wizard) throw new Error('the Add New Item wizard did not open');
                ctx.state.templates = (await wizard.locator('[role=listbox] [role=option]').allInnerTexts()).map(n => n.split('\n')[0]);
                await wizard.locator('[role=listbox] [role=option]').filter({ hasText: /^EditorConfig file/ }).first().click();
                await wizard.getByText(/Creates an \.editorconfig file/).first().waitFor({ timeout: 10000 });
                await ctx.pose({ panel: 'closed', pointer: 'away' });
            },
            expect: [{
                id: '2.3/solution-templates-only',
                check: async ctx => {
                    const all = ctx.state.templates ?? [];
                    const ok = all.some(n => /^Text File/.test(n)) && all.some(n => /^JSON File/.test(n)) && all.some(n => /^EditorConfig/i.test(n)) && !all.some(n => /^(Class|API Controller)\b/.test(n));
                    return { ok, detail: json(all) };
                },
            }],
            capture: {
                file: 'docs/images/add-new-item-solution.png', box: { x: 0, y: 0, width: 1600, height: 620 }, panel: 'closed',
                shows: async ctx => {
                    const wizard = await frameWith(ctx, /Add New Item to Contoso/, 10);
                    return [{ name: 'the EditorConfig template described', locator: wizard.getByText(/Creates an \.editorconfig file/).first() }];
                },
            },
        },
        {
            id: '2.4', title: 'Add writes .editorconfig next to the solution, under Solution Items, and opens it', budget: 120, detour: true,
            tour: { do: 'Click **Add**.', expect: '.editorconfig next to Contoso.slnx, in the .slnx under Solution Items, in the tree, open in the editor.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const wizard = await frameWith(ctx, /Add New Item to Contoso/, 10);
                await wizard.getByRole('button', { name: 'Add', exact: true }).click();
            },
            expect: [
                {
                    id: '2.4/in-the-slnx',
                    check: async ctx => {
                        const { ok, text } = await ctx.file('Contoso.slnx', text => /<Folder Name="\/Solution Items\/">[^]*?<File Path="\.editorconfig" \/>[^]*?<\/Folder>/.test(text), 30);
                        return { ok: ok && existsSync(ctx.at('.editorconfig')), detail: text };
                    },
                },
                {
                    id: '2.4/open-and-in-the-tree',
                    check: async ctx => {
                        const tree = await ctx.tree();
                        const open = await ctx.waitFor(async () => (await ctx.L.editorTabs(ctx.win)).includes('.editorconfig'), 20);
                        await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'Solution Items']);
                        const shown = await ctx.waitFor(async () => !!await ctx.L.rowInfo(tree, '.editorconfig'), 30);
                        return { ok: open && shown, detail: `tabs ${json(await ctx.L.editorTabs(ctx.win))}, rows ${json(await rowNames(tree))}` };
                    },
                },
            ],
        },
        {
            id: '2.5', title: '.NET: Create New Project... opens the wizard', budget: 240,
            tour: { do: 'Run **.NET: Create New Project...** from the command palette.', expect: 'The wizard "Create a New Project" opens with its template search.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                await fresh(ctx);
                // the tree as capture.sh's scene had it (2.4's detour left Solution Items open)
                await collapseAll(ctx, await ctx.tree());
                await ctx.L.runCommand(ctx.win, '.NET: Create New Project...');
                ctx.state.wizard = await newProjectWizard(ctx, 180);
                await ctx.pose({ panel: 'closed', pointer: 'away' });
            },
            expect: [{ id: '2.5/wizard-open', check: async ctx => ({ ok: !!ctx.state.wizard, detail: `tabs ${json(await ctx.L.editorTabs(ctx.win))}` }) }],
        },
        {
            id: '2.6', title: 'The wizard: search "Razor Pages", pick the template, double-click to configure it', budget: 120,
            tour: {
                do: 'Type **Razor Pages** in the search box, click **ASP.NET Core Web App (Razor Pages)**, double-click it.',
                expect: 'Its description shows on the right; the double-click opens "Configure your new project" for ASP.NET Core Web App (Razor Pages), the location is the open folder.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                const wizard = ctx.state.wizard ?? await newProjectWizard(ctx, 30);
                const search = wizard.getByPlaceholder('Search templates');
                await search.click();
                await search.pressSequentially('Razor Pages', { delay: 30 });
                const option = wizard.locator('[role=listbox] [role=option]').filter({ hasText: /Razor Pages/ }).first();
                await option.waitFor({ timeout: 15000 });
                await option.click();
                await ctx.hold(1.5);
                await option.dblclick();
                await wizard.getByText('Configure your new project').first().waitFor({ timeout: 20000 });
                ctx.state.location = await wizard.locator('#location').inputValue().catch(() => '');
                await ctx.win.mouse.move(1000, 900);
                await ctx.hold(2);
            },
            expect: [{
                id: '2.6/configure-page',
                check: async ctx => {
                    const wizard = ctx.state.wizard;
                    const text = (await wizard.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ');
                    const ok = /Configure your new project/.test(text) && /ASP\.NET Core Web App \(Razor Pages\)/.test(text) && ctx.state.location === ctx.ws.folder;
                    return { ok, detail: `location ${ctx.state.location}; ${text.slice(0, 200)}` };
                },
            }],
            capture: {
                file: 'docs/images/new-project.gif', panel: 'closed',
                shows: async ctx => [{ name: 'the Configure page', locator: ctx.state.wizard.getByText('Configure your new project').first() }],
            },
        },
        {
            id: '2.7', title: 'Cancel closes the wizard and creates nothing', budget: 60,
            tour: { do: 'Click **Cancel**.', expect: 'The wizard closes; no project folder is written.', doc: 'docs/solution-explorer.md' },
            run: async ctx => { await ctx.state.wizard.getByRole('button', { name: 'Cancel', exact: true }).click(); },
            expect: [{
                id: '2.7/nothing-created',
                check: async ctx => {
                    const gone = await ctx.waitFor(async () => !(await ctx.L.editorTabs(ctx.win)).some(t => /New Project/i.test(t)), 15);
                    const made = ['WebApplication', 'WebApplication1'].filter(n => existsSync(ctx.at(n)));
                    return { ok: gone && made.length === 0, detail: `tabs ${json(await ctx.L.editorTabs(ctx.win))}, made ${json(made)}` };
                },
            }],
        },
        {
            id: '2.8', title: "Shop.Web's context menu with its Add submenu open", budget: 90,
            tour: {
                do: 'Right-click **Shop.Web** and point at **Add**.',
                expect: "Visual Studio's project menu; the Add submenu beside it lists New Item..., Existing Item... and .NET Aspire Orchestrator Support....",
                doc: 'docs/context-menus.md',
            },
            run: async ctx => {
                await fresh(ctx);
                await openToSrc(ctx, await ctx.tree());
                await ctx.pose({ panel: 'closed', toasts: 'clear', menu: { row: 'Shop.Web', path: ['Add'] } });
            },
            expect: [{
                id: '2.8/add-submenu',
                check: async ctx => {
                    // (every menu showing: the project menu has none of these, so they are the submenu's)
                    const labels = (await ctx.win.locator('.context-view .monaco-menu:visible .action-label').allTextContents()).map(t => t.trim()).filter(Boolean);
                    return { ok: ['New Item...', 'Existing Item...', '.NET Aspire Orchestrator Support...'].every(l => labels.includes(l)), detail: json(labels) };
                },
            }],
            capture: {
                file: 'docs/images/context-menu.png', allow: ['menu'], panel: 'closed',
                shows: async ctx => [{ name: 'the Add submenu', locator: ctx.win.locator('.context-view .monaco-menu .action-label', { hasText: /^New Item\.\.\.$/ }) }],
            },
        },
        {
            id: '2.9', title: 'Collapse All leaves the solution row, focused', budget: 60,
            tour: { do: 'Press **Escape**, click **Collapse All** in the toolbar, click **Contoso**.', expect: 'Only the solution row is left, focused.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.rowByName(tree, 'Contoso').locator('.node-name').click();
                await ctx.pose({ pointer: 'away', toasts: 'clear' });
            },
            expect: [{
                id: '2.9/only-the-solution',
                check: async ctx => {
                    const tree = await ctx.tree();
                    const ok = await ctx.waitFor(async () => json(await rowNames(tree)) === '["Contoso"]' && await focusedRow(tree) === 'Contoso', 15, 200);
                    return { ok, detail: `${json(await rowNames(tree))}, focused ${await focusedRow(tree)}` };
                },
            }],
        },
        {
            id: '2.10', title: 'Type-to-find and Right walk the tree to a page; Enter opens its code-behind', budget: 120,
            tour: {
                do: 'Type **Contoso**, **Right**, **src**, **Right**, **Shop.Web**, **Right**, **Pages**, **Right**; type **Index.cshtml**, **Right**; type **Index.cshtml.cs**, **Enter**.',
                expect: 'Each name typed moves the focus to its row and Right opens it; Index.cshtml.cs is nested below Index.cshtml and opens in the editor.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                for (const name of ['Contoso', 'src', 'Shop.Web', 'Pages']) {
                    const before = (await names(tree)).length;
                    await typeToFind(ctx, tree, name);
                    await ctx.win.keyboard.press('ArrowRight');
                    if (!await ctx.waitFor(async () => (await names(tree)).length > before, 10, 200)) throw new Error(`${name} did not open: rows ${json(await names(tree))}`);
                }
                await typeToFind(ctx, tree, 'Index.cshtml');
                await ctx.win.keyboard.press('ArrowRight');
                if (!await ctx.waitFor(async () => (await rowNames(tree)).includes('Index.cshtml.cs'), 10, 200)) throw new Error(`Index.cshtml did not open: ${json(await rowNames(tree))}`);
                await typeToFind(ctx, tree, 'Index.cshtml.cs');
                await ctx.win.keyboard.press('Enter');
                await ctx.waitFor(async () => (await ctx.L.editorTabs(ctx.win)).includes('Index.cshtml.cs'), 20, 200);
                // the GIF's last view, long enough to see where it went
                await ctx.hold(2);
            },
            expect: [{
                id: '2.10/code-behind-open',
                check: async ctx => {
                    const ok = await ctx.waitFor(async () => await activeTab(ctx) === 'Index.cshtml.cs', 20);
                    return { ok, detail: json(await ctx.L.editorTabs(ctx.win)) };
                },
            }],
            capture: {
                file: 'docs/images/solution-explorer.gif',
                shows: async ctx => [{ name: 'the code-behind in the editor', locator: ctx.win.locator('.tabs-container .tab.active', { hasText: 'Index.cshtml.cs' }) }],
            },
        },
        {
            id: '2.11', title: "Shop.Web's menu beside Order.cs, the pointer on Manage NuGet Packages... (the site's first image)", budget: 120,
            tour: {
                do: 'Open **Order.cs**; right-click **Shop.Web** right of its name and point at **Manage NuGet Packages...**.',
                expect: "The project menu with Visual Studio's entries next to the code; Manage NuGet Packages... highlighted.",
                doc: 'docs/context-menus.md',
            },
            run: async ctx => {
                await fresh(ctx);
                await quickOpen(ctx, 'src/Shop.Core/Orders/Order.cs');
                // the editor as a person sees it once the C# server has the file: its CodeLens (references) above the members
                if (!await ctx.waitFor(async () => await ctx.win.locator('.editor-group-container.active .codelens-decoration').count() > 0, 120)) ctx.note('no CodeLens in Order.cs');
                await openToSrc(ctx, await ctx.tree());
                const entry = ctx.win.locator('.context-view .monaco-menu:visible .action-item').filter({ has: ctx.win.locator('.action-label', { hasText: /^Manage NuGet Packages\.\.\.$/ }) }).first();
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear', menu: { row: 'Shop.Web', x: 420 }, hover: entry });
            },
            expect: [{
                id: '2.11/project-menu',
                check: async ctx => {
                    const labels = (await ctx.win.locator('.context-view .monaco-menu:visible .action-label').allTextContents()).map(t => t.trim()).filter(Boolean);
                    const ok = ['Edit Project File', 'Manage NuGet Packages...', 'Sync Namespaces', 'Publish...', 'Properties'].every(l => labels.includes(l)) && await activeTab(ctx) === 'Order.cs';
                    return { ok, detail: `${json(labels)}; active tab ${await activeTab(ctx)}` };
                },
            }],
            capture: {
                file: 'site/assets/images/hero.png', box: { x: 48, y: 36, width: 1130, height: 964 }, allow: ['menu'], panel: 'closed',
                shows: async ctx => [
                    { name: 'the project menu', locator: ctx.win.locator('.context-view .monaco-menu .action-label', { hasText: /^Manage NuGet Packages\.\.\.$/ }) },
                    { name: 'Order.cs in the editor', locator: ctx.win.locator('.tabs-container .tab.active', { hasText: 'Order.cs' }) },
                ],
            },
        },
        {
            id: '2.12', title: 'Two C# files whose namespace does not match their folder, IDE0130 on', budget: 300,
            tour: {
                do: 'Add an `.editorconfig` with IDE0130 as a warning, `Orders/Shipment.cs` in `namespace Shop.Core.Legacy;` and `Pricing/ShippingCost.cs` that uses it; open Shipment.cs.',
                expect: 'The language server underlines the namespace of Shipment.cs (IDE0130).',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                await fresh(ctx);
                await writeFiles(ctx, SYNC_FILES);
                // Shop.Core.csproj written again (the same text): the C# server reloads the project and takes the new files in. On Windows it
                // never noticed the two new files by itself (CI 51688738663: Shipment.cs stayed a miscellaneous file of the server's
                // FileBasedProgramsProjectSystem for 4 minutes, Shop.Core was not reloaded, so neither IDE0130 nor its fix came); a change of
                // the project file itself it does notice (as the restore's project.assets.json). On Linux it reloads either way.
                writeFileSync(ctx.at(CORE_PROJECT), readFileSync(ctx.at(CORE_PROJECT), 'utf8'));
                await quickOpen(ctx, 'src/Shop.Core/Orders/Shipment.cs');
                const tree = await ctx.tree();
                await openToSrc(ctx, tree);
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [{
                id: '2.12/ide0130-reported',
                check: async ctx => {
                    // the warning's squiggle: the language server has the project loaded and offers its fix
                    const ok = await ctx.waitFor(async () => await ctx.win.locator('.editor-group-container.active .monaco-editor .squiggly-warning').count() > 0, 240, 1000);
                    return { ok, detail: await editorText(ctx) };
                },
            }],
        },
        {
            id: '2.13', title: 'Sync Namespaces on Shop.Core asks, then changes the namespace and the using that names it', budget: 300,
            tour: {
                do: 'Right-click **Shop.Core** > **Sync Namespaces**, **Sync**.',
                expect: 'A question names the files; Shipment.cs gets `namespace Shop.Core.Orders;` and ShippingCost.cs `using Shop.Core.Orders;`; the summary counts the changed files.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.hold(1);
                for (let attempt = 1; ; attempt++) {
                    await ctx.L.contextMenu(ctx.win, tree, 'Shop.Core', ['Sync Namespaces']);
                    ctx.state.question = await dialogText(ctx, 20);
                    await ctx.hold(2);
                    await dialog(ctx).getByRole('button', { name: 'Sync', exact: true }).click();
                    const summary = await ctx.L.waitForToast(ctx.win, /Synced namespaces|All namespaces already match|offered no fix/, 180);
                    ctx.state.summary = summary ? (await summary.innerText()).replace(/\s+/g, ' ') : '';
                    // the language server still loading offers no fix yet: once more (as check-sync-namespaces' syncWhenLoaded)
                    if (/Synced namespaces/.test(ctx.state.summary) || attempt >= 3) break;
                    ctx.note(`no fix yet: ${ctx.state.summary}`);
                    await ctx.L.clearToasts(ctx.win);
                    await ctx.waitFor(() => false, 10);
                }
                await ctx.win.mouse.move(1000, 600);
                await ctx.hold(2);
            },
            expect: [
                { id: '2.13/asks-first', check: async ctx => ({ ok: /Sync namespaces of \d+ files? in Shop\.Core/.test(ctx.state.question ?? ''), detail: ctx.state.question }) },
                // (3: the sample's Pricing/Discounts files are in Shop.Core.Pricing on purpose, for the refactoring scenes: synced too, put back by 2.14)
                { id: '2.13/summary', check: async ctx => ({ ok: /Synced namespaces in [2-9] of \d+ files/.test(ctx.state.summary ?? '') && !/failed/.test(ctx.state.summary), detail: ctx.state.summary }) },
                {
                    id: '2.13/namespace-changed',
                    check: async ctx => {
                        // (\r?: the server writes the file again with the system's line ends, CRLF on Windows)
                        const { ok, text } = await ctx.file('src/Shop.Core/Orders/Shipment.cs', /^namespace Shop\.Core\.Orders;\r?$/m, 30);
                        return { ok, detail: text };
                    },
                },
                {
                    id: '2.13/using-follows',
                    check: async ctx => {
                        const { ok, text } = await ctx.file('src/Shop.Core/Pricing/ShippingCost.cs', text => /^using Shop\.Core\.Orders;\r?$/m.test(text) && !/Legacy/.test(text), 30);
                        return { ok, detail: text };
                    },
                },
            ],
            capture: {
                file: 'docs/images/sync-namespaces.gif', panel: 'closed', allow: ['toast'],
                shows: async ctx => [{ name: 'Shipment.cs in the editor', locator: ctx.win.locator('.tabs-container .tab.active', { hasText: 'Shipment.cs' }) }],
            },
        },
        {
            id: '2.14', title: 'Clean-up: the files of the Sync Namespaces scene are gone again', budget: 60, cleanup: '2.12',
            tour: { do: '(the sample as it was: the three files deleted, the C# files the sync changed put back)', expect: 'Neither file nor the .editorconfig is left; the C# files are as in the sample.' },
            run: async ctx => {
                await fresh(ctx);
                for (const path of Object.keys(SYNC_FILES)) rmSync(ctx.at(path), { force: true });
                // capture.sh's restore_sources: Sync Namespaces on Shop.Core also synced the sample's Pricing/Discounts files
                for (const path of sampleSources(ctx)) if (readFileSync(ctx.at(path), 'utf8') !== sampleFile(ctx, path)) writeFileSync(ctx.at(path), sampleFile(ctx, path));
            },
            expect: [{
                id: '2.14/files-gone',
                check: async ctx => {
                    const left = Object.keys(SYNC_FILES).filter(p => existsSync(ctx.at(p)));
                    const changed = sampleSources(ctx).filter(p => readFileSync(ctx.at(p), 'utf8') !== sampleFile(ctx, p));
                    return { ok: left.length === 0 && changed.length === 0, detail: `left ${json(left)}, changed ${json(changed)}` };
                },
            }],
        },
        {
            id: '2.15', title: 'A file the project removes (Legacy/Old.cs, <Compile Remove>) is not in the tree', budget: 120,
            tour: {
                do: 'Add `Legacy/Old.cs` to Shop.Core and `<Compile Remove="Legacy\\Old.cs" />` to Shop.Core.csproj; expand **Shop.Core**.',
                expect: 'Show All Files is off: Legacy, bin and obj are not shown.',
                doc: 'docs/solution-explorer.md#show-all-files-and-linked-files',
            },
            run: async ctx => {
                await fresh(ctx);
                mkdirSync(ctx.at('src/Shop.Core/Legacy'), { recursive: true });
                writeFileSync(ctx.at('src/Shop.Core/Legacy/Old.cs'), OLD_CS);
                writeFileSync(ctx.at(CORE_PROJECT), sampleFile(ctx, CORE_PROJECT).replace(/<\/Project>\s*$/, '  <ItemGroup>\n    <Compile Remove="Legacy\\Old.cs" />\n  </ItemGroup>\n\n</Project>\n'));
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Core']);
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [{
                id: '2.15/legacy-hidden',
                check: async ctx => {
                    const tree = await ctx.tree();
                    const pressed = await tree.getByRole('button', { name: 'Show All Files' }).getAttribute('aria-pressed');
                    const ok = await ctx.waitFor(async () => { const rows = await below(tree, 'Shop.Core'); return rows.includes('Pricing') && !rows.includes('Legacy') && !rows.includes('bin') && !rows.includes('obj'); }, 30);
                    return { ok: ok && pressed === 'false', detail: `Show All Files pressed ${pressed}; ${json(await below(tree, 'Shop.Core'))}` };
                },
            }],
        },
        {
            id: '2.16', title: 'Show All Files shows Old.cs greyed; Include In Project and Exclude From Project edit the project file', budget: 180,
            tour: {
                do: 'Click **Show All Files**, open **Legacy**, select **Old.cs**, right-click > **Include In Project**; **Show All Files** off; right-click **Old.cs** > **Exclude From Project**.',
                expect: 'Legacy, bin and obj appear greyed; Include deletes the `<Compile Remove>`, Old.cs stays when Show All Files goes off; Exclude writes it again and Old.cs leaves the tree.',
                doc: 'docs/solution-explorer.md#show-all-files-and-linked-files',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                const button = tree.getByRole('button', { name: 'Show All Files' });
                const greyed = async name => /\bexcluded\b/.test(await ctx.L.rowByName(tree, name).evaluate(e => e.className, undefined, { timeout: 2000 }).catch(() => ''));
                await ctx.hold(1);
                await button.click();
                if (!await ctx.waitFor(async () => await greyed('Legacy') && await greyed('bin') && await greyed('obj'), 20, 200)) throw new Error(`Show All Files: ${json(await below(tree, 'Shop.Core'))}`);
                ctx.state.greyed = true;
                await ctx.L.rowByName(tree, 'Legacy').click();
                await ctx.win.keyboard.press('ArrowRight');
                await ctx.waitFor(async () => !!await ctx.L.rowInfo(tree, 'Old.cs'), 10, 200);
                await ctx.L.rowByName(tree, 'Old.cs').click();
                await ctx.L.contextMenu(ctx.win, tree, 'Old.cs', ['Include In Project']);
                ctx.state.included = (await ctx.file(CORE_PROJECT, text => !removeLine.test(text), 30)).ok;
                await ctx.hold(1);
                await button.click();
                if (!await ctx.waitFor(async () => !await ctx.L.rowInfo(tree, 'bin') && !!await ctx.L.rowInfo(tree, 'Old.cs'), 20, 200)) throw new Error(`Show All Files off: ${json(await rowNames(tree))}`);
                await ctx.L.contextMenu(ctx.win, tree, 'Old.cs', ['Exclude From Project']);
                await ctx.waitFor(async () => !await ctx.L.rowInfo(tree, 'Old.cs'), 20, 200);
                await ctx.L.mouseOffTree(ctx.win, tree);
                await ctx.win.mouse.move(1000, 400);
                await ctx.hold(1);
            },
            expect: [
                { id: '2.16/greyed-with-show-all-files', check: async ctx => ({ ok: !!ctx.state.greyed, detail: 'Legacy, bin and obj did not show greyed' }) },
                { id: '2.16/include-deletes-the-remove', check: async ctx => ({ ok: !!ctx.state.included, detail: readFileSync(ctx.at(CORE_PROJECT), 'utf8') }) },
                {
                    id: '2.16/exclude-writes-it-again',
                    check: async ctx => {
                        const { ok, text } = await ctx.file(CORE_PROJECT, removeLine, 30);
                        const tree = await ctx.tree();
                        const gone = !await ctx.L.rowInfo(tree, 'Old.cs');
                        return { ok: ok && gone, detail: `${gone ? '' : 'Old.cs still in the tree; '}${text}` };
                    },
                },
            ],
            capture: {
                file: 'docs/images/show-all-files.gif', panel: 'closed', allow: ['toast'],
                shows: async ctx => [{ name: 'Shop.Core open', locator: (await ctx.tree()).locator('.tree-node', { hasText: 'Pricing' }).first() }],
            },
        },
        {
            id: '2.17', title: 'Clean-up: Shop.Core as in the sample again', budget: 60, cleanup: '2.15',
            tour: { do: '(the sample as it was: Legacy deleted, Shop.Core.csproj put back)', expect: 'Shop.Core.csproj is as in the sample.' },
            run: async ctx => {
                await fresh(ctx);
                rmSync(ctx.at('src/Shop.Core/Legacy'), { recursive: true, force: true });
                writeFileSync(ctx.at(CORE_PROJECT), sampleFile(ctx, CORE_PROJECT));
            },
            expect: [{
                id: '2.17/sample-again',
                check: async ctx => ({ ok: !existsSync(ctx.at('src/Shop.Core/Legacy')) && readFileSync(ctx.at(CORE_PROJECT), 'utf8') === sampleFile(ctx, CORE_PROJECT), detail: readFileSync(ctx.at(CORE_PROJECT), 'utf8') }),
            }],
        },
        {
            id: '2.18', title: 'A solution folder "tools" and a new C# file at the top of Shop.Core show in the tree', budget: 120,
            tour: {
                do: 'Add `<Folder Name="/tools/" />` to Contoso.slnx; expand **Shop.Core**; add `Coupon.cs` (namespace Shop.Core) to it.',
                expect: 'tools shows at the end of the solution; Coupon.cs below Pricing.',
                doc: 'docs/solution-explorer.md#drag-and-drop',
            },
            run: async ctx => {
                await fresh(ctx);
                // written in place: a replaced file reads as deleted to the solution's watcher
                writeFileSync(ctx.at('Contoso.slnx'), sampleFile(ctx, 'Contoso.slnx').replace(/<\/Solution>\s*$/, '  <Folder Name="/tools/" />\n</Solution>\n'));
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Core']);
                // created while Shop.Core is open: the tree only sees new files of a project it shows
                writeFileSync(ctx.at('src/Shop.Core/Coupon.cs'), COUPON);
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [{
                id: '2.18/rows-shown',
                check: async ctx => {
                    const tree = await ctx.tree();
                    const ok = await ctx.waitFor(async () => { const all = await rowNames(tree); return all.includes('Coupon.cs') && all.includes('tools'); }, 60);
                    return { ok, detail: json(await rowNames(tree)) };
                },
            }],
        },
        {
            id: '2.19', title: 'Drag a file onto a folder (Update Namespace) and a project onto a solution folder', budget: 180,
            tour: {
                do: 'Drag **Coupon.cs** onto **Pricing**, answer **Update Namespace**; drag **Shop.Generators** onto **tools**.',
                expect: 'Coupon.cs moves into Pricing with `namespace Shop.Core.Pricing;`, Pricing opens with it selected; Shop.Generators moves into tools, which opens with it selected.',
                doc: 'docs/solution-explorer.md#drag-and-drop',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                const row = name => ctx.L.rowByName(tree, name);
                await ctx.hold(1);
                await ctx.L.dragRow(ctx.win, row('Coupon.cs'), row('Pricing'), { hold: 1500, settleMs: 0 });
                ctx.state.question = await dialogText(ctx, 30);
                await ctx.hold(2);
                await dialog(ctx).getByRole('button', { name: 'Update Namespace', exact: true }).click();
                await ctx.file('src/Shop.Core/Pricing/Coupon.cs', /^namespace Shop\.Core\.Pricing;$/m, 60);
                // Pricing open with Coupon.cs selected (docs: the node it went into is open, the moved nodes selected once the project is
                // evaluated again). Not "Coupon.cs opens in an editor": nothing promises that, and that wait ran its 20 s each run (2026-12-30)
                ctx.state.movedSelected = await ctx.waitFor(async () => await isOpen(ctx, tree, 'Pricing')
                    && await row('Coupon.cs').getAttribute('aria-selected', { timeout: 1000 }).catch(() => null) === 'true', 20, 200);
                await ctx.hold(1);
                await ctx.L.dragRow(ctx.win, row('Shop.Generators'), row('tools'), { hold: 1500, settleMs: 0 });
                await ctx.file('Contoso.slnx', /<Folder Name="\/tools\/">\s*<Project Path="src\/Shop\.Generators\/Shop\.Generators\.csproj"/, 30);
                await ctx.waitFor(async () => await isOpen(ctx, tree, 'tools'), 10, 200);
                await ctx.L.mouseOffTree(ctx.win, tree);
                await ctx.win.mouse.move(1000, 400);
                await ctx.hold(1);
            },
            expect: [
                { id: '2.19/moved-file-selected', check: async ctx => ({ ok: !!ctx.state.movedSelected, detail: `Pricing open with Coupon.cs selected: ${!!ctx.state.movedSelected}` }) },
                { id: '2.19/namespace-question', check: async ctx => ({ ok: /Update namespace in 'Coupon\.cs'\?/.test(ctx.state.question ?? '') && /Shop\.Core\.Pricing/.test(ctx.state.question), detail: ctx.state.question }) },
                {
                    id: '2.19/file-moved-and-updated',
                    check: async ctx => {
                        const { ok, text } = await ctx.file('src/Shop.Core/Pricing/Coupon.cs', /^namespace Shop\.Core\.Pricing;$/m, 30);
                        return { ok: ok && !existsSync(ctx.at('src/Shop.Core/Coupon.cs')), detail: text };
                    },
                },
                {
                    id: '2.19/project-in-tools',
                    check: async ctx => {
                        const tree = await ctx.tree();
                        const { ok, text } = await ctx.file('Contoso.slnx', /<Folder Name="\/tools\/">\s*<Project Path="src\/Shop\.Generators\/Shop\.Generators\.csproj"/, 30);
                        const selected = await ctx.waitFor(async () => (await tree.locator('.tree-node.selected .node-name').allTextContents()).map(t => t.trim()).includes('Shop.Generators'), 10, 200);
                        return { ok: ok && selected && json(await below(tree, 'tools')) === '["Shop.Generators"]', detail: `selected ${selected}; below tools ${json(await below(tree, 'tools'))}; ${text}` };
                    },
                },
            ],
            capture: {
                file: 'docs/images/drag-and-drop.gif', panel: 'closed', allow: ['toast'],
                shows: async ctx => [{ name: 'Coupon.cs in the editor', locator: ctx.win.locator('.tabs-container .tab.active', { hasText: 'Coupon.cs' }) }],
            },
        },
        {
            id: '2.20', title: 'Clean-up: the solution and Shop.Core as in the sample again', budget: 60, cleanup: '2.18',
            tour: { do: '(the sample as it was: Contoso.slnx put back, Coupon.cs deleted)', expect: 'Shop.Generators is in src again; no Coupon.cs.' },
            run: async ctx => {
                await fresh(ctx);
                writeFileSync(ctx.at('Contoso.slnx'), sampleFile(ctx, 'Contoso.slnx'));
                for (const path of ['src/Shop.Core/Coupon.cs', 'src/Shop.Core/Pricing/Coupon.cs']) rmSync(ctx.at(path), { force: true });
            },
            expect: [{
                id: '2.20/sample-again',
                check: async ctx => {
                    const tree = await ctx.tree();
                    const ok = await ctx.waitFor(async () => !(await rowNames(tree)).includes('tools') && !(await rowNames(tree)).includes('Coupon.cs'), 30);
                    return { ok: ok && slnx(ctx) === sampleFile(ctx, 'Contoso.slnx'), detail: json(await rowNames(tree)) };
                },
            }],
        },
        {
            id: '2.21', title: "shinobi.solutionExplorer.location explorer: the Solution Explorer is a section of VS Code's Explorer", budget: 180,
            tour: {
                do: 'Set `"shinobi.solutionExplorer.location": "explorer"` in the workspace settings; open the Explorer, drag the Solution Explorer section up; expand **Contoso** > **src** > **Shop.Web**; open **Shop.Web/Program.cs**.',
                expect: 'The files above, the Solution Explorer below them in the same side bar; no Solution Explorer item in the activity bar.',
                doc: 'docs/solution-explorer.md#moving-the-solution-explorer',
            },
            run: async ctx => {
                await fresh(ctx);
                // the tree as capture.sh's scene had it (the steps before left Shop.Core and Pricing open)
                await collapseAll(ctx, await ctx.tree());
                ctx.state.settings = readFileSync(ctx.at('.vscode/settings.json'), 'utf8');
                // (without autoReveal the opened file does not unfold the folders in the files section)
                writeFileSync(ctx.at('.vscode/settings.json'), json({ 'shinobi.solutionExplorer.location': 'explorer', 'explorer.autoReveal': false }));
                if (!await ctx.waitFor(async () => await sectionHeader(ctx).count() > 0, 30)) throw new Error('no Solution Explorer section in the Explorer');
                await ctx.win.keyboard.press('Control+Shift+e');
                // the section starts low under the files: its top edge dragged up, so both show (capture.sh: to y 330)
                const header = sectionHeader(ctx);
                await header.waitFor({ timeout: 10000 });
                const box = await header.boundingBox();
                await ctx.win.mouse.move(box.x + 200, box.y);
                await ctx.win.mouse.down();
                for (const y of [box.y - 20, 600, 500, 400, 330]) await ctx.win.mouse.move(box.x + 200, y, { steps: 2 });
                await ctx.win.mouse.up();
                const frame = await showTreeIn(ctx, EXPLORER);
                if (!frame) throw new Error('the tree did not show in the Explorer');
                await ctx.L.expandPath(ctx.win, frame, ['Contoso', 'src', 'Shop.Web']);
                await ctx.L.rowByName(frame, 'Shop.Web').locator('.node-name').click();
                await quickOpen(ctx, 'src/Shop.Web/Program.cs');
                await ctx.L.mouseOffTree(ctx.win, frame);
                await ctx.win.mouse.move(1000, 900);
                ctx.state.frame = frame;
            },
            expect: [
                {
                    id: '2.21/in-the-explorer',
                    check: async ctx => {
                        const where = await containerOf(ctx, ctx.state.frame);
                        const items = await ctx.win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])').count();
                        return { ok: where === EXPLORER && await sectionHeader(ctx).count() > 0 && items === 0, detail: `${where}; ${items} activity bar item(s)` };
                    },
                },
                {
                    id: '2.21/section-dragged-up',
                    check: async ctx => {
                        const box = await sectionHeader(ctx).boundingBox();
                        return { ok: !!box && Math.abs(box.y - 330) < 40, detail: json(box) };
                    },
                },
            ],
            capture: {
                file: 'docs/images/explorer-location.png', panel: 'closed',
                shows: async ctx => [
                    { name: 'Program.cs in the editor', locator: ctx.win.locator('.tabs-container .tab.active', { hasText: 'Program.cs' }) },
                    { name: 'the Solution Explorer section', locator: sectionHeader(ctx) },
                ],
            },
        },
        {
            id: '2.22', title: 'location sidebar: the Solution Explorer is back in its own container', budget: 120,
            tour: { do: 'Set `"shinobi.solutionExplorer.location": "sidebar"`, then remove the setting again.', expect: 'The Solution Explorer has its activity bar item again and is no section of the Explorer.', doc: 'docs/solution-explorer.md#moving-the-solution-explorer' },
            run: async ctx => {
                await fresh(ctx);
                // sidebar first: a removed setting would leave the view where it is (capture.sh)
                writeFileSync(ctx.at('.vscode/settings.json'), json({ 'shinobi.solutionExplorer.location': 'sidebar' }));
                ctx.state.back = !!await showTreeIn(ctx, OWN_CONTAINER, 30);
                writeFileSync(ctx.at('.vscode/settings.json'), ctx.state.settings ?? '{}');
            },
            expect: [{
                id: '2.22/own-container',
                check: async ctx => {
                    const gone = await ctx.waitFor(async () => await sectionHeader(ctx).count() === 0, 15);
                    const frame = await showTreeIn(ctx, OWN_CONTAINER, 15);
                    return { ok: !!ctx.state.back && gone && !!frame, detail: `back ${ctx.state.back}, section gone ${gone}` };
                },
            }],
        },
    ],
};
