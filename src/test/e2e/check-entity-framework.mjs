// docs/entity-framework.md, the forms of the Entity Framework commands with EF Core, on a copy of src/__fixtures__/entity-framework: Shop.Web
// (a web project with SQLite and two DbContexts), Shop.Data (a library with a third DbContext that configures itself) and Shop.Plain (no
// Entity Framework). SQLite, no database server; dotnet-ef is a local tool in the copy's tool manifest (installed through the question,
// Install for this Repository, into the check's throwaway HOME, nothing global). EF6: check-ef6.mjs.
// - the submenu: on Shop.Web and Shop.Data, every command with "..." (it opens a form), no Enable Migrations (EF6 only), not on Shop.Plain
//   (Reverse Engineer... only), not on an unloaded project
// - without dotnet-ef: the form opens and, looking for the DbContexts, asks to install dotnet-ef 10.x (the project's EF Core major) for the
//   repository or globally; Cancel installs nothing and the form says so; Install for this Repository writes 10.x into the tool manifest and
//   the form lists the two DbContexts; the name is checked in the form (no class name: refused, Run disabled)
// - dotnet-ef 9 in the tool manifest (put there by the check): the note that the project uses EF Core 10; Update to 10.x writes 10.x
// - the library without a startup project: Run says to pick one; picking Shop.Web in the form lists the DbContexts again, the command line
//   shows --startup-project, Run adds the migration (the files appear, the terminal ran the line the form showed)
// - Add Migration on Shop.Web: the command line follows the DbContext picked (--context), Run adds it and the new migration opens, not its Designer file (#157); opened again, the form has the
//   DbContext and the startup project used last
// - Update Database... (last migration: no question, the .db file exists); Remove Last Migration...: EF's message on an applied migration,
//   an unapplied one goes; the solution builds with the migrations
// - Generate SQL Script...: From (initial), To the migrations, Run: an untitled SQL editor with CREATE TABLE; Idempotent on SQLite: EF's
//   message in the form; a DbContext without migrations: the form says it found none
// - a manifest whose dotnet-ef is not restored on this machine (a fresh clone): the form restores it; List Migrations... runs in the terminal
// - #175: Check Pending Model Changes... (dotnet ef migrations has-pending-model-changes): no changes, a notification says so; a property
//   without a migration: the warning, and EF's own words in the terminal; DbContext Info... (dotnet ef dbcontext info): type, provider, data source
// - Update Database... with a target: the list says applied / not applied, forward without a question, back asks (Cancel does nothing)
// - Bundle Migrations...: This machine, the file prefilled next to the solution; Run writes efbundle, which applies the migrations
// - Optimize DbContext...: CompiledModels prefilled, a folder outside the project refused in the form; Compiled + namespace: the model there
// - Drop Database...: Run asks, naming shop.db; Cancel keeps it (the form stays), Run again and Drop Database deletes it
// Needs the .NET 10 SDK; restores from nuget.org.
import { existsSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { arch, platform } from 'node:process';
import { delimiter, join } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, contextMenu, menuLabels, findFrame, modal, clearToasts, terminalBuffer, terminalText, isolateHome, sh, settle, part, check, runCommand,
    DOTNET_IN_TERMINAL, samePath, editorTabs, waitForToast,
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
    /** The terminal text on one line: long commands wrap */
    const terminal = async () => (await terminalText(win)).replace(/\s*\n\s*/g, '');
    /** The terminal's whole buffer on one line, scrollback included: for a command line that the command's output (EF's SQL log on
     *  Windows) has scrolled out of the visible rows. Read once the task has ended */
    const wholeTerminal = async () => (await terminalBuffer(app, win)).replace(/\s*\n\s*/g, '');
    /**
     * Records the terminal from now on (read every 300 ms, so a command line that scrolls out of the visible rows under a long output
     * stays); the returned function stops and gives the rows seen, without any whitespace: a row that wraps at a space loses it
     */
    const recordTerminal = () => {
        const seen = new Set();
        let on = true;
        const read = async () => { for (const line of (await terminalText(win)).split('\n')) seen.add(line); };
        const loop = (async () => { try { while (on) { await read(); await win.waitForTimeout(300); } } catch { /* window closed */ } })();
        return async () => { on = false; await loop; await read(); return [...seen].join('').replace(/\s+/g, ''); };
    };
    /** `dotnet` (a path before it, .exe on Windows) in the whitespace-free text of recordTerminal; match with the `i` flag: Windows shows `dotnet.EXE` */
    const DOTNET_NO_SPACE = String.raw`dotnet(?:\.exe)?`;
    const taskEnded = async () => /Terminal will be reused|press any key to close/i.test(await terminalText(win));
    const ef = path => ['Entity Framework', ...path];

    // ---- the form ----
    /** Opens Entity Framework > <item> of the project; the form's frame once its title is there */
    const openForm = async (project, item, title) => {
        await contextMenu(win, tree, project, ef([item]));
        const form = await findFrame(win, new RegExp(`${title}: ${project.replace(/\./g, '\\.')}`), 60);
        check(`(the form ${title}: ${project} opens)`, !!form);
        return form;
    };
    const formText = form => form.locator('body').innerText({ timeout: 2000 }).catch(() => '');
    /** Until the DbContexts are listed (dotnet ef dbcontext list builds the project) */
    const contextsListed = async (form, seconds = 240) => until(async () => !/Looking for DbContexts/.test(await formText(form)) && /DbContext/.test(await formText(form)), seconds);
    const commandLine = form => form.locator('#command-line').innerText({ timeout: 2000 }).catch(() => '');
    const choose = async (form, id, option) => {
        await form.locator(`#${id}`).click();
        await form.getByRole('option', { name: option, exact: true }).click();
    };
    const selected = (form, id) => form.locator(`#${id}`).innerText({ timeout: 2000 }).catch(() => '');
    const runButton = form => form.getByRole('button', { name: 'Run', exact: true });
    /** Until the form's tab is gone (Run started the command) */
    const closed = async (title, seconds = 60) => until(async () => !(await findFrame(win, new RegExp(title), 1)), seconds);

    await expandPath(win, tree, ['Shop']);
    await settle(win, tree);

    await part('without dotnet-ef', async () => {
        const form = await openForm('Shop.Web', 'Add Migration...', 'Add Migration');
        // The same install as every tool (Manage .NET Tools): for the repository's tool manifest or globally; Cancel installs nothing
        const question = await modal(win, 120);
        check('looking for the DbContexts, a question says Entity Framework needs dotnet-ef and names the version of the project\'s EF Core major',
            !!question && /need dotnet-ef\. Install dotnet-ef 10\.(\d+\.\d+|x) \(matches the project's EF Core 10\)\?/.test(question.text), question?.text ?? '');
        check('and offers to install it for the repository or globally', !!question && ['Install for this Repository', 'Install Globally'].every(b => question.buttons.includes(b)), JSON.stringify(question?.buttons));
        if (question) await question.press('Cancel');
        check('nothing is installed (no tool manifest)', !existsSync(join(ws.folder, 'dotnet-tools.json')) && !existsSync(join(ws.folder, '.config', 'dotnet-tools.json')));
        await checkEventually('the form says dotnet-ef is not installed', () => formText(form), text => /dotnet-ef is not installed/.test(text), { timeout: 10000 });
        await form.getByRole('button', { name: 'Cancel', exact: true }).click();
        check('Cancel closes the form', await closed('Add Migration: Shop\\.Web', 15));
        await clearToasts(win);
    });

    const manifestVersion = () => {
        const file = [join(ws.folder, 'dotnet-tools.json'), join(ws.folder, '.config', 'dotnet-tools.json')].find(f => existsSync(f));
        try { return file && JSON.parse(readFileSync(file, 'utf8')).tools['dotnet-ef'].version; } catch { return undefined; }
    };

    await part('install for this repository, then the form lists the DbContexts; the name is checked', async () => {
        const form = await openForm('Shop.Web', 'Add Migration...', 'Add Migration');
        const question = await modal(win, 120);
        check('the question to install dotnet-ef 10.x again', !!question && /Install dotnet-ef 10\./.test(question.text), question?.text ?? '');
        await question?.press('Install for this Repository');
        check('the form lists the two DbContexts of Shop.Web after the install', await contextsListed(form, 300) && await form.locator('#context').count() === 1, await formText(form));
        check('dotnet-ef 10.x is in the tool manifest the install created (the project\'s EF Core major)', /^10\./.test(manifestVersion() ?? ''), String(manifestVersion()));
        check('the name is asked first and Run waits for it', /Enter a name/.test(await formText(form)) && await runButton(form).isDisabled(), await formText(form));
        await form.locator('#name').fill('Add Orders');
        await checkEventually('a name with a space is refused: it becomes a class name', () => formText(form), text => /Use letters, digits and underscores, not starting with a digit/.test(text));
        await form.locator('#name').fill('1Orders');
        check('a name starting with a digit is refused, Run stays disabled', await runButton(form).isDisabled());
        await form.locator('#name').fill('AddOrders');
        await checkEventually('a class name is taken', () => runButton(form).isEnabled({ timeout: 1000 }));
        await form.getByRole('button', { name: 'Cancel', exact: true }).click();
        await closed('Add Migration: Shop\\.Web', 15);
        check('Cancel: no migration', migrations().length === 0, JSON.stringify(migrations()));
    });

    await part('menus', async () => {
        const webMenu = await menuLabels(win, tree, 'Shop.Web', 'Entity Framework');
        check('Shop.Web has the Entity Framework submenu with Reverse Engineer... and the ten dotnet ef commands, each opening a form (...)',
            ['Reverse Engineer...', 'Add Migration...', 'List Migrations...', 'Update Database...', 'Generate SQL Script...', 'Bundle Migrations...', 'Remove Last Migration...',
                'Check Pending Model Changes...', 'DbContext Info...', 'Optimize DbContext...', 'Drop Database...']
                .every(l => webMenu.includes(l)) && !webMenu.includes('Refresh from Database'), JSON.stringify(webMenu));
        check('no Update Database to Migration... (Update Database... has the target) and no Enable Migrations... (EF6)',
            !webMenu.includes('Update Database to Migration...') && !webMenu.includes('Enable Migrations...'), JSON.stringify(webMenu));
        const plain = await menuLabels(win, tree, 'Shop.Plain', 'Entity Framework');
        check('Shop.Plain (C#, no Entity Framework package) has the submenu with Reverse Engineer... only', JSON.stringify(plain) === JSON.stringify(['Reverse Engineer...']), JSON.stringify(plain));
        const data = await menuLabels(win, tree, 'Shop.Data');
        check('Shop.Data (the library with the package) has it', data.includes('Entity Framework'), JSON.stringify(data));
    });

    // Then dotnet-ef of another major than the project's EF Core in the manifest the install wrote (a repository that kept an old one)
    const downgrade = await sh(ws, 'dotnet tool update dotnet-ef --version 9.0.* --allow-downgrade 2>&1');
    check('(dotnet-ef 9 is put into the tool manifest)', /successfully|was reinstalled|downgraded/i.test(downgrade), downgrade.slice(-800));

    await part('the library: the startup project in the form', async () => {
        const form = await openForm('Shop.Data', 'Add Migration...', 'Add Migration');
        // dotnet-ef 9 in the manifest, EF Core 10 in the project: the note once per workspace, Update writes the newest 10.x into the manifest
        const note = await modal(win, 120);
        check('a note says the installed dotnet-ef has another major than the project\'s EF Core',
            !!note && /dotnet-ef 9\.0\.\d+ is installed; the project uses EF Core 10\./.test(note.text), note?.text ?? '');
        check('with Update to 10.x and Not Now', !!note && ['Update to 10.x', 'Not Now'].every(b => note.buttons.includes(b)), JSON.stringify(note?.buttons));
        if (note) await note.press('Update to 10.x');
        check('Update writes dotnet-ef 10 into the tool manifest', await until(() => /^10\./.test(manifestVersion() ?? ''), 180), String(manifestVersion()));
        await contextsListed(form);
        check('no startup project in the solution: the form starts with none', /\(none: the DbContext project starts itself\)/.test(await selected(form, 'startupProject')), await selected(form, 'startupProject'));
        await form.locator('#name').fill('Inventory');
        await runButton(form).click();
        await checkEventually('Run says the library cannot start and to pick a startup project', () => formText(form),
            text => /Shop\.Data cannot start\. Pick the project that starts your application as startup project\./.test(text), { timeout: 60000 });
        await choose(form, 'startupProject', 'Shop.Web');
        await checkEventually('the command line has --startup-project now', () => commandLine(form), text => /--startup-project \S*Shop\.Web\.csproj/.test(text), { timeout: 30000 });
        await contextsListed(form);
        // The startup project's services have the web project's contexts; the library's own is found in its assembly
        if (await form.locator('#context').count()) await choose(form, 'context', 'Shop.Data.InventoryContext');
        await checkEventually('and the DbContext picked', () => commandLine(form), text => /--context Shop\.Data\.InventoryContext/.test(text), { timeout: 15000 });
        const shown = (await commandLine(form)).replace(/\s+/g, '');
        await runButton(form).click();
        check('Run closes the form', await closed('Add Migration: Shop\\.Data', 120));
        check('the library\'s migration files appear', await until(() => !!migrationFile('Inventory', 'Shop.Data'), 180), JSON.stringify(migrations('Shop.Data')));
        await until(taskEnded, 60);
        const text = (await wholeTerminal()).replace(/\s+/g, '');
        check('the terminal ran the command line the form showed', text.includes(shown.replace(/^dotnet/, '')) && new RegExp(String.raw`efmigrationsaddInventory--project\S*Shop\.Data\.csproj--startup-project\S*Shop\.Web\.csproj--contextShop\.Data\.InventoryContext`).test(text),
            `${shown}\n${text.slice(-800)}`);
    });

    /** Add Migration on Shop.Web with ShopContext, through the form */
    const addMigration = async name => {
        const form = await openForm('Shop.Web', 'Add Migration...', 'Add Migration');
        await contextsListed(form);
        if (!/ShopContext/.test(await selected(form, 'context'))) await choose(form, 'context', 'Shop.Web.ShopContext');
        await form.locator('#name').fill(name);
        await form.locator('#name').press('Enter');
        await closed('Add Migration: Shop\\.Web', 120);
        check(`(migration ${name} is added)`, await until(() => !!migrationFile(name), 180), JSON.stringify(migrations()));
        await until(taskEnded, 60);
    };

    await part('add migration: the DbContext picked, then remembered', async () => {
        const form = await openForm('Shop.Web', 'Add Migration...', 'Add Migration');
        await contextsListed(form);
        await form.locator('#name').fill('Initial');
        await choose(form, 'context', 'Shop.Web.AuditContext');
        await checkEventually('the command line follows the DbContext picked', () => commandLine(form), text => /--context Shop\.Web\.AuditContext/.test(text), { timeout: 15000 });
        await choose(form, 'context', 'Shop.Web.ShopContext');
        await checkEventually('(and back)', () => commandLine(form), text => /ef migrations add Initial --project \S*Shop\.Web\.csproj --context Shop\.Web\.ShopContext/.test(text), { timeout: 15000 });
        check('a web project is its own startup project (no --startup-project), although Shop.Web was the startup project used last', !/--startup-project/.test(await commandLine(form)), await commandLine(form));
        await form.locator('#name').press('Enter');
        check('Enter runs it: the form closes', await closed('Add Migration: Shop\\.Web', 120));
        check('the migration files appear', await until(() => !!migrationFile('Initial') && migrations().some(f => /ShopContextModelSnapshot\.cs$/.test(f)), 180), JSON.stringify(migrations()));
        await until(taskEnded, 60);
        // Like Visual Studio's Add-Migration (#157): the new migration opens, not its Designer file
        await checkEventually('the new migration opens in the editor (the active tab), not its .Designer.cs',
            async () => (await win.locator('.editor-group-container.active .tabs-container .tab.active .label-name').first().textContent({ timeout: 1000 }).catch(() => ''))?.trim(),
            tab => tab === migrationFile('Initial'), { timeout: 30000 });
        check('no tab of the Designer file', !(await editorTabs(win)).some(t => /\.Designer\.cs$/.test(t)), JSON.stringify(await editorTabs(win)));
        // read after the tab checks: reading the whole buffer focuses the terminal
        const text = await wholeTerminal();
        check('the terminal ran dotnet ef migrations add with the project and the context', new RegExp(String.raw`${DOTNET_IN_TERMINAL} ef migrations add Initial --project \S*Shop\.Web\.csproj --context Shop\.Web\.ShopContext`).test(text), text.slice(-800));

        const again = await openForm('Shop.Web', 'Add Migration...', 'Add Migration');
        await contextsListed(again);
        check('opened again: the DbContext used last is prefilled, the name is empty', /Shop\.Web\.ShopContext/.test(await selected(again, 'context')) && await again.locator('#name').inputValue() === '',
            `${await selected(again, 'context')} / ${await again.locator('#name').inputValue()}`);
        check('and the startup project used last in the solution', /Shop\.Web/.test(await selected(again, 'startupProject')), await selected(again, 'startupProject'));
        await again.getByRole('button', { name: 'Cancel', exact: true }).click();
        await closed('Add Migration: Shop\\.Web', 15);
    });

    await part('update database', async () => {
        const form = await openForm('Shop.Web', 'Update Database...', 'Update Database');
        await contextsListed(form);
        check('the target is the last migration', /\(last migration\)/.test(await selected(form, 'target')), await selected(form, 'target'));
        await runButton(form).click();
        const ask = await modal(win, 5);
        check('forward: no question', !ask, ask?.text);
        check('then the database exists', await until(() => existsSync(join(web, 'shop.db')), 180), readdirSync(web).join(', '));
        await until(taskEnded, 60);
        const list = await efList();
        check('with the migration applied', Array.isArray(list) && list.length === 1 && list[0].applied === true, JSON.stringify(list).slice(0, 800));
    });

    await part('remove last migration', async () => {
        const form = await openForm('Shop.Web', 'Remove Last Migration...', 'Remove Migration');
        await contextsListed(form);
        check('Force is off', !await form.locator('#force').isChecked());
        await runButton(form).click();
        check('an applied migration: EF\'s message in the terminal', await until(async () => /has already been applied to the database/.test(await terminal()), 180), (await terminal()).slice(-800));
        check('and its files stay', !!migrationFile('Initial'), JSON.stringify(migrations()));

        // A migration that is not applied goes
        await addMigration('Unwanted');
        const again = await openForm('Shop.Web', 'Remove Last Migration...', 'Remove Migration');
        await contextsListed(again);
        await runButton(again).click();
        check('Remove Last Migration deletes a migration that is not applied', await until(() => !migrationFile('Unwanted'), 180), JSON.stringify(migrations()));
        check('the applied one stays', !!migrationFile('Initial'), JSON.stringify(migrations()));
        await until(taskEnded, 60);
    });

    await part('the generated migrations build', async () => {
        const out = await sh(ws, 'dotnet build Shop.slnx 2>&1');
        check('dotnet build of the solution with the migrations of Shop.Web and Shop.Data', /Build succeeded/.test(out) && /\b0 Error\(s\)|0 error/.test(out), out.slice(-1500));
    });

    /** A property more in Product, so the next migration has something to do */
    const changeModel = property => {
        const file = join(web, 'ShopContext.cs');
        writeFileSync(file, readFileSync(file, 'utf8').replace('    public string Name { get; set; } = "";\n', `    public string Name { get; set; } = "";\n    public int ${property} { get; set; }\n`));
    };

    await part('generate SQL script', async () => {
        changeModel('Price');
        await addMigration('AddPrice');
        changeModel('Stock');
        await addMigration('AddStock');
        await clearToasts(win);
        const form = await openForm('Shop.Web', 'Generate SQL Script...', 'Generate SQL Script');
        await contextsListed(form);
        check('the migrations are listed', await until(async () => !/Reading the migrations/.test(await formText(form)), 180), await formText(form));
        check('From: (initial) to start with', /\(initial: the empty database\)/.test(await selected(form, 'from')), await selected(form, 'from'));
        await form.locator('#to').click();
        const toOptions = await form.getByRole('option').allInnerTexts();
        check('To: the last migration first, then the migrations oldest first', toOptions[0] === '(last migration)' && toOptions[1] === 'Initial' && toOptions.at(-1) === 'AddStock', JSON.stringify(toOptions));
        await form.getByRole('option', { name: 'AddStock', exact: true }).click();
        check('not idempotent to start with; no output file (an unsaved editor)', !await form.locator('#idempotent').isChecked() && await form.locator('#output').inputValue() === '');
        await checkEventually('the command line', () => commandLine(form), text => new RegExp(`ef migrations script 0 ${migrationId('AddStock')} --project`).test(text), { timeout: 15000 });
        await runButton(form).click();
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

        // Idempotent on SQLite: EF refuses, the form says why
        const again = await openForm('Shop.Web', 'Generate SQL Script...', 'Generate SQL Script');
        await contextsListed(again);
        await again.locator('#idempotent').check();
        await runButton(again).click();
        await checkEventually('Idempotent on SQLite: EF\'s message in the form', () => again.getByRole('alert').innerText({ timeout: 1000 }).catch(() => ''),
            text => /Generate SQL Script failed for Shop\.Web/.test(text) && /not currently supported for SQLite/.test(text), { timeout: 180000 });

        // A DbContext without migrations
        await choose(again, 'context', 'Shop.Web.AuditContext');
        await checkEventually('AuditContext: the form found no migrations', () => formText(again), text => /No migrations found yet/.test(text), { timeout: 180000 });
        await again.getByRole('button', { name: 'Cancel', exact: true }).click();
        await clearToasts(win);
    });

    await part('list migrations', async () => {
        // A fresh clone: the manifest lists dotnet-ef but this machine has not restored it; the form restores it first
        const toolFolder = join(process.env.HOME, '.nuget', 'packages', 'dotnet-ef');
        if (existsSync(toolFolder)) renameSync(toolFolder, `${toolFolder}.moved`);
        const form = await openForm('Shop.Web', 'List Migrations...', 'List Migrations');
        await contextsListed(form);
        check('dotnet-ef was restored from the tool manifest first (not installed again)', existsSync(toolFolder), existsSync(join(process.env.HOME, '.nuget', 'packages')) ? readdirSync(join(process.env.HOME, '.nuget', 'packages')).filter(d => /ef/.test(d)).join(', ') : 'no packages folder');
        if (!/ShopContext/.test(await selected(form, 'context'))) await choose(form, 'context', 'Shop.Web.ShopContext');
        check('a connection string can be given (optional)', await form.locator('#connection').inputValue() === '');
        const recorded = recordTerminal();
        await runButton(form).click();
        // Initial is applied, AddPrice and AddStock are not
        const listed = await until(async () => new RegExp(`${migrationId('AddStock')} \\(Pending\\)`).test(await terminal()), 180);
        await until(taskEnded, 60);
        const text = await terminal();
        const all = await recorded();
        check('the terminal ran dotnet ef migrations list with the project and the context',
            new RegExp(String.raw`${DOTNET_NO_SPACE}efmigrationslist--project\S*?Shop\.Web\.csproj--contextShop\.Web\.ShopContext`, 'i').test(all), all.slice(-800));
        check('and lists the migrations, (Pending) after those the database does not have',
            listed && new RegExp(`${migrationId('Initial')}(?! \\(Pending)`).test(text) && new RegExp(`${migrationId('AddPrice')} \\(Pending\\)`).test(text), text.slice(-800));
    });

    // #175: the model against its last migration, and what the DbContext connects to
    await part('check pending model changes and dbcontext info', async () => {
        const check175 = async () => {
            const form = await openForm('Shop.Web', 'Check Pending Model Changes...', 'Check Pending Model Changes');
            await contextsListed(form);
            if (!/ShopContext/.test(await selected(form, 'context'))) await choose(form, 'context', 'Shop.Web.ShopContext');
            await checkEventually('(the command line: dotnet ef migrations has-pending-model-changes)', () => commandLine(form),
                text => /ef migrations has-pending-model-changes --project \S*Shop\.Web\.csproj --context Shop\.Web\.ShopContext/.test(text), { timeout: 15000 });
            await clearToasts(win);
            const recorded = recordTerminal();
            await runButton(form).click();
            const toast = await waitForToast(win, /The model of Shop\.Web has/, 240);
            await until(taskEnded, 60);
            return { toast: toast ? (await toast.innerText()).replace(/\s+/g, ' ') : '', terminal: await recorded() };
        };
        const clean = await check175();
        check('the model has no changes since the last migration: the notification says so', /The model of Shop\.Web has no changes since the last migration\./.test(clean.toast), clean.toast || 'no notification');
        check('the terminal ran dotnet ef migrations has-pending-model-changes with the project and the context',
            new RegExp(String.raw`${DOTNET_NO_SPACE}efmigrationshas-pending-model-changes--project\S*?Shop\.Web\.csproj--contextShop\.Web\.ShopContext`, 'i').test(clean.terminal), clean.terminal.slice(-800));
        const file = join(web, 'ShopContext.cs');
        const before = readFileSync(file, 'utf8');
        changeModel('Rating');
        const changed = await check175();
        writeFileSync(file, before);
        check('a property without a migration: the warning says the model has changes that no migration has yet',
            /The model of Shop\.Web has changes that no migration has yet, or the check failed/.test(changed.toast), changed.toast || 'no notification');
        check('and the terminal has EF\'s own words', /Changeshavebeenmadetothemodelsincethelastmigration/i.test(changed.terminal), changed.terminal.slice(-800));

        const form = await openForm('Shop.Web', 'DbContext Info...', 'DbContext Info');
        await contextsListed(form);
        if (!/ShopContext/.test(await selected(form, 'context'))) await choose(form, 'context', 'Shop.Web.ShopContext');
        const recorded = recordTerminal();
        await runButton(form).click();
        check('DbContext Info: the form closes, the command runs in a task', await closed('DbContext Info: Shop\\.Web', 60));
        check('the terminal shows the type, the provider and the data source', await until(async () => /Type:Shop\.Web\.ShopContext/.test(await terminal().then(t => t.replace(/\s+/g, '')))
            && /Providername:Microsoft\.EntityFrameworkCore\.Sqlite/i.test((await terminal()).replace(/\s+/g, '')) && /Datasource:\S*shop\.db/i.test((await terminal()).replace(/\s+/g, '')), 240), (await terminal()).slice(-800));
        await until(taskEnded, 60);
        const text = await recorded();
        check('the terminal ran dotnet ef dbcontext info with the project and the context',
            new RegExp(String.raw`${DOTNET_NO_SPACE}efdbcontextinfo--project\S*?Shop\.Web\.csproj--contextShop\.Web\.ShopContext`, 'i').test(text), text.slice(-800));
    });

    await part('update database to a migration', async () => {
        const form = await openForm('Shop.Web', 'Update Database...', 'Update Database');
        await contextsListed(form);
        check('the migrations are read with the database', await until(async () => !/Reading the migrations/.test(await formText(form)), 180), await formText(form));
        await form.locator('#target').click();
        const items = await form.getByRole('option').allInnerTexts();
        check('lists the last migration, the migrations applied / not applied and (initial)',
            items[0] === '(last migration)' && items[1] === 'Initial (applied)' && items[2] === 'AddPrice (not applied)' && items[3] === 'AddStock (not applied)' && /^\(initial/.test(items.at(-1) ?? ''), JSON.stringify(items));
        await form.getByRole('option', { name: 'AddStock (not applied)', exact: true }).click();
        await runButton(form).click();
        const ask = await modal(win, 3);
        check('forward: no question', !ask, ask?.text);
        await ask?.press('Cancel');
        const applied = async () => { const list = await efList(); return Array.isArray(list) ? list.filter(m => m.applied).map(m => m.name) : []; };
        check('forward: the database is at AddStock', await until(async () => (await applied()).length === 3, 180), JSON.stringify(await efList()).slice(0, 800));
        await until(taskEnded, 60);
        const text = await wholeTerminal();
        check('in the terminal: dotnet ef database update <migration>', new RegExp(`${DOTNET_IN_TERMINAL} ef database update ${migrationId('AddStock')} --project`).test(text), text.slice(-800));

        // Back: asks; Cancel does nothing and the form stays
        const back = await openForm('Shop.Web', 'Update Database...', 'Update Database');
        await contextsListed(back);
        await until(async () => !/Reading the migrations/.test(await formText(back)), 180);
        await choose(back, 'target', 'Initial (applied)');
        await runButton(back).click();
        const question = await modal(win, 60);
        check('back: asks "This reverts the database to Initial"', !!question && /This reverts the database to Initial/.test(question.text), question?.text);
        await question?.press('Cancel');
        await win.waitForTimeout(5000); // deliberate: Cancel must run NO update; it would show within this
        check('Cancel does nothing (still at AddStock)', (await applied()).length === 3, JSON.stringify(await efList()).slice(0, 800));
        const whole = await wholeTerminal();
        check('and no update to Initial ran', !new RegExp(`database update ${migrationId('Initial')}`).test(whole), whole.slice(-600));
        check('the form stays open', !!await findFrame(win, /Update Database: Shop\.Web/, 5));
        await back.getByRole('button', { name: 'Cancel', exact: true }).click();
    });

    await part('bundle migrations', async () => {
        const rid = `${platform === 'win32' ? 'win' : platform === 'darwin' ? 'osx' : 'linux'}-${arch}`;
        const bundle = join(ws.folder, platform === 'win32' ? 'efbundle.exe' : 'efbundle');
        const form = await openForm('Shop.Web', 'Bundle Migrations...', 'Bundle Migrations');
        await contextsListed(form);
        check(`the runtime: This machine (${rid})`, (await selected(form, 'runtime')).includes(`This machine (${rid})`), await selected(form, 'runtime'));
        await form.locator('#runtime').click();
        const runtimes = await form.getByRole('option').allInnerTexts();
        check('and the usual ones', runtimes.includes('linux-x64') && runtimes.includes('win-x64'), JSON.stringify(runtimes));
        await win.keyboard.press('Escape');
        // the form shows VS Code's path (c:\... on Windows), node's is C:\...: samePath ignores the drive letter's case
        const selfContained = await form.locator('#selfContained').isChecked();
        const output = await form.locator('#output').inputValue();
        check('not self-contained; the file next to the solution', !selfContained && samePath(output.replace(/\\/g, '/'), bundle.replace(/\\/g, '/')),
            `selfContained=${selfContained}, ${output} vs ${bundle}`);
        if (!/ShopContext/.test(await selected(form, 'context'))) await choose(form, 'context', 'Shop.Web.ShopContext');
        const recorded = recordTerminal();
        await runButton(form).click();
        check('the bundle is written', await until(() => existsSync(bundle), 300), readdirSync(ws.folder).join(', '));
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
        const form = await openForm('Shop.Web', 'Optimize DbContext...', 'Optimize DbContext');
        await contextsListed(form);
        check('the folder: CompiledModels to start with', await form.locator('#outputDir').inputValue() === 'CompiledModels', await form.locator('#outputDir').inputValue());
        await form.locator('#outputDir').fill('../Outside');
        await checkEventually('a folder outside the project is refused, Run waits', async () => /Enter a folder inside the project/.test(await formText(form)) && await runButton(form).isDisabled({ timeout: 1000 }), Boolean, { timeout: 10000 });
        await form.locator('#outputDir').fill('Compiled');
        await form.locator('#namespace').fill('Shop.Web.Compiled');
        if (!/ShopContext/.test(await selected(form, 'context'))) await choose(form, 'context', 'Shop.Web.ShopContext');
        const recorded = recordTerminal();
        await form.locator('#namespace').press('Enter');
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
        const form = await openForm('Shop.Web', 'Drop Database...', 'Drop Database');
        await contextsListed(form);
        if (!/ShopContext/.test(await selected(form, 'context'))) await choose(form, 'context', 'Shop.Web.ShopContext');
        await runButton(form).click();
        const ask = await modal(win, 180);
        check('Run asks, naming the database: Drop the database shop.db of Shop.Web?', !!ask && /Drop the database \S*shop\.db of Shop\.Web\? All its data is lost\./.test(ask.text)
            && ask.buttons.includes('Drop Database'), JSON.stringify(ask));
        await ask?.press('Cancel');
        await win.waitForTimeout(3000); // deliberate: after Cancel nothing may drop the database; a wrongly started drop would delete it within this
        check('Cancel keeps it', existsSync(db));
        await checkEventually('and the form stays, Run usable again', () => runButton(form).isEnabled({ timeout: 1000 }), Boolean, { timeout: 10000 });
        await runButton(form).click();
        const again = await modal(win, 180);
        const recorded = recordTerminal();
        await again?.press('Drop Database');
        check('Drop Database deletes it', await until(() => !existsSync(db), 180), readdirSync(web).join(', '));
        await until(taskEnded, 60);
        const text = await recorded();
        check('the terminal ran dotnet ef database drop --force with the project and the context',
            new RegExp(String.raw`${DOTNET_NO_SPACE}efdatabasedrop--force--project\S*?Shop\.Web\.csproj--contextShop\.Web\.ShopContext`, 'i').test(text), text.slice(0, 1500));
    });

    // Last: the form keeps the connection string for the next commands. VS Code echoed a task's whole command line, the password with
    // it; a command with a connection string runs in a terminal of the extension's own that shows it masked
    await part('a connection string: masked in the terminal, Ctrl+C ends the command', async () => {
        const secret = 'S3cretPw9';
        const freshTerminal = async () => { await runCommand(win, 'Terminal: Kill All Terminals'); await until(async () => !(await terminalText(win)).trim(), 15); };
        // Microsoft.Data.Sqlite refuses a password without an encryption library: EF lists the migrations without the database's state
        const listWithConnection = async (beforeRun = async () => undefined) => {
            const form = await openForm('Shop.Web', 'List Migrations...', 'List Migrations');
            await contextsListed(form);
            if (!/ShopContext/.test(await selected(form, 'context'))) await choose(form, 'context', 'Shop.Web.ShopContext');
            await form.locator('#connection').fill(`Data Source=shop.db;Password=${secret}`);
            await beforeRun();
            await freshTerminal();
            await runButton(form).click();
        };
        await listWithConnection();
        const recorded = recordTerminal();
        const listed = await until(async () => new RegExp(migrationId('AddStock')).test(await terminal()), 180);
        await until(taskEnded, 60);
        const all = await recorded();
        check('the terminal shows the command line with the password as ***',
            /Executingtask:\S*?efmigrationslist--connection'DataSource=shop\.db;Password=\*\*\*'--project\S*?Shop\.Web\.csproj/i.test(all), all.slice(0, 1500));
        check('and nowhere the password', !all.includes(secret), all.slice(0, 1500));
        check('the command ran: the migrations are listed, no exit code', listed && !/exitcode:[1-9]/i.test(all), all.slice(-800));

        // Ctrl+C while dotnet ef builds (a changed file makes the build take a while)
        const program = join(web, 'Program.cs');
        writeFileSync(program, `${readFileSync(program, 'utf8')}\n// changed ${Date.now()}\n`);
        await listWithConnection();
        // as soon as the command line is there: dotnet ef builds first (seconds), the listing comes after it
        const running = await until(async () => /Executing task:/.test(await terminal()), 60);
        await win.locator('.terminal-wrapper.active .xterm, .terminal .xterm').first().click();
        await win.keyboard.press('Control+c');
        const ended = await until(taskEnded, 30);
        const afterStop = await terminal();
        check('Ctrl+C ends the command before EF listed anything (an exit code that is not 0)',
            running && ended && !new RegExp(migrationId('AddStock')).test(afterStop) && /exit\s*code:\s*[1-9]/i.test(afterStop), afterStop.slice(-800));
        if (platform === 'linux') {
            // this check's own: the processes that name its copy of the project
            const left = async () => (await sh(ws, 'ps -eo args 2>&1')).split('\n').filter(l => l.includes(join(web, 'Shop.Web.csproj')) && /ef\.dll|dotnet-ef|\bbuild\b|msbuild/i.test(l));
            await checkEventually('and what it started (the build, ef) is gone', left, lines => lines.length === 0, { timeout: 20000 });
        }

        // A build error: dotnet ef says only "Build failed" (its build's output is hidden without --verbose), so $msCompile has
        // nothing to match; logged to see what the terminal shows
        const broken = join(web, 'BrokenForCheck.cs');
        // written once the form has listed the DbContexts (that builds the project too)
        await listWithConnection(async () => writeFileSync(broken, 'namespace Shop.Web; class BrokenForCheck { int x = "a"; }\n'));
        await until(taskEnded, 180);
        const failed = await terminal();
        check('a build error: the terminal says the build failed', /Build failed/.test(failed), failed.slice(-800));
        await runCommand(win, 'View: Focus Problems (Errors, Warnings, Infos)');
        const rows = await win.locator('.markers-panel .monaco-list-row').allTextContents().catch(() => []);
        console.log(`(info) Problems after the failed build: ${JSON.stringify(rows).slice(0, 600)}`);
        renameSync(broken, `${broken}.off`);
    });

    await part('unloaded project', async () => {
        await contextMenu(win, tree, 'Shop.Data', ['Unload Project']);
        await checkEventually('an unloaded project has no Entity Framework submenu', () => menuLabels(win, tree, 'Shop.Data*'),
            labels => labels.includes('Reload Project') && !labels.includes('Entity Framework'), { timeout: 20000, intervals: [1000] });
    });
} finally {
    await app.close();
}
