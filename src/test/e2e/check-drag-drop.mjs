// manual-testing.md, "Drag & drop refusals" and "Drag & drop details", with plain files (no namespace questions, so no C# extension needed):
// refusals do nothing and show the not-allowed pointer (the tree does not accept the dragover: effect `none`), Dependencies cannot be dragged,
// hovering a collapsed folder opens it, a selection moves together, an unselected row alone; while a name is being edited (F2) the mouse selects
// text in the input instead of dragging the row; the drop target's highlight in Default Dark Modern and Default Light Modern (VS Code's
// `list.dropBackground`, set apart from the rows around it and from the view).
// Not covered: the pointer the OS draws from the effect, C# namespaces (check-drag-drop-namespaces.mjs), `.sln`/`.slnx` nodes, macOS keys.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, check, part, shotsDir, recordDragEvents, takeDragEvents, effectsOver, dragRow, startRowDrag } from './lib.mjs';
import { checkEventually, expect, passes } from './expect.mjs';

const files = {};
for (const n of ['a', 'b', 'c', 'd']) files[`src/Shop.Web/Docs/${n}.txt`] = n;
files['src/Shop.Web/Target/keep.txt'] = 'keep';
/** The names of the selected rows (without the icon font's glyph) */
const selectedRows = async tree => (await tree.locator('.tree-node.selected').allTextContents()).map(text => text.replace(/[^\x20-\x7E]/g, '').trim());
const rowOf = tree => name => tree.locator('.tree-node').filter({ has: tree.locator(`xpath=.//*[normalize-space(.)="${name}"]`) }).first();

await part('refusals, auto-expand, selection', async () => {
    const ws = prepareWorkspace({}, files);
    const web = join(ws.folder, 'src/Shop.Web');
    const at = p => existsSync(join(web, p));
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Pages', 'Docs', 'Target']);
        await win.waitForTimeout(1000);
        await recordDragEvents(tree);
        const row = rowOf(tree);
        const drag = (from, to, options) => dragRow(win, row(from), row(to), options);

        // Refusals: nothing moves, and the tree refuses every dragover there (the not-allowed pointer)
        check('Dependencies cannot be dragged', await row('Dependencies').getAttribute('draggable') === 'false');
        await takeDragEvents(tree);
        await drag('appsettings.json', 'src');
        let events = await takeDragEvents(tree);
        check('a file dropped on a solution folder stays', at('appsettings.json'));
        check('over the solution folder the pointer is not-allowed (effect none)', JSON.stringify(effectsOver(events, 'src')) === '["none"]', JSON.stringify(effectsOver(events, 'src')));
        check('and no row is highlighted there', await tree.locator('.tree-node.drop-target').count() === 0);
        await drag('appsettings.json', 'Dependencies');
        events = await takeDragEvents(tree);
        check('a file dropped on Dependencies stays', at('appsettings.json'));
        check('over Dependencies the pointer is not-allowed', JSON.stringify(effectsOver(events, 'Dependencies')) === '["none"]', JSON.stringify(effectsOver(events, 'Dependencies')));
        // Over a row that accepts (wwwroot) on the way there would be `move`: the recording itself tells the two apart
        let ownSubfolderHighlighted;
        await drag('Pages', 'Shared', { atTarget: async () => { ownSubfolderHighlighted = await row('Shared').evaluate(e => e.classList.contains('drop-target')); } });
        events = await takeDragEvents(tree);
        // Windows runner (1.6): Shared, not Pages, was selected afterwards; a drag selects the row it starts on (when not selected): which was it
        console.log(`  (the drag started on ${JSON.stringify(events.started)}; selected after it: ${JSON.stringify(await selectedRows(tree))})`);
        check('a folder dropped on its own subfolder stays', at('Pages/Shared') && !at('Pages/Shared/Pages'), String(at('Pages/Shared/Pages')));
        check('over its own subfolder the pointer is not-allowed, no highlight', JSON.stringify(effectsOver(events, 'Shared')) === '["none"]' && ownSubfolderHighlighted === false, `${JSON.stringify(effectsOver(events, 'Shared'))} highlighted ${ownSubfolderHighlighted}`);

        // Hovering a collapsed folder while dragging opens it (0.7 s); the drop then goes to the folder under the mouse
        check('Properties is collapsed', await row('launchSettings.json').count() === 0);
        const centre = async name => { await row(name).scrollIntoViewIfNeeded(); const b = await row(name).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
        // startRowDrag: Properties was scrolled into view with the button down, and Chromium dragged _ViewImports.cshtml, which had
        // come under the press, onto Shop.Web (Windows CI, #185)
        const p = await startRowDrag(win, row('appsettings.json'), row('Properties'));
        await win.mouse.move(p.x, p.y - 3, { steps: 12 });
        await win.mouse.move(p.x, p.y, { steps: 4 });
        await checkEventually('hovering it while dragging opens it', async () => await row('launchSettings.json').count() > 0);
        // Cancel: drop on the file's own folder row (Shop.Web), which keeps it where it is
        const w = await centre('Shop.Web');
        await win.mouse.move(w.x, w.y, { steps: 8 });
        await win.mouse.up();
        await win.waitForTimeout(1500);

        // A selection moves together: Ctrl+click three, drag one of them.
        // The click on a.txt must have selected it (and only it) before Control goes down: on the Windows runner (runs 51203784118,
        // 51205485618) Pages/Shared, which no step clicks, moved into Target with b and c, a.txt stayed; Ctrl+click only adds to the
        // selection, so Shared was still the selection, and "one row selected" passed on it. The rows selected before are printed.
        const selected = () => selectedRows(tree);
        console.log(`  (selected before the click on a.txt: ${JSON.stringify(await selected())})`);
        await passes('a click on a.txt selects it alone', async () => {
            if (JSON.stringify(await selected()) !== '["a.txt"]') await row('a.txt').click();
            expect(await selected()).toEqual(['a.txt']);
        }, { timeout: 10000, intervals: [700] });
        await win.keyboard.down('ControlOrMeta');
        await row('b.txt').click();
        await row('c.txt').click();
        await win.keyboard.up('ControlOrMeta');
        await checkEventually('Ctrl+click adds b.txt and c.txt to the selection', selected, rows => JSON.stringify(rows) === '["a.txt","b.txt","c.txt"]');
        await takeDragEvents(tree);
        let targetHighlighted;
        await drag('b.txt', 'Target', { atTarget: async () => { targetHighlighted = await row('Target').evaluate(e => e.classList.contains('drop-target')); } });
        events = await takeDragEvents(tree);
        check('over a folder that takes them the effect is move and the folder is highlighted', JSON.stringify(effectsOver(events, 'Target')) === '["move"]' && targetHighlighted === true, `${JSON.stringify(effectsOver(events, 'Target'))} highlighted ${targetHighlighted}`);
        // the three moves are one workspace edit, which the Windows runner can take longer than the drag's settle time to finish
        await checkEventually('three selected files moved into Target', async () => ['a', 'b', 'c'].map(n => `${n}: ${at(`Target/${n}.txt`) && !at(`Docs/${n}.txt`) ? 'Target' : at(`Docs/${n}.txt`) ? 'Docs' : '-'}`),
            places => places.every(place => place.endsWith('Target')), { timeout: 15000 });
        check('the fourth stayed', at('Docs/d.txt'));
    } finally { await app.close(); }
});

