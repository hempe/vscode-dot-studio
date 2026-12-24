// docs/scaffolding.md, the scaffolders of 1.7 (Razor View, API with read/write endpoints, Razor Component), on a copy of
// src/__fixtures__/entity-framework with MVC registered in Shop.Web and a Blazor Web App Shop.Blazor added (models, no Entity Framework yet), with a
// throwaway HOME (the tool goes into the copy's tool manifest). Each scaffolder runs through the wizard:
// - the list depends on the project: Shop.Web (MVC, not Blazor) has Razor View and the minimal API endpoints but no Razor Component; Shop.Blazor
//   has Razor Component and the endpoints but no Razor View
// - API with read/write endpoints into Endpoints: the tool question, the packages question with Microsoft.AspNetCore.OpenApi, the class with the
//   folder's namespace, app.MapProductEndpoints() and AddOpenApi() in Program.cs, the class opens
// - API with read/write endpoints, using Entity Framework on the PROJECT node: EF Tools asked for, the class with the root namespace, mapped
// - Razor View - Empty and Razor View (List of Product) into Views/Products, no question
// - Razor Component into Components/Widgets: no tool, no packages, no question
// - Razor Components using Entity Framework (CRUD) into Components/Admin with a new DbContext (SQLite): QuickGrid's packages asked for, the five
//   components in Components/Admin/MoviePages (none left in Components/Pages), the custom NotFound.razor kept, Program.cs registers the factory
// - no MyApp.Namespace; `dotnet build` of Shop.Web and Shop.Blazor succeeds
// Needs the .NET 10 SDK; restores from nuget.org.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { prepareFixture, launch, openSolutionExplorer, expandPath, contextMenu, findFrame, modal, editorTabs, isolateHome, sh, settle, part, check, appFramework, appFrameworkMajor } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();
// The packages follow the project's framework major (11.x on net11.0); the code generation package takes the newest major up to it
// (no stable 11 on 2026-12-24: 10.x)
const codeGenerationDesign = new RegExp(String.raw`Microsoft\.VisualStudio\.Web\.CodeGeneration\.Design (\d+)\.\d+\.\d+`);

const NOT_FOUND = '@page "/not-found"\n\n<h1>Our own not-found page</h1>\n';
const ws = prepareFixture('entity-framework', {}, {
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
    'Shop.Blazor/Shop.Blazor.csproj': `<Project Sdk="Microsoft.NET.Sdk.Web">

  <PropertyGroup>
    <TargetFramework>${tfm}</TargetFramework>
    <Nullable>enable</Nullable>
    <ImplicitUsings>enable</ImplicitUsings>
  </PropertyGroup>

</Project>
`,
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
});
isolateHome(ws);
process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
process.env.DOTNET_NOLOGO = '1';
const restore = await sh(ws, 'dotnet restore Shop.slnx 2>&1');
check('the fixture restores', /Restored|up-to-date/.test(restore) && !/error/i.test(restore), restore.slice(-800));

