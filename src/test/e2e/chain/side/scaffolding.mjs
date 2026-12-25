// Side tour S-scaffolding: Add New Scaffolded Item... (docs/scaffolding.md) on a copy of src/__fixtures__/entity-framework (Shop.Web: a web
// project with SQLite, ShopContext with Products and AuditContext with AuditEntry; Shop.Data: a library with its own DbContext; Shop.Plain: no
// web SDK) with Shop.Generators (an analyzer of Shop.Data, #113), Shop.Api (a web project without Entity Framework) and Shop.Web8 (net8.0).
// Every scaffolder of the catalogue runs through the wizard, into one cumulative Shop.Web. Lift and shift of check-scaffolding.mjs (migration
// package P10): one step per part of the check, each check(...) a `rec` of its label (helpers/p10.mjs).
//
// Fixtures -> how they enter the chain: `fixture:entity-framework` with the check's extra files (`fixture.files`; net10.0 is retargeted
// to the run's framework as every copy); a HOME of its own (`ownHome`: the tool goes into the copy's tool manifest, nothing global).
// Without the C# extension, as the check ran. The net8.0 part needs the ASP.NET Core 8 runtime (CI installs .NET 8; without it, as the old check, the part fails and says so).
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { homeEnv } from '../steps-lib.mjs';
import { labels, na, read, rec, sh, tools } from '../helpers/p10.mjs';

const ID = 'S-scaffolding';
const NAMESPACE = /^\s*namespace\s+([\w.]+)/m;
const namespaceOf = file => NAMESPACE.exec(read(file))?.[1];
const WRITTEN = '${scaffolder}: ${files.join(\', \')} written';
const IN_NAMESPACE = '${scaffolder}: namespace ${namespace}';
const NET8_PACKAGES = "net8.0: the packages question names CodeGeneration.Design 8.x (the project's framework), not 10.x";
const NET8_WRITES = 'net8.0: the 10.0 generator writes ValuesController.cs with the namespace Shop.Web8';
const NET8_PACKAGE = 'net8.0: CodeGeneration.Design 8.x is in Shop.Web8.csproj';
const NET8_BUILDS = 'dotnet build of Shop.Web8 succeeds';
const NO_QUESTION = '${scaffolder}: no question (tool and packages are there)';
/** Every .cs and .cshtml of Shop.Web outside bin and obj */
const sources = dir => readdirSync(dir).flatMap(entry => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return ['bin', 'obj', 'wwwroot'].includes(entry) ? [] : sources(full);
    return /\.(cs|cshtml)$/.test(entry) ? [full] : [];
});

function wizardTools(ctx) {
    const t = tools(ctx);
    const { win, L } = ctx;
    const web = ctx.at('Shop.Web');
    const openWizard = async row => {
        await L.contextMenu(win, await ctx.tree(), row, ['Add', 'New Scaffolded Item...']);
        return L.findFrame(win, /Add New Scaffolded Item/, 60);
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
        const written = await t.until(() => files.every(f => existsSync(join(web, f))), seconds);
        // Windows: a file the generator is still writing reads as empty (truncated first) or fails with EBUSY: wait for its content
        await Promise.all(files.filter(f => f.endsWith('.cs')).map(f => L.waitForFileContent(join(web, f), NAMESPACE)));
        const namespaces = files.filter(f => f.endsWith('.cs')).map(f => [f, namespaceOf(join(web, f))]);
        const right = namespaces.every(([, ns]) => ns === namespace);
        rec(ctx, WRITTEN, written, `${scaffolder}: ${files.map(f => `${f}: ${existsSync(join(web, f))}`).join('; ')}`);
        rec(ctx, IN_NAMESPACE, written && right, `${scaffolder}: ${JSON.stringify(namespaces)}`);
        // The tab closes and the tree shows the new files after the files are on disk: the next right-click must not land in between
        await t.until(async () => !(await L.editorTabs(win)).some(tab => /Scaffolded/.test(tab)), 60);
        await L.settle(win, await ctx.tree());
    };
    /** A scaffolder that asks only a name */
    const named = async (row, scaffolder, name, files, namespace) => {
        const wiz = await openScaffolder(row, scaffolder);
        if (name) await wiz.locator('#name').fill(name);
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        const asked = await L.modal(win, 2);
        rec(ctx, NO_QUESTION, !asked, `${scaffolder}: ${asked?.text ?? 'no question'}`);
        await expectFiles(scaffolder, files, namespace);
    };
    /** The tool question when a part runs on its own: the tool for the repository */
    const answerTool = async question => {
        if (question && /dotnet-aspnet-codegenerator/.test(question.text)) {
            await question.press('Install for this Repository');
            return L.modal(win, 240);
        }
        return question;
    };
    return { ...t, web, openWizard, openScaffolder, pick, expectFiles, named, answerTool };
}

