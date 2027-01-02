// Side tour S-templates: the template wizards on a fresh Contoso (as the old checks ran, without the C# extension). Lift and shift of
// check-template-wizards.mjs (Add New Item on a folder: a class, an API Controller, Web Config, the built-in Interface/Record/Enum/Struct in
// the folder "Admin Tools" with #124's selection; Add New Project on the solution and on a solution folder, "Recently used", a category;
// #195's language filter, an F# console app, a Visual Basic class library, an F# file above Program.fs, Visual Basic's Class and Module;
// a rename with nested files; the solution builds), the rest of check-add-new-item-solution.mjs (its EditorConfig part is chapter 2's
// 2.3/2.4: Ctrl+Shift+A on a solution folder, a name already taken, Shift+Alt+A with an existing file) and check-dependencies-fresh.mjs
// (a fresh console project's Dependencies and its Add Service Reference...). Each check(...) of the old checks is a ctx.record of the
// step that does its part.
//
// Fixtures -> how they enter the chain: the old check wrote src/Shop.Web/Admin Tools/Panel.cs before VS Code started; here step 1 writes
// it while VS Code runs (the tree follows the file watchers). dependencies-fresh's `dotnet new console` + `dotnet sln add` run from the
// step (runIn). A HOME of its own (`ownHome`): the wizards' dotnet new and the build never read the user's NuGet.Config or template cache.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { escapeRegExp, json, recorded, runIn } from '../steps-lib.mjs';

const ID = 'S-templates';
const DOC = 'docs/templates.md';
const read = (ctx, path) => ctx.L.readText(ctx.at(path));
const slnx = ctx => read(ctx, 'Contoso.slnx');
const list = (ctx, dir) => existsSync(ctx.at(dir)) ? readdirSync(ctx.at(dir)) : [];

/** Waits (5 s at most) until the row is selected */
const selected = (ctx, tree, name) => ctx.waitFor(async () => /\bselected\b/.test(await ctx.L.rowByName(tree, name).getAttribute('class', { timeout: 1000 }).catch(() => '')), 5, 200);

/** A wizard's template: typed into its search box, then its row clicked once it is listed */
async function pickTemplate(ctx, wizard, template) {
    await wizard.getByPlaceholder('Search templates').fill(template);
    const option = wizard.locator('[role=listbox] [role=option]').filter({ hasText: new RegExp(`^${escapeRegExp(template)}`) }).first();
    await option.waitFor({ timeout: 15000 });
    await option.click();
}

/** Add > New Item... on a row (or Add Above > New Item... with `menu`), the template, its name and options, Add */
async function addItem(ctx, row, template, name, { configure, menu = ['Add', 'New Item...'] } = {}) {
    const tree = await ctx.tree();
    await ctx.L.contextMenu(ctx.win, tree, row, menu);
    const wizard = await ctx.L.findFrame(ctx.win, /Add New Item to/, 60);
    if (!wizard) throw new Error(`the Add New Item wizard of ${row} did not open`);
    await pickTemplate(ctx, wizard, template);
    if (name !== undefined) {
        await wizard.locator('#name').waitFor({ timeout: 10000 });
        await wizard.locator('#name').fill(name);
    }
    if (configure) await configure(wizard);
    await wizard.getByRole('button', { name: 'Add', exact: true }).click();
    return wizard;
}

/** The wizard's language dropdown set to `label` (the wizard starts on the language used last, #195) */
async function pickLanguage(wizard, label) {
    await wizard.locator('[aria-haspopup=listbox][aria-label="Language"]').click();
    await wizard.getByRole('listbox', { name: 'Language' }).getByRole('option', { name: label, exact: true }).click();
}
const languageShown = async wizard => (await wizard.locator('[aria-haspopup=listbox][aria-label="Language"]').innerText()).trim();
const templateCount = wizard => wizard.getByRole('listbox', { name: 'Templates' }).getByRole('option').count();
/** The languages Console App is listed in (each row's meta: "<language> · <tags>") */
const consoleLanguages = async wizard => (await wizard.getByRole('listbox', { name: 'Templates' }).locator('[role=option]').filter({ hasText: /^Console App/ }).locator('.meta').allInnerTexts()).map(meta => meta.split(' · ')[0]);

