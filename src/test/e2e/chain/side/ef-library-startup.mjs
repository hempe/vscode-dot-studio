// Side tour S-ef-library-startup: a data-access library as the solution's startup project (#135, docs/entity-framework.md), on a copy of
// src/__fixtures__/entity-framework: Shop.Data (the library with InventoryContext) gets Microsoft.EntityFrameworkCore.Design and an
// IDesignTimeDbContextFactory that points the context at factory.db in its folder; dotnet-ef 10 is restored from a tool manifest first
// (S-entity-framework has the install question). Lift and shift of check-ef-library-startup.mjs (migration package P10): one step per part
// of the check, each check(...) a `rec` of its label (helpers/p10.mjs).
//
// Fixtures -> how they enter the chain: `fixture:entity-framework` with the check's files; the factory, which names factory.db by its full
// path, is written by the first step. A folder of its own: the Entity Framework forms remember the startup project per solution in the
// workspace state (S-entity-framework leaves Shop.Web there). A HOME of its own (`ownHome`). Without the C# extension, as the check ran.
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { labels, pathWithoutDotnetEf, read, rec, sh, tools } from '../helpers/p10.mjs';

const ID = 'S-ef-library-startup';
const FORM_OPENS = '(the form ${title}: ${project} opens)';
const migrations = (ctx, project) => { const dir = ctx.at(project, 'Migrations'); return existsSync(dir) ? readdirSync(dir) : []; };
const openForm = (ctx, project, item, title) => tools(ctx).openForm(project, item, title, { label: FORM_OPENS });

const step = (n, title, budget, tour, run, list) => ({ id: `${ID}.${n}`, title, budget, tour: { doc: 'docs/entity-framework.md', ...tour }, run, expect: labels(list) });

