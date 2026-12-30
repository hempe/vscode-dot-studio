// Side tour S-scaffolding-more: the scaffolders of 1.7 (Razor View, API with read/write endpoints, Razor Component; docs/scaffolding.md) on a
// copy of src/__fixtures__/entity-framework with MVC registered in Shop.Web and a Blazor Web App Shop.Blazor added (models, no Entity
// Framework yet). Lift and shift of check-scaffolding-more.mjs (migration package P10): one step per part of the check, each check(...) a
// `rec` of its label (helpers/p10.mjs).
//
// Fixtures -> how they enter the chain: `fixture:entity-framework` with the check's files (`fixture.files`; net10.0 is retargeted to the
// run's framework as every copy); a HOME of its own (`ownHome`: the tool goes into the copy's tool manifest). Without the C# extension, as
// the check ran.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { labels, read, rec, sh, tools } from '../helpers/p10.mjs';

const ID = 'S-scaffolding-more';
const NAMESPACE = /^\s*namespace\s+([\w.]+)/m;
const namespaceOf = file => NAMESPACE.exec(read(file))?.[1];
const WRITTEN = '${scaffolder}: ${files.join(\', \')} written';
const IN_NAMESPACE = '${scaffolder}: namespace ${namespace}';
const NO_QUESTION = '${scaffolder}: no question';
// The packages follow the project's framework major (11.x on net11.0); the code generation package takes the newest major up to it
const codeGenerationDesign = /Microsoft\.VisualStudio\.Web\.CodeGeneration\.Design (\d+)\.\d+\.\d+/;
const NOT_FOUND = '@page "/not-found"\n\n<h1>Our own not-found page</h1>\n';
const sources = dir => readdirSync(dir).flatMap(entry => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return ['bin', 'obj', 'wwwroot'].includes(entry) ? [] : sources(full);
    return /\.(cs|cshtml|razor)$/.test(entry) ? [full] : [];
});

function wizardTools(ctx) {
    const t = tools(ctx);
    const { win, L } = ctx;
    const openWizard = async row => {
        await L.contextMenu(win, await ctx.tree(), row, ['Add', 'New Scaffolded Item...']);
        return L.findFrame(win, /Add New Scaffolded Item/, 60);
    };
    const scaffolderNames = async wiz => {
        const options = wiz.getByRole('listbox', { name: 'Scaffolders' }).getByRole('option');
        await options.first().waitFor({ timeout: 30000 });
        return options.allTextContents();
    };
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
    const tabGone = () => t.until(async () => !(await L.editorTabs(win)).some(tab => /Scaffolded/.test(tab)), 60);
    /**
     * The files exist (relative to the project folder `root`), each with content (Windows writes a file empty first: wait for it), the C# ones
     * with the namespace; then the wizard tab is gone and the tree settled
     */
    const expectFiles = async (scaffolder, root, files, namespace, seconds = 300) => {
        const written = await t.until(() => files.every(f => read(join(root, f)).trim().length > 0), seconds);
        await t.until(() => files.filter(f => f.endsWith('.cs')).every(f => namespaceOf(join(root, f))), 30);
        const namespaces = files.filter(f => f.endsWith('.cs')).map(f => [f, namespaceOf(join(root, f))]);
        const right = namespaces.every(([, ns]) => ns === namespace);
        rec(ctx, WRITTEN, written, `${scaffolder}: ${files.map(f => `${f}: ${existsSync(join(root, f))}`).join('; ')}`);
        if (namespaces.length) rec(ctx, IN_NAMESPACE, written && right, `${scaffolder}: ${JSON.stringify(namespaces)}`);
        await tabGone();
        await L.settle(win, await ctx.tree());
    };
    /** Program.cs of a project gets to contain every pattern (the generator writes it after the class) */
    const expectProgram = async (label, root, patterns) => {
        const ok = await t.until(() => patterns.every(p => p.test(read(join(root, 'Program.cs')))), 30);
        rec(ctx, label, ok, read(join(root, 'Program.cs')));
    };
    const noQuestion = async scaffolder => {
        const asked = await L.modal(win, 3);
        rec(ctx, NO_QUESTION, !asked, `${scaffolder}: ${asked?.text ?? 'no question'}`);
    };
    return { ...t, openWizard, scaffolderNames, openScaffolder, pick, tabGone, expectFiles, expectProgram, noQuestion };
}

