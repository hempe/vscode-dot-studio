// docs/scaffolding.md, Add New Scaffolded Item... on a copy of src/__fixtures__/entity-framework (Shop.Web: a web project with SQLite, ShopContext with
// Products and AuditContext; Shop.Data: a library with its own DbContext; Shop.Plain: no web SDK), with a throwaway HOME (nothing global, the tool
// goes into the copy's tool manifest):
// - the menu item: on Shop.Web and its folders, not on the library Shop.Data or Shop.Plain
// - MVC Controller with views, using Entity Framework into Controllers: the tool question (Install for this Repository), the packages question
//   listing CodeGeneration.Design 10.x and EF Tools 10.0.16 (the project's EF version), then ProductsController.cs and Views/Products/*.cshtml,
//   the controller opens; the tool is in .config/dotnet-tools.json, the packages in Shop.Web.csproj
// - the same name again: the wizard says it exists and stays open
// - Razor Pages using Entity Framework (CRUD) into Pages/Products: no question (all there), the five pages with their PageModels
// - Identity with a new DbContext (SQLite): the Identity packages asked for, Login and Register in Areas/Identity, Program.cs registers it
// - `dotnet build` of Shop.Web succeeds with the generated files
// Needs the .NET 10 SDK; restores from nuget.org.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, contextMenu, menuLabels, findFrame, modal, editorTabs, isolateHome, sh, settle, part, check,
} from './lib.mjs';

const ws = prepareFixture('entity-framework', {}, {
    'Shop.Web/Controllers/readme.txt': 'Controllers go here.\n',
    'Shop.Web/Pages/Products/readme.txt': 'Product pages go here.\n',
});
isolateHome(ws);
process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
process.env.DOTNET_NOLOGO = '1';
const restore = await sh(ws, 'dotnet restore Shop.slnx 2>&1');
check('the fixture restores', /Restored|up-to-date/.test(restore) && !/error/i.test(restore), restore.slice(-800));

