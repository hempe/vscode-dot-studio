// manual-testing.md, "Entity Framework menu" and "Entity Framework > Generate SQL Script... and Update Database to Migration...", on a copy of
// src/__fixtures__/entity-framework: Shop.Web (a web project with SQLite and two DbContexts), Shop.Data (a library with a third DbContext that
// configures itself) and Shop.Plain (no Entity Framework). SQLite, no database server; dotnet-ef is a local tool in the copy's tool manifest
// (installed through the question, Install for this Repository, into the check's throwaway HOME, nothing global).
// - the submenu: on Shop.Web and Shop.Data, not on Shop.Plain, not on an unloaded project
// - without dotnet-ef: the question to install dotnet-ef 10.x (the project's EF Core major, not the newest 11) for the repository or
//   globally (Cancel installs nothing); Install for this Repository writes 10.x into the tool manifest and the command goes on (the name
//   is asked); names that are no class names are refused (#85: through the translation)
// - dotnet-ef 9 in the tool manifest (put there by the check): the note that the project uses EF Core 10; Update to 10.x writes 10.x
// - the solution builds with the generated migrations; Generate SQL Script... of a context without migrations says so
// - a manifest whose dotnet-ef is not restored on this machine (a fresh clone): List Migrations restores it first
// - the library without a startup project: the message to set one
// - Add Migration... asks the name, the DbContext (a picker with two), the terminal runs `dotnet ef migrations add` and the files appear;
//   on the library with the web project as startup project the command has --startup-project
// - Update Database asks, then the .db file exists; Remove Last Migration asks, fails with EF's message on an applied migration, deletes an unapplied one
// - three migrations: Generate SQL Script... ("Reading the migrations...", From with (initial) first, To with the last first): No gives an
//   untitled SQL editor with CREATE TABLE, Yes fails with EF's "not currently supported for SQLite" and Show Output
// - Update Database to Migration... lists applied / not applied, goes forward without asking, asks before going back (Cancel does nothing)
// - List Migrations: `dotnet ef migrations list` in the terminal, "(Pending)" after the migrations the database does not have
// - Bundle Migrations...: runtime (This machine first), self-contained No/Yes, the save dialog; the efbundle file runs and applies the
//   migrations to a new database
// - Optimize DbContext...: asks the folder (CompiledModels to start with) and the namespace; `dotnet ef dbcontext optimize --output-dir Compiled
//   --namespace Shop.Web.Compiled` writes Compiled/ShopContextModel.cs in that namespace, and Shop.Web builds with it
// - Drop Database...: the question names the database (shop.db of Shop.Web); Cancel keeps it, Drop Database deletes it (`dotnet ef database drop`)
// - Shop.Plain (C#, no Entity Framework) has the submenu with Reverse Engineer... only (check-ef-reverse-engineer.mjs runs it)
// Needs the .NET 10 SDK; restores from nuget.org.
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { arch, platform } from 'node:process';
import { delimiter, join } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, contextMenu, menuLabels, pickQuick, quickItems, quickInput, answerInput, answerInputBox, waitForInputPrompt, answerFileDialog,
    modal, waitForToast, clearToasts, terminalText, rowByName, isolateHome, sh, settle, part, check, DOTNET_IN_TERMINAL,
} from './lib.mjs';
import { checkEventually } from './expect.mjs';

const ws = prepareFixture('entity-framework');
isolateHome(ws);
// A dotnet-ef on PATH (a global tool of the machine) would answer `dotnet ef --version` before the local one is installed
process.env.PATH = process.env.PATH.split(delimiter).filter(dir => !['dotnet-ef', 'dotnet-ef.exe'].some(exe => existsSync(join(dir, exe)))).join(delimiter);
process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
process.env.DOTNET_NOLOGO = '1';
const restore = await sh(ws, 'dotnet restore Shop.slnx 2>&1');
check('the fixture restores', /Restored|up-to-date/.test(restore) && !/error/i.test(restore), restore.slice(-800));