/** Add > New Project... on a row: `inspect(wizard)` first, then the language, template, name and framework; returns the location shown */
async function addProject(ctx, row, template, name, { framework, inspect, language = 'C#' } = {}) {
    const tree = await ctx.tree();
    await ctx.L.contextMenu(ctx.win, tree, row, ['Add', 'New Project...']);
    const wizard = await ctx.L.findFrame(ctx.win, /Add New Project/, 60);
    if (!wizard) throw new Error(`the Add New Project wizard of ${row} did not open`);
    await ctx.waitFor(async () => await templateCount(wizard) > 0, 60, 300);
    if (inspect) await inspect(wizard);
    await pickLanguage(wizard, language);
    await pickTemplate(ctx, wizard, template);
    await wizard.getByRole('button', { name: 'Next' }).click();
    await wizard.locator('#name').waitFor({ timeout: 20000 });
    await wizard.locator('#name').fill(name);
    if (framework) {
        await wizard.getByLabel('framework', { exact: true }).click();
        await wizard.getByRole('option', { name: new RegExp(`^${escapeRegExp(framework)}\\b`) }).first().click();
    }
    const location = await wizard.locator('#location').inputValue().catch(() => '');
    await wizard.getByRole('button', { name: 'Create', exact: true }).click();
    return location;
}
/** The location the wizard showed, made relative to the workspace when it is absolute (the old check joined it to the folder) */
const projectFile = (ctx, location, file) => /^([a-zA-Z]:)?[\\/]/.test(location) ? join(location, file) : ctx.at(location, file);

/** Clicks the row and waits until it is the selected one (the keys act on it) */
async function selectRow(ctx, tree, name) {
    await ctx.L.rowByName(tree, name).click();
    if (!await selected(ctx, tree, name)) throw new Error(`${name} did not get selected`);
}