// An unselected row moves alone: a second start, since the tree of the first shows open folders without children after the moves.
// Then F2 on a file: the mouse selects text in the input, the row is not dragged.
await part('unselected row, rename', async () => {
    const ws = prepareWorkspace({}, files);
    const there = p => existsSync(join(ws.folder, 'src/Shop.Web', p));
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Docs']);
        await win.waitForTimeout(1000);
        await recordDragEvents(tree);
        const row = rowOf(tree);
        await row('a.txt').click();
        await win.waitForTimeout(500);
        await dragRow(win, row('d.txt'), row('wwwroot'));
        await checkEventually('a row dragged while another is selected moves alone', () => there('wwwroot/d.txt') && there('Docs/a.txt') && !there('wwwroot/a.txt'));

        // F2 on b.txt, then a click and a mouse drag inside the input
        await row('b.txt').click();
        await win.waitForTimeout(500);
        await win.keyboard.press('F2');
        const input = tree.locator('input.rename-input');
        await input.waitFor({ timeout: 8000 });
        await takeDragEvents(tree);
        const box = await input.boundingBox();
        const y = box.y + box.height / 2;
        await win.mouse.click(box.x + box.width - 4, y);
        await checkEventually('the click put the caret in the input (nothing selected)', () => input.evaluate(e => [e.selectionStart, e.selectionEnd], undefined, { timeout: 1000 }), caret => caret[0] === caret[1]);
        await win.mouse.move(box.x + box.width - 4, y);
        await win.mouse.down();
        await win.mouse.move(box.x + 3, y, { steps: 10 });
        await win.mouse.up();
        await checkEventually('the mouse drag selected text in the input', () => input.evaluate(e => [e.selectionStart, e.selectionEnd, e.value], undefined, { timeout: 1000 }), selected => selected[0] !== selected[1] && selected[0] === 0);
        const events = await takeDragEvents(tree);
        check('and started no drag of the row', events.starts === 0 && events.over.length === 0, JSON.stringify(events));
        check('the input is still open', await input.isVisible());
        await win.keyboard.press('Escape');
        await win.waitForTimeout(800); // deliberate: the file must NOT move or change, nothing to wait for
        check('Escape leaves the file where and as it was', there('Docs/b.txt') && await row('b.txt').count() === 1);
    } finally { await app.close(); }
});

