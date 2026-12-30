// Side tour S-reverse-engineer: Entity Framework > Reverse Engineer... (database-first, docs/entity-framework.md) on a copy of
// src/__fixtures__/reverse-engineer (Shop.Data: a C# library without Entity Framework) and a SQLite database the first step makes
// (node:sqlite, so Windows needs no sqlite3): Customers, Orders, AuditLog and the view BigOrders. Lift and shift of
// check-ef-reverse-engineer.mjs (migration package P10): one step per part of the check, each check(...) a `rec` of its label
// (helpers/p10.mjs). Chapter 8's 8.28-8.31 walk the wizard's pages on Contoso for the images; this tour generates, refreshes and reopens.
//
// Fixtures -> how they enter the chain: `fixture:reverse-engineer`, a folder of its own; a HOME of its own (`ownHome`): efcpt
// (ErikEJ.EFCorePowerTools.Cli) goes into the copy's tool manifest through the question, on Windows globally into that HOME (as the
// check). Without the C# extension, as the check ran.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ownHomeEnv } from '../runner/fixtures.mjs';
import { labels, na, read, rec, sh, tools } from '../helpers/p10.mjs';

const ID = 'S-reverse-engineer';
// Windows: efcpt installed globally, into the run's HOME (DOTNET_CLI_HOME, where `dotnet tool install -g` puts it and where the extension
// runs it from); elsewhere for the repository (the tool manifest)
const globalTool = process.platform === 'win32';
const namespaceOf = file => /^\s*namespace\s+([\w.]+)/m.exec(read(file))?.[1];
const config = ctx => ctx.at('Shop.Data', 'efpt.config.json');
/** efpt.config.json once it parses (Windows writes a file empty first) */
const efpt = ctx => { try { return JSON.parse(read(config(ctx)).replace(/^﻿/, '')); } catch { return undefined; } };
/** SQL on the workspace's shop.db, in a node of its own (node:sqlite: the run's node need not have it) */
const sqlite = (ctx, sql) => spawnSync(process.execPath, ['-e', `const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.argv[1]); db.exec(${JSON.stringify(sql)}); db.close();`, ctx.at('shop.db')], { encoding: 'utf8' });

