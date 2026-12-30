// docs/entity-framework.md, "Which projects get the menu" (#206): Entity Framework that comes in through another package, on a copy of
// src/__fixtures__/entity-framework-transitive with a throwaway HOME. The check packs the company's packages (company/) into the
// workspace's local feed (feed/, the source of its NuGet.Config): Company.Business 2.1.0 -> Company.Dal 2.1.0 -> EntityFramework 6.5.1,
// and Company.Data 1.0.0 -> Microsoft.EntityFrameworkCore.SqlServer 10.0.16. Neither project references Entity Framework itself:
// - Shop.Dal (SDK-style net48, Company.Business, the migration Initial and Migrations/Configuration.cs already there,
//   EmbeddedResourceUseDependentUponConvention already set, the connection string in App.config): the EF6 commands
// - Shop.Data (net10.0, Company.Data): the EF Core commands; Add Migration's question about dotnet-ef names EF Core 10, the version the
//   restore resolved (the project has no version of its own)
// - against SQL Server (lib-db-servers.mjs: a throwaway Docker container on Linux, LocalDB on Windows; without one these parts say
//   SKIP): Update Database... applies Initial (__MigrationHistory read on the server), then with a new entity Add Migration... AddPosts
//   writes its three files with the Posts table (ef6.exe on Windows, elsewhere the package's ef6.dll on .NET against the net48 build)
// - Shop.Dal.csproj is unchanged at the end: the convention was there, nothing was added
// Restores EntityFramework and EF Core from nuget.org.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, contextMenu, menuLabels, findFrame, modal, terminalText, isolateHome, sh, settle, part, check,
} from './lib.mjs';
import { sqlServer } from './lib-db-servers.mjs';

const server = await sqlServer();
const database = `shopdal_${process.pid}`;
if (server.skip) console.log(`(no database server: ${server.skip}; the Update Database and Add Migration parts SKIP)`);
else console.log(`(${server.label}: ${server.where}, database ${database})`);

const ws = prepareFixture('entity-framework-transitive');
isolateHome(ws);
process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
process.env.DOTNET_NOLOGO = '1';