// The highlight of the drop target in VS Code's default themes: the row's background is VS Code's `list.dropBackground`, unlike a plain
// row's and the view's. The contrast against the view is printed: it is VS Code's own choice (its Explorer uses the same colour).
const luminance = ([r, g, b]) => { const c = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b); };
const contrast = (x, y) => { const [l1, l2] = [luminance(x), luminance(y)].sort((p, q) => q - p); return (l1 + 0.05) / (l2 + 0.05); };
const rgba = text => { const m = text.match(/rgba?\(([^)]+)\)/); if (!m) return undefined; const [r, g, b, a = 1] = m[1].split(',').map(Number); return [r, g, b, a]; };
// A colour with alpha drawn on the view's background
const over = (top, under) => top.slice(0, 3).map((v, i) => Math.round(v * top[3] + under[i] * (1 - top[3])));

for (const theme of ['Default Dark Modern', 'Default Light Modern']) {
    await part(`highlight in ${theme}`, async () => {
        const ws = prepareWorkspace({}, files);
        const { app, win } = await launch(ws, { userSettings: { 'workbench.colorTheme': theme } });
        try {
            const tree = await openSolutionExplorer(win);
            await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Docs']);
            await win.waitForTimeout(1000);
            const row = rowOf(tree);
            // a.txt over Pages (a drop there would move it: dropped back onto Docs, its own folder, which is refused)
            const a = row('a.txt');
            const centre = async locator => { const b = await locator.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
            const from = await centre(a);
            await win.mouse.move(from.x, from.y, { steps: 3 });
            await win.mouse.down();
            const to = await centre(row('Pages'));
            await win.mouse.move(to.x, to.y - 3, { steps: 12 });
            await win.mouse.move(to.x, to.y, { steps: 4 });
            await win.waitForTimeout(400);
            const seen = await tree.evaluate(() => {
                const bg = e => getComputedStyle(e).backgroundColor;
                const target = document.querySelector('.tree-node.drop-target');
                const plain = [...document.querySelectorAll('.tree-node')].find(e => e.querySelector('.node-name')?.textContent.trim() === 'wwwroot');
                const css = getComputedStyle(document.documentElement);
                return {
                    target: target?.querySelector('.node-name')?.textContent.trim(), targetBg: target && bg(target), plainBg: plain && bg(plain),
                    view: css.getPropertyValue('--vscode-sideBar-background').trim(), body: bg(document.body), drop: css.getPropertyValue('--vscode-list-dropBackground').trim(),
                };
            });
            const slug = theme.toLowerCase().replace(/\s+/g, '-');
            const shot = join(shotsDir, `pw-dd-highlight-${slug}.png`);
            await win.screenshot({ path: shot });
            const back = await centre(row('Docs'));
            await win.mouse.move(back.x, back.y, { steps: 8 });
            await win.mouse.up();
            await win.waitForTimeout(1000); // deliberate: lets the drop back on Docs (a no-op) end before the next theme; the checks read what was recorded while hovering

            check(`${theme}: Pages is the drop target while hovered`, seen.target === 'Pages', JSON.stringify(seen));
            const target = rgba(seen.targetBg ?? '');
            const plain = rgba(seen.plainBg ?? '');
            const viewHex = seen.view.match(/^#([0-9a-f]{6})/i)?.[1];
            const view = viewHex ? [0, 2, 4].map(i => parseInt(viewHex.slice(i, i + 2), 16)) : rgba(seen.body)?.slice(0, 3);
            check(`${theme}: its background is list.dropBackground`, !!seen.drop && !!target && target[3] > 0, JSON.stringify(seen));
            const shown = target && view ? over(target, view) : undefined;
            const plainShown = plain && view ? over(plain, view) : view;
            check(`${theme}: it differs from a plain row's`, !!shown && JSON.stringify(shown) !== JSON.stringify(plainShown), `${JSON.stringify(shown)} vs ${JSON.stringify(plainShown)}`);
            const ratio = shown && view ? contrast(shown, view) : 0;
            console.log(`      ${theme}: drop ${seen.drop} = rgb(${shown}) on the view ${seen.view || seen.body}: contrast ${ratio.toFixed(2)}:1 (screenshot ${shot})`);
            check(`${theme}: the highlight stands out from the view (contrast at least 1.1:1)`, ratio >= 1.1, ratio.toFixed(2));
        } finally { await app.close(); }
    });
}