const web = join(ws.folder, 'Shop.Web');
const migrations = (project = 'Shop.Web') => { const dir = join(ws.folder, project, 'Migrations'); return existsSync(dir) ? readdirSync(dir) : []; };
const migrationFile = (name, project = 'Shop.Web') => migrations(project).find(f => new RegExp(`^\\d+_${name}\\.cs$`).test(f));
const migrationId = name => migrationFile(name)?.replace(/\.cs$/, '');
/** The migrations of ShopContext with whether they are applied, from the tool itself */
const efList = async () => {
    // in Shop.Web: the connection string's shop.db is relative to the working folder
    const out = await sh(ws, `cd Shop.Web && dotnet ef migrations list --json --prefix-output --no-build --project "${join(web, 'Shop.Web.csproj')}" --context Shop.Web.ShopContext 2>&1`);
    try { return JSON.parse(out.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5)).join('\n')); } catch { return out; }
};

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    const toastText = async () => JSON.stringify(await win.locator('.notification-toast').allInnerTexts());
    /** The terminal text on one line: long commands wrap */
    const terminal = async () => (await terminalText(win)).replace(/\s*\n\s*/g, '');
    /**
     * Records the terminal from now on (read every 300 ms, so a command line that scrolls out of the visible rows under a long output
     * stays); the returned function stops and gives the rows seen, without any whitespace: a row that wraps at a space loses it
     */
    const recordTerminal = () => {
        const seen = new Set();
        let on = true;
        const read = async () => { for (const line of (await terminalText(win)).split('\n')) seen.add(line); };
        // ends with the window too (a part that failed before it asked for the text)
        const loop = (async () => { try { while (on) { await read(); await win.waitForTimeout(300); } } catch { /* window closed */ } })();
        return async () => { on = false; await loop; await read(); return [...seen].join('').replace(/\s+/g, ''); };
    };
    /** `dotnet` (a path before it, .exe on Windows) in the whitespace-free text of recordTerminal; match with the `i` flag: Windows shows `dotnet.EXE` */
    const DOTNET_NO_SPACE = String.raw`dotnet(?:\.exe)?`;
    const taskEnded = async () => /Terminal will be reused|press any key to close/i.test(await terminalText(win));
    const ef = path => ['Entity Framework', ...path];
    await expandPath(win, tree, ['Shop']);
    await settle(win, tree);

    await part('without dotnet-ef', async () => {
        await contextMenu(win, tree, 'Shop.Web', ef(['Add Migration...']));
        // The same install as every tool (Manage .NET Tools): for the repository's tool manifest or globally; Cancel installs nothing
        // after MSBuild's evaluation of the project, which says its EF Core version
        const question = await modal(win, 120);
        // The newest dotnet-ef of the project's EF Core major (10.0.16 here), not the newest of all (11.x)
        check('a question says Entity Framework needs dotnet-ef and names the version of the project\'s EF Core major',
            !!question && /need dotnet-ef\. Install dotnet-ef 10\.(\d+\.\d+|x) \(matches the project's EF Core 10\)\?/.test(question.text), question?.text ?? await toastText());
        check('and offers to install it for the repository or globally', !!question && ['Install for this Repository', 'Install Globally'].every(b => question.buttons.includes(b)), JSON.stringify(question?.buttons));
        if (question) await question.press('Cancel');
        check('nothing is installed (no tool manifest)', !existsSync(join(ws.folder, 'dotnet-tools.json')) && !existsSync(join(ws.folder, '.config', 'dotnet-tools.json')));
        await clearToasts(win);
        const quick = await quickInput(win, 1);
        check('no name is asked', !quick, quick ? await quick.innerText() : '');
    });

    const manifestVersion = () => {
        const file = [join(ws.folder, 'dotnet-tools.json'), join(ws.folder, '.config', 'dotnet-tools.json')].find(f => existsSync(f));
        try { return file && JSON.parse(readFileSync(file, 'utf8')).tools['dotnet-ef'].version; } catch { return undefined; }
    };

    await part('install for this repository, then the command goes on; the name is checked', async () => {
        await contextMenu(win, tree, 'Shop.Web', ef(['Add Migration...']));
        const question = await modal(win, 120);
        check('the question to install dotnet-ef 10.x again', !!question && /Install dotnet-ef 10\./.test(question.text), question?.text ?? await toastText());
        await question?.press('Install for this Repository');
        check('Add Migration goes on after the install: it asks for the name', await waitForInputPrompt(win, /Name of the migration/, 240), await toastText());
        const manifestNow = [join(ws.folder, '.config', 'dotnet-tools.json'), join(ws.folder, 'dotnet-tools.json')].find(f => existsSync(f));
        check('dotnet-ef 10.x is in the tool manifest the install created (the project\'s EF Core major)', !!manifestNow && /^10\./.test(manifestVersion() ?? ''), manifestNow ? readFileSync(manifestNow, 'utf8') : 'no manifest');
        const input = win.locator('.quick-input-widget .quick-input-box input');
        const message = async () => (await win.locator('.quick-input-widget .quick-input-message').innerText().catch(() => '')).trim();
        await input.fill('Add Orders');
        check('a name with a space is refused: it becomes a class name', await until(async () => /Use letters, digits and underscores, not starting with a digit/.test(await message()), 10), await message());
        await input.fill('1Orders');
        check('a name starting with a digit is refused', await until(async () => /not starting with a digit/.test(await message()), 10), await message());
        await input.fill('AddOrders');
        check('a class name is taken', await until(async () => !/Use letters/.test(await message()), 10), await message());
        await win.keyboard.press('Escape');
        await win.waitForTimeout(1000); // deliberate: Escape must add NO migration; one would be written within this
        check('Escape: no migration', migrations().length === 0, JSON.stringify(migrations()));
        await clearToasts(win);
    });

    await part('menus', async () => {
        // The focus back in the tree first: right after the input box was closed with Escape, a right-click opened no menu (twice)
        await rowByName(tree, 'Shop.Web').click();
        await win.waitForTimeout(800); // deliberate: lets the focus come back to the tree before the right-click (input; menuLabels waits for the menu)
        const webMenu = await menuLabels(win, tree, 'Shop.Web', 'Entity Framework');
        check('Shop.Web has the Entity Framework submenu with Reverse Engineer... and its ten dotnet ef items, no Refresh from Database (no efpt.config.json)',
            ['Reverse Engineer...', 'Add Migration...', 'List Migrations', 'Update Database', 'Update Database to Migration...', 'Generate SQL Script...', 'Bundle Migrations...', 'Remove Last Migration', 'Optimize DbContext...', 'Drop Database...']
                .every(l => webMenu.includes(l)) && !webMenu.includes('Refresh from Database'), JSON.stringify(webMenu));
        const plain = await menuLabels(win, tree, 'Shop.Plain', 'Entity Framework');
        check('Shop.Plain (C#, no Entity Framework package) has the submenu with Reverse Engineer... only', JSON.stringify(plain) === JSON.stringify(['Reverse Engineer...']), JSON.stringify(plain));
        const data = await menuLabels(win, tree, 'Shop.Data');
        check('Shop.Data (the library with the package) has it', data.includes('Entity Framework'), JSON.stringify(data));
    });
    await win.waitForTimeout(1500); // deliberate: lets the last menu close before the tool manifest changes (no check of the window follows)

    // Then dotnet-ef of another major than the project's EF Core in the manifest the install wrote (a repository that kept an old one)
    const downgrade = await sh(ws, 'dotnet tool update dotnet-ef --version 9.0.* --allow-downgrade 2>&1');
    check('(dotnet-ef 9 is put into the tool manifest)', /successfully|was reinstalled|downgraded/i.test(downgrade), downgrade.slice(-800));

    await part('library without a startup project', async () => {
        await contextMenu(win, tree, 'Shop.Data', ef(['Add Migration...']));
        // dotnet-ef 9 in the manifest, EF Core 10 in the project: the note once per workspace, Update writes the newest 10.x into the manifest
        const note = await modal(win, 120);
        check('a note says the installed dotnet-ef has another major than the project\'s EF Core',
            !!note && /dotnet-ef 9\.0\.\d+ is installed; the project uses EF Core 10\./.test(note.text), note?.text ?? await toastText());
        check('with Update to 10.x and Not Now', !!note && ['Update to 10.x', 'Not Now'].every(b => note.buttons.includes(b)), JSON.stringify(note?.buttons));
        if (note) await note.press('Update to 10.x');
        check('Update writes dotnet-ef 10 into the tool manifest', await until(() => /^10\./.test(manifestVersion() ?? ''), 180), String(manifestVersion()));
        check('the library asks to set a startup project first', !!await waitForToast(win, /Set the project that starts your application as startup project first/, 60), await toastText());
        await clearToasts(win);
    });

    await part('add migration', async () => {
        await contextMenu(win, tree, 'Shop.Web', ef(['Add Migration...']));
        check('Add Migration asks for the name', await waitForInputPrompt(win, /Name of the migration/, 60));
        await answerInputBox(win, 'Initial');
        await until(async () => (await quickItems(win)).some(i => /Context/.test(i)), 180);
        const contexts = await quickItems(win);
        check('a picker with the two DbContexts of Shop.Web', contexts.length === 2 && contexts.some(i => /ShopContext/.test(i)) && contexts.some(i => /AuditContext/.test(i)), JSON.stringify(contexts));
        await pickQuick(win, /ShopContext/);
        check('the migration files appear', await until(() => !!migrationFile('Initial') && migrations().some(f => /ShopContextModelSnapshot\.cs$/.test(f)), 180), JSON.stringify(migrations()));
        await until(taskEnded, 60);
        const text = await terminal();
        check('the terminal ran dotnet ef migrations add with the project and the context', new RegExp(String.raw`${DOTNET_IN_TERMINAL} ef migrations add Initial --project \S*Shop\.Web\.csproj --context Shop\.Web\.ShopContext`).test(text), text.slice(-800));
        check('a web project is its own startup project (no --startup-project)', !/migrations add Initial[^*]*--startup-project/.test(text), text.slice(-800));
        await clearToasts(win);
    });

    await part('update database', async () => {
        await contextMenu(win, tree, 'Shop.Web', ef(['Update Database']));
        await pickQuick(win, /ShopContext/, 180);
        const ask = await modal(win, 30);
        check('Update Database asks', !!ask && /Apply the pending migrations of Shop\.Web to the database\?/.test(ask.text), ask?.text);
        await ask?.press('Update Database');
        check('then the database exists', await until(() => existsSync(join(web, 'shop.db')), 180), readdirSync(web).join(', '));
        await until(taskEnded, 60);
        const list = await efList();
        check('with the migration applied', Array.isArray(list) && list.length === 1 && list[0].applied === true, JSON.stringify(list).slice(0, 800));
    });

    await part('remove last migration', async () => {
        await contextMenu(win, tree, 'Shop.Web', ef(['Remove Last Migration']));
        await pickQuick(win, /ShopContext/, 180);
        const ask = await modal(win, 30);
        check('Remove Last Migration asks', !!ask && /Remove the last migration of Shop\.Web\?/.test(ask.text), ask?.text);
        await ask?.press('Remove Migration');
        check('an applied migration: EF\'s message in the terminal', await until(async () => /has already been applied to the database/.test(await terminal()), 180), (await terminal()).slice(-800));
        check('and its files stay', !!migrationFile('Initial'), JSON.stringify(migrations()));

        // A migration that is not applied goes
        await contextMenu(win, tree, 'Shop.Web', ef(['Add Migration...']));
        await waitForInputPrompt(win, /Name of the migration/, 60);
        await answerInputBox(win, 'Unwanted');
        await pickQuick(win, /ShopContext/, 180);
        check('(a second migration is added)', await until(() => !!migrationFile('Unwanted'), 180), JSON.stringify(migrations()));
        await until(taskEnded, 60);
        await contextMenu(win, tree, 'Shop.Web', ef(['Remove Last Migration']));
        await pickQuick(win, /ShopContext/, 180);
        await (await modal(win, 30))?.press('Remove Migration');
        check('Remove Last Migration deletes a migration that is not applied', await until(() => !migrationFile('Unwanted'), 180), JSON.stringify(migrations()));
        check('the applied one stays', !!migrationFile('Initial'), JSON.stringify(migrations()));
        await until(taskEnded, 60);
    });

    await part('library with the web project as startup project', async () => {
        await contextMenu(win, tree, 'Shop.Web', ['Set as Startup Project']);
        await win.waitForTimeout(2000);
        await contextMenu(win, tree, 'Shop.Data', ef(['Add Migration...']));
        check('Add Migration asks for the name', await waitForInputPrompt(win, /Name of the migration/, 60));
        await answerInputBox(win, 'Inventory');
        // The startup project's services have the web project's contexts; the library's own is found in its assembly
        await pickQuick(win, /InventoryContext/, 180);
        check('the library\'s migration files appear', await until(() => !!migrationFile('Inventory', 'Shop.Data'), 180), JSON.stringify(migrations('Shop.Data')));
        await until(taskEnded, 60);
        const text = await terminal();
        check('the command names the web project as --startup-project', new RegExp(String.raw`${DOTNET_IN_TERMINAL} ef migrations add Inventory --project \S*Shop\.Data\.csproj --startup-project \S*Shop\.Web\.csproj --context Shop\.Data\.InventoryContext`).test(text), text.slice(-800));
    });

    await part('the generated migrations build', async () => {
        const out = await sh(ws, 'dotnet build Shop.slnx 2>&1');
        check('dotnet build of the solution with the migrations of Shop.Web and Shop.Data', /Build succeeded/.test(out) && /\b0 Error\(s\)|0 error/.test(out), out.slice(-1500));
    });

    // Three migrations of ShopContext for the next parts: Initial (applied), AddPrice and AddStock (not applied)
    const addMigration = async (name, property) => {
        const file = join(web, 'ShopContext.cs');
        writeFileSync(file, readFileSync(file, 'utf8').replace('    public string Name { get; set; } = "";\n', `    public string Name { get; set; } = "";\n    public int ${property} { get; set; }\n`));
        await contextMenu(win, tree, 'Shop.Web', ef(['Add Migration...']));
        await waitForInputPrompt(win, /Name of the migration/, 60);
        await answerInputBox(win, name);
        await pickQuick(win, /ShopContext/, 180);
        check(`(migration ${name} is added)`, await until(() => !!migrationFile(name), 180), JSON.stringify(migrations()));
        await until(taskEnded, 60);
    };

    await part('generate SQL script', async () => {
        await addMigration('AddPrice', 'Price');
        await addMigration('AddStock', 'Stock');
        await clearToasts(win);
        await contextMenu(win, tree, 'Shop.Web', ef(['Generate SQL Script...']));
        await pickQuick(win, /ShopContext/, 180);
        check('it shows "Reading the migrations..."', !!await waitForToast(win, /Reading the migrations/, 30), await toastText());
        await until(async () => (await quickItems(win)).some(i => /^\(initial\)/.test(i)), 180);
        const from = await quickItems(win);
        check('From: (initial) first, then the migrations oldest first', /^\(initial\)/.test(from[0] ?? '') && /^Initial/.test(from[1] ?? '') && /^AddStock/.test(from[3] ?? ''), JSON.stringify(from));
        await pickQuick(win, /^\(initial\)/);
        await until(async () => (await quickItems(win)).some(i => /^AddStock/.test(i)) && !(await quickItems(win)).some(i => /^\(initial\)/.test(i)), 15);
        const to = await quickItems(win);
        check('To: the last migration first', /^AddStock/.test(to[0] ?? '') && /^Initial/.test(to.at(-1) ?? ''), JSON.stringify(to));
        await pickQuick(win, /^AddStock/);
        await until(async () => (await quickItems(win)).some(i => /^No/.test(i)), 15);
        const idempotent = await quickItems(win);
        check('Idempotent: No and Yes', /^No/.test(idempotent[0] ?? '') && /^Yes/.test(idempotent[1] ?? ''), JSON.stringify(idempotent));
        await pickQuick(win, /^No/);
        const editor = win.locator('.editor-instance .view-lines').first();
        // Monaco draws spaces as no-break spaces
        const editorText = () => editor.innerText().then(text => text.replace(/\u00a0/g, ' '), () => '');
        const opened = await until(async () => /CREATE TABLE/.test(await editorText()), 180);
        // An untitled editor is labelled with its first line; its resource is untitled:Untitled-N and it is dirty
        const tab = win.locator('.tabs-container .tab.active').first();
        const tabState = { resource: await tab.getAttribute('data-resource-name').catch(() => ''), title: await tab.getAttribute('aria-label').catch(() => ''), dirty: /\bdirty\b/.test(await tab.getAttribute('class').catch(() => '') ?? '') };
        check('an unsaved SQL editor with CREATE TABLE opens', opened && tabState.dirty && /Untitled-\d/.test(`${tabState.resource} ${tabState.title}`),
            `${JSON.stringify(tabState)}: ${(await editorText()).slice(0, 400)}`);
        const language = (await win.locator('.statusbar [id$="status.editor.mode"]').innerText().catch(() => '')).trim();
        check('in the SQL language', /SQL/.test(language), language);
        check('from the empty database: it creates the Products table of the first migration', /CREATE TABLE "Products"/.test(await editorText()), (await editorText()).slice(0, 600));
        await win.keyboard.press('Control+k');
        await win.keyboard.press('w');
        await (await modal(win, 3))?.press("Don't Save");

        // Idempotent on SQLite: EF refuses
        await contextMenu(win, tree, 'Shop.Web', ef(['Generate SQL Script...']));
        await pickQuick(win, /ShopContext/, 180);
        await pickQuick(win, /^\(initial\)/, 180);
        await pickQuick(win, /^AddStock/);
        await pickQuick(win, /^Yes/);
        const failed = await waitForToast(win, /Generate SQL Script failed for Shop\.Web/, 180);
        check('Yes on SQLite fails with EF\'s message', !!failed && /not currently supported for SQLite/.test(await failed.innerText()), await toastText());
        check('with Show Output', !!failed && await failed.getByRole('button', { name: 'Show Output' }).count() === 1);
        if (failed) {
            await failed.getByRole('button', { name: 'Show Output' }).click();
            const output = async () => (await win.locator('.part.panel .view-lines').allInnerTexts().catch(() => [])).join('\n').replace(/\u00a0/g, ' ');
            // The output shows its end (a stack trace): read it from the top, a page at a time
            await until(async () => /Generate SQL Script failed|contextType|Exception/.test(await output()), 15);
            await win.locator('.part.panel .monaco-editor').first().click();
            await win.keyboard.press('Control+Home');
            let seen = '';
            for (let i = 0; i < 40 && !/not currently supported for SQLite/.test(seen); i++) {
                await win.waitForTimeout(250);
                seen += `\n${await output()}`;
                await win.keyboard.press('PageDown');
            }
            check('Show Output shows the tool\'s output with the message', /Generate SQL Script failed for Shop\.Web/.test(seen) && /not currently supported for SQLite/.test(seen), seen.slice(0, 1200));
        }
        await clearToasts(win);
    });

    await part('a context without migrations', async () => {
        await contextMenu(win, tree, 'Shop.Web', ef(['Generate SQL Script...']));
        await pickQuick(win, /AuditContext/, 180);
        check('Generate SQL Script... on AuditContext says it has no migrations', !!await waitForToast(win, /Shop\.Web has no migrations\./, 180), await toastText());
        const quick = await quickInput(win, 1);
        check('and asks nothing more', !quick, quick ? await quick.innerText() : '');
        await clearToasts(win);
    });

    await part('list migrations', async () => {
        // A fresh clone: the manifest lists dotnet-ef but this machine has not restored it; the command restores it first
        const toolFolder = join(process.env.HOME, '.nuget', 'packages', 'dotnet-ef');
        if (existsSync(toolFolder)) renameSync(toolFolder, `${toolFolder}.moved`);
        await contextMenu(win, tree, 'Shop.Web', ef(['List Migrations']));
        const recorded = recordTerminal();
        await pickQuick(win, /ShopContext/, 180);
        // Initial is applied, AddPrice and AddStock are not
        const listed = await until(async () => new RegExp(`${migrationId('AddStock')} \\(Pending\\)`).test(await terminal()), 180);
        await until(taskEnded, 60);
        const text = await terminal();
        const all = await recorded();
        check('the terminal ran dotnet ef migrations list with the project and the context',
            new RegExp(String.raw`${DOTNET_NO_SPACE}efmigrationslist--project\S*?Shop\.Web\.csproj--contextShop\.Web\.ShopContext`, 'i').test(all), all.slice(-800));
        check('dotnet-ef was restored from the tool manifest first (not installed again)', existsSync(toolFolder), existsSync(join(process.env.HOME, '.nuget', 'packages')) ? readdirSync(join(process.env.HOME, '.nuget', 'packages')).filter(d => /ef/.test(d)).join(', ') : 'no packages folder');
        check('and lists the migrations, (Pending) after those the database does not have',
            listed && new RegExp(`${migrationId('Initial')}(?! \\(Pending)`).test(text) && new RegExp(`${migrationId('AddPrice')} \\(Pending\\)`).test(text), text.slice(-800));
    });

    await part('update database to migration', async () => {
        await contextMenu(win, tree, 'Shop.Web', ef(['Update Database to Migration...']));
        await pickQuick(win, /ShopContext/, 180);
        await until(async () => (await quickItems(win)).some(i => /^\(initial\)/.test(i)), 180);
        const items = await quickItems(win);
        check('lists (initial) and the migrations, applied / not applied',
            /^\(initial\)/.test(items[0] ?? '') && /^Initial applied/.test(items[1] ?? '') && /^AddPrice not applied/.test(items[2] ?? '') && /^AddStock not applied/.test(items[3] ?? ''), JSON.stringify(items));
        await pickQuick(win, /^AddStock/);
        const ask = await modal(win, 3);
        check('forward: no question', !ask, ask?.text);
        await ask?.press('Cancel');
        const applied = async () => { const list = await efList(); return Array.isArray(list) ? list.filter(m => m.applied).map(m => m.name) : []; };
        check('forward: the database is at AddStock', await until(async () => (await applied()).length === 3, 180), JSON.stringify(await efList()).slice(0, 800));
        await until(taskEnded, 60);
        const text = await terminal();
        check('in the terminal: dotnet ef database update <migration>', new RegExp(`${DOTNET_IN_TERMINAL} ef database update ${migrationId('AddStock')} --project`).test(text), text.slice(-800));

        // Back: asks; Cancel does nothing
        await contextMenu(win, tree, 'Shop.Web', ef(['Update Database to Migration...']));
        await pickQuick(win, /ShopContext/, 180);
        await pickQuick(win, /^Initial/, 180);
        const back = await modal(win, 30);
        check('back: asks "This reverts the database to Initial"', !!back && /This reverts the database to Initial/.test(back.text), back?.text);
        await back?.press('Cancel');
        await win.waitForTimeout(5000); // deliberate: Cancel must run NO update; it would show within this
        check('Cancel does nothing (still at AddStock)', (await applied()).length === 3, JSON.stringify(await efList()).slice(0, 800));
        check('and no update to Initial ran', !new RegExp(`database update ${migrationId('Initial')}`).test(await terminal()), (await terminal()).slice(-600));
    });

    await part('bundle migrations', async () => {
        const rid = `${platform === 'win32' ? 'win' : platform === 'darwin' ? 'osx' : 'linux'}-${arch}`;
        const bundle = join(ws.folder, platform === 'win32' ? 'efbundle.exe' : 'efbundle');
        await contextMenu(win, tree, 'Shop.Web', ef(['Bundle Migrations...']));
        await pickQuick(win, /ShopContext/, 180);
        await until(async () => (await quickItems(win)).some(i => /^This machine/.test(i)), 30);
        const runtimes = await quickItems(win);
        check(`the runtime: This machine (${rid}) first, then the usual ones`, runtimes[0]?.startsWith(`This machine (${rid})`) && runtimes.includes('linux-x64') && runtimes.includes('win-x64'), JSON.stringify(runtimes));
        await pickQuick(win, /^This machine/);
        await until(async () => (await quickItems(win)).some(i => /^Yes/.test(i)), 15);
        const contained = await quickItems(win);
        check('self-contained: No and Yes', /^No/.test(contained[0] ?? '') && /^Yes/.test(contained[1] ?? ''), JSON.stringify(contained));
        await pickQuick(win, /^No/);
        const recorded = recordTerminal();
        await answerFileDialog(win, bundle);
        check('the bundle is written where the save dialog said', await until(() => existsSync(bundle), 300), readdirSync(ws.folder).join(', '));
        await until(taskEnded, 60);
        const text = await recorded();
        check('the terminal ran dotnet ef migrations bundle with the output, --force, the project and the context',
            new RegExp(String.raw`${DOTNET_NO_SPACE}efmigrationsbundle--output\S*?efbundle(\.exe)?--force--project\S*?Shop\.Web\.csproj--contextShop\.Web\.ShopContext`, 'i').test(text), text.slice(0, 1500));
        const db = join(ws.folder, 'bundle.db');
        const run = await sh(ws, `"${bundle}" --connection "Data Source=${db}" 2>&1`);
        check('the bundle applies the three migrations to a new database', /Applying migration .*_AddStock/.test(run) && /Done/.test(run) && existsSync(db), run.slice(-800));
    });

    await part('optimize dbcontext', async () => {
        const folder = join(web, 'Compiled');
        const model = join(folder, 'ShopContextModel.cs');
        await contextMenu(win, tree, 'Shop.Web', ef(['Optimize DbContext...']));
        const recorded = recordTerminal();
        await pickQuick(win, /ShopContext/, 180);
        check('asks the folder, CompiledModels to start with', await waitForInputPrompt(win, /Folder of the compiled model/, 30)
            && await win.locator('.quick-input-box input').inputValue() === 'CompiledModels', await win.locator('.quick-input-widget').innerText().catch(() => ''));
        await answerInput(win, '../Outside');
        await checkEventually('a folder outside the project is refused', () => win.locator('.quick-input-widget').innerText({ timeout: 1000 }).catch(() => ''),
            text => /Enter a folder inside the project/.test(text), { timeout: 10000 });
        await answerInput(win, 'Compiled');
        check('then the namespace', await waitForInputPrompt(win, /Namespace of the compiled model/, 15), await win.locator('.quick-input-widget').innerText().catch(() => ''));
        await answerInput(win, 'Shop.Web.Compiled');
        // Windows writes a file empty first: wait for its namespace line
        const namespaceOf = () => { try { return /^\s*namespace\s+([\w.]+)/m.exec(readFileSync(model, 'utf8'))?.[1]; } catch { return undefined; } };
        check('the compiled model is written to Compiled/ in the namespace Shop.Web.Compiled', await until(() => namespaceOf() === 'Shop.Web.Compiled', 240),
            existsSync(folder) ? `${readdirSync(folder).join(', ')}: ${namespaceOf()}` : 'no Compiled folder');
        await until(taskEnded, 60);
        const text = await recorded();
        check('the terminal ran dotnet ef dbcontext optimize with the folder, the namespace, the project and the context',
            new RegExp(String.raw`${DOTNET_NO_SPACE}efdbcontextoptimize--output-dirCompiled--namespaceShop\.Web\.Compiled--project\S*?Shop\.Web\.csproj--contextShop\.Web\.ShopContext`, 'i').test(text), text.slice(0, 1500));
        const build = await sh(ws, `dotnet build "${join(web, 'Shop.Web.csproj')}" 2>&1`);
        check('Shop.Web builds with the compiled model', /Build succeeded/.test(build) && !/\berror\b/i.test(build.replace(/0 Error\(s\)/, '')), build.slice(-1200));
    });

    await part('drop database', async () => {
        const db = join(web, 'shop.db');
        check('the database is there before', existsSync(db), readdirSync(web).join(', '));
        await contextMenu(win, tree, 'Shop.Web', ef(['Drop Database...']));
        await pickQuick(win, /ShopContext/, 180);
        const ask = await modal(win, 180);
        check('asks, naming the database: Drop the database shop.db of Shop.Web?', !!ask && /Drop the database \S*shop\.db of Shop\.Web\? All its data is lost\./.test(ask.text)
            && ask.buttons.includes('Drop Database'), JSON.stringify(ask));
        await ask?.press('Cancel');
        await win.waitForTimeout(3000); // deliberate: after Cancel nothing may drop the database; a wrongly started drop would delete it within this
        check('Cancel keeps it', existsSync(db));

        await contextMenu(win, tree, 'Shop.Web', ef(['Drop Database...']));
        await pickQuick(win, /ShopContext/, 180);
        const again = await modal(win, 180);
        const recorded = recordTerminal();
        await again?.press('Drop Database');
        check('Drop Database deletes it', await until(() => !existsSync(db), 180), readdirSync(web).join(', '));
        await until(taskEnded, 60);
        const text = await recorded();
        check('the terminal ran dotnet ef database drop --force with the project and the context',
            new RegExp(String.raw`${DOTNET_NO_SPACE}efdatabasedrop--force--project\S*?Shop\.Web\.csproj--contextShop\.Web\.ShopContext`, 'i').test(text), text.slice(0, 1500));
    });

    await part('unloaded project', async () => {
        await contextMenu(win, tree, 'Shop.Data', ['Unload Project']);
        await checkEventually('an unloaded project has no Entity Framework submenu', () => menuLabels(win, tree, 'Shop.Data*'),
            labels => labels.includes('Reload Project') && !labels.includes('Entity Framework'), { timeout: 20000, intervals: [1000] });
    });
} finally {
    await app.close();
}
