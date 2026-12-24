// manual-testing.md, "Drag & drop of files": a C# file dragged onto a folder of another project moves and asks about the new namespace; dropped on a
// file it goes into that file's folder; with Ctrl held it is copied and nothing is asked; a folder with several C# files asks once. While
// dragging, the target folder's row is highlighted (`.drop-target`, the dragged row is not) and the tree gives the pointer `move`, with Ctrl
// `copy` (the effect the OS draws its pointer from; the drawing is not ours).
// Needs the C# extension in the profile (the namespace questions). Not covered: macOS keys.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, check, recordDragEvents, takeDragEvents, effectsOver, printDragLog, startRowDrag } from './lib.mjs';
import { checkEventually } from './expect.mjs';

const cs = (ns, cls) => `namespace ${ns};\n\npublic class ${cls} { }\n`;
const files = {
    'src/Shop.Core/Single/S.cs': cs('Shop.Core.Single', 'SItem'),
    'src/Shop.Core/Inventory/A.cs': cs('Shop.Core.Inventory', 'AItem'),
    'src/Shop.Core/Inventory/B.cs': cs('Shop.Core.Inventory', 'BItem'),
    'src/Shop.Core/Inventory/C.cs': cs('Shop.Core.Inventory', 'CItem'),
};

async function session(name, run) {
    console.log(name);
    const ws = prepareWorkspace({}, files);
    const { app, win } = await launch(ws, { csharp: true });
    try {
        const tree = await openSolutionExplorer(win);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Single', 'Inventory', 'Shop.Web', 'Pages']);
        await win.waitForTimeout(20000);
        const row = n => tree.locator('.tree-node').filter({ has: tree.locator(`xpath=.//*[normalize-space(.)="${n}"]`) }).first();
        await recordDragEvents(tree);
        const highlighted = () => tree.locator('.tree-node.drop-target').evaluateAll(rows => rows.map(e => e.querySelector('.node-name')?.textContent.trim()));
        // What the drag showed while resting on the target: { effects over it, the highlighted rows }
        let seen;
        const drag = async (from, to, { ctrl = false } = {}) => {
            await takeDragEvents(tree);
            // startRowDrag: the drag starts before anything scrolls, and the target rests in the tree's middle (#185)
            const b = await startRowDrag(win, row(from), row(to));
            await win.mouse.move(b.x, b.y - 3, { steps: 12 });
            if (ctrl) await win.keyboard.down('Control');
            await win.mouse.move(b.x, b.y, { steps: 4 });
            await win.waitForTimeout(300);
            seen = { rows: await highlighted() };
            seen.effects = effectsOver(await takeDragEvents(tree), to);
            await win.mouse.up();
            if (ctrl) await win.keyboard.up('Control');
            await win.waitForTimeout(2000);
            await printDragLog(tree, `${from} onto ${to}`);
        };
        const dialog = () => win.locator('.monaco-dialog-box');
        const dialogText = async () => { await dialog().waitFor({ timeout: 20000 }); return (await dialog().innerText()).replace(/\s+/g, ' '); };
        const has = p => existsSync(join(ws.folder, 'src', p));
        const read = p => readFileSync(join(ws.folder, 'src', p), 'utf8');
        // A small screen (the Windows runners: 1024x720) puts a target at the tree's bottom edge, where a drag scrolls the tree: rows not needed are closed
        const collapse = async n => { await row(n).click(); await win.keyboard.press('ArrowLeft'); await win.waitForTimeout(500); };
        await run({ win, drag, dialog, dialogText, has, read, collapse, seen: () => seen });
    } finally { await app.close(); }
}

await session('a file onto a folder of another project', async ({ win, drag, dialog, dialogText, has, read, seen }) => {
    await drag('S.cs', 'Pages');
    check('while dragging, the pointer over Pages is move', JSON.stringify(seen().effects) === '["move"]', JSON.stringify(seen()));
    check('and only Pages is highlighted (not the dragged S.cs)', JSON.stringify(seen().rows) === '["Pages"]', JSON.stringify(seen()));
    await checkEventually('the file moved into Shop.Web/Pages', () => has('Shop.Web/Pages/S.cs') && !has('Shop.Core/Single/S.cs'), Boolean, { timeout: 15000 });
    const text = await dialogText();
    check('one question offers the new namespace', /Update namespace in 'S\.cs'\?/.test(text) && /Shop\.Web\.Pages/.test(text), text);
    await dialog().getByRole('button', { name: 'Update Namespace' }).click();
    for (let i = 0; i < 40 && !/Shop\.Web\.Pages/.test(read('Shop.Web/Pages/S.cs')); i++) await win.waitForTimeout(1000);
    check('and Update Namespace writes it', /namespace Shop\.Web\.Pages;/.test(read('Shop.Web/Pages/S.cs')), read('Shop.Web/Pages/S.cs'));
});

await session('a file onto a file', async ({ win, drag, dialog, has, collapse }) => {
    await collapse('Pages');
    await collapse('Inventory');
    await drag('S.cs', 'Program.cs');
    await checkEventually('it goes into that file\'s folder (Shop.Web)', () => ['Shop.Web/S.cs', 'Shop.Core/Single/S.cs', 'Shop.Web/Pages/S.cs', 'Shop.Worker/S.cs'].filter(has),
        places => JSON.stringify(places) === '["Shop.Web/S.cs"]', { timeout: 15000 });
    await dialog().getByRole('button', { name: 'Skip' }).click().catch(() => {});
});

await session('Ctrl while dropping copies', async ({ win, drag, dialog, has, seen }) => {
    await drag('S.cs', 'Pages', { ctrl: true });
    check('while dragging with Ctrl, the pointer over Pages is copy', seen().effects.at(-1) === 'copy', JSON.stringify(seen()));
    check('and Pages is highlighted', JSON.stringify(seen().rows) === '["Pages"]', JSON.stringify(seen()));
    await checkEventually('the file is in both places', () => has('Shop.Web/Pages/S.cs') && has('Shop.Core/Single/S.cs'), Boolean, { timeout: 10000 });
    check('and nothing is asked', await dialog().count() === 0);
});

await session('a folder with several C# files', async ({ drag, dialogText, has }) => {
    await drag('Inventory', 'Pages');
    await checkEventually('the folder moved', () => has('Shop.Web/Pages/Inventory/A.cs') && !has('Shop.Core/Inventory/A.cs'), Boolean, { timeout: 15000 });
    const text = await dialogText();
    check('one question for the three files', /3 C# files have a namespace that does not match their new folder/.test(text), text);
});
