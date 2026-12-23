// docs/entity-framework.md, "Entity Framework 6", on a copy of src/__fixtures__/entity-framework-6: Shop.Ef6 (an SDK-style net10.0 console
// project with the EntityFramework 6.5 package and a DbContext) and Shop.Both (EntityFramework and EF Core: being moved). No database
// server: Enable Migrations, Add Migration and the script from (initial) do not connect.
// - the submenu of Shop.Ef6: Add Migration..., List Migrations..., Update Database..., Generate SQL Script..., Enable Migrations...; not the
//   EF Core only ones (Remove Last Migration..., Bundle Migrations..., Optimize DbContext..., Drop Database...)
// - Enable Migrations...: the form finds the DbContext (Shop.Ef6.ShopContext), shows `dotnet exec ... ef6.dll migrations enable` of the
//   package's ef6; Run builds the project (a task) and runs ef6: Migrations/Configuration.cs appears
// - Add Migration...: the migrations configuration found, EF6's options (Re-scaffold, Ignore model changes, no output folder), a connection
//   string with its provider; Run: the migration's .cs, .Designer.cs and .resx appear
// - Generate SQL Script...: From (initial) (EF6: idempotent), To lists Initial; Run: an untitled SQL editor with CREATE TABLE [dbo].[Blogs]
// - Shop.Both: the form asks which Entity Framework; EF Core (dotnet ef) first, EF6 switches the fields and the command line to ef6
// Needs the .NET 10 SDK; restores from nuget.org.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, contextMenu, menuLabels, findFrame, modal, terminalText, isolateHome, sh, settle, part, check,
} from './lib.mjs';
import { checkEventually } from './expect.mjs';

const ws = prepareFixture('entity-framework-6');
isolateHome(ws);
process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
process.env.DOTNET_NOLOGO = '1';
const restore = await sh(ws, 'dotnet restore Shop6.slnx 2>&1');
check('the fixture restores (EntityFramework 6.5.1)', /Restored|up-to-date/.test(restore) && !/\berror\b/i.test(restore), restore.slice(-800));

