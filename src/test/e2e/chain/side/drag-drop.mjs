// Side tour S-drag-drop: drag and drop in the Solution Explorer, project rename, solution filters and the .sln grammar, on a fresh copy
// of Contoso without the C# extension (as the old checks ran), first as the .slnx, then as a .sln (toSln) and back. Lift and shift of
// check-drag-drop.mjs (refusals, auto-expand, selections, F2, the drop highlight in two themes), check-drag-opens-target.mjs (a drop opens
// a collapsed target and selects what moved; an open folder stays open), check-drag-drop-solution-nodes.mjs (solution nodes moved in the
// solution file, its formatting kept), check-project-rename.mjs (rename all or nothing), check-solution-filter-paths.mjs (filters with
// backslashes) and check-sln-grammar.mjs (a .sln opened as text is highlighted). Each check(...) of the old checks is a ctx.record of the
// step that does its part; a `[${format}]` / `${label}` label is recorded by the step of each format (the coverage lists both).
//
// Fixtures -> how they enter the chain: the old checks wrote their files before VS Code started (prepareWorkspace's files, toSln,
// writeSln); here steps write them while it runs (the tree follows the file watchers), and every step that moves or renames something
// is a detour (the workspace goes back to the mark after it). The old checks' fresh launch() per part is a fresh start of the tree
// here: Collapse All, then the rows the part needs opened. The .sln half starts with Developer: Reload Window on Contoso.sln and ends
// with one on Contoso.slnx. A HOME of its own (`ownHome`): `dotnet build` / `restore` never read the user's NuGet.Config.
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import { collapseAll, fresh, json, quickOpen, recorded, runIn, sampleText } from '../steps-lib.mjs';
// namespace-after-move's and sync-namespaces' parts without a C# extension (S-namespaces runs with one)
import { withoutCSharpSteps } from './namespaces.mjs';

const ID = 'S-drag-drop';
const DOC = 'docs/solution-explorer.md';

const read = (ctx, path) => { try { return existsSync(ctx.at(path)) ? readFileSync(ctx.at(path), 'utf8') : undefined; } catch { return undefined; } };
const settingsFile = ctx => join(ctx.ws.work, 'profile', 'User', 'settings.json');
const firstRow = tree => tree.locator('.tree-node .node-name').first().textContent({ timeout: 2000 }).then(t => t.trim(), () => '');
/** A row by its exact name (the old checks' rowOf) */
const rowOf = tree => name => tree.locator('.tree-node').filter({ has: tree.locator(`xpath=.//*[normalize-space(.)="${name}"]`) }).first();
/** The names of the selected rows (without the icon font's glyph) */
const selectedRows = async tree => (await tree.locator('.tree-node.selected').allTextContents()).map(text => text.replace(/[^\x20-\x7E]/g, '').trim());
const isOpenRow = async (tree, name) => {
    const row = rowOf(tree)(name);
    return (await row.count()) > 0 && await row.locator('.expand-icon').first().evaluate(e => !e.style.transform.includes('rotate(0deg)')).catch(() => false);
};

/** Developer: Reload Window, then the Solution Explorer with the solution `root` at its top (what the old checks' second launch() did) */
async function reloadWindow(ctx, root = 'Contoso') {
    return (ctx.phase ?? ((kind, fn) => fn()))('reload', () => reloadWindowUntimed(ctx, root), { what: 'Developer: Reload Window' });
}
async function reloadWindowUntimed(ctx, root = 'Contoso') {
    await ctx.L.runCommand(ctx.win, 'Developer: Reload Window');
    let tree;
    const ok = await ctx.waitFor(async () => {
        tree = await ctx.L.openSolutionExplorer(ctx.win).catch(() => undefined);
        return !!tree && await firstRow(tree) === root;
    }, 120, 1000);
    if (!ok) throw new Error(`after Reload Window the tree's first row is not ${root}`);
    return ctx.tree();
}

/** The start of a part: no editor or question left, the tree collapsed to the solution's children (the old checks' fresh start) */
async function start(ctx) {
    await fresh(ctx);
    const tree = await ctx.tree();
    if (!await ctx.waitFor(async () => await firstRow(tree) === 'Contoso', 60, 500)) throw new Error(`the tree's first row is ${await firstRow(tree)}, not Contoso`);
    await collapseAll(ctx, tree);
    return tree;
}

// --- check-drag-drop.mjs ---------------------------------------------------------------------------------------------------------

const DOCS_FILES = Object.fromEntries([...['a', 'b', 'c', 'd'].map(n => [`src/Shop.Web/Docs/${n}.txt`, n]), ['src/Shop.Web/Target/keep.txt', 'keep']]);
const web = (ctx, p) => existsSync(ctx.at('src/Shop.Web', p));

const luminance = ([r, g, b]) => { const c = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b); };
const contrast = (x, y) => { const [l1, l2] = [luminance(x), luminance(y)].sort((p, q) => q - p); return (l1 + 0.05) / (l2 + 0.05); };
const rgba = text => { const m = text.match(/rgba?\(([^)]+)\)/); if (!m) return undefined; const [r, g, b, a = 1] = m[1].split(',').map(Number); return [r, g, b, a]; };
/** A colour with alpha drawn on the view's background */
const over = (top, under) => top.slice(0, 3).map((v, i) => Math.round(v * top[3] + under[i] * (1 - top[3])));

/** The user settings with the colour theme; waits until the workbench shows a dark (vs-dark) or light (vs) theme */
async function setTheme(ctx, theme) {
    const file = settingsFile(ctx);
    const settings = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    writeFileSync(file, JSON.stringify({ ...settings, 'workbench.colorTheme': theme }, null, 2));
    const want = /Light/.test(theme) ? /(^|\s)vs(\s|$)/ : /\bvs-dark\b/;
    const workbench = ctx.win.locator('.monaco-workbench');
    const ok = await ctx.waitFor(async () => want.test(await workbench.getAttribute('class', { timeout: 1000 }) ?? ''), 20, 250);
    return { ok, cls: await workbench.getAttribute('class').catch(() => '') };
}

const dragFiles = {
    id: `${ID}.1`, title: 'Plain files to drag: Docs/a-d.txt and Target/keep.txt in Shop.Web', budget: 90,
    tour: { do: 'Add the folders **Docs** (a.txt to d.txt) and **Target** (keep.txt) to Shop.Web.', expect: 'Both folders show under Shop.Web.', doc: DOC },
    run: async ctx => {
        await fresh(ctx);
        for (const [path, text] of Object.entries(DOCS_FILES)) writeText(ctx, path, text);
    },
    expect: [{
        id: `${ID}.1/folders-shown`,
        check: async ctx => {
            const tree = await ctx.tree();
            await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Web']);
            const ok = await ctx.waitFor(async () => await rowOf(tree)('Docs').count() > 0 && await rowOf(tree)('Target').count() > 0, 30, 300);
            return { ok, detail: json(await ctx.L.rows(tree).then(r => r.map(x => x.name)).catch(() => [])) };
        },
    }],
};

function writeText(ctx, path, text) {
    mkdirSync(dirname(ctx.at(path)), { recursive: true });
    writeFileSync(ctx.at(path), text);
}

