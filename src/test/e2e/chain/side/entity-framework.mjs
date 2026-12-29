// Side tour S-entity-framework: the forms of the Entity Framework commands with EF Core (docs/entity-framework.md), on a copy of
// src/__fixtures__/entity-framework: Shop.Web (a web project with SQLite and two DbContexts), Shop.Data (a library with a third DbContext that
// configures itself) and Shop.Plain (no Entity Framework). SQLite, no database server; dotnet-ef is a local tool in the copy's tool manifest
// (installed through the question, Install for this Repository). Lift and shift of check-entity-framework.mjs (migration package P10): one
// step per part of the check, each check(...) a `rec` of its label (helpers/p10.mjs).
//
// Fixtures -> how they enter the chain: `fixture:entity-framework`, a folder of its own (the forms remember their choices per solution in
// the workspace state, which a fresh folder starts empty); a HOME of its own (`ownHome`: no user NuGet.Config, no global tools; the packages
// folder is the runs' shared one); PATH without a dotnet-ef of the machine, as the check. Without the C# extension, as the check ran.
import { existsSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ownHomeEnv } from '../runner/fixtures.mjs';
import { DOTNET_NO_SPACE, labels, na, pathWithoutDotnetEf, read, rec, sh, tools } from '../helpers/p10.mjs';

const ID = 'S-entity-framework';
const FORM_OPENS = '(the form ${title}: ${project} opens)';
const migrations = (ctx, project = 'Shop.Web') => { const dir = ctx.at(project, 'Migrations'); return existsSync(dir) ? readdirSync(dir) : []; };
const migrationFile = (ctx, name, project = 'Shop.Web') => migrations(ctx, project).find(f => new RegExp(`^\\d+_${name}\\.cs$`).test(f));
const migrationId = (ctx, name) => migrationFile(ctx, name)?.replace(/\.cs$/, '');
/** The migrations of ShopContext with whether they are applied, from the tool itself */
async function efList(ctx) {
    // in Shop.Web: the connection string's shop.db is relative to the working folder
    const out = await sh(ctx, `dotnet ef migrations list --json --prefix-output --no-build --project "${ctx.at('Shop.Web', 'Shop.Web.csproj')}" --context Shop.Web.ShopContext 2>&1`, { cwd: 'Shop.Web' });
    try { return JSON.parse(out.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5)).join('\n')); } catch { return out; }
}
const manifestVersion = ctx => {
    const file = [ctx.at('dotnet-tools.json'), ctx.at('.config', 'dotnet-tools.json')].find(f => existsSync(f));
    try { return file && JSON.parse(read(file)).tools['dotnet-ef'].version; } catch { return undefined; }
};
const openForm = (ctx, project, item, title) => tools(ctx).openForm(project, item, title, { label: FORM_OPENS });

/** Add Migration on Shop.Web with ShopContext, through the form */
async function addMigration(ctx, name) {
    const t = tools(ctx);
    const form = await openForm(ctx, 'Shop.Web', 'Add Migration...', 'Add Migration');
    await t.contextsListed(form);
    if (!/ShopContext/.test(await t.selected(form, 'context'))) await t.choose(form, 'context', 'Shop.Web.ShopContext');
    await form.locator('#name').fill(name);
    await form.locator('#name').press('Enter');
    await t.closed('Add Migration: Shop\\.Web', 120);
    rec(ctx, '(migration ${name} is added)', await t.until(() => !!migrationFile(ctx, name), 180), `${name}: ${JSON.stringify(migrations(ctx))}`);
    await t.until(t.taskEnded, 60);
}
/** A property more in Product, so the next migration has something to do */
const changeModel = (ctx, property) => {
    const file = ctx.at('Shop.Web', 'ShopContext.cs');
    writeFileSync(file, read(file).replace('    public string Name { get; set; } = "";\n', `    public string Name { get; set; } = "";\n    public int ${property} { get; set; }\n`));
};

const step = (n, title, budget, tour, run, list) => ({
    id: `${ID}.${n}`, title, budget, tour: { doc: 'docs/entity-framework.md', ...tour }, run, expect: labels(list),
});