const project = join(ws.folder, 'Shop.Ef6');
const migrationsDir = join(project, 'Migrations');
const files = () => existsSync(migrationsDir) ? readdirSync(migrationsDir) : [];

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    const ef = path => ['Entity Framework', ...path];
    const openForm = async (name, item, title) => {
        await contextMenu(win, tree, name, ef([item]));
        const form = await findFrame(win, new RegExp(`${title}: ${name.replace(/\./g, '\\.')}`), 60);
        check(`(the form ${title}: ${name} opens)`, !!form);
        return form;
    };
    const formText = form => form.locator('body').innerText({ timeout: 2000 }).catch(() => '');
    const commandLine = form => form.locator('#command-line').innerText({ timeout: 2000 }).catch(() => '');
    const runButton = form => form.getByRole('button', { name: 'Run', exact: true });
    const closed = async (title, seconds = 60) => until(async () => !(await findFrame(win, new RegExp(title), 1)), seconds);
    const choose = async (form, id, option) => {
        await form.locator(`#${id}`).click();
        await form.getByRole('option', { name: option, exact: true }).click();
    };

    await expandPath(win, tree, ['Shop6']);
    await settle(win, tree);

    await part('menu', async () => {
        const menu = await menuLabels(win, tree, 'Shop.Ef6', 'Entity Framework');
        check('Shop.Ef6 has the EF6 commands, with Enable Migrations...', ['Add Migration...', 'List Migrations...', 'Update Database...', 'Generate SQL Script...', 'Enable Migrations...'].every(l => menu.includes(l)), JSON.stringify(menu));
        check('and not the EF Core only ones', !['Remove Last Migration...', 'Bundle Migrations...', 'Optimize DbContext...', 'Drop Database...'].some(l => menu.includes(l)), JSON.stringify(menu));
    });

    await part('enable migrations', async () => {
        const form = await openForm('Shop.Ef6', 'Enable Migrations...', 'Enable Migrations');
        await checkEventually('the form finds the DbContext', () => formText(form), text => /Shop\.Ef6\.ShopContext/.test(text), { timeout: 30000 });
        await checkEventually('and shows the ef6 of the EntityFramework package (dotnet exec ... ef6.dll migrations enable)', () => commandLine(form),
            text => /dotnet exec --depsfile \S*Shop\.Ef6\.deps\.json.*entityframework[\\/]6\.5\.1[\\/]tools[\\/]net6\.0[\\/]any[\\/]ef6\.dll'? migrations enable .*--assembly \S*Shop\.Ef6\.dll/s.test(text), { timeout: 120000 });
        await runButton(form).click();
        check('Run closes the form', await closed('Enable Migrations: Shop\\.Ef6', 120));
        check('the build, then ef6: Migrations/Configuration.cs appears', await until(() => existsSync(join(migrationsDir, 'Configuration.cs')), 240), JSON.stringify(files()));
        check('for the DbContext of the project', /DbMigrationsConfiguration<Shop\.Ef6\.ShopContext>/.test(readFileSync(join(migrationsDir, 'Configuration.cs'), 'utf8')));
        await until(async () => /Terminal will be reused|press any key to close/i.test(await terminalText(win)), 60);
    });

    await part('add migration', async () => {
        const form = await openForm('Shop.Ef6', 'Add Migration...', 'Add Migration');
        await checkEventually('the migrations configuration found', () => formText(form), text => /Migrations configuration\s*Shop\.Ef6\.Migrations\.Configuration/.test(text), { timeout: 30000 });
        const text = await formText(form);
        check('EF6\'s options: Re-scaffold and Ignore model changes, no output folder or namespace', /Re-scaffold the migration/.test(text) && /Ignore model changes/.test(text) && await form.locator('#outputDir').count() === 0, text);
        check('a connection string with its provider (System.Data.SqlClient to start with)', await form.locator('#connection').count() === 1 && await form.locator('#connectionProvider').inputValue() === 'System.Data.SqlClient');
        await form.locator('#name').fill('Initial');
        await checkEventually('the command line: ef6 migrations add Initial', () => commandLine(form), line => /ef6\.dll'? migrations add Initial --assembly/s.test(line), { timeout: 60000 });
        await form.locator('#name').press('Enter');
        check('Enter runs it: the form closes', await closed('Add Migration: Shop\\.Ef6', 120));
        check('the migration\'s .cs, .Designer.cs and .resx appear', await until(() => ['_Initial.cs', '_Initial.Designer.cs', '_Initial.resx'].every(s => files().some(f => /^\d{15}_/.test(f) && f.endsWith(s))), 240), JSON.stringify(files()));
        await until(async () => /Terminal will be reused|press any key to close/i.test(await terminalText(win)), 60);
    });

    await part('generate SQL script', async () => {
        const form = await openForm('Shop.Ef6', 'Generate SQL Script...', 'Generate SQL Script');
        check('From (initial): EF6 writes an idempotent script', await until(async () => /EF6 writes an idempotent script/.test(await formText(form)), 30), await formText(form));
        await form.locator('#to').click();
        const options = await form.getByRole('option').allInnerTexts();
        check('To lists the migration', options.includes('Initial'), JSON.stringify(options));
        await form.getByRole('option', { name: 'Initial', exact: true }).click();
        await runButton(form).click();
        const editor = win.locator('.editor-instance .view-lines').first();
        const editorText = () => editor.innerText().then(text => text.replace(/\u00a0/g, ' '), () => '');
        check('an unsaved SQL editor with the CREATE TABLE of Blogs', await until(async () => /CREATE TABLE \[dbo\]\.\[Blogs\]/.test(await editorText()), 240), (await editorText()).slice(0, 600));
        await win.keyboard.press('Control+k');
        await win.keyboard.press('w');
        await (await modal(win, 3))?.press("Don't Save");
    });

    await part('a project with both', async () => {
        const form = await openForm('Shop.Both', 'Add Migration...', 'Add Migration');
        // EF Core first: looking for its DbContexts asks to install dotnet-ef (none in this repository); not needed here
        const install = await modal(win, 60);
        check('(EF Core: the question to install dotnet-ef)', !!install && /dotnet-ef/.test(install.text), install?.text ?? '');
        await install?.press('Cancel');
        check('the form asks which Entity Framework, EF Core first', /Entity Framework Core \(dotnet ef\)/.test(await form.locator('#tool').innerText().catch(() => '')), await formText(form));
        await form.locator('#name').fill('Initial');
        await checkEventually('with EF Core: dotnet ef', () => commandLine(form), line => /^dotnet ef migrations add Initial/.test(line), { timeout: 30000 });
        await choose(form, 'tool', 'Entity Framework 6 (ef6)');
        await checkEventually('EF6: its fields and the ef6 command line', async () => /Re-scaffold the migration/.test(await formText(form)) && /ef6\.dll'? migrations add Initial/s.test(await commandLine(form)),
            Boolean, { timeout: 120000 });
        check('no output folder with EF6', await form.locator('#outputDir').count() === 0);
        await form.getByRole('button', { name: 'Cancel', exact: true }).click();
    });
} finally {
    await app.close();
}
