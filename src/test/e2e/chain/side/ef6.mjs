// Side tour S-ef6: Entity Framework 6 on .NET (src/__fixtures__/entity-framework-6 in a folder Shop6: Shop.Ef6, an SDK-style net10.0 (retargeted to appFramework())
// project with the EntityFramework 6.5 package and a DbContext, and Shop.Both). Enable Migrations... opens its form: the DbContext found,
// the command line of the package's ef6. Its own folder (capture.sh opened it in the window for
// entity-framework-6-enable-migrations.png), so a side tour. A HOME of its own (`ownHome`): the packages come from nuget.org into the
// runs' shared packages folder below the temp folder, so the command line names no home folder.
// S-ef6.3-S-ef6.7 are the rest of check-ef6.mjs (migration package P10, lift and shift: each check(...) a `rec` of its label,
// helpers/p10.mjs): Run of Enable Migrations, the submenu, Add Migration, Generate SQL Script and the project with both Entity Frameworks.
// No database server: Enable Migrations, Add Migration and the script from (initial) do not connect.
import { existsSync, readdirSync } from 'node:fs';
import { frameWith, json, runIn, debugOutput } from '../steps-lib.mjs';
import { labels, read, rec, tools } from '../helpers/p10.mjs';

const FORM_OPENS = '(the form ${title}: ${name} opens)';
const migrationFiles = ctx => existsSync(ctx.at('Shop.Ef6', 'Migrations')) ? readdirSync(ctx.at('Shop.Ef6', 'Migrations')) : [];
const openForm = (ctx, name, item, title) => tools(ctx).openForm(name, item, title, { label: FORM_OPENS });
const ended = ctx => tools(ctx).until(tools(ctx).taskEnded, 60);

const body = frame => frame.locator('body').innerText({ timeout: 2000 }).then(t => t.replace(/\s+/g, ' '), () => '');
const commandLine = form => form.locator('#command-line').innerText({ timeout: 2000 }).catch(() => '');

