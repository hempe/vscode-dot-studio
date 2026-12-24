// docs/entity-framework.md, the EF Core forms against database servers: SQL Server and PostgreSQL (lib-db-servers.mjs: throwaway Docker
// containers on Linux; on Windows SQL Server LocalDB and the GitHub runner's PostgreSQL, else that server's parts say SKIP with the reason).
// On a copy of src/__fixtures__/ef-servers (Shop.SqlServer and Shop.Postgres: console apps with EF Core 10, a DbContext whose connection
// string comes from the environment, SHOP_SQLSERVER / SHOP_POSTGRES, which the check sets to a database of its own for VS Code), with a
// throwaway HOME (dotnet-ef goes into the copy's tool manifest through the question). Per server, through the forms:
// - Add Migration... Initial: the migration files
// - Update Database... (last migration): no question; the database has the Products table and __EFMigrationsHistory with Initial (read
//   with the server's own client: sqlcmd, psql, or System.Data.SqlClient for LocalDB)
// - Generate SQL Script... with Idempotent (EF refuses it on SQLite, check-entity-framework.mjs): an unsaved editor with the CREATE TABLE of
//   Products inside the server's check of __EFMigrationsHistory
// - Drop Database...: the question names the database and its server; Drop Database deletes it on the server
// Restores from nuget.org; pulls the images when they are not there.
import { existsSync, readdirSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, contextMenu, findFrame, modal, clearToasts, terminalText, isolateHome, sh, settle, part, check,
} from './lib.mjs';
import { databaseExists, postgres, sqlServer, tablesOf } from './lib-db-servers.mjs';

