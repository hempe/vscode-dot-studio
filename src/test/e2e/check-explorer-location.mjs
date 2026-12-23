// shinobi.solutionExplorer.location in the real VS Code (docs/settings.md, docs/solution-explorer.md "Moving the Solution Explorer"):
// - narrow side bar (#141): the sash dragged to the minimum, to about 260 px and back: the toolbar stays one line, the buttons that do not fit
//   are in the ... menu (and work from there), and come back when it is wider
// - explorer: the Solution Explorer is a section of VS Code's Explorer (under the files), its tree shows rows, Ctrl+Alt+L focuses it there
// - sidebar: back in its own activity bar container (also after the Explorer)
// - secondary-sidebar: in the secondary side bar (the auxiliary bar)
// - sidebar again: back from the secondary side bar
// - in each place Endpoints Explorer is a section of the same container, below the Solution Explorer; our own container is left empty
//   (no activity bar item) when both are elsewhere
// The setting is changed in the workspace's .vscode/settings.json while VS Code runs, as the Settings editor would.
// Where the view is: the webview's iframe is drawn over its pane (not inside the pane's DOM), so the check takes the part
// (side bar, secondary side bar, panel) under the iframe's center and that part's visible view container.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, rowByName, check, part, settle, expandPath } from './lib.mjs';
import { checkEventually } from './expect.mjs';

const ws = prepareWorkspace({});
const setLocation = location => writeFileSync(join(ws.folder, '.vscode/settings.json'), JSON.stringify({ 'shinobi.solutionExplorer.location': location }, null, 2));

/** The Solution Explorer's frame with rows, or undefined (the view is resolved again after each move: a new frame) */
async function treeFrame(win) {
    for (const frame of win.frames().filter(f => f.url().includes('fake.html'))) {
        if (await frame.locator('[data-vscode-context]').count().catch(() => 0) > 0) return frame;
    }
    return undefined;
}

/** { part, container } under the center of the frame's iframe: part is sidebar, auxiliarybar or panel; container the id of its visible view container */
async function whereIs(win, frame) {
    const box = await (await frame.frameElement()).boundingBox();
    if (!box) return { part: 'hidden', container: '' };
    return win.evaluate(({ x, y }) => {
        for (const name of ['sidebar', 'auxiliarybar', 'panel']) {
            const element = document.querySelector(`.part.${name}`);
            const r = element?.getBoundingClientRect();
            if (r && r.width > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
                const container = [...element.querySelectorAll('.content > .composite[id]')].find(c => c.offsetParent !== null);
                return { part: name, container: container?.id ?? '' };
            }
        }
        return { part: 'none', container: '' };
    }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
}

/** Ctrl+Alt+L (Focus Solution Explorer) until the tree's rows are visible where the setting put them */
async function showTree(win, wanted, seconds = 30) {
    let frame;
    let where;
    for (let i = 0; i < seconds * 2; i++) {
        if (i % 6 === 0) await win.keyboard.press('Control+Alt+L');
        await win.waitForTimeout(500);
        frame = await treeFrame(win);
        if (frame && await frame.locator('[data-vscode-context]').first().isVisible().catch(() => false)) {
            where = await whereIs(win, frame);
            if (where.container === wanted) break;
        }
    }
    return { frame, where };
}

/** VS Code's own Explorer has the Solution Explorer section (its pane header) */
const explorerHasSection = win => win.locator('[id="workbench.view.explorer"] .pane-header', { hasText: /Solution Explorer/i }).count();

/** The section headers of a view container, in their order */
const headers = (win, container) => win.locator(`[id="${container}"] .pane-header`).evaluateAll(all => all.map(header => header.textContent.trim()));

/** Endpoints Explorer is a section of `container`, below the Solution Explorer (it moves with it) */
async function checkEndpointsWith(win, container, label) {
    await checkEventually(`${label}: Endpoints Explorer is there too, below the Solution Explorer`, () => headers(win, container), found => {
        const solution = found.findIndex(h => /Solution Explorer/i.test(h));
        const endpoints = found.findIndex(h => /Endpoints Explorer/i.test(h));
        return solution >= 0 && endpoints > solution;
    }, { timeout: 10000 });
}
const ownActivityItems = win => win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])').count();

const ownContainer = 'workbench.view.extension.shinobi-solution-explorer';
const secondaryContainer = 'workbench.view.extension.shinobi-solution-explorer-secondary-sidebar';