/** Entity Framework > <label> of Shop.Data, opening the submenu as menuLabels does (a hover alone left it closed here, twice) */
async function efMenu(ctx, label) {
    const { win, L } = ctx;
    const tree = await ctx.tree();
    const menus = win.locator('.context-view .monaco-menu:visible');
    const itemIn = (menu, text) => menu.locator('.action-item').filter({ has: win.locator('.action-label', { hasText: new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) }).last();
    await L.openContextMenu(win, L.rowByName(tree, 'Shop.Data'));
    await win.waitForTimeout(600); // deliberate: a menu ignores what comes right after it opened (the mouse-up of the right-click)
    const sub = itemIn(menus.first(), 'Entity Framework');
    for (let i = 0; i < 4 && await menus.count() < 2; i++) {
        if (i > 0) {
            // A hover on the same spot moves nothing: off the item first, then back
            const box = await sub.boundingBox();
            if (box) await win.mouse.move(box.x + box.width / 2, box.y + box.height * 2, { steps: 3 });
            await win.waitForTimeout(300); // deliberate: the pointer left the item before it comes back
        }
        await sub.hover();
        if (i > 0) await win.keyboard.press('ArrowRight');
        await ctx.waitFor(async () => await menus.count() >= 2, 3, 150);
    }
    const item = itemIn(menus.last(), label);
    await item.waitFor({ timeout: 8000 }).catch(async error => {
        const seen = [];
        for (const menu of await menus.all()) seen.push((await menu.locator('.action-label').allTextContents()).map(t => t.trim()).filter(Boolean));
        throw new Error(`${error.message.split('\n')[0]}: no ${label} in the menus ${JSON.stringify(seen)}`);
    });
    await win.waitForTimeout(400); // deliberate: the submenu settles before the click (input)
    await item.click();
}

const step = (n, title, budget, tour, run, list) => ({ id: `${ID}.${n}`, title, budget, tour: { doc: 'docs/entity-framework.md', ...tour }, run, expect: labels(list) });

export default {
    id: ID, title: 'Reverse Engineer from a SQLite database', from: 'fixture:reverse-engineer',
    leaves: 'Shop.Data generated from shop.db (Entities, Data/ShopContext.cs, efpt.config.json), efcpt installed',
    launch: { ownHome: true },
    steps: [
        step(1, 'shop.db made; Shop.Data has Entity Framework > Reverse Engineer... only', 120,
            { do: 'Make shop.db (Customers, Orders, AuditLog, the view BigOrders); expand **Shop**; open **Shop.Data** > **Entity Framework**.', expect: 'Reverse Engineer... only (no Entity Framework yet, no efpt.config.json).' },
            async ctx => {
                const made = sqlite(ctx, `CREATE TABLE Customers (Id INTEGER PRIMARY KEY, Name TEXT NOT NULL, Email TEXT);
CREATE TABLE Orders (Id INTEGER PRIMARY KEY, CustomerId INTEGER NOT NULL REFERENCES Customers(Id), Total REAL NOT NULL);
CREATE TABLE AuditLog (Id INTEGER PRIMARY KEY, Text TEXT);
CREATE VIEW BigOrders AS SELECT Id, Total FROM Orders WHERE Total > 100;`);
                if (made.status !== 0) throw new Error(`shop.db: ${made.stderr}`);
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Shop']);
                await ctx.L.settle(ctx.win, tree);
                const menu = await ctx.L.menuLabels(ctx.win, tree, 'Shop.Data', 'Entity Framework');
                rec(ctx, 'Shop.Data (C#, no Entity Framework, no efpt.config.json): Entity Framework > Reverse Engineer... only', JSON.stringify(menu) === JSON.stringify(['Reverse Engineer...']), JSON.stringify(menu));
            }, ['Shop.Data (C#, no Entity Framework, no efpt.config.json): Entity Framework > Reverse Engineer... only']),

        step(2, 'Reverse Engineer: SQLite, efcpt installed, the objects (filter, AuditLog unticked), the options; Generate writes the code and efpt.config.json', 1200,
            { do: '**Reverse Engineer...**; **SQLite**, `Data Source=<shop.db>`, **Next**; **Install for this Repository** (Windows: **Install Globally**); filter "Ord", untick **AuditLog**, **Next**; folders Entities and Data, data annotations, **Generate**; **Add Package**.', expect: 'The wizard as in the docs; Entities/Customer.cs, Order.cs, BigOrder.cs and Data/ShopContext.cs; efpt.config.json as Power Tools writes it; the SQLite provider in the project; Shop.Data builds.' },
            async ctx => {
                const t = tools(ctx);
                const { win, L } = ctx;
                const dbFile = ctx.at('shop.db');
                const data = ctx.at('Shop.Data');
                const home = ownHomeEnv(ctx.ws).HOME;
                const tfm = L.appFramework();
                await efMenu(ctx, 'Reverse Engineer...');
                const wiz = await L.findFrame(win, /Database provider/, 60);
                await wiz.getByRole('heading', { name: 'Reverse Engineer' }).waitFor({ timeout: 30000 });
                rec(ctx, 'the tab is Reverse Engineer: Shop.Data', (await L.editorTabs(win)).some(tab => /Reverse Engineer: Shop\.Data/.test(tab)), JSON.stringify(await L.editorTabs(win)));
                rec(ctx, 'a new configuration says where the choices go', /saved in efpt\.config\.json/.test(await wiz.locator('.note').innerText()), await wiz.locator('.note').innerText());
                rec(ctx, 'SQL Server to start with (no provider package in the project), no Browse...', /SQL Server/.test(await wiz.locator('#provider').innerText())
                    && await wiz.getByRole('button', { name: 'Browse...' }).count() === 0, await wiz.locator('#provider').innerText());
                await wiz.locator('#provider').click();
                await wiz.getByRole('option', { name: 'SQLite', exact: true }).click();
                rec(ctx, 'SQLite has Browse... for the database file', await wiz.getByRole('button', { name: 'Browse...' }).isVisible());
                rec(ctx, 'Next waits for a connection string', await wiz.getByRole('button', { name: 'Next', exact: true }).isDisabled());
                await wiz.locator('#connection').fill(`Data Source=${dbFile}`);
                await wiz.getByRole('button', { name: 'Next', exact: true }).click();

                const tool = await L.modal(win, 120);
                rec(ctx, 'efcpt is missing: install efcpt 10.x (the project targets ${tfm}) for the repository or globally',
                    !!tool && /Install efcpt 10\.\d+\.\d+ \(for EF Core 10\)/.test(tool.text) && /ErikEJ\.EFCorePowerTools\.Cli/.test(tool.text)
                    && ['Install for this Repository', 'Install Globally'].every(b => tool.buttons.includes(b)), `${tfm}: ${JSON.stringify(tool)}`);
                await tool?.press(globalTool ? 'Install Globally' : 'Install for this Repository');

                await wiz.getByRole('heading', { name: 'Choose Database Objects' }).waitFor({ timeout: 300000 });
                const list = async () => wiz.locator('ul.checklist li').evaluateAll(items => items.map(li => {
                    const box = li.querySelector('input[type=checkbox]');
                    return box ? `${li.textContent.trim()}${box.checked ? ' [x]' : ' [ ]'}` : `# ${li.textContent.trim()}`;
                }));
                const first = await list();
                rec(ctx, 'the tables and the view of the database, grouped, all checked (a new configuration)',
                    JSON.stringify(first) === JSON.stringify(['# Tables', 'AuditLog [x]', 'Customers [x]', 'Orders [x]', '# Views', 'BigOrders [x]']), JSON.stringify(first));
                const manifest = [ctx.at('.config', 'dotnet-tools.json'), ctx.at('dotnet-tools.json')].find(existsSync);
                if (globalTool) {
                    const exe = join(home, '.dotnet', 'tools', 'efcpt.exe');
                    rec(ctx, 'efcpt is installed globally (into the throwaway home), not into a tool manifest', existsSync(exe) && !manifest, `${exe}: ${existsSync(exe)}; manifest: ${manifest}`);
                    na(ctx, 'efcpt 10.x is in the tool manifest the install created', 'Windows installs efcpt globally (as the old check), not into a tool manifest');
                } else {
                    rec(ctx, 'efcpt 10.x is in the tool manifest the install created', !!manifest && /"erikej\.efcorepowertools\.cli"\s*:\s*\{\s*"version"\s*:\s*"10\./i.test(read(manifest)), manifest ? read(manifest) : 'no manifest');
                    na(ctx, 'efcpt is installed globally (into the throwaway home), not into a tool manifest', 'efcpt goes into the tool manifest outside Windows (as the old check)');
                }

                await wiz.locator('#object-filter').fill('Ord');
                const filtered = await list();
                rec(ctx, 'the filter keeps the matching objects', JSON.stringify(filtered) === JSON.stringify(['# Tables', 'Orders [x]', '# Views', 'BigOrders [x]']), JSON.stringify(filtered));
                await wiz.locator('#object-filter').fill('');
                await wiz.getByLabel('AuditLog', { exact: true }).uncheck();
                rec(ctx, '3 of 4 selected', /3 of 4 selected/.test(await wiz.locator('.status').innerText()), await wiz.locator('.status').innerText());
                await wiz.getByRole('button', { name: 'Next', exact: true }).click();

                await wiz.getByRole('heading', { name: 'Options' }).waitFor({ timeout: 15000 });
                rec(ctx, "the DbContext is named after shop.db, the namespace is the project's",
                    await wiz.locator('#contextName').inputValue() === 'ShopContext' && await wiz.locator('#rootNamespace').inputValue() === 'Shop.Data',
                    `${await wiz.locator('#contextName').inputValue()} / ${await wiz.locator('#rootNamespace').inputValue()}`);
                await wiz.locator('#contextName').fill('1Shop');
                rec(ctx, 'a name that is no C# identifier is refused, Generate waits', await wiz.locator('.problem').count() === 1 && await wiz.getByRole('button', { name: 'Generate', exact: true }).isDisabled(),
                    await wiz.locator('.problem').allInnerTexts().then(texts => texts.join(' | ')));
                await wiz.locator('#contextName').fill('ShopContext');
                await wiz.locator('#entitiesPath').fill('Entities');
                await wiz.locator('#contextPath').fill('Data');
                rec(ctx, 'the sub-namespaces say what empty gives', /empty: Shop\.Data\.Entities/.test(await wiz.locator('.field', { has: wiz.locator('#modelNamespace') }).innerText())
                    && /empty: Shop\.Data\.Data/.test(await wiz.locator('.field', { has: wiz.locator('#contextNamespace') }).innerText()), await wiz.locator('.field', { has: wiz.locator('#modelNamespace') }).innerText());
                await wiz.locator('#data-annotations').check();
                await wiz.getByRole('button', { name: 'Generate', exact: true }).click();

                let pkg = await L.modal(win, 300);
                if (/OS keyring couldn't be identified/.test(pkg?.text ?? '')) {
                    // Linux without a keyring (CI): VS Code's own question when the connection goes into the secret storage
                    await pkg.press('Use weaker encryption');
                    pkg = await L.modal(win, 300);
                }
                rec(ctx, 'asks before adding the provider package, with its version (EF Core 10)', !!pkg && /The generated code needs the SQLite provider package\. Add it to Shop\.Data\?/.test(pkg.text)
                    && /Microsoft\.EntityFrameworkCore\.Sqlite 10\.\d+\.\d+/.test(pkg.text) && pkg.buttons.includes('Add Package'), JSON.stringify(pkg));
                await pkg?.press('Add Package');

                const entities = ['Customer', 'Order', 'BigOrder'].map(name => join(data, 'Entities', `${name}.cs`));
                const context = join(data, 'Data', 'ShopContext.cs');
                rec(ctx, 'the entity classes are in Entities/, namespace Shop.Data.Entities', await t.until(() => entities.every(f => namespaceOf(f) === 'Shop.Data.Entities'), 300),
                    JSON.stringify(entities.map(f => [f, namespaceOf(f)])));
                rec(ctx, 'the DbContext is Data/ShopContext.cs, namespace Shop.Data.Data', await t.until(() => namespaceOf(context) === 'Shop.Data.Data', 30), `${context}: ${namespaceOf(context)}`);
                rec(ctx, 'with data annotations ([Key])', /\[Key\]/.test(read(entities[0])), read(entities[0]).slice(0, 600));
                rec(ctx, 'no AuditLog (unchecked)', !existsSync(join(data, 'Entities', 'AuditLog.cs')), existsSync(join(data, 'Entities')) ? readdirSync(join(data, 'Entities')).join(', ') : 'no Entities');
                rec(ctx, 'efpt.config.json has the choices and the three objects', await t.until(() => {
                    const c = efpt(ctx);
                    return c?.ContextClassName === 'ShopContext' && c.OutputPath === 'Entities' && c.OutputContextPath === 'Data' && c.ProjectRootNamespace === 'Shop.Data'
                        && c.UseFluentApiOnly === false && c.UseInflector === true && c.CodeGenerationMode === 6
                        && JSON.stringify(c.Tables) === JSON.stringify([{ Name: 'Customers', ObjectType: 0 }, { Name: 'Orders', ObjectType: 0 }, { Name: 'BigOrders', ObjectType: 3 }]);
                }, 30), read(config(ctx)));
                rec(ctx, 'written as Power Tools writes it: a byte order mark, three spaces, no connection string', read(config(ctx)).startsWith('﻿{') && /\n {3}"CodeGenerationMode": 6,/.test(read(config(ctx)))
                    && !/Data Source|shop\.db/.test(read(config(ctx))), read(config(ctx)).slice(0, 300));
                rec(ctx, 'the provider package is in the project', await t.until(() => /<PackageReference Include="Microsoft\.EntityFrameworkCore\.Sqlite" Version="10\./.test(read(join(data, 'Shop.Data.csproj'))), 120),
                    read(join(data, 'Shop.Data.csproj')));
                const done = await L.waitForToast(win, /The code of Shop\.Data was generated from the database; the choices are in efpt\.config\.json/, 60);
                rec(ctx, 'says it is done, and the tab is closed', !!done && !(await L.editorTabs(win)).some(tab => /Reverse Engineer/.test(tab)), JSON.stringify(await L.editorTabs(win)));
                await L.clearToasts(win);
                const build = await sh(ctx, `dotnet build "${join(data, 'Shop.Data.csproj')}" 2>&1`);
                rec(ctx, 'Shop.Data builds', /Build succeeded/.test(build) && / 0 Error\(s\)/.test(build), build.slice(-1500));
            }, ['the tab is Reverse Engineer: Shop.Data', 'a new configuration says where the choices go', 'SQL Server to start with (no provider package in the project), no Browse...',
                'SQLite has Browse... for the database file', 'Next waits for a connection string', 'efcpt is missing: install efcpt 10.x (the project targets ${tfm}) for the repository or globally',
                'the tables and the view of the database, grouped, all checked (a new configuration)', 'efcpt is installed globally (into the throwaway home), not into a tool manifest',
                'efcpt 10.x is in the tool manifest the install created', 'the filter keeps the matching objects', '3 of 4 selected', "the DbContext is named after shop.db, the namespace is the project's",
                'a name that is no C# identifier is refused, Generate waits', 'the sub-namespaces say what empty gives', 'asks before adding the provider package, with its version (EF Core 10)',
                'the entity classes are in Entities/, namespace Shop.Data.Entities', 'the DbContext is Data/ShopContext.cs, namespace Shop.Data.Data', 'with data annotations ([Key])',
                'no AuditLog (unchecked)', 'efpt.config.json has the choices and the three objects', 'written as Power Tools writes it: a byte order mark, three spaces, no connection string',
                'the provider package is in the project', 'says it is done, and the tab is closed', 'Shop.Data builds']),

        step(3, 'Refresh from Database: a column added to Customers goes into Customer.cs; efpt.config.json unchanged', 600,
            { do: 'Add a column Phone to Customers; **Shop.Data** > **Entity Framework** > **Refresh from Database**.', expect: 'Refresh from Database in the menu; `public string? Phone` in Customer.cs; efpt.config.json the same byte for byte; Shop.Data still builds.' },
            async ctx => {
                const t = tools(ctx);
                const { win, L } = ctx;
                const data = ctx.at('Shop.Data');
                const tree = await ctx.tree();
                await L.settle(win, tree);
                rec(ctx, 'Refresh from Database is in the menu now', await t.until(async () => (await L.menuLabels(win, tree, 'Shop.Data', 'Entity Framework')).includes('Refresh from Database'), 60),
                    JSON.stringify(await L.menuLabels(win, tree, 'Shop.Data', 'Entity Framework')));
                await win.keyboard.press('Escape');
                const before = read(config(ctx));
                const changed = sqlite(ctx, 'ALTER TABLE Customers ADD COLUMN Phone TEXT;');
                if (changed.status !== 0) throw new Error(`ALTER TABLE: ${changed.stderr}`);
                await efMenu(ctx, 'Refresh from Database');
                const customer = join(data, 'Entities', 'Customer.cs');
                rec(ctx, 'Refresh writes the new column into Customer.cs', await t.until(() => /public string\? Phone \{ get; set; \}/.test(read(customer)), 300), read(customer));
                rec(ctx, 'says so', !!await L.waitForToast(win, /The code of Shop\.Data was generated again from the database/, 60));
                rec(ctx, 'efpt.config.json stays the same byte for byte', read(config(ctx)) === before, read(config(ctx)).slice(0, 400));
                await L.clearToasts(win);
                const build = await sh(ctx, `dotnet build "${join(data, 'Shop.Data.csproj')}" 2>&1`);
                rec(ctx, 'Shop.Data still builds', /Build succeeded/.test(build) && / 0 Error\(s\)/.test(build), build.slice(-1500));
            }, ['Refresh from Database is in the menu now', 'Refresh writes the new column into Customer.cs', 'says so', 'efpt.config.json stays the same byte for byte', 'Shop.Data still builds']),

        step(4, 'The wizard again: the connection of this machine, the objects of the file, its options; Cancel', 300,
            { do: '**Reverse Engineer...** again; **Next**, **Next**; **Cancel**.', expect: 'SQLite with the connection string of this machine; AuditLog unticked, the rest ticked; Entities, Data, data annotations, ShopContext.' },
            async ctx => {
                const t = tools(ctx);
                const { win, L } = ctx;
                await efMenu(ctx, 'Reverse Engineer...');
                const wiz = await L.findFrame(win, /Database provider/, 60);
                await wiz.locator('#connection').waitFor({ timeout: 30000 });
                rec(ctx, 'the configuration is named, the connection of this machine is filled in (SQLite)', /with the choices in efpt\.config\.json/.test(await wiz.locator('.note').innerText())
                    && await wiz.locator('#connection').inputValue() === `Data Source=${ctx.at('shop.db')}` && /SQLite/.test(await wiz.locator('#provider').innerText()),
                    `${await wiz.locator('.note').innerText()} / ${await wiz.locator('#connection').inputValue()}`);
                await wiz.getByRole('button', { name: 'Next', exact: true }).click();
                await wiz.getByRole('heading', { name: 'Choose Database Objects' }).waitFor({ timeout: 120000 });
                const checked = await wiz.locator('ul.checklist li:has(input)').evaluateAll(items => items.map(li => `${li.textContent.trim()}${li.querySelector('input').checked ? ' [x]' : ' [ ]'}`));
                rec(ctx, 'the objects of the file are checked, AuditLog is not', JSON.stringify(checked) === JSON.stringify(['AuditLog [ ]', 'Customers [x]', 'Orders [x]', 'BigOrders [x]']), JSON.stringify(checked));
                await wiz.getByRole('button', { name: 'Next', exact: true }).click();
                await wiz.getByRole('heading', { name: 'Options' }).waitFor({ timeout: 15000 });
                rec(ctx, 'with its options', await wiz.locator('#entitiesPath').inputValue() === 'Entities' && await wiz.locator('#contextPath').inputValue() === 'Data'
                    && await wiz.locator('#data-annotations').isChecked() && await wiz.locator('#contextName').inputValue() === 'ShopContext', await wiz.locator('#entitiesPath').inputValue());
                await wiz.getByRole('button', { name: 'Cancel', exact: true }).click();
                rec(ctx, 'Cancel closes the tab', await t.until(async () => !(await L.editorTabs(win)).some(tab => /Reverse Engineer/.test(tab)), 15), JSON.stringify(await L.editorTabs(win)));
            }, ['the configuration is named, the connection of this machine is filled in (SQLite)', 'the objects of the file are checked, AuditLog is not', 'with its options', 'Cancel closes the tab']),
    ],
};
