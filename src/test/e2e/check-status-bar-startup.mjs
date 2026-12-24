// The startup project in the status bar (docs/run-and-debug.md), in the real VS Code:
// - the item shows the sample's startup project and its launch profile (Shop.Web has http and https): "Shop.Web: http"
// - Set as Startup Project on Shop.Worker (one profile): the item says "Shop.Worker"
// - a click opens the picker: the projects that can start, the current one marked, no library or test project;
//   picking Shop.Web asks for its launch profile, https: the item says "Shop.Web: https"
// - #135: as in Visual Studio any project can be the startup project: Set as Startup Project is on the library Shop.Core and the test
//   project Shop.Core.Tests; Shop.Core as startup project: the item says "Shop.Core", the picker marks it current; F5 and Ctrl+F5 say Visual
//   Studio's "cannot be started directly" in a modal dialog and build nothing (no bin folder, no debug session)
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, settle, check, part, contextMenu, menuLabels, modal, pickQuick, quickItems } from './lib.mjs';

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

    await part('a class library as startup project (#135)', async () => {
        await expandPath(win, tree, ['Contoso', 'tests']);
        await settle(win, tree, 1000);
        const testMenu = await menuLabels(win, tree, 'Shop.Core.Tests');
        check('the test project offers Set as Startup Project', testMenu.includes('Set as Startup Project'), JSON.stringify(testMenu));
        const coreMenu = await menuLabels(win, tree, 'Shop.Core');
        check('the library offers Set as Startup Project', coreMenu.includes('Set as Startup Project'), JSON.stringify(coreMenu));
        check('and keeps Pack, without launch settings or Debug', coreMenu.includes('Pack') && !coreMenu.includes('Open Launch Settings') && !coreMenu.includes('Debug'), JSON.stringify(coreMenu));
        await contextMenu(win, tree, 'Shop.Core', ['Set as Startup Project']);
        check('the item says "Shop.Core"', await until(async () => await text() === 'Shop.Core', 30), await text());
        const startupMenu = await menuLabels(win, tree, 'Shop.Core');
        check('the startup library: no Set as Startup Project, still Pack', !startupMenu.includes('Set as Startup Project') && startupMenu.includes('Pack'), JSON.stringify(startupMenu));

        await item.click();
        await until(async () => (await quickItems(win)).length > 0);
        const items = await quickItems(win);
        check('the picker marks Shop.Core current, with the projects that can start', items.includes('Shop.Core (current)') && items.includes('Shop.Web'), JSON.stringify(items));
        await win.keyboard.press('Escape');

        const bin = join(ws.folder, 'src', 'Shop.Core', 'bin');
        for (const [key, name] of [['F5', 'F5'], ['Control+F5', 'Ctrl+F5']]) {
            // The editor area has the focus, not the webview: F5 is VS Code's own key
            await win.locator('.part.editor').first().click().catch(() => undefined);
            await win.keyboard.press(key);
            const asked = await modal(win, 20);
            check(`${name}: Visual Studio's message`, !!asked && /A project with an Output Type of Class Library cannot be started directly/.test(asked.text)
                && /add an executable project to this solution which references the library project/.test(asked.text), asked?.text);
            if (asked) await asked.press(asked.buttons.find(label => /^OK$/i.test(label)) ?? asked.buttons[0]);
            await win.waitForTimeout(4000); // deliberate: nothing may be built or started, there is nothing to wait for
            check(`${name}: nothing built (no bin of Shop.Core)`, !existsSync(bin), bin);
            const panel = await win.locator('.part.panel').innerText({ timeout: 2000 }).catch(() => '');
            check(`${name}: the StartupPreBuild task did not run`, !/StartupPreBuild/.test(panel), panel.slice(0, 300));
            check(`${name}: no debug session`, await win.locator('.debug-toolbar').isVisible().catch(() => false) === false);
        }
    });
} finally {
    await app.close();
}