const refusals = {
    id: `${ID}.2`, title: 'Refused drops do nothing (effect none, no highlight); hovering a collapsed folder opens it; a selection moves together', budget: 240, detour: true,
    tour: {
        do: 'Drag appsettings.json onto **src** and onto **Dependencies**; **Pages** onto its own **Shared**; hold appsettings.json over the collapsed **Properties**; Ctrl+click a, b, c.txt and drag them onto **Target**.',
        expect: 'The refused drops show the not-allowed pointer and move nothing; Properties opens while hovered; a, b and c move into Target with the folder highlighted, d stays.',
        doc: `${DOC}#drag-and-drop`,
    },
    run: async ctx => {
        const { win, L } = ctx;
        const tree = await start(ctx);
        await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Pages', 'Docs', 'Target']);
        await L.settle(win, tree, 1000);
        await L.recordDragEvents(tree);
        const row = rowOf(tree);
        const drag = (from, to, options) => L.dragRow(win, row(from), row(to), options);

        ctx.record('dependencies-cannot-be-dragged', await row('Dependencies').getAttribute('draggable') === 'false', await row('Dependencies').getAttribute('draggable'));
        await L.takeDragEvents(tree);
        await drag('appsettings.json', 'src');
        let events = await L.takeDragEvents(tree);
        ctx.record('file-on-solution-folder-stays', web(ctx, 'appsettings.json'));
        ctx.record('solution-folder-not-allowed', json(L.effectsOver(events, 'src')) === '["none"]', json(L.effectsOver(events, 'src')));
        ctx.record('no-row-highlighted', await tree.locator('.tree-node.drop-target').count() === 0);
        await drag('appsettings.json', 'Dependencies');
        events = await L.takeDragEvents(tree);
        ctx.record('file-on-dependencies-stays', web(ctx, 'appsettings.json'));
        ctx.record('dependencies-not-allowed', json(L.effectsOver(events, 'Dependencies')) === '["none"]', json(L.effectsOver(events, 'Dependencies')));
        let ownSubfolderHighlighted;
        await drag('Pages', 'Shared', { atTarget: async () => { ownSubfolderHighlighted = await row('Shared').evaluate(e => e.classList.contains('drop-target')); } });
        events = await L.takeDragEvents(tree);
        ctx.note(`the drag started on ${json(events.started)}; selected after it: ${json(await selectedRows(tree))}`);
        ctx.record('folder-on-own-subfolder-stays', web(ctx, 'Pages/Shared') && !web(ctx, 'Pages/Shared/Pages'), String(web(ctx, 'Pages/Shared/Pages')));
        ctx.record('own-subfolder-not-allowed', json(L.effectsOver(events, 'Shared')) === '["none"]' && ownSubfolderHighlighted === false, `${json(L.effectsOver(events, 'Shared'))} highlighted ${ownSubfolderHighlighted}`);

        // Hovering a collapsed folder while dragging opens it (0.7 s); then dropped on the file's own folder row (Shop.Web): it stays
        ctx.record('properties-collapsed', await row('launchSettings.json').count() === 0);
        const centre = async name => { await row(name).scrollIntoViewIfNeeded(); const b = await row(name).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
        const p = await L.startRowDrag(win, row('appsettings.json'), row('Properties'));
        await win.mouse.move(p.x, p.y - 3, { steps: 12 });
        await win.mouse.move(p.x, p.y, { steps: 4 });
        ctx.record('hover-opens-collapsed', await ctx.waitFor(async () => await row('launchSettings.json').count() > 0, 10, 200));
        const w = await centre('Shop.Web');
        await win.mouse.move(w.x, w.y, { steps: 8 });
        await win.mouse.up();
        await L.settle(win, tree, 1500);

        // A selection moves together: a.txt alone first (a click), then Ctrl+click b and c, drag b
        const selected = () => selectedRows(tree);
        ctx.note(`selected before the click on a.txt: ${json(await selected())}`);
        const alone = await ctx.waitFor(async () => {
            if (json(await selected()) !== '["a.txt"]') await row('a.txt').click();
            return json(await selected()) === '["a.txt"]';
        }, 10, 700);
        if (!alone) throw new Error(`a click on a.txt did not select it alone: ${json(await selected())}`);
        await win.keyboard.down('ControlOrMeta');
        await row('b.txt').click();
        await row('c.txt').click();
        await win.keyboard.up('ControlOrMeta');
        ctx.record('ctrl-click-adds-b-and-c', await ctx.waitFor(async () => json(await selected()) === '["a.txt","b.txt","c.txt"]', 10, 200), json(await selected()));
        await L.takeDragEvents(tree);
        let targetHighlighted;
        await drag('b.txt', 'Target', { atTarget: async () => { targetHighlighted = await row('Target').evaluate(e => e.classList.contains('drop-target')); } });
        events = await L.takeDragEvents(tree);
        ctx.record('folder-takes-them-move-highlighted', json(L.effectsOver(events, 'Target')) === '["move"]' && targetHighlighted === true, `${json(L.effectsOver(events, 'Target'))} highlighted ${targetHighlighted}`);
        const places = () => ['a', 'b', 'c'].map(n => `${n}: ${web(ctx, `Target/${n}.txt`) && !web(ctx, `Docs/${n}.txt`) ? 'Target' : web(ctx, `Docs/${n}.txt`) ? 'Docs' : '-'}`);
        ctx.record('three-moved-into-target', await ctx.waitFor(() => places().every(place => place.endsWith('Target')), 15, 300), json(places()));
        ctx.record('fourth-stayed', web(ctx, 'Docs/d.txt'));
    },
    expect: recorded(['dependencies-cannot-be-dragged', 'file-on-solution-folder-stays', 'solution-folder-not-allowed', 'no-row-highlighted',
        'file-on-dependencies-stays', 'dependencies-not-allowed', 'folder-on-own-subfolder-stays', 'own-subfolder-not-allowed', 'properties-collapsed',
        'hover-opens-collapsed', 'ctrl-click-adds-b-and-c', 'folder-takes-them-move-highlighted', 'three-moved-into-target', 'fourth-stayed']),
};

const unselectedAndRename = {
    id: `${ID}.3`, title: 'An unselected row moves alone; while renaming (F2) the mouse selects text instead of dragging the row', budget: 180, detour: true,
    tour: {
        do: 'Select a.txt, drag d.txt onto **wwwroot**; select b.txt, **F2**, click into the name and drag the mouse across it; **Escape**.',
        expect: 'Only d.txt moves; the drag selects text in the name box, no row is dragged; b.txt stays as it was.',
        doc: `${DOC}#drag-and-drop`,
    },
    run: async ctx => {
        const { win, L } = ctx;
        const tree = await start(ctx);
        await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Docs']);
        await L.settle(win, tree, 1000);
        await L.recordDragEvents(tree);
        const row = rowOf(tree);
        await row('a.txt').click();
        await ctx.waitFor(async () => json(await selectedRows(tree)) === '["a.txt"]', 5, 200);
        await L.dragRow(win, row('d.txt'), row('wwwroot'));
        ctx.record('unselected-row-moves-alone', await ctx.waitFor(() => web(ctx, 'wwwroot/d.txt') && web(ctx, 'Docs/a.txt') && !web(ctx, 'wwwroot/a.txt'), 15, 300));

        await row('b.txt').click();
        await ctx.waitFor(async () => (await selectedRows(tree)).includes('b.txt'), 5, 200);
        await win.keyboard.press('F2');
        const input = tree.locator('input.rename-input');
        await input.waitFor({ timeout: 8000 });
        await L.takeDragEvents(tree);
        const box = await input.boundingBox();
        const y = box.y + box.height / 2;
        await win.mouse.click(box.x + box.width - 4, y);
        const caret = () => input.evaluate(e => [e.selectionStart, e.selectionEnd], undefined, { timeout: 1000 }).catch(() => [0, 1]);
        ctx.record('click-put-caret-in-input', await ctx.waitFor(async () => { const c = await caret(); return c[0] === c[1]; }, 10, 200), json(await caret()));
        await win.mouse.move(box.x + box.width - 4, y);
        await win.mouse.down();
        await win.mouse.move(box.x + 3, y, { steps: 10 });
        await win.mouse.up();
        const sel = () => input.evaluate(e => [e.selectionStart, e.selectionEnd, e.value], undefined, { timeout: 1000 }).catch(() => [0, 0, '']);
        ctx.record('mouse-drag-selected-text', await ctx.waitFor(async () => { const s = await sel(); return s[0] !== s[1] && s[0] === 0; }, 10, 200), json(await sel()));
        const events = await L.takeDragEvents(tree);
        ctx.record('started-no-drag-of-the-row', events.starts === 0 && events.over.length === 0, json(events));
        ctx.record('input-still-open', await input.isVisible());
        await win.keyboard.press('Escape');
        await win.waitForTimeout(800); // deliberate: the file must NOT move or change, nothing to wait for
        ctx.record('escape-leaves-the-file', web(ctx, 'Docs/b.txt') && await row('b.txt').count() === 1);
    },
    expect: recorded(['unselected-row-moves-alone', 'click-put-caret-in-input', 'mouse-drag-selected-text', 'started-no-drag-of-the-row', 'input-still-open', 'escape-leaves-the-file']),
};

const highlight = {
    id: `${ID}.4`, title: 'The drop target\'s highlight is list.dropBackground and stands out, in Default Dark Modern and Default Light Modern', budget: 150, detour: true,
    tour: {
        do: 'In **Default Dark Modern**, then **Default Light Modern**: drag a.txt and hold it over **Pages**; drop it back on **Docs**.',
        expect: 'Pages is highlighted with the list\'s drop background, unlike a plain row, with a contrast of at least 1.1:1 against the view.',
        doc: `${DOC}#drag-and-drop`,
    },
    run: async ctx => {
        const { win, L } = ctx;
        for (const theme of ['Default Dark Modern', 'Default Light Modern']) {
            const applied = await setTheme(ctx, theme);
            if (!applied.ok) ctx.note(`${theme}: the workbench class is ${applied.cls}`);
            const tree = await start(ctx);
            await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Docs']);
            await L.settle(win, tree, 1000);
            const row = rowOf(tree);
            const centre = async locator => { const b = await locator.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
            const from = await centre(row('a.txt'));
            await win.mouse.move(from.x, from.y, { steps: 3 });
            await win.mouse.down();
            const to = await centre(row('Pages'));
            await win.mouse.move(to.x, to.y - 3, { steps: 12 });
            await win.mouse.move(to.x, to.y, { steps: 4 });
            await ctx.waitFor(() => tree.locator('.tree-node.drop-target').count().then(n => n > 0), 5, 100);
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
            const back = await centre(row('Docs'));
            await win.mouse.move(back.x, back.y, { steps: 8 });
            await win.mouse.up();
            await L.settle(win, tree, 1000);

            ctx.record('theme-pages-is-drop-target', seen.target === 'Pages', `${theme}: ${json(seen)}`);
            const target = rgba(seen.targetBg ?? '');
            const plain = rgba(seen.plainBg ?? '');
            const viewHex = seen.view.match(/^#([0-9a-f]{6})/i)?.[1];
            const view = viewHex ? [0, 2, 4].map(i => parseInt(viewHex.slice(i, i + 2), 16)) : rgba(seen.body)?.slice(0, 3);
            ctx.record('theme-background-is-drop-background', !!seen.drop && !!target && target[3] > 0, `${theme}: ${json(seen)}`);
            const shown = target && view ? over(target, view) : undefined;
            const plainShown = plain && view ? over(plain, view) : view;
            ctx.record('theme-differs-from-plain-row', !!shown && json(shown) !== json(plainShown), `${theme}: ${json(shown)} vs ${json(plainShown)}`);
            const ratio = shown && view ? contrast(shown, view) : 0;
            ctx.note(`${theme}: drop ${seen.drop} = rgb(${shown}) on the view ${seen.view || seen.body}: contrast ${ratio.toFixed(2)}:1`);
            ctx.record('theme-highlight-stands-out', ratio >= 1.1, `${theme}: ${ratio.toFixed(2)}`);
        }
    },
    expect: recorded(['theme-pages-is-drop-target', 'theme-background-is-drop-background', 'theme-differs-from-plain-row', 'theme-highlight-stands-out']),
};

// --- check-drag-opens-target.mjs (each part on the .slnx and on the .sln) ---------------------------------------------------------

/** The real mouse drag of check-drag-opens-target.mjs: drop after 0.3 s over the target, then `wait` ms for the tree */
async function dropOn(ctx, tree, from, to, { wait = 2500 } = {}) {
    const { win, L } = ctx;
    const row = rowOf(tree);
    const b = await L.startRowDrag(win, row(from), row(to));
    await win.mouse.move(b.x, b.y - 3, { steps: 12 });
    await win.mouse.move(b.x, b.y, { steps: 4 });
    await win.waitForTimeout(300); // deliberate: the hold over the target before the drop, as a user's
    await win.mouse.up();
    if (wait) await L.settle(win, tree, wait);
}
async function collapseRow(ctx, tree, name) {
    if (!await isOpenRow(tree, name)) return;
    await rowOf(tree)(name).click();
    await ctx.win.keyboard.press('ArrowLeft');
    await ctx.waitFor(async () => !await isOpenRow(tree, name), 5, 100);
}

const opensTargetFiles = (id, label) => ({
    id, title: `[${label}] A file dropped onto a collapsed folder opens it and is selected; collapsing the target right after the drop keeps it collapsed`, budget: 150, detour: true,
    tour: {
        do: `(${label}) Collapse **wwwroot** and drag appsettings.json onto it; collapse **Pages**, drag appsettings.Development.json onto it and collapse it at once.`,
        expect: 'wwwroot opens with the file selected; Pages stays collapsed.',
        doc: `${DOC}#drag-and-drop`,
    },
    run: async ctx => {
        const tree = await start(ctx);
        await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Web']);
        await ctx.L.settle(ctx.win, tree, 800);
        await collapseRow(ctx, tree, 'wwwroot');
        ctx.record('wwwroot-is-collapsed', await ctx.waitFor(async () => !await isOpenRow(tree, 'wwwroot'), 10, 200));
        await dropOn(ctx, tree, 'appsettings.json', 'wwwroot');
        ctx.record('file-dropped-opens-collapsed', await isOpenRow(tree, 'wwwroot'));
        ctx.record('file-selected-a-moment-later', await ctx.waitFor(async () => (await selectedRows(tree)).some(t => t.includes('appsettings.json')), 5, 250), json(await selectedRows(tree)));

        await collapseRow(ctx, tree, 'Pages');
        await dropOn(ctx, tree, 'appsettings.Development.json', 'Pages', { wait: 0 });
        await ctx.waitFor(() => isOpenRow(tree, 'Pages'), 4, 100);
        await rowOf(tree)('Pages').click();
        await ctx.win.keyboard.press('ArrowLeft');
        await ctx.win.waitForTimeout(3500); // deliberate: the target must NOT open again after the drop, nothing to wait for
        ctx.record('collapsing-target-keeps-collapsed', !await isOpenRow(tree, 'Pages'));
    },
    expect: recorded(['wwwroot-is-collapsed', 'file-dropped-opens-collapsed', 'file-selected-a-moment-later', 'collapsing-target-keeps-collapsed']),
});

const opensTargetProjects = (id, label) => ({
    id, title: `[${label}] A project, two projects and a solution folder dropped onto the collapsed tests open it and select what moved`, budget: 180, detour: true,
    tour: {
        do: `(${label}) Drag **Shop.Worker** onto the collapsed **tests**; collapse it, Ctrl+click **Shop.Generators** and **Shop.Web** and drag them onto it; collapse it, drag **src** onto it.`,
        expect: 'Each time tests opens and the moved nodes are selected.',
        doc: `${DOC}#drag-and-drop`,
    },
    run: async ctx => {
        const { win, L } = ctx;
        const tree = await start(ctx);
        await L.expandPath(win, tree, ['Contoso', 'src']);
        await L.settle(win, tree, 800);
        const row = rowOf(tree);
        ctx.record('tests-starts-collapsed', await ctx.waitFor(async () => !await isOpenRow(tree, 'tests'), 10, 200));
        await dropOn(ctx, tree, 'Shop.Worker', 'tests');
        ctx.record('project-dropped-opens-collapsed', await isOpenRow(tree, 'tests') && await row('Shop.Worker').count() > 0);
        ctx.record('moved-project-selected', json(await selectedRows(tree)) === json(['Shop.Worker']), json(await selectedRows(tree)));

        await collapseRow(ctx, tree, 'tests');
        await L.settle(win, tree, 2500);
        await row('Shop.Generators').click();
        await ctx.waitFor(async () => json(await selectedRows(tree)) === '["Shop.Generators"]', 5, 200);
        // the old check's fresh window had every project closed; here one can be open from an earlier step (its files would shift the
        // rows under the next click): closed by the keyboard, which keeps the selection
        if (await isOpenRow(tree, 'Shop.Generators')) { await win.keyboard.press('ArrowLeft'); await ctx.waitFor(async () => !await isOpenRow(tree, 'Shop.Generators'), 5, 200); }
        await L.settle(win, tree, 800);
        await win.keyboard.down('ControlOrMeta');
        await row('Shop.Web').click();
        await win.keyboard.up('ControlOrMeta');
        await ctx.waitFor(async () => (await selectedRows(tree)).length === 2, 5, 200);
        await L.settle(win, tree, 800);
        await dropOn(ctx, tree, 'Shop.Web', 'tests');
        const both = async () => { const two = await selectedRows(tree); return await isOpenRow(tree, 'tests') && two.includes('Shop.Generators') && two.includes('Shop.Web'); };
        ctx.record('two-projects-open-and-selected', await ctx.waitFor(both, 20, 300), json(await selectedRows(tree)));

        await collapseRow(ctx, tree, 'tests');
        await dropOn(ctx, tree, 'src', 'tests');
        const folder = await selectedRows(tree);
        ctx.record('solution-folder-opens-and-selected', await isOpenRow(tree, 'tests') && folder.length === 1 && folder[0] === 'src', json(folder));
    },
    expect: recorded(['tests-starts-collapsed', 'project-dropped-opens-collapsed', 'moved-project-selected', 'two-projects-open-and-selected', 'solution-folder-opens-and-selected']),
});

const NESTED = `<Solution>
  <Folder Name="/A/">
    <Project Path="src/Shop.Core/Shop.Core.csproj" />
  </Folder>
  <Folder Name="/A/B/">
    <Project Path="src/Shop.Web/Shop.Web.csproj" />
  </Folder>
  <Folder Name="/A/B/C/">
    <File Path="README.md" />
  </Folder>
  <Folder Name="/Z/">
    <Project Path="src/Shop.Worker/Shop.Worker.csproj" />
  </Folder>
</Solution>
`;

const openFolderStaysOpen = {
    id: `${ID}.7`, title: 'In a .slnx without Ids, an open solution folder with open subfolders dragged into another stays open', budget: 150, detour: true,
    tour: {
        do: 'Contoso.slnx with the folders A, A/B, A/B/C and Z (no Ids); open A, B and C; drag **A** onto **Z**.',
        expect: 'Z opens; A, B and C stay open and README.md below C shows.',
        doc: `${DOC}#drag-and-drop`,
    },
    run: async ctx => {
        const { win, L } = ctx;
        await start(ctx);
        writeFileSync(ctx.at('Contoso.slnx'), NESTED);
        const tree = await ctx.tree();
        if (!await ctx.waitFor(async () => await rowOf(tree)('A').count() > 0 && await rowOf(tree)('Z').count() > 0, 60, 500)) throw new Error(`the tree did not take the new Contoso.slnx: ${json(await L.rows(tree).then(r => r.map(x => x.name)).catch(() => []))}`);
        await L.expandPath(win, tree, ['Contoso', 'A', 'B', 'C']);
        await L.settle(win, tree, 800);
        ctx.record('a-b-c-open', await ctx.waitFor(async () => await isOpenRow(tree, 'A') && await isOpenRow(tree, 'B') && await isOpenRow(tree, 'C'), 15, 300));
        await dropOn(ctx, tree, 'A', 'Z');
        ctx.record('a-moved-into-z', await isOpenRow(tree, 'Z'));
        ctx.record('a-stays-open', await isOpenRow(tree, 'A'));
        ctx.record('b-and-c-stay-open', await isOpenRow(tree, 'B') && await isOpenRow(tree, 'C'));
        ctx.record('readme-below-c-shows', await rowOf(tree)('README.md').count() > 0);
    },
    expect: recorded(['a-b-c-open', 'a-moved-into-z', 'a-stays-open', 'b-and-c-stay-open', 'readme-below-c-shows']),
};

// --- check-drag-drop-solution-nodes.mjs -------------------------------------------------------------------------------------------

const solutionNodesSlnx = {
    id: `${ID}.8`, title: '[.slnx] A project and a solution item dragged to other solution folders; only the moved lines change; dotnet build still works', budget: 720, detour: true,
    tour: {
        do: 'Drag **Shop.Worker** onto **tests** and **README.md** (Solution Items) onto **src**; run `dotnet build Contoso.slnx`.',
        expect: 'Contoso.slnx has Shop.Worker under /tests/ and README.md under /src/, its other lines as they were; the build succeeds.',
        doc: `${DOC}#drag-and-drop`,
    },
    run: async ctx => {
        const { win, L } = ctx;
        const before = read(ctx, 'Contoso.slnx');
        const tree = await start(ctx);
        await L.expandPath(win, tree, ['Contoso', 'Solution Items', 'src', 'tests']);
        await L.settle(win, tree, 1000);
        const row = rowOf(tree);
        const drag = (from, to) => L.dragRow(win, row(from), row(to), { settleMs: 2500 });
        await drag('Shop.Worker', 'tests');
        const movedWorker = t => /<Folder Name="\/tests\/">[\s\S]*Shop\.Worker\.csproj[\s\S]*<\/Folder>/.test(t) && !/<Folder Name="\/src\/">[\s\S]*?Shop\.Worker[\s\S]*?<\/Folder>\s*<Folder Name="\/tests\/">/.test(t);
        const { text: after1 } = await ctx.file('Contoso.slnx', movedWorker, 15);
        ctx.record('worker-in-tests', movedWorker(after1 ?? ''), after1);
        const sorted = t => (t ?? '').split('\n').sort().join('\n');
        ctx.record('file-keeps-its-lines', sorted(after1) === sorted(before));
        await drag('README.md', 'src');
        const movedReadme = t => /<Folder Name="\/src\/">[\s\S]*README\.md[\s\S]*<\/Folder>/.test(t) && !/<Folder Name="\/Solution Items\/">[\s\S]*README\.md/.test(t);
        const { text: after2 } = await ctx.file('Contoso.slnx', movedReadme, 15);
        ctx.record('readme-in-src', movedReadme(after2 ?? ''), after2);
        const build = await runIn(ctx, 'dotnet', ['build', 'Contoso.slnx', '-nologo', '-v:q'], { seconds: 600 });
        ctx.record('dotnet-build-still-works', build.code === 0, `exit ${build.code}: ${build.out.split('\n').filter(l => /error/i.test(l)).slice(0, 5).join(' | ')}`);
    },
    expect: recorded(['worker-in-tests', 'file-keeps-its-lines', 'readme-in-src', 'dotnet-build-still-works']),
};

/** The .sln of check-drag-drop-solution-nodes.mjs: Solution Items (README.md), src (the Shop projects and an empty docs), tests, docs */
function writeNodesSln(ctx) {
    ctx.L.writeSln(ctx.ws, 'Contoso.sln', {
        'Solution Items': [],
        src: ['src/Shop.Core/Shop.Core.csproj', 'src/Shop.Generators/Shop.Generators.csproj', 'src/Shop.Web/Shop.Web.csproj', 'src/Shop.Worker/Shop.Worker.csproj'],
        tests: ['tests/Shop.Core.Tests/Shop.Core.Tests.csproj', 'tests/Shop.Core.NUnitTests/Shop.Core.NUnitTests.csproj', 'tests/Shop.Core.XUnit2Tests/Shop.Core.XUnit2Tests.csproj'],
        docs: [],
    });
    const path = ctx.at('Contoso.sln');
    const text = readFileSync(path, 'utf8')
        .replace(`${folderLine('Solution Items', NODES.items)}\r\nEndProject`, `${folderLine('Solution Items', NODES.items)}\r\n\tProjectSection(SolutionItems) = preProject\r\n\t\tREADME.md = README.md\r\n\tEndProjectSection\r\nEndProject`)
        .replace('\r\nGlobal\r\n', `\r\n${folderLine('docs', NODES.innerDocs)}\r\nEndProject\r\nGlobal\r\n`)
        .replace('\tGlobalSection(NestedProjects) = preSolution\r\n', `\tGlobalSection(NestedProjects) = preSolution\r\n\t\t${NODES.innerDocs} = ${NODES.src}\r\n`);
    writeFileSync(path, text);
    return text;
}
const guid = n => `{${n.toString(16).padStart(8, '0').toUpperCase()}-0000-4000-8000-000000000000}`;
const NODES = { items: guid(1), src: guid(2), coreTests: guid(8), tests: guid(7), nunit: guid(9), docs: guid(11), innerDocs: guid(12) };
const folderLine = (name, g) => `Project("{2150E333-8FDC-42A3-9474-1A3956D46DE8}") = "${name}", "${name}", "${g}"`;
/** The lines outside NestedProjects and the SolutionItems blocks, as they are (with their CR) */
function outside(t) {
    const kept = [];
    let skip;
    for (const line of t.split('\n')) {
        if (!skip && /GlobalSection\(NestedProjects\)/.test(line)) skip = /EndGlobalSection/;
        else if (!skip && /ProjectSection\(SolutionItems\)/.test(line)) skip = /EndProjectSection/;
        else if (skip && skip.test(line)) skip = undefined;
        else if (!skip) kept.push(line);
    }
    return kept;
}
const parentOf = (t, child) => t.match(new RegExp(`^\\s*${child.replace(/[{}]/g, '\\$&')} = (\\{[^}]+\\})`, 'mi'))?.[1];
function itemsOf(t, g) {
    const lines = t.split(/\r?\n/);
    const block = lines.slice(lines.findIndex(l => l.includes(`"${g}"`)));
    const end = block.indexOf('EndProject');
    return block.slice(1, end).filter(l => /^\t\t/.test(l)).map(l => l.trim());
}

const solutionNodesSln = {
    id: `${ID}.16`, title: '[.sln] A taken folder name is refused; a project, a solution folder and a solution item move; only NestedProjects and SolutionItems change', budget: 300, detour: true,
    tour: {
        do: 'Contoso.sln with Solution Items (README.md), src (with an empty docs), tests and docs: drag **docs** onto **src**; **Shop.Core.Tests** onto **docs**; **tests** onto **docs** and back onto **Contoso**; **README.md** onto **tests**.',
        expect: 'The first is refused with a message, the file byte-identical; the others move, only the NestedProjects and SolutionItems lines change (CRLF kept).',
        doc: `${DOC}#drag-and-drop`,
    },
    run: async ctx => {
        const { win, L } = ctx;
        await start(ctx);
        const before = writeNodesSln(ctx);
        const sln = () => readFileSync(ctx.at('Contoso.sln'), 'utf8');
        const tree = await ctx.tree();
        if (!await ctx.waitFor(async () => await rowOf(tree)('docs').count() > 0 && await rowOf(tree)('Solution Items').count() > 0, 60, 500)) throw new Error(`the tree did not take the new Contoso.sln: ${json(await L.rows(tree).then(r => r.map(x => x.name)).catch(() => []))}`);
        await collapseAll(ctx, tree);
        // src stays collapsed: its inner docs would share the name with the root's
        await L.expandPath(win, tree, ['Contoso', 'Solution Items', 'tests']);
        await L.settle(win, tree, 1000);
        const row = rowOf(tree);
        const drag = (from, to) => L.dragRow(win, row(from), row(to), { settleMs: 2500 });
        const collapseSrc = async () => { if ((await L.rowsNamed(tree, 'docs')).length > 1) await collapseRow(ctx, tree, 'src'); };
        const sameOutside = t => { const a = outside(before), b = outside(t); return a.length === b.length && a.every((l, i) => l === b[i]); };

        await drag('docs', 'src');
        const taken = await L.waitForToast(win, /already contains "docs"/, 10);
        ctx.record('taken-name-refused', !!taken, json(await win.locator('.notification-toast').allInnerTexts()));
        ctx.record('sln-byte-identical', sln() === before);
        await L.clearToasts(win);
        await collapseSrc();

        await drag('Shop.Core.Tests', 'docs');
        ctx.record('core-tests-in-docs', await ctx.waitFor(() => parentOf(sln(), NODES.coreTests) === NODES.docs, 10, 250), sln());
        await collapseSrc();
        await drag('tests', 'docs');
        ctx.record('tests-in-docs', await ctx.waitFor(() => parentOf(sln(), NODES.tests) === NODES.docs, 10, 250), sln());
        await collapseSrc();
        await drag('tests', 'Contoso');
        ctx.record('back-at-the-root', await ctx.waitFor(() => parentOf(sln(), NODES.tests) === undefined && parentOf(sln(), NODES.nunit) === NODES.tests, 10, 250), sln());
        await collapseSrc();
        await drag('README.md', 'tests');
        const moved = t => itemsOf(t, NODES.tests).includes('README.md = README.md') && !itemsOf(t, NODES.items).includes('README.md = README.md');
        await ctx.waitFor(() => moved(sln()), 10, 250);
        const after = sln();
        ctx.record('readme-item-of-tests', moved(after), after);
        ctx.record('only-nested-and-items-changed', sameOutside(after), json(outside(after).filter((l, i) => l !== outside(before)[i]).slice(0, 5)));
        ctx.record('inner-docs-still-in-src', parentOf(after, NODES.innerDocs) === NODES.src);
    },
    expect: recorded(['taken-name-refused', 'sln-byte-identical', 'core-tests-in-docs', 'tests-in-docs', 'back-at-the-root', 'readme-item-of-tests', 'only-nested-and-items-changed', 'inner-docs-still-in-src']),
};

// --- check-project-rename.mjs (each format) --------------------------------------------------------------------------------------

const REFERENCING = ['src/Shop.Web/Shop.Web.csproj', 'src/Shop.Worker/Shop.Worker.csproj', 'tests/Shop.Core.Tests/Shop.Core.Tests.csproj',
    'tests/Shop.Core.NUnitTests/Shop.Core.NUnitTests.csproj', 'tests/Shop.Core.XUnit2Tests/Shop.Core.XUnit2Tests.csproj'];
/** The texts of the solution file and every project file, to compare before and after */
const snapshot = (ctx, format) => Object.fromEntries([`Contoso.${format}`, 'src/Shop.Core/Shop.Core.csproj', 'src/Shop.Core/Shop.Domain.csproj',
    'src/Shop.Core/Shop.Model.csproj', 'src/Shop.Worker/Shop.Service.csproj', ...REFERENCING].map(relative => [relative, read(ctx, relative)]));
const changedSince = (ctx, format, before) => { const after = snapshot(ctx, format); return Object.keys(before).filter(key => before[key] !== after[key]); };
const shows = (tree, name) => rowOf(tree)(name).count().then(n => n > 0);

const rename = (id, format) => ({
    id, title: `[${format}] Rename Shop.Core to Shop.Domain: file, solution and references follow; with a read-only file it is all or nothing`, budget: 300, detour: true,
    tour: {
        do: `(.${format}) Rename **Shop.Core** to Shop.Domain; make Contoso.${format} read-only and rename **Shop.Worker**; make Shop.Core.XUnit2Tests.csproj read-only and rename **Shop.Domain**.`,
        expect: 'The first rename updates the file, the solution, the five references and the tree; the other two show "Error renaming" and change nothing on disk.',
        doc: `${DOC}#rename`,
    },
    run: async ctx => {
        const { win, L } = ctx;
        const solution = ctx.at(`Contoso.${format}`);
        const tree = await start(ctx);
        await L.expandPath(win, tree, ['Contoso', 'src']);
        await L.settle(win, tree, 1000);

        await L.renameRow(win, tree, 'Shop.Core', 'Shop.Domain');
        const renamed = 'src/Shop.Core/Shop.Domain.csproj';
        ctx.record('core-is-now-domain', await ctx.waitFor(() => existsSync(ctx.at(renamed)), 15, 250) && !existsSync(ctx.at('src/Shop.Core/Shop.Core.csproj')));
        const { ok: named, text } = await ctx.file(`Contoso.${format}`, t => /src[\\/]Shop\.Core[\\/]Shop\.Domain\.csproj/.test(t), 15);
        ctx.record('solution-names-it', named, (text ?? '').slice(0, 800));
        const stale = () => REFERENCING.filter(relative => !/Shop\.Core\\Shop\.Domain\.csproj/.test(read(ctx, relative) ?? ''));
        ctx.record('five-references-follow', await ctx.waitFor(() => stale().length === 0, 10, 250), json(stale()));
        ctx.record('tree-shows-domain', await ctx.waitFor(() => shows(tree, 'Shop.Domain'), 15, 250) && !await shows(tree, 'Shop.Core'));
        const list = await runIn(ctx, 'dotnet', ['sln', solution, 'list'], { seconds: 120 });
        ctx.record('dotnet-sln-list-names-domain', /Shop\.Domain\.csproj/.test(list.out), list.out);

        // the solution file read-only
        await L.clearToasts(win);
        let before = snapshot(ctx, format);
        chmodSync(solution, 0o444);
        try {
            await L.renameRow(win, tree, 'Shop.Worker', 'Shop.Service');
            ctx.record('error-says-rename-failed', !!await L.waitForToast(win, /Error renaming/, 15));
            ctx.record('nothing-changed-on-disk', await ctx.waitFor(() => changedSince(ctx, format, before).length === 0, 10, 250), json(changedSince(ctx, format, before)));
            ctx.record('tree-still-shows-worker', await ctx.waitFor(() => shows(tree, 'Shop.Worker'), 15, 250) && !await shows(tree, 'Shop.Service'));
        } finally {
            chmodSync(solution, 0o644);
        }

        // a referencing project read-only (the tests come after Shop.Web and Shop.Worker: theirs are written first and must be put back)
        await L.clearToasts(win);
        const locked = ctx.at('tests/Shop.Core.XUnit2Tests/Shop.Core.XUnit2Tests.csproj');
        before = snapshot(ctx, format);
        chmodSync(locked, 0o444);
        try {
            await L.renameRow(win, tree, 'Shop.Domain', 'Shop.Model');
            ctx.record('error-says-rename-failed-2', !!await L.waitForToast(win, /Error renaming/, 15));
            ctx.record('everything-put-back', await ctx.waitFor(() => changedSince(ctx, format, before).length === 0, 10, 250), json(changedSince(ctx, format, before)));
            ctx.record('tree-still-shows-domain', await ctx.waitFor(() => shows(tree, 'Shop.Domain'), 15, 250) && !await shows(tree, 'Shop.Model'));
        } finally {
            chmodSync(locked, 0o644);
        }
    },
    expect: recorded(['core-is-now-domain', 'solution-names-it', 'five-references-follow', 'tree-shows-domain', 'dotnet-sln-list-names-domain',
        'error-says-rename-failed', 'nothing-changed-on-disk', 'tree-still-shows-worker', 'error-says-rename-failed-2', 'everything-put-back', 'tree-still-shows-domain']),
});

/** Windows: the solution file held open without sharing by another program (PowerShell) */
const renameLocked = (id, format) => ({
    id, title: `[${format}] Windows: the solution file locked by another program: the rename fails and changes nothing; once free it goes through`, budget: 240, detour: true,
    only: ['windows'],
    tour: {
        do: `(.${format}, Windows) Hold Contoso.${format} open without sharing in another program; rename **Shop.Worker** to Shop.Service; close the program; rename again.`,
        expect: 'While locked: "Error renaming", nothing changed; once free the rename goes through.',
        doc: `${DOC}#rename`,
    },
    run: async ctx => {
        const { win, L } = ctx;
        const solution = ctx.at(`Contoso.${format}`);
        const tree = await start(ctx);
        await L.expandPath(win, tree, ['Contoso', 'src']);
        await L.settle(win, tree, 1000);
        await L.clearToasts(win);
        const before = snapshot(ctx, format);
        // PowerShell opens the file without sharing (FileShare.None) until it is killed; the first PowerShell of a fresh runner can take long
        const script = `$ErrorActionPreference = 'Stop'; $f = [IO.File]::Open('${solution.replace(/'/g, "''")}', 'Open', 'ReadWrite', 'None'); Write-Output locked; Start-Sleep -Seconds 300; $f.Close()`;
        const holder = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script]);
        let holderErrors = '';
        holder.stderr.on('data', d => { holderErrors += String(d); });
        const locked = await new Promise(resolve => { holder.stdout.on('data', d => { if (/locked/.test(String(d))) resolve(true); }); holder.on('exit', () => resolve(false)); setTimeout(() => resolve(false), 90000); });
        ctx.record('solution-file-is-locked', locked, holderErrors.trim().slice(0, 400));
        if (!locked) { holder.kill(); return; }
        try {
            await L.renameRow(win, tree, 'Shop.Worker', 'Shop.Service');
            ctx.record('locked-error-says-rename-failed', !!await L.waitForToast(win, /Error renaming/, 15));
            await win.waitForTimeout(1500); // deliberate: the rename's attempts end while the file is still locked (no state to wait for)
        } finally {
            holder.kill();
        }
        ctx.record('locked-nothing-changed-on-disk', await ctx.waitFor(() => changedSince(ctx, format, before).length === 0, 10, 250), json(changedSince(ctx, format, before)));
        await L.clearToasts(win);
        await L.renameRow(win, tree, 'Shop.Worker', 'Shop.Service');
        ctx.record('free-again-rename-goes-through', await ctx.waitFor(() => existsSync(ctx.at('src/Shop.Worker/Shop.Service.csproj')) && /Shop\.Service\.csproj/.test(read(ctx, `Contoso.${format}`) ?? ''), 15, 250));
    },
    expect: recorded(['solution-file-is-locked', 'locked-error-says-rename-failed', 'locked-nothing-changed-on-disk', 'free-again-rename-goes-through']),
});

// --- check-solution-filter-paths.mjs (each format) ----------------------------------------------------------------------------------

/** The temporary build filter of the extension (UnloadedProjects.filterPath: <temp>/shinobi-dotnet-<user>/slnf/<hash>/<solution>.slnf) newer than `since` */
function buildFilter(since) {
    const root = join(tmpdir(), `shinobi-dotnet-${userInfo().username}`, 'slnf');
    if (!existsSync(root)) return undefined;
    return readdirSync(root).map(dir => join(root, dir, 'Contoso.slnf')).filter(file => existsSync(file) && statSync(file).mtimeMs >= since)
        .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0];
}

