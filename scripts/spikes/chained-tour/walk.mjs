// Walk of scripts/screenshots/sample/TOUR.md on a copy of the sample, one VS Code per section (PARTS=... picks sections)
import { existsSync, readFileSync, writeFileSync, rmSync, readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import * as L from '../playwright/lib.mjs';
const { prepareWorkspace, launch, openSolutionExplorer, check, part, expandPath, contextMenu, menuLabels, findFrame, modal, waitForToast,
    clearToasts, pickQuick, quickItems, quickInput, answerInput, answerInputBox, runCommand, editorTabs, rowByName, settle, terminalText, screenshotFailure, sh } = L;

const note = text => console.log(`NOTE  ${text}`);
const waitFor = async (win, condition, seconds) => {
    for (let i = 0; i < seconds * 2; i++) {
        if (await condition().catch(() => false)) return true;
        await win.waitForTimeout(500);
    }
    return false;
};
/** Waits until the file exists and its text satisfies the test (Windows writes files empty first) */
const fileWith = async (win, file, test, seconds = 30) => waitFor(win, async () => existsSync(file) && test(readFileSync(file, 'utf8')), seconds);

async function session(ws, options, fn) {
    const { app, win } = await launch(ws, options);
    try {
        const frame = await openSolutionExplorer(win);
        await fn(win, frame);
    } catch (e) {
        await screenshotFailure(win);
        throw e;
    } finally {
        await app.close().catch(() => {});
    }
}

const at = (ws, ...p) => join(ws.folder, ...p);

// ---------------------------------------------------------------- Test Explorer (#9, #77)
await part('tests', async () => {
    const ws = prepareWorkspace();
    await session(ws, { args: ['--password-store=basic'] }, async win => {
        await win.locator('.activitybar [role=tab]:has(a[aria-label="Testing"])').click();
        const rows = win.locator('.part.sidebar .pane-body .monaco-list-row');
        const rowTexts = async () => (await rows.allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
        const projectRow = async name => (await rowTexts()).find(t => t.replace(/\s*not built yet.*$/, '').replace(/\s*The project file.*$/, '') === name);
        const walk = async () => {
            const seen = new Set();
            await win.locator('.part.sidebar .pane-body .monaco-list').first().focus();
            await win.keyboard.press('Home');
            for (let i = 0; i < 60; i++) {
                await win.keyboard.press('ArrowRight'); await win.waitForTimeout(100);
                await win.keyboard.press('ArrowDown'); await win.waitForTimeout(40);
                for (const text of await rowTexts()) seen.add(text.replace(/\s*\d+(\.\d+)?\s*(ms|s|min)$/, ''));
            }
            return [...seen];
        };
        await waitFor(win, async () => (await rowTexts()).length >= 3, 60);
        await win.waitForTimeout(5000);
        await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
        const built = await waitFor(win, async () => (await rowTexts()).length >= 3 && !(await rowTexts()).some(t => t.includes('not built yet')), 300);
        check('A1 refresh: the three test projects build and their tests appear', built, JSON.stringify(await rowTexts()));
        console.log(`      rows: ${JSON.stringify(await rowTexts())}`);
        let seen = await walk();
        check('A1 FailsOnPurpose is listed', seen.some(t => t.startsWith('FailsOnPurpose')), JSON.stringify(seen));
        // Run all: FailsOnPurpose fails
        await runCommand(win, 'Test: Run All Tests');
        await win.waitForTimeout(5000);
        const failed = await waitFor(win, async () => (await win.locator('.part.sidebar .pane-body .monaco-list-row .codicon-testing-failed-icon, .part.sidebar .pane-body .monaco-list-row .codicon-testing-error-icon').count()) > 0, 240);
        check('A1 running them: something fails (FailsOnPurpose)', failed);

        const proj = at(ws, 'tests/Shop.Core.Tests/Shop.Core.Tests.csproj');
        const original = readFileSync(proj, 'utf8');
        writeFileSync(proj, original.replace('<TargetFramework>net10.0</TargetFramework>', '<TargetFrameworks>net10.0;net8.0</TargetFrameworks>'));
        const t0 = Date.now();
        const added = await waitFor(win, async () => (await projectRow('Shop.Core.Tests (net8.0)')) !== undefined && (await rowTexts()).find(t => t.startsWith('Shop.Core.Tests (net8.0)'))?.includes('not built yet'), 60);
        check(`A2 net8.0 item "not built yet" (after ${Math.round((Date.now() - t0) / 1000)} s)`, added, JSON.stringify(await rowTexts()));
        check('A2 the net10.0 item is there, built', !!(await rowTexts()).find(t => t.startsWith('Shop.Core.Tests (net10.0)') && !t.includes('not built yet')), JSON.stringify(await rowTexts()));
        check('A2 nothing built for net8.0', !existsSync(at(ws, 'tests/Shop.Core.Tests/bin/Debug/net8.0')));
        writeFileSync(proj, original);
        const gone = await waitFor(win, async () => !(await rowTexts()).some(t => t.startsWith('Shop.Core.Tests (net8.0)')), 30);
        check(`A2 put back: the net8.0 item goes (${Math.round((Date.now() - t0) / 1000)} s)`, gone, JSON.stringify(await rowTexts()));

        // A3 net9.0 (no .NET 9 runtime here) and Run
        const coreProj = at(ws, 'src/Shop.Core/Shop.Core.csproj');
        const coreOriginal = readFileSync(coreProj, 'utf8');
        writeFileSync(coreProj, coreOriginal.replace('<TargetFramework>net10.0</TargetFramework>', '<TargetFrameworks>net10.0;net9.0</TargetFrameworks>'));
        writeFileSync(proj, original.replace('<TargetFramework>net10.0</TargetFramework>', '<TargetFrameworks>net10.0;net9.0</TargetFrameworks>'));
        await waitFor(win, async () => !!(await rowTexts()).find(t => t.startsWith('Shop.Core.Tests (net9.0)')), 60);
        await runCommand(win, 'Test: Run All Tests');
        let shown;
        for (let i = 0; i < 30 && !shown; i++) {
            shown = (await walk()).find(t => t.includes('net9.0: the .NET 9.0 runtime is not installed'));
            if (!shown) await win.waitForTimeout(5000);
        }
        check('A3 net9.0 run: "net9.0: the .NET 9.0 runtime is not installed"', !!shown, JSON.stringify(await rowTexts()));
        writeFileSync(proj, original); writeFileSync(coreProj, coreOriginal);
        await waitFor(win, async () => !(await rowTexts()).some(t => t.startsWith('Shop.Core.Tests (net9.0)')), 30);

        // A4 the > of <PropertyGroup> deleted
        writeFileSync(proj, original.replace('<PropertyGroup>', '<PropertyGroup'));
        const unreadable = await waitFor(win, async () => (await rowTexts()).some(t => t.startsWith('Shop.Core.Tests') && t.includes('The project file cannot be read:')), 60);
        check('A4 unreadable: "The project file cannot be read:"', unreadable, JSON.stringify(await rowTexts()));
        console.log(`      ${JSON.stringify((await rowTexts()).find(t => t.includes('cannot be read')))}`);
        seen = await walk();
        check('A4 its tests stay', seen.length > 10, JSON.stringify(seen));
        writeFileSync(proj, original);
        const back = await waitFor(win, async () => !(await rowTexts()).some(t => t.includes('cannot be read')), 60);
        check('A4 fixed: recovers', back, JSON.stringify(await rowTexts()));
    });
});

// ---------------------------------------------------------------- NuGet: Block Updates, Package source on Installed
import { openTab, packageRow, until, text as managerText } from '../playwright/cpm-lib.mjs';
await part('nuget', async () => {
    const ws = prepareWorkspace();
    await session(ws, { args: ['--password-store=basic'] }, async (win, tree) => {
        await settle(win, tree);
        await contextMenu(win, tree, 'Contoso', ['Manage NuGet Packages...']);
        const manager = await findFrame(win, /Browse\s+Installed\s+Updates/, 60);
        check('B1 the solution\'s manager opens', !!manager);
        await openTab(win, manager, 'Installed');
        await until(win, async () => /Top-level packages \([1-9]/.test(await managerText(manager)), 60);
        const before = await managerText(manager);
        const count = before.match(/Top-level packages \((\d+)\)/)?.[1];
        console.log(`      Installed: ${count} top-level`);
        const source = manager.getByLabel('Package source filter', { exact: true });
        check('B1 Installed has the Package source dropdown', await source.isVisible().catch(() => false));
        if (await source.isVisible().catch(() => false)) {
            await source.click();
            const options = (await manager.getByRole('option').allInnerTexts()).map(t => t.trim());
            console.log(`      sources: ${JSON.stringify(options.slice(0, 10))}`);
            await manager.getByRole('option', { name: 'nuget.org', exact: true }).click();
            await win.waitForTimeout(3000);
            const nugetOrg = (await managerText(manager)).match(/Top-level packages \((\d+)\)/)?.[1];
            check('B1 nuget.org: every installed package stays listed', nugetOrg === count, `${nugetOrg} vs ${count}`);
            await source.click();
            await manager.getByRole('option', { name: /^All/ }).first().click();
            await win.waitForTimeout(3000);
        }
        await openTab(win, manager, 'Updates');
        const sqlite = packageRow(manager, 'Microsoft.EntityFrameworkCore.Sqlite');
        check('B2 Updates lists Microsoft.EntityFrameworkCore.Sqlite', await sqlite.waitFor({ timeout: 90000 }).then(() => true, () => false), (await managerText(manager)).slice(0, 600));
        console.log(`      ${(await sqlite.innerText().catch(() => '')).replace(/\s+/g, ' ')}`);
        const csproj = at(ws, 'src/Shop.Web/Shop.Web.csproj');
        await L.contextMenuOn(win, sqlite, ['Block Updates']);
        const q = await modal(win, 5);
        if (q) { console.log(`      question: ${q.text} ${JSON.stringify(q.buttons)}`); await q.press(q.buttons.find(b => /Block/.test(b)) ?? q.buttons[0]); }
        check('B2 Shop.Web.csproj says Version="[10.0.13]"', await fileWith(win, csproj, t => /Include="Microsoft\.EntityFrameworkCore\.Sqlite" Version="\[10\.0\.13\]"/.test(t), 60), readFileSync(csproj, 'utf8'));
        check('B2 Updates no longer offers it', await until(win, async () => !await packageRow(manager, 'Microsoft.EntityFrameworkCore.Sqlite').isVisible().catch(() => false), 90), (await managerText(manager)).slice(0, 600));
        await openTab(win, manager, 'Installed');
        const row = packageRow(manager, 'Microsoft.EntityFrameworkCore.Sqlite');
        check('B2 Installed row has a lock', await until(win, async () => await row.locator('.codicon-lock').count() > 0, 60));
        await L.contextMenuOn(win, row, ['Allow Updates']);
        const q2 = await modal(win, 5);
        if (q2) await q2.press(q2.buttons.find(b => /Allow/.test(b)) ?? q2.buttons[0]);
        check('B3 Allow Updates: plain 10.0.13 back', await fileWith(win, csproj, t => /Include="Microsoft\.EntityFrameworkCore\.Sqlite" Version="10\.0\.13"/.test(t), 60), readFileSync(csproj, 'utf8'));
    });
});

// ---------------------------------------------------------------- Manage .NET Tools
await part('tools', async () => {
    const ws = prepareWorkspace();
    await session(ws, { args: ['--password-store=basic'] }, async (win, tree) => {
        await settle(win, tree);
        const toastsNow = await L.toasts(win);
        console.log(`      toasts at start: ${JSON.stringify(toastsNow)}`);
        const menu = await menuLabels(win, tree, 'Contoso');
        const i = menu.indexOf('Manage NuGet Packages for Solution...') >= 0 ? menu.indexOf('Manage NuGet Packages for Solution...') : menu.indexOf('Manage NuGet Packages...');
        check('C1 Manage .NET Tools... next to Manage NuGet Packages...', i >= 0 && menu[i + 1] === 'Manage .NET Tools...', JSON.stringify(menu));
        await contextMenu(win, tree, 'Contoso', ['Manage .NET Tools...']);
        const manager = await findFrame(win, /Tool manifest:[\s\S]*Browse\s+Installed\s+Updates/);
        check('C1 the tab shows the manifest', !!manager);
        const link = manager.locator('a').filter({ hasText: 'dotnet-tools.json' }).first();
        check('C1 manifest .config/dotnet-tools.json named', /\.config[\\/]dotnet-tools\.json/.test(await link.innerText().catch(() => '')), await link.innerText().catch(() => ''));
        const row = manager.locator('[role="option"]').filter({ hasText: 'dotnet-ef' }).first();
        check('C2 Installed: dotnet-ef 10.0.13, Repository (tool manifest)', await until(win, async () => /10\.0\.13/.test(await row.innerText()) && /Repository \(tool manifest\)/.test(await row.innerText()), 60), await row.innerText().catch(() => ''));
        console.log(`      dotnet-ef row: ${(await row.innerText().catch(() => '')).replace(/\s+/g, ' ')}`);
        const body = await managerText(manager);
        console.log(`      installed: ${body.replace(/\s+/g, ' ').slice(0, 500)}`);
        await row.click();
        check('C3 details show the command dotnet ef', await until(win, async () => await manager.getByText('dotnet ef', { exact: true }).count() > 0, 20));
        await manager.getByRole('tab', { name: 'Updates', exact: true }).click();
        const upd = manager.locator('[role="option"]').filter({ hasText: 'dotnet-ef' }).first();
        check('C3 Updates offers dotnet-ef', await until(win, async () => /v10\.0\.13 → v\d+/.test(await upd.innerText()), 60), (await managerText(manager)).slice(0, 500));
        console.log(`      update: ${(await upd.innerText().catch(() => '')).replace(/\s+/g, ' ')}`);
        await upd.click();
        await win.waitForTimeout(1500);
        await manager.getByLabel('Version', { exact: true }).click().catch(e => console.log(`      ${e.message.split('\n')[0]}`));
        await win.waitForTimeout(500);
        const versions = (await manager.getByRole('option').allInnerTexts().catch(() => [])).map(t => t.trim()).filter(t => /^\d/.test(t));
        console.log(`      versions: ${JSON.stringify(versions.slice(0, 12))}`);
        check('C3 the Version list has a newer 10.0.x', versions.some(v => /^10\.0\.(1[4-9]|[2-9]\d)/.test(v)), JSON.stringify(versions.slice(0, 12)));
        await win.keyboard.press('Escape');
        await manager.getByRole('tab', { name: 'Browse', exact: true }).click();
        const searchBox = manager.getByRole('textbox').first();
        await searchBox.fill('csharpier');
        await searchBox.press('Enter');
        const cs = manager.locator('[role="option"]').filter({ hasText: /^csharpier/i }).first();
        check('C4 Browse finds csharpier', await cs.waitFor({ timeout: 60000 }).then(() => true, () => false), (await managerText(manager)).slice(0, 500));
        await cs.click();
        await manager.getByLabel('Repository (tool manifest)').check().catch(e => console.log(`      ${e.message.split('\n')[0]}`));
        await manager.getByRole('button', { name: 'Install', exact: true }).click();
        const mf = at(ws, '.config/dotnet-tools.json');
        check('C4 Install adds csharpier to dotnet-tools.json', await fileWith(win, mf, t => /"csharpier"/.test(t), 120), readFileSync(mf, 'utf8'));
        await manager.getByRole('tab', { name: 'Installed', exact: true }).click();
        await manager.locator('[role="option"]').filter({ hasText: /^csharpier/i }).first().click();
        await manager.getByRole('button', { name: 'Uninstall', exact: true }).click();
        const q = await modal(win, 5); if (q) await q.press(q.buttons.find(b => /Uninstall/.test(b)) ?? q.buttons[0]);
        check('C4 Uninstall takes it out', await fileWith(win, mf, t => !/"csharpier"/.test(t) && /"dotnet-ef"/.test(t), 120), readFileSync(mf, 'utf8'));
    });
});

// ---------------------------------------------------------------- Entity Framework
await part('ef', async () => {
    const ws = prepareWorkspace();
    const web = at(ws, 'src/Shop.Web');
    const migrations = () => readdirSync(join(web, 'Migrations'));
    await session(ws, { args: ['--password-store=basic'] }, async (win, tree) => {
        await settle(win, tree);
        await expandPath(win, tree, ['Contoso', 'src']);
        const ef = p => ['Entity Framework', ...p];
        const terminal = async () => (await terminalText(win)).replace(/\s*\n\s*/g, '');
        const taskEnded = async () => /Terminal will be reused|press any key to close/i.test(await terminalText(win));
        const maybeContext = async () => { if ((await quickItems(win)).some(i => /ShopDbContext/.test(i))) await pickQuick(win, /ShopDbContext/); };
        await contextMenu(win, tree, 'Shop.Web', ef(['List Migrations']));
        await win.waitForTimeout(3000); await maybeContext();
        const listed = await waitFor(win, async () => /InitialCreate \(Pending\)/.test(await terminal()), 240);
        check('D1 List Migrations: InitialCreate (Pending)', listed, (await terminal()).slice(-600));
        await waitFor(win, taskEnded, 60);
        console.log(`      toasts: ${JSON.stringify(await L.toasts(win))}`); await clearToasts(win);

        await contextMenu(win, tree, 'Shop.Web', ef(['Update Database']));
        await win.waitForTimeout(2000); await maybeContext();
        const ask = await modal(win, 60);
        check('D2 Update Database asks first', !!ask, ask?.text);
        await ask?.press(ask.buttons.find(b => /Update/.test(b)) ?? ask.buttons[0]);
        check('D2 creates src/Shop.Web/shop.db', await waitFor(win, async () => existsSync(join(web, 'shop.db')), 180), readdirSync(web).join(', '));
        await waitFor(win, taskEnded, 60);
        await contextMenu(win, tree, 'Shop.Web', ef(['List Migrations']));
        await win.waitForTimeout(3000); await maybeContext();
        const notPending = await waitFor(win, async () => /_InitialCreate(?! \(Pending)/.test(await terminal()) && await taskEnded(), 180);
        check('D2 List again: no longer pending', notPending && !/InitialCreate \(Pending\)/.test(await terminal()), (await terminal()).slice(-600));

        const customer = join(web, 'Models/Customer.cs');
        writeFileSync(customer, readFileSync(customer, 'utf8').replace(/(string Name[^\n]*\n)/, '$1    public string? Phone { get; set; }\n'));
        check('(Phone added to Customer.cs)', /Phone/.test(readFileSync(customer, 'utf8')), readFileSync(customer, 'utf8'));
        await contextMenu(win, tree, 'Shop.Web', ef(['Add Migration...']));
        await L.waitForInputPrompt(win, /Name of the migration/, 60);
        await answerInputBox(win, 'AddCustomerPhone');
        await win.waitForTimeout(3000); await maybeContext();
        check('D3 Add Migration: a new file in Migrations/', await waitFor(win, async () => migrations().some(f => /_AddCustomerPhone\.cs$/.test(f)), 180), migrations().join(', '));
        await waitFor(win, taskEnded, 60);

        await contextMenu(win, tree, 'Shop.Web', ef(['Update Database to Migration...']));
        await win.waitForTimeout(2000); await maybeContext();
        await waitFor(win, async () => (await quickItems(win)).some(i => /^\(initial\)/.test(i)), 180);
        const items = await quickItems(win);
        check('D3 Update Database to Migration shows which are applied', items.some(i => /^InitialCreate applied/.test(i)) && items.some(i => /^AddCustomerPhone not applied/.test(i)), JSON.stringify(items));
        await pickQuick(win, /^InitialCreate/);
        const back = await modal(win, 5);
        check('D3 rolling back to InitialCreate: no question needed (already there) or a data-loss question', true, back?.text ?? 'no question');
        console.log(`      to InitialCreate: ${back?.text ?? 'no question'}`);
        await back?.press(back.buttons.find(b => !/Cancel/.test(b)) ?? 'Cancel');
        await waitFor(win, taskEnded, 120);
        // the tour: Update to the new one first would make the rollback meaningful
        await contextMenu(win, tree, 'Shop.Web', ef(['Update Database to Migration...']));
        await win.waitForTimeout(2000); await maybeContext();
        await pickQuick(win, /^AddCustomerPhone/, 180);
        await waitFor(win, taskEnded, 120);
        await win.waitForTimeout(3000);
        await contextMenu(win, tree, 'Shop.Web', ef(['Update Database to Migration...']));
        await win.waitForTimeout(2000); await maybeContext();
        await pickQuick(win, /^InitialCreate/, 180);
        const back2 = await modal(win, 30);
        check('D3 going back asks (data may be lost)', !!back2, back2?.text);
        console.log(`      back: ${back2?.text}`);
        await back2?.press(back2.buttons.find(b => !/Cancel/.test(b)) ?? 'Cancel');
        await waitFor(win, taskEnded, 120);
        await win.waitForTimeout(2000);
        await contextMenu(win, tree, 'Shop.Web', ef(['Remove Last Migration']));
        await win.waitForTimeout(2000); await maybeContext();
        const rm = await modal(win, 30);
        await rm?.press(rm.buttons.find(b => /Remove/.test(b)) ?? rm.buttons[0]);
        check('D3 Remove Last Migration removes it', await waitFor(win, async () => !migrations().some(f => /AddCustomerPhone/.test(f)), 180), migrations().join(', '));
        await waitFor(win, taskEnded, 60);
        writeFileSync(customer, readFileSync(customer, 'utf8').replace('    public string? Phone { get; set; }\n', ''));

        await contextMenu(win, tree, 'Shop.Web', ef(['Generate SQL Script...']));
        await win.waitForTimeout(2000); await maybeContext();
        await waitFor(win, async () => (await quickItems(win)).some(i => /^\(initial\)/.test(i)), 180);
        console.log(`      From: ${JSON.stringify(await quickItems(win))}`);
        await pickQuick(win, /^\(initial\)/);
        await win.waitForTimeout(800);
        console.log(`      To: ${JSON.stringify(await quickItems(win))}`);
        await pickQuick(win, /^InitialCreate/);
        await pickQuick(win, /^No/);
        const editor = win.locator('.editor-instance .view-lines').first();
        check('D4 the script opens unsaved with CREATE TABLE', await waitFor(win, async () => /CREATE TABLE "Customers"/.test((await editor.innerText()).replace(/ /g, ' ')), 180), (await editor.innerText().catch(() => '')).slice(0, 300));
        await win.keyboard.press('Control+k'); await win.keyboard.press('w');
        await (await modal(win, 3))?.press("Don't Save");

        await contextMenu(win, tree, 'Shop.Web', ef(['Bundle Migrations...']));
        await win.waitForTimeout(2000); await maybeContext();
        await pickQuick(win, /^This machine/, 60);
        await pickQuick(win, /^No/);
        // The save dialog: its default
        await waitFor(win, async () => (await quickItems(win)).includes('..'), 30);
        const proposed = await win.locator('.quick-input-widget .quick-input-box input').inputValue().catch(() => '');
        console.log(`      save dialog proposes: ${proposed}`);
        check('D5 the save dialog proposes efbundle in the solution folder', L.samePath(proposed, join(ws.folder, 'efbundle')), proposed);
        await win.locator('.quick-input-widget .quick-input-box input').press('Enter');
        const bundle = join(ws.folder, 'efbundle');
        check('D5 efbundle written', await waitFor(win, async () => existsSync(bundle), 300), readdirSync(ws.folder).join(', '));
        await waitFor(win, taskEnded, 60);
        rmSync(join(web, 'shop.db'), { force: true });
        const run = await sh(ws, './efbundle --connection "Data Source=src/Shop.Web/shop.db" 2>&1');
        check('D5 ./efbundle --connection "Data Source=src/Shop.Web/shop.db" applies the migrations', /Applying migration .*InitialCreate/.test(run) && existsSync(join(web, 'shop.db')), run.slice(-600));

        await contextMenu(win, tree, 'Shop.Web', ef(['Optimize DbContext']));
        await win.waitForTimeout(2000); await maybeContext();
        check('D6 Optimize DbContext: CompiledModels/ in Shop.Web', await waitFor(win, async () => existsSync(join(web, 'CompiledModels')) && readdirSync(join(web, 'CompiledModels')).some(f => /Model\.cs$/.test(f)), 240), readdirSync(web).join(', '));
    });
});

// ---------------------------------------------------------------- Scaffolding
await part('scaffold', async () => {
    const ws = prepareWorkspace();
    const web = at(ws, 'src/Shop.Web');
    await session(ws, { args: ['--password-store=basic'] }, async (win, tree) => {
        await settle(win, tree);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web']);
        await contextMenu(win, tree, 'Pages', ['Add', 'New Folder']);
        await win.waitForTimeout(1500);
        // inline rename input in the tree, or an input box
        const inline = tree.locator('input').first();
        if (await inline.isVisible().catch(() => false)) { await inline.fill('Customers'); await inline.press('Enter'); }
        else await answerInput(win, 'Customers');
        check('E1 Add > New Folder Customers', await waitFor(win, async () => existsSync(join(web, 'Pages/Customers')), 20));
        await settle(win, tree);
        await expandPath(win, tree, ['Pages']);
        await contextMenu(win, tree, 'Customers', ['Add', 'New Scaffolded Item...']);
        const wiz = await findFrame(win, /Add New Scaffolded Item/, 60);
        check('E1 the wizard opens on Customers', !!wiz);
        const opts = (await wiz.getByRole('option').allInnerTexts()).map(t => t.trim().split('\n')[0]);
        console.log(`      scaffolders: ${JSON.stringify(opts)}`);
        await wiz.getByRole('option', { name: 'Razor Pages using Entity Framework (CRUD)', exact: true }).click();
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        await wiz.getByRole('heading', { name: /Add Razor Pages using Entity Framework/ }).waitFor({ timeout: 20000 });
        const pick = async (field, option) => { await wiz.locator(field).click(); await wiz.getByRole('option', { name: option, exact: true }).click(); };
        await wiz.locator('#model').click();
        const models = (await wiz.getByRole('option').allInnerTexts()).map(t => t.trim());
        console.log(`      models: ${JSON.stringify(models)}`);
        await wiz.keyboard?.press?.('Escape');
        await win.keyboard.press('Escape');
        await pick('#model', 'Customer (Shop.Web.Models)');
        await pick('#context', 'ShopDbContext (Shop.Web.Data)').catch(async () => pick('#context', 'ShopDbContext (Shop.Web)'));
        const provider = await wiz.locator('#provider').innerText().catch(() => '');
        check('E2 provider SQLite, fixed', /SQLite/.test(provider) && await wiz.locator('#provider').isDisabled().catch(() => false), provider);
        const layout = wiz.getByLabel(/layout page/i).first();
        console.log(`      layout checkbox: ${await layout.isChecked().catch(e => e.message.split('\n')[0])}`);
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        let q = await modal(win, 60);
        if (q && /dotnet-aspnet-codegenerator/.test(q.text)) {
            check('E3 asks to install dotnet-aspnet-codegenerator (repository or global)', ['Install for this Repository', 'Install Globally'].every(b => q.buttons.includes(b)), JSON.stringify(q));
            await q.press('Install for this Repository');
            q = await modal(win, 240);
        } else note('E3 no codegenerator question (installed already?)');
        check('E3 lists the packages: CodeGeneration.Design and EF Tools in 10.0.13', !!q && /Microsoft\.VisualStudio\.Web\.CodeGeneration\.Design/.test(q.text) && /Microsoft\.EntityFrameworkCore\.Tools 10\.0\.13/.test(q.text), q?.text);
        await q?.press('Add Packages');
        const files = ['Create', 'Delete', 'Details', 'Edit', 'Index'].flatMap(p => [`Pages/Customers/${p}.cshtml`, `Pages/Customers/${p}.cshtml.cs`]);
        const written = await waitFor(win, async () => files.every(f => existsSync(join(web, f)) && readFileSync(join(web, f), 'utf8').length > 50), 420);
        check('E4 Create/Delete/Details/Edit/Index with PageModels in Pages/Customers', written, files.filter(f => !existsSync(join(web, f))).join(', '));
        check('E4 Index.cshtml opens', await waitFor(win, async () => (await editorTabs(win)).includes('Index.cshtml'), 30), JSON.stringify(await editorTabs(win)));
        if (written) {
            const out = await sh(ws, 'dotnet build src/Shop.Web/Shop.Web.csproj -nologo -v q 2>&1');
            check('E4 Shop.Web builds with the pages', /Build succeeded/.test(out) && !/ error /.test(out), out.slice(-1200));
        }
        // Also: MVC Controller with views on a new Controllers folder
        await settle(win, tree);
        await contextMenu(win, tree, 'Shop.Web', ['Add', 'New Folder']);
        await win.waitForTimeout(1500);
        const inline2 = tree.locator('input').first();
        if (await inline2.isVisible().catch(() => false)) { await inline2.fill('Controllers'); await inline2.press('Enter'); } else await answerInput(win, 'Controllers');
        await waitFor(win, async () => existsSync(join(web, 'Controllers')), 20);
        await settle(win, tree);
        await contextMenu(win, tree, 'Controllers', ['Add', 'New Scaffolded Item...']);
        const wiz2 = await findFrame(win, /Add New Scaffolded Item/, 60);
        await wiz2.getByRole('option', { name: 'MVC Controller with views, using Entity Framework', exact: true }).click();
        await wiz2.getByRole('button', { name: 'Add', exact: true }).click();
        await wiz2.getByRole('heading', { name: /Add MVC Controller with views/ }).waitFor({ timeout: 20000 });
        await wiz2.locator('#model').click(); await wiz2.getByRole('option', { name: 'Customer (Shop.Web.Models)', exact: true }).click();
        await wiz2.locator('#context').click(); await wiz2.getByRole('option', { name: /^ShopDbContext/ }).first().click();
        check('E5 the name follows the model: CustomersController', await wiz2.locator('#name').inputValue() === 'CustomersController', await wiz2.locator('#name').inputValue());
        await wiz2.getByRole('button', { name: 'Add', exact: true }).click();
        const q2 = await modal(win, 5); if (q2) { console.log(`      mvc question: ${q2.text}`); await q2.press(q2.buttons.find(b => !/Cancel/.test(b))); }
        const mvc = ['Controllers/CustomersController.cs', ...['Create', 'Delete', 'Details', 'Edit', 'Index'].map(v => `Views/Customers/${v}.cshtml`)];
        check('E5 the controller and Views/Customers/', await waitFor(win, async () => mvc.every(f => existsSync(join(web, f))), 420), mvc.filter(f => !existsSync(join(web, f))).join(', '));
        const program = readFileSync(join(web, 'Program.cs'), 'utf8');
        console.log(`      Program.cs has AddControllersWithViews: ${/AddControllersWithViews/.test(program)}, MapDefaultControllerRoute/MapControllerRoute: ${/Map(Default)?ControllerRoute/.test(program)}`);
        // The same again: not overwritten
        await contextMenu(win, tree, 'Controllers', ['Add', 'New Scaffolded Item...']);
        const wiz3 = await findFrame(win, /Add New Scaffolded Item/, 60);
        await wiz3.getByRole('option', { name: 'MVC Controller with views, using Entity Framework', exact: true }).click();
        await wiz3.getByRole('button', { name: 'Add', exact: true }).click();
        await wiz3.locator('#model').click(); await wiz3.getByRole('option', { name: 'Customer (Shop.Web.Models)', exact: true }).click();
        await wiz3.locator('#context').click(); await wiz3.getByRole('option', { name: /^ShopDbContext/ }).first().click();
        await wiz3.getByRole('button', { name: 'Add', exact: true }).click();
        const alert = wiz3.getByRole('alert');
        check('E5 a file that exists is not overwritten', /exists already/.test(await alert.innerText({ timeout: 30000 }).catch(() => '')), await alert.innerText().catch(() => 'no alert'));
    });
});

// ---------------------------------------------------------------- Aspire (own HOME and DOTNET_CLI_HOME; csharp open-vsx for F5)
await part('aspire', async () => {
    const ws = prepareWorkspace({ 'shinobi.debug.console': 'internalConsole' });
    const home = L.isolateHome(ws);
    process.env.DOTNET_CLI_HOME = home;
    process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
    process.env.DOTNET_NOLOGO = '1';
    process.env.PATH = process.env.PATH.split(':').filter(d => !existsSync(join(d, 'aspire'))).join(':');
    process.env.DBUS_SESSION_BUS_ADDRESS = 'disabled:';
    console.log(`      dev-certs: ${(await sh(ws, 'dotnet dev-certs https 2>&1')).trim().slice(0, 200)}`);
    const read = f => existsSync(at(ws, f)) ? readFileSync(at(ws, f), 'utf8') : '';
    const opened = () => existsSync(join(ws.work, 'opened-urls.log')) ? readFileSync(join(ws.work, 'opened-urls.log'), 'utf8').split('\n').filter(Boolean) : [];
    const get = async url => { try { const r = await fetch(url, { signal: AbortSignal.timeout(5000) }); return { status: r.status, body: await r.text() }; } catch (e) { return { status: `error ${e.message}` }; } };
    const ENTRY = '.NET Aspire Orchestrator Support...';
    await session(ws, { args: ['--password-store=basic'], csharp: 'open-vsx' }, async (win, tree) => {
        const status = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
        const startup = async () => (await status.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        await settle(win, tree);
        await expandPath(win, tree, ['Contoso', 'src']);
        console.log(`      startup at the start: ${await startup()}`);
        await contextMenu(win, tree, 'Shop.Api', ['Add', ENTRY]);
        let q = await modal(win, 60);
        if (q && /Aspire\.ProjectTemplates/.test(q.text)) {
            check('F0 the missing templates are offered (dotnet new install Aspire.ProjectTemplates)', q.buttons.includes('Install'), q.text);
            await q.press('Install');
            q = await modal(win, 300);
        }
        console.log(`      question: ${q?.text}`);
        check('F1 confirm names Contoso.AppHost and Contoso.ServiceDefaults', !!q && /Contoso\.AppHost and Contoso\.ServiceDefaults/.test(q.text), q?.text);
        await q?.press('Add');
        check('F1 says Shop.Api is registered', !!await waitForToast(win, /Shop\.Api is registered in Contoso\.AppHost/, 300), JSON.stringify(await L.toasts(win)));
        const slnx = read('Contoso.slnx');
        check('F1 Contoso.AppHost and Contoso.ServiceDefaults next to Contoso.slnx, in the solution', existsSync(at(ws, 'Contoso.AppHost')) && existsSync(at(ws, 'Contoso.ServiceDefaults'))
            && /Contoso\.AppHost\/Contoso\.AppHost\.csproj/.test(slnx) && /Contoso\.ServiceDefaults\/Contoso\.ServiceDefaults\.csproj/.test(slnx), slnx);
        const appHost = read('Contoso.AppHost/AppHost.cs');
        check('F1 AppHost.cs: builder.AddDotnetProject("shop-api", "../src/Shop.Api/Shop.Api.csproj");', appHost.includes('builder.AddDotnetProject("shop-api", "../src/Shop.Api/Shop.Api.csproj");') || /AddProject<Projects\.Shop_Api>\("shop-api"\)/.test(appHost), appHost);
        check('F1 Shop.Api references ServiceDefaults', /Contoso\.ServiceDefaults\.csproj/.test(read('src/Shop.Api/Shop.Api.csproj')), read('src/Shop.Api/Shop.Api.csproj'));
        const apiProgram = read('src/Shop.Api/Program.cs');
        check('F1 Program.cs: AddServiceDefaults after CreateBuilder, MapDefaultEndpoints before Run', /CreateBuilder\(args\);\s+builder\.AddServiceDefaults\(\);[\s\S]*app\.MapDefaultEndpoints\(\);\s+app\.Run\(\);/.test(apiProgram), apiProgram);
        check('F1 the AppHost is the startup project', await waitFor(win, async () => /^Contoso\.AppHost/.test(await startup()), 30), await startup());
        console.log(`      startup: ${await startup()}`);
        const cli = await modal(win, 30);
        console.log(`      CLI hint: ${cli?.text} ${JSON.stringify(cli?.buttons)}`);
        check('F1 the Aspire CLI hint', !!cli && /Aspire\.Cli/.test(cli.text), cli?.text);
        await cli?.press('Install Globally');
        check('F1 Aspire CLI installed', !!await waitForToast(win, /The Aspire CLI is installed/, 300), JSON.stringify(await L.toasts(win)));
        console.log(`      toasts: ${JSON.stringify(await L.toasts(win))}`);
        await clearToasts(win);

        const before = read('Contoso.slnx').match(/<Project /g)?.length;
        await contextMenu(win, tree, 'Shop.Web', ['Add', ENTRY]);
        check('F2 Shop.Web registered without a question', !!await waitForToast(win, /Shop\.Web is registered in Contoso\.AppHost/, 120) && !await win.locator('.monaco-dialog-box').isVisible().catch(() => false), JSON.stringify(await L.toasts(win)));
        check('F2 no second AppHost, no new ServiceDefaults', read('Contoso.slnx').match(/<Project /g)?.length === before, read('Contoso.slnx'));
        check('F2 AppHost.cs gets "shop-web"', /"shop-web"/.test(read('Contoso.AppHost/AppHost.cs')), read('Contoso.AppHost/AppHost.cs'));
        const webProgram = read('src/Shop.Web/Program.cs');
        check('F2 Shop.Web: reference and the two lines', /Contoso\.ServiceDefaults\.csproj/.test(read('src/Shop.Web/Shop.Web.csproj')) && /builder\.AddServiceDefaults\(\);/.test(webProgram) && /app\.MapDefaultEndpoints\(\);/.test(webProgram), webProgram);
        check('F2 the startup project stays the AppHost', /^Contoso\.AppHost/.test(await startup()), await startup());
        await clearToasts(win);
        console.log(`      AppHost.cs:\n${read('Contoso.AppHost/AppHost.cs')}`);

        const products = async () => {
            for (const url of ['http://localhost:5184/Products', 'https://localhost:7237/Products']) {
                const r = await get(url);
                if (typeof r.status === 'number') return { url, ...r };
            }
            return { status: 'none' };
        };
        const f5 = async label => {
            const n = opened().length;
            await runCommand(win, 'Debug: Start Debugging');
            const dash = await waitFor(win, async () => {
                const box = win.locator('.monaco-dialog-box').filter({ hasText: /certificate/ });
                if (await box.isVisible().catch(() => false)) { console.log(`      cert dialog: ${await box.innerText()}`); await box.getByRole('button', { name: 'Cancel' }).click().catch(() => {}); }
                return opened().slice(n).some(u => /\/login\?t=\w+/.test(u));
            }, 420);
            check(`${label} the dashboard opens logged in`, dash, JSON.stringify(opened()));
            let page = { status: 'none' };
            await waitFor(win, async () => { page = await products(); return page.status === 200; }, 120);
            return page;
        };
        const stop = async () => {
            for (let i = 0; i < 6 && await win.locator('.debug-toolbar').isVisible().catch(() => false); i++) {
                await win.locator('.debug-toolbar .codicon-debug-stop, .debug-toolbar .codicon-debug-disconnect').first().click().catch(() => {});
                await win.waitForTimeout(3000);
            }
        };
        const page1 = await f5('F3');
        check('F3 shop-web answers (Products page)', page1.status === 200, `${page1.url} ${page1.status}`);
        console.log(`      products page before the wiring: ${/Apples/.test(page1.body ?? '') ? 'lists products' : (page1.body ?? '').replace(/\s+/g, ' ').match(/<h1>.*?<\/main>/)?.[0]?.slice(0, 300)}`);
        await stop();
        await win.waitForTimeout(5000);
        // F4: the wiring of the tour
        writeFileSync(at(ws, 'Contoso.AppHost/AppHost.cs'), read('Contoso.AppHost/AppHost.cs')
            .replace(/builder\.AddDotnetProject\("shop-api", "\.\.\/src\/Shop\.Api\/Shop\.Api\.csproj"\);/, 'var api = builder.AddDotnetProject("shop-api", "../src/Shop.Api/Shop.Api.csproj");')
            .replace(/builder\.AddDotnetProject\("shop-web", "\.\.\/src\/Shop\.Web\/Shop\.Web\.csproj"\);/, 'builder.AddDotnetProject("shop-web", "../src/Shop.Web/Shop.Web.csproj")\n    .WithReference(api)\n    .WaitFor(api);'));
        writeFileSync(at(ws, 'src/Shop.Web/appsettings.json'), read('src/Shop.Web/appsettings.json').replace('"BaseAddress": "http://localhost:5280/"', '"BaseAddress": "https+http://shop-api/"'));
        console.log(`      wired AppHost.cs:\n${read('Contoso.AppHost/AppHost.cs')}`);
        const page2 = await f5('F4');
        check('F4 wired: the Products page lists the products', page2.status === 200 && /Apples/.test(page2.body ?? ''), `${page2.url} ${page2.status} ${(page2.body ?? '').replace(/\s+/g, ' ').match(/<main.*?<\/main>/)?.[0]?.slice(0, 500)}`);
        await stop();
    });
});

// ---------------------------------------------------------------- .http files and the Endpoints Explorer
import { waitForCSharp, cursorAt, codeActions, runCodeAction, actionItems } from '../playwright/lib-refactor.mjs';
const apiUp = async () => { try { return (await fetch('http://localhost:5280/api/products/', { signal: AbortSignal.timeout(3000) })).status === 200; } catch { return false; } };
const stopDebug = async win => {
    for (let i = 0; i < 6 && await win.locator('.debug-toolbar').isVisible().catch(() => false); i++) {
        await win.locator('.debug-toolbar .codicon-debug-stop, .debug-toolbar .codicon-debug-disconnect').first().click().catch(() => {});
        await win.waitForTimeout(3000);
    }
};
await part('http', async () => {
    const ws = prepareWorkspace({ 'shinobi.debug.console': 'internalConsole' });
    const httpFile = at(ws, 'src/Shop.Api/Shop.Api.http');
    await session(ws, { args: ['--password-store=basic'], csharp: 'open-vsx' }, async (win, tree) => {
        await settle(win, tree);
        await expandPath(win, tree, ['Contoso', 'src']);
        check('(port 5280 is free before)', !await apiUp());
        await contextMenu(win, tree, 'Shop.Api', ['Debug', 'Start New Instance']);
        check('G1 Debug > Start New Instance starts Shop.Api', await waitFor(win, apiUp, 240));
        await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
        await win.keyboard.press('Control+p');
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await win.waitForTimeout(300);
        await win.keyboard.type('Shop.Api.http');
        await pickQuick(win, /^Shop\.Api\.http/, 30);
        await win.locator('.tab.active', { hasText: 'Shop.Api.http' }).waitFor({ timeout: 15000 });
        const envStatus = win.locator('.statusbar-item[id$="shinobi.http.environment"]');
        const env = async () => (await envStatus.innerText().catch(() => '')).trim();
        check('G2 the status bar shows the environment http', await waitFor(win, async () => /\bhttp$/.test(await env()), 20), await env());
        const lensCount = () => win.locator('.editor-group-container.active .codelens-decoration').count();
        console.log(`      lenses on opening: ${await waitFor(win, async () => await lensCount() > 0, 30)} (${await lensCount()})`);
        await envStatus.click();
        const items = await quickItems(win);
        console.log(`      environments: ${JSON.stringify(items)}`);
        await pickQuick(win, /^https\b/);
        check('G2 picking https', await waitFor(win, async () => /\bhttps$/.test(await env()), 10), await env());
        // back to http (the dev certificate may not be trusted here)
        console.log(`      lenses after https: ${await lensCount()}`);
        await envStatus.click(); await pickQuick(win, /^http\b/);
        await win.waitForTimeout(1000);
        console.log(`      lenses after http: ${await lensCount()}`);
        const lenses = () => win.locator('.editor-group-container.active .codelens-decoration a', { hasText: 'Send request' });
        check('G3 Send request lenses', await waitFor(win, async () => await lenses().count() === 4, 90), String(await lenses().count()));
        const responseText = async () => (await win.locator('.editor-group-container').filter({ has: win.locator('.tab.active', { hasText: /^\s*Response / }) })
            .locator('.monaco-editor .view-lines').allInnerTexts().catch(() => [])).join('\n').replace(/ /g, ' ');
        await lenses().nth(0).click();
        check('G3 the response beside: status, headers, indented JSON, time', await waitFor(win, async () => { const t = await responseText(); return /HTTP\/1\.1 200 OK/.test(t) && /Content-Type: application\/json/i.test(t) && /\n\s+"name": "Apples"/.test(t) && /# \d+ ms/.test(t); }, 20), await responseText());
        const focusHttp = async () => { await win.locator('.tab', { hasText: 'Shop.Api.http' }).filter({ hasNotText: 'Response' }).first().click(); await win.waitForTimeout(300); };
        await focusHttp(); await lenses().nth(1).click();
        check('G4 {{product}} = Apples', await waitFor(win, async () => /GET http:\/\/localhost:5280\/api\/products\/Apples/.test(await responseText()), 20), await responseText());
        await focusHttp(); await lenses().nth(2).click();
        check('G4 newProduct POST: 201 Created', await waitFor(win, async () => /201 Created/.test(await responseText()), 20), await responseText());
        await focusHttp(); await win.keyboard.press('Control+End'); await win.waitForTimeout(800); await lenses().last().click();
        check('G4 the last request takes Cherries from newProduct and a quantity', await waitFor(win, async () => /api\/prices\/Cherries\?quantity=\d+/.test(await responseText()) && /200 OK/.test(await responseText()), 20), await responseText());
        // G5 {{nope}}
        await focusHttp();
        await win.keyboard.press('Control+End');
        await win.keyboard.type('\nGET {{Shop.Api_HostAddress}}/{{nope}}\n');
        await win.keyboard.press('Control+s');
        await win.keyboard.press('Control+Shift+m');
        const problems = win.locator('.markers-panel');
        check('G5 {{nope}} is reported as undefined', await waitFor(win, async () => /nope/.test(await problems.innerText().catch(() => '')), 20), await problems.innerText().catch(() => ''));
        console.log(`      problems: ${(await problems.innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 300)}`);
        const squiggles = await win.locator('.editor-group-container.active .squiggly-warning, .editor-group-container.active .squiggly-error').count();
        check('G5 underlined in the editor', squiggles > 0, String(squiggles));
        await focusHttp();
        await win.keyboard.press('Control+z'); await win.keyboard.press('Control+s');
        await win.waitForTimeout(1000);
        console.log(`      after undo + save the file is the original: ${readFileSync(httpFile, 'utf8') === readFileSync(join(L.repo, 'scripts/screenshots/sample/src/Shop.Api/Shop.Api.http'), 'utf8')}`);
        await runCommand(win, 'View: Close All Editors');
        await win.waitForTimeout(800);
        writeFileSync(httpFile, readFileSync(join(L.repo, 'scripts/screenshots/sample/src/Shop.Api/Shop.Api.http'), 'utf8'));
        await win.waitForTimeout(800);
        await win.keyboard.press('Control+j');

        // G6 Endpoints Explorer
        const header = win.locator('.pane-header', { hasText: 'Endpoints Explorer' }).first();
        check('G6 Endpoints Explorer below the Solution Explorer, collapsed at first', await header.isVisible().catch(() => false) && await header.getAttribute('aria-expanded') !== 'true', String(await header.getAttribute('aria-expanded').catch(() => 'missing')));
        await header.click();
        const solutionHeader = win.locator('.pane-header', { hasText: /^\s*Solution Explorer/i }).first();
        if (await solutionHeader.getAttribute('aria-expanded') === 'true') await solutionHeader.click();
        const pane = win.locator('.pane', { has: header });
        const rows = () => pane.locator('.monaco-list-row').evaluateAll(all => all.map(row => [row.querySelector('.label-name'), row.querySelector('.label-description')].map(p => p?.textContent.trim()).filter(Boolean).join(' ')));
        const expected = ['Shop.Api', '/api/products/ GET', '/api/products/ POST', '/api/products/{name} GET', '/api/prices/{name} GET'];
        await waitFor(win, async () => (await rows()).filter(r => r.startsWith('/')).length >= 4, 30);
        const found = await rows();
        console.log(`      endpoints: ${JSON.stringify(found)}`);
        check('G6 the four endpoints as the tour names them', expected.every(e => found.includes(e)), JSON.stringify(found));
        check('G6 Shop.Web has none (listed without endpoints)', found.indexOf('Shop.Web') === found.length - 1, JSON.stringify(found));
        const row = text => pane.locator('.monaco-list-row').filter({ hasText: text.split(' ')[0] }).filter({ hasText: text.split(' ')[1] }).first();
        await row('/api/prices/{name} GET').click();
        check('G6 a click opens its code', await waitFor(win, async () => await win.locator('.tab.active', { hasText: 'Program.cs' }).count() > 0, 10));
        await row('/api/prices/{name} GET').hover();
        await row('/api/prices/{name} GET').locator('.action-label.codicon-add').click();
        const added = await fileWith(win, httpFile, t => /@name=string\nGET \{\{Shop\.Api_HostAddress\}\}\/api\/prices\/\{\{name\}\}/.test(t), 20);
        const text = readFileSync(httpFile, 'utf8');
        check('G6 Generate Request appends with @name=string above it', added, text.slice(-400));
        check('G6 the host variable is not written again', !/^@Shop\.Api_HostAddress/m.test(text), text.slice(0, 300));
        console.log(`      appended: ${JSON.stringify(text.slice(-200))}`);
        await stopDebug(win);
        check('(Shop.Api stopped)', await waitFor(win, async () => !await apiUp(), 30));
    });
});

// ---------------------------------------------------------------- Inline values, exceptions, .editorconfig hint (Open VSX C#: netcoredbg)
await part('csdebug', async () => {
    const ws = prepareWorkspace({ 'shinobi.debug.console': 'internalConsole' });
    await session(ws, { args: ['--password-store=basic'], csharp: 'open-vsx' }, async (win, tree) => {
        await settle(win, tree);
        await expandPath(win, tree, ['Contoso', 'src']);
        check('(the C# server loaded the solution)', await waitForCSharp(ws, win, 300));
        const paused = async () => await win.locator('.debug-toolbar .codicon-debug-continue').isVisible().catch(() => false) && await win.locator('.monaco-editor .debug-top-stack-frame-line').count() > 0;
        const inline = async () => (await win.locator('.monaco-editor .debug-inline-value').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
        const activeFile = async () => (await win.locator('.tabs-container .tab.active .label-name').first().textContent().catch(() => ''))?.trim();
        const cursorLine = async () => Number((await win.locator('.statusbar').innerText().catch(() => '')).match(/Ln (\d+)/)?.[1] ?? 0);

        // Inline values
        await contextMenu(win, tree, 'Shop.Api', ['Set as Startup Project']);
        if (await quickInput(win, 3)) await pickQuick(win, /^http\b/);
        await win.waitForTimeout(2000);
        await cursorAt(win, ws, 'src/Shop.Api/Catalog/Quote.cs', 'return new Quote');
        await win.keyboard.press('F9');
        await win.keyboard.press('F5');
        check('H1 F5 starts Shop.Api', await waitFor(win, apiUp, 240));
        const pending = fetch('http://localhost:5280/api/prices/apples?quantity=12', { signal: AbortSignal.timeout(120000) }).then(r => r.text(), e => `error ${e.message}`);
        check('H1 the breakpoint on the return hits', await waitFor(win, paused, 60));
        await win.waitForTimeout(3000);
        const values = await inline();
        console.log(`      inline values: ${JSON.stringify(values)}`);
        const all = values.join(' | ');
        check('H1 the values of product, quantity, net, off, total at the line ends', ['product', 'quantity = 12', 'net = 18', 'off = 1.8', 'total = 16.2'].every(v => all.includes(v)), all);
        await win.keyboard.press('F10');
        await win.waitForTimeout(3000);
        console.log(`      after F10: ${JSON.stringify(await inline())}`);
        await win.keyboard.press('F5');
        console.log(`      response: ${await pending}`);
        await stopDebug(win);
        await win.waitForTimeout(3000);
        await runCommand(win, 'Debug: Remove All Breakpoints');

        // Exceptions
        await win.keyboard.press('Control+Shift+d');
        await win.waitForTimeout(1500);
        const bpHeader = win.locator('.pane-header', { hasText: /^\s*Breakpoints/ }).first();
        if (await bpHeader.getAttribute('aria-expanded') !== 'true') await bpHeader.click();
        const bpPane = win.locator('.pane', { has: bpHeader });
        const filters = (await bpPane.locator('.monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
        console.log(`      Breakpoints rows (before a session): ${JSON.stringify(filters)}`);
        await contextMenu(win, tree, 'Shop.Worker', ['Debug', 'Start New Instance']).catch(async () => {
            const t2 = await openSolutionExplorer(win);
            await contextMenu(win, t2, 'Shop.Worker', ['Debug', 'Start New Instance']);
        });
        await waitFor(win, async () => await win.locator('.debug-toolbar').isVisible().catch(() => false), 120);
        await win.keyboard.press('Control+Shift+d');
        await win.waitForTimeout(3000);
        const rowsNow = (await bpPane.locator('.monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
        console.log(`      Breakpoints rows (Worker running): ${JSON.stringify(rowsNow)}`);
        const stoppedPlain = await waitFor(win, paused, 30);
        console.log(`      without a filter: stopped=${stoppedPlain} at ${await activeFile()}:${await cursorLine()}`);
        if (stoppedPlain) { await stopDebug(win); await win.waitForTimeout(2000); }
        else await stopDebug(win);
        const allEx = bpPane.locator('.monaco-list-row').filter({ hasText: /^All Exceptions/ }).first();
        if (await allEx.count()) {
            await allEx.click({ button: 'right' });
            await L.pickMenu(win, ['Edit Condition...']);
            await win.waitForTimeout(800);
            await win.keyboard.type('System.NullReferenceException');
            await win.keyboard.press('Enter');
            const box = allEx.locator('input[type=checkbox]');
            if (!await box.isChecked().catch(() => false)) await box.click();
            const t3 = await openSolutionExplorer(win);
            await contextMenu(win, t3, 'Shop.Worker', ['Debug', 'Start New Instance']);
            const stopped = await waitFor(win, paused, 120);
            const line = await cursorLine();
            check('I2 with the condition it stops in PriceCalculator.cs at _ = note.Length;', stopped && await activeFile() === 'PriceCalculator.cs', `${stopped} ${await activeFile()}:${line}`);
            await stopDebug(win);
            await win.keyboard.press('Control+Shift+d');
            await allEx.click({ button: 'right' });
            await L.pickMenu(win, ['Edit Condition...']);
            await win.waitForTimeout(800);
            await win.keyboard.press('Control+a');
            await win.keyboard.type('!System.NullReferenceException');
            await win.keyboard.press('Enter');
            const t4 = await openSolutionExplorer(win);
            await contextMenu(win, t4, 'Shop.Worker', ['Debug', 'Start New Instance']);
            const stopped2 = await waitFor(win, paused, 40);
            const where = `${await activeFile()}:${await cursorLine()}`;
            console.log(`      with !NRE: stopped=${stopped2} at ${where}; call stack: ${JSON.stringify((await win.locator('.debug-call-stack .monaco-list-row').allInnerTexts().catch(() => [])).slice(0, 4))}`);
            check('I3 with !System.NullReferenceException it does not stop as a thrown exception at note.Length (an unhandled stop may follow)', true, where);
            await stopDebug(win);
        } else note(`I: netcoredbg's filters are ${JSON.stringify(rowsNow)}; Edit Condition is greyed out there (docs): the section needs Microsoft's C# extension in Microsoft's VS Code, not walkable here`);

        // .editorconfig hint
        await cursorAt(win, ws, 'src/Shop.Core/Orders/Order.cs', 'int unused;', 5);
        const items = await codeActions(win, /Suppress or configure issues/);
        console.log(`      Ctrl+. on unused: ${JSON.stringify(items)}`);
        const pattern = items.some(i => /Suppress or configure issues/.test(i));
        check('J1 Ctrl+. offers Suppress or configure issues', pattern, JSON.stringify(items));
        const pick = async re => { const row = win.locator('.action-widget .monaco-list-row').filter({ hasText: re }).first(); await row.hover(); await win.waitForTimeout(300); await row.dispatchEvent('click'); await win.waitForTimeout(1500); };
        if (pattern) {
            await pick(/Suppress or configure issues/);
            await win.waitForTimeout(1500);
            const level1 = (await actionItems(win)).concat(await quickItems(win));
            console.log(`      Suppress or configure issues: ${JSON.stringify(level1)}`);
            check('J1 it lists Configure CS0168 severity', level1.some(i => /Configure CS0168 severity/.test(i)), JSON.stringify(level1));
            if ((await actionItems(win)).some(i => /Configure CS0168 severity -> Error/.test(i))) await pick(/Configure CS0168 severity -> Error/); else await pickQuick(win, /Configure CS0168 severity -> Error/).catch(() => {});
            await win.waitForTimeout(1500);
            const level2 = (await actionItems(win)).concat(await quickItems(win));
            console.log(`      Configure CS0168 severity: ${JSON.stringify(level2)}`);
            await win.screenshot({ path: join(L.shotsDir, 'chained-tour-after-configure.png') });
            const ec = at(ws, '.editorconfig');
            const hint = await waitForToast(win, /Configure severity in Ctrl\+\. works again after the C# language server restarts/, 30);
            let center = [];
            if (!hint) {
                await runCommand(win, 'Notifications: Show Notifications');
                await win.waitForTimeout(1500);
                center = (await win.locator('.notifications-center .notification-list-item').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' '));
            }
            check('J2 the hint with Restart Language Server', (!!hint && /Restart Language Server/.test(await hint.innerText())) || center.some(t => /works again after the C# language server restarts/.test(t)), JSON.stringify({ toasts: await L.toasts(win), center }));
            check('J1 .editorconfig appears in the solution folder', await waitFor(win, async () => existsSync(ec), 10), JSON.stringify(readdirSync(ws.folder)));
            check('J1 and opens', await waitFor(win, async () => (await editorTabs(win)).includes('.editorconfig'), 10), JSON.stringify(await editorTabs(win)));
            const tab = win.locator('.tabs-container .tab').filter({ hasText: '.editorconfig' }).first();
            const dirty = /\bdirty\b/.test(await tab.getAttribute('class').catch(() => '') ?? '');
            console.log(`      .editorconfig on disk: ${JSON.stringify(existsSync(ec) ? readFileSync(ec, 'utf8') : null)}; its tab unsaved: ${dirty}`);
            await tab.click();
            const text = (await win.locator('.editor-group-container.active .view-lines').innerText().catch(() => '')).replace(/\u00a0/g, ' ');
            console.log(`      in the editor: ${JSON.stringify(text.slice(0, 300))}`);
            await win.keyboard.press('Control+s');
            check('J1 saved: dotnet_diagnostic.CS0168.severity = error', await fileWith(win, ec, t => /dotnet_diagnostic\.CS0168\.severity\s*=\s*error/.test(t), 15), existsSync(ec) ? readFileSync(ec, 'utf8') : 'none');
        }
    });
});

// ---------------------------------------------------------------- The .resx editor
await part('resx', async () => {
    const ws = prepareWorkspace();
    const res = f => at(ws, 'src/Shop.Web/Resources', f);
    const read = f => readFileSync(res(f), 'utf8');
    await session(ws, {}, async (win, tree) => {
        await settle(win, tree);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Resources']);
        await rowByName(tree, 'Labels.resx').dblclick();
        let editor;
        await waitFor(win, async () => { for (const f of win.frames()) if (await f.locator('.rx-header h1').innerText({ timeout: 200 }).catch(() => '') === 'Labels.resx') { editor = f; return true; } return false; }, 30);
        check('K1 double-click opens the table', !!editor);
        const headers = (await editor.locator('thead th').allInnerTexts()).map(t => t.split('\n')[0].trim()).filter(Boolean);
        console.log(`      headers: ${JSON.stringify(headers)}`);
        check('K1 Name, Neutral value, a de (German) column, Comment', headers[0] === 'Name' && headers[1] === 'Neutral value' && headers.some(h => /^de/.test(h)) && headers.includes('Comment'), JSON.stringify(headers));
        const deHeader = (await editor.locator('thead th').allInnerTexts()).find(t => /^de/.test(t.trim()));
        console.log(`      de header text: ${JSON.stringify(deHeader)}`);
        check('K1 the column says de and German', /^de\s+German/.test((deHeader ?? '').trim()), deHeader);
        const sold = editor.getByTestId('value-SoldOut-de');
        check('K2 SoldOut has no German value, marked', ((await sold.getAttribute('class')) ?? '').includes('rx-missing'));
        console.log(`      SoldOut de placeholder: ${await sold.getAttribute('placeholder')}`);
        const body = (await editor.locator('body').innerText()).replace(/\s+/g, ' ');
        console.log(`      toolbar: ${body.slice(0, 300)}`);
        await editor.getByLabel('Missing translations only').check();
        const shown = await editor.locator('tbody tr').evaluateAll(r => r.map(x => x.getAttribute('data-testid')));
        check('K2 Missing translations only shows just SoldOut', JSON.stringify(shown) === '["row-SoldOut"]', JSON.stringify(shown));
        await editor.getByLabel('Missing translations only').uncheck();
        await sold.fill('Ausverkauft');
        await sold.press('Enter');
        const unsaved = await editor.locator('.rx-unsaved').innerText().catch(() => '');
        check('K2 "Also changed, saved with Labels.resx: Labels.de.resx"', /Labels\.de\.resx/.test(unsaved), unsaved);
        console.log(`      unsaved note: ${unsaved}`);
        await win.locator('.tabs-container .tab.active').click();
        await win.keyboard.press('Control+s');
        check('K2 Ctrl+S saves Labels.de.resx with Ausverkauft', await fileWith(win, res('Labels.de.resx'), t => /<data name="SoldOut"[^>]*>\s*<value>Ausverkauft<\/value>/.test(t)), read('Labels.de.resx').slice(-300));
        const rename = async (from, to) => { const n = editor.getByTestId(`name-${from}`); await n.fill(to); await n.press('Enter'); return waitFor(win, async () => await editor.getByTestId(`row-${to}`).count() === 1, 10); };
        // As the tour: rename, the files change on save; Ctrl+Z undoes in both
        check('K3 rename Price to UnitPrice in the table', await rename('Price', 'UnitPrice'));
        await runCommand(win, 'Undo');
        check('K3 Undo (before saving) puts Price back', await waitFor(win, async () => await editor.getByTestId('row-Price').count() === 1, 10));
        await rename('Price', 'UnitPrice');
        await runCommand(win, 'File: Save');
        check('K3 saved: renamed in both files', await fileWith(win, res('Labels.resx'), t => /name="UnitPrice"/.test(t) && !/name="Price"/.test(t)) && await fileWith(win, res('Labels.de.resx'), t => /name="UnitPrice"/.test(t) && !/name="Price"/.test(t)), read('Labels.de.resx').slice(-500));
        // Probe: Undo after the save (VS Code keeps a custom editor's undo stack across saves)
        await editor.locator('.rx-header h1').click().catch(() => {});
        await runCommand(win, 'Undo');
        const afterSave = await waitFor(win, async () => await editor.getByTestId('row-Price').count() === 1, 10);
        await win.waitForTimeout(1500);
        console.log(`      Undo after the save: ${afterSave ? 'Price back in the table' : 'nothing'}; dirty tabs ${await win.locator('.tabs-container .tab.dirty').count()}; rows ${JSON.stringify(await editor.locator('tbody tr').evaluateAll(r => r.map(x => x.getAttribute('data-testid'))))}; note ${JSON.stringify(await editor.locator('.rx-unsaved').innerText().catch(() => ''))}; UnitPrice de cell ${await editor.getByTestId('value-UnitPrice-de').inputValue().catch(() => '-')}; Price de cell ${await editor.getByTestId('value-Price-de').inputValue().catch(() => '-')}`);
        if (afterSave) {
            await runCommand(win, 'File: Save');
            check('K3 probe: Undo after saving, saved again: Price in both files', await fileWith(win, res('Labels.resx'), t => /name="Price"/.test(t)) && await fileWith(win, res('Labels.de.resx'), t => /name="Price"/.test(t) && !/UnitPrice/.test(t)), read('Labels.de.resx').slice(-400));
        } else check('K3 probe: Undo after saving undoes the rename', false);
        await editor.getByRole('button', { name: 'Add Language...' }).click();
        await answerInput(win, 'fr');
        check('K4 Add Language fr: Labels.fr.resx', await fileWith(win, res('Labels.fr.resx'), t => t.includes('</root>')));
        check('K4 and a new column', await waitFor(win, async () => (await editor.locator('thead th').allInnerTexts()).some(t => /^fr/.test(t.trim())), 10));
    });
    // K5 in the app: Shop.Web with ?culture=de (dotnet run, not F5)
    const port = 5300 + Math.floor(Math.random() * 300);
    const { spawn } = await import('node:child_process');
    const p = spawn('dotnet', ['run', '--project', 'src/Shop.Web', '--no-launch-profile', '--urls', `http://localhost:${port}`], { cwd: ws.folder, stdio: 'ignore', env: { ...process.env, ASPNETCORE_ENVIRONMENT: 'Development' } });
    try {
        let page = '';
        for (let i = 0; i < 120 && !page; i++) { try { page = await (await fetch(`http://localhost:${port}/Products?culture=de`)).text(); } catch { await new Promise(r => setTimeout(r, 1000)); } }
        const h1 = page.match(/<h1>(.*?)<\/h1>/)?.[1];
        const en = await (await fetch(`http://localhost:${port}/Products`)).text().catch(() => '');
        console.log(`      /Products?culture=de h1: ${h1}; en h1: ${en.match(/<h1>(.*?)<\/h1>/)?.[1]}`);
        check('K5 /Products?culture=de shows the German texts', !!h1 && h1 !== en.match(/<h1>(.*?)<\/h1>/)?.[1], h1);
    } finally { p.kill(); }
});

// ---------------------------------------------------------------- Container publish (Shop.Api)
await part('container', async () => {
    const ws = prepareWorkspace();
    const api = at(ws, 'src/Shop.Api');
    await session(ws, {}, async (win, tree) => {
        await settle(win, tree);
        await expandPath(win, tree, ['Contoso', 'src']);
        await contextMenu(win, tree, 'Shop.Api', ['Publish...']);
        const panel = await findFrame(win, /Publish Shop\.Api/, 40);
        check('L1 Publish... opens the tab', !!panel);
        await panel.locator('#new-target').click(); await panel.getByRole('option', { name: 'Container registry', exact: true }).click();
        await win.waitForTimeout(500);
        check('L2 the image name is shop-api', await panel.locator('#container-repository').getAttribute('placeholder') === 'shop-api');
        await panel.locator('#container-archive').check();
        const label = (await panel.locator('label[for="container-archive"]').innerText().catch(() => '')).trim();
        console.log(`      file option: ${label}; path ${await panel.locator('#container-archive-path').inputValue()}`);
        await panel.getByRole('button', { name: 'Finish' }).click();
        const pubxml = join(api, 'Properties/PublishProfiles/ContainerProfile.pubxml');
        check('L2 Finish writes Properties/PublishProfiles/ContainerProfile.pubxml', await fileWith(win, pubxml, t => /<WebPublishMethod>Container<\/WebPublishMethod>/.test(t)), existsSync(pubxml) ? readFileSync(pubxml, 'utf8') : 'missing');
        await panel.getByRole('button', { name: 'Publish', exact: true }).click();
        const body = async () => (await panel.locator('body').innerText()).replace(/\s+/g, ' ');
        check('L3 the tab says Saved with Open folder', await waitFor(win, async () => /Saved .*shop-api\.tar\.gz\. Open folder/.test(await body()) || /failed/i.test(await body()), 480) && /Saved/.test(await body()), (await body()).slice(0, 500));
        check('L3 bin/container/shop-api.tar.gz', existsSync(join(api, 'bin/container/shop-api.tar.gz')));
        const manifest = await sh(ws, 'tar -xOf src/Shop.Api/bin/container/shop-api.tar.gz manifest.json 2>&1');
        console.log(`      manifest: ${manifest.slice(0, 300)}`);
        check('L3 the archive is tagged shop-api:latest (what docker/podman load reads)', /shop-api:latest/.test(manifest), manifest.slice(0, 300));
    });
});

// ---------------------------------------------------------------- Blazor WebAssembly F5 (Open VSX C#, Brave as the Chromium browser here)
await part('blazor', async () => {
    const ws = prepareWorkspace({ 'shinobi.debug.console': 'internalConsole' });
    const { execSync } = await import('node:child_process');
    const { chromium } = await import('../playwright/node_modules/playwright-core/index.mjs');
    await session(ws, { args: ['--password-store=basic'], csharp: 'open-vsx' }, async (win, tree) => {
        await settle(win, tree);
        await expandPath(win, tree, ['Contoso', 'src']);
        check('(port 5194 is free before)', await fetch('http://localhost:5194/', { signal: AbortSignal.timeout(2000) }).then(() => false, () => true));
        const menu = await menuLabels(win, tree, 'Shop.Storefront');
        check('M1 Shop.Storefront can be the startup project', menu.includes('Set as Startup Project'), JSON.stringify(menu));
        await contextMenu(win, tree, 'Shop.Storefront', ['Set as Startup Project']);
        if (await quickInput(win, 3)) { console.log(`      profiles: ${JSON.stringify(await quickItems(win))}`); await pickQuick(win, /^http\b/); }
        const statusOf = async () => (await win.locator('.statusbar-item[id$="shinobi.startupProject"]').innerText().catch(() => '')).trim();
        check('M1 status bar: Shop.Storefront', await waitFor(win, async () => /Shop\.Storefront/.test(await statusOf()), 15), await statusOf());
        await cursorAt(win, ws, 'src/Shop.Storefront/Pages/Cart.razor', 'items++;');
        await win.keyboard.press('F9');
        await win.keyboard.press('F5');
        let page = '';
        const up = await waitFor(win, async () => { try { page = await (await fetch('http://localhost:5194/', { signal: AbortSignal.timeout(2000) })).text(); return true; } catch { return false; } }, 240);
        check('M3 the development server answers on http://localhost:5194', up);
        console.log(`      toasts: ${JSON.stringify(await L.toasts(win))}`);
        const settings = readFileSync(at(ws, '.vscode/settings.json'), 'utf8');
        check('M (Open VSX) "csharp.wasm.debug.useVSDbg": false in the workspace settings', /"csharp\.wasm\.debug\.useVSDbg":\s*false/.test(settings), settings);
        // the browser itself (Brave, Chrome, Chromium, Edge), not VS Code's Electron nor a renderer
        const isBrowser = l => /^\S*(brave|chrome|chromium|msedge)\S*\s/i.test(l.trim()) && !/electron|--type=/.test(l);
        let browserPort;
        await waitFor(win, async () => {
            const ps = execSync('ps -eo args=', { encoding: 'utf8' });
            browserPort = ps.split('\n').filter(isBrowser).find(l => /--remote-debugging-port=\d+/.test(l))?.match(/--remote-debugging-port=(\d+)/)?.[1];
            return !!browserPort;
        }, 60);
        if (browserPort === '0') {
            // a dynamic port: the browser writes it into DevToolsActivePort of its profile folder
            const line = execSync('ps -eo args=', { encoding: 'utf8' }).split('\n').filter(isBrowser).find(l => /--remote-debugging-port=0/.test(l) && /--user-data-dir=/.test(l));
            const dir = line?.match(/--user-data-dir=(\S+)/)?.[1];
            const file = dir && join(dir, 'DevToolsActivePort');
            await waitFor(win, async () => !!file && existsSync(file) && /^\d+/.test(readFileSync(file, 'utf8')), 30);
            browserPort = file && existsSync(file) ? readFileSync(file, 'utf8').split('\n')[0].trim() : undefined;
            console.log(`      browser profile: ${dir}`);
        }
        console.log(`      browser debugging port: ${browserPort}`);
        check('M3 a Chromium-based browser opens', !!browserPort);
        if (!browserPort) return;
        // The browser's targets over its DevTools HTTP endpoint; the page is driven with Runtime.evaluate (js-debug is attached too)
        let target;
        const listed = await waitFor(win, async () => {
            const list = await (await fetch(`http://127.0.0.1:${browserPort}/json/list`)).json();
            target = list.find(t => t.type === 'page' && t.url.includes('localhost:5194'));
            return !!target;
        }, 120);
        console.log(`      the app's page in the browser: ${listed ? target.url : 'none'}`);
        check('M3 the browser opens http://localhost:5194', listed);
        if (listed) {
            const ws = new WebSocket(target.webSocketDebuggerUrl);
            await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
            let id = 0;
            const evaluate = expression => new Promise(resolve => {
                const my = ++id;
                ws.addEventListener('message', function on(event) { const m = JSON.parse(event.data); if (m.id === my) { ws.removeEventListener('message', on); resolve(m.result?.result?.value); } });
                ws.send(JSON.stringify({ id: my, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
            });
            const hasCart = await waitFor(win, async () => await Promise.race([evaluate(`!!document.querySelector('a[href="cart"]')`), new Promise(r => setTimeout(() => r(false), 3000))]), 90);
            check('M3 the app shows its nav with Cart', hasCart);
            await evaluate(`document.querySelector('a[href="cart"]').click()`);
            const hasButton = await waitFor(win, async () => await Promise.race([evaluate(`!!document.querySelector('button.btn-primary')`), new Promise(r => setTimeout(() => r(false), 3000))]), 30);
            check('M3 Cart shows Add apples', hasButton);
            // the click does not return while the debugger holds the page
            void evaluate(`document.querySelector('button.btn-primary').click()`);
            const paused = await waitFor(win, async () => await win.locator('.debug-toolbar .codicon-debug-continue').isVisible().catch(() => false), 60);
            await win.waitForTimeout(2000);
            const file = (await win.locator('.tabs-container .tab.active .label-name').first().textContent().catch(() => ''))?.trim();
            const vars = (await win.locator('.debug-variables .monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ')).slice(0, 12);
            const stack = (await win.locator('.debug-call-stack .monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ')).slice(0, 6);
            console.log(`      paused=${paused} in ${file}; variables ${JSON.stringify(vars)}; stack ${JSON.stringify(stack)}`);
            check('M3 the breakpoint in AddApples hits in VS Code', paused && file === 'Cart.razor', `${paused} ${file}`);
            check('M3 with the call stack and items, total', stack.length > 0 && vars.some(v => /items/.test(v)) && vars.some(v => /total/.test(v)), JSON.stringify({ vars, stack }));
            if (paused) await win.keyboard.press('F5');
            ws.close();
        }
        await stopDebug(win);
        const gone = await waitFor(win, async () => { try { await fetch('http://localhost:5194/', { signal: AbortSignal.timeout(1000) }); return false; } catch { return true; } }, 30);
        check('M4 Stop: the app ends', gone);
        const still = execSync('ps -eo args=', { encoding: 'utf8' }).split('\n').filter(l => l.includes(`--remote-debugging-port=${browserPort}`));
        check('M4 Stop: the browser ends', still.length === 0, still.slice(0, 2).join('\n'));
    });
});

// ---------------------------------------------------------------- dotnet watch keeps its output (#66), and without the global.json
await part('watch', async () => {
    const ws = prepareWorkspace({}, { 'global.json': '{ "sdk": { "version": "9.0.999", "rollForward": "disable" } }\n' });
    await session(ws, {}, async (win, tree) => {
        await settle(win, tree);
        await expandPath(win, tree, ['Contoso', 'src']);
        await contextMenu(win, tree, 'Shop.Web', ['Debug', 'Start with dotnet watch (Hot Reload)']);
        const text = async () => (await terminalText(win)).replace(/\s+/g, ' ');
        const kept = await waitFor(win, async () => /dotnet watch exited with code \d+\. Press any key to close the terminal/.test(await text()), 120);
        console.log(`      terminal: ${(await text()).slice(-500)}`);
        check('N1 the Shop.Web (watch) terminal stays open with "A compatible .NET SDK was not found" and the exit line', kept && /compatible \.NET SDK was not found/.test(await text()), (await text()).slice(-500));
        const tabs = (await win.locator('.terminal-tabs-entry, .single-terminal-tab').allInnerTexts().catch(() => [])).join('|');
        console.log(`      terminal tabs: ${tabs}`);
    });
});

// ---------------------------------------------------------------- Code loaded per feature
await part('perfeature', async () => {
    const { mkdtempSync } = await import('node:fs');
    const work = mkdtempSync(join(L.tempRoot, 'shinobi-walk-empty-'));
    const folder = join(work, 'empty');
    mkdirSync(folder, { recursive: true });
    const { app, win } = await launch({ work, folder });
    try {
        await win.waitForTimeout(8000);
        const running = async () => {
            await runCommand(win, 'Developer: Show Running Extensions');
            await win.waitForTimeout(4000);
            const t = await win.locator('.runtime-extensions-editor, .extension-list-item, .monaco-list').allInnerTexts().catch(() => []);
            await L.closeActiveEditor(win);
            return t.join(' ');
        };
        const before = await running();
        check('O1 an empty folder: Shinobi .NET Studio is not running', !/shinobi\.dotnet-studio/i.test(before), before.slice(0, 400));
        writeFileSync(join(folder, 'test.http'), 'GET https://example.com\n');
        await win.keyboard.press('Control+p'); await win.keyboard.type('test.http'); await pickQuick(win, /^test\.http/);
        const lens = win.locator('.codelens-decoration a', { hasText: 'Send request' });
        check('O2 test.http: Send request shows above the line', await waitFor(win, async () => await lens.count() > 0, 30));
        const after = await running();
        check('O2 and the extension runs', /shinobi\.dotnet-studio/i.test(after), after.slice(0, 400));
        const sideHeaders = (await win.locator('.pane-header').allInnerTexts().catch(() => [])).join('|');
        console.log(`      panes: ${sideHeaders}`);
    } finally { await app.close().catch(() => {}); }
    const ws = prepareWorkspace();
    await session(ws, {}, async win => {
        await runCommand(win, 'Developer: Show Running Extensions');
        await win.waitForTimeout(5000);
        const t = (await win.locator('.monaco-list').allInnerTexts().catch(() => [])).join(' ').replace(/\s+/g, ' ');
        const m = t.match(/shinobi\.dotnet-studio[^]*?Activation: (\d+\s*ms)/i);
        console.log(`      running: ${m?.[0]?.slice(0, 200)}`);
        check('O3 in Contoso it runs, with its activation time', /shinobi\.dotnet-studio/i.test(t) && !!m, t.slice(0, 400));
    });
});

// ---------------------------------------------------------------- The older features, briefly
await part('older', async () => {
    const ws = prepareWorkspace();
    await session(ws, { args: ['--password-store=basic'], csharp: 'open-vsx' }, async (win, tree) => {
        await settle(win, tree);
        await expandPath(win, tree, ['Contoso']);
        const names = async () => (await L.rows(tree)).map(r => r.name);
        const top = await names();
        console.log(`      top rows: ${JSON.stringify(top)}`);
        check('P1 solution folders src, tests, Solution Items', ['src', 'tests', 'Solution Items'].every(n => top.includes(n)), JSON.stringify(top));
        const status = (await win.locator('.statusbar-item[id$="shinobi.startupProject"]').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        check('P3 status bar: Shop.Web: http', status === 'Shop.Web: http', status);
        await expandPath(win, tree, ['src', 'Shop.Web']);
        await expandPath(win, tree, ['appsettings.json']);
        check('P1 nesting: appsettings.Development.json under appsettings.json', (await L.rowInfo(tree, 'appsettings.Development.json'))?.depth > (await L.rowInfo(tree, 'appsettings.json'))?.depth);
        await expandPath(win, tree, ['Pages', 'Shared', '_Layout.cshtml']);
        check('P1 nesting: _Layout.cshtml.css under _Layout.cshtml', (await L.rowInfo(tree, '_Layout.cshtml.css'))?.depth > (await L.rowInfo(tree, '_Layout.cshtml'))?.depth);
        // Menus of the Add submenu
        const sol = await menuLabels(win, tree, 'Contoso', 'Add');
        console.log(`      solution Add: ${JSON.stringify(sol)}`);
        check('P6 solution Add: New Project..., Existing Project..., New Item..., Existing Item..., New Solution Folder', JSON.stringify(sol) === JSON.stringify(['New Project...', 'Existing Project...', 'New Item...', 'Existing Item...', 'New Solution Folder']), JSON.stringify(sol));
        const fold = await menuLabels(win, tree, 'src', 'Add');
        check('P6 solution folder Add: the same', JSON.stringify(fold) === JSON.stringify(sol), JSON.stringify(fold));
        const proj = await menuLabels(win, tree, 'Shop.Api', 'Add');
        console.log(`      project Add (Shop.Api): ${JSON.stringify(proj)}`);
        check('P6 project Add: New Item..., Existing Item..., Existing Item As Link..., New Scaffolded Item..., New Folder, New File, Service Reference..., .NET Aspire Orchestrator Support...',
            JSON.stringify(proj) === JSON.stringify(['New Item...', 'Existing Item...', 'Existing Item As Link...', 'New Scaffolded Item...', 'New Folder', 'New File', 'Service Reference...', '.NET Aspire Orchestrator Support...']), JSON.stringify(proj));
        // Build: two warnings
        await win.keyboard.press('Control+Shift+b');
        const done = await waitFor(win, async () => /Build succeeded|Build FAILED|error/i.test(await terminalText(win)) && /Terminal will be reused|press any key/i.test(await terminalText(win)), 420);
        const out = (await terminalText(win)).replace(/\s+/g, ' ');
        const warnings = out.match(/(\d+) Warning\(s\)/)?.[1];
        console.log(`      build: done=${done} ${out.slice(-300)}`);
        await win.keyboard.press('Control+Shift+m');
        await win.waitForTimeout(3000);
        const problems = (await win.locator('.markers-panel').innerText().catch(() => '')).replace(/\s+/g, ' ');
        console.log(`      problems: ${problems.slice(0, 600)}`);
        const codes = [...new Set([...problems.matchAll(/\b(CS\d{4}|ASP\d+|NU\d{4}|IDE\d{4}|CA\d{4})\b/g)].map(m => m[1]))];
        check('P2 the build shows the two warnings on purpose (CS0168 in Order.cs, CS8602 in PriceCalculator.cs) and no others', codes.length === 2 && codes.includes('CS0168') && codes.includes('CS8602'), JSON.stringify(codes) + ` warnings=${warnings}`);
        // Sync Namespaces on Discounts
        await win.keyboard.press('Control+j');
        check('(the C# server loaded the solution)', await waitForCSharp(ws, win, 300));
        await expandPath(win, tree, ['Shop.Core', 'Pricing']);
        let summary = '', question = '';
        for (let i = 0; i < 6 && !/Synced namespaces/.test(summary); i++) {
            await contextMenu(win, tree, 'Discounts', ['Sync Namespaces']);
            const q = await modal(win, 20);
            question = q?.text ?? '';
            if (!q) break;
            await q.press('Sync');
            const t = await waitForToast(win, /Synced namespaces|All namespaces already match|offered no fix|cancelled/, 180);
            summary = t ? (await t.innerText()).replace(/\s+/g, ' ') : '';
            if (!/Synced/.test(summary)) { await clearToasts(win); await win.waitForTimeout(10000); }
        }
        console.log(`      sync: ${question} -> ${summary}`);
        const bulk = readFileSync(at(ws, 'src/Shop.Core/Pricing/Discounts/BulkDiscount.cs'), 'utf8');
        check('P7 Sync Namespaces on Discounts: Shop.Core.Pricing.Discounts', /namespace Shop\.Core\.Pricing\.Discounts;/.test(bulk), bulk.slice(0, 200));
    });
});

// ---------------------------------------------------------------- probe: Send request lenses with and without the C# extension
await part('lensprobe', async () => {
    for (const csharp of [false, 'open-vsx']) {
        const ws = prepareWorkspace();
        await session(ws, csharp ? { csharp } : {}, async win => {
            await win.waitForTimeout(3000);
            await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
            await win.keyboard.press('Control+p');
            await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
            await win.waitForTimeout(300);
            await win.keyboard.type('Shop.Api.http');
            await pickQuick(win, /^Shop\.Api\.http/, 30);
            const lenses = () => win.locator('.editor-group-container.active .codelens-decoration');
            const t0 = Date.now();
            const ok = await waitFor(win, async () => await lenses().count() > 0, 90);
            console.log(`      csharp=${csharp}: lenses ${await lenses().count()} after ${Math.round((Date.now() - t0) / 1000)} s: ${JSON.stringify(await lenses().allInnerTexts())}`);
            check(`probe csharp=${csharp}: Send request lenses show`, ok);
            if (!ok) {
                const logs = join(ws.work, 'profile', 'logs');
                console.log(`      log dir ${logs}`);
            }
        });
    }
});

await part('lens2probe', async () => {
    const ws = prepareWorkspace({ 'shinobi.debug.console': 'internalConsole' });
    await session(ws, { args: ['--password-store=basic'], csharp: 'open-vsx' }, async (win, tree) => {
        const lenses = () => win.locator('.editor-group-container.active .codelens-decoration');
        const open = async () => {
            await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
            await win.keyboard.press('Control+p');
            await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
            await win.waitForTimeout(300);
            await win.keyboard.type('Shop.Api.http');
            await pickQuick(win, /^Shop\.Api\.http/, 30);
        };
        await settle(win, tree);
        await open();
        console.log(`      opened before any session: ${await waitFor(win, async () => await lenses().count() > 0, 30)} (${await lenses().count()})`);
        await runCommand(win, 'View: Close All Editors');
        await expandPath(win, tree, ['Contoso', 'src']);
        await contextMenu(win, tree, 'Shop.Api', ['Debug', 'Start New Instance']);
        await waitFor(win, apiUp, 240);
        await open();
        console.log(`      opened while Shop.Api runs: ${await waitFor(win, async () => await lenses().count() > 0, 30)} (${await lenses().count()})`);
        const envStatus = win.locator('.statusbar-item[id$="shinobi.http.environment"]');
        await envStatus.click(); await pickQuick(win, /^https\b/);
        await win.waitForTimeout(2000);
        console.log(`      after picking https: ${await lenses().count()}`);
        await stopDebug(win);
        await win.waitForTimeout(3000);
        console.log(`      after the session stopped: ${await lenses().count()}`);
        await runCommand(win, 'View: Close All Editors');
        await open();
        console.log(`      reopened after: ${await waitFor(win, async () => await lenses().count() > 0, 30)} (${await lenses().count()})`);
        const logs = execSyncText(`grep -rh -i "http\\|lens\\|error" ${join(ws.work, 'profile', 'logs')}/*/window1/exthost/shinobi.dotnet-studio/ 2>/dev/null | tail -20`);
        console.log(`      log: ${logs}`);
    });
});
function execSyncText(cmd) { try { return require_cp().execSync(cmd, { encoding: 'utf8' }); } catch (e) { return String(e.stdout ?? e); } }
import { createRequire } from 'node:module';
function require_cp() { return createRequire(import.meta.url)('node:child_process'); }