const step = (n, title, budget, tour, run, list, extra = {}) => ({
    id: `${ID}.${n}`, title, budget, tour: { doc: 'docs/scaffolding.md', ...tour }, run, expect: labels(list), ...extra,
});
const namedStep = (n, row, scaffolder, name, files, namespace) => step(n, `${scaffolder} on ${row}: ${files.join(', ')} in ${namespace}`, 420,
    { do: `Right-click **${row}** > **Add** > **New Scaffolded Item...**; **${scaffolder}**${name ? `, name ${name}` : ''}; **Add**.`, expect: `${files.join(', ')} with the namespace ${namespace}; no question.` },
    ctx => wizardTools(ctx).named(row, scaffolder, name, files, namespace), [NO_QUESTION, WRITTEN, IN_NAMESPACE]);

const WEB_PROJECT = '<Project Sdk="Microsoft.NET.Sdk.Web">\n\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n    <Nullable>enable</Nullable>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n\n</Project>\n';

export default {
    id: ID, title: 'Add New Scaffolded Item...: every scaffolder', from: 'fixture:entity-framework',
    fixture: {
        files: {
            'Shop.slnx': '<Solution>\n  <Project Path="Shop.Data/Shop.Data.csproj" />\n  <Project Path="Shop.Plain/Shop.Plain.csproj" />\n  <Project Path="Shop.Web/Shop.Web.csproj" />\n  <Project Path="Shop.Api/Shop.Api.csproj" />\n  <Project Path="Shop.Web8/Shop.Web8.csproj" />\n</Solution>\n',
            'Shop.Data/Shop.Data.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n\n  <ItemGroup>\n    <PackageReference Include="Microsoft.EntityFrameworkCore.Sqlite" Version="10.0.16" />\n  </ItemGroup>\n\n  <ItemGroup>\n    <ProjectReference Include="..\\Shop.Generators\\Shop.Generators.csproj" OutputItemType="Analyzer" ReferenceOutputAssembly="false" />\n  </ItemGroup>\n\n</Project>\n',
            'Shop.Web/Controllers/readme.txt': 'Controllers go here.\n',
            'Shop.Web/Controllers/Api/readme.txt': 'API controllers go here.\n',
            'Shop.Web/Pages/Products/readme.txt': 'Product pages go here.\n',
            // #113: a project Shop.Data references only as an analyzer (as the Contoso sample's source generator): its classes are no models
            'Shop.Generators/Shop.Generators.csproj': '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework></PropertyGroup></Project>\n',
            'Shop.Generators/BuildInfoGenerator.cs': 'namespace Shop.Generators\n{\n    public class BuildInfoGenerator { }\n}\n',
            // A web project without Entity Framework, for a new DbContext with PostgreSQL and with SQL Server (appsettings.json gets their connection strings)
            'Shop.Api/Shop.Api.csproj': WEB_PROJECT,
            'Shop.Api/Program.cs': 'var builder = WebApplication.CreateBuilder(args);\nbuilder.Services.AddControllers();\n\nvar app = builder.Build();\napp.MapControllers();\napp.Run();\n',
            'Shop.Api/Order.cs': 'namespace Shop.Api;\n\npublic class Order\n{\n    public int Id { get; set; }\n    public string Name { get; set; } = "";\n}\n',
            'Shop.Api/appsettings.json': '{\n  "Logging": {\n    "LogLevel": {\n      "Default": "Information"\n    }\n  }\n}\n',
            // A net8.0 web project: CodeGeneration.Design 8.x with the 10.0 generator (needs the ASP.NET Core 8 runtime)
            'Shop.Web8/Shop.Web8.csproj': WEB_PROJECT.replace('net10.0', 'net8.0'),
            'Shop.Web8/Program.cs': 'var builder = WebApplication.CreateBuilder(args);\nbuilder.Services.AddControllers();\n\nvar app = builder.Build();\napp.MapControllers();\napp.Run();\n',
        },
    },
    leaves: 'Shop with every scaffolder\'s files in Shop.Web, two new DbContexts in Shop.Api, the code generator in the tool manifest',
    launch: { ownHome: true },
    steps: [
        step(1, 'The fixture restores; Shop.Web > Pages > Products and Controllers > Api expanded', 600,
            { do: 'Run `dotnet restore Shop.slnx`; expand **Shop** > **Shop.Web** > **Pages** > **Products** and **Controllers** > **Api**.', expect: 'Every project restores.' },
            async ctx => {
                const restore = await sh(ctx, 'dotnet restore Shop.slnx 2>&1');
                rec(ctx, 'the fixture restores', /Restored|up-to-date/.test(restore) && !/error/i.test(restore), restore.slice(-800));
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Shop', 'Shop.Web', 'Pages', 'Products']);
                await ctx.L.expandPath(ctx.win, tree, ['Shop', 'Shop.Web', 'Controllers', 'Api']);
                await ctx.L.settle(ctx.win, tree);
            }, ['the fixture restores']),

        step(2, 'Add > New Scaffolded Item... on Shop.Web and its folders, not on Shop.Data or Shop.Plain', 120,
            { do: 'Open **Add** of **Shop.Web**, **Controllers**, **Shop.Data** and **Shop.Plain**.', expect: 'New Scaffolded Item... on Shop.Web and Controllers only.' },
            async ctx => {
                const tree = await ctx.tree();
                const webMenu = await ctx.L.menuLabels(ctx.win, tree, 'Shop.Web', 'Add');
                rec(ctx, 'Shop.Web has Add > New Scaffolded Item...', webMenu.includes('New Scaffolded Item...'), JSON.stringify(webMenu));
                const folderMenu = await ctx.L.menuLabels(ctx.win, tree, 'Controllers', 'Add');
                rec(ctx, 'its folder Controllers too', folderMenu.includes('New Scaffolded Item...'), JSON.stringify(folderMenu));
                for (const project of ['Shop.Data', 'Shop.Plain']) {
                    const menu = await ctx.L.menuLabels(ctx.win, tree, project, 'Add');
                    rec(ctx, '${project} (not a web project) does not', menu.length > 0 && !menu.includes('New Scaffolded Item...'), `${project}: ${JSON.stringify(menu)}`);
                }
            }, ['Shop.Web has Add > New Scaffolded Item...', 'its folder Controllers too', '${project} (not a web project) does not']),

        step(3, 'The scaffolders page looks like Add New Item\'s', 180,
            { do: 'Open **Add** > **New Item...** on **Controllers**, then **New Scaffolded Item...**.', expect: 'The same search box, category, button bar and list height; an icon per scaffolder.' },
            async ctx => {
                const w = wizardTools(ctx);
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
                await ctx.L.contextMenu(ctx.win, await ctx.tree(), 'Controllers', ['Add', 'New Item...']);
                const item = await ctx.L.findFrame(ctx.win, /Add New Item to Shop\.Web[\\/]Controllers/, 60);
                await item.locator('[role=option]').first().waitFor({ timeout: 60000 });
                const itemLook = await measure(item);
                await item.getByRole('button', { name: 'Cancel', exact: true }).click();
                const wiz = await w.openWizard('Controllers');
                const look = await measure(wiz);
                rec(ctx, 'the scaffolders page has the search box and the category of Add New Item', look.search && look.category && look.details, JSON.stringify(look));
                rec(ctx, 'its button bar has the same classes', JSON.stringify(look.buttonClasses) === JSON.stringify(itemLook.buttonClasses.slice(0, look.buttonClasses.length)), `${JSON.stringify(look.buttonClasses)} vs ${JSON.stringify(itemLook.buttonClasses)}`);
                rec(ctx, "and sits where Add New Item's does (within 30 px), with a list of the same height", !!look.buttons && !!itemLook.buttons
                    && Math.abs(look.buttons.top - itemLook.buttons.top) <= 30 && Math.abs(look.list.height - itemLook.list.height) <= 30, `${JSON.stringify(look)} vs ${JSON.stringify(itemLook)}`);
                // the nine of 1.5 and the two minimal API ones (1.7); Shop.Web has neither MVC nor Blazor yet: no Razor View or Razor Component
                rec(ctx, 'every scaffolder has an icon (the codicon font drawn)', look.icons.length === 11 && look.icons.every(width => width >= 10), JSON.stringify(look.icons));
                await wiz.getByRole('button', { name: 'Cancel', exact: true }).click();
            }, ['the scaffolders page has the search box and the category of Add New Item', 'its button bar has the same classes',
                "and sits where Add New Item's does (within 30 px), with a list of the same height", 'every scaffolder has an icon (the codicon font drawn)']),

        step(4, 'MVC Controller with views, using Entity Framework: the models, the tool and packages questions, the controller and its five views', 900,
            { do: 'On **Controllers**: **MVC Controller with views, using Entity Framework**, Product and ShopContext; **Add**; **Install for this Repository**; **Add Packages**.', expect: 'Model class lists Shop.Web\'s and Shop.Data\'s classes (not Shop.Generators\'); ProductsController and Views/Products; the controller opens; the tool and the packages in the manifest and the project.' },
            async ctx => {
                const w = wizardTools(ctx);
                const wiz = await w.openScaffolder('Controllers', 'MVC Controller with views, using Entity Framework');
                await wiz.locator('#model').click();
                const models = await wiz.getByRole('option').allInnerTexts();
                rec(ctx, 'Model class lists the classes of Shop.Web and Shop.Data, not of Shop.Generators (referenced only as an analyzer, #113)',
                    models.some(m => /Product \(Shop\.Web\)/.test(m)) && models.some(m => /\(Shop\.Data\)/.test(m)) && !models.some(m => /BuildInfoGenerator|Shop\.Generators/.test(m)), JSON.stringify(models));
                await wiz.getByRole('option', { name: 'Product (Shop.Web)', exact: true }).click();
                await w.pick(wiz, '#context', 'ShopContext (Shop.Web)');
                rec(ctx, 'the name follows the model', await wiz.locator('#name').inputValue() === 'ProductsController', await wiz.locator('#name').inputValue());
                rec(ctx, 'an existing DbContext keeps its provider (SQLite, not changeable)',
                    /SQLite/.test(await wiz.locator('#provider').innerText()) && await wiz.locator('#provider').isDisabled(), await wiz.locator('#provider').innerText());
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();

                const tool = await ctx.L.modal(ctx.win, 60);
                rec(ctx, 'the generator is missing: install it for the repository or globally', !!tool && /dotnet-aspnet-codegenerator/.test(tool.text)
                    && ['Install for this Repository', 'Install Globally'].every(b => tool.buttons.includes(b)), JSON.stringify(tool));
                await tool?.press('Install for this Repository');
                const packages = await ctx.L.modal(ctx.win, 240);
                rec(ctx, 'then asks before adding the packages, with their versions', !!packages && /Scaffolding adds these packages to Shop\.Web/.test(packages.text)
                    && /Microsoft\.VisualStudio\.Web\.CodeGeneration\.Design 10\.\d+\.\d+/.test(packages.text) && /Microsoft\.EntityFrameworkCore\.Tools 10\.0\.16/.test(packages.text)
                    && !/Sqlite/.test(packages.text), packages?.text);
                await packages?.press('Add Packages');

                await w.expectFiles('MVC Controller with views, using Entity Framework',
                    ['Controllers/ProductsController.cs', ...['Create', 'Delete', 'Details', 'Edit', 'Index'].map(v => `Views/Products/${v}.cshtml`)], 'Shop.Web.Controllers', 420);
                rec(ctx, 'the controller opens', await w.until(async () => (await ctx.L.editorTabs(ctx.win)).includes('ProductsController.cs'), 30), JSON.stringify(await ctx.L.editorTabs(ctx.win)));
                rec(ctx, 'the wizard tab closed', !(await ctx.L.editorTabs(ctx.win)).some(tab => /Scaffolded/.test(tab)), JSON.stringify(await ctx.L.editorTabs(ctx.win)));
                // `dotnet new tool-manifest` of the .NET 10 SDK writes dotnet-tools.json at the root, older ones .config/dotnet-tools.json
                const manifestText = () => read(ctx.at('.config', 'dotnet-tools.json')) || read(ctx.at('dotnet-tools.json'));
                rec(ctx, "the tool is in the repository's tool manifest", await w.until(() => /"dotnet-aspnet-codegenerator"/.test(manifestText()), 30), manifestText());
                const project = await ctx.L.waitForFileContent(join(w.web, 'Shop.Web.csproj'),
                    text => /Microsoft\.VisualStudio\.Web\.CodeGeneration\.Design" Version="10\./.test(text) && /Microsoft\.EntityFrameworkCore\.Tools" Version="10\.0\.16"/.test(text));
                rec(ctx, 'the packages are in Shop.Web.csproj', project.ok, project.text);
            }, ['Model class lists the classes of Shop.Web and Shop.Data, not of Shop.Generators (referenced only as an analyzer, #113)', 'the name follows the model',
                'an existing DbContext keeps its provider (SQLite, not changeable)', 'the generator is missing: install it for the repository or globally',
                'then asks before adding the packages, with their versions', WRITTEN, IN_NAMESPACE, 'the controller opens', 'the wizard tab closed',
                "the tool is in the repository's tool manifest", 'the packages are in Shop.Web.csproj']),

        step(5, 'The same controller again: "exists already", the wizard stays open', 180,
            { do: 'Run the same scaffolder with Product and ShopContext again.', expect: '"Controllers/ProductsController.cs exists already" in the wizard.' },
            async ctx => {
                const w = wizardTools(ctx);
                const wiz = await w.openScaffolder('Controllers', 'MVC Controller with views, using Entity Framework');
                await w.pick(wiz, '#model', 'Product (Shop.Web)');
                await w.pick(wiz, '#context', 'ShopContext (Shop.Web)');
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();
                const alert = wiz.getByRole('alert');
                await alert.waitFor({ timeout: 30000 }).catch(() => {});
                rec(ctx, 'the same controller again: "exists already", the wizard stays open', /Controllers\/ProductsController\.cs exists already/.test(await alert.innerText().catch(() => '')), await alert.innerText().catch(() => 'no alert'));
                await wiz.getByRole('button', { name: 'Cancel', exact: true }).click();
            }, ['the same controller again: "exists already", the wizard stays open']),

        namedStep(6, 'Controllers', 'MVC Controller - Empty', '', ['Controllers/HomeController.cs'], 'Shop.Web.Controllers'),
        namedStep(7, 'Controllers', 'MVC Controller with read/write actions', 'OrdersController', ['Controllers/OrdersController.cs'], 'Shop.Web.Controllers'),
        namedStep(8, 'Shop.Web', 'API Controller - Empty', '', ['ValuesController.cs'], 'Shop.Web'),
        namedStep(9, 'Api', 'API Controller with read/write actions', 'ItemsController', ['Controllers/Api/ItemsController.cs'], 'Shop.Web.Controllers.Api'),
        namedStep(10, 'Pages', 'Razor Page - Empty', 'About', ['Pages/About.cshtml', 'Pages/About.cshtml.cs'], 'Shop.Web.Pages'),

        step(11, 'API Controller with actions, using Entity Framework on Controllers/Api: AuditEntriesController', 420,
            { do: 'On **Api**: **API Controller with actions, using Entity Framework**, AuditEntry and AuditContext; **Add**.', expect: 'Controllers/Api/AuditEntriesController.cs in Shop.Web.Controllers.Api.' },
            async ctx => {
                const w = wizardTools(ctx);
                const wiz = await w.openScaffolder('Api', 'API Controller with actions, using Entity Framework');
                await w.pick(wiz, '#model', 'AuditEntry (Shop.Web)');
                await w.pick(wiz, '#context', 'AuditContext (Shop.Web)');
                rec(ctx, 'the name follows the model (AuditEntry: AuditEntriesController)', await wiz.locator('#name').inputValue() === 'AuditEntriesController', await wiz.locator('#name').inputValue());
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();
                await w.expectFiles('API Controller with actions, using Entity Framework', ['Controllers/Api/AuditEntriesController.cs'], 'Shop.Web.Controllers.Api');
            }, ['the name follows the model (AuditEntry: AuditEntriesController)', WRITTEN, IN_NAMESPACE]),

        step(12, 'Razor Pages using Entity Framework (CRUD) into Pages/Products; Index.cshtml opens', 600,
            { do: 'On **Products**: **Razor Pages using Entity Framework (CRUD)**, Product and ShopContext; **Add**.', expect: 'The five pages and their code in Shop.Web.Pages.Products; Index.cshtml opens.' },
            async ctx => {
                const w = wizardTools(ctx);
                const wiz = await w.openScaffolder('Products', 'Razor Pages using Entity Framework (CRUD)');
                await w.pick(wiz, '#model', 'Product (Shop.Web)');
                await w.pick(wiz, '#context', 'ShopContext (Shop.Web)');
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();
                const pages = ['Create', 'Delete', 'Details', 'Edit', 'Index'].flatMap(p => [`Pages/Products/${p}.cshtml`, `Pages/Products/${p}.cshtml.cs`]);
                await w.expectFiles('Razor Pages using Entity Framework (CRUD)', pages, 'Shop.Web.Pages.Products', 420);
                rec(ctx, 'Index.cshtml opens', await w.until(async () => (await ctx.L.editorTabs(ctx.win)).includes('Index.cshtml'), 30), JSON.stringify(await ctx.L.editorTabs(ctx.win)));
            }, [WRITTEN, IN_NAMESPACE, 'Index.cshtml opens']),

        step(13, 'Identity: Visual Studio\'s order, every page of the generator, readable, the filter; Login and Register with a new DbContext', 900,
            { do: 'On **Shop.Web**: **Identity**; filter "register", tick **Account.Register** and **Account.Login**; **Add**; **Add Packages**.', expect: 'The pages of `dotnet aspnet-codegenerator identity --listFiles` in one scrolling list; Shop.Web.Data.ShopWebContext with SQLite; Login and Register in Areas/Identity; Program.cs registers Identity.' },
            async ctx => {
                const w = wizardTools(ctx);
                const major = ctx.L.appFrameworkMajor();
                const wiz = await w.openScaffolder('Shop.Web', 'Identity');
                const order = await wiz.evaluate(() => ['layout', 'override-all', 'identity-filter', 'context', 'new-context', 'provider', 'user-class', 'overwrite']
                    .map(id => { const e = document.getElementById(id); return e ? Math.round(e.getBoundingClientRect().top) : null; }));
                rec(ctx, "Add Identity in Visual Studio's order: layout, Override all files, the files, DbContext, provider, user class, overwrite",
                    order.every(Boolean) && order.every((top, i) => i === 0 || top >= order[i - 1]), JSON.stringify(order));
                const generatorFiles = (await sh(ctx, 'dotnet aspnet-codegenerator identity --listFiles 2>&1', { cwd: 'Shop.Web' })).split(/\s+/).filter(word => /^Account\./.test(word));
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
                rec(ctx, 'every page the generator offers is listed (${generatorFiles.length})', generatorFiles.length > 30 && JSON.stringify(all.map(r => r.name)) === JSON.stringify(generatorFiles),
                    `${generatorFiles.length} offered, ${all.length} listed; missing ${generatorFiles.filter(file => !all.some(r => r.name === file)).join(', ')}`);
                rec(ctx, 'one column: every checkbox at the same x, left of its label', new Set(all.map(r => r.boxLeft)).size === 1 && all.every(r => r.boxRight <= r.textLeft && r.textLeft - r.boxRight < 20),
                    JSON.stringify(all.slice(0, 4)));
                rec(ctx, 'the labels are readable (contrast at least 4.5:1)', all.every(r => r.contrast >= 4.5), JSON.stringify(all.filter(r => r.contrast < 4.5).slice(0, 3)));
                const listBox = await wiz.locator('.checklist').evaluate(e => ({ client: e.clientHeight, scroll: e.scrollHeight }));
                rec(ctx, 'the list is a box of its own that scrolls', listBox.scroll > listBox.client && listBox.client > 100, JSON.stringify(listBox));
                await wiz.locator('#identity-filter').fill('register');
                const filtered = (await rows()).map(r => r.name);
                rec(ctx, 'the filter narrows the list', JSON.stringify(filtered) === JSON.stringify(['Account.Register', 'Account.RegisterConfirmation']), JSON.stringify(filtered));
                await wiz.getByLabel('Account.Register', { exact: true }).check();
                await wiz.locator('#identity-filter').fill('');
                await wiz.getByLabel('Account.Login', { exact: true }).check();
                rec(ctx, 'Identity starts with a new DbContext, SQLite as the project uses',
                    await wiz.locator('#new-context').inputValue() === 'Shop.Web.Data.ShopWebContext' && /SQLite/.test(await wiz.locator('#provider').innerText()),
                    `${await wiz.locator('#new-context').inputValue().catch(() => '')} ${await wiz.locator('#provider').innerText().catch(() => '')}`);
                rec(ctx, 'Shop.Web registers no Razor Pages: the page says what to add', /AddRazorPages\(\)/.test(await wiz.locator('body').innerText()));
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();
                const packages = await ctx.L.modal(ctx.win, 120);
                rec(ctx, 'the packages question lists the Identity packages', !!packages && new RegExp(`Microsoft\\.AspNetCore\\.Identity\\.UI ${major}\\.`).test(packages.text)
                    && /Microsoft\.AspNetCore\.Identity\.EntityFrameworkCore 10\./.test(packages.text), packages?.text);
                await packages?.press('Add Packages');
                await w.expectFiles('Identity', ['Areas/Identity/Pages/Account/Login.cshtml', 'Areas/Identity/Pages/Account/Login.cshtml.cs', 'Areas/Identity/Pages/Account/Register.cshtml.cs'],
                    'Shop.Web.Areas.Identity.Pages.Account', 420);
                rec(ctx, 'with the new DbContext registered in Program.cs', await w.until(() => /AddDefaultIdentity/.test(read(join(w.web, 'Program.cs'))) && /ShopWebContext/.test(read(join(w.web, 'Program.cs'))), 30),
                    read(join(w.web, 'Program.cs')));
            }, ["Add Identity in Visual Studio's order: layout, Override all files, the files, DbContext, provider, user class, overwrite", 'every page the generator offers is listed (${generatorFiles.length})',
                'one column: every checkbox at the same x, left of its label', 'the labels are readable (contrast at least 4.5:1)', 'the list is a box of its own that scrolls', 'the filter narrows the list',
                'Identity starts with a new DbContext, SQLite as the project uses', 'Shop.Web registers no Razor Pages: the page says what to add', 'the packages question lists the Identity packages',
                WRITTEN, IN_NAMESPACE, 'with the new DbContext registered in Program.cs']),

        // #151: Identity left ShopWebContext unregistered (Program.cs has AddDbContext lines): every Entity Framework scaffolder would fail in
        // Microsoft's generator. The tab says so and which line to add, before the generator runs; with that line added the scaffolder works
        step(14, 'After Identity (#151): an Entity Framework scaffolder says ShopWebContext is not registered and which line to add; with it the scaffolder works', 600,
            { do: 'On **Shop.Web**: **API Controller with actions, using Entity Framework**, AuditEntry and AuditContext; **Add**; add the line the tab names to Program.cs; **Add** again.', expect: 'The tab names `builder.Services.AddDbContext<ShopWebContext>(...)`; no controller until the line is there; then AuditEntriesController.cs.' },
            async ctx => {
                const w = wizardTools(ctx);
                const programFile = join(w.web, 'Program.cs');
                const program = read(programFile);
                rec(ctx, "Identity left ShopWebContext unregistered (the generator's bug this part is about)",
                    /AddEntityFrameworkStores<ShopWebContext>/.test(program) && !/AddDbContext<ShopWebContext>/.test(program), program);
                const wiz = await w.openScaffolder('Shop.Web', 'API Controller with actions, using Entity Framework');
                await w.pick(wiz, '#model', 'AuditEntry (Shop.Web)');
                await w.pick(wiz, '#context', 'AuditContext (Shop.Web)');
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();
                const line = 'builder.Services.AddDbContext<ShopWebContext>(options => options.UseSqlite(connectionString));';
                const alert = wiz.locator('.error[role=alert]');
                let text = '';
                await w.until(async () => (text = await alert.innerText({ timeout: 1000 }).catch(() => '')).includes(line), 60);
                rec(ctx, 'the tab says ShopWebContext is not registered and which line to add to Program.cs',
                    /Program\.cs registers Identity with AddEntityFrameworkStores<ShopWebContext>\(\) but does not register ShopWebContext/.test(text) && text.includes(line), text);
                rec(ctx, 'the generator did not run (no controller written)', !existsSync(join(w.web, 'AuditEntriesController.cs')));
                // The line as the message says, before the Identity registration; then Add again in the same tab
                writeFileSync(programFile, program.replace(/^builder\.Services\.AddDefaultIdentity/m, `${line}\n$&`));
                await ctx.L.waitForFileContent(programFile, content => content.includes(line));
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();
                await w.expectFiles('API Controller with actions, using Entity Framework (after Identity, its DbContext registered)', ['AuditEntriesController.cs'], 'Shop.Web');
                if (!existsSync(join(w.web, 'AuditEntriesController.cs'))) ctx.note(`the tab says: ${(await wiz.locator('body').innerText({ timeout: 2000 }).catch(() => '(nothing)')).slice(-1500)}`);
            }, ["Identity left ShopWebContext unregistered (the generator's bug this part is about)", 'the tab says ShopWebContext is not registered and which line to add to Program.cs',
                'the generator did not run (no controller written)', WRITTEN, IN_NAMESPACE]),

        // A new DbContext with PostgreSQL and with SQL Server, in Shop.Api (a web project without Entity Framework, so its Program.cs is as
        // `dotnet new` leaves it; its packages follow its framework's major): the packages asked for and added (the provider's among them),
        // the generator writes the class, registers it with that provider in Program.cs and adds its connection string to appsettings.json
        ...[
            ['PostgreSQL', 'ShopPgContext', 'Npgsql.EntityFrameworkCore.PostgreSQL', /UseNpgsql\(/],
            ['SQL Server', 'ShopSqlContext', 'Microsoft.EntityFrameworkCore.SqlServer', /UseSqlServer\(/],
        ].map(([provider, contextName, packageId, use], i) => step(15 + i, `A new DbContext with ${provider} in Shop.Api: the provider's package, Data/${contextName}.cs, Program.cs and appsettings.json`, 600,
            { do: `On **Shop.Api**: **API Controller with actions, using Entity Framework**, Order, **New DbContext...** Shop.Api.Data.${contextName}, provider **${provider}**; **Add**; **Add Packages**.`, expect: `${packageId} asked for and added; the controller, Data/${contextName}.cs, its registration with ${use.source.replace(/\\\($/, '')} and its connection string.` },
            async ctx => {
                const w = wizardTools(ctx);
                const major = ctx.L.appFrameworkMajor();
                const packageText = new RegExp(String.raw`${packageId.replace(/\./g, '\\.')} ${major}\.\d+\.\d+`);
                const api = ctx.at('Shop.Api');
                const wiz = await w.openScaffolder('Shop.Api', 'API Controller with actions, using Entity Framework');
                await w.pick(wiz, '#model', 'Order (Shop.Api)');
                await w.pick(wiz, '#context', 'New DbContext...');
                await wiz.locator('#new-context').fill(`Shop.Api.Data.${contextName}`);
                rec(ctx, '${provider}: the provider can be chosen for a new DbContext', !await wiz.locator('#provider').isDisabled(), provider);
                await w.pick(wiz, '#provider', provider);
                const name = `Orders${contextName.replace(/^Shop|Context$/g, '')}Controller`;
                await wiz.locator('#name').fill(name);
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();
                const packages = await w.answerTool(await ctx.L.modal(ctx.win, 120));
                rec(ctx, "${provider}: the packages question lists the provider's package", !!packages && packageText.test(packages.text), packages?.text);
                await packages?.press('Add Packages');
                const controller = await ctx.L.waitForFileContent(join(api, `${name}.cs`), NAMESPACE, { seconds: 420 });
                rec(ctx, '${provider}: ${name}.cs written with the namespace Shop.Api', controller.ok && NAMESPACE.exec(controller.text)?.[1] === 'Shop.Api', controller.text);
                const classFile = await ctx.L.waitForFileContent(join(api, 'Data', `${contextName}.cs`), new RegExp(`class ${contextName}\\b`));
                rec(ctx, '${provider}: the generator writes Data/${contextName}.cs', classFile.ok, classFile.text);
                const program = await ctx.L.waitForFileContent(join(api, 'Program.cs'), text => text.includes(contextName) && use.test(text));
                rec(ctx, "${provider}: Program.cs registers it with ${use.source.replace(/\\\\\\($/, '')}", program.ok, program.text);
                const settings = await ctx.L.waitForFileContent(join(api, 'appsettings.json'), text => text.includes(contextName) && /ConnectionStrings/.test(text));
                rec(ctx, '${provider}: appsettings.json gets its connection string', settings.ok, settings.text);
                const project = await ctx.L.waitForFileContent(join(api, 'Shop.Api.csproj'), text => text.includes(`"${packageId}"`));
                rec(ctx, '${provider}: ${packageId} is in Shop.Api.csproj', project.ok, project.text);
                await w.until(async () => !(await ctx.L.editorTabs(ctx.win)).some(tab => /Scaffolded/.test(tab)), 60);
                await ctx.L.settle(ctx.win, await ctx.tree());
            }, ['${provider}: the provider can be chosen for a new DbContext', "${provider}: the packages question lists the provider's package", '${provider}: ${name}.cs written with the namespace Shop.Api',
                '${provider}: the generator writes Data/${contextName}.cs', "${provider}: Program.cs registers it with ${use.source.replace(/\\\\\\($/, '')}", '${provider}: appsettings.json gets its connection string',
                '${provider}: ${packageId} is in Shop.Api.csproj'])),

        step(17, 'dotnet build of Shop.Api succeeds with both new DbContexts', 420,
            { do: 'Run `dotnet build Shop.Api/Shop.Api.csproj`.', expect: 'Build succeeded, 0 errors.' },
            async ctx => {
                const build = await sh(ctx, 'dotnet build Shop.Api/Shop.Api.csproj 2>&1');
                rec(ctx, 'dotnet build of Shop.Api succeeds with both new DbContexts', /Build succeeded/.test(build) && /\b0 Error\(s\)/.test(build), build.slice(-1500));
            }, ['dotnet build of Shop.Api succeeds with both new DbContexts']),

        step(18, 'A net8.0 web project: CodeGeneration.Design 8.x with the 10.0 generator; Shop.Web8 builds', 600,
            { do: 'On **Shop.Web8**: **API Controller - Empty**; **Add**; **Add Packages**; build Shop.Web8.', expect: 'The packages question names CodeGeneration.Design 8.x; ValuesController.cs in Shop.Web8; it builds.' },
            async ctx => {
                const w = wizardTools(ctx);
                const runtimes = (() => { try { return execFileSync('dotnet', ['--list-runtimes'], { encoding: 'utf8', env: homeEnv(ctx) }); } catch { return ''; } })();
                const aspNetCore8 = /Microsoft\.AspNetCore\.App 8\./.test(runtimes);
                rec(ctx, 'the ASP.NET Core 8 runtime is installed (dotnet --list-runtimes; DOTNET_ROOT can name a .NET that has it)', aspNetCore8, runtimes);
                if (!aspNetCore8) {
                    // as the old check: that assertion fails here; the rest of the part cannot run (CI installs .NET 8)
                    for (const label of [NET8_PACKAGES, NET8_WRITES, NET8_PACKAGE, NET8_BUILDS]) na(ctx, label, "no ASP.NET Core 8 runtime on this machine");
                    return;
                }
                const web8 = ctx.at('Shop.Web8');
                const wiz = await w.openScaffolder('Shop.Web8', 'API Controller - Empty');
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();
                const packages = await w.answerTool(await ctx.L.modal(ctx.win, 120));
                rec(ctx, "net8.0: the packages question names CodeGeneration.Design 8.x (the project's framework), not 10.x",
                    !!packages && /Microsoft\.VisualStudio\.Web\.CodeGeneration\.Design 8\.\d+\.\d+/.test(packages.text), packages?.text);
                await packages?.press('Add Packages');
                const controller = await ctx.L.waitForFileContent(join(web8, 'ValuesController.cs'), NAMESPACE, { seconds: 420 });
                rec(ctx, 'net8.0: the 10.0 generator writes ValuesController.cs with the namespace Shop.Web8', controller.ok && NAMESPACE.exec(controller.text)?.[1] === 'Shop.Web8', controller.text);
                const project = await ctx.L.waitForFileContent(join(web8, 'Shop.Web8.csproj'), /Microsoft\.VisualStudio\.Web\.CodeGeneration\.Design" Version="8\./);
                rec(ctx, 'net8.0: CodeGeneration.Design 8.x is in Shop.Web8.csproj', project.ok, project.text);
                await w.until(async () => !(await ctx.L.editorTabs(ctx.win)).some(tab => /Scaffolded/.test(tab)), 60);
                const build = await sh(ctx, 'dotnet build Shop.Web8/Shop.Web8.csproj 2>&1');
                rec(ctx, 'dotnet build of Shop.Web8 succeeds', /Build succeeded/.test(build) && /\b0 Error\(s\)/.test(build), build.slice(-1500));
            }, ['the ASP.NET Core 8 runtime is installed (dotnet --list-runtimes; DOTNET_ROOT can name a .NET that has it)',
                "net8.0: the packages question names CodeGeneration.Design 8.x (the project's framework), not 10.x", 'net8.0: the 10.0 generator writes ValuesController.cs with the namespace Shop.Web8',
                'net8.0: CodeGeneration.Design 8.x is in Shop.Web8.csproj', 'dotnet build of Shop.Web8 succeeds']),

        step(19, 'No generated file has the placeholder MyApp.Namespace; Shop.Web builds with every generated file', 420,
            { do: 'Look for MyApp.Namespace in Shop.Web; run `dotnet build Shop.Web/Shop.Web.csproj`.', expect: 'None; Build succeeded.' },
            async ctx => {
                const web = ctx.at('Shop.Web');
                const placeholder = sources(web).filter(file => /MyApp\.Namespace/.test(read(file))).map(file => relative(web, file));
                rec(ctx, 'no generated .cs or .cshtml has MyApp.Namespace', placeholder.length === 0, placeholder.join(', '));
                const build = await sh(ctx, 'dotnet build Shop.Web/Shop.Web.csproj 2>&1');
                rec(ctx, 'dotnet build of Shop.Web succeeds with every generated file', /Build succeeded/.test(build) && /\b0 Error\(s\)/.test(build), build.slice(-1500));
            }, ['no generated .cs or .cshtml has MyApp.Namespace', 'dotnet build of Shop.Web succeeds with every generated file']),
    ],
};
