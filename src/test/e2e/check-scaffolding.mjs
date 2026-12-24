// docs/scaffolding.md, Add New Scaffolded Item... on a copy of src/__fixtures__/entity-framework (Shop.Web: a web project with SQLite, ShopContext with
// Products and AuditContext with AuditEntry; Shop.Data: a library with its own DbContext; Shop.Plain: no web SDK), with a throwaway HOME (nothing
// global, the tool goes into the copy's tool manifest). Every scaffolder of the catalogue runs through the wizard, into one cumulative Shop.Web:
// - the menu item: on Shop.Web and its folders, not on the library Shop.Data or Shop.Plain
// - Model class: the classes of Shop.Web and Shop.Data, not of Shop.Generators, which Shop.Data references only as an analyzer (#113)
// - the first page looks like Add New Item's: the search box, the category, the button bar at the same place with the same classes, an icon per entry
// - MVC Controller with views, using Entity Framework into Controllers: the tool question (Install for this Repository), the packages question
//   (CodeGeneration.Design 10.x, EF Tools 10.0.16), the controller (namespace Shop.Web.Controllers) and its five views, the controller opens;
//   the same name again: "exists already", the tab stays open
// - MVC Controller - Empty and with read/write actions into Controllers, API Controller - Empty on the PROJECT node (Shop.Web/ValuesController.cs,
//   namespace Shop.Web), API Controller with read/write actions and with actions using Entity Framework into Controllers/Api, Razor Page - Empty
//   into Pages, Razor Pages using Entity Framework (CRUD) into Pages/Products: each file where Visual Studio puts it, with the folder's namespace
// - Identity: every page of the generator in one list (checkbox left of its label, readable), the filter, a new DbContext (SQLite), Login and
//   Register in Areas/Identity, Program.cs registers it
// - after Identity (its DbContext left unregistered by the generator in a Program.cs with AddDbContext lines, #151) an Entity Framework
//   scaffolder says so and which line to add, without running the generator; with that line added it works
// - a new DbContext with PostgreSQL and one with SQL Server (API Controller with EF, in Shop.Api: a web project without EF): the provider's
//   package asked for and added, Data/<context>.cs written, registered with UseNpgsql / UseSqlServer in Program.cs, its connection string in
//   appsettings.json, `dotnet build` of Shop.Api succeeds
// - a net8.0 web project (Shop.Web8): the packages question names CodeGeneration.Design 8.x, the 10.0 generator writes the controller,
//   `dotnet build` succeeds; needs the ASP.NET Core 8 runtime (the part fails and says so without it)
// - no generated file has the generator's placeholder MyApp.Namespace; `dotnet build` of Shop.Web succeeds
// Needs the .NET 10 SDK; restores from nuget.org.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, contextMenu, menuLabels, findFrame, modal, editorTabs, isolateHome, sh, settle, part, check,
    readText, waitForFileContent, appFrameworkMajor, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

// The fixture's framework major (retargeted to appFramework()): Identity.UI and the packages of Shop.Api (no EF Core) follow it; what is
// built on EF Core follows Shop.Web's EF Core (10.0.16 in the fixture), whatever the framework (#203)
const major = appFrameworkMajor();