export default {
    id: ID, title: 'The template wizards', from: 'contoso',
    launch: { ownHome: true },
    leaves: 'Contoso with what the wizards added (Lib2, Tool2, FsTool, VbLib, Fresh, the items), testsettings.json and NOTES.txt under tests',
    steps: [
        {
            id: `${ID}.1`, title: 'Add New Item on a folder: a class with the folder\'s namespace, an API Controller with read/write actions, Web Config', budget: 240,
            tour: {
                do: 'Right-click **Pages** in Shop.Web > **Add** > **New Item...**: **Class** "Thing", then **API Controller** "OrdersController" with read/write actions, then **Web Config**.',
                expect: 'Pages/Thing.cs (namespace Shop.Web.Pages) in the tree, OrdersController.cs with Get/Post/Put/Delete, web.config in Pages.',
                doc: DOC,
            },
            run: async ctx => {
                // the old check's fixture file: a folder whose name is no identifier, for step 2
                mkdirSync(ctx.at('src/Shop.Web/Admin Tools'), { recursive: true });
                writeFileSync(ctx.at('src/Shop.Web/Admin Tools/Panel.cs'), 'namespace Shop.Web.Admin_Tools;\n\npublic class Panel\n{\n}\n');
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Web', 'Pages']);
                await ctx.L.settle(ctx.win, tree);
                const pages = 'src/Shop.Web/Pages';
                await addItem(ctx, 'Pages', 'Class', 'Thing');
                ctx.record('class-thing-namespace', await ctx.waitFor(() => /namespace Shop\.Web\.Pages/.test(read(ctx, `${pages}/Thing.cs`))), read(ctx, `${pages}/Thing.cs`) || 'no file');
                ctx.record('tree-shows-thing', await ctx.waitFor(async () => !!await ctx.L.rowInfo(tree, 'Thing.cs')), json(await ctx.L.rows(tree).then(r => r.map(x => x.name)).catch(() => [])));
                await addItem(ctx, 'Pages', 'API Controller', 'OrdersController', { configure: async wizard => { await wizard.locator('#option-actions').check(); } });
                const controller = () => read(ctx, `${pages}/OrdersController.cs`);
                ctx.record('api-controller-actions', await ctx.waitFor(() => /\[HttpPost\]/.test(controller()) && /\[HttpPut/.test(controller()) && /\[HttpDelete/.test(controller())), controller().slice(0, 300) || 'no file');
                await addItem(ctx, 'Pages', 'Web Config');
                ctx.record('web-config', await ctx.waitFor(() => existsSync(ctx.at(pages, 'web.config'))), json(list(ctx, pages)));
            },
            expect: recorded(['class-thing-namespace', 'tree-shows-thing', 'api-controller-actions', 'web-config']),
        },
        {
            id: `${ID}.2`, title: 'Interface, Record (a name with .cs), Enum and Struct in "Admin Tools": namespace Shop.Web.Admin_Tools; the collapsed folder opens on the new file (#124)', budget: 240,
            tour: {
                do: 'With **Admin Tools** collapsed, right-click it > **Add** > **New Item...** > **Interface** "IThing"; then **Record** "Price.cs", **Enum** "Size", **Struct** "Point".',
                expect: 'Each file has `namespace Shop.Web.Admin_Tools;` and its declaration; Admin Tools opens with IThing.cs selected and in view; Price.cs has no second .cs.',
                doc: DOC,
            },
            run: async ctx => {
                const tree = await ctx.tree();
                const admin = 'src/Shop.Web/Admin Tools';
                let all = true;
                const details = [];
                for (const [template, name, file, declaration] of [
                    ['Interface', 'IThing', 'IThing.cs', /public interface IThing\b/],
                    ['Record', 'Price.cs', 'Price.cs', /public record Price\b/],
                    ['Enum', 'Size', 'Size.cs', /public enum Size\b/],
                    ['Struct', 'Point', 'Point.cs', /public struct Point\b/],
                ]) {
                    await addItem(ctx, 'Admin Tools', template, name);
                    const text = () => read(ctx, `${admin}/${file}`);
                    const ok = await ctx.waitFor(() => /^namespace Shop\.Web\.Admin_Tools;/m.test(text()) && declaration.test(text()));
                    all &&= ok;
                    details.push(`${template}: ${ok ? 'ok' : text() || json(list(ctx, admin))}`);
                    if (template === 'Interface') {
                        // #124, as Visual Studio: the collapsed folder opens and the new file is selected (trackActiveItem is off)
                        const rowsSelected = () => tree.locator('.tree-node.selected').allTextContents();
                        ctx.record('admin-tools-opens-ithing-selected', await ctx.waitFor(async () => (await rowsSelected()).some(row => row.includes('IThing.cs'))), json(await rowsSelected()));
                        ctx.record('ithing-in-view', await tree.locator('.tree-node.selected').first().isVisible().catch(() => false));
                    }
                }
                ctx.record('admin-tools-types-namespace', all, details.join(' | '));
                ctx.record('no-second-extension', !existsSync(ctx.at(admin, 'Price.cs.cs')), json(list(ctx, admin)));
                await ctx.L.expandPath(ctx.win, tree, ['Admin Tools']);
                ctx.record('tree-shows-admin-tools-files', await ctx.waitFor(async () => (await Promise.all(['IThing.cs', 'Price.cs', 'Size.cs', 'Point.cs'].map(name => ctx.L.rowInfo(tree, name)))).every(Boolean)),
                    json(await ctx.L.rows(tree).then(r => r.map(x => x.name)).catch(() => [])));
            },
            expect: recorded(['admin-tools-types-namespace', 'admin-tools-opens-ithing-selected', 'ithing-in-view', 'no-second-extension', 'tree-shows-admin-tools-files']),
        },
        {
            id: `${ID}.3`, title: 'Add New Project on the solution (netstandard2.1) and on the solution folder src; "Recently used"; a category shows only its templates', budget: 420,
            tour: {
                do: 'Right-click **Contoso** > **Add** > **New Project...** > **Class Library** "Lib2", framework netstandard2.1; then on **src**: look at the list, pick the **Test** category, back to all, **Console App** "Tool2".',
                expect: 'Lib2.csproj (netstandard2.1) where the location said, in Contoso.slnx outside the folders; the second wizard lists Class Library under "Recently used"; Test lists only test templates; Tool2 inside src in the .slnx.',
                doc: DOC,
            },
            run: async ctx => {
                // netstandard2.1: Microsoft's SDK 11 offers only net11.0 and netstandard for a class library (no net8.0 or net10.0 any more)
                const location = await addProject(ctx, 'Contoso', 'Class Library', 'Lib2', { framework: 'netstandard2.1' });
                const lib2 = projectFile(ctx, location, 'Lib2.csproj');
                ctx.record('project-on-solution-at-location', await ctx.waitFor(() => existsSync(lib2), 120), `${location} ${existsSync(lib2)}`);
                ctx.record('chosen-framework-netstandard2-1', await ctx.waitFor(() => /<TargetFramework>netstandard2\.1<\/TargetFramework>/.test(ctx.L.readText(lib2))), ctx.L.readText(lib2).slice(0, 300));
                ctx.record('added-outside-solution-folders', await ctx.waitFor(() => /Lib2\.csproj/.test(slnx(ctx)) && !/<Folder[^>]*>[^]*?Lib2\.csproj[^]*?<\/Folder>/.test(slnx(ctx))), slnx(ctx));
                const tree = await ctx.tree();
                await ctx.L.settle(ctx.win, tree);
                const toolLocation = await addProject(ctx, 'src', 'Console App', 'Tool2', {
                    inspect: async wizard => {
                        const listbox = wizard.getByRole('listbox', { name: 'Templates' });
                        const rows = async () => (await listbox.locator(':scope > *').allInnerTexts()).map(text => text.replace(/\s+/g, ' ').trim());
                        await ctx.waitFor(async () => await templateCount(wizard) > 3, 30, 300);
                        const first = await rows();
                        ctx.record('recently-used-lists-class-library', /^Recently used$/i.test(first[0]) && /^Class Library/.test(first[1] ?? '') && first.findIndex(row => /^All templates$/i.test(row)) > 1, json(first.slice(0, 4)));
                        // A category shows only its templates (the first tag of each), without the recent group
                        await wizard.locator('[aria-haspopup=listbox][aria-label="Category"]').click();
                        const categories = (await wizard.getByRole('listbox', { name: 'Category' }).getByRole('option').allInnerTexts()).map(text => text.trim());
                        const category = categories.includes('Test') ? 'Test' : categories[1];
                        await wizard.getByRole('listbox', { name: 'Category' }).getByRole('option', { name: category, exact: true }).click();
                        const metas = async () => (await listbox.locator('[role=option] .meta').allInnerTexts()).map(meta => meta.split(' · ').pop().split(', ')[0].trim());
                        ctx.record('category-lists-only-its-templates', await ctx.waitFor(async () => { const m = await metas(); return m.length > 0 && m.every(c => c === category); }, 10, 300)
                            && !(await rows()).some(row => /^Recently used$/i.test(row)), `${category}: ${json(await metas())}`);
                        await wizard.locator('[aria-haspopup=listbox][aria-label="Category"]').click();
                        await wizard.getByRole('listbox', { name: 'Category' }).getByRole('option', { name: 'All categories', exact: true }).click();
                    },
                });
                const tool2 = projectFile(ctx, toolLocation, 'Tool2.csproj');
                ctx.record('project-on-src-created', await ctx.waitFor(() => existsSync(tool2), 120), toolLocation);
                ctx.record('inside-src-in-solution-file', await ctx.waitFor(() => /<Folder Name="\/src\/">[^]*?Tool2\.csproj[^]*?<\/Folder>/.test(slnx(ctx))), slnx(ctx));
            },
            expect: recorded(['project-on-solution-at-location', 'chosen-framework-netstandard2-1', 'added-outside-solution-folders', 'recently-used-lists-class-library', 'category-lists-only-its-templates', 'project-on-src-created', 'inside-src-in-solution-file']),
        },
        {
            id: `${ID}.4`, title: 'The language filter (#195): C# first, All languages, F#; an F# console app and a Visual Basic class library', budget: 420,
            tour: {
                do: 'Right-click **Contoso** > **Add** > **New Project...**; look at **Console App**; switch the language to **All languages**, then **F#**; create the F# **Console App** "FsTool". Then **Add New Project...** again: **Visual Basic** **Class Library** "VbLib".',
                expect: 'The filter starts on C# (Console App in C# only); All languages lists it in C#, F#, Visual Basic; F# only the F# one. FsTool.fsproj in the solution; the next wizard starts on F#; VbLib.vbproj in the solution.',
                doc: DOC,
            },
            run: async ctx => {
                const fsLocation = await addProject(ctx, 'Contoso', 'Console App', 'FsTool', {
                    language: 'F#',
                    inspect: async wizard => {
                        await ctx.waitFor(async () => await templateCount(wizard) > 3, 30, 300);
                        // C# was the language of the projects made before (in a fresh profile it is also the first one)
                        ctx.record('language-filter-starts-on-csharp', await languageShown(wizard) === 'C#' && json(await consoleLanguages(wizard)) === '["C#"]', `${await languageShown(wizard)} ${json(await consoleLanguages(wizard))}`);
                        await pickLanguage(wizard, 'All languages');
                        const all = await consoleLanguages(wizard);
                        ctx.record('all-languages-console-app', ['C#', 'F#', 'Visual Basic'].every(l => all.includes(l)), json(all));
                        await pickLanguage(wizard, 'F#');
                        ctx.record('fsharp-lists-fsharp-console-only', json(await consoleLanguages(wizard)) === '["F#"]', json(await consoleLanguages(wizard)));
                    },
                });
                ctx.state.fsDir = fsLocation;
                const fsproj = projectFile(ctx, fsLocation, 'FsTool.fsproj');
                ctx.record('fsharp-console-app-made', await ctx.waitFor(() => existsSync(fsproj), 120), `${fsLocation} ${existsSync(fsproj)}`);
                ctx.record('fsharp-added-to-solution', await ctx.waitFor(() => /FsTool\.fsproj/.test(slnx(ctx))), slnx(ctx));
                await ctx.L.settle(ctx.win, await ctx.tree());
                const vbLocation = await addProject(ctx, 'Contoso', 'Class Library', 'VbLib', {
                    language: 'Visual Basic',
                    inspect: async wizard => { ctx.record('next-wizard-starts-on-fsharp', await languageShown(wizard) === 'F#', await languageShown(wizard)); },
                });
                ctx.state.vbDir = vbLocation;
                const vbproj = projectFile(ctx, vbLocation, 'VbLib.vbproj');
                ctx.record('vb-class-library-made', await ctx.waitFor(() => existsSync(vbproj), 120), `${vbLocation} ${existsSync(vbproj)}`);
                ctx.record('vb-added-to-solution', await ctx.waitFor(() => /VbLib\.vbproj/.test(slnx(ctx))), slnx(ctx));
            },
            expect: recorded(['language-filter-starts-on-csharp', 'all-languages-console-app', 'fsharp-lists-fsharp-console-only', 'fsharp-console-app-made', 'fsharp-added-to-solution', 'next-wizard-starts-on-fsharp', 'vb-class-library-made', 'vb-added-to-solution']),
        },
        {
            id: `${ID}.5`, title: 'An F# Source File above Program.fs (compile order); Visual Basic\'s Class and Module', budget: 300,
            tour: {
                do: 'Expand **FsTool**, right-click **Program.fs** > **Add Above** > **New Item...** > **Source File** "Helpers". Expand **VbLib**: **Add** > **New Item...** > **Class** "Customer", then **Module** "Helpers".',
                expect: 'Helpers.fs is a module compiled before Program.fs in FsTool.fsproj; Customer.vb (Public Class Customer) and Helpers.vb (Module Helpers) in VbLib and the tree.',
                doc: DOC,
            },
            run: async ctx => {
                const fsDir = ctx.state.fsDir ?? 'FsTool';
                const vbDir = ctx.state.vbDir ?? 'VbLib';
                const at = (location, file) => projectFile(ctx, location, file);
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['FsTool']);
                await ctx.L.settle(ctx.win, tree);
                // F#: Add Above on Program.fs writes the new file's <Compile> above it (an F# console app's entry point stays last)
                await addItem(ctx, 'Program.fs', 'Source File', 'Helpers', { menu: ['Add Above', 'New Item...'] });
                ctx.record('source-file-helpers-fs-module', await ctx.waitFor(() => /^module Helpers/.test(ctx.L.readText(at(fsDir, 'Helpers.fs')))), ctx.L.readText(at(fsDir, 'Helpers.fs')) || 'no file');
                ctx.record('fsproj-compiles-helpers-before-program', await ctx.waitFor(() => /Include="Helpers\.fs"[^]*Include="Program\.fs"/.test(ctx.L.readText(at(fsDir, 'FsTool.fsproj')))), ctx.L.readText(at(fsDir, 'FsTool.fsproj')));
                // Visual Basic: Visual Studio's Class and Module
                await ctx.L.expandPath(ctx.win, tree, ['VbLib']);
                await ctx.L.settle(ctx.win, tree);
                await addItem(ctx, 'VbLib', 'Class', 'Customer');
                ctx.record('vb-class-customer', await ctx.waitFor(() => /^Public Class Customer\b/m.test(ctx.L.readText(at(vbDir, 'Customer.vb')))), ctx.L.readText(at(vbDir, 'Customer.vb')) || 'no file');
                await addItem(ctx, 'VbLib', 'Module', 'Helpers');
                ctx.record('vb-module-helpers', await ctx.waitFor(() => /^Module Helpers\b/m.test(ctx.L.readText(at(vbDir, 'Helpers.vb')))), ctx.L.readText(at(vbDir, 'Helpers.vb')) || 'no file');
                ctx.record('tree-shows-vb-files', await ctx.waitFor(async () => !!await ctx.L.rowInfo(tree, 'Customer.vb') && !!await ctx.L.rowInfo(tree, 'Helpers.vb')));
            },
            expect: recorded(['source-file-helpers-fs-module', 'fsproj-compiles-helpers-before-program', 'vb-class-customer', 'vb-module-helpers', 'tree-shows-vb-files']),
        },
        {
            id: `${ID}.6`, title: 'Renaming Privacy.cshtml renames its nested Privacy.cshtml.cs too', budget: 120,
            tour: {
                do: 'Rename **Privacy.cshtml** in Pages to **Policy.cshtml** (F2).',
                expect: 'Policy.cshtml and Policy.cshtml.cs on disk, no Privacy.cshtml.cs.',
                doc: DOC,
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Web', 'Pages']);
                await ctx.L.renameRow(ctx.win, tree, 'Privacy.cshtml', 'Policy.cshtml');
                const ask = await ctx.L.modal(ctx.win, 5);
                if (ask) { ctx.note(`renaming asked "${ask.text}"`); await ask.press(/No|Skip/.test(ask.text) ? 'No' : 'Cancel').catch(() => {}); }
                const pages = 'src/Shop.Web/Pages';
                ctx.record('rename-renames-nested-file', await ctx.waitFor(() => existsSync(ctx.at(pages, 'Policy.cshtml')) && existsSync(ctx.at(pages, 'Policy.cshtml.cs')) && !existsSync(ctx.at(pages, 'Privacy.cshtml.cs'))), json(list(ctx, pages)));
            },
            expect: recorded(['rename-renames-nested-file']),
        },
        {
            id: `${ID}.7`, title: 'The solution builds with everything the wizards added', budget: 600,
            tour: {
                do: 'Build Contoso.slnx (`dotnet build`).',
                expect: 'It builds: Lib2, Tool2, FsTool, VbLib and their items, the C# types, the controller, the renamed page.',
                doc: 'docs/templates.md',
            },
            run: async ctx => {
                const { code, out } = await runIn(ctx, 'dotnet', ['build', 'Contoso.slnx', '-nologo', '-v', 'q', '-clp:NoSummary;ErrorsOnly'], { seconds: 540 });
                ctx.record('solution-builds-with-wizard-output', code === 0, out.slice(-1500));
            },
            expect: recorded(['solution-builds-with-wizard-output']),
        },
        // --- check-add-new-item-solution.mjs (its EditorConfig part is chapter 2's 2.3/2.4) -------------------------------------------
        {
            id: `${ID}.8`, title: 'Ctrl+Shift+A on the solution folder tests: a JSON file next to the solution, under tests', budget: 180,
            tour: {
                do: 'Select the solution folder **tests**, press **Ctrl+Shift+A**, pick **JSON File** "testsettings", **Add**.',
                expect: 'testsettings.json next to Contoso.slnx (not in tests/ on disk), in the .slnx under tests, open in the editor and under tests in the tree.',
                doc: DOC,
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Contoso']);
                // the key goes where the focus is: right after the build of .7 the tree can redraw and the key reach the editor (the
                // renamed Privacy.cshtml's "file not found" stayed on screen while the wizard never came, 2026-12-26 and -29): once more
                let wizard;
                for (let attempt = 1; attempt <= 2 && !wizard; attempt++) {
                    await selectRow(ctx, tree, 'tests');
                    await ctx.win.keyboard.press('Control+Shift+A');
                    wizard = await ctx.L.findFrame(ctx.win, /Add New Item to tests/, attempt === 1 ? 15 : 45);
                    if (!wizard) ctx.note(`Ctrl+Shift+A opened no wizard (try ${attempt}); the focus: ${await ctx.win.evaluate(() => document.activeElement?.className ?? '').catch(() => '?')}`);
                }
                if (!wizard) throw new Error('Ctrl+Shift+A opened no Add New Item to tests');
                await pickTemplate(ctx, wizard, 'JSON File');
                await wizard.locator('#name').fill('testsettings');
                await wizard.getByRole('button', { name: 'Add', exact: true }).click();
                ctx.record('written-next-to-solution', await ctx.waitFor(() => existsSync(ctx.at('testsettings.json'))), json(list(ctx, '')));
                ctx.record('not-in-tests-folder', !existsSync(ctx.at('tests', 'testsettings.json')));
                ctx.record('in-slnx-under-tests', await ctx.waitFor(() => /<Folder Name="\/tests\/">[^]*?<File Path="testsettings\.json" \/>[^]*?<\/Folder>/.test(slnx(ctx))), slnx(ctx));
                ctx.record('open-in-the-editor', await ctx.waitFor(async () => (await ctx.L.editorTabs(ctx.win)).includes('testsettings.json')), json(await ctx.L.editorTabs(ctx.win)));
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'tests']);
                ctx.record('tree-shows-it-under-tests', await ctx.waitFor(async () => !!await ctx.L.rowInfo(tree, 'testsettings.json')));
            },
            expect: recorded(['written-next-to-solution', 'not-in-tests-folder', 'in-slnx-under-tests', 'open-in-the-editor', 'tree-shows-it-under-tests']),
        },
        {
            id: `${ID}.9`, title: 'A name already taken: it asks before replacing; Cancel keeps the file and the .slnx', budget: 150,
            tour: {
                do: 'Right-click **tests** > **Add** > **New Item...** > **JSON File** "testsettings" again, **Add**; answer **Cancel**.',
                expect: 'A question that testsettings.json already exists; after Cancel the file and Contoso.slnx are unchanged.',
                doc: DOC,
            },
            run: async ctx => {
                const file = ctx.at('testsettings.json');
                writeFileSync(file, '{ "keep": true }\n');
                const before = slnx(ctx);
                const wizard = await addItem(ctx, 'tests', 'JSON File', 'testsettings');
                const question = await ctx.L.modal(ctx.win, 10);
                ctx.record('asks-before-replacing', !!question && /testsettings\.json' already exists/.test(question.text), question?.text);
                if (question) await question.press('Cancel');
                // Cancel must NOT replace the file: a change within 3 s would fail
                const changed = await ctx.waitFor(() => readFileSync(file, 'utf8') !== '{ "keep": true }\n' || slnx(ctx) !== before, 3, 250);
                ctx.record('cancel-keeps-the-file', !changed && readFileSync(file, 'utf8') === '{ "keep": true }\n', readFileSync(file, 'utf8'));
                ctx.record('and-the-slnx', slnx(ctx) === before, slnx(ctx));
                await wizard.getByRole('button', { name: 'Cancel', exact: true }).click({ timeout: 3000 }).catch(() => {});
            },
            expect: recorded(['asks-before-replacing', 'cancel-keeps-the-file', 'and-the-slnx']),
        },
        {
            id: `${ID}.10`, title: 'Shift+Alt+A on the solution folder tests: an existing file lands under tests, unchanged', budget: 150,
            tour: {
                do: 'Select **tests**, press **Shift+Alt+A** and pick NOTES.txt (next to the solution) in the file dialog.',
                expect: 'NOTES.txt under tests in the .slnx and the tree; the file is not copied or changed.',
                doc: DOC,
            },
            run: async ctx => {
                const file = ctx.at('NOTES.txt');
                writeFileSync(file, 'notes\n');
                const tree = await ctx.tree();
                await selectRow(ctx, tree, 'tests');
                await ctx.win.keyboard.press('Shift+Alt+A');
                await ctx.L.answerFileDialog(ctx.win, file);
                ctx.record('in-slnx-under-tests', await ctx.waitFor(() => /<Folder Name="\/tests\/">[^]*?<File Path="NOTES\.txt" \/>[^]*?<\/Folder>/.test(slnx(ctx))), slnx(ctx));
                ctx.record('file-not-copied-or-changed', readFileSync(file, 'utf8') === 'notes\n' && !existsSync(ctx.at('tests', 'NOTES.txt')));
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'tests']);
                ctx.record('tree-shows-it-under-tests', await ctx.waitFor(async () => !!await ctx.L.rowInfo(tree, 'NOTES.txt')));
            },
            expect: recorded(['in-slnx-under-tests', 'file-not-copied-or-changed', 'tree-shows-it-under-tests']),
        },
        // --- check-dependencies-fresh.mjs --------------------------------------------------------------------------------------
        {
            id: `${ID}.11`, title: 'A fresh `dotnet new console` project added to the solution shows Dependencies with its five groups', budget: 240,
            tour: {
                do: 'In a terminal: `dotnet new console -n Fresh -o src/Fresh` and `dotnet sln Contoso.slnx add src/Fresh/Fresh.csproj --solution-folder src`; expand **src** > **Fresh** > **Dependencies**.',
                expect: 'Fresh has Dependencies with Analyzers, Packages, Projects, Assemblies and Frameworks.',
                doc: DOC,
            },
            run: async ctx => {
                const framework = ctx.L.templateFramework().trim().split(/\s+/).filter(Boolean);
                const made = await runIn(ctx, 'dotnet', ['new', 'console', '-n', 'Fresh', '-o', 'src/Fresh', '--no-restore', ...framework], { seconds: 180 });
                if (made.code !== 0) throw new Error(`dotnet new console: ${made.out.slice(-500)}`);
                const added = await runIn(ctx, 'dotnet', ['sln', 'Contoso.slnx', 'add', 'src/Fresh/Fresh.csproj', '--solution-folder', 'src'], { seconds: 120 });
                if (added.code !== 0) throw new Error(`dotnet sln add: ${added.out.slice(-500)}`);
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                // the tree follows the .slnx's watcher
                if (!await ctx.waitFor(async () => !!await ctx.L.rowInfo(tree, 'Fresh'), 60, 500)) throw new Error(`Fresh did not show: ${json(await ctx.L.rows(tree).then(r => r.map(x => x.name)).catch(() => []))}`);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Fresh', 'Dependencies']);
                const read = async () => {
                    const rows = await tree.locator('.tree-node').evaluateAll(l => l.map(e => ({ name: e.textContent.trim(), depth: parseFloat(getComputedStyle(e).paddingLeft) || 0 })));
                    const at = rows.findIndex((r, i) => r.name === 'Dependencies' && rows.slice(0, i).some(x => x.name === 'Fresh'));
                    const below = [];
                    for (let i = at + 1; at >= 0 && i < rows.length && rows[i].depth > rows[at].depth; i++) below.push(rows[i].name);
                    return { rows, at, below };
                };
                // the groups under Dependencies come a moment after it opened: wait for the last of them (the records say which is missing)
                await ctx.waitFor(async () => (await read()).below.includes('Frameworks'), 15, 300);
                const { rows, at, below } = await read();
                ctx.record('fresh-has-dependencies', at >= 0, json(rows.map(r => r.name)));
                for (const name of ['Analyzers', 'Packages', 'Projects', 'Assemblies', 'Frameworks']) ctx.record('dependencies-has-group', below.some(n => n === name), `${name}: ${json(below)}`);
            },
            expect: recorded(['fresh-has-dependencies', 'dependencies-has-group']),
        },
        {
            id: `${ID}.12`, title: 'The Dependencies node\'s menu has Add Service Reference..., offering WCF and gRPC like the project\'s Add > Service Reference...', budget: 150,
            tour: {
                do: 'Right-click Fresh\'s **Dependencies** > **Add Service Reference...**; then **Fresh** > **Add** > **Service Reference...**.',
                expect: 'Both offer WCF Web Service and gRPC, the same choices.',
                doc: 'docs/connected-services.md',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                const menu = await ctx.L.menuLabels(ctx.win, tree, 'Dependencies');
                ctx.record('dependencies-menu-add-service-reference', menu.includes('Add Service Reference...'), json(menu));
                await ctx.win.keyboard.press('Escape');
                const offered = async (node, path) => {
                    await ctx.L.contextMenu(ctx.win, tree, node, path);
                    let items = [];
                    await ctx.waitFor(async () => (items = await ctx.L.quickItems(ctx.win)).length > 0, 15, 250);
                    await ctx.win.keyboard.press('Escape');
                    await ctx.win.locator('.quick-input-widget').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
                    return items;
                };
                const fromDependencies = await offered('Dependencies', ['Add Service Reference...']);
                ctx.record('offers-wcf-and-grpc', fromDependencies.some(i => /^WCF Web Service/.test(i)) && fromDependencies.some(i => /^gRPC/.test(i)), json(fromDependencies));
                // on a project it sits in the Add submenu, as in Visual Studio
                const fromProject = await offered('Fresh', ['Add', 'Service Reference...']);
                ctx.record('same-choices-as-project-menu', json(fromProject) === json(fromDependencies), `${json(fromProject)} vs ${json(fromDependencies)}`);
            },
            expect: recorded(['dependencies-menu-add-service-reference', 'offers-wcf-and-grpc', 'same-choices-as-project-menu']),
        },
    ],
};