const filters = (id, format) => ({
    id, title: `[${format}] Solution filters with backslashes: one opens, follows a change outside, a build with a project unloaded and Save As Solution Filter... write filters MSBuild accepts`, budget: 600, detour: true,
    tour: {
        do: `(.${format}) Write Shop.slnf (Shop.Web, Shop.Core with backslashes) and open it with **.NET: Open Solution...**; add Shop.Worker to it outside; unload Shop.Worker and **Build** the solution; **Save As Solution Filter...** Web.slnf.`,
        expect: '"Shop (2 of 9 projects)", then 3 of 9; the build filter and Web.slnf name their projects with backslashes and `dotnet restore` accepts them (no MSB5028).',
        doc: 'docs/solution-explorer.md#solution-filters',
    },
    run: async ctx => {
        const { win, L } = ctx;
        const solution = `Contoso.${format}`;
        const total = 9;
        const filter = projects => JSON.stringify({ solution: { path: solution, projects } }, null, 2) + '\n';
        const tree = await start(ctx);
        writeFileSync(ctx.at('Shop.slnf'), filter(['src\\Shop.Web\\Shop.Web.csproj', 'src\\Shop.Core\\Shop.Core.csproj']));
        const solutionText = async () => (await L.rowByName(tree, 'Contoso').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        try {
            await L.runCommand(win, '.NET: Open Solution...');
            await L.pickQuick(win, /^Shop\.slnf/, 30);
            ctx.record('shop-slnf-opens-2-of-9', await ctx.waitFor(async () => (await solutionText()).includes(`Shop (2 of ${total} projects)`), 30, 250), await solutionText());

            writeFileSync(ctx.at('Shop.slnf'), filter(['src\\Shop.Web\\Shop.Web.csproj', 'src\\Shop.Core\\Shop.Core.csproj', 'src\\Shop.Worker\\Shop.Worker.csproj']));
            ctx.record('worker-added-outside-3-of-9', await ctx.waitFor(async () => (await solutionText()).includes(`Shop (3 of ${total} projects)`), 30, 250), await solutionText());

            await L.expandPath(win, tree, ['Contoso', 'src']);
            await L.settle(win, tree, 1000);
            await L.contextMenu(win, tree, 'Shop.Worker', ['Unload Project']);
            ctx.record('worker-unloaded', await ctx.waitFor(async () => (await solutionText()).includes(`Shop (2 of ${total} projects)`), 15, 250), await solutionText());
            const since = Date.now() - 1000;
            await L.contextMenu(win, tree, 'Contoso', ['Build']);
            let file;
            await ctx.waitFor(() => !!(file = buildFilter(since)), 30, 250);
            ctx.record('build-wrote-temporary-filter', !!file, join(tmpdir(), `shinobi-dotnet-${userInfo().username}`, 'slnf'));
            if (file) {
                const { text = '' } = await ctx.L.waitForFileContent(file, t => /Shop\.Web\.csproj/.test(t), { seconds: 30 });
                ctx.note(`build filter ${text.replace(/\s+/g, ' ')}`);
                ctx.record('build-filter-backslashes', /"src\\\\Shop\.Web\\\\Shop\.Web\.csproj"/.test(text), text);
                ctx.record('build-filter-lists-web-core-not-worker', /Shop\.Web\.csproj/.test(text) && /Shop\.Core\.csproj/.test(text) && !/Shop\.Worker/.test(text), text);
                await win.waitForTimeout(5000); // deliberate: a head start for the build before the restore runs on the same filter; the check is on the restore's own result
                const restore = await runIn(ctx, 'dotnet', ['restore', file], { seconds: 300 });
                ctx.record('msbuild-accepts-build-filter', restore.code === 0 && !/MSB5028/.test(restore.out), restore.out.slice(-1500));
            } else {
                for (const slug of ['build-filter-backslashes', 'build-filter-lists-web-core-not-worker', 'msbuild-accepts-build-filter']) ctx.record(slug, false, 'no build filter');
            }

            await L.contextMenu(win, tree, 'Contoso', ['Save As Solution Filter...']);
            await L.answerFileDialog(win, ctx.at('Web.slnf'));
            const { ok: written, text: web = '' } = await ctx.file('Web.slnf', t => t.includes('projects') && /\}\s*$/.test(t), 30);
            ctx.record('web-slnf-written', written, ctx.at('Web.slnf'));
            ctx.note(`Web.slnf ${web.replace(/\s+/g, ' ')}`);
            ctx.record('web-slnf-backslashes', /"src\\\\Shop\.Web\\\\Shop\.Web\.csproj"/.test(web), web);
            const restore = written ? await runIn(ctx, 'dotnet', ['restore', 'Web.slnf'], { seconds: 300 }) : { code: -1, out: 'no Web.slnf' };
            ctx.record('msbuild-accepts-web-slnf', restore.code === 0 && !/MSB5028/.test(restore.out), restore.out.slice(-1500));
        } finally {
            // back to the plain solution with every project loaded (the reset deletes Shop.slnf; the next steps work on Contoso)
            await L.clearToasts(win).catch(() => {});
            if (await L.rowByName(tree, 'Shop.Worker (unloaded)').count().catch(() => 0) > 0) await L.contextMenu(win, tree, 'Shop.Worker (unloaded)', ['Reload Project']).catch(() => {});
            await L.runCommand(win, '.NET: Open Solution...').catch(() => {});
            await L.pickQuick(win, new RegExp(`^Contoso\\.${format}\\b`), 15).catch(() => {});
            await ctx.waitFor(async () => !/\(\d+ of \d+ projects\)/.test(await solutionText()), 30, 500);
        }
    },
    expect: recorded(['shop-slnf-opens-2-of-9', 'worker-added-outside-3-of-9', 'worker-unloaded', 'build-wrote-temporary-filter', 'build-filter-backslashes',
        'build-filter-lists-web-core-not-worker', 'msbuild-accepts-build-filter', 'web-slnf-written', 'web-slnf-backslashes', 'msbuild-accepts-web-slnf']),
});

