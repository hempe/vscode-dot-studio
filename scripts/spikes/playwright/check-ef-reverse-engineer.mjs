// docs/entity-framework.md, "Reverse Engineer (database-first)", on a copy of src/__fixtures__/reverse-engineer (Shop.Data: a C# library without
// Entity Framework) and a SQLite database the check makes (node:sqlite, so Windows needs no sqlite3): Customers, Orders, AuditLog and the
// view BigOrders. A throwaway HOME: efcpt (ErikEJ.EFCorePowerTools.Cli) goes into the copy's tool manifest through the question.
// - the menu: Entity Framework > Reverse Engineer... only (no Entity Framework yet, no efpt.config.json)
// - the wizard: SQL Server to start with (no packages), SQLite with Browse...; Next asks to install efcpt 10.x for the repository (the
//   project's framework, net10.0), then lists the tables and the view grouped, all checked; the filter; AuditLog unchecked; the options:
//   ShopContext from shop.db, the namespace Shop.Data, a wrong name refused; folders Entities and Data, data annotations
// - Generate: the provider package question (Microsoft.EntityFrameworkCore.Sqlite 10.x), Add Package; Entities/Customer.cs, Order.cs,
//   BigOrder.cs in Shop.Data.Entities with [Key], Data/ShopContext.cs in Shop.Data.Data, no AuditLog.cs; efpt.config.json as Power Tools
//   writes it (byte order mark, the choices, the three objects, no connection string); the package in the project; `dotnet build`
// - Refresh from Database is in the menu now; a column added to Customers: Refresh writes it into Customer.cs, efpt.config.json stays the
//   same byte for byte, the project builds
// - the wizard again: the connection of this machine, the objects of the file (AuditLog unchecked), its options
// Needs the .NET 10 SDK; restores from nuget.org.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, contextMenu, menuLabels, findFrame, modal, editorTabs, waitForToast, clearToasts, isolateHome, sh, settle, part, check,
} from './lib.mjs';

const ws = prepareFixture('reverse-engineer');
isolateHome(ws);
process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
process.env.DOTNET_NOLOGO = '1';

const dbFile = join(ws.folder, 'shop.db');
const db = new DatabaseSync(dbFile);
db.exec(`
    CREATE TABLE Customers (Id INTEGER PRIMARY KEY, Name TEXT NOT NULL, Email TEXT);
    CREATE TABLE Orders (Id INTEGER PRIMARY KEY, CustomerId INTEGER NOT NULL REFERENCES Customers(Id), Total REAL NOT NULL);
    CREATE TABLE AuditLog (Id INTEGER PRIMARY KEY, Text TEXT);
    CREATE VIEW BigOrders AS SELECT Id, Total FROM Orders WHERE Total > 100;
`);
db.close();