const step = (n, title, budget, tour, run, list) => ({ id: `${ID}.${n}`, title, budget, tour: { doc: 'docs/scaffolding.md', ...tour }, run, expect: labels(list) });

export default {
    id: ID, title: 'Add New Scaffolded Item...: Razor View, the minimal API endpoints, Razor Components', from: 'fixture:entity-framework',
    fixture: {
        files: {
            'Shop.slnx': '<Solution>\n  <Project Path="Shop.Blazor/Shop.Blazor.csproj" />\n  <Project Path="Shop.Data/Shop.Data.csproj" />\n  <Project Path="Shop.Plain/Shop.Plain.csproj" />\n  <Project Path="Shop.Web/Shop.Web.csproj" />\n</Solution>\n',
            'Shop.Web/Program.cs': `using Microsoft.EntityFrameworkCore;
using Shop.Web;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddControllersWithViews();
builder.Services.AddDbContext<ShopContext>(options => options.UseSqlite("Data Source=shop.db"));
builder.Services.AddDbContext<AuditContext>(options => options.UseSqlite("Data Source=audit.db"));

var app = builder.Build();
app.MapDefaultControllerRoute();
app.Run();
`,
            'Shop.Web/Views/Products/readme.txt': 'Product views go here.\n',
            'Shop.Web/Endpoints/readme.txt': 'Minimal API endpoints go here.\n',
            'Shop.Blazor/Shop.Blazor.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web">\n\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n    <Nullable>enable</Nullable>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n\n</Project>\n',
            'Shop.Blazor/Program.cs': `using Shop.Blazor.Components;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddRazorComponents()
    .AddInteractiveServerComponents();

var app = builder.Build();
app.UseAntiforgery();
app.MapRazorComponents<App>()
    .AddInteractiveServerRenderMode();
app.Run();
`,
            'Shop.Blazor/Models/Movie.cs': 'namespace Shop.Blazor.Models;\n\npublic class Movie\n{\n    public int Id { get; set; }\n    public string Title { get; set; } = "";\n}\n',
            'Shop.Blazor/Components/App.razor': '<!DOCTYPE html>\n<html lang="en">\n<head>\n    <meta charset="utf-8" />\n    <base href="/" />\n    <HeadOutlet />\n</head>\n<body>\n    <Routes />\n    <script src="_framework/blazor.web.js"></script>\n</body>\n</html>\n',
            'Shop.Blazor/Components/Routes.razor': '<Router AppAssembly="typeof(Program).Assembly" NotFoundPage="typeof(Pages.NotFound)">\n    <Found Context="routeData">\n        <RouteView RouteData="routeData" DefaultLayout="typeof(Layout.MainLayout)" />\n    </Found>\n</Router>\n',
            'Shop.Blazor/Components/_Imports.razor': '@using Microsoft.AspNetCore.Components.Forms\n@using Microsoft.AspNetCore.Components.Routing\n@using Microsoft.AspNetCore.Components.Web\n@using static Microsoft.AspNetCore.Components.Web.RenderMode\n@using Shop.Blazor\n@using Shop.Blazor.Components\n',
            'Shop.Blazor/Components/Layout/MainLayout.razor': '@inherits LayoutComponentBase\n\n<main>@Body</main>\n',
            'Shop.Blazor/Components/Pages/Home.razor': '@page "/"\n\n<h1>Movies</h1>\n',
            'Shop.Blazor/Components/Pages/NotFound.razor': NOT_FOUND,
            'Shop.Blazor/Components/Admin/readme.txt': 'Admin components go here.\n',
            'Shop.Blazor/Components/Widgets/readme.txt': 'Small components go here.\n',
        },
    },
    leaves: 'Shop with the 1.7 scaffolders\' files in Shop.Web and Shop.Blazor, the code generator in the tool manifest',
    launch: { ownHome: true },
    steps: [
        step(1, 'The fixture restores; Views/Products, Endpoints, Components/Admin and Components/Widgets expanded', 600,
            { do: 'Run `dotnet restore Shop.slnx`; expand the folders.', expect: 'Every project restores.' },
            async ctx => {
                const restore = await sh(ctx, 'dotnet restore Shop.slnx 2>&1');
                rec(ctx, 'the fixture restores', /Restored|up-to-date/.test(restore) && !/error/i.test(restore), restore.slice(-800));
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Shop', 'Shop.Web', 'Views', 'Products']);
                await ctx.L.expandPath(ctx.win, tree, ['Shop', 'Shop.Web', 'Endpoints']);
                await ctx.L.expandPath(ctx.win, tree, ['Shop', 'Shop.Blazor', 'Components', 'Admin']);
                await ctx.L.expandPath(ctx.win, tree, ['Shop', 'Shop.Blazor', 'Components', 'Widgets']);
                await ctx.L.settle(ctx.win, tree);
            }, ['the fixture restores']),

        step(2, 'Which scaffolders a project gets: Shop.Web (MVC) has Razor View, no Razor Component; Shop.Blazor the reverse', 180,
            { do: 'Open **Add** > **New Scaffolded Item...** on **Shop.Web**, then on **Shop.Blazor**.', expect: 'Shop.Web: Razor View - Empty, Razor View and the endpoints; Shop.Blazor: Razor Component, Razor Components using Entity Framework (CRUD) and the endpoints.' },
            async ctx => {
                const w = wizardTools(ctx);
                let wiz = await w.openWizard('Shop.Web');
                const webList = await w.scaffolderNames(wiz);
                rec(ctx, 'Shop.Web (MVC) has Razor View - Empty, Razor View and both API with read/write endpoints',
                    ['Razor View - Empty', 'Razor View', 'API with read/write endpoints', 'API with read/write endpoints, using Entity Framework'].every(n => webList.includes(n)), JSON.stringify(webList));
                rec(ctx, 'but no Razor Component (not a Blazor project)', !webList.some(n => /Razor Component/.test(n)), JSON.stringify(webList));
                await wiz.getByRole('button', { name: 'Cancel', exact: true }).click();
                await w.until(async () => !(await ctx.L.editorTabs(ctx.win)).some(tab => /Scaffolded/.test(tab)), 30);
                wiz = await w.openWizard('Shop.Blazor');
                const blazorList = await w.scaffolderNames(wiz);
                rec(ctx, 'Shop.Blazor has Razor Component and Razor Components using Entity Framework (CRUD) and the endpoints',
                    ['Razor Component', 'Razor Components using Entity Framework (CRUD)', 'API with read/write endpoints'].every(n => blazorList.includes(n)), JSON.stringify(blazorList));
                rec(ctx, 'but no Razor View (no MVC)', !blazorList.some(n => /Razor View/.test(n)), JSON.stringify(blazorList));
                await wiz.getByRole('button', { name: 'Cancel', exact: true }).click();
                await w.until(async () => !(await ctx.L.editorTabs(ctx.win)).some(tab => /Scaffolded/.test(tab)), 30);
            }, ['Shop.Web (MVC) has Razor View - Empty, Razor View and both API with read/write endpoints', 'but no Razor Component (not a Blazor project)',
                'Shop.Blazor has Razor Component and Razor Components using Entity Framework (CRUD) and the endpoints', 'but no Razor View (no MVC)']),

        step(3, 'API with read/write endpoints into Endpoints: the tool and packages questions, ProductEndpoints, mapped in Program.cs with OpenAPI', 900,
            { do: 'On **Endpoints**: **API with read/write endpoints**, Product; **Add**; **Install for this Repository**; **Add Packages**.', expect: 'Endpoints/ProductEndpoints.cs in Shop.Web.Endpoints; app.MapProductEndpoints() and AddOpenApi() in Program.cs; the class opens.' },
            async ctx => {
                const w = wizardTools(ctx);
                const major = ctx.L.appFrameworkMajor();
                const web = ctx.at('Shop.Web');
                const wiz = await w.openScaffolder('Endpoints', 'API with read/write endpoints');
                await w.pick(wiz, '#model', 'Product (Shop.Web)');
                rec(ctx, 'the endpoint class follows the model', await wiz.locator('#name').inputValue() === 'ProductEndpoints', await wiz.locator('#name').inputValue());
                rec(ctx, 'Enable OpenAPI is on', await wiz.locator('#openapi').isChecked());
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();
                const tool = await ctx.L.modal(ctx.win, 60);
                rec(ctx, 'the generator is missing: install it for the repository or globally', !!tool && /dotnet-aspnet-codegenerator/.test(tool.text)
                    && ['Install for this Repository', 'Install Globally'].every(b => tool.buttons.includes(b)), JSON.stringify(tool));
                await tool?.press('Install for this Repository');
                const packages = await ctx.L.modal(ctx.win, 240);
                rec(ctx, 'then asks before adding the packages: the code generation package and Microsoft.AspNetCore.OpenApi of .NET ${appFrameworkMajor()}', !!packages
                    && codeGenerationDesign.test(packages.text) && new RegExp(String.raw`Microsoft\.AspNetCore\.OpenApi ${major}\.\d+\.\d+`).test(packages.text)
                    && !/EntityFrameworkCore/.test(packages.text), packages?.text);
                await packages?.press('Add Packages');
                await w.expectFiles('API with read/write endpoints', web, ['Endpoints/ProductEndpoints.cs'], 'Shop.Web.Endpoints', 420);
                await w.expectProgram('Program.cs maps the endpoints and registers OpenAPI', web, [/app\.MapProductEndpoints\(\);/, /using Shop\.Web\.Endpoints;/, /AddOpenApi\(\)/]);
                rec(ctx, 'the endpoints class opens', await w.until(async () => (await ctx.L.editorTabs(ctx.win)).includes('ProductEndpoints.cs'), 30), JSON.stringify(await ctx.L.editorTabs(ctx.win)));
            }, ['the endpoint class follows the model', 'Enable OpenAPI is on', 'the generator is missing: install it for the repository or globally',
                'then asks before adding the packages: the code generation package and Microsoft.AspNetCore.OpenApi of .NET ${appFrameworkMajor()}', WRITTEN, IN_NAMESPACE,
                'Program.cs maps the endpoints and registers OpenAPI', 'the endpoints class opens']),

        step(4, 'API with read/write endpoints, using Entity Framework on the project: EF Tools asked for, AuditEntryEndpoints mapped', 600,
            { do: 'On **Shop.Web**: **API with read/write endpoints, using Entity Framework**, AuditEntry and AuditContext, Enable OpenAPI off; **Add**; **Add Packages**.', expect: 'Microsoft.EntityFrameworkCore.Tools 10.0.16 asked for; AuditEntryEndpoints.cs in Shop.Web, mapped too, reading the DbContext.' },
            async ctx => {
                const w = wizardTools(ctx);
                const web = ctx.at('Shop.Web');
                const wiz = await w.openScaffolder('Shop.Web', 'API with read/write endpoints, using Entity Framework');
                await w.pick(wiz, '#model', 'AuditEntry (Shop.Web)');
                await w.pick(wiz, '#context', 'AuditContext (Shop.Web)');
                await wiz.locator('#openapi').uncheck();
                rec(ctx, 'the endpoint class follows the model#2', await wiz.locator('#name').inputValue() === 'AuditEntryEndpoints', await wiz.locator('#name').inputValue());
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();
                const packages = await ctx.L.modal(ctx.win, 120);
                rec(ctx, "asks for EF Tools in the project's EF Core version, not for OpenAPI again", !!packages && /Microsoft\.EntityFrameworkCore\.Tools 10\.0\.16/.test(packages.text)
                    && !/OpenApi|CodeGeneration/.test(packages.text), packages?.text);
                await packages?.press('Add Packages');
                await w.expectFiles('API with read/write endpoints, using Entity Framework', web, ['AuditEntryEndpoints.cs'], 'Shop.Web', 420);
                await w.expectProgram('Program.cs maps them too', web, [/app\.MapAuditEntryEndpoints\(\);/, /app\.MapProductEndpoints\(\);/]);
                rec(ctx, 'they read the DbContext', /AuditContext db/.test(read(join(web, 'AuditEntryEndpoints.cs'))), read(join(web, 'AuditEntryEndpoints.cs')).slice(0, 600));
            }, ['the endpoint class follows the model#2', "asks for EF Tools in the project's EF Core version, not for OpenAPI again", WRITTEN, IN_NAMESPACE, 'Program.cs maps them too', 'they read the DbContext']),

        step(5, 'Razor View - Empty into Views/Products: About.cshtml, no question, Program.cs unchanged', 300,
            { do: 'On **Products**: **Razor View - Empty**, name About; **Add**.', expect: 'Views/Products/About.cshtml with its title.' },
            async ctx => {
                const w = wizardTools(ctx);
                const web = ctx.at('Shop.Web');
                const program = read(join(web, 'Program.cs'));
                const wiz = await w.openScaffolder('Products', 'Razor View - Empty');
                await wiz.locator('#name').fill('About');
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();
                await w.noQuestion('Razor View - Empty');
                await w.expectFiles('Razor View - Empty', web, ['Views/Products/About.cshtml']);
                rec(ctx, 'a view with its title', /ViewData\["Title"\] = "About"/.test(read(join(web, 'Views/Products/About.cshtml'))), read(join(web, 'Views/Products/About.cshtml')));
                rec(ctx, 'Program.cs is not changed for a view', read(join(web, 'Program.cs')) === program);
            }, [NO_QUESTION, WRITTEN, 'a view with its title', 'Program.cs is not changed for a view']),

        step(6, 'Razor View (List of Product) into Views/Products: Index.cshtml, a list of the model', 300,
            { do: 'On **Products**: **Razor View**, template List, Product; **Add**.', expect: 'Views/Products/Index.cshtml with `@model IEnumerable<Shop.Web.Product>`; it opens.' },
            async ctx => {
                const w = wizardTools(ctx);
                const web = ctx.at('Shop.Web');
                const wiz = await w.openScaffolder('Products', 'Razor View');
                await w.pick(wiz, '#template', 'List');
                await w.pick(wiz, '#model', 'Product (Shop.Web)');
                rec(ctx, 'the view name follows the template (List: Index)', await wiz.locator('#name').inputValue() === 'Index', await wiz.locator('#name').inputValue());
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();
                await w.noQuestion('Razor View');
                await w.expectFiles('Razor View', web, ['Views/Products/Index.cshtml']);
                rec(ctx, 'a list of the model', await w.until(() => /@model IEnumerable<Shop\.Web\.Product>/.test(read(join(web, 'Views/Products/Index.cshtml'))), 30),
                    read(join(web, 'Views/Products/Index.cshtml')).slice(0, 300));
                rec(ctx, 'Index.cshtml opens', await w.until(async () => (await ctx.L.editorTabs(ctx.win)).includes('Index.cshtml'), 30), JSON.stringify(await ctx.L.editorTabs(ctx.win)));
            }, ['the view name follows the template (List: Index)', NO_QUESTION, WRITTEN, 'a list of the model', 'Index.cshtml opens']),

        step(7, 'Razor Component into Components/Widgets: a lowercase name refused; Banner.razor, no question', 300,
            { do: 'On **Widgets**: **Razor Component**, name banner, then Banner; **Add**.', expect: '"uppercase" for banner; Components/Widgets/Banner.razor opens.' },
            async ctx => {
                const w = wizardTools(ctx);
                const wiz = await w.openScaffolder('Widgets', 'Razor Component');
                await wiz.locator('#name').fill('banner');
                rec(ctx, 'a lowercase name is refused', /uppercase/.test(await wiz.locator('body').innerText()) && await wiz.getByRole('button', { name: 'Add', exact: true }).isDisabled());
                await wiz.locator('#name').fill('Banner');
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();
                await w.noQuestion('Razor Component');
                await w.expectFiles('Razor Component', ctx.at('Shop.Blazor'), ['Components/Widgets/Banner.razor']);
                rec(ctx, 'Banner.razor opens', await w.until(async () => (await ctx.L.editorTabs(ctx.win)).includes('Banner.razor'), 30), JSON.stringify(await ctx.L.editorTabs(ctx.win)));
            }, ['a lowercase name is refused', NO_QUESTION, WRITTEN, 'Banner.razor opens']),

        step(8, 'Razor Components using Entity Framework (CRUD) into Components/Admin with a new DbContext: QuickGrid\'s packages, the five components, NotFound.razor kept', 900,
            { do: 'On **Admin**: **Razor Components using Entity Framework (CRUD)**, Movie, provider SQLite; **Add**; **Add Packages**.', expect: 'Components/Admin/MoviePages with five components, Data/ShopBlazorContext.cs; Program.cs registers the DbContext factory and QuickGrid\'s adapter; Index.razor opens.' },
            async ctx => {
                const w = wizardTools(ctx);
                const major = ctx.L.appFrameworkMajor();
                const blazor = ctx.at('Shop.Blazor');
                const program = read(join(blazor, 'Program.cs'));
                const wiz = await w.openScaffolder('Admin', 'Razor Components using Entity Framework (CRUD)');
                rec(ctx, 'the template starts on CRUD', /CRUD/.test(await wiz.locator('#template').innerText()), await wiz.locator('#template').innerText());
                await w.pick(wiz, '#model', 'Movie (Shop.Blazor.Models)');
                rec(ctx, 'no DbContext in the project: a new one, named as Visual Studio names it',
                    await wiz.locator('#new-context').inputValue() === 'Shop.Blazor.Data.ShopBlazorContext', await wiz.locator('#new-context').inputValue().catch(() => ''));
                await w.pick(wiz, '#provider', 'SQLite');
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();
                const packages = await ctx.L.modal(ctx.win, 120);
                rec(ctx, "asks for the packages, QuickGrid's Entity Framework adapter and the database developer page among them", !!packages
                    && codeGenerationDesign.test(packages.text) && ['Microsoft.EntityFrameworkCore.Tools', 'Microsoft.EntityFrameworkCore.Sqlite',
                        'Microsoft.AspNetCore.Components.QuickGrid.EntityFrameworkAdapter', 'Microsoft.AspNetCore.Diagnostics.EntityFrameworkCore'].every(id => new RegExp(`${id.replace(/\./g, '\\.')} ${major}\\.`).test(packages.text)),
                packages?.text);
                await packages?.press('Add Packages');
                const pages = ['Create', 'Delete', 'Details', 'Edit', 'Index'].map(p => `Components/Admin/MoviePages/${p}.razor`);
                await w.expectFiles('Razor Components using Entity Framework (CRUD)', blazor, [...pages, 'Data/ShopBlazorContext.cs'], 'Shop.Blazor.Data', 420);
                rec(ctx, 'none left where the generator writes (Components/Pages/MoviePages)', !existsSync(join(blazor, 'Components/Pages/MoviePages')));
                rec(ctx, "the project's own NotFound.razor is kept", await w.until(() => read(join(blazor, 'Components/Pages/NotFound.razor')) === NOT_FOUND, 30), read(join(blazor, 'Components/Pages/NotFound.razor')));
                await w.expectProgram("Program.cs registers the DbContext factory and QuickGrid's adapter", blazor, [/AddDbContextFactory<ShopBlazorContext>/, /AddQuickGridEntityFrameworkAdapter\(\)/]);
                rec(ctx, '(it was changed by the generator, not left as it was)', read(join(blazor, 'Program.cs')) !== program);
                rec(ctx, 'Index.razor opens', await w.until(async () => (await ctx.L.editorTabs(ctx.win)).includes('Index.razor'), 30), JSON.stringify(await ctx.L.editorTabs(ctx.win)));
            }, ['the template starts on CRUD', 'no DbContext in the project: a new one, named as Visual Studio names it',
                "asks for the packages, QuickGrid's Entity Framework adapter and the database developer page among them", WRITTEN, IN_NAMESPACE,
                'none left where the generator writes (Components/Pages/MoviePages)', "the project's own NotFound.razor is kept",
                "Program.cs registers the DbContext factory and QuickGrid's adapter", '(it was changed by the generator, not left as it was)', 'Index.razor opens']),

        step(9, 'No generated file has MyApp.Namespace; Shop.Web and Shop.Blazor build', 600,
            { do: 'Look for MyApp.Namespace; build Shop.Web and Shop.Blazor.', expect: 'None; both build.' },
            async ctx => {
                const web = ctx.at('Shop.Web');
                const blazor = ctx.at('Shop.Blazor');
                const placeholder = [...sources(web), ...sources(blazor)].filter(file => /MyApp\.Namespace/.test(read(file))).map(file => relative(ctx.at(''), file));
                rec(ctx, 'no generated file has MyApp.Namespace', placeholder.length === 0, placeholder.join(', '));
                for (const project of ['Shop.Web/Shop.Web.csproj', 'Shop.Blazor/Shop.Blazor.csproj']) {
                    const build = await sh(ctx, `dotnet build ${project} 2>&1`);
                    rec(ctx, 'dotnet build of ${project} succeeds with every generated file', /Build succeeded/.test(build) && /\b0 Error\(s\)/.test(build), `${project}: ${build.slice(-1500)}`);
                }
            }, ['no generated file has MyApp.Namespace', 'dotnet build of ${project} succeeds with every generated file']),
    ],
};