// --- check-sln-grammar.mjs -----------------------------------------------------------------------------------------------------

/** The token spans of the lines the editor shows: text, class and computed colour, with the editor's own foreground */
const tokens = win => win.locator('.editor-group-container.active .monaco-editor .view-lines').first().evaluate(lines => ({
    foreground: getComputedStyle(lines).color,
    spans: [...lines.querySelectorAll('.view-line > span > span')].map(span => ({ text: span.textContent.replace(/\u00a0/g, ' '), cls: span.className, color: getComputedStyle(span).color })),
}));
/** All token spans of the file: the top, then a page further each time to the end (the editor renders the visible lines only; with
 *  the chain's window the lines between the first and the last page, Global among them, were in neither) */
async function allTokens(ctx) {
    const { win } = ctx;
    await win.keyboard.press('Control+Home');
    await ctx.waitFor(async () => (await tokens(win)).spans.length > 0, 5, 100);
    const first = await tokens(win);
    const spans = [...first.spans];
    let last = json(first.spans);
    for (let page = 0; page < 20; page++) {
        await win.keyboard.press('PageDown');
        const moved = await ctx.waitFor(async () => json((await tokens(win)).spans) !== last, 2, 100);
        if (!moved) break;
        const now = await tokens(win);
        spans.push(...now.spans);
        last = json(now.spans);
    }
    await win.keyboard.press('Control+Home');
    return { foreground: first.foreground, spans };
}
const WORDS = {
    Global: span => span.text.trim() === 'Global',
    GlobalSection: span => span.text.trim() === 'GlobalSection',
    'a project GUID': span => /^\{[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}\}$/i.test(span.text.trim()),
    Debug: span => span.text.trim() === 'Debug',
    'Any CPU': span => span.text.trim() === 'Any CPU',
};
async function checkHighlighted(ctx, theme) {
    let found = { foreground: '', spans: [] };
    // the editor tokenizes the lines scrolled to a moment after it shows them (plain text first, mtk1): read again until every word
    // has its token class (or the time is up, and the records below say which one has none)
    await ctx.waitFor(async () => {
        found = await allTokens(ctx);
        return Object.values(WORDS).every(matches => { const span = found.spans.find(matches); return !!span && !/\bmtk1\b/.test(span.cls); });
    }, 20, 500);
    const { foreground, spans } = found;
    for (const [word, matches] of Object.entries(WORDS)) {
        const span = spans.find(matches);
        ctx.record('word-is-highlighted', !!span && !/\bmtk1\b/.test(span.cls) && span.color !== foreground, `${theme}: ${word}: ${json({ span, foreground })}`);
    }
    const colour = matches => spans.find(matches)?.color;
    ctx.record('guid-other-colour-than-global', !!colour(WORDS.Global) && colour(WORDS.Global) !== colour(WORDS['a project GUID']),
        `${theme}: ${json({ Global: colour(WORDS.Global), guid: colour(WORDS['a project GUID']) })}`);
}

