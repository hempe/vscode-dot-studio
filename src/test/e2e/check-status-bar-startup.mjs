// The startup project in the status bar (docs/run-and-debug.md), in the real VS Code:
// - the item shows the sample's startup project and its launch profile (Shop.Web has http and https): "Shop.Web: http"
// - Set as Startup Project on Shop.Worker (one profile): the item says "Shop.Worker"
// - a click opens the picker: the projects that can start, the current one marked, no library or test project;
//   picking Shop.Web asks for its launch profile, https: the item says "Shop.Web: https"
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, settle, check, part, contextMenu, pickQuick, quickItems } from './lib.mjs';

const ws = prepareWorkspace({});
const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    const until = async (fn, seconds = 15) => { for (let i = 0; i < seconds * 4; i++) { if (await fn()) return true; await win.waitForTimeout(250); } return false; };
    // The item's element: VS Code gives it the id <extension id>.<item id>
    const item = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
    const text = async () => (await item.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();

    await part('shows the startup project', async () => {
        check('the item shows "Shop.Web: http"', await until(async () => await text() === 'Shop.Web: http', 30), await text());
        const label = await item.getAttribute('aria-label').catch(() => '');
        check('its tooltip/label names the startup project', /Shop\.Web/.test(label ?? ''), label ?? '');
        check('it is left-aligned', await win.locator('.statusbar .left-items .statusbar-item[id$="shinobi.startupProject"]').count() === 1, '');
    });

    await part('follows Set as Startup Project', async () => {
        await expandPath(win, tree, ['Contoso', 'src']);
        await settle(win, tree, 1000);
        await contextMenu(win, tree, 'Shop.Worker', ['Set as Startup Project']);
        check('the item says "Shop.Worker"', await until(async () => await text() === 'Shop.Worker', 20), await text());
    });

    await part('click opens the picker', async () => {
        await item.click();
        await until(async () => (await quickItems(win)).length > 0);
        const items = await quickItems(win);
        check('the picker lists Shop.Web and Shop.Worker, Worker current', items.includes('Shop.Web') && items.includes('Shop.Worker (current)'), JSON.stringify(items));
        check('no library or test project', !items.some(entry => /Shop\.Core|Tests/.test(entry)), JSON.stringify(items));
        await pickQuick(win, /^Shop\.Web$/);
        // Shop.Web has two launch profiles: Set as Startup Project asks which
        await pickQuick(win, /^https/);
        check('the item says "Shop.Web: https"', await until(async () => await text() === 'Shop.Web: https', 20), await text());
    });
} finally {
    await app.close();
}