const feed = join(ws.folder, 'feed');
mkdirSync(feed, { recursive: true });
for (const pkg of ['Company.Dal', 'Company.Business', 'Company.Data']) {
    const out = await sh(ws, `dotnet pack company/${pkg}/${pkg}.csproj -c Release --disable-build-servers -nologo -v q -o feed 2>&1`);
    check(`(the company package ${pkg} packs)`, readdirSync(feed).some(f => f.startsWith(`${pkg}.`) && f.endsWith('.nupkg')), out.slice(-800));
}
if (!server.skip) {
    const appConfig = join(ws.folder, 'Shop.Dal', 'App.config');
    writeFileSync(appConfig, readFileSync(appConfig, 'utf8').replace(/connectionString="[^"]*"/, `connectionString="${server.connection(database).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"`));
}
const restore = await sh(ws, 'dotnet restore Transitive.slnx 2>&1');
check('the fixture restores (EntityFramework and EF Core through the company packages)', /Restored|up-to-date/.test(restore) && !/\berror\b/i.test(restore), restore.slice(-800));

const csproj = join(ws.folder, 'Shop.Dal', 'Shop.Dal.csproj');
const projectText = readFileSync(csproj, 'utf8');
check('(Shop.Dal references no Entity Framework itself)', !/Include="(EntityFramework|Microsoft\.EntityFrameworkCore[^"]*)"/.test(projectText) && !/Include="(EntityFramework|Microsoft\.EntityFrameworkCore[^"]*)"/.test(readFileSync(join(ws.folder, 'Shop.Data', 'Shop.Data.csproj'), 'utf8')));
const migrationsDir = join(ws.folder, 'Shop.Dal', 'Migrations');
const migrations = () => existsSync(migrationsDir) ? readdirSync(migrationsDir) : [];

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    // By the clock (a query of a database that is not there yet takes seconds on LocalDB)
    const until = async (fn, seconds = 30) => { const end = Date.now() + seconds * 1000; while (Date.now() < end) { if (await fn()) return true; await win.waitForTimeout(500); } return !!await fn(); };
    const formText = form => form.locator('body').innerText({ timeout: 2000 }).catch(() => '');
    const commandLine = form => form.locator('#command-line').innerText({ timeout: 2000 }).catch(() => '');
    const closed = async (title, seconds = 60) => until(async () => !(await findFrame(win, new RegExp(title), 1)), seconds);
    const taskEnded = async () => /Terminal will be reused|press any key to close/i.test(await terminalText(win));
    const openForm = async (project, item, title) => {
        await contextMenu(win, tree, project, ['Entity Framework', item]);
        const form = await findFrame(win, new RegExp(`${title}: ${project.replace(/\./g, '\\.')}`), 60);
        check(`(the form ${title}: ${project} opens)`, !!form);
        return form;
    };

    await expandPath(win, tree, ['Transitive']);
    await settle(win, tree);

    await part('menus', async () => {
        const dal = await menuLabels(win, tree, 'Shop.Dal', 'Entity Framework');
        check('Shop.Dal (EntityFramework through Company.Business) has the EF6 commands', ['Add Migration...', 'List Migrations...', 'Update Database...', 'Generate SQL Script...', 'Enable Migrations...'].every(l => dal.includes(l)), JSON.stringify(dal));
        check('and not the EF Core only ones', !['Remove Last Migration...', 'Bundle Migrations...', 'Optimize DbContext...'].some(l => dal.includes(l)), JSON.stringify(dal));
        const data = await menuLabels(win, tree, 'Shop.Data', 'Entity Framework');
        check('Shop.Data (EF Core through Company.Data) has the EF Core commands', ['Add Migration...', 'Remove Last Migration...', 'Update Database...', 'Optimize DbContext...'].every(l => data.includes(l)), JSON.stringify(data));
        check('and not Enable Migrations (EF6 only)', !data.includes('Enable Migrations...'), JSON.stringify(data));
    });

    await part('EF Core version from the restore', async () => {
        const form = await openForm('Shop.Data', 'Add Migration...', 'Add Migration');
        // Looking for its DbContexts needs dotnet-ef: none in this HOME, so the question to install the one of the project's EF Core
        // major (or, with one of another major on the PATH, the note to update it), which the restore resolved through Company.Data
        const question = await modal(win, 60);
        check('the question about dotnet-ef names the EF Core 10 that the restore resolved', !!question && /dotnet-ef/.test(question.text) && /EF Core 10\b/.test(question.text), question?.text ?? '(no question)');
        await question?.press(/Not Now/.test(question.text) ? 'Not Now' : 'Cancel');
        const extra = await modal(win, 5);
        if (extra) await extra.press('Cancel');
        await form?.getByRole('button', { name: 'Cancel', exact: true }).click().catch(() => undefined);
        await closed('Add Migration: Shop\\.Data', 30);
    });

    if (server.skip) {
        console.log(`SKIP  Update Database and Add Migration on Shop.Dal: ${server.skip}`);
    } else {
        await part('update database: the existing migration', async () => {
            const update = await openForm('Shop.Dal', 'Update Database...', 'Update Database');
            check('the command line of the package\'s ef6 (found through the restored packages)', await until(async () => /ef6\.(dll|exe)'? database update/.test(await commandLine(update)), 300), await commandLine(update));
            await update.getByRole('button', { name: 'Run', exact: true }).click();
            check('Run closes the form', await closed('Update Database: Shop\\.Dal', 120));
            const history = () => server.query('SELECT MigrationId FROM dbo.__MigrationHistory', database);
            check('the database has the existing migration Initial applied (its .resx found: the convention is set)',
                await until(() => history().ok && JSON.stringify(history().rows) === JSON.stringify(['202612242222120_Initial']), 300), `${history().text.slice(0, 600)}\n${(await terminalText(win)).slice(-1500)}`);
            await until(taskEnded, 60);
        });

        await part('add migration', async () => {
            const context = join(ws.folder, 'Shop.Dal', 'ShopContext.cs');
            writeFileSync(context, readFileSync(context, 'utf8')
                .replace('    /// <summary>EF6', '    public class Post : Entity\n    {\n        public string Title { get; set; }\n    }\n\n    /// <summary>EF6')
                .replace('public DbSet<Blog> Blogs { get; set; }', 'public DbSet<Blog> Blogs { get; set; }\n\n        public DbSet<Post> Posts { get; set; }'));
            const add = await openForm('Shop.Dal', 'Add Migration...', 'Add Migration');
            check('the migrations configuration found', await until(async () => /Migrations configuration\s*Shop\.Dal\.Migrations\.Configuration/.test(await formText(add)), 60), await formText(add));
            await add.locator('#name').fill('AddPosts');
            await add.locator('#name').press('Enter');
            check('Enter runs it, the form closes', await closed('Add Migration: Shop\\.Dal', 120));
            const file = () => migrations().find(f => /^\d{15}_AddPosts\.cs$/.test(f));
            check('the migration\'s .cs, .Designer.cs and .resx', await until(() => ['.cs', '.Designer.cs', '.resx'].every(s => migrations().some(f => /^\d{15}_AddPosts/.test(f) && f.endsWith(`_AddPosts${s}`))), 240), JSON.stringify(migrations()));
            check('with the Posts table only (Initial is applied)', await until(() => {
                const text = file() ? readFileSync(join(migrationsDir, file()), 'utf8') : '';
                return /CreateTable\(\s*"dbo\.Posts"/.test(text) && !/"dbo\.Blogs"/.test(text);
            }, 30), file() ? readFileSync(join(migrationsDir, file()), 'utf8').slice(0, 800) : JSON.stringify(migrations()));
            await until(taskEnded, 60);
        });
    }

    await part('project file unchanged', async () => {
        check('Shop.Dal.csproj is unchanged (EmbeddedResourceUseDependentUponConvention was there: nothing added)', readFileSync(csproj, 'utf8') === projectText, readFileSync(csproj, 'utf8'));
    });
} finally {
    await app.close();
}