const slnGrammar = {
    id: `${ID}.13`, title: 'Contoso.sln opened as text is a "Solution File", highlighted in Default Dark Modern and Default Light Modern', budget: 150, detour: true,
    tour: {
        do: 'Open **Contoso.sln** with Quick Open; switch from **Default Dark Modern** to **Default Light Modern**.',
        expect: 'The status bar says Solution File; Global, GlobalSection, a project GUID, Debug and Any CPU are coloured, the GUID unlike Global, in both themes.',
        doc: 'docs/solution-explorer.md',
    },
    run: async ctx => {
        const { win } = ctx;
        await fresh(ctx);
        const dark = await setTheme(ctx, 'Default Dark Modern');
        await quickOpen(ctx, 'Contoso.sln');
        await win.locator('.editor-group-container.active .monaco-editor .view-lines').first().click();
        const language = win.locator('#status\\.editor\\.mode');
        let text = '';
        await ctx.waitFor(async () => { text = (await language.innerText({ timeout: 1000 }).catch(() => '')).trim(); return text === 'Solution File'; }, 10, 500);
        ctx.record('status-bar-language-solution-file', text === 'Solution File', text);
        ctx.record('profile-starts-dark', dark.ok, dark.cls);
        await checkHighlighted(ctx, 'Default Dark Modern');
        const light = await setTheme(ctx, 'Default Light Modern');
        ctx.record('window-turned-light', light.ok, light.cls);
        await checkHighlighted(ctx, 'Default Light Modern');
    },
    expect: recorded(['status-bar-language-solution-file', 'profile-starts-dark', 'word-is-highlighted', 'guid-other-colour-than-global', 'window-turned-light']),
};