const data = join(ws.folder, 'Shop.Data');
const config = join(data, 'efpt.config.json');
const read = file => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const namespaceOf = file => /^\s*namespace\s+([\w.]+)/m.exec(read(file))?.[1];
/** efpt.config.json once it parses (Windows writes a file empty first) */
const efpt = () => { try { return JSON.parse(read(config).replace(/^﻿/, '')); } catch { return undefined; } };

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    const ef = path => ['Entity Framework', ...path];
    await expandPath(win, tree, ['Shop']);
    await settle(win, tree);

    await part('menu before', async () => {
        const menu = await menuLabels(win, tree, 'Shop.Data', 'Entity Framework');
        check('Shop.Data (C#, no Entity Framework, no efpt.config.json): Entity Framework > Reverse Engineer... only', JSON.stringify(menu) === JSON.stringify(['Reverse Engineer...']), JSON.stringify(menu));
    });

    await part('reverse engineer', async () => {
        await contextMenu(win, tree, 'Shop.Data', ef(['Reverse Engineer...']));
        const wiz = await findFrame(win, /Database provider/, 60);
        await wiz.getByRole('heading', { name: 'Reverse Engineer' }).waitFor({ timeout: 30000 });
        check('the tab is Reverse Engineer: Shop.Data', (await editorTabs(win)).some(tab => /Reverse Engineer: Shop\.Data/.test(tab)), JSON.stringify(await editorTabs(win)));
        check('a new configuration says where the choices go', /saved in efpt\.config\.json/.test(await wiz.locator('.note').innerText()), await wiz.locator('.note').innerText());
        check('SQL Server to start with (no provider package in the project), no Browse...', /SQL Server/.test(await wiz.locator('#provider').innerText())
            && await wiz.getByRole('button', { name: 'Browse...' }).count() === 0, await wiz.locator('#provider').innerText());
        await wiz.locator('#provider').click();
        await wiz.getByRole('option', { name: 'SQLite', exact: true }).click();
        check('SQLite has Browse... for the database file', await wiz.getByRole('button', { name: 'Browse...' }).isVisible());
        check('Next waits for a connection string', await wiz.getByRole('button', { name: 'Next' }).isDisabled());
        await wiz.locator('#connection').fill(`Data Source=${dbFile}`);
        await wiz.getByRole('button', { name: 'Next' }).click();

        const tool = await modal(win, 120);
        check('efcpt is missing: install efcpt 10.x (the project targets net10.0) for the repository or globally',
            !!tool && /Install efcpt 10\.\d+\.\d+ \(for EF Core 10\)/.test(tool.text) && /ErikEJ\.EFCorePowerTools\.Cli/.test(tool.text)
            && ['Install for this Repository', 'Install Globally'].every(b => tool.buttons.includes(b)), JSON.stringify(tool));
        await tool?.press('Install for this Repository');

        await wiz.getByRole('heading', { name: 'Choose Database Objects' }).waitFor({ timeout: 300000 });
        const list = async () => wiz.locator('ul.checklist li').evaluateAll(items => items.map(li => {
            const box = li.querySelector('input[type=checkbox]');
            return box ? `${li.textContent.trim()}${box.checked ? ' [x]' : ' [ ]'}` : `# ${li.textContent.trim()}`;
        }));
        const first = await list();
        check('the tables and the view of the database, grouped, all checked (a new configuration)',
            JSON.stringify(first) === JSON.stringify(['# Tables', 'AuditLog [x]', 'Customers [x]', 'Orders [x]', '# Views', 'BigOrders [x]']), JSON.stringify(first));
        const manifest = [join(ws.folder, '.config', 'dotnet-tools.json'), join(ws.folder, 'dotnet-tools.json')].find(existsSync);
        check('efcpt 10.x is in the tool manifest the install created', !!manifest && /"erikej\.efcorepowertools\.cli"\s*:\s*\{\s*"version"\s*:\s*"10\./i.test(read(manifest)), manifest ? read(manifest) : 'no manifest');

        await wiz.locator('#object-filter').fill('Ord');
        const filtered = await list();
        check('the filter keeps the matching objects', JSON.stringify(filtered) === JSON.stringify(['# Tables', 'Orders [x]', '# Views', 'BigOrders [x]']), JSON.stringify(filtered));
        await wiz.locator('#object-filter').fill('');
        await wiz.getByLabel('AuditLog', { exact: true }).uncheck();
        check('3 of 4 selected', /3 of 4 selected/.test(await wiz.locator('.status').innerText()), await wiz.locator('.status').innerText());
        await wiz.getByRole('button', { name: 'Next' }).click();

        await wiz.getByRole('heading', { name: 'Options' }).waitFor({ timeout: 15000 });
        check('the DbContext is named after shop.db, the namespace is the project\'s',
            await wiz.locator('#contextName').inputValue() === 'ShopContext' && await wiz.locator('#rootNamespace').inputValue() === 'Shop.Data',
            `${await wiz.locator('#contextName').inputValue()} / ${await wiz.locator('#rootNamespace').inputValue()}`);
        await wiz.locator('#contextName').fill('1Shop');
        check('a name that is no C# identifier is refused, Generate waits', await wiz.locator('.problem').count() === 1 && await wiz.getByRole('button', { name: 'Generate' }).isDisabled(),
            await wiz.locator('.problem').allInnerTexts().then(t => t.join(' | ')));
        await wiz.locator('#contextName').fill('ShopContext');
        await wiz.locator('#entitiesPath').fill('Entities');
        await wiz.locator('#contextPath').fill('Data');
        check('the sub-namespaces say what empty gives', /empty: Shop\.Data\.Entities/.test(await wiz.locator('.field', { has: wiz.locator('#modelNamespace') }).innerText())
            && /empty: Shop\.Data\.Data/.test(await wiz.locator('.field', { has: wiz.locator('#contextNamespace') }).innerText()), await wiz.locator('.field', { has: wiz.locator('#modelNamespace') }).innerText());
        await wiz.locator('#data-annotations').check();
        await wiz.getByRole('button', { name: 'Generate' }).click();

        const pkg = await modal(win, 300);
        check('asks before adding the provider package, with its version (EF Core 10)', !!pkg && /The generated code needs the SQLite provider package\. Add it to Shop\.Data\?/.test(pkg.text)
            && /Microsoft\.EntityFrameworkCore\.Sqlite 10\.\d+\.\d+/.test(pkg.text) && pkg.buttons.includes('Add Package'), JSON.stringify(pkg));
        await pkg?.press('Add Package');

        const entities = ['Customer', 'Order', 'BigOrder'].map(name => join(data, 'Entities', `${name}.cs`));
        const context = join(data, 'Data', 'ShopContext.cs');
        check('the entity classes are in Entities/, namespace Shop.Data.Entities', await until(() => entities.every(f => namespaceOf(f) === 'Shop.Data.Entities'), 300),
            JSON.stringify(entities.map(f => [f, namespaceOf(f)])));
        check('the DbContext is Data/ShopContext.cs, namespace Shop.Data.Data', await until(() => namespaceOf(context) === 'Shop.Data.Data', 30), `${context}: ${namespaceOf(context)}`);
        check('with data annotations ([Key])', /\[Key\]/.test(read(entities[0])), read(entities[0]).slice(0, 600));
        check('no AuditLog (unchecked)', !existsSync(join(data, 'Entities', 'AuditLog.cs')), readdirSync(join(data, 'Entities')).join(', '));
        check('efpt.config.json has the choices and the three objects', await until(() => {
            const c = efpt();
            return c?.ContextClassName === 'ShopContext' && c.OutputPath === 'Entities' && c.OutputContextPath === 'Data' && c.ProjectRootNamespace === 'Shop.Data'
                && c.UseFluentApiOnly === false && c.UseInflector === true && c.CodeGenerationMode === 6
                && JSON.stringify(c.Tables) === JSON.stringify([{ Name: 'Customers', ObjectType: 0 }, { Name: 'Orders', ObjectType: 0 }, { Name: 'BigOrders', ObjectType: 3 }]);
        }, 30), read(config));
        check('written as Power Tools writes it: a byte order mark, three spaces, no connection string', read(config).startsWith('﻿{') && /\n {3}"CodeGenerationMode": 6,/.test(read(config))
            && !/Data Source|shop\.db/.test(read(config)), read(config).slice(0, 300));
        check('the provider package is in the project', await until(() => /<PackageReference Include="Microsoft\.EntityFrameworkCore\.Sqlite" Version="10\./.test(read(join(data, 'Shop.Data.csproj'))), 120),
            read(join(data, 'Shop.Data.csproj')));
        const done = await waitForToast(win, /The code of Shop\.Data was generated from the database; the choices are in efpt\.config\.json/, 60);
        check('says it is done, and the tab is closed', !!done && !(await editorTabs(win)).some(tab => /Reverse Engineer/.test(tab)), JSON.stringify(await editorTabs(win)));
        await clearToasts(win);
        const build = await sh(ws, `dotnet build "${join(data, 'Shop.Data.csproj')}" 2>&1`);
        check('Shop.Data builds', /Build succeeded/.test(build) && / 0 Error\(s\)/.test(build), build.slice(-1500));
    });

    await part('refresh', async () => {
        await settle(win, tree);
        check('Refresh from Database is in the menu now', await until(async () => (await menuLabels(win, tree, 'Shop.Data', 'Entity Framework')).includes('Refresh from Database'), 60),
            JSON.stringify(await menuLabels(win, tree, 'Shop.Data', 'Entity Framework')));
        await win.keyboard.press('Escape');
        const before = read(config);
        const change = new DatabaseSync(dbFile);
        change.exec('ALTER TABLE Customers ADD COLUMN Phone TEXT;');
        change.close();
        await contextMenu(win, tree, 'Shop.Data', ef(['Refresh from Database']));
        const customer = join(data, 'Entities', 'Customer.cs');
        check('Refresh writes the new column into Customer.cs', await until(() => /public string\? Phone \{ get; set; \}/.test(read(customer)), 300), read(customer));
        check('says so', !!await waitForToast(win, /The code of Shop\.Data was generated again from the database/, 60));
        check('efpt.config.json stays the same byte for byte', read(config) === before, read(config).slice(0, 400));
        await clearToasts(win);
        const build = await sh(ws, `dotnet build "${join(data, 'Shop.Data.csproj')}" 2>&1`);
        check('Shop.Data still builds', /Build succeeded/.test(build) && / 0 Error\(s\)/.test(build), build.slice(-1500));
    });

    await part('wizard again', async () => {
        await contextMenu(win, tree, 'Shop.Data', ef(['Reverse Engineer...']));
        const wiz = await findFrame(win, /Database provider/, 60);
        await wiz.locator('#connection').waitFor({ timeout: 30000 });
        check('the configuration is named, the connection of this machine is filled in (SQLite)', /with the choices in efpt\.config\.json/.test(await wiz.locator('.note').innerText())
            && await wiz.locator('#connection').inputValue() === `Data Source=${dbFile}` && /SQLite/.test(await wiz.locator('#provider').innerText()),
            `${await wiz.locator('.note').innerText()} / ${await wiz.locator('#connection').inputValue()}`);
        await wiz.getByRole('button', { name: 'Next' }).click();
        await wiz.getByRole('heading', { name: 'Choose Database Objects' }).waitFor({ timeout: 120000 });
        const checked = await wiz.locator('ul.checklist li:has(input)').evaluateAll(items => items.map(li => `${li.textContent.trim()}${li.querySelector('input').checked ? ' [x]' : ' [ ]'}`));
        check('the objects of the file are checked, AuditLog is not', JSON.stringify(checked) === JSON.stringify(['AuditLog [ ]', 'Customers [x]', 'Orders [x]', 'BigOrders [x]']), JSON.stringify(checked));
        await wiz.getByRole('button', { name: 'Next' }).click();
        await wiz.getByRole('heading', { name: 'Options' }).waitFor({ timeout: 15000 });
        check('with its options', await wiz.locator('#entitiesPath').inputValue() === 'Entities' && await wiz.locator('#contextPath').inputValue() === 'Data'
            && await wiz.locator('#data-annotations').isChecked() && await wiz.locator('#contextName').inputValue() === 'ShopContext', await wiz.locator('#entitiesPath').inputValue());
        await wiz.getByRole('button', { name: 'Cancel' }).click();
        check('Cancel closes the tab', await until(async () => !(await editorTabs(win)).some(tab => /Reverse Engineer/.test(tab)), 15), JSON.stringify(await editorTabs(win)));
    });
} finally {
    await app.close();
}
