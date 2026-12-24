// docs/entity-framework.md, a data-access library as the solution's startup project (#135), on a copy of src/__fixtures__/entity-framework:
// Shop.Data (the library with InventoryContext) gets Microsoft.EntityFrameworkCore.Design and an IDesignTimeDbContextFactory that points
// the context at factory.db in its folder; dotnet-ef 10 is restored from a tool manifest before the start (check-entity-framework.mjs
// covers the install question).
// - Set as Startup Project on Shop.Data (a class library: Visual Studio lets any project be it)
// - Add Migration... on Shop.Data: the form starts with Shop.Data as its startup project, the command line has no --startup-project
//   (dotnet ef starts the library itself), Run adds the migration to Shop.Data
// - Update Database... on Shop.Data: Run creates factory.db (the factory's database: the library supplied the startup) with the migration
// - Add Migration... on Shop.Web: the command line passes the library as --startup-project (the solution's startup project, as Visual
//   Studio's Package Manager Console); Cancel
// Needs the .NET 10 SDK; restores from nuget.org.
import { existsSync, readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, contextMenu, findFrame, terminalText, sh, settle, part, check, waitForFileContent,
} from './lib.mjs';
import { checkEventually } from './expect.mjs';

const ws = prepareFixture('entity-framework');
process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
process.env.DOTNET_NOLOGO = '1';
const data = join(ws.folder, 'Shop.Data');
const dataProject = join(data, 'Shop.Data.csproj');
const factoryDb = join(data, 'factory.db');
writeFileSync(dataProject, readFileSync(dataProject, 'utf8').replace('</ItemGroup>',
    '  <PackageReference Include="Microsoft.EntityFrameworkCore.Design" Version="10.0.16">\n      <PrivateAssets>all</PrivateAssets>\n    </PackageReference>\n  </ItemGroup>'));
writeFileSync(join(data, 'InventoryContext.cs'), readFileSync(join(data, 'InventoryContext.cs'), 'utf8').replace('public DbSet<StockItem>',
    'public InventoryContext() { }\n\n    public InventoryContext(DbContextOptions<InventoryContext> options) : base(options) { }\n\n    public DbSet<StockItem>'));
writeFileSync(join(data, 'InventoryContextFactory.cs'), `using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace Shop.Data;

/// <summary>What the tools use when Shop.Data is the startup project: its own database</summary>
public class InventoryContextFactory : IDesignTimeDbContextFactory<InventoryContext>
{
    public InventoryContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<InventoryContext>().UseSqlite(${JSON.stringify(`Data Source=${factoryDb}`)}).Options);
}
`);
mkdirSync(join(ws.folder, '.config'), { recursive: true });
writeFileSync(join(ws.folder, '.config', 'dotnet-tools.json'), JSON.stringify({ version: 1, isRoot: true, tools: { 'dotnet-ef': { version: '10.0.16', commands: ['dotnet-ef'], rollForward: false } } }, null, 2));
const restore = await sh(ws, 'dotnet tool restore 2>&1 && dotnet restore Shop.slnx 2>&1');
check('the fixture and dotnet-ef restore', /Restored|up-to-date/.test(restore) && !/error/i.test(restore), restore.slice(-800));

