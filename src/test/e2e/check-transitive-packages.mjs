// manual-testing.md, "transitive packages": Shop.Web > Dependencies > Packages > Microsoft.EntityFrameworkCore.Sqlite expands several levels;
// the NuGet manager on the solution shows "Transitive packages (N)" collapsed under the top-level packages, a transitive package is marked
// as such and has no uninstall. Shop.Web's own manager (from its menu): the collapsed "Transitive packages (N)", the hover over the
// project's version showing what brings the package in, and Install on a transitive package making it a direct reference (the project
// file gets the PackageReference, the package moves to the top-level list).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, contextMenu, findFrame, runCommand, check, part, appFramework } from './lib.mjs';
import { closeEditors, packageRow, until, text } from './cpm-lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const ws = prepareWorkspace({});
const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    await win.keyboard.press('Control+Shift+b');
    const dll = join(ws.folder, `src/Shop.Web/bin/Debug/${tfm}/Shop.Web.dll`);
    for (let i = 0; i < 90 && !existsSync(dll); i++) await win.waitForTimeout(2000);
    await win.waitForTimeout(2000);

    // The tree: the package and the levels below it
    await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Dependencies', 'Packages']);
    await win.waitForTimeout(1000);
    await expandPath(win, tree, ['Microsoft.EntityFrameworkCore.Sqlite*']);
    const readRows = () => tree.locator('.tree-node').evaluateAll(l => l.map(e => ({ name: e.textContent.trim(), depth: parseFloat(getComputedStyle(e).paddingLeft) || 0, expandable: !!e.querySelector('.expand-icon') })));
    const rowsBelow = (list, at) => { const below = []; for (let i = at + 1; at >= 0 && i < list.length && list[i].depth > list[at].depth; i++) below.push(list[i]); return below; };
    const sqliteAt = list => list.findIndex(r => r.name.startsWith('Microsoft.EntityFrameworkCore.Sqlite'));
    // the packages below it come a moment after it opened
    await until(win, async () => { const list = await readRows(); return rowsBelow(list, sqliteAt(list)).length > 0; }, 15);
    const rows = await readRows();
    const at = sqliteAt(rows);
    const below = rowsBelow(rows, at);
    check('Sqlite has packages below it', below.length > 0, JSON.stringify(rows.slice(Math.max(at, 0), at + 5)));
    const child = below.find(r => r.expandable);
    check('and one of them expands further', !!child);
    if (child) {
        await expandPath(win, tree, [`${child.name.split(' ')[0]}*`]);
        const childAt = list => list.findIndex(r => r.name === child.name && r.depth > rows[at].depth);
        await until(win, async () => { const list = await readRows(); const i = childAt(list); return i >= 0 && list[i + 1]?.depth > list[i].depth; }, 15);
        const after = await readRows();
        const ci = childAt(after);
        check('a third level shows', ci >= 0 && after[ci + 1]?.depth > after[ci].depth, JSON.stringify(after.slice(ci, ci + 3)));
    }

    // The NuGet manager for the solution (runCommand waits for the palette: typed before it opened, the command never ran)
    await runCommand(win, '.NET: Open NuGet Package Manager for Solution');
    let manager, header;
    await until(win, async () => {
        for (const f of win.frames()) {
            const h = f.getByText(/Transitive packages \(\d+\)/).first();
            if (await h.count().catch(() => 0)) { manager = f; header = h; return true; }
        }
        return false;
    }, 90);
    check('the manager lists "Transitive packages (N)"', !!header);
    if (header) {
        check('collapsed at first', await header.getAttribute('aria-expanded') === 'false');
        await header.click();
        check('a click expands it', await until(win, async () => await header.getAttribute('aria-expanded', { timeout: 1000 }) === 'true', 10));
        // The packages are the divs after the header
        const items = header.locator('xpath=following-sibling::div');
        const count = await items.count();
        check('it lists packages', count > 0, String(count));
        if (count > 0) {
            await items.first().click();
            check('the details say it is only referenced through other packages', await until(win, async () => await manager.getByText(/Only referenced through other packages/).count() > 0, 15));
            check('the list item says it is transitive ("Transitive, in N projects")', await manager.getByText(/Transitive, in \d+ project/).count() > 0);
            check('and offer no uninstall', await manager.getByRole('button', { name: /uninstall|remove/i }).count() === 0 && await manager.getByText(/Remove package from selected projects/).count() === 0);
        }
    }

    await part('the manager of a single project: the transitive section, the hover, Install', async () => {
        await closeEditors(win);
        await contextMenu(win, tree, 'Shop.Web', ['Manage NuGet Packages...']);
        const manager = await findFrame(win, /Browse\s+Installed\s+Updates/, 60);
        check('Shop.Web\'s manager opens from its menu', !!manager);
        await manager.getByRole('tab', { name: 'Installed', exact: true }).click();
        const header = manager.getByText(/Transitive packages \(\d+\)/).first();
        check('it lists "Transitive packages (N)"', await until(win, async () => await header.count() > 0, 90));
        check('collapsed at first', await header.getAttribute('aria-expanded') === 'false');
        const before = (await text(manager)).match(/Top-level packages \((\d+)\)/)?.[1];
        await header.click();
        await win.waitForTimeout(800);
        const id = 'Microsoft.Data.Sqlite.Core';
        await packageRow(manager, id).click();
        await manager.getByText('Version:', { exact: true }).waitFor({ timeout: 30000 });

        // The project's version: what it gets, marked transitive; the hover names what brings it in
        const version = manager.getByText(/^\d+\.\d+\.\d+\S* \(transitive\)$/).first();
        check('the project list shows the version Shop.Web gets, "(transitive)"', await until(win, async () => await version.count() > 0, 15), (await text(manager)).slice(-600));
        await version.hover();
        const tooltip = manager.locator('[role=tooltip]');
        await until(win, async () => !/Loading/.test(await tooltip.first().innerText({ timeout: 1000 }).catch(() => 'Loading')), 15);
        const box = await tooltip.first().innerText().catch(() => '');
        check('hovering it shows what brings it in: Shop.Web, then Microsoft.EntityFrameworkCore.Sqlite, down to the package', /Shop\.Web/.test(box) && /Microsoft\.EntityFrameworkCore\.Sqlite \d/.test(box) && new RegExp(`${id.replace(/\./g, '\\.')} \\d`).test(box), box);
        await win.mouse.move(5, 5);

        // Install makes it a direct reference
        const project = join(ws.folder, 'src/Shop.Web/Shop.Web.csproj');
        await manager.getByRole('button', { name: 'Install', exact: true }).click();
        const referenced = await until(win, async () => readFileSync(project, 'utf8').includes(`Include="${id}"`), 120);
        check('Install adds a PackageReference to Shop.Web.csproj', referenced, readFileSync(project, 'utf8'));
        const moved = await until(win, async () => {
            const body = await text(manager);
            const top = body.split(/Transitive packages \(\d+\)/)[0];
            return Number(body.match(/Top-level packages \((\d+)\)/)?.[1]) === Number(before) + 1 && top.includes(id);
        }, 120);
        check('and the package moves to the top-level packages', moved, `${before} before: ${(await text(manager)).slice(0, 800)}`);
    });
} finally { await app.close(); }