// --- the tour ------------------------------------------------------------------------------------------------------------------

/** Reads the workspace settings, applies `change`, writes them back */
function workspaceSettings(ctx, change) {
    const path = ctx.at('.vscode', 'settings.json');
    const settings = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8') || '{}') : {};
    change(settings);
    writeFileSync(path, JSON.stringify(settings, null, 2) + '\n');
}

export default {
    id: ID, title: 'Drag and drop, project rename and solution filters', from: 'contoso',
    leaves: 'Contoso (.slnx) with Shop.Web/Docs (a-d.txt) and Shop.Web/Target (keep.txt)',
    launch: { ownHome: true },
    steps: [
        dragFiles,
        refusals,
        unselectedAndRename,
        highlight,
        opensTargetFiles(`${ID}.5`, 'slnx'),
        opensTargetProjects(`${ID}.6`, 'slnx'),
        openFolderStaysOpen,
        solutionNodesSlnx,
        rename(`${ID}.9`, 'slnx'),
        renameLocked(`${ID}.10`, 'slnx'),
        filters(`${ID}.11`, 'slnx'),
        {
            id: `${ID}.12`, title: 'The workspace as a .sln (Contoso.sln instead of Contoso.slnx, no offer to convert it)', budget: 180,
            tour: { do: 'Replace Contoso.slnx with a Contoso.sln of the same projects (`shinobi.solution.offerSlnxConversion` off); **Developer: Reload Window**.', expect: 'The tree shows Contoso from the .sln.' },
            run: async ctx => {
                await fresh(ctx);
                await ctx.L.toSln(ctx.ws);
                workspaceSettings(ctx, s => { s['shinobi.solution.offerSlnxConversion'] = false; });
                await reloadWindow(ctx);
            },
            expect: [{
                id: `${ID}.12/sln-open`,
                check: async ctx => {
                    const tree = await ctx.tree();
                    return { ok: existsSync(ctx.at('Contoso.sln')) && !existsSync(ctx.at('Contoso.slnx')) && await firstRow(tree) === 'Contoso', detail: await firstRow(tree) };
                },
            }],
        },
        slnGrammar,
        opensTargetFiles(`${ID}.14`, 'sln'),
        opensTargetProjects(`${ID}.15`, 'sln'),
        solutionNodesSln,
        rename(`${ID}.17`, 'sln'),
        renameLocked(`${ID}.18`, 'sln'),
        filters(`${ID}.19`, 'sln'),
        {
            id: `${ID}.20`, title: 'Back to Contoso.slnx', budget: 180,
            tour: { do: 'Delete Contoso.sln, put Contoso.slnx back; **Developer: Reload Window**.', expect: 'The tree shows Contoso from the .slnx.' },
            run: async ctx => {
                await fresh(ctx);
                rmSync(ctx.at('Contoso.sln'), { force: true });
                writeFileSync(ctx.at('Contoso.slnx'), sampleText(ctx, 'Contoso.slnx'));
                workspaceSettings(ctx, s => { delete s['shinobi.solution.offerSlnxConversion']; });
                await reloadWindow(ctx);
            },
            expect: [{
                id: `${ID}.20/slnx-again`,
                check: async ctx => ({ ok: !existsSync(ctx.at('Contoso.sln')) && read(ctx, 'Contoso.slnx') === sampleText(ctx, 'Contoso.slnx') && await firstRow(await ctx.tree()) === 'Contoso', detail: (read(ctx, 'Contoso.slnx') ?? '').slice(0, 300) }),
            }],
        },
        // namespace-after-move.mjs and sync-namespaces.mjs without a C# extension (this side tour has none): their steps from side/namespaces.mjs
        ...withoutCSharpSteps([`${ID}.21`, `${ID}.22`]),
    ],
};