const web = join(ws.folder, 'Shop.Web');
const blazor = join(ws.folder, 'Shop.Blazor');
const read = file => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const namespaceOf = file => /^\s*namespace\s+([\w.]+)/m.exec(read(file))?.[1];
const sources = dir => readdirSync(dir).flatMap(entry => {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) return ['bin', 'obj', 'wwwroot'].includes(entry) ? [] : sources(full);
    return /\.(cs|cshtml|razor)$/.test(entry) ? [full] : [];
});
const results = [];

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    await expandPath(win, tree, ['Shop', 'Shop.Web', 'Views', 'Products']);
    await expandPath(win, tree, ['Shop', 'Shop.Web', 'Endpoints']);
    await expandPath(win, tree, ['Shop', 'Shop.Blazor', 'Components', 'Admin']);
    await expandPath(win, tree, ['Shop', 'Shop.Blazor', 'Components', 'Widgets']);
    await settle(win, tree);

    const openWizard = async row => {
        await contextMenu(win, tree, row, ['Add', 'New Scaffolded Item...']);
        return findFrame(win, /Add New Scaffolded Item/, 60);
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
    /**
     * The files exist (relative to the project folder `root`), each with content (Windows writes a file empty first: wait for it), the C# ones
     * with the namespace; then the wizard tab is gone and the tree settled
     */
    const expectFiles = async (scaffolder, root, files, namespace, seconds = 300) => {
        const written = await until(() => files.every(f => read(join(root, f)).trim().length > 0), seconds);
        await until(() => files.filter(f => f.endsWith('.cs')).every(f => namespaceOf(join(root, f))), 30);
        const namespaces = files.filter(f => f.endsWith('.cs')).map(f => [f, namespaceOf(join(root, f))]);
        const right = namespaces.every(([, ns]) => ns === namespace);
        check(`${scaffolder}: ${files.join(', ')} written`, written, files.map(f => `${f}: ${existsSync(join(root, f))}`).join('; '));
        if (namespaces.length) check(`${scaffolder}: namespace ${namespace}`, written && right, JSON.stringify(namespaces));
        results.push({ scaffolder, files: files.join(', '), namespace: namespaces.map(([, ns]) => ns).join(', ') || '-', ok: written && right });
        await until(async () => !(await editorTabs(win)).some(tab => /Scaffolded/.test(tab)), 60);
        await settle(win, tree);
    };
    /** Program.cs of a project gets to contain every pattern (the generator writes it after the class) */
    const expectProgram = async (label, root, patterns) => {
        const ok = await until(() => patterns.every(p => p.test(read(join(root, 'Program.cs')))), 30);
        check(label, ok, read(join(root, 'Program.cs')));
    };
    const noQuestion = async scaffolder => {
        const asked = await modal(win, 3);
        if (asked) check(`${scaffolder}: no question`, false, asked.text);
    };

    await part('which scaffolders a project gets', async () => {
        let wiz = await openWizard('Shop.Web');
        const webList = await scaffolderNames(wiz);
        check('Shop.Web (MVC) has Razor View - Empty, Razor View and both API with read/write endpoints',
            ['Razor View - Empty', 'Razor View', 'API with read/write endpoints', 'API with read/write endpoints, using Entity Framework'].every(n => webList.includes(n)), JSON.stringify(webList));
        check('but no Razor Component (not a Blazor project)', !webList.some(n => /Razor Component/.test(n)), JSON.stringify(webList));
        await wiz.getByRole('button', { name: 'Cancel', exact: true }).click();
        await until(async () => !(await editorTabs(win)).some(tab => /Scaffolded/.test(tab)), 30);
        wiz = await openWizard('Shop.Blazor');
        const blazorList = await scaffolderNames(wiz);
        check('Shop.Blazor has Razor Component and Razor Components using Entity Framework (CRUD) and the endpoints',
            ['Razor Component', 'Razor Components using Entity Framework (CRUD)', 'API with read/write endpoints'].every(n => blazorList.includes(n)), JSON.stringify(blazorList));
        check('but no Razor View (no MVC)', !blazorList.some(n => /Razor View/.test(n)), JSON.stringify(blazorList));
        await wiz.getByRole('button', { name: 'Cancel', exact: true }).click();
        await until(async () => !(await editorTabs(win)).some(tab => /Scaffolded/.test(tab)), 30);
    });

    await part('api with read/write endpoints', async () => {
        const wiz = await openScaffolder('Endpoints', 'API with read/write endpoints');
        await pick(wiz, '#model', 'Product (Shop.Web)');
        check('the endpoint class follows the model', await wiz.locator('#name').inputValue() === 'ProductEndpoints', await wiz.locator('#name').inputValue());
        check('Enable OpenAPI is on', await wiz.locator('#openapi').isChecked());
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        const tool = await modal(win, 60);
        check('the generator is missing: install it for the repository or globally', !!tool && /dotnet-aspnet-codegenerator/.test(tool.text)
            && ['Install for this Repository', 'Install Globally'].every(b => tool.buttons.includes(b)), JSON.stringify(tool));
        await tool?.press('Install for this Repository');
        const packages = await modal(win, 240);
        check(`then asks before adding the packages: the code generation package and Microsoft.AspNetCore.OpenApi of .NET ${appFrameworkMajor()}`, !!packages
            && codeGenerationDesign.test(packages.text) && new RegExp(String.raw`Microsoft\.AspNetCore\.OpenApi ${appFrameworkMajor()}\.\d+\.\d+`).test(packages.text)
            && !/EntityFrameworkCore/.test(packages.text), packages?.text);
        await packages?.press('Add Packages');
        await expectFiles('API with read/write endpoints', web, ['Endpoints/ProductEndpoints.cs'], 'Shop.Web.Endpoints', 420);
        await expectProgram('Program.cs maps the endpoints and registers OpenAPI', web, [/app\.MapProductEndpoints\(\);/, /using Shop\.Web\.Endpoints;/, /AddOpenApi\(\)/]);
        check('the endpoints class opens', await until(async () => (await editorTabs(win)).includes('ProductEndpoints.cs'), 30), JSON.stringify(await editorTabs(win)));
    });

    await part('api with read/write endpoints, using ef, on the project', async () => {
        const wiz = await openScaffolder('Shop.Web', 'API with read/write endpoints, using Entity Framework');
        await pick(wiz, '#model', 'AuditEntry (Shop.Web)');
        await pick(wiz, '#context', 'AuditContext (Shop.Web)');
        await wiz.locator('#openapi').uncheck();
        check('the endpoint class follows the model', await wiz.locator('#name').inputValue() === 'AuditEntryEndpoints', await wiz.locator('#name').inputValue());
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        const packages = await modal(win, 120);
        check('asks for EF Tools in the project\'s EF Core version, not for OpenAPI again', !!packages && /Microsoft\.EntityFrameworkCore\.Tools 10\.0\.16/.test(packages.text)
            && !/OpenApi|CodeGeneration/.test(packages.text), packages?.text);
        await packages?.press('Add Packages');
        await expectFiles('API with read/write endpoints, using Entity Framework', web, ['AuditEntryEndpoints.cs'], 'Shop.Web', 420);
        await expectProgram('Program.cs maps them too', web, [/app\.MapAuditEntryEndpoints\(\);/, /app\.MapProductEndpoints\(\);/]);
        check('they read the DbContext', /AuditContext db/.test(read(join(web, 'AuditEntryEndpoints.cs'))), read(join(web, 'AuditEntryEndpoints.cs')).slice(0, 600));
    });

    await part('razor view - empty', async () => {
        const program = read(join(web, 'Program.cs'));
        const wiz = await openScaffolder('Products', 'Razor View - Empty');
        await wiz.locator('#name').fill('About');
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        await noQuestion('Razor View - Empty');
        await expectFiles('Razor View - Empty', web, ['Views/Products/About.cshtml']);
        check('a view with its title', /ViewData\["Title"\] = "About"/.test(read(join(web, 'Views/Products/About.cshtml'))), read(join(web, 'Views/Products/About.cshtml')));
        check('Program.cs is not changed for a view', read(join(web, 'Program.cs')) === program);
    });

    await part('razor view', async () => {
        const wiz = await openScaffolder('Products', 'Razor View');
        await pick(wiz, '#template', 'List');
        await pick(wiz, '#model', 'Product (Shop.Web)');
        check('the view name follows the template (List: Index)', await wiz.locator('#name').inputValue() === 'Index', await wiz.locator('#name').inputValue());
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        await noQuestion('Razor View');
        await expectFiles('Razor View', web, ['Views/Products/Index.cshtml']);
        check('a list of the model', await until(() => /@model IEnumerable<Shop\.Web\.Product>/.test(read(join(web, 'Views/Products/Index.cshtml'))), 30),
            read(join(web, 'Views/Products/Index.cshtml')).slice(0, 300));
        check('Index.cshtml opens', await until(async () => (await editorTabs(win)).includes('Index.cshtml'), 30), JSON.stringify(await editorTabs(win)));
    });

    await part('razor component', async () => {
        const wiz = await openScaffolder('Widgets', 'Razor Component');
        await wiz.locator('#name').fill('banner');
        check('a lowercase name is refused', /uppercase/.test(await wiz.locator('body').innerText()) && await wiz.getByRole('button', { name: 'Add', exact: true }).isDisabled());
        await wiz.locator('#name').fill('Banner');
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        await noQuestion('Razor Component');
        await expectFiles('Razor Component', blazor, ['Components/Widgets/Banner.razor']);
        check('Banner.razor opens', await until(async () => (await editorTabs(win)).includes('Banner.razor'), 30), JSON.stringify(await editorTabs(win)));
    });

    await part('razor components using ef', async () => {
        const program = read(join(blazor, 'Program.cs'));
        const wiz = await openScaffolder('Admin', 'Razor Components using Entity Framework (CRUD)');
        check('the template starts on CRUD', /CRUD/.test(await wiz.locator('#template').innerText()), await wiz.locator('#template').innerText());
        await pick(wiz, '#model', 'Movie (Shop.Blazor.Models)');
        check('no DbContext in the project: a new one, named as Visual Studio names it',
            await wiz.locator('#new-context').inputValue() === 'Shop.Blazor.Data.ShopBlazorContext', await wiz.locator('#new-context').inputValue().catch(() => ''));
        await pick(wiz, '#provider', 'SQLite');
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        const packages = await modal(win, 120);
        check('asks for the packages, QuickGrid\'s Entity Framework adapter and the database developer page among them', !!packages
            && codeGenerationDesign.test(packages.text) && ['Microsoft.EntityFrameworkCore.Tools', 'Microsoft.EntityFrameworkCore.Sqlite',
                'Microsoft.AspNetCore.Components.QuickGrid.EntityFrameworkAdapter', 'Microsoft.AspNetCore.Diagnostics.EntityFrameworkCore'].every(id => new RegExp(`${id.replace(/\./g, '\\.')} ${appFrameworkMajor()}\\.`).test(packages.text)),
        packages?.text);
        await packages?.press('Add Packages');
        const pages = ['Create', 'Delete', 'Details', 'Edit', 'Index'].map(p => `Components/Admin/MoviePages/${p}.razor`);
        await expectFiles('Razor Components using Entity Framework (CRUD)', blazor, [...pages, 'Data/ShopBlazorContext.cs'], 'Shop.Blazor.Data', 420);
        check('none left where the generator writes (Components/Pages/MoviePages)', !existsSync(join(blazor, 'Components/Pages/MoviePages')));
        check('the project\'s own NotFound.razor is kept', await until(() => read(join(blazor, 'Components/Pages/NotFound.razor')) === NOT_FOUND, 30), read(join(blazor, 'Components/Pages/NotFound.razor')));
        await expectProgram('Program.cs registers the DbContext factory and QuickGrid\'s adapter', blazor, [/AddDbContextFactory<ShopBlazorContext>/, /AddQuickGridEntityFrameworkAdapter\(\)/]);
        check('(it was changed by the generator, not left as it was)', read(join(blazor, 'Program.cs')) !== program);
        check('Index.razor opens', await until(async () => (await editorTabs(win)).includes('Index.razor'), 30), JSON.stringify(await editorTabs(win)));
    });

    await part('no placeholder namespace', async () => {
        const placeholder = [...sources(web), ...sources(blazor)].filter(file => /MyApp\.Namespace/.test(read(file))).map(file => relative(ws.folder, file));
        check('no generated file has MyApp.Namespace', placeholder.length === 0, placeholder.join(', '));
    });

    await part('build', async () => {
        for (const project of ['Shop.Web/Shop.Web.csproj', 'Shop.Blazor/Shop.Blazor.csproj']) {
            const build = await sh(ws, `dotnet build ${project} 2>&1`);
            check(`dotnet build of ${project} succeeds with every generated file`, /Build succeeded/.test(build) && /\b0 Error\(s\)/.test(build), build.slice(-1500));
        }
    });
} finally {
    console.log('\nScaffolder | Files | Namespace | OK');
    for (const r of results) console.log(`${r.scaffolder} | ${r.files} | ${r.namespace} | ${r.ok ? 'yes' : 'NO'}`);
    await app.close();
}