const migrations = project => { const dir = join(ws.folder, project, 'Migrations'); return existsSync(dir) ? readdirSync(dir) : []; };

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    const openForm = async (project, item, title) => {
        await contextMenu(win, tree, project, ['Entity Framework', item]);
        const form = await findFrame(win, new RegExp(`${title}: ${project.replace(/\./g, '\\.')}`), 60);
        check(`(the form ${title}: ${project} opens)`, !!form);
        return form;
    };
    const formText = form => form.locator('body').innerText({ timeout: 2000 }).catch(() => '');
    const contextsListed = async (form, seconds = 240) => until(async () => !/Looking for DbContexts/.test(await formText(form)) && /DbContext/.test(await formText(form)), seconds);
    const commandLine = form => form.locator('#command-line').innerText({ timeout: 2000 }).catch(() => '');
    const selected = (form, id) => form.locator(`#${id}`).innerText({ timeout: 2000 }).catch(() => '');
    const runButton = form => form.getByRole('button', { name: 'Run', exact: true });
    const closed = async (title, seconds = 60) => until(async () => !(await findFrame(win, new RegExp(title), 1)), seconds);
    const taskEnded = async () => /Terminal will be reused|press any key to close/i.test(await terminalText(win));

    await expandPath(win, tree, ['Shop']);
    await settle(win, tree);

    await part('Set as Startup Project on the library', async () => {
        await contextMenu(win, tree, 'Shop.Data', ['Set as Startup Project']);
        const launchJson = join(ws.folder, '.vscode', 'launch.json');
        check('the Startup configuration names Shop.Data', (await waitForFileContent(launchJson, /Shop\.Data/)).ok,
            existsSync(launchJson) ? readFileSync(launchJson, 'utf8') : '(no launch.json)');
    });

    await part('Add Migration on the startup library', async () => {
        const form = await openForm('Shop.Data', 'Add Migration...', 'Add Migration');
        await contextsListed(form);
        check('the form starts with Shop.Data as startup project', /Shop\.Data/.test(await selected(form, 'startupProject')), await selected(form, 'startupProject'));
        check('the DbContext of the library is listed', /Shop\.Data\.InventoryContext/.test(await formText(form)), await formText(form));
        await form.locator('#name').fill('Stock');
        await checkEventually('the command line has no --startup-project (dotnet ef starts the library itself)', () => commandLine(form),
            text => /ef migrations add Stock --project \S*Shop\.Data\.csproj/.test(text) && !/--startup-project/.test(text), { timeout: 15000 });
        await runButton(form).click();
        check('Run closes the form (no "cannot start")', await closed('Add Migration: Shop\\.Data', 120), await formText(form));
        check('the migration files appear in Shop.Data', await until(() => migrations('Shop.Data').some(f => /^\d+_Stock\.cs$/.test(f)), 240), JSON.stringify(migrations('Shop.Data')));
        await until(taskEnded, 60);
    });

    await part('Update Database on the startup library', async () => {
        const form = await openForm('Shop.Data', 'Update Database...', 'Update Database');
        await contextsListed(form);
        check('the form keeps Shop.Data as startup project', /Shop\.Data/.test(await selected(form, 'startupProject')), await selected(form, 'startupProject'));
        await runButton(form).click();
        check('Run creates the database of the design-time factory (factory.db)', await until(() => existsSync(factoryDb), 240), readdirSync(data).join(', '));
        await until(taskEnded, 60);
        const list = await sh(ws, `cd Shop.Data && dotnet ef migrations list --no-build --project "${dataProject}" 2>&1`);
        check('with the migration applied (dotnet ef migrations list)', /_Stock\b/.test(list) && !/\(Pending\)/.test(list), list.slice(-800));
    });

    await part('a web project gets the library as --startup-project', async () => {
        const form = await openForm('Shop.Web', 'Add Migration...', 'Add Migration');
        await contextsListed(form);
        check('the form starts with Shop.Data as startup project', /Shop\.Data/.test(await selected(form, 'startupProject')), await selected(form, 'startupProject'));
        await form.locator('#name').fill('Anything');
        await checkEventually('the command line passes the library as --startup-project', () => commandLine(form),
            text => /--project \S*Shop\.Web\.csproj --startup-project \S*Shop\.Data\.csproj/.test(text), { timeout: 15000 });
        await form.getByRole('button', { name: 'Cancel', exact: true }).click();
        check('Cancel closes the form', await closed('Add Migration: Shop\\.Web', 15));
        check('no migration in Shop.Web', migrations('Shop.Web').length === 0, JSON.stringify(migrations('Shop.Web')));
    });
} finally {
    await app.close();
}
