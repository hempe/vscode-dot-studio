// shinobi.solutionExplorer.location in the real VS Code (docs/settings.md, docs/solution-explorer.md "Moving the Solution Explorer"):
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
import { prepareWorkspace, launch, rowByName, check, part, settle } from './lib.mjs';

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
    let found = [];
    for (let i = 0; i < 20; i++) {
        found = await headers(win, container);
        if (found.some(h => /Endpoints Explorer/i.test(h))) break;
        await win.waitForTimeout(500);
    }
    const solution = found.findIndex(h => /Solution Explorer/i.test(h));
    const endpoints = found.findIndex(h => /Endpoints Explorer/i.test(h));
    check(`${label}: Endpoints Explorer is there too, below the Solution Explorer`, solution >= 0 && endpoints > solution, JSON.stringify(found));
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
} finally {
    await app.close();
}
