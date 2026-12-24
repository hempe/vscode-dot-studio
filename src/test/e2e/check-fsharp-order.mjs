// F# compile order, Visual Studio's way (docs/solution-explorer.md#f-compile-order), on a copy of src/__fixtures__/fsharp-order
// (Order.slnx with the F# library FsOrder: Types.fs defines Shape, Geometry/Area.fs uses it, Report.fs uses Area; README.md is a None item):
// - FsOrder's rows in compile order: Types.fs, Geometry, Report.fs, then README.md (alphabetical would be Geometry, README.md, Report.fs, Types.fs)
// - the menus: Types.fs has Add Above, Add Below and Move Down, no Move Up; Report.fs no Move Down; README.md none of them
// - Move Down on Types.fs: the tree shows Geometry, Types.fs, Report.fs, and the .fsproj lists Geometry\Area.fs first
// - Alt+Up on the focused Types.fs moves it back: the .fsproj is byte-identical to the start
// - Add Below > New Item... on Types.fs, Source File "Shapes": Shapes.fs right below Types.fs in the tree and in the .fsproj, a module
// - Cut on Shapes.fs, Paste on Geometry (#26): the file moves and keeps its place, the .fsproj lists Geometry\Shapes.fs above Geometry\Area.fs
// - Report.fs and Geometry selected, Delete (#26): both gone, the .fsproj lists Types.fs only
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, rowByName, contextMenu, menuLabels, findFrame, modal, settle, part, check, screenshotFailure,
} from './lib.mjs';
import { expect } from './expect.mjs';