const ws = prepareFixture('entity-framework', {}, {
    'Shop.Web/Controllers/readme.txt': 'Controllers go here.\n',
    'Shop.Web/Controllers/Api/readme.txt': 'API controllers go here.\n',
    'Shop.Web/Pages/Products/readme.txt': 'Product pages go here.\n',
    // #113: a project Shop.Data references only as an analyzer (as the Contoso sample's source generator): its classes are no models
    'Shop.Generators/Shop.Generators.csproj': '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework></PropertyGroup></Project>\n',
    'Shop.Generators/BuildInfoGenerator.cs': 'namespace Shop.Generators\n{\n    public class BuildInfoGenerator { }\n}\n',
    // A web project without Entity Framework, for a new DbContext with PostgreSQL and with SQL Server (appsettings.json gets their connection strings)
    'Shop.Api/Shop.Api.csproj': `<Project Sdk="Microsoft.NET.Sdk.Web">\n\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n    <Nullable>enable</Nullable>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n\n</Project>\n`,
    'Shop.Api/Program.cs': 'var builder = WebApplication.CreateBuilder(args);\nbuilder.Services.AddControllers();\n\nvar app = builder.Build();\napp.MapControllers();\napp.Run();\n',
    'Shop.Api/Order.cs': 'namespace Shop.Api;\n\npublic class Order\n{\n    public int Id { get; set; }\n    public string Name { get; set; } = "";\n}\n',
    'Shop.Api/appsettings.json': '{\n  "Logging": {\n    "LogLevel": {\n      "Default": "Information"\n    }\n  }\n}\n',
    // A net8.0 web project: CodeGeneration.Design 8.x with the 10.0 generator (needs the ASP.NET Core 8 runtime)
    'Shop.Web8/Shop.Web8.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web">\n\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n    <Nullable>enable</Nullable>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n\n</Project>\n',
    'Shop.Web8/Program.cs': 'var builder = WebApplication.CreateBuilder(args);\nbuilder.Services.AddControllers();\n\nvar app = builder.Build();\napp.MapControllers();\napp.Run();\n',
});
const solutionFile = join(ws.folder, 'Shop.slnx');
writeFileSync(solutionFile, readFileSync(solutionFile, 'utf8').replace('</Solution>', '  <Project Path="Shop.Api/Shop.Api.csproj" />\n  <Project Path="Shop.Web8/Shop.Web8.csproj" />\n</Solution>'));
// The net8.0 project's generator runs on the project's own framework: ASP.NET Core 8 (DOTNET_ROOT may name a .NET with it, see the README)
const aspNetCore8 = /Microsoft\.AspNetCore\.App 8\./.test(execFileSync('dotnet', ['--list-runtimes'], { encoding: 'utf8' }));
const dataProject = join(ws.folder, 'Shop.Data', 'Shop.Data.csproj');
writeFileSync(dataProject, readFileSync(dataProject, 'utf8').replace('</Project>',
    '  <ItemGroup>\n    <ProjectReference Include="..\\Shop.Generators\\Shop.Generators.csproj" OutputItemType="Analyzer" ReferenceOutputAssembly="false" />\n  </ItemGroup>\n\n</Project>'));
isolateHome(ws);
process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
process.env.DOTNET_NOLOGO = '1';
const restore = await sh(ws, 'dotnet restore Shop.slnx 2>&1');
check('the fixture restores', /Restored|up-to-date/.test(restore) && !/error/i.test(restore), restore.slice(-800));

