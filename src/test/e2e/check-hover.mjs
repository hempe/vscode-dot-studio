// manual-testing.md, "Solution Explorer hover": the row under the mouse is highlighted (`.tree-node.hovered`), moves with the mouse, goes when the
// mouse leaves the tree and after a drag and drop until the mouse moves again. Not covered: that a large solution feels no slower, and leaving
// into another webview (the Welcome page): there the highlight stays under Playwright's synthetic mouse, which sends no leave to the old frame
// (unconfirmed by hand: move the mouse from a row onto a webview editor and see whether the highlight goes).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath } from './lib.mjs';
import { checkEventually } from './expect.mjs';

const ws = prepareWorkspace({});
const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web']);
    await win.waitForTimeout(1000);
    const row = name => tree.locator('.tree-node').filter({ has: tree.locator(`xpath=.//*[normalize-space(.)="${name}"]`) }).first();
    const hovered = () => tree.locator('.tree-node.hovered').evaluateAll(l => l.map(e => e.textContent.trim()));
    const centre = async name => { const b = await row(name).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    const moveTo = async name => { const p = await centre(name); await win.mouse.move(p.x, p.y, { steps: 4 }); };

    await moveTo('Pages');
    await checkEventually('the row under the mouse is highlighted', hovered, names => JSON.stringify(names) === '["Pages"]');
    await moveTo('wwwroot');
    await checkEventually('the highlight moves with the mouse', hovered, names => JSON.stringify(names) === '["wwwroot"]');
    await win.mouse.move(24, 400, { steps: 6 });
    await checkEventually('it goes when the mouse leaves the tree (to the activity bar)', hovered, names => names.length === 0);
    await moveTo('wwwroot');
    await win.mouse.move(200, 800, { steps: 6 });
    await checkEventually('it goes below the last row', hovered, names => names.length === 0);

    // Drag appsettings.json onto the wwwroot folder
    const from = await centre('appsettings.json');
    const to = await centre('wwwroot');
    await win.mouse.move(from.x, from.y, { steps: 3 });
    await win.mouse.down();
    await win.mouse.move(to.x, to.y - 4, { steps: 12 });
    await win.mouse.move(to.x, to.y, { steps: 4 });
    await win.waitForTimeout(300);
    await win.mouse.up();
    await checkEventually('the drop moved the file into wwwroot', () => existsSync(join(ws.folder, 'src/Shop.Web/wwwroot/appsettings.json')), Boolean, { timeout: 15000 });
    await checkEventually('after the drop nothing is highlighted', hovered, names => names.length === 0);
    // The mouse moves again: the highlight returns. The tree may still change after the drop (Windows CI: wwwroot's new child moved the
    // rows, the mouse landed on favicon.ico, run 51750909277): each try finds Pages where it is now and moves onto it
    let nudge = 0;
    await checkEventually('and returns when the mouse moves again', async () => {
        const p = await centre('Pages');
        nudge = (nudge + 1) % 4;
        await win.mouse.move(p.x + 2 + nudge, p.y, { steps: 3 });
        await win.mouse.move(p.x + 6 + nudge, p.y + 1, { steps: 3 });
        return hovered();
    }, names => JSON.stringify(names) === '["Pages"]');
} finally { await app.close(); }