const ws = prepareFixture('fsharp-order');
const projectFile = join(ws.folder, 'FsOrder', 'FsOrder.fsproj');
const original = readFileSync(projectFile, 'utf8');
const compileItems = () => [...readFileSync(projectFile, 'utf8').matchAll(/<Compile Include="([^"]+)"/g)].map(m => m[1]);

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    // The names of the rows right below the row (one level deeper), in tree order; without the file icon theme's glyphs (private use characters)
    const below = async name => {
        const all = await tree.locator('.tree-node').evaluateAll(l => l.map(e => ({ name: e.textContent.replace(/[\ue000-\uf8ff]/g, '').trim(), depth: parseFloat(getComputedStyle(e).paddingLeft) || 0 })));
        const at = all.findIndex(r => r.name === name);
        const out = [];
        for (let i = at + 1; at >= 0 && i < all.length && all[i].depth > all[at].depth; i++) if (all[i].depth === all[at + 1].depth) out.push(all[i].name);
        return out;
    };
    const files = async () => (await below('FsOrder')).filter(n => n !== 'Dependencies');
    await expandPath(win, tree, ['Order', 'FsOrder']);
    await settle(win, tree);

    await part('compile order', async () => {
        const inOrder = await until(async () => JSON.stringify(await files()) === JSON.stringify(['Types.fs', 'Geometry', 'Report.fs', 'README.md']));
        check('FsOrder shows Types.fs, Geometry, Report.fs (compile order), then README.md', inOrder, JSON.stringify(await files()));
    });

    await part('menus', async () => {
        const types = await menuLabels(win, tree, 'Types.fs');
        check('Types.fs: Add Above, Add Below, Move Down, no Move Up', ['Add Above', 'Add Below', 'Move Down'].every(l => types.includes(l)) && !types.includes('Move Up'), JSON.stringify(types));
        const above = await menuLabels(win, tree, 'Types.fs', 'Add Above');
        check('Add Above has New Item... and Existing Item...', above.includes('New Item...') && above.includes('Existing Item...'), JSON.stringify(above));
        const report = await menuLabels(win, tree, 'Report.fs');
        check('Report.fs: Move Up, no Move Down', report.includes('Move Up') && !report.includes('Move Down'), JSON.stringify(report));
        const readme = await menuLabels(win, tree, 'README.md');
        check('README.md (not compiled): no Add Above, no Move Up or Down', !['Add Above', 'Move Up', 'Move Down'].some(l => readme.includes(l)), JSON.stringify(readme));
        const geometry = await menuLabels(win, tree, 'Geometry');
        check('the folder Geometry: Move Up and Move Down', geometry.includes('Move Up') && geometry.includes('Move Down'), JSON.stringify(geometry));
    });

    await part('move down', async () => {
        await contextMenu(win, tree, 'Types.fs', ['Move Down']);
        const moved = await until(async () => JSON.stringify(await files()) === JSON.stringify(['Geometry', 'Types.fs', 'Report.fs', 'README.md']));
        check('Move Down on Types.fs: the tree shows Geometry, Types.fs, Report.fs', moved, JSON.stringify(await files()));
        check('the .fsproj lists Geometry\\Area.fs, Types.fs, Report.fs', JSON.stringify(compileItems()) === JSON.stringify(['Geometry\\Area.fs', 'Types.fs', 'Report.fs']), JSON.stringify(compileItems()));
    });

    await part('alt+up', async () => {
        await rowByName(tree, 'Types.fs').click();
        await win.waitForTimeout(800);
        // The click previews the file; the focus stays in the tree
        await rowByName(tree, 'Types.fs').click();
        await win.waitForTimeout(500);
        await win.keyboard.press('Alt+ArrowUp');
        const back = await until(async () => JSON.stringify(await files()) === JSON.stringify(['Types.fs', 'Geometry', 'Report.fs', 'README.md']));
        check('Alt+Up on Types.fs moves it back in the tree', back, JSON.stringify(await files()));
        check('the .fsproj is as at the start', readFileSync(projectFile, 'utf8') === original, readFileSync(projectFile, 'utf8'));
    });

    await part('new item below', async () => {
        await contextMenu(win, tree, 'Types.fs', ['Add Below', 'New Item...']);
        const wiz = await findFrame(win, /Add New Item to/, 60);
        await wiz.getByPlaceholder('Search templates').fill('Source File');
        await win.waitForTimeout(800);
        await wiz.locator('[role=listbox] [role=option]').filter({ hasText: /^Source File/ }).first().click();
        await win.waitForTimeout(500);
        await wiz.locator('#name').fill('Shapes');
        await wiz.getByRole('button', { name: 'Add', exact: true }).click();
        const shapes = join(ws.folder, 'FsOrder', 'Shapes.fs');
        check('Shapes.fs is written as a module', await until(() => existsSync(shapes) && /^module Shapes/.test(readFileSync(shapes, 'utf8'))), existsSync(shapes) ? readFileSync(shapes, 'utf8') : 'no file');
        check('the .fsproj has Shapes.fs right below Types.fs', await until(() => JSON.stringify(compileItems()) === JSON.stringify(['Types.fs', 'Shapes.fs', 'Geometry\\Area.fs', 'Report.fs'])), JSON.stringify(compileItems()));
        const shown = await until(async () => JSON.stringify(await files()) === JSON.stringify(['Types.fs', 'Shapes.fs', 'Geometry', 'Report.fs', 'README.md']));
        check('the tree shows Shapes.fs right below Types.fs', shown, JSON.stringify(await files()));
    });

    await part('cut and paste into a folder (#26)', async () => {
        await rowByName(tree, 'Shapes.fs').click();
        await win.waitForTimeout(1000);
        await win.keyboard.press('Control+x');
        await win.waitForTimeout(800);
        await rowByName(tree, 'Geometry').click();
        await win.waitForTimeout(1000);
        await win.keyboard.press('Control+v');
        const shapes = join(ws.folder, 'FsOrder', 'Geometry', 'Shapes.fs');
        check('Shapes.fs is moved into Geometry on disk', await until(() => existsSync(shapes)));
        check('the .fsproj lists it as Geometry\\Shapes.fs in its place, above Geometry\\Area.fs', await until(() => JSON.stringify(compileItems()) === JSON.stringify(['Types.fs', 'Geometry\\Shapes.fs', 'Geometry\\Area.fs', 'Report.fs'])), JSON.stringify(compileItems()));
        const shown = await until(async () => JSON.stringify(await files()) === JSON.stringify(['Types.fs', 'Geometry', 'Report.fs', 'README.md']));
        check('the tree shows Types.fs, Geometry, Report.fs, README.md', shown, JSON.stringify(await files()));
    });

    await part('delete several (#26)', async () => {
        await rowByName(tree, 'Report.fs').click();
        await win.waitForTimeout(800);
        await rowByName(tree, 'Geometry').click({ modifiers: ['ControlOrMeta'] });
        await expect(tree.locator('.tree-node.selected')).toHaveCount(2);
        await win.keyboard.press('Delete');
        const ask = await modal(win);
        check('Delete on Report.fs and Geometry asks once', !!ask && /2/.test(ask.text), ask?.text);
        if (ask) await ask.press('Delete');
        // Without a trash (Xvfb, CI) VS Code's question to delete permanently
        const permanently = await modal(win, 3);
        if (permanently && /Delete it permanently/.test(permanently.text)) await permanently.press('Delete Permanently');
        check('both are gone from disk', await until(() => !existsSync(join(ws.folder, 'FsOrder', 'Report.fs')) && !existsSync(join(ws.folder, 'FsOrder', 'Geometry'))));
        check('the .fsproj lists Types.fs only', await until(() => JSON.stringify(compileItems()) === JSON.stringify(['Types.fs'])), JSON.stringify(compileItems()));
        const shown = await until(async () => JSON.stringify(await files()) === JSON.stringify(['Types.fs', 'README.md']));
        check('the tree shows Types.fs, README.md', shown, JSON.stringify(await files()));
    });
} catch (e) {
    await screenshotFailure(win);
    throw e;
} finally {
    await app.close();
}
