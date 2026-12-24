// manual-testing.md, "Test Phase 5 (template wizards)" on the Contoso sample: Add New Project on the solution and on a solution folder (framework, location), Add New
// Item on a folder (a class, an API Controller with read/write actions, a config file), rename a file with nested files (Index.cshtml with Index.cshtml.cs).
// Test audit 1.6: the built-in Interface, Record (a name typed with .cs), Enum and Struct in the folder "Admin Tools" (namespace Shop.Web.Admin_Tools, as
// Visual Studio makes it); the second Add New Project lists the template used before under "Recently used"; a category shows only its templates;
// the solution builds with everything the wizards added.
// #124: Add New Item into the collapsed folder "Admin Tools" opens it and selects the new file, as Visual Studio does.
// #195: the language filter (C# at first, then the language used last), an F# console app and a Visual Basic class library from the wizard, an F# source
// file added above Program.fs (the .fsproj's compile order), the Visual Basic Class and Module items; they build with the rest.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, rowInfo, contextMenu, findFrame, modal, renameRow, part, settle, check, readText } from './lib.mjs';

const ws = prepareWorkspace({}, { 'src/Shop.Web/Admin Tools/Panel.cs': 'namespace Shop.Web.Admin_Tools;\n\npublic class Panel\n{\n}\n' });
// On Windows a file dotnet is still writing cannot be opened (EBUSY/EPERM, run 50481418173): read as not written yet, the until() loops retry
const read = file => readText(file);
const slnx = () => read(join(ws.folder, 'Contoso.slnx'));
const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Pages']);
    await settle(win, tree);

    const addItem = async (folder, template, name, configure) => {
        await contextMenu(win, tree, folder, ['Add', 'New Item...']);
        const wiz = await findFrame(win, /Add New Item to/, 60);
        await wiz.getByPlaceholder('Search templates').fill(template);
        await win.waitForTimeout(800);
        await wiz.locator('[role=listbox] [role=option]').filter({ hasText: new RegExp(`^${template}`) }).first().click();
        await win.waitForTimeout(500);
        if (name !== undefined) await wiz.locator('#name').fill(name);
        if (configure) await configure(wiz);
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
    };

    await part('add new item', async () => {
        const pages = join(ws.folder, 'src/Shop.Web/Pages');
        await addItem('Pages', 'Class', 'Thing');
        check('Add New Item > Class writes Pages/Thing.cs with the folder\'s namespace', await until(() => existsSync(join(pages, 'Thing.cs')) && /namespace Shop\.Web\.Pages/.test(read(join(pages, 'Thing.cs')))), existsSync(join(pages, 'Thing.cs')) ? read(join(pages, 'Thing.cs')) : 'no file');
        check('and the tree shows it', await until(async () => !!await rowInfo(tree, 'Thing.cs')));
        await addItem('Pages', 'API Controller', 'OrdersController', async wiz => { await wiz.locator('#option-actions').check(); });
        const controller = join(pages, 'OrdersController.cs');
        check('API Controller with read/write actions writes the actions (Get, Post, Put, Delete)', await until(() => existsSync(controller) && /\[HttpPost\]/.test(read(controller)) && /\[HttpPut/.test(read(controller)) && /\[HttpDelete/.test(read(controller))), existsSync(controller) ? read(controller).slice(0, 300) : 'no file');
        await addItem('Pages', 'Web Config');
        check('a config file (Web Config) is written into the folder', await until(() => existsSync(join(pages, 'web.config'))), JSON.stringify(readdirSync(pages)));

        // The built-in C# types, in a folder whose name is no identifier
        const admin = join(ws.folder, 'src/Shop.Web/Admin Tools');
        for (const [template, name, file, declaration] of [
            ['Interface', 'IThing', 'IThing.cs', /public interface IThing\b/],
            ['Record', 'Price.cs', 'Price.cs', /public record Price\b/],
            ['Enum', 'Size', 'Size.cs', /public enum Size\b/],
            ['Struct', 'Point', 'Point.cs', /public struct Point\b/],
        ]) {
            await addItem('Admin Tools', template, name);
            const path = join(admin, file);
            check(`Add New Item > ${template} writes Admin Tools/${file} with namespace Shop.Web.Admin_Tools`, await until(() => /^namespace Shop\.Web\.Admin_Tools;/m.test(read(path)) && declaration.test(read(path))), read(path) || JSON.stringify(readdirSync(admin)));
            if (template === 'Interface') {
                // #124, as Visual Studio: the collapsed folder opens and the new file is selected (trackActiveItem is off)
                const selected = () => tree.locator('.tree-node.selected').allTextContents();
                check('the collapsed Admin Tools opens and IThing.cs is selected (#124)', await until(async () => (await selected()).some(row => row.includes('IThing.cs'))), JSON.stringify(await selected()));
                check('IThing.cs is in view', await tree.locator('.tree-node.selected').first().isVisible().catch(() => false));
            }
        }
        check('a name typed with .cs gets no second extension', !existsSync(join(admin, 'Price.cs.cs')), JSON.stringify(readdirSync(admin)));
        await expandPath(win, tree, ['Admin Tools']);
        check('the tree shows the new files in Admin Tools', await until(async () => (await Promise.all(['IThing.cs', 'Price.cs', 'Size.cs', 'Point.cs'].map(name => rowInfo(tree, name)))).every(Boolean)));
    });

    // The wizard starts on the language used last (#195), which the profile template of an earlier run can keep: each call picks its language
    const pickLanguage = async (wiz, label) => {
        await wiz.locator('[aria-haspopup=listbox][aria-label="Language"]').click();
        await wiz.getByRole('listbox', { name: 'Language' }).getByRole('option', { name: label, exact: true }).click();
    };
    const addProject = async (node, template, name, framework, inspect, language = 'C#') => {
        await contextMenu(win, tree, node, ['Add', 'New Project...']);
        const wiz = await findFrame(win, /Add New Project/, 60);
        await win.waitForTimeout(1000);
        if (inspect) await inspect(wiz);
        await pickLanguage(wiz, language);
        await wiz.getByPlaceholder('Search templates').fill(template);
        await win.waitForTimeout(800);
        await wiz.locator('[role=listbox] [role=option]').filter({ hasText: new RegExp(`^${template}`) }).first().click();
        await wiz.getByRole('button', { name: 'Next' }).click();
        await wiz.locator('#name').waitFor({ timeout: 20000 });
        await wiz.locator('#name').fill(name);
        if (framework) {
            await wiz.getByLabel('framework', { exact: true }).click();
            await wiz.getByRole('option', { name: new RegExp(`^${framework}\\b`) }).first().click();
        }
        const location = await wiz.locator('#location').inputValue().catch(() => '');
        await wiz.getByRole('button', { name: 'Create', exact: true }).click();
        return location;
    };

    await part('add new project', async () => {
        // netstandard2.1: Microsoft's SDK 11 offers only net11.0 and netstandard for a class library (no net8.0 or net10.0 any more)
        const location = await addProject('Contoso', 'Class Library', 'Lib2', 'netstandard2.1');
        const project = join(ws.folder, location, 'Lib2.csproj');
        check('Add New Project on the solution creates the project where the location says (relative to the solution, next to the other projects)', await until(() => existsSync(project), 120), `${location} ${existsSync(project)}`);
        check('with the chosen framework (netstandard2.1)', await until(() => /<TargetFramework>netstandard2\.1<\/TargetFramework>/.test(read(project))), read(project).slice(0, 300));
        check('and adds it to the solution, outside the solution folders', await until(() => /Lib2\.csproj/.test(slnx()) && !/<Folder[^>]*>[^]*?Lib2\.csproj[^]*?<\/Folder>/.test(slnx()), 30), slnx());
        await settle(win, tree);
        const toolLocation = await addProject('src', 'Console App', 'Tool2', undefined, async wiz => {
            const list = wiz.getByRole('listbox', { name: 'Templates' });
            const rows = async () => (await list.locator(':scope > *').allInnerTexts()).map(text => text.replace(/\s+/g, ' ').trim());
            await until(async () => (await list.getByRole('option').count()) > 3, 30);
            const first = await rows();
            check('"Recently used" lists Class Library, above "All templates"', /^Recently used$/i.test(first[0]) && /^Class Library/.test(first[1] ?? '') && first.findIndex(row => /^All templates$/i.test(row)) > 1, JSON.stringify(first.slice(0, 4)));
            // A category shows only its templates (the first tag of each), without the recent group
            await wiz.locator('[aria-haspopup=listbox][aria-label="Category"]').click();
            const categories = (await wiz.getByRole('listbox', { name: 'Category' }).getByRole('option').allInnerTexts()).map(text => text.trim());
            const category = categories.includes('Test') ? 'Test' : categories[1];
            await wiz.getByRole('listbox', { name: 'Category' }).getByRole('option', { name: category, exact: true }).click();
            const metas = async () => (await list.locator('[role=option] .meta').allInnerTexts()).map(meta => meta.split(' · ').pop().split(', ')[0].trim());
            check(`the category ${category} lists only its templates`, await until(async () => { const m = await metas(); return m.length > 0 && m.every(c => c === category); }, 10)
                && !(await rows()).some(row => /^Recently used$/i.test(row)), JSON.stringify(await metas()));
            await wiz.locator('[aria-haspopup=listbox][aria-label="Category"]').click();
            await wiz.getByRole('listbox', { name: 'Category' }).getByRole('option', { name: 'All categories', exact: true }).click();
        });
        const tool = join(ws.folder, toolLocation, 'Tool2.csproj');
        check('Add New Project on the solution folder src creates the project', await until(() => existsSync(tool), 120), `${toolLocation}`);
        check('inside src in the solution file', await until(() => /<Folder Name="\/src\/">[^]*?Tool2\.csproj[^]*?<\/Folder>/.test(slnx()), 30), slnx());
    });

    await part('F# and Visual Basic projects (#195)', async () => {
        const language = async (wiz, pick) => {
            const shown = (await wiz.locator('[aria-haspopup=listbox][aria-label="Language"]').innerText()).trim();
            if (pick) await pickLanguage(wiz, pick);
            return shown;
        };
        const consoleLanguages = async wiz => {
            const list = wiz.getByRole('listbox', { name: 'Templates' });
            return (await list.locator('[role=option]').filter({ hasText: /^Console App/ }).locator('.meta').allInnerTexts()).map(meta => meta.split(' · ')[0]);
        };
        const fsLocation = await addProject('Contoso', 'Console App', 'FsTool', undefined, async wiz => {
            await until(async () => (await wiz.getByRole('listbox', { name: 'Templates' }).getByRole('option').count()) > 3, 30);
            // C# was the language of the projects made before (in a fresh profile it is also the first one)
            check('the language filter starts on C#, the language used last, and Console App is listed in C# only', await language(wiz) === 'C#' && JSON.stringify(await consoleLanguages(wiz)) === '["C#"]', `${await language(wiz)} ${JSON.stringify(await consoleLanguages(wiz))}`);
            await language(wiz, 'All languages');
            const all = await consoleLanguages(wiz);
            check('All languages lists Console App in C#, F# and Visual Basic', ['C#', 'F#', 'Visual Basic'].every(l => all.includes(l)), JSON.stringify(all));
            await language(wiz, 'F#');
            check('F# lists the F# Console App only', JSON.stringify(await consoleLanguages(wiz)) === '["F#"]', JSON.stringify(await consoleLanguages(wiz)));
        }, 'F#');
        const fsproj = join(ws.folder, fsLocation, 'FsTool.fsproj');
        check('Add New Project makes the F# console app FsTool.fsproj', await until(() => existsSync(fsproj), 120), `${fsLocation} ${existsSync(fsproj)}`);
        check('and adds it to the solution', await until(() => /FsTool\.fsproj/.test(slnx()), 30), slnx());
        await settle(win, tree);

        const vbLocation = await addProject('Contoso', 'Class Library', 'VbLib', undefined, async wiz => {
            await until(async () => (await wiz.getByRole('listbox', { name: 'Templates' }).getByRole('option').count()) > 0, 30);
            check('the next wizard starts on F#, the language used last', await language(wiz) === 'F#', await language(wiz));
        }, 'Visual Basic');
        const vbproj = join(ws.folder, vbLocation, 'VbLib.vbproj');
        check('Add New Project makes the Visual Basic class library VbLib.vbproj', await until(() => existsSync(vbproj), 120), `${vbLocation} ${existsSync(vbproj)}`);
        check('and adds it to the solution', await until(() => /VbLib\.vbproj/.test(slnx()), 30), slnx());
        await settle(win, tree);

        // F#: Add Above on Program.fs writes the new file's <Compile> above it (an F# console app's entry point stays last)
        await expandPath(win, tree, ['FsTool']);
        await settle(win, tree);
        await contextMenu(win, tree, 'Program.fs', ['Add Above', 'New Item...']);
        const fsWiz = await findFrame(win, /Add New Item to/, 60);
        await fsWiz.getByPlaceholder('Search templates').fill('Source File');
        await fsWiz.locator('[role=listbox] [role=option]').filter({ hasText: /^Source File/ }).first().click();
        await fsWiz.locator('#name').fill('Helpers');
        await fsWiz.getByRole('button', { name: 'Add', exact: true }).click();
        const helpersFs = join(ws.folder, fsLocation, 'Helpers.fs');
        check('Source File writes Helpers.fs as a module', await until(() => /^module Helpers/.test(read(helpersFs))), read(helpersFs) || 'no file');
        check('the .fsproj compiles Helpers.fs before Program.fs', await until(() => /Include="Helpers\.fs"[^]*Include="Program\.fs"/.test(read(fsproj))), read(fsproj));

        // Visual Basic: Visual Studio's Class and Module
        await expandPath(win, tree, ['VbLib']);
        await settle(win, tree);
        const vbDir = join(ws.folder, vbLocation);
        await addItem('VbLib', 'Class', 'Customer');
        check('Add New Item > Class in VbLib writes Customer.vb', await until(() => /^Public Class Customer\b/m.test(read(join(vbDir, 'Customer.vb')))), read(join(vbDir, 'Customer.vb')) || JSON.stringify(readdirSync(vbDir)));
        await addItem('VbLib', 'Module', 'Helpers');
        check('Add New Item > Module in VbLib writes Helpers.vb', await until(() => /^Module Helpers\b/m.test(read(join(vbDir, 'Helpers.vb')))), read(join(vbDir, 'Helpers.vb')) || JSON.stringify(readdirSync(vbDir)));
        check('the tree shows Customer.vb and Helpers.vb', await until(async () => !!await rowInfo(tree, 'Customer.vb') && !!await rowInfo(tree, 'Helpers.vb')));
    });

    await part('rename with nested files', async () => {
        const pages = join(ws.folder, 'src/Shop.Web/Pages');
        await renameRow(win, tree, 'Privacy.cshtml', 'Policy.cshtml');
        const ask = await modal(win, 5);
        if (ask) { console.log(`note: renaming asked "${ask.text}"`); await ask.press(/No|Skip/.test(ask.text) ? 'No' : 'Cancel').catch(() => {}); }
        check('renaming Privacy.cshtml renames its nested Privacy.cshtml.cs too', await until(() => existsSync(join(pages, 'Policy.cshtml')) && existsSync(join(pages, 'Policy.cshtml.cs')) && !existsSync(join(pages, 'Privacy.cshtml.cs'))), JSON.stringify(readdirSync(pages)));
    });

    await part('builds', async () => {
        let ok = true, out = '';
        try { out = execFileSync('dotnet', ['build', 'Contoso.slnx', '-nologo', '-v', 'q', '-clp:NoSummary;ErrorsOnly'], { cwd: ws.folder, encoding: 'utf8' }); } catch (e) { ok = false; out = `${e.stdout ?? ''}${e.stderr ?? ''}`; }
        check('the solution builds with what the wizards added (Lib2, Tool2, FsTool, VbLib and their items, the C# types, the controller, the renamed page)', ok, out.slice(-1500));
    });
} finally { await app.close(); }