const web = join(ws.folder, 'Shop.Web');
// '' while missing or locked (Windows, while the generator writes it)
const read = file => readText(file);
const list = dir => existsSync(dir) ? readdirSync(dir).sort() : [];
const NAMESPACE = /^\s*namespace\s+([\w.]+)/m;
const namespaceOf = file => NAMESPACE.exec(read(file))?.[1];
/** Every .cs and .cshtml of Shop.Web outside bin and obj */
const sources = (dir = web) => readdirSync(dir).flatMap(entry => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return ['bin', 'obj', 'wwwroot'].includes(entry) ? [] : sources(full);
    return /\.(cs|cshtml)$/.test(entry) ? [full] : [];
});
/** Per scaffolder: what was checked, for the table at the end */
const results = [];

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    await expandPath(win, tree, ['Shop', 'Shop.Web', 'Pages', 'Products']);
    await expandPath(win, tree, ['Shop', 'Shop.Web', 'Controllers', 'Api']);
    await settle(win, tree);

    const openWizard = async row => {
        await contextMenu(win, tree, row, ['Add', 'New Scaffolded Item...']);
        return findFrame(win, /Add New Scaffolded Item/, 60);
    };
    /** Opens the wizard on a row, picks the scaffolder and returns the frame on its page */
    const openScaffolder = async (row, scaffolder) => {
        const wiz = await openWizard(row);
        await wiz.getByRole('option', { name: scaffolder, exact: true }).click();
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        await wiz.getByRole('heading', { name: `Add ${scaffolder}` }).waitFor({ timeout: 20000 });
        return wiz;
    };
    const pick = async (wiz, field, option) => {
        await wiz.locator(field).click();
        await wiz.getByRole('option', { name: option, exact: true }).click();
    };
    /** The files exist (relative to Shop.Web) and the C# ones have the namespace */
    const expectFiles = async (scaffolder, files, namespace, seconds = 300) => {
        const written = await until(() => files.every(f => existsSync(join(web, f))), seconds);
        // Windows: a file the generator is still writing reads as empty (truncated first) or fails with EBUSY (CI run 50830041918):
        // wait for its content, a namespace line in every C# file
        await Promise.all(files.filter(f => f.endsWith('.cs')).map(f => waitForFileContent(join(web, f), NAMESPACE)));
        const namespaces = files.filter(f => f.endsWith('.cs')).map(f => [f, namespaceOf(join(web, f))]);
        const right = namespaces.every(([, ns]) => ns === namespace);
        check(`${scaffolder}: ${files.join(', ')} written`, written, files.map(f => `${f}: ${existsSync(join(web, f))}`).join('; '));
        check(`${scaffolder}: namespace ${namespace}`, written && right, JSON.stringify(namespaces));
        results.push({ scaffolder, files: files.join(', '), namespace: namespaces.map(([, ns]) => ns).join(', '), ok: written && right });
        // The tab closes and the tree shows the new files after the files are on disk: the next right-click must not land in between
        await until(async () => !(await editorTabs(win)).some(tab => /Scaffolded/.test(tab)), 60);
        await settle(win, tree);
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

    await part('looks like Add New Item', async () => {
        const measure = frame => frame.evaluate(() => {
            const box = selector => { const e = document.querySelector(selector); if (!e) return null; const r = e.getBoundingClientRect(); return { top: Math.round(r.top), height: Math.round(r.height) }; };
            return {
                search: !!document.querySelector('.toolbar input[type=text]'),
                category: !!document.querySelector('.toolbar [aria-haspopup=listbox]'),
                buttons: box('.buttons'), list: box('.templates'), details: !!document.querySelector('.layout .details'),
                buttonClasses: [...document.querySelectorAll('.buttons button')].map(b => b.className),
                icons: [...document.querySelectorAll('[role=option]')].map(o => { const i = o.querySelector('.codicon'); return i ? Math.round(i.getBoundingClientRect().width) : 0; }),
            };
        });
        await contextMenu(win, tree, 'Controllers', ['Add', 'New Item...']);
        const item = await findFrame(win, /Add New Item to Shop\.Web[\\/]Controllers/, 60);
        await item.locator('[role=option]').first().waitFor({ timeout: 60000 });
        const itemLook = await measure(item);
        await item.getByRole('button', { name: 'Cancel', exact: true }).click();
        const wiz = await openWizard('Controllers');
        const look = await measure(wiz);
        check('the scaffolders page has the search box and the category of Add New Item', look.search && look.category && look.details, JSON.stringify(look));
        check('its button bar has the same classes', JSON.stringify(look.buttonClasses) === JSON.stringify(itemLook.buttonClasses.slice(0, look.buttonClasses.length)), `${JSON.stringify(look.buttonClasses)} vs ${JSON.stringify(itemLook.buttonClasses)}`);
        check('and sits where Add New Item\'s does (within 30 px), with a list of the same height', !!look.buttons && !!itemLook.buttons
            && Math.abs(look.buttons.top - itemLook.buttons.top) <= 30 && Math.abs(look.list.height - itemLook.list.height) <= 30, `${JSON.stringify(look)} vs ${JSON.stringify(itemLook)}`);
        // the nine of 1.5 and the two minimal API ones (1.7); Shop.Web has neither MVC nor Blazor yet: no Razor View or Razor Component
        check('every scaffolder has an icon (the codicon font drawn)', look.icons.length === 11 && look.icons.every(w => w >= 10), JSON.stringify(look.icons));
        await wiz.getByRole('button', { name: 'Cancel', exact: true }).click();
    });

    await part('mvc controller with views', async () => {
        const wiz = await openScaffolder('Controllers', 'MVC Controller with views, using Entity Framework');
        await wiz.locator('#model').click();
        const models = await wiz.getByRole('option').allInnerTexts();
        check('Model class lists the classes of Shop.Web and Shop.Data, not of Shop.Generators (referenced only as an analyzer, #113)',
            models.some(m => /Product \(Shop\.Web\)/.test(m)) && models.some(m => /\(Shop\.Data\)/.test(m)) && !models.some(m => /BuildInfoGenerator|Shop\.Generators/.test(m)), JSON.stringify(models));
        await wiz.getByRole('option', { name: 'Product (Shop.Web)', exact: true }).click();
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

        await expectFiles('MVC Controller with views, using Entity Framework',
            ['Controllers/ProductsController.cs', ...['Create', 'Delete', 'Details', 'Edit', 'Index'].map(v => `Views/Products/${v}.cshtml`)], 'Shop.Web.Controllers', 420);
        check('the controller opens', await until(async () => (await editorTabs(win)).includes('ProductsController.cs'), 30), JSON.stringify(await editorTabs(win)));
        check('the wizard tab closed', !(await editorTabs(win)).some(tab => /Scaffolded/.test(tab)), JSON.stringify(await editorTabs(win)));
        // `dotnet new tool-manifest` of the .NET 10 SDK writes dotnet-tools.json at the root, older ones .config/dotnet-tools.json
        const manifestText = () => read(join(ws.folder, '.config', 'dotnet-tools.json')) || read(join(ws.folder, 'dotnet-tools.json'));
        check('the tool is in the repository\'s tool manifest', await until(() => /"dotnet-aspnet-codegenerator"/.test(manifestText()), 30), manifestText());
        const project = await waitForFileContent(join(web, 'Shop.Web.csproj'),
            text => /Microsoft\.VisualStudio\.Web\.CodeGeneration\.Design" Version="10\./.test(text) && /Microsoft\.EntityFrameworkCore\.Tools" Version="10\.0\.16"/.test(text));
        check('the packages are in Shop.Web.csproj', project.ok, project.text);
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

    /** A scaffolder that asks only a name */
    const named = async (row, scaffolder, name, files, namespace) => {
        const wiz = await openScaffolder(row, scaffolder);
        if (name) await wiz.locator('#name').fill(name);
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        const asked = await modal(win, 2);
        if (asked) check(`${scaffolder}: no question (tool and packages are there)`, false, asked.text);
        await expectFiles(scaffolder, files, namespace);
    };

    await part('mvc controller empty', () => named('Controllers', 'MVC Controller - Empty', '', ['Controllers/HomeController.cs'], 'Shop.Web.Controllers'));
    await part('mvc controller read/write', () => named('Controllers', 'MVC Controller with read/write actions', 'OrdersController', ['Controllers/OrdersController.cs'], 'Shop.Web.Controllers'));
    await part('api controller empty on the project', () => named('Shop.Web', 'API Controller - Empty', '', ['ValuesController.cs'], 'Shop.Web'));
    await part('api controller read/write', () => named('Api', 'API Controller with read/write actions', 'ItemsController', ['Controllers/Api/ItemsController.cs'], 'Shop.Web.Controllers.Api'));
    await part('razor page empty', () => named('Pages', 'Razor Page - Empty', 'About', ['Pages/About.cshtml', 'Pages/About.cshtml.cs'], 'Shop.Web.Pages'));

    await part('api controller with ef', async () => {
        const wiz = await openScaffolder('Api', 'API Controller with actions, using Entity Framework');
        await pick(wiz, '#model', 'AuditEntry (Shop.Web)');
        await pick(wiz, '#context', 'AuditContext (Shop.Web)');
        check('the name follows the model (AuditEntry: AuditEntriesController)', await wiz.locator('#name').inputValue() === 'AuditEntriesController', await wiz.locator('#name').inputValue());
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        await expectFiles('API Controller with actions, using Entity Framework', ['Controllers/Api/AuditEntriesController.cs'], 'Shop.Web.Controllers.Api');
    });

    await part('razor pages', async () => {
        const wiz = await openScaffolder('Products', 'Razor Pages using Entity Framework (CRUD)');
        await pick(wiz, '#model', 'Product (Shop.Web)');
        await pick(wiz, '#context', 'ShopContext (Shop.Web)');
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        const pages = ['Create', 'Delete', 'Details', 'Edit', 'Index'].flatMap(p => [`Pages/Products/${p}.cshtml`, `Pages/Products/${p}.cshtml.cs`]);
        await expectFiles('Razor Pages using Entity Framework (CRUD)', pages, 'Shop.Web.Pages.Products', 420);
        check('Index.cshtml opens', await until(async () => (await editorTabs(win)).includes('Index.cshtml'), 30), JSON.stringify(await editorTabs(win)));
    });

    await part('identity', async () => {
        const wiz = await openScaffolder('Shop.Web', 'Identity');
        const order = await wiz.evaluate(() => ['layout', 'override-all', 'identity-filter', 'context', 'new-context', 'provider', 'user-class', 'overwrite']
            .map(id => { const e = document.getElementById(id); return e ? Math.round(e.getBoundingClientRect().top) : null; }));
        check('Add Identity in Visual Studio\'s order: layout, Override all files, the files, DbContext, provider, user class, overwrite',
            order.every(Boolean) && order.every((top, i) => i === 0 || top >= order[i - 1]), JSON.stringify(order));
        const generatorFiles = (await sh(ws, 'cd Shop.Web && dotnet aspnet-codegenerator identity --listFiles 2>&1')).split(/\s+/).filter(w => /^Account\./.test(w));
        const rows = () => wiz.evaluate(() => [...document.querySelectorAll('.checklist label')].map(label => {
            const box = label.querySelector('input').getBoundingClientRect();
            const range = document.createRange();
            range.selectNodeContents(label);
            const text = [...range.getClientRects()].pop();
            const rgb = c => (/rgba?\(([^)]+)\)/.exec(c)?.[1] ?? '0,0,0').split(',').map(Number);
            const bg = e => { for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if ((c[3] ?? 1) > 0.5) return c; } return rgb(getComputedStyle(document.body).backgroundColor); };
            const lum = c => 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
            function f(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }
            const [x, y] = [lum(rgb(getComputedStyle(label).color)), lum(bg(label))].sort((a, b) => b - a);
            return { name: label.textContent.trim(), boxLeft: Math.round(box.left), boxRight: Math.round(box.right), textLeft: Math.round(text?.left ?? 0), contrast: (x + 0.05) / (y + 0.05) };
        }));
        const all = await rows();
        check(`every page the generator offers is listed (${generatorFiles.length})`, generatorFiles.length > 30 && JSON.stringify(all.map(r => r.name)) === JSON.stringify(generatorFiles),
            `${all.length} listed; missing ${generatorFiles.filter(f => !all.some(r => r.name === f)).join(', ')}`);
        check('one column: every checkbox at the same x, left of its label', new Set(all.map(r => r.boxLeft)).size === 1 && all.every(r => r.boxRight <= r.textLeft && r.textLeft - r.boxRight < 20),
            JSON.stringify(all.slice(0, 4)));
        check('the labels are readable (contrast at least 4.5:1)', all.every(r => r.contrast >= 4.5), JSON.stringify(all.filter(r => r.contrast < 4.5).slice(0, 3)));
        const listBox = await wiz.locator('.checklist').evaluate(e => ({ client: e.clientHeight, scroll: e.scrollHeight }));
        check('the list is a box of its own that scrolls', listBox.scroll > listBox.client && listBox.client > 100, JSON.stringify(listBox));
        await wiz.locator('#identity-filter').fill('register');
        const filtered = (await rows()).map(r => r.name);
        check('the filter narrows the list', JSON.stringify(filtered) === JSON.stringify(['Account.Register', 'Account.RegisterConfirmation']), JSON.stringify(filtered));
        await wiz.getByLabel('Account.Register', { exact: true }).check();
        await wiz.locator('#identity-filter').fill('');
        await wiz.getByLabel('Account.Login', { exact: true }).check();
        check('Identity starts with a new DbContext, SQLite as the project uses',
            await wiz.locator('#new-context').inputValue() === 'Shop.Web.Data.ShopWebContext' && /SQLite/.test(await wiz.locator('#provider').innerText()),
            `${await wiz.locator('#new-context').inputValue().catch(() => '')} ${await wiz.locator('#provider').innerText().catch(() => '')}`);
        check('Shop.Web registers no Razor Pages: the page says what to add', /AddRazorPages\(\)/.test(await wiz.locator('body').innerText()));
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        const packages = await modal(win, 120);
        check('the packages question lists the Identity packages', !!packages && new RegExp(`Microsoft\\.AspNetCore\\.Identity\\.UI ${major}\\.`).test(packages.text)
            && /Microsoft\.AspNetCore\.Identity\.EntityFrameworkCore 10\./.test(packages.text), packages?.text);
        await packages?.press('Add Packages');
        await expectFiles('Identity', ['Areas/Identity/Pages/Account/Login.cshtml', 'Areas/Identity/Pages/Account/Login.cshtml.cs', 'Areas/Identity/Pages/Account/Register.cshtml.cs'],
            'Shop.Web.Areas.Identity.Pages.Account', 420);
        check('with the new DbContext registered in Program.cs', await until(() => /AddDefaultIdentity/.test(read(join(web, 'Program.cs'))) && /ShopWebContext/.test(read(join(web, 'Program.cs'))), 30),
            read(join(web, 'Program.cs')));
    });

    // #151: Identity left ShopWebContext unregistered (Program.cs has AddDbContext lines): every Entity Framework scaffolder would fail in
    // Microsoft's generator. The tab says so and which line to add, before the generator runs; with that line added the scaffolder works
    await part('after Identity: its DbContext unregistered', async () => {
        const programFile = join(web, 'Program.cs');
        const program = read(programFile);
        check('Identity left ShopWebContext unregistered (the generator\'s bug this part is about)',
            /AddEntityFrameworkStores<ShopWebContext>/.test(program) && !/AddDbContext<ShopWebContext>/.test(program), program);
        const wiz = await openScaffolder('Shop.Web', 'API Controller with actions, using Entity Framework');
        await pick(wiz, '#model', 'AuditEntry (Shop.Web)');
        await pick(wiz, '#context', 'AuditContext (Shop.Web)');
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        const line = 'builder.Services.AddDbContext<ShopWebContext>(options => options.UseSqlite(connectionString));';
        const alert = wiz.locator('.error[role=alert]');
        let text = '';
        await until(async () => (text = await alert.innerText({ timeout: 1000 }).catch(() => '')).includes(line), 60);
        check('the tab says ShopWebContext is not registered and which line to add to Program.cs',
            /Program\.cs registers Identity with AddEntityFrameworkStores<ShopWebContext>\(\) but does not register ShopWebContext/.test(text) && text.includes(line), text);
        check('the generator did not run (no controller written)', !existsSync(join(web, 'AuditEntriesController.cs')));
        // The line as the message says, before the Identity registration; then Add again in the same tab
        writeFileSync(programFile, program.replace(/^builder\.Services\.AddDefaultIdentity/m, `${line}\n$&`));
        await waitForFileContent(programFile, text => text.includes(line));
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        await expectFiles('API Controller with actions, using Entity Framework (after Identity, its DbContext registered)', ['AuditEntriesController.cs'], 'Shop.Web');
        if (!existsSync(join(web, 'AuditEntriesController.cs'))) console.log(`note: the tab says: ${(await wiz.locator('body').innerText({ timeout: 2000 }).catch(() => '(nothing)')).slice(-1500)}`);
    });

    /** The tool question when a part runs on its own (PARTS=...): the tool for the repository */
    const answerTool = async question => {
        if (question && /dotnet-aspnet-codegenerator/.test(question.text)) {
            await question.press('Install for this Repository');
            return modal(win, 240);
        }
        return question;
    };

    // A new DbContext with PostgreSQL and with SQL Server, in Shop.Api (a web project without Entity Framework, so its Program.cs is as
    // `dotnet new` leaves it; its packages follow its framework's major): the packages asked for and added (the provider's among them), the generator writes the class, registers it
    // with that provider in Program.cs and adds its connection string to appsettings.json. Not in Shop.Web: after Identity there the
    // generator could not create a new DbContext: Identity leaves its own DbContext unregistered there (#151)
    const api = join(ws.folder, 'Shop.Api');
    for (const [provider, contextName, packageText, use] of [
        ['PostgreSQL', 'ShopPgContext', new RegExp(String.raw`Npgsql\.EntityFrameworkCore\.PostgreSQL ${major}\.\d+\.\d+`), /UseNpgsql\(/],
        ['SQL Server', 'ShopSqlContext', new RegExp(String.raw`Microsoft\.EntityFrameworkCore\.SqlServer ${major}\.\d+\.\d+`), /UseSqlServer\(/],
    ]) {
        await part(`new DbContext with ${provider}`, async () => {
            const wiz = await openScaffolder('Shop.Api', 'API Controller with actions, using Entity Framework');
            await pick(wiz, '#model', 'Order (Shop.Api)');
            await pick(wiz, '#context', 'New DbContext...');
            await wiz.locator('#new-context').fill(`Shop.Api.Data.${contextName}`);
            check(`${provider}: the provider can be chosen for a new DbContext`, !await wiz.locator('#provider').isDisabled());
            await pick(wiz, '#provider', provider);
            const name = `Orders${contextName.replace(/^Shop|Context$/g, '')}Controller`;
            await wiz.locator('#name').fill(name);
            await wiz.getByRole('button', { name: 'Add', exact: true }).click();
            const packages = await answerTool(await modal(win, 120));
            check(`${provider}: the packages question lists the provider's package`, !!packages && packageText.test(packages.text), packages?.text);
            await packages?.press('Add Packages');
            const controller = await waitForFileContent(join(api, `${name}.cs`), NAMESPACE, { seconds: 420 });
            check(`${provider}: ${name}.cs written with the namespace Shop.Api`, controller.ok && NAMESPACE.exec(controller.text)?.[1] === 'Shop.Api', controller.text);
            const classFile = await waitForFileContent(join(api, 'Data', `${contextName}.cs`), new RegExp(`class ${contextName}\\b`));
            check(`${provider}: the generator writes Data/${contextName}.cs`, classFile.ok, classFile.text);
            const program = await waitForFileContent(join(api, 'Program.cs'), text => text.includes(contextName) && use.test(text));
            check(`${provider}: Program.cs registers it with ${use.source.replace(/\\\($/, '')}`, program.ok, program.text);
            const settings = await waitForFileContent(join(api, 'appsettings.json'), text => text.includes(contextName) && /ConnectionStrings/.test(text));
            check(`${provider}: appsettings.json gets its connection string`, settings.ok, settings.text);
            const packageId = packageText.source.split(' ')[0].replace(/\\/g, '');
            const project = await waitForFileContent(join(api, 'Shop.Api.csproj'), text => text.includes(`"${packageId}"`));
            check(`${provider}: ${packageId} is in Shop.Api.csproj`, project.ok, project.text);
            await until(async () => !(await editorTabs(win)).some(tab => /Scaffolded/.test(tab)), 60);
            await settle(win, tree);
        });
    }
    await part('build Shop.Api', async () => {
        const build = await sh(ws, 'dotnet build Shop.Api/Shop.Api.csproj 2>&1');
        check('dotnet build of Shop.Api succeeds with both new DbContexts', /Build succeeded/.test(build) && /\b0 Error\(s\)/.test(build), build.slice(-1500));
    });

    await part('net8.0 web project', async () => {
        if (!aspNetCore8) {
            check('the ASP.NET Core 8 runtime is installed (dotnet --list-runtimes; DOTNET_ROOT can name a .NET that has it)', false);
            return;
        }
        const web8 = join(ws.folder, 'Shop.Web8');
        const wiz = await openScaffolder('Shop.Web8', 'API Controller - Empty');
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        const packages = await answerTool(await modal(win, 120));
        check('net8.0: the packages question names CodeGeneration.Design 8.x (the project\'s framework), not 10.x',
            !!packages && /Microsoft\.VisualStudio\.Web\.CodeGeneration\.Design 8\.\d+\.\d+/.test(packages.text), packages?.text);
        await packages?.press('Add Packages');
        const controller = await waitForFileContent(join(web8, 'ValuesController.cs'), NAMESPACE, { seconds: 420 });
        check('net8.0: the 10.0 generator writes ValuesController.cs with the namespace Shop.Web8', controller.ok && NAMESPACE.exec(controller.text)?.[1] === 'Shop.Web8', controller.text);
        const project = await waitForFileContent(join(web8, 'Shop.Web8.csproj'), /Microsoft\.VisualStudio\.Web\.CodeGeneration\.Design" Version="8\./);
        check('net8.0: CodeGeneration.Design 8.x is in Shop.Web8.csproj', project.ok, project.text);
        await until(async () => !(await editorTabs(win)).some(tab => /Scaffolded/.test(tab)), 60);
        const build = await sh(ws, 'dotnet build Shop.Web8/Shop.Web8.csproj 2>&1');
        check('dotnet build of Shop.Web8 succeeds', /Build succeeded/.test(build) && /\b0 Error\(s\)/.test(build), build.slice(-1500));
    });

    await part('no placeholder namespace', async () => {
        const placeholder = sources().filter(file => /MyApp\.Namespace/.test(read(file))).map(file => relative(web, file));
        check('no generated .cs or .cshtml has MyApp.Namespace', placeholder.length === 0, placeholder.join(', '));
    });

    await part('build', async () => {
        const build = await sh(ws, 'dotnet build Shop.Web/Shop.Web.csproj 2>&1');
        check('dotnet build of Shop.Web succeeds with every generated file', /Build succeeded/.test(build) && /\b0 Error\(s\)/.test(build), build.slice(-1500));
    });
} finally {
    console.log('\nScaffolder | Files | Namespace | OK');
    for (const r of results) console.log(`${r.scaffolder} | ${r.files} | ${r.namespace} | ${r.ok ? 'yes' : 'NO'}`);
    await app.close();
}