export default {
    id: ID, title: 'Entity Framework: a library as the startup project', from: 'fixture:entity-framework',
    fixture: {
        files: {
            'Shop.Data/Shop.Data.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n\n  <ItemGroup>\n    <PackageReference Include="Microsoft.EntityFrameworkCore.Sqlite" Version="10.0.16" />\n  <PackageReference Include="Microsoft.EntityFrameworkCore.Design" Version="10.0.16">\n      <PrivateAssets>all</PrivateAssets>\n    </PackageReference>\n  </ItemGroup>\n\n</Project>\n',
            '.config/dotnet-tools.json': `${JSON.stringify({ version: 1, isRoot: true, tools: { 'dotnet-ef': { version: '10.0.16', commands: ['dotnet-ef'], rollForward: false } } }, null, 2)}\n`,
        },
    },
    leaves: 'Shop.Data is the startup project with its migration Stock applied to factory.db',
    launch: { ownHome: true, env: { PATH: pathWithoutDotnetEf() } },
    steps: [
        step(1, 'Shop.Data gets a design-time factory; dotnet-ef and the fixture restore', 600,
            { do: 'Add InventoryContextFactory.cs (factory.db) and InventoryContext\'s constructors to Shop.Data; run `dotnet tool restore` and `dotnet restore Shop.slnx`; expand **Shop**.', expect: 'dotnet-ef 10.0.16 and the projects restore.' },
            async ctx => {
                const data = ctx.at('Shop.Data');
                const contextFile = ctx.at('Shop.Data', 'InventoryContext.cs');
                writeFileSync(contextFile, read(contextFile).replace('public DbSet<StockItem>',
                    'public InventoryContext() { }\n\n    public InventoryContext(DbContextOptions<InventoryContext> options) : base(options) { }\n\n    public DbSet<StockItem>'));
                writeFileSync(ctx.at('Shop.Data', 'InventoryContextFactory.cs'), `using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

namespace Shop.Data;

/// <summary>What the tools use when Shop.Data is the startup project: its own database</summary>
public class InventoryContextFactory : IDesignTimeDbContextFactory<InventoryContext>
{
    public InventoryContext CreateDbContext(string[] args) =>
        new(new DbContextOptionsBuilder<InventoryContext>().UseSqlite(${JSON.stringify(`Data Source=${ctx.at('Shop.Data', 'factory.db')}`)}).Options);
}
`);
                const restore = `${await sh(ctx, 'dotnet tool restore 2>&1')}\n${await sh(ctx, 'dotnet restore Shop.slnx 2>&1')}`;
                rec(ctx, 'the fixture and dotnet-ef restore', /Restored|up-to-date/.test(restore) && !/error/i.test(restore), `${data}: ${restore.slice(-800)}`);
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Shop']);
                await ctx.L.settle(ctx.win, tree);
            }, ['the fixture and dotnet-ef restore']),

        step(2, 'Set as Startup Project on the library Shop.Data', 120,
            { do: 'Right-click **Shop.Data** > **Set as Startup Project**.', expect: 'The Startup configuration in .vscode/launch.json names Shop.Data.' },
            async ctx => {
                await ctx.L.contextMenu(ctx.win, await ctx.tree(), 'Shop.Data', ['Set as Startup Project']);
                const launchJson = ctx.at('.vscode', 'launch.json');
                rec(ctx, 'the Startup configuration names Shop.Data', (await ctx.L.waitForFileContent(launchJson, /Shop\.Data/)).ok, existsSync(launchJson) ? read(launchJson) : '(no launch.json)');
            }, ['the Startup configuration names Shop.Data']),

        step(3, 'Add Migration... on the startup library: no --startup-project; Run adds the migration to Shop.Data', 600,
            { do: 'Right-click **Shop.Data** > **Entity Framework** > **Add Migration...**; name Stock; **Run**.', expect: 'Shop.Data as startup project; `ef migrations add Stock --project ...Shop.Data.csproj` without --startup-project; the migration in Shop.Data.' },
            async ctx => {
                const t = tools(ctx);
                const form = await openForm(ctx, 'Shop.Data', 'Add Migration...', 'Add Migration');
                await t.contextsListed(form);
                rec(ctx, 'the form starts with Shop.Data as startup project', /Shop\.Data/.test(await t.selected(form, 'startupProject')), await t.selected(form, 'startupProject'));
                rec(ctx, 'the DbContext of the library is listed', /Shop\.Data\.InventoryContext/.test(await t.formText(form)), await t.formText(form));
                await form.locator('#name').fill('Stock');
                await t.eventually('the command line has no --startup-project (dotnet ef starts the library itself)', () => t.commandLine(form),
                    text => /ef migrations add Stock --project \S*Shop\.Data\.csproj/.test(text) && !/--startup-project/.test(text), { timeout: 15000 });
                await t.runButton(form).click();
                rec(ctx, 'Run closes the form (no "cannot start")', await t.closed('Add Migration: Shop\\.Data', 120), await t.formText(form));
                rec(ctx, 'the migration files appear in Shop.Data', await t.until(() => migrations(ctx, 'Shop.Data').some(f => /^\d+_Stock\.cs$/.test(f)), 240), JSON.stringify(migrations(ctx, 'Shop.Data')));
                await t.until(t.taskEnded, 60);
            }, [FORM_OPENS, 'the form starts with Shop.Data as startup project', 'the DbContext of the library is listed', 'the command line has no --startup-project (dotnet ef starts the library itself)',
                'Run closes the form (no "cannot start")', 'the migration files appear in Shop.Data']),

        step(4, 'Update Database... on the startup library: Run creates factory.db with the migration applied', 600,
            { do: 'Right-click **Shop.Data** > **Entity Framework** > **Update Database...**; **Run**.', expect: 'factory.db (the design-time factory\'s database) with Stock applied.' },
            async ctx => {
                const t = tools(ctx);
                const factoryDb = ctx.at('Shop.Data', 'factory.db');
                const form = await openForm(ctx, 'Shop.Data', 'Update Database...', 'Update Database');
                await t.contextsListed(form);
                rec(ctx, 'the form keeps Shop.Data as startup project', /Shop\.Data/.test(await t.selected(form, 'startupProject')), await t.selected(form, 'startupProject'));
                await t.runButton(form).click();
                rec(ctx, 'Run creates the database of the design-time factory (factory.db)', await t.until(() => existsSync(factoryDb), 240), readdirSync(ctx.at('Shop.Data')).join(', '));
                await t.until(t.taskEnded, 60);
                const list = await sh(ctx, `dotnet ef migrations list --no-build --project "${ctx.at('Shop.Data', 'Shop.Data.csproj')}" 2>&1`, { cwd: 'Shop.Data' });
                rec(ctx, 'with the migration applied (dotnet ef migrations list)', /_Stock\b/.test(list) && !/\(Pending\)/.test(list), list.slice(-800));
            }, [FORM_OPENS, 'the form keeps Shop.Data as startup project', 'Run creates the database of the design-time factory (factory.db)', 'with the migration applied (dotnet ef migrations list)']),

        step(5, 'Add Migration... on Shop.Web: the library is passed as --startup-project; Cancel', 300,
            { do: 'Right-click **Shop.Web** > **Entity Framework** > **Add Migration...**; name Anything; **Cancel**.', expect: '`--project ...Shop.Web.csproj --startup-project ...Shop.Data.csproj`; no migration in Shop.Web.' },
            async ctx => {
                const t = tools(ctx);
                const form = await openForm(ctx, 'Shop.Web', 'Add Migration...', 'Add Migration');
                await t.contextsListed(form);
                rec(ctx, 'the form starts with Shop.Data as startup project#2', /Shop\.Data/.test(await t.selected(form, 'startupProject')), await t.selected(form, 'startupProject'));
                await form.locator('#name').fill('Anything');
                await t.eventually('the command line passes the library as --startup-project', () => t.commandLine(form),
                    text => /--project \S*Shop\.Web\.csproj --startup-project \S*Shop\.Data\.csproj/.test(text), { timeout: 15000 });
                await form.getByRole('button', { name: 'Cancel', exact: true }).click();
                rec(ctx, 'Cancel closes the form', await t.closed('Add Migration: Shop\\.Web', 15));
                rec(ctx, 'no migration in Shop.Web', migrations(ctx, 'Shop.Web').length === 0, JSON.stringify(migrations(ctx, 'Shop.Web')));
            }, [FORM_OPENS, 'the form starts with Shop.Data as startup project#2', 'the command line passes the library as --startup-project', 'Cancel closes the form', 'no migration in Shop.Web']),
    ],
};