export default {
    id: 'S-ef6', title: 'Entity Framework 6', from: 'entity-framework-6',
    leaves: 'Shop6 built, no migrations',
    launch: { csharp: true, ownHome: true },
    steps: [
        {
            id: 'S-ef6.1', title: 'Shop6 restores and builds (EntityFramework 6.5.1 from nuget.org)', budget: 420,
            tour: { do: 'Run `dotnet build Shop6.slnx`.', expect: 'Shop.Ef6 builds.', doc: 'docs/entity-framework.md#entity-framework-6' },
            run: async ctx => {
                await ctx.tree();
                ctx.state.build = await runIn(ctx, 'dotnet', ['build', 'Shop6.slnx', '-v', 'q', '-nologo'], { seconds: 400 });
            },
            expect: [{ id: 'S-ef6.1/builds', check: async ctx => ({ ok: ctx.state.build?.code === 0 && existsSync(ctx.at(debugOutput('Shop.Ef6', 'Shop.Ef6'))), detail: ctx.state.build?.out?.slice(-800) }) }],
        },
        {
            id: 'S-ef6.2', title: 'Entity Framework > Enable Migrations... on Shop.Ef6: the DbContext found, the command line of the package\'s ef6', budget: 240,
            tour: {
                do: 'Expand **Shop6**; right-click **Shop.Ef6** > **Entity Framework** > **Enable Migrations...**.',
                expect: 'The form finds Shop.Ef6.ShopContext; the command line runs `dotnet exec ... ef6.dll migrations enable` of the EntityFramework package.',
                doc: 'docs/entity-framework.md#entity-framework-6',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Shop6']);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Ef6', ['Entity Framework', 'Enable Migrations...']);
                const form = ctx.state.form = await frameWith(ctx, /Enable Migrations: Shop\.Ef6/, 60);
                if (!form) throw new Error('the Enable Migrations form did not open');
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await ctx.waitFor(async () => /Shop\.Ef6\.ShopContext/.test(await body(form)), 60);
                await ctx.waitFor(async () => /ef6\.dll'? migrations enable/.test(await commandLine(form)), 120);
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [
                { id: 'S-ef6.2/context-found', check: async ctx => ({ ok: /Shop\.Ef6\.ShopContext/.test(await body(ctx.state.form)), detail: (await body(ctx.state.form)).slice(0, 400) }) },
                {
                    id: 'S-ef6.2/ef6-command-line',
                    check: async ctx => {
                        const line = await commandLine(ctx.state.form);
                        return { ok: /dotnet exec --depsfile \S*Shop\.Ef6\.deps\.json.*entityframework[\\/]6\.5\.1[\\/]tools[\\/]net6\.0[\\/]any[\\/]ef6\.dll'? migrations enable .*--assembly \S*Shop\.Ef6\.dll/s.test(line), detail: json(line) };
                    },
                },
            ],
            capture: {
                file: 'docs/images/entity-framework-6-enable-migrations.png', box: { x: 0, y: 0, width: 1600, height: 690 }, panel: 'closed',
                shows: async ctx => [{ name: 'the command line', locator: ctx.state.form.locator('#command-line') }],
                // the work folder's random name is in the paths
                volatile: async ctx => [ctx.state.form.locator('#command-line')],
            },
        },
        {
            id: 'S-ef6.3', title: 'Enable Migrations... Run: the build, then ef6 writes Migrations/Configuration.cs for the DbContext', budget: 420,
            tour: { do: 'Click **Run** in the Enable Migrations form.', expect: 'The form closes; Migrations/Configuration.cs with DbMigrationsConfiguration<Shop.Ef6.ShopContext>.', doc: 'docs/entity-framework.md#entity-framework-6' },
            run: async ctx => {
                const t = tools(ctx);
                const form = ctx.state.form && await ctx.state.form.locator('body').count().catch(() => 0) ? ctx.state.form : await openForm(ctx, 'Shop.Ef6', 'Enable Migrations...', 'Enable Migrations');
                await ctx.waitFor(async () => /ef6\.dll'? migrations enable/.test(await commandLine(form)), 120);
                await t.runButton(form).click();
                rec(ctx, 'Run closes the form', await t.closed('Enable Migrations: Shop\\.Ef6', 120));
                const configuration = ctx.at('Shop.Ef6', 'Migrations', 'Configuration.cs');
                rec(ctx, 'the build, then ef6: Migrations/Configuration.cs appears', await t.until(() => existsSync(configuration), 240), json(migrationFiles(ctx)));
                rec(ctx, 'for the DbContext of the project', (await ctx.L.waitForFileContent(configuration, /DbMigrationsConfiguration<Shop\.Ef6\.ShopContext>/)).ok, read(configuration).slice(0, 600));
                await ended(ctx);
            },
            expect: labels(['Run closes the form', 'the build, then ef6: Migrations/Configuration.cs appears', 'for the DbContext of the project']),
        },
        {
            id: 'S-ef6.4', title: 'The Entity Framework submenu of Shop.Ef6: the EF6 commands with Enable Migrations..., not the EF Core only ones', budget: 90,
            tour: { do: 'Open **Shop.Ef6** > **Entity Framework**.', expect: 'Add Migration..., List Migrations..., Update Database..., Generate SQL Script..., Enable Migrations...; no Remove Last Migration..., Bundle Migrations..., Optimize DbContext..., Drop Database....', doc: 'docs/entity-framework.md#entity-framework-6' },
            run: async ctx => {
                const menu = await ctx.L.menuLabels(ctx.win, await ctx.tree(), 'Shop.Ef6', 'Entity Framework');
                rec(ctx, 'Shop.Ef6 has the EF6 commands, with Enable Migrations...', ['Add Migration...', 'List Migrations...', 'Update Database...', 'Generate SQL Script...', 'Enable Migrations...'].every(l => menu.includes(l)), json(menu));
                rec(ctx, 'and not the EF Core only ones', !['Remove Last Migration...', 'Bundle Migrations...', 'Optimize DbContext...', 'Drop Database...'].some(l => menu.includes(l)), json(menu));
            },
            expect: labels(['Shop.Ef6 has the EF6 commands, with Enable Migrations...', 'and not the EF Core only ones']),
        },
        {
            id: 'S-ef6.5', title: 'Add Migration... (EF6): the migrations configuration, EF6\'s options, a connection string with its provider; Enter adds Initial', budget: 420,
            tour: { do: 'Right-click **Shop.Ef6** > **Entity Framework** > **Add Migration...**; name Initial; press **Enter**.', expect: 'Shop.Ef6.Migrations.Configuration; Re-scaffold and Ignore model changes, no output folder; System.Data.SqlClient; the migration\'s .cs, .Designer.cs and .resx.', doc: 'docs/entity-framework.md#entity-framework-6' },
            run: async ctx => {
                const t = tools(ctx);
                const form = await openForm(ctx, 'Shop.Ef6', 'Add Migration...', 'Add Migration');
                await t.eventually('the migrations configuration found', () => t.formText(form), text => /Migrations configuration\s*Shop\.Ef6\.Migrations\.Configuration/.test(text), { timeout: 30000 });
                const text = await t.formText(form);
                rec(ctx, "EF6's options: Re-scaffold and Ignore model changes, no output folder or namespace", /Re-scaffold the migration/.test(text) && /Ignore model changes/.test(text) && await form.locator('#outputDir').count() === 0, text);
                rec(ctx, 'a connection string with its provider (System.Data.SqlClient to start with)', await form.locator('#connection').count() === 1 && await form.locator('#connectionProvider').inputValue() === 'System.Data.SqlClient');
                await form.locator('#name').fill('Initial');
                await t.eventually('the command line: ef6 migrations add Initial', () => commandLine(form), line => /ef6\.dll'? migrations add Initial --assembly/s.test(line), { timeout: 60000 });
                await form.locator('#name').press('Enter');
                rec(ctx, 'Enter runs it: the form closes', await t.closed('Add Migration: Shop\\.Ef6', 120));
                rec(ctx, "the migration's .cs, .Designer.cs and .resx appear", await t.until(() => ['_Initial.cs', '_Initial.Designer.cs', '_Initial.resx'].every(s => migrationFiles(ctx).some(f => /^\d{15}_/.test(f) && f.endsWith(s))), 240), json(migrationFiles(ctx)));
                await ended(ctx);
            },
            expect: labels([FORM_OPENS, 'the migrations configuration found', "EF6's options: Re-scaffold and Ignore model changes, no output folder or namespace",
                'a connection string with its provider (System.Data.SqlClient to start with)', 'the command line: ef6 migrations add Initial', 'Enter runs it: the form closes', "the migration's .cs, .Designer.cs and .resx appear"]),
        },
        {
            id: 'S-ef6.6', title: 'Generate SQL Script... (EF6): idempotent from (initial), To lists Initial; Run: an unsaved SQL editor with CREATE TABLE [dbo].[Blogs]', budget: 420,
            tour: { do: 'Right-click **Shop.Ef6** > **Entity Framework** > **Generate SQL Script...**; To **Initial**; **Run**.', expect: '"EF6 writes an idempotent script"; an untitled SQL editor with CREATE TABLE [dbo].[Blogs].', doc: 'docs/entity-framework.md#entity-framework-6' },
            run: async ctx => {
                const t = tools(ctx);
                const form = await openForm(ctx, 'Shop.Ef6', 'Generate SQL Script...', 'Generate SQL Script');
                rec(ctx, 'From (initial): EF6 writes an idempotent script', await t.until(async () => /EF6 writes an idempotent script/.test(await t.formText(form)), 30), await t.formText(form));
                await form.locator('#to').click();
                const options = await form.getByRole('option').allInnerTexts();
                rec(ctx, 'To lists the migration', options.includes('Initial'), json(options));
                await form.getByRole('option', { name: 'Initial', exact: true }).click();
                await t.runButton(form).click();
                const editor = ctx.win.locator('.editor-instance .view-lines').first();
                const editorText = () => editor.innerText().then(value => value.replace(/\u00a0/g, ' '), () => '');
                rec(ctx, 'an unsaved SQL editor with the CREATE TABLE of Blogs', await t.until(async () => /CREATE TABLE \[dbo\]\.\[Blogs\]/.test(await editorText()), 240), (await editorText()).slice(0, 600));
                await ctx.win.keyboard.press('Control+k');
                await ctx.win.keyboard.press('w');
                await (await ctx.L.modal(ctx.win, 3))?.press("Don't Save");
            },
            expect: labels([FORM_OPENS, 'From (initial): EF6 writes an idempotent script', 'To lists the migration', 'an unsaved SQL editor with the CREATE TABLE of Blogs']),
        },
        {
            id: 'S-ef6.7', title: 'Shop.Both (EF Core and EF6): the form asks which Entity Framework, EF Core first; EF6 switches the fields and the command line', budget: 300,
            tour: { do: 'Right-click **Shop.Both** > **Entity Framework** > **Add Migration...**; **Cancel** the dotnet-ef question; name Initial; pick **Entity Framework 6 (ef6)**; **Cancel**.', expect: '`dotnet ef migrations add Initial` with EF Core; with EF6 its fields and `... ef6.dll migrations add Initial`, no output folder.', doc: 'docs/entity-framework.md#entity-framework-6' },
            run: async ctx => {
                const t = tools(ctx);
                const form = await openForm(ctx, 'Shop.Both', 'Add Migration...', 'Add Migration');
                // EF Core first: looking for its DbContexts asks to install dotnet-ef (none in this repository); not needed here
                const install = await ctx.L.modal(ctx.win, 60);
                rec(ctx, '(EF Core: the question to install dotnet-ef)', !!install && /dotnet-ef/.test(install.text), install?.text ?? '');
                await install?.press('Cancel');
                rec(ctx, 'the form asks which Entity Framework, EF Core first', /Entity Framework Core \(dotnet ef\)/.test(await form.locator('#tool').innerText().catch(() => '')), await t.formText(form));
                await form.locator('#name').fill('Initial');
                await t.eventually('with EF Core: dotnet ef', () => commandLine(form), line => /^dotnet ef migrations add Initial/.test(line), { timeout: 30000 });
                await t.choose(form, 'tool', 'Entity Framework 6 (ef6)');
                await t.eventually('EF6: its fields and the ef6 command line', async () => /Re-scaffold the migration/.test(await t.formText(form)) && /ef6\.dll'? migrations add Initial/s.test(await commandLine(form)),
                    Boolean, { timeout: 120000 });
                rec(ctx, 'no output folder with EF6', await form.locator('#outputDir').count() === 0);
                await form.getByRole('button', { name: 'Cancel', exact: true }).click();
            },
            expect: labels([FORM_OPENS, '(EF Core: the question to install dotnet-ef)', 'the form asks which Entity Framework, EF Core first', 'with EF Core: dotnet ef',
                'EF6: its fields and the ef6 command line', 'no output folder with EF6']),
        },
    ],
};