const database = `shop_ef_${process.pid}`;
const SERVERS = [
    { project: 'Shop.SqlServer', env: 'SHOP_SQLSERVER', start: sqlServer, history: 'SELECT MigrationId FROM dbo.__EFMigrationsHistory', table: '[Products]', idempotent: /IF NOT EXISTS\s*\(\s*SELECT \* FROM \[__EFMigrationsHistory\]/ },
    { project: 'Shop.Postgres', env: 'SHOP_POSTGRES', start: postgres, history: 'SELECT "MigrationId" FROM "__EFMigrationsHistory"', table: '"Products"', idempotent: /DO \$EF\$[\s\S]*IF NOT EXISTS\s*\(\s*SELECT 1 FROM "__EFMigrationsHistory"/ },
];
// The servers first (pulling SQL Server's image takes a while on a fresh runner), while nothing else runs
for (const entry of SERVERS) {
    entry.server = await entry.start();
    if (entry.server.skip) console.log(`SKIP  ${entry.project}: ${entry.server.skip}`);
    else {
        console.log(`(${entry.server.label}: ${entry.server.where}, database ${database})`);
        process.env[entry.env] = entry.server.connection(database);
    }
}
const running = SERVERS.filter(entry => !entry.server.skip);
if (running.length === 0) {
    console.log('SKIP  EF Core against SQL Server and PostgreSQL: no server here');
    process.exit(0);
}

const ws = prepareFixture('ef-servers');
isolateHome(ws);
// A dotnet-ef on PATH (a global tool of the machine) would answer `dotnet ef --version` before the local one is installed
process.env.PATH = process.env.PATH.split(delimiter).filter(dir => !['dotnet-ef', 'dotnet-ef.exe'].some(exe => existsSync(join(dir, exe)))).join(delimiter);
process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
process.env.DOTNET_NOLOGO = '1';
const restore = await sh(ws, 'dotnet restore Shop.slnx 2>&1');
check('the fixture restores (EF Core 10 with the SQL Server and the Npgsql provider)', /Restored|up-to-date/.test(restore) && !/\berror\b/i.test(restore), restore.slice(-800));

const migrations = project => { const dir = join(ws.folder, project, 'Migrations'); return existsSync(dir) ? readdirSync(dir) : []; };
const migrationId = (project, name) => migrations(project).find(f => new RegExp(`^\\d+_${name}\\.cs$`).test(f))?.replace(/\.cs$/, '');

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    const formText = form => form.locator('body').innerText({ timeout: 2000 }).catch(() => '');
    const selected = (form, id) => form.locator(`#${id}`).innerText({ timeout: 2000 }).catch(() => '');
    const runButton = form => form.getByRole('button', { name: 'Run', exact: true });
    const closed = async (title, seconds = 60) => until(async () => !(await findFrame(win, new RegExp(title), 1)), seconds);
    const taskEnded = async () => /Terminal will be reused|press any key to close/i.test(await terminalText(win));
    /** Until the DbContexts are listed (dotnet ef dbcontext list builds the project) */
    const contextsListed = async (form, seconds = 240) => until(async () => !/Looking for DbContexts/.test(await formText(form)) && /DbContext/.test(await formText(form)), seconds);
    const openForm = async (project, item, title) => {
        await contextMenu(win, tree, project, ['Entity Framework', item]);
        const form = await findFrame(win, new RegExp(`${title}: ${project.replace(/\./g, '\\.')}`), 60);
        check(`(the form ${title}: ${project} opens)`, !!form);
        return form;
    };

    await expandPath(win, tree, ['Shop']);
    await settle(win, tree);
    let toolAsked = false;

    for (const { project, server, history, table, idempotent } of running) {
        const label = server.label;
        const title = name => `${name}: ${project.replace(/\./g, '\\.')}`;

        await part(`${server.key}: add migration`, async () => {
            const form = await openForm(project, 'Add Migration...', 'Add Migration');
            if (!toolAsked) {
                const question = await modal(win, 120);
                check('dotnet-ef is missing: the question installs it for the repository', !!question && /Install dotnet-ef 10\./.test(question.text), question?.text ?? '');
                await question?.press('Install for this Repository');
                toolAsked = true;
            }
            check(`${label}: the form lists ShopContext`, await contextsListed(form, 300), await formText(form));
            await form.locator('#name').fill('Initial');
            await form.locator('#name').press('Enter');
            check(`${label}: Enter runs it, the form closes`, await closed(title('Add Migration'), 120));
            check(`${label}: the migration files appear`, await until(() => !!migrationId(project, 'Initial') && migrations(project).some(f => /ShopContextModelSnapshot\.cs$/.test(f)), 240), JSON.stringify(migrations(project)));
            await until(taskEnded, 60);
        });

        await part(`${server.key}: update database`, async () => {
            const form = await openForm(project, 'Update Database...', 'Update Database');
            await contextsListed(form);
            check(`${label}: the migrations are read with the database (it does not exist yet)`, await until(async () => !/Reading the migrations/.test(await formText(form)), 180), await formText(form));
            check(`${label}: the target is the last migration`, /\(last migration\)/.test(await selected(form, 'target')), await selected(form, 'target'));
            await runButton(form).click();
            const ask = await modal(win, 5);
            check(`${label}: forward, no question`, !ask, ask?.text);
            await ask?.press('Cancel');
            check(`${label}: the database ${database} has the Products table and the migrations history`,
                await until(() => ['Products', '__EFMigrationsHistory'].every(t => tablesOf(server, database)?.includes(t)), 240), JSON.stringify(tablesOf(server, database)));
            const applied = server.query(history, database);
            check(`${label}: with Initial applied (${migrationId(project, 'Initial')})`, applied.ok && JSON.stringify(applied.rows) === JSON.stringify([migrationId(project, 'Initial')]), applied.text.slice(0, 600));
            await until(taskEnded, 60);
        });

        await part(`${server.key}: generate SQL script`, async () => {
            await clearToasts(win);
            const form = await openForm(project, 'Generate SQL Script...', 'Generate SQL Script');
            await contextsListed(form);
            check(`${label}: the migrations are listed`, await until(async () => !/Reading the migrations/.test(await formText(form)), 180), await formText(form));
            await form.locator('#idempotent').check();
            await runButton(form).click();
            const editor = win.locator('.editor-instance .view-lines').first();
            // Monaco draws spaces as no-break spaces
            const editorText = () => editor.innerText().then(text => text.replace(/\u00a0/g, ' '), () => '');
            check(`${label}: Idempotent: an unsaved SQL editor with CREATE TABLE ${table} inside the check of __EFMigrationsHistory`,
                await until(async () => (await editorText()).includes(`CREATE TABLE ${table}`) && idempotent.test(await editorText()), 240), (await editorText()).slice(0, 1200));
            await win.keyboard.press('Control+k');
            await win.keyboard.press('w');
            await (await modal(win, 3))?.press("Don't Save");
        });

        await part(`${server.key}: drop database`, async () => {
            check(`${label}: the database is there before`, databaseExists(server, database));
            const form = await openForm(project, 'Drop Database...', 'Drop Database');
            await contextsListed(form);
            await runButton(form).click();
            const ask = await modal(win, 180);
            check(`${label}: Run asks, naming the database and its server`, !!ask && new RegExp(`Drop the database ${database} on \\S.* of ${project.replace(/\./g, '\\.')}\\? All its data is lost\\.`).test(ask.text)
                && ask.buttons.includes('Drop Database'), JSON.stringify(ask));
            await ask?.press('Drop Database');
            check(`${label}: Drop Database deletes it on the server`, await until(() => !databaseExists(server, database), 180), server.query('SELECT 1').text.slice(0, 300));
            await until(taskEnded, 60);
        });
    }
} finally {
    await app.close();
}