export default {
    id: ID, title: 'Entity Framework Core: the forms', from: 'fixture:entity-framework',
    leaves: 'Shop with migrations of Shop.Web and Shop.Data, dotnet-ef 10 in the tool manifest, Shop.Data unloaded',
    launch: { ownHome: true, env: { PATH: pathWithoutDotnetEf() } },
    steps: [
        step(1, 'The fixture restores; the Solution Explorer shows Shop', 420, { do: 'Run `dotnet restore Shop.slnx`; expand **Shop**.', expect: 'The three projects restore.' },
            async ctx => {
                const restore = await sh(ctx, 'dotnet restore Shop.slnx 2>&1');
                rec(ctx, 'the fixture restores', /Restored|up-to-date/.test(restore) && !/error/i.test(restore), restore.slice(-800));
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Shop']);
                await ctx.L.settle(ctx.win, tree);
            }, ['the fixture restores']),

        step(2, 'Without dotnet-ef: Add Migration... asks to install it; Cancel installs nothing and the form says so', 300,
            { do: 'Right-click **Shop.Web** > **Entity Framework** > **Add Migration...**; answer **Cancel**; click **Cancel** in the form.', expect: 'The question names dotnet-ef 10.x (the project\'s EF Core 10); no tool manifest; the form says dotnet-ef is not installed.' },
            async ctx => {
                const t = tools(ctx);
                const form = await openForm(ctx, 'Shop.Web', 'Add Migration...', 'Add Migration');
                // The same install as every tool (Manage .NET Tools): for the repository's tool manifest or globally; Cancel installs nothing
                const question = await ctx.L.modal(ctx.win, 120);
                rec(ctx, "looking for the DbContexts, a question says Entity Framework needs dotnet-ef and names the version of the project's EF Core major",
                    !!question && /need dotnet-ef\. Install dotnet-ef 10\.(\d+\.\d+|x) \(matches the project's EF Core 10\)\?/.test(question.text), question?.text ?? '');
                rec(ctx, 'and offers to install it for the repository or globally', !!question && ['Install for this Repository', 'Install Globally'].every(b => question.buttons.includes(b)), JSON.stringify(question?.buttons));
                if (question) await question.press('Cancel');
                rec(ctx, 'nothing is installed (no tool manifest)', !existsSync(ctx.at('dotnet-tools.json')) && !existsSync(ctx.at('.config', 'dotnet-tools.json')));
                await t.eventually('the form says dotnet-ef is not installed', () => t.formText(form), text => /dotnet-ef is not installed/.test(text), { timeout: 10000 });
                await form.getByRole('button', { name: 'Cancel', exact: true }).click();
                rec(ctx, 'Cancel closes the form', await t.closed('Add Migration: Shop\\.Web', 15));
                await ctx.L.clearToasts(ctx.win);
            }, [FORM_OPENS, "looking for the DbContexts, a question says Entity Framework needs dotnet-ef and names the version of the project's EF Core major",
                'and offers to install it for the repository or globally', 'nothing is installed (no tool manifest)', 'the form says dotnet-ef is not installed', 'Cancel closes the form']),

        step(3, 'Install for this Repository: the form lists the DbContexts; the name is checked', 600,
            { do: 'Open **Add Migration...** again, answer **Install for this Repository**; type "Add Orders", "1Orders", "AddOrders"; **Cancel**.', expect: 'dotnet-ef 10.x in the tool manifest; ShopContext and AuditContext listed; a name that is no class name is refused.' },
            async ctx => {
                const t = tools(ctx);
                const form = await openForm(ctx, 'Shop.Web', 'Add Migration...', 'Add Migration');
                const question = await ctx.L.modal(ctx.win, 120);
                rec(ctx, 'the question to install dotnet-ef 10.x again', !!question && /Install dotnet-ef 10\./.test(question.text), question?.text ?? '');
                await question?.press('Install for this Repository');
                rec(ctx, 'the form lists the two DbContexts of Shop.Web after the install', await t.contextsListed(form, 300) && await form.locator('#context').count() === 1, await t.formText(form));
                rec(ctx, "dotnet-ef 10.x is in the tool manifest the install created (the project's EF Core major)", /^10\./.test(manifestVersion(ctx) ?? ''), String(manifestVersion(ctx)));
                rec(ctx, 'the name is asked first and Run waits for it', /Enter a name/.test(await t.formText(form)) && await t.runButton(form).isDisabled(), await t.formText(form));
                await form.locator('#name').fill('Add Orders');
                await t.eventually('a name with a space is refused: it becomes a class name', () => t.formText(form), text => /Use letters, digits and underscores, not starting with a digit/.test(text));
                await form.locator('#name').fill('1Orders');
                rec(ctx, 'a name starting with a digit is refused, Run stays disabled', await t.runButton(form).isDisabled());
                await form.locator('#name').fill('AddOrders');
                await t.eventually('a class name is taken', () => t.runButton(form).isEnabled({ timeout: 1000 }));
                await form.getByRole('button', { name: 'Cancel', exact: true }).click();
                await t.closed('Add Migration: Shop\\.Web', 15);
                rec(ctx, 'Cancel: no migration', migrations(ctx).length === 0, JSON.stringify(migrations(ctx)));
            }, [FORM_OPENS, 'the question to install dotnet-ef 10.x again', 'the form lists the two DbContexts of Shop.Web after the install',
                "dotnet-ef 10.x is in the tool manifest the install created (the project's EF Core major)", 'the name is asked first and Run waits for it',
                'a name with a space is refused: it becomes a class name', 'a name starting with a digit is refused, Run stays disabled', 'a class name is taken', 'Cancel: no migration']),

        step(4, 'The Entity Framework submenu of Shop.Web, Shop.Plain and Shop.Data', 120,
            { do: 'Open the context menus of **Shop.Web**, **Shop.Plain** and **Shop.Data** > **Entity Framework**.', expect: 'Shop.Web: Reverse Engineer... and the ten dotnet ef commands; Shop.Plain: Reverse Engineer... only; Shop.Data has the submenu.' },
            async ctx => {
                const tree = await ctx.tree();
                const webMenu = await ctx.L.menuLabels(ctx.win, tree, 'Shop.Web', 'Entity Framework');
                rec(ctx, 'Shop.Web has the Entity Framework submenu with Reverse Engineer... and the ten dotnet ef commands, each opening a form (...)',
                    ['Reverse Engineer...', 'Add Migration...', 'List Migrations...', 'Update Database...', 'Generate SQL Script...', 'Bundle Migrations...', 'Remove Last Migration...',
                        'Check Pending Model Changes...', 'DbContext Info...', 'Optimize DbContext...', 'Drop Database...']
                        .every(l => webMenu.includes(l)) && !webMenu.includes('Refresh from Database'), JSON.stringify(webMenu));
                rec(ctx, 'no Update Database to Migration... (Update Database... has the target) and no Enable Migrations... (EF6)',
                    !webMenu.includes('Update Database to Migration...') && !webMenu.includes('Enable Migrations...'), JSON.stringify(webMenu));
                const plain = await ctx.L.menuLabels(ctx.win, tree, 'Shop.Plain', 'Entity Framework');
                rec(ctx, 'Shop.Plain (C#, no Entity Framework package) has the submenu with Reverse Engineer... only', JSON.stringify(plain) === JSON.stringify(['Reverse Engineer...']), JSON.stringify(plain));
                const data = await ctx.L.menuLabels(ctx.win, tree, 'Shop.Data');
                rec(ctx, 'Shop.Data (the library with the package) has it', data.includes('Entity Framework'), JSON.stringify(data));
            }, ['Shop.Web has the Entity Framework submenu with Reverse Engineer... and the ten dotnet ef commands, each opening a form (...)',
                'no Update Database to Migration... (Update Database... has the target) and no Enable Migrations... (EF6)',
                'Shop.Plain (C#, no Entity Framework package) has the submenu with Reverse Engineer... only', 'Shop.Data (the library with the package) has it']),

        step(5, 'dotnet-ef 9 in the manifest; Add Migration... on the library Shop.Data: the major note, the startup project in the form, Run', 900,
            { do: 'Put dotnet-ef 9 into the tool manifest; right-click **Shop.Data** > **Entity Framework** > **Add Migration...**; **Update to 10.x**; name Inventory, **Run**; pick **Shop.Web** as startup project, **Shop.Data.InventoryContext**, **Run**.', expect: 'The note about EF Core 10; "Shop.Data cannot start" until a startup project is picked; the migration in Shop.Data; the terminal ran the command line the form showed.' },
            async ctx => {
                const t = tools(ctx);
                // Then dotnet-ef of another major than the project's EF Core in the manifest the install wrote (a repository that kept an old one)
                const downgrade = await sh(ctx, 'dotnet tool update dotnet-ef --version 9.0.* --allow-downgrade 2>&1');
                rec(ctx, '(dotnet-ef 9 is put into the tool manifest)', /successfully|was reinstalled|downgraded/i.test(downgrade), downgrade.slice(-800));
                const form = await openForm(ctx, 'Shop.Data', 'Add Migration...', 'Add Migration');
                // dotnet-ef 9 in the manifest, EF Core 10 in the project: the note once per workspace, Update writes the newest 10.x into the manifest
                const note = await ctx.L.modal(ctx.win, 120);
                rec(ctx, "a note says the installed dotnet-ef has another major than the project's EF Core",
                    !!note && /dotnet-ef 9\.0\.\d+ is installed; the project uses EF Core 10\./.test(note.text), note?.text ?? '');
                rec(ctx, 'with Update to 10.x and Not Now', !!note && ['Update to 10.x', 'Not Now'].every(b => note.buttons.includes(b)), JSON.stringify(note?.buttons));
                if (note) await note.press('Update to 10.x');
                rec(ctx, 'Update writes dotnet-ef 10 into the tool manifest', await t.until(() => /^10\./.test(manifestVersion(ctx) ?? ''), 180), String(manifestVersion(ctx)));
                await t.contextsListed(form);
                rec(ctx, 'no startup project in the solution: the form starts with none', /\(none: the DbContext project starts itself\)/.test(await t.selected(form, 'startupProject')), await t.selected(form, 'startupProject'));
                await form.locator('#name').fill('Inventory');
                await t.runButton(form).click();
                await t.eventually('Run says the library cannot start and to pick a startup project', () => t.formText(form),
                    text => /Shop\.Data cannot start\. Pick the project that starts your application as startup project\./.test(text), { timeout: 60000 });
                await t.choose(form, 'startupProject', 'Shop.Web');
                await t.eventually('the command line has --startup-project now', () => t.commandLine(form), text => /--startup-project \S*Shop\.Web\.csproj/.test(text), { timeout: 30000 });
                await t.contextsListed(form);
                // The startup project's services have the web project's contexts; the library's own is found in its assembly
                if (await form.locator('#context').count()) await t.choose(form, 'context', 'Shop.Data.InventoryContext');
                await t.eventually('and the DbContext picked', () => t.commandLine(form), text => /--context Shop\.Data\.InventoryContext/.test(text), { timeout: 15000 });
                const shown = (await t.commandLine(form)).replace(/\s+/g, '');
                await t.runButton(form).click();
                rec(ctx, 'Run closes the form', await t.closed('Add Migration: Shop\\.Data', 120));
                rec(ctx, "the library's migration files appear", await t.until(() => !!migrationFile(ctx, 'Inventory', 'Shop.Data'), 180), JSON.stringify(migrations(ctx, 'Shop.Data')));
                await t.until(t.taskEnded, 60);
                const text = (await t.wholeTerminal()).replace(/\s+/g, '');
                rec(ctx, 'the terminal ran the command line the form showed', text.includes(shown.replace(/^dotnet/, '')) && new RegExp(String.raw`efmigrationsaddInventory--project\S*Shop\.Data\.csproj--startup-project\S*Shop\.Web\.csproj--contextShop\.Data\.InventoryContext`).test(text),
                    `${shown}\n${text.slice(-800)}`);
            }, ['(dotnet-ef 9 is put into the tool manifest)', FORM_OPENS, "a note says the installed dotnet-ef has another major than the project's EF Core", 'with Update to 10.x and Not Now',
                'Update writes dotnet-ef 10 into the tool manifest', 'no startup project in the solution: the form starts with none', 'Run says the library cannot start and to pick a startup project',
                'the command line has --startup-project now', 'and the DbContext picked', 'Run closes the form', "the library's migration files appear", 'the terminal ran the command line the form showed']),

        step(6, 'Add Migration... on Shop.Web: the command line follows the DbContext; Enter runs it; the migration opens; the form remembers', 600,
            { do: 'Right-click **Shop.Web** > **Entity Framework** > **Add Migration...**; name Initial, pick **AuditContext** then **ShopContext**; press **Enter**; open the form again.', expect: '`dotnet ef migrations add Initial --project ... --context Shop.Web.ShopContext` without --startup-project; the new migration opens (not its Designer file); the form opens with ShopContext and Shop.Web.' },
            async ctx => {
                const t = tools(ctx);
                const form = await openForm(ctx, 'Shop.Web', 'Add Migration...', 'Add Migration');
                await t.contextsListed(form);
                await form.locator('#name').fill('Initial');
                await t.choose(form, 'context', 'Shop.Web.AuditContext');
                await t.eventually('the command line follows the DbContext picked', () => t.commandLine(form), text => /--context Shop\.Web\.AuditContext/.test(text), { timeout: 15000 });
                await t.choose(form, 'context', 'Shop.Web.ShopContext');
                await t.eventually('(and back)', () => t.commandLine(form), text => /ef migrations add Initial --project \S*Shop\.Web\.csproj --context Shop\.Web\.ShopContext/.test(text), { timeout: 15000 });
                rec(ctx, 'a web project is its own startup project (no --startup-project), although Shop.Web was the startup project used last', !/--startup-project/.test(await t.commandLine(form)), await t.commandLine(form));
                await form.locator('#name').press('Enter');
                rec(ctx, 'Enter runs it: the form closes', await t.closed('Add Migration: Shop\\.Web', 120));
                rec(ctx, 'the migration files appear', await t.until(() => !!migrationFile(ctx, 'Initial') && migrations(ctx).some(f => /ShopContextModelSnapshot\.cs$/.test(f)), 180), JSON.stringify(migrations(ctx)));
                await t.until(t.taskEnded, 60);
                // Like Visual Studio's Add-Migration (#157): the new migration opens, not its Designer file
                await t.eventually('the new migration opens in the editor (the active tab), not its .Designer.cs',
                    async () => (await ctx.win.locator('.editor-group-container.active .tabs-container .tab.active .label-name').first().textContent({ timeout: 1000 }).catch(() => ''))?.trim(),
                    tab => tab === migrationFile(ctx, 'Initial'), { timeout: 30000 });
                rec(ctx, 'no tab of the Designer file', !(await ctx.L.editorTabs(ctx.win)).some(tab => /\.Designer\.cs$/.test(tab)), JSON.stringify(await ctx.L.editorTabs(ctx.win)));
                // read after the tab checks: reading the whole buffer focuses the terminal
                const text = await t.wholeTerminal();
                rec(ctx, 'the terminal ran dotnet ef migrations add with the project and the context', new RegExp(String.raw`${ctx.L.DOTNET_IN_TERMINAL} ef migrations add Initial --project \S*Shop\.Web\.csproj --context Shop\.Web\.ShopContext`).test(text), text.slice(-800));

                const again = await openForm(ctx, 'Shop.Web', 'Add Migration...', 'Add Migration');
                await t.contextsListed(again);
                rec(ctx, 'opened again: the DbContext used last is prefilled, the name is empty', /Shop\.Web\.ShopContext/.test(await t.selected(again, 'context')) && await again.locator('#name').inputValue() === '',
                    `${await t.selected(again, 'context')} / ${await again.locator('#name').inputValue()}`);
                rec(ctx, 'and the startup project used last in the solution', /Shop\.Web/.test(await t.selected(again, 'startupProject')), await t.selected(again, 'startupProject'));
                await again.getByRole('button', { name: 'Cancel', exact: true }).click();
                await t.closed('Add Migration: Shop\\.Web', 15);
            }, [FORM_OPENS, 'the command line follows the DbContext picked', '(and back)', 'a web project is its own startup project (no --startup-project), although Shop.Web was the startup project used last',
                'Enter runs it: the form closes', 'the migration files appear',
                'the new migration opens in the editor (the active tab), not its .Designer.cs', 'no tab of the Designer file', 'the terminal ran dotnet ef migrations add with the project and the context',
                'opened again: the DbContext used last is prefilled, the name is empty', 'and the startup project used last in the solution']),

        step(7, 'Update Database... to the last migration: no question; shop.db with the migration applied', 420,
            { do: 'Right-click **Shop.Web** > **Entity Framework** > **Update Database...**; **Run**.', expect: 'The target is (last migration); shop.db is created with Initial applied.' },
            async ctx => {
                const t = tools(ctx);
                await ctx.L.runCommand(ctx.win, 'View: Close All Editors');
                const form = await openForm(ctx, 'Shop.Web', 'Update Database...', 'Update Database');
                await t.contextsListed(form);
                rec(ctx, 'the target is the last migration', /\(last migration\)/.test(await t.selected(form, 'target')), await t.selected(form, 'target'));
                await t.runButton(form).click();
                const ask = await ctx.L.modal(ctx.win, 5);
                rec(ctx, 'forward: no question', !ask, ask?.text);
                rec(ctx, 'then the database exists', await t.until(() => existsSync(ctx.at('Shop.Web', 'shop.db')), 180), readdirSync(ctx.at('Shop.Web')).join(', '));
                await t.until(t.taskEnded, 60);
                const list = await efList(ctx);
                rec(ctx, 'with the migration applied', Array.isArray(list) && list.length === 1 && list[0].applied === true, JSON.stringify(list).slice(0, 800));
            }, [FORM_OPENS, 'the target is the last migration', 'forward: no question', 'then the database exists', 'with the migration applied']),

        step(8, 'Remove Last Migration...: EF\'s message on an applied migration; an unapplied one goes', 900,
            { do: 'Right-click **Shop.Web** > **Entity Framework** > **Remove Last Migration...**, **Run**; add a migration Unwanted, then remove it.', expect: '"has already been applied to the database" for Initial, which stays; Unwanted is deleted.' },
            async ctx => {
                const t = tools(ctx);
                const form = await openForm(ctx, 'Shop.Web', 'Remove Last Migration...', 'Remove Migration');
                await t.contextsListed(form);
                rec(ctx, 'Force is off', !await form.locator('#force').isChecked());
                await t.runButton(form).click();
                rec(ctx, "an applied migration: EF's message in the terminal", await t.until(async () => /has already been applied to the database/.test(await t.terminal()), 180), (await t.terminal()).slice(-800));
                rec(ctx, 'and its files stay', !!migrationFile(ctx, 'Initial'), JSON.stringify(migrations(ctx)));
                // A migration that is not applied goes
                await addMigration(ctx, 'Unwanted');
                const again = await openForm(ctx, 'Shop.Web', 'Remove Last Migration...', 'Remove Migration');
                await t.contextsListed(again);
                await t.runButton(again).click();
                rec(ctx, 'Remove Last Migration deletes a migration that is not applied', await t.until(() => !migrationFile(ctx, 'Unwanted'), 180), JSON.stringify(migrations(ctx)));
                rec(ctx, 'the applied one stays', !!migrationFile(ctx, 'Initial'), JSON.stringify(migrations(ctx)));
                await t.until(t.taskEnded, 60);
            }, [FORM_OPENS, 'Force is off', "an applied migration: EF's message in the terminal", 'and its files stay', '(migration ${name} is added)',
                'Remove Last Migration deletes a migration that is not applied', 'the applied one stays']),

        step(9, 'The generated migrations build', 420,
            { do: 'Run `dotnet build Shop.slnx`.', expect: 'The solution builds with the migrations of Shop.Web and Shop.Data.' },
            async ctx => {
                const out = await sh(ctx, 'dotnet build Shop.slnx 2>&1');
                rec(ctx, 'dotnet build of the solution with the migrations of Shop.Web and Shop.Data', /Build succeeded/.test(out) && /\b0 Error\(s\)|0 error/.test(out), out.slice(-1500));
            }, ['dotnet build of the solution with the migrations of Shop.Web and Shop.Data']),

        step(10, 'Generate SQL Script...: From (initial), To the migrations, Run: an unsaved SQL editor; Idempotent on SQLite refused; no migrations of AuditContext', 1200,
            { do: 'Add the migrations AddPrice and AddStock; **Generate SQL Script...** to AddStock, **Run**; again with **Idempotent**; pick **AuditContext**.', expect: 'An untitled SQL editor with CREATE TABLE "Products"; EF\'s message that idempotent scripts are not supported for SQLite; "No migrations found yet".' },
            async ctx => {
                const t = tools(ctx);
                const { win } = ctx;
                changeModel(ctx, 'Price');
                await addMigration(ctx, 'AddPrice');
                changeModel(ctx, 'Stock');
                await addMigration(ctx, 'AddStock');
                await ctx.L.clearToasts(win);
                const form = await openForm(ctx, 'Shop.Web', 'Generate SQL Script...', 'Generate SQL Script');
                await t.contextsListed(form);
                rec(ctx, 'the migrations are listed', await t.until(async () => !/Reading the migrations/.test(await t.formText(form)), 180), await t.formText(form));
                rec(ctx, 'From: (initial) to start with', /\(initial: the empty database\)/.test(await t.selected(form, 'from')), await t.selected(form, 'from'));
                await form.locator('#to').click();
                const toOptions = await form.getByRole('option').allInnerTexts();
                rec(ctx, 'To: the last migration first, then the migrations oldest first', toOptions[0] === '(last migration)' && toOptions[1] === 'Initial' && toOptions.at(-1) === 'AddStock', JSON.stringify(toOptions));
                await form.getByRole('option', { name: 'AddStock', exact: true }).click();
                rec(ctx, 'not idempotent to start with; no output file (an unsaved editor)', !await form.locator('#idempotent').isChecked() && await form.locator('#output').inputValue() === '');
                await t.eventually('the command line', () => t.commandLine(form), text => new RegExp(`ef migrations script 0 ${migrationId(ctx, 'AddStock')} --project`).test(text), { timeout: 15000 });
                await t.runButton(form).click();
                const editor = win.locator('.editor-instance .view-lines').first();
                // Monaco draws spaces as no-break spaces
                const editorText = () => editor.innerText().then(text => text.replace(/\u00a0/g, ' '), () => '');
                const opened = await t.until(async () => /CREATE TABLE/.test(await editorText()), 180);
                // An untitled editor is labelled with its first line; its resource is untitled:Untitled-N and it is dirty
                const tab = win.locator('.tabs-container .tab.active').first();
                const tabState = { resource: await tab.getAttribute('data-resource-name').catch(() => ''), title: await tab.getAttribute('aria-label').catch(() => ''), dirty: /\bdirty\b/.test(await tab.getAttribute('class').catch(() => '') ?? '') };
                rec(ctx, 'an unsaved SQL editor with CREATE TABLE opens', opened && tabState.dirty && /Untitled-\d/.test(`${tabState.resource} ${tabState.title}`),
                    `${JSON.stringify(tabState)}: ${(await editorText()).slice(0, 400)}`);
                const language = (await win.locator('.statusbar [id$="status.editor.mode"]').innerText().catch(() => '')).trim();
                rec(ctx, 'in the SQL language', /SQL/.test(language), language);
                rec(ctx, 'from the empty database: it creates the Products table of the first migration', /CREATE TABLE "Products"/.test(await editorText()), (await editorText()).slice(0, 600));
                await win.keyboard.press('Control+k');
                await win.keyboard.press('w');
                await (await ctx.L.modal(win, 3))?.press("Don't Save");

                // Idempotent on SQLite: EF refuses, the form says why
                const again = await openForm(ctx, 'Shop.Web', 'Generate SQL Script...', 'Generate SQL Script');
                await t.contextsListed(again);
                await again.locator('#idempotent').check();
                await t.runButton(again).click();
                await t.eventually("Idempotent on SQLite: EF's message in the form", () => again.getByRole('alert').innerText({ timeout: 1000 }).catch(() => ''),
                    text => /Generate SQL Script failed for Shop\.Web/.test(text) && /not currently supported for SQLite/.test(text), { timeout: 180000 });
                // A DbContext without migrations
                await t.choose(again, 'context', 'Shop.Web.AuditContext');
                await t.eventually('AuditContext: the form found no migrations', () => t.formText(again), text => /No migrations found yet/.test(text), { timeout: 180000 });
                await again.getByRole('button', { name: 'Cancel', exact: true }).click();
                await ctx.L.clearToasts(win);
            }, ['(migration ${name} is added)', FORM_OPENS, 'the migrations are listed', 'From: (initial) to start with', 'To: the last migration first, then the migrations oldest first',
                'not idempotent to start with; no output file (an unsaved editor)', 'the command line', 'an unsaved SQL editor with CREATE TABLE opens', 'in the SQL language',
                'from the empty database: it creates the Products table of the first migration', "Idempotent on SQLite: EF's message in the form", 'AuditContext: the form found no migrations']),

        step(11, 'List Migrations... on a fresh clone (dotnet-ef not restored here): the form restores it; the terminal lists the migrations, (Pending) after the applied one', 600,
            { do: 'Take dotnet-ef out of the packages folder; right-click **Shop.Web** > **Entity Framework** > **List Migrations...**; **Run**.', expect: 'dotnet-ef restored from the tool manifest; `dotnet ef migrations list` shows Initial, then AddPrice and AddStock (Pending).' },
            async ctx => {
                const t = tools(ctx);
                // A fresh clone: the manifest lists dotnet-ef but this machine has not restored it; the form restores it first. (The packages
                // folder is the runs' shared one: the old one is put back below if the form did not restore it, else deleted)
                const toolFolder = join(ownHomeEnv(ctx.ws).NUGET_PACKAGES, 'dotnet-ef');
                const moved = `${toolFolder}.moved-${process.pid}`;
                if (existsSync(toolFolder)) renameSync(toolFolder, moved);
                try {
                    const form = await openForm(ctx, 'Shop.Web', 'List Migrations...', 'List Migrations');
                    await t.contextsListed(form);
                    rec(ctx, 'dotnet-ef was restored from the tool manifest first (not installed again)', existsSync(toolFolder), existsSync(toolFolder) ? readdirSync(toolFolder).join(', ') : `no ${toolFolder}`);
                    if (!/ShopContext/.test(await t.selected(form, 'context'))) await t.choose(form, 'context', 'Shop.Web.ShopContext');
                    rec(ctx, 'a connection string can be given (optional)', await form.locator('#connection').inputValue() === '');
                    const recorded = t.recordTerminal();
                    await t.runButton(form).click();
                    // Initial is applied, AddPrice and AddStock are not
                    const listed = await t.until(async () => new RegExp(`${migrationId(ctx, 'AddStock')} \\(Pending\\)`).test(await t.terminal()), 180);
                    await t.until(t.taskEnded, 60);
                    const text = await t.terminal();
                    const all = await recorded();
                    rec(ctx, 'the terminal ran dotnet ef migrations list with the project and the context',
                        new RegExp(String.raw`${DOTNET_NO_SPACE}efmigrationslist--project\S*?Shop\.Web\.csproj--contextShop\.Web\.ShopContext`, 'i').test(all), all.slice(-800));
                    rec(ctx, 'and lists the migrations, (Pending) after those the database does not have',
                        listed && new RegExp(`${migrationId(ctx, 'Initial')}(?! \\(Pending)`).test(text) && new RegExp(`${migrationId(ctx, 'AddPrice')} \\(Pending\\)`).test(text), text.slice(-800));
                } finally {
                    if (existsSync(moved)) {
                        if (existsSync(toolFolder)) rmSync(moved, { recursive: true, force: true });
                        else renameSync(moved, toolFolder);
                    }
                }
            }, [FORM_OPENS, 'dotnet-ef was restored from the tool manifest first (not installed again)', 'a connection string can be given (optional)',
                'the terminal ran dotnet ef migrations list with the project and the context', 'and lists the migrations, (Pending) after those the database does not have']),

        step(18, '#175: Check Pending Model Changes... (no changes, then a property without a migration) and DbContext Info...', 900,
            { do: 'Right-click **Shop.Web** > **Entity Framework** > **Check Pending Model Changes...**, **Run**; add a property to Product and run it again; then **DbContext Info...**, **Run**.', expect: 'No changes: a notification says so; with the new property: the warning, and EF\'s own words in the terminal; DbContext Info shows the type, the provider and the data source.' },
            async ctx => {
                const t = tools(ctx);
                const check175 = async () => {
                    const form = await openForm(ctx, 'Shop.Web', 'Check Pending Model Changes...', 'Check Pending Model Changes');
                    await t.contextsListed(form);
                    if (!/ShopContext/.test(await t.selected(form, 'context'))) await t.choose(form, 'context', 'Shop.Web.ShopContext');
                    await t.eventually('(the command line: dotnet ef migrations has-pending-model-changes)', () => t.commandLine(form),
                        text => /ef migrations has-pending-model-changes --project \S*Shop\.Web\.csproj --context Shop\.Web\.ShopContext/.test(text), { timeout: 15000 });
                    await ctx.L.clearToasts(ctx.win);
                    const recorded = t.recordTerminal();
                    await t.runButton(form).click();
                    const toast = await ctx.L.waitForToast(ctx.win, /The model of Shop\.Web has/, 240);
                    await t.until(t.taskEnded, 60);
                    return { toast: toast ? (await toast.innerText()).replace(/\s+/g, ' ') : '', terminal: await recorded() };
                };
                const clean = await check175();
                rec(ctx, 'the model has no changes since the last migration: the notification says so', /The model of Shop\.Web has no changes since the last migration\./.test(clean.toast), clean.toast || 'no notification');
                rec(ctx, 'the terminal ran dotnet ef migrations has-pending-model-changes with the project and the context',
                    new RegExp(String.raw`${DOTNET_NO_SPACE}efmigrationshas-pending-model-changes--project\S*?Shop\.Web\.csproj--contextShop\.Web\.ShopContext`, 'i').test(clean.terminal), clean.terminal.slice(-800));
                const file = ctx.at('Shop.Web', 'ShopContext.cs');
                const before = read(file);
                changeModel(ctx, 'Rating');
                let changed;
                try { changed = await check175(); } finally { writeFileSync(file, before); }
                rec(ctx, 'a property without a migration: the warning says the model has changes that no migration has yet',
                    /The model of Shop\.Web has changes that no migration has yet, or the check failed/.test(changed.toast), changed.toast || 'no notification');
                rec(ctx, "and the terminal has EF's own words", /Changeshavebeenmadetothemodelsincethelastmigration/i.test(changed.terminal), changed.terminal.slice(-800));

                const form = await openForm(ctx, 'Shop.Web', 'DbContext Info...', 'DbContext Info');
                await t.contextsListed(form);
                if (!/ShopContext/.test(await t.selected(form, 'context'))) await t.choose(form, 'context', 'Shop.Web.ShopContext');
                const recorded = t.recordTerminal();
                await t.runButton(form).click();
                rec(ctx, 'DbContext Info: the form closes, the command runs in a task', await t.closed('DbContext Info: Shop\\.Web', 60));
                const flat = async () => (await t.terminal()).replace(/\s+/g, '');
                rec(ctx, 'the terminal shows the type, the provider and the data source', await t.until(async () => /Type:Shop\.Web\.ShopContext/.test(await flat())
                    && /Providername:Microsoft\.EntityFrameworkCore\.Sqlite/i.test(await flat()) && /Datasource:\S*shop\.db/i.test(await flat()), 240), (await t.terminal()).slice(-800));
                await t.until(t.taskEnded, 60);
                const text = await recorded();
                rec(ctx, 'the terminal ran dotnet ef dbcontext info with the project and the context',
                    new RegExp(String.raw`${DOTNET_NO_SPACE}efdbcontextinfo--project\S*?Shop\.Web\.csproj--contextShop\.Web\.ShopContext`, 'i').test(text), text.slice(-800));
            }, [FORM_OPENS, '(the command line: dotnet ef migrations has-pending-model-changes)', 'the model has no changes since the last migration: the notification says so',
                'the terminal ran dotnet ef migrations has-pending-model-changes with the project and the context',
                'a property without a migration: the warning says the model has changes that no migration has yet', "and the terminal has EF's own words",
                'DbContext Info: the form closes, the command runs in a task', 'the terminal shows the type, the provider and the data source',
                'the terminal ran dotnet ef dbcontext info with the project and the context']),

        step(12, 'Update Database... with a target: applied / not applied; forward without a question; back asks, Cancel does nothing', 600,
            { do: 'Right-click **Shop.Web** > **Entity Framework** > **Update Database...**; target **AddStock (not applied)**, **Run**; again with **Initial (applied)**, **Run**, **Cancel**.', expect: 'The list: (last migration), Initial (applied), AddPrice and AddStock (not applied), (initial...); the database goes to AddStock; back asks "This reverts the database to Initial".' },
            async ctx => {
                const t = tools(ctx);
                const form = await openForm(ctx, 'Shop.Web', 'Update Database...', 'Update Database');
                await t.contextsListed(form);
                rec(ctx, 'the migrations are read with the database', await t.until(async () => !/Reading the migrations/.test(await t.formText(form)), 180), await t.formText(form));
                await form.locator('#target').click();
                const items = await form.getByRole('option').allInnerTexts();
                rec(ctx, 'lists the last migration, the migrations applied / not applied and (initial)',
                    items[0] === '(last migration)' && items[1] === 'Initial (applied)' && items[2] === 'AddPrice (not applied)' && items[3] === 'AddStock (not applied)' && /^\(initial/.test(items.at(-1) ?? ''), JSON.stringify(items));
                await form.getByRole('option', { name: 'AddStock (not applied)', exact: true }).click();
                await t.runButton(form).click();
                const ask = await ctx.L.modal(ctx.win, 3);
                rec(ctx, 'forward: no question#2', !ask, ask?.text);
                await ask?.press('Cancel');
                const applied = async () => { const list = await efList(ctx); return Array.isArray(list) ? list.filter(m => m.applied).map(m => m.name) : []; };
                rec(ctx, 'forward: the database is at AddStock', await t.until(async () => (await applied()).length === 3, 180), JSON.stringify(await efList(ctx)).slice(0, 800));
                await t.until(t.taskEnded, 60);
                const text = await t.wholeTerminal();
                rec(ctx, 'in the terminal: dotnet ef database update <migration>', new RegExp(`${ctx.L.DOTNET_IN_TERMINAL} ef database update ${migrationId(ctx, 'AddStock')} --project`).test(text), text.slice(-800));

                // Back: asks; Cancel does nothing and the form stays
                const back = await openForm(ctx, 'Shop.Web', 'Update Database...', 'Update Database');
                await t.contextsListed(back);
                await t.until(async () => !/Reading the migrations/.test(await t.formText(back)), 180);
                await t.choose(back, 'target', 'Initial (applied)');
                await t.runButton(back).click();
                const question = await ctx.L.modal(ctx.win, 60);
                rec(ctx, 'back: asks "This reverts the database to Initial"', !!question && /This reverts the database to Initial/.test(question.text), question?.text);
                await question?.press('Cancel');
                await ctx.win.waitForTimeout(5000); // deliberate: Cancel must run NO update; it would show within this
                rec(ctx, 'Cancel does nothing (still at AddStock)', (await applied()).length === 3, JSON.stringify(await efList(ctx)).slice(0, 800));
                const whole = await t.wholeTerminal();
                rec(ctx, 'and no update to Initial ran', !new RegExp(`database update ${migrationId(ctx, 'Initial')}`).test(whole), whole.slice(-600));
                rec(ctx, 'the form stays open', !!await ctx.L.findFrame(ctx.win, /Update Database: Shop\.Web/, 5));
                await back.getByRole('button', { name: 'Cancel', exact: true }).click();
            }, [FORM_OPENS, 'the migrations are read with the database', 'lists the last migration, the migrations applied / not applied and (initial)', 'forward: no question#2',
                'forward: the database is at AddStock', 'in the terminal: dotnet ef database update <migration>', 'back: asks "This reverts the database to Initial"',
                'Cancel does nothing (still at AddStock)', 'and no update to Initial ran', 'the form stays open']),

        step(13, 'Bundle Migrations...: This machine, the file next to the solution; Run writes efbundle, which applies the migrations', 600,
            { do: 'Right-click **Shop.Web** > **Entity Framework** > **Bundle Migrations...**; **Run**; run the bundle against a new database.', expect: 'Runtime "This machine (<rid>)", not self-contained, efbundle next to Shop.slnx; the bundle applies the three migrations.' },
            async ctx => {
                const t = tools(ctx);
                const rid = `${process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'osx' : 'linux'}-${process.arch}`;
                const bundle = ctx.at(process.platform === 'win32' ? 'efbundle.exe' : 'efbundle');
                const form = await openForm(ctx, 'Shop.Web', 'Bundle Migrations...', 'Bundle Migrations');
                await t.contextsListed(form);
                rec(ctx, 'the runtime: This machine (${rid})', (await t.selected(form, 'runtime')).includes(`This machine (${rid})`), await t.selected(form, 'runtime'));
                await form.locator('#runtime').click();
                const runtimes = await form.getByRole('option').allInnerTexts();
                rec(ctx, 'and the usual ones', runtimes.includes('linux-x64') && runtimes.includes('win-x64'), JSON.stringify(runtimes));
                await ctx.win.keyboard.press('Escape');
                // the form shows VS Code's path (c:\... on Windows), node's is C:\...: samePath ignores the drive letter's case
                const selfContained = await form.locator('#selfContained').isChecked();
                const output = await form.locator('#output').inputValue();
                rec(ctx, 'not self-contained; the file next to the solution', !selfContained && ctx.L.samePath(output.replace(/\\/g, '/'), bundle.replace(/\\/g, '/')),
                    `selfContained=${selfContained}, ${output} vs ${bundle}`);
                if (!/ShopContext/.test(await t.selected(form, 'context'))) await t.choose(form, 'context', 'Shop.Web.ShopContext');
                const recorded = t.recordTerminal();
                await t.runButton(form).click();
                rec(ctx, 'the bundle is written', await t.until(() => existsSync(bundle), 300), readdirSync(ctx.at('')).join(', '));
                await t.until(t.taskEnded, 60);
                const text = await recorded();
                rec(ctx, 'the terminal ran dotnet ef migrations bundle with the output, --force, the project and the context',
                    new RegExp(String.raw`${DOTNET_NO_SPACE}efmigrationsbundle--output\S*?efbundle(\.exe)?--force--project\S*?Shop\.Web\.csproj--contextShop\.Web\.ShopContext`, 'i').test(text), text.slice(0, 1500));
                const db = ctx.at('bundle.db');
                const run = await sh(ctx, `"${bundle}" --connection "Data Source=${db}" 2>&1`);
                rec(ctx, 'the bundle applies the three migrations to a new database', /Applying migration .*_AddStock/.test(run) && /Done/.test(run) && existsSync(db), run.slice(-800));
            }, [FORM_OPENS, 'the runtime: This machine (${rid})', 'and the usual ones', 'not self-contained; the file next to the solution', 'the bundle is written',
                'the terminal ran dotnet ef migrations bundle with the output, --force, the project and the context', 'the bundle applies the three migrations to a new database']),

        step(14, 'Optimize DbContext...: CompiledModels prefilled, a folder outside the project refused; Compiled + namespace: the model there', 600,
            { do: 'Right-click **Shop.Web** > **Entity Framework** > **Optimize DbContext...**; type ../Outside, then Compiled and the namespace Shop.Web.Compiled; press **Enter**.', expect: '"Enter a folder inside the project" for ../Outside; Compiled/ShopContextModel.cs in Shop.Web.Compiled; Shop.Web builds.' },
            async ctx => {
                const t = tools(ctx);
                const folder = ctx.at('Shop.Web', 'Compiled');
                const model = join(folder, 'ShopContextModel.cs');
                const form = await openForm(ctx, 'Shop.Web', 'Optimize DbContext...', 'Optimize DbContext');
                await t.contextsListed(form);
                rec(ctx, 'the folder: CompiledModels to start with', await form.locator('#outputDir').inputValue() === 'CompiledModels', await form.locator('#outputDir').inputValue());
                await form.locator('#outputDir').fill('../Outside');
                await t.eventually('a folder outside the project is refused, Run waits', async () => /Enter a folder inside the project/.test(await t.formText(form)) && await t.runButton(form).isDisabled({ timeout: 1000 }), Boolean, { timeout: 10000 });
                await form.locator('#outputDir').fill('Compiled');
                await form.locator('#namespace').fill('Shop.Web.Compiled');
                if (!/ShopContext/.test(await t.selected(form, 'context'))) await t.choose(form, 'context', 'Shop.Web.ShopContext');
                const recorded = t.recordTerminal();
                await form.locator('#namespace').press('Enter');
                // Windows writes a file empty first: wait for its namespace line
                const namespaceOf = () => /^\s*namespace\s+([\w.]+)/m.exec(read(model))?.[1];
                rec(ctx, 'the compiled model is written to Compiled/ in the namespace Shop.Web.Compiled', await t.until(() => namespaceOf() === 'Shop.Web.Compiled', 240),
                    existsSync(folder) ? `${readdirSync(folder).join(', ')}: ${namespaceOf()}` : 'no Compiled folder');
                await t.until(t.taskEnded, 60);
                const text = await recorded();
                rec(ctx, 'the terminal ran dotnet ef dbcontext optimize with the folder, the namespace, the project and the context',
                    new RegExp(String.raw`${DOTNET_NO_SPACE}efdbcontextoptimize--output-dirCompiled--namespaceShop\.Web\.Compiled--project\S*?Shop\.Web\.csproj--contextShop\.Web\.ShopContext`, 'i').test(text), text.slice(0, 1500));
                const build = await sh(ctx, `dotnet build "${ctx.at('Shop.Web', 'Shop.Web.csproj')}" 2>&1`);
                rec(ctx, 'Shop.Web builds with the compiled model', /Build succeeded/.test(build) && !/\berror\b/i.test(build.replace(/0 Error\(s\)/, '')), build.slice(-1200));
            }, [FORM_OPENS, 'the folder: CompiledModels to start with', 'a folder outside the project is refused, Run waits', 'the compiled model is written to Compiled/ in the namespace Shop.Web.Compiled',
                'the terminal ran dotnet ef dbcontext optimize with the folder, the namespace, the project and the context', 'Shop.Web builds with the compiled model']),

        step(15, 'Drop Database...: Run asks naming shop.db; Cancel keeps it; Drop Database deletes it', 600,
            { do: 'Right-click **Shop.Web** > **Entity Framework** > **Drop Database...**; **Run**, **Cancel**; **Run**, **Drop Database**.', expect: '"Drop the database shop.db of Shop.Web? All its data is lost."; after Cancel shop.db is still there; then it is deleted.' },
            async ctx => {
                const t = tools(ctx);
                const db = ctx.at('Shop.Web', 'shop.db');
                rec(ctx, 'the database is there before', existsSync(db), readdirSync(ctx.at('Shop.Web')).join(', '));
                const form = await openForm(ctx, 'Shop.Web', 'Drop Database...', 'Drop Database');
                await t.contextsListed(form);
                if (!/ShopContext/.test(await t.selected(form, 'context'))) await t.choose(form, 'context', 'Shop.Web.ShopContext');
                await t.runButton(form).click();
                const ask = await ctx.L.modal(ctx.win, 180);
                rec(ctx, 'Run asks, naming the database: Drop the database shop.db of Shop.Web?', !!ask && /Drop the database \S*shop\.db of Shop\.Web\? All its data is lost\./.test(ask.text)
                    && ask.buttons.includes('Drop Database'), JSON.stringify(ask));
                await ask?.press('Cancel');
                await ctx.win.waitForTimeout(3000); // deliberate: after Cancel nothing may drop the database; a wrongly started drop would delete it within this
                rec(ctx, 'Cancel keeps it', existsSync(db));
                await t.eventually('and the form stays, Run usable again', () => t.runButton(form).isEnabled({ timeout: 1000 }), Boolean, { timeout: 10000 });
                await t.runButton(form).click();
                const again = await ctx.L.modal(ctx.win, 180);
                const recorded = t.recordTerminal();
                await again?.press('Drop Database');
                rec(ctx, 'Drop Database deletes it', await t.until(() => !existsSync(db), 180), readdirSync(ctx.at('Shop.Web')).join(', '));
                await t.until(t.taskEnded, 60);
                const text = await recorded();
                rec(ctx, 'the terminal ran dotnet ef database drop --force with the project and the context',
                    new RegExp(String.raw`${DOTNET_NO_SPACE}efdatabasedrop--force--project\S*?Shop\.Web\.csproj--contextShop\.Web\.ShopContext`, 'i').test(text), text.slice(0, 1500));
            }, ['the database is there before', FORM_OPENS, 'Run asks, naming the database: Drop the database shop.db of Shop.Web?', 'Cancel keeps it', 'and the form stays, Run usable again',
                'Drop Database deletes it', 'the terminal ran dotnet ef database drop --force with the project and the context']),

        // Last: the form keeps the connection string for the next commands. VS Code echoed a task's whole command line, the password with
        // it; a command with a connection string runs in a terminal of the extension's own that shows it masked
        step(16, 'A connection string: masked in the terminal; Ctrl+C ends the command; a build error says so', 900,
            { do: '**List Migrations...** with `Data Source=shop.db;Password=S3cretPw9`, **Run**; again after a change, press **Ctrl+C** in the terminal; again with a file that does not compile.', expect: 'The command line shows Password=***, the password nowhere; Ctrl+C ends it with an exit code; "Build failed".' },
            async ctx => {
                const t = tools(ctx);
                const { win } = ctx;
                const secret = 'S3cretPw9';
                const freshTerminal = async () => { await ctx.L.runCommand(win, 'Terminal: Kill All Terminals'); await t.until(async () => !(await t.terminalText()).trim(), 15); };
                // Microsoft.Data.Sqlite refuses a password without an encryption library: EF lists the migrations without the database's state
                const listWithConnection = async (beforeRun = async () => undefined) => {
                    const form = await openForm(ctx, 'Shop.Web', 'List Migrations...', 'List Migrations');
                    await t.contextsListed(form);
                    if (!/ShopContext/.test(await t.selected(form, 'context'))) await t.choose(form, 'context', 'Shop.Web.ShopContext');
                    await form.locator('#connection').fill(`Data Source=shop.db;Password=${secret}`);
                    await beforeRun();
                    await freshTerminal();
                    await t.runButton(form).click();
                };
                await listWithConnection();
                const recorded = t.recordTerminal();
                const listed = await t.until(async () => new RegExp(migrationId(ctx, 'AddStock')).test(await t.terminal()), 180);
                await t.until(t.taskEnded, 60);
                const all = await recorded();
                rec(ctx, 'the terminal shows the command line with the password as ***',
                    /Executingtask:\S*?efmigrationslist--connection'DataSource=shop\.db;Password=\*\*\*'--project\S*?Shop\.Web\.csproj/i.test(all), all.slice(0, 1500));
                rec(ctx, 'and nowhere the password', !all.includes(secret), all.slice(0, 1500));
                rec(ctx, 'the command ran: the migrations are listed, no exit code', listed && !/exitcode:[1-9]/i.test(all), all.slice(-800));

                // Ctrl+C while dotnet ef builds (a changed file makes the build take a while)
                const program = ctx.at('Shop.Web', 'Program.cs');
                writeFileSync(program, `${read(program)}\n// changed ${Date.now()}\n`);
                await listWithConnection();
                // as soon as the command line is there: dotnet ef builds first (seconds), the listing comes after it
                const running = await t.until(async () => /Executing task:/.test(await t.terminal()), 60);
                await win.locator('.terminal-wrapper.active .xterm, .terminal .xterm').first().click();
                // for the terminal's program: Ctrl+C on macOS too (keys.mjs), not VS Code's Cmd+C (copy)
                await win.keyboard.pressAsWritten('Control+c');
                const ended = await t.until(t.taskEnded, 30);
                const afterStop = await t.terminal();
                rec(ctx, 'Ctrl+C ends the command before EF listed anything (an exit code that is not 0)',
                    running && ended && !new RegExp(migrationId(ctx, 'AddStock')).test(afterStop) && /exit\s*code:\s*[1-9]/i.test(afterStop), afterStop.slice(-800));
                if (process.platform === 'linux') {
                    // this run's own: the processes that name its copy of the project
                    const left = async () => (await sh(ctx, 'ps -eo args 2>&1')).split('\n').filter(l => l.includes(ctx.at('Shop.Web', 'Shop.Web.csproj')) && /ef\.dll|dotnet-ef|\bbuild\b|msbuild/i.test(l));
                    await t.eventually('and what it started (the build, ef) is gone', left, lines => lines.length === 0, { timeout: 20000 });
                } else na(ctx, 'and what it started (the build, ef) is gone', 'the old check looked at the processes (ps) on Linux only');

                // A build error: dotnet ef says only "Build failed" (its build's output is hidden without --verbose), so $msCompile has
                // nothing to match; logged to see what the terminal shows
                const broken = ctx.at('Shop.Web', 'BrokenForCheck.cs');
                // written once the form has listed the DbContexts (that builds the project too)
                await listWithConnection(async () => writeFileSync(broken, 'namespace Shop.Web; class BrokenForCheck { int x = "a"; }\n'));
                await t.until(t.taskEnded, 180);
                const failed = await t.terminal();
                rec(ctx, 'a build error: the terminal says the build failed', /Build failed/.test(failed), failed.slice(-800));
                await ctx.L.runCommand(win, 'View: Focus Problems (Errors, Warnings, Infos)');
                const rows = await win.locator('.markers-panel .monaco-list-row').allTextContents().catch(() => []);
                ctx.note(`Problems after the failed build: ${JSON.stringify(rows).slice(0, 600)}`);
                rmSync(broken, { force: true });
            }, [FORM_OPENS, 'the terminal shows the command line with the password as ***', 'and nowhere the password', 'the command ran: the migrations are listed, no exit code',
                'Ctrl+C ends the command before EF listed anything (an exit code that is not 0)', 'and what it started (the build, ef) is gone', 'a build error: the terminal says the build failed']),

        step(17, 'An unloaded project has no Entity Framework submenu', 120,
            { do: 'Right-click **Shop.Data** > **Unload Project**; open its context menu.', expect: 'Reload Project, no Entity Framework.' },
            async ctx => {
                const t = tools(ctx);
                const tree = await ctx.tree();
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Data', ['Unload Project']);
                await t.eventually('an unloaded project has no Entity Framework submenu', () => ctx.L.menuLabels(ctx.win, tree, 'Shop.Data*'),
                    list => list.includes('Reload Project') && !list.includes('Entity Framework'), { timeout: 20000 });
            }, ['an unloaded project has no Entity Framework submenu']),
    ],
};