const web = join(ws.folder, 'Shop.Web');
const read = file => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const list = dir => existsSync(dir) ? readdirSync(dir).sort() : [];

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    await expandPath(win, tree, ['Shop', 'Shop.Web', 'Pages', 'Products']);
    await expandPath(win, tree, ['Shop', 'Shop.Web', 'Controllers']);
    await settle(win, tree);

    /** Opens the wizard on a row, picks the scaffolder and returns the frame on its page */
    const openScaffolder = async (row, scaffolder) => {
        await contextMenu(win, tree, row, ['Add', 'New Scaffolded Item...']);
        const wiz = await findFrame(win, /Add New Scaffolded Item/, 60);
        await wiz.getByRole('option', { name: scaffolder, exact: true }).click();
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        await wiz.getByRole('heading', { name: `Add ${scaffolder}` }).waitFor({ timeout: 20000 });
        return wiz;
    };
    const pick = async (wiz, field, option) => {
        await wiz.locator(field).click();
        await wiz.getByRole('option', { name: option, exact: true }).click();
    };

    await part('menus', async () => {
        const webMenu = await menuLabels(win, tree, 'Shop.Web', 'Add');
        check('Shop.Web has Add > New Scaffolded Item...', webMenu.includes('New Scaffolded Item...'), JSON.stringify(webMenu));
        const folderMenu = await menuLabels(win, tree, 'Controllers', 'Add');
        check('its folder Controllers too', folderMenu.includes('New Scaffolded Item...'), JSON.stringify(folderMenu));
        for (const project of ['Shop.Data', 'Shop.Plain']) {
            const menu = await menuLabels(win, tree, project, 'Add');
            check(`${project} (not a web project) does not`, menu.length > 0 && !menu.includes('New Scaffolded Item...'), JSON.stringify(menu));
        }
    });

    await part('mvc controller with views', async () => {
        const wiz = await openScaffolder('Controllers', 'MVC Controller with views, using Entity Framework');
        await pick(wiz, '#model', 'Product (Shop.Web)');
        await pick(wiz, '#context', 'ShopContext (Shop.Web)');
        check('the name follows the model', await wiz.locator('#name').inputValue() === 'ProductsController', await wiz.locator('#name').inputValue());
        check('an existing DbContext keeps its provider (SQLite, not changeable)',
            /SQLite/.test(await wiz.locator('#provider').innerText()) && await wiz.locator('#provider').isDisabled(), await wiz.locator('#provider').innerText());
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();

        const tool = await modal(win, 60);
        check('the generator is missing: install it for the repository or globally', !!tool && /dotnet-aspnet-codegenerator/.test(tool.text)
            && ['Install for this Repository', 'Install Globally'].every(b => tool.buttons.includes(b)), JSON.stringify(tool));
        await tool?.press('Install for this Repository');
        const packages = await modal(win, 240);
        check('then asks before adding the packages, with their versions', !!packages && /Scaffolding adds these packages to Shop\.Web/.test(packages.text)
            && /Microsoft\.VisualStudio\.Web\.CodeGeneration\.Design 10\.\d+\.\d+/.test(packages.text) && /Microsoft\.EntityFrameworkCore\.Tools 10\.0\.16/.test(packages.text)
            && !/Sqlite/.test(packages.text), packages?.text);
        await packages?.press('Add Packages');

        const controller = join(web, 'Controllers', 'ProductsController.cs');
        check('ProductsController.cs is written into Controllers', await until(() => /class ProductsController/.test(read(controller)), 420), JSON.stringify(list(join(web, 'Controllers'))));
        check('with the views in Views/Products', await until(() => ['Create', 'Delete', 'Details', 'Edit', 'Index'].every(v => existsSync(join(web, 'Views', 'Products', `${v}.cshtml`))), 30),
            JSON.stringify(list(join(web, 'Views', 'Products'))));
        check('the controller opens', await until(async () => (await editorTabs(win)).includes('ProductsController.cs'), 30), JSON.stringify(await editorTabs(win)));
        check('the wizard tab closed', !(await editorTabs(win)).some(tab => /Scaffolded/.test(tab)), JSON.stringify(await editorTabs(win)));
        // `dotnet new tool-manifest` of the .NET 10 SDK writes dotnet-tools.json at the root, older ones .config/dotnet-tools.json
        const manifest = read(join(ws.folder, '.config', 'dotnet-tools.json')) || read(join(ws.folder, 'dotnet-tools.json'));
        check('the tool is in the repository\'s tool manifest', /"dotnet-aspnet-codegenerator"/.test(manifest), manifest);
        const project = read(join(web, 'Shop.Web.csproj'));
        check('the packages are in Shop.Web.csproj', /Microsoft\.VisualStudio\.Web\.CodeGeneration\.Design" Version="10\./.test(project) && /Microsoft\.EntityFrameworkCore\.Tools" Version="10\.0\.16"/.test(project), project);
    });

    await part('existing file', async () => {
        const wiz = await openScaffolder('Controllers', 'MVC Controller with views, using Entity Framework');
        await pick(wiz, '#model', 'Product (Shop.Web)');
        await pick(wiz, '#context', 'ShopContext (Shop.Web)');
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        const alert = wiz.getByRole('alert');
        await alert.waitFor({ timeout: 30000 }).catch(() => {});
        check('the same controller again: "exists already", the wizard stays open', /Controllers\/ProductsController\.cs exists already/.test(await alert.innerText().catch(() => '')), await alert.innerText().catch(() => 'no alert'));
        await wiz.getByRole('button', { name: 'Cancel', exact: true }).click();
    });

    await part('razor pages', async () => {
        const wiz = await openScaffolder('Products', 'Razor Pages using Entity Framework (CRUD)');
        await pick(wiz, '#model', 'Product (Shop.Web)');
        await pick(wiz, '#context', 'ShopContext (Shop.Web)');
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        const pages = join(web, 'Pages', 'Products');
        check('the five pages and their PageModels are written into Pages/Products',
            await until(() => ['Create', 'Delete', 'Details', 'Edit', 'Index'].every(p => existsSync(join(pages, `${p}.cshtml`)) && existsSync(join(pages, `${p}.cshtml.cs`))), 420),
            JSON.stringify(list(pages)));
        const asked = await modal(win, 2);
        check('without a question (tool and packages are there)', !asked, asked?.text);
        check('Index.cshtml opens', await until(async () => (await editorTabs(win)).includes('Index.cshtml'), 30), JSON.stringify(await editorTabs(win)));
    });

    await part('identity', async () => {
        const wiz = await openScaffolder('Shop.Web', 'Identity');
        check('Identity starts with a new DbContext, SQLite as the project uses',
            await wiz.locator('#new-context').inputValue() === 'Shop.Web.Data.ShopWebContext' && /SQLite/.test(await wiz.locator('#provider').innerText()),
            `${await wiz.locator('#new-context').inputValue().catch(() => '')} ${await wiz.locator('#provider').innerText().catch(() => '')}`);
        await wiz.getByLabel('Account.Login', { exact: true }).check();
        await wiz.getByLabel('Account.Register', { exact: true }).check();
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        const packages = await modal(win, 120);
        check('the packages question lists the Identity packages', !!packages && /Microsoft\.AspNetCore\.Identity\.UI 10\./.test(packages.text)
            && /Microsoft\.AspNetCore\.Identity\.EntityFrameworkCore 10\./.test(packages.text), packages?.text);
        await packages?.press('Add Packages');
        const account = join(web, 'Areas', 'Identity', 'Pages', 'Account');
        check('Login and Register are written into Areas/Identity', await until(() => ['Login', 'Register'].every(p => existsSync(join(account, `${p}.cshtml`))), 420), JSON.stringify(list(account)));
        check('with the new DbContext registered in Program.cs', await until(() => /AddDefaultIdentity/.test(read(join(web, 'Program.cs'))) && /ShopWebContext/.test(read(join(web, 'Program.cs'))), 30),
            read(join(web, 'Program.cs')));
    });

    await part('build', async () => {
        const build = await sh(ws, 'dotnet build Shop.Web/Shop.Web.csproj 2>&1');
        check('dotnet build of Shop.Web succeeds with the generated files', /Build succeeded/.test(build) && /\b0 Error\(s\)/.test(build), build.slice(-1500));
    });
} finally {
    await app.close();
}