const { app, win } = await launch(ws);
try {
    await part('sidebar (default) at the start', async () => {
        const { frame, where } = await showTree(win, ownContainer);
        check('the Solution Explorer shows rows in its own container in the side bar', !!frame && where?.part === 'sidebar' && where?.container === ownContainer, JSON.stringify(where));
        await checkEndpointsWith(win, ownContainer, 'sidebar');
    });

    await part('explorer', async () => {
        setLocation('explorer');
        const { frame, where } = await showTree(win, 'workbench.view.explorer');
        check("location explorer: the tree is in VS Code's Explorer (side bar)", where?.part === 'sidebar' && where?.container === 'workbench.view.explorer', JSON.stringify(where));
        check('as a section of the Explorer (its pane header says Solution Explorer)', await explorerHasSection(win) > 0);
        check('the tree works: the solution row is visible', !!frame && await rowByName(frame, 'Contoso').isVisible().catch(() => false));
        if (frame) {
            await settle(win, frame);
            await rowByName(frame, 'Contoso').click();
            await win.keyboard.press('ArrowRight');
            let expanded = false;
            for (let i = 0; i < 20 && !expanded; i++) { await win.waitForTimeout(250); expanded = await rowByName(frame, 'src').isVisible().catch(() => false); }
            check('and expands (Contoso > src)', expanded);
        }
        const activity = await win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])').count();
        check('the activity bar has no Solution Explorer item of its own then (the container is empty)', activity === 0, `${activity} items`);
        await checkEndpointsWith(win, 'workbench.view.explorer', 'explorer');
    });

    await part('sidebar after explorer', async () => {
        setLocation('sidebar');
        const { frame, where } = await showTree(win, ownContainer);
        check('location sidebar: back in its own container in the side bar', !!frame && where?.part === 'sidebar' && where?.container === ownContainer, JSON.stringify(where));
        check("no longer a section of VS Code's Explorer", await explorerHasSection(win) === 0);
        await checkEndpointsWith(win, ownContainer, 'sidebar after explorer');
    });

    await part('secondary-sidebar', async () => {
        setLocation('secondary-sidebar');
        const { frame, where } = await showTree(win, secondaryContainer);
        check('location secondary-sidebar: in the secondary side bar', !!frame && where?.part === 'auxiliarybar' && where?.container === secondaryContainer, JSON.stringify(where));
        await checkEndpointsWith(win, secondaryContainer, 'secondary-sidebar');
        const activity = await ownActivityItems(win);
        check('the activity bar has no Solution Explorer item of its own then (the container is empty)', activity === 0, `${activity} items`);
    });

    await part('sidebar after secondary-sidebar', async () => {
        setLocation('sidebar');
        const { frame, where } = await showTree(win, ownContainer);
        check('location sidebar: back from the secondary side bar to its own container', !!frame && where?.part === 'sidebar' && where?.container === ownContainer, JSON.stringify(where));
        await checkEndpointsWith(win, ownContainer, 'sidebar after secondary-sidebar');
    });

    await part('narrow side bar: the toolbar stays one line (#141)', async () => {
        const { frame } = await showTree(win, ownContainer);
        if (!frame) throw new Error('no Solution Explorer frame');
        await settle(win, frame);
        const toolbar = frame.locator('[role=toolbar]');
        const height = async () => (await toolbar.boundingBox({ timeout: 2000 }))?.height ?? -1;
        const inRow = label => toolbar.locator(`button[aria-label="${label}"]`).count();
        const rowButtons = ['Start Debugging', 'Sync with Active Document', 'Refresh', 'Show All Files', 'Preview Selected Items', 'Collapse All'];
        const shownButtons = async () => { const shown = []; for (const label of rowButtons) if (await inRow(label) > 0) shown.push(label); return shown; };
        /** The `...` menu's entries (opened and closed again; a check mark as ✓) */
        const moreMenu = async () => {
            await toolbar.locator('button[aria-label="More"]').click({ timeout: 5000 });
            const menu = frame.locator('[role=menu]');
            await menu.waitFor({ timeout: 5000 });
            const entries = await menu.locator('[role^=menuitem]').evaluateAll(items => items.map(item => `${item.getAttribute('aria-checked') === 'true' ? '✓ ' : ''}${item.textContent}`));
            await win.keyboard.press('Escape');
            await menu.waitFor({ state: 'detached', timeout: 5000 });
            return entries;
        };
        const pickMore = async entry => {
            await toolbar.locator('button[aria-label="More"]').click({ timeout: 5000 });
            await frame.locator('[role=menu] [role^=menuitem]', { hasText: new RegExp(`^${entry}$`) }).click({ timeout: 5000 });
        };
        /** Drags the sash between the side bar and the editor to x (the side bar's right edge goes there, within its limits) */
        const sidebarWidth = () => win.locator('.part.sidebar').evaluate(element => element.getBoundingClientRect().width);
        const dragSideBarTo = async x => {
            const sash = await win.evaluate(() => {
                const right = document.querySelector('.part.sidebar').getBoundingClientRect().right;
                const found = [...document.querySelectorAll('.monaco-sash.vertical')].map(element => element.getBoundingClientRect())
                    .find(r => r.height > 100 && Math.abs(r.left + r.width / 2 - right) < 6);
                return found && { x: found.left + found.width / 2, y: found.top + found.height / 2 };
            });
            if (!sash) throw new Error('no sash at the side bar\'s right edge');
            await win.mouse.move(sash.x, sash.y);
            await win.mouse.down();
            await win.mouse.move((sash.x + x) / 2, sash.y, { steps: 5 });
            await win.mouse.move(x, sash.y, { steps: 5 });
            await win.mouse.up();
        };
        const left = await win.locator('.part.sidebar').evaluate(element => element.getBoundingClientRect().left);
        const wide = await height();
        check('the toolbar is one line at the start', wide > 0 && wide <= 32, `${wide}px`);

        // At its minimum (VS Code stops the side bar at 170 px; dragged much further it snaps closed)
        await dragSideBarTo(left + 140);
        await checkEventually('the side bar is at its minimum width', sidebarWidth, width => width >= 160 && width < 200, { timeout: 5000, detail: width => `${width}px` });
        await checkEventually('narrowest: the toolbar is still one line', height, h => h > 0 && h <= wide + 0.5, { timeout: 5000, detail: h => `${h}px, was ${wide}px` });
        const narrowest = await shownButtons();
        console.log(`narrowest (${await sidebarWidth()}px): row ${JSON.stringify(narrowest)}`);
        check('narrowest: buttons moved out of the row (least used first: Preview Selected Items first, Start last)',
            !narrowest.includes('Preview Selected Items') && narrowest.length < rowButtons.length, JSON.stringify(narrowest));
        const menu = await moreMenu();
        const moved = rowButtons.filter(label => !narrowest.includes(label));
        check('narrowest: the moved buttons are in the ... menu with their names, before its own entries',
            moved.every(label => menu.some(entry => entry.replace(/^✓ /, '') === label)) && menu.indexOf('Open Solution...') > 0, JSON.stringify(menu));
        check('narrowest: the dropdowns are still in the row', await toolbar.locator('button[aria-label="Solution Configuration"]').isVisible({ timeout: 2000 })
            && await toolbar.locator('button[aria-label="Target Framework or Startup Profile"]').isVisible({ timeout: 2000 }));

        // A moved switch works from the menu: Preview Selected Items off and on again (its check mark follows)
        const previewOn = menu.includes('✓ Preview Selected Items');
        await pickMore('Preview Selected Items');
        await checkEventually('Preview Selected Items from the ... menu switches it', moreMenu, entries => entries.includes(previewOn ? 'Preview Selected Items' : '✓ Preview Selected Items'), { timeout: 10000 });
        await pickMore('Preview Selected Items');
        await checkEventually('and back', moreMenu, entries => entries.includes(previewOn ? '✓ Preview Selected Items' : 'Preview Selected Items'), { timeout: 10000 });
        // Collapse All from the menu (when it moved): Contoso opened, then collapsed
        if (moved.includes('Collapse All')) {
            await expandPath(win, frame, ['Contoso', 'tests', 'Shop.Core.Tests']);
            await rowByName(frame, 'Shop.Core.Tests').waitFor({ timeout: 10000 });
            await pickMore('Collapse All');
            await checkEventually('Collapse All from the ... menu collapses the tree (Shop.Core.Tests hidden)', () => rowByName(frame, 'Shop.Core.Tests').isVisible(), visible => !visible, { timeout: 10000 });
        }

        // About 260 px
        await dragSideBarTo(left + 260);
        await checkEventually('the side bar is about 260 px wide', sidebarWidth, width => Math.abs(width - 260) < 15, { timeout: 5000, detail: width => `${width}px` });
        await checkEventually('260 px: the toolbar is one line', height, h => h > 0 && h <= wide + 0.5, { timeout: 5000, detail: h => `${h}px, was ${wide}px` });
        const at260 = await shownButtons();
        console.log(`${await sidebarWidth()}px: row ${JSON.stringify(at260)}`);
        const menu260 = await moreMenu();
        check('260 px: every button is in the row or in the ... menu', rowButtons.every(label => at260.includes(label) || menu260.some(entry => entry.replace(/^✓ /, '') === label)),
            `row ${JSON.stringify(at260)}, menu ${JSON.stringify(menu260)}`);
        check('260 px: more buttons than at the narrowest', at260.length > narrowest.length, `${JSON.stringify(narrowest)} -> ${JSON.stringify(at260)}`);

        // Wide again: everything back in the row, the menu has only its own entries
        await dragSideBarTo(left + 520);
        await checkEventually('wide again: every button is back in the row', shownButtons, shown => shown.length === rowButtons.length, { timeout: 5000 });
        check('wide again: the ... menu has only its own entries', JSON.stringify(await moreMenu()) === JSON.stringify(['Open Solution...', 'Create New Project...', 'Options...']));
        check('wide again: one line', await height() <= wide + 0.5, `${await height()}px`);
    });
} finally {
    await app.close();
}
