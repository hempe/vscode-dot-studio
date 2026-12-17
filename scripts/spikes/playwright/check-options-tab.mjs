// The Options tab (Visual Studio's Tools > Options for this extension's settings): opens from the palette and from the Solution Explorer
// toolbar's More menu; on Projects and Solutions > General, Preview Selected Items unchecked writes `false` to the user settings.json and
// the toolbar's Preview Selected Items button follows; a value written into settings.json shows in the tab (live, with its origin);
// the Workspace scope writes to .vscode/settings.json.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, check, part, runCommand, screenshotFailure } from './lib.mjs';

const KEY = 'shinobi.solutionExplorer.previewSelectedItems';
const ws = prepareWorkspace({});
const userSettingsPath = join(ws.work, 'profile/User/settings.json');
const workspaceSettingsPath = join(ws.folder, '.vscode/settings.json');
const readJson = file => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return {}; } };
const { app, win } = await launch(ws);

/** The Options tab's frame: the webview content frame with the tree of pages */
async function optionsFrame(seconds = 30) {
    for (let i = 0; i < seconds * 2; i++) {
        for (const f of win.frames()) {
            if (f.url().includes('fake.html') && await f.getByRole('tree', { name: 'Options pages' }).count().catch(() => 0)) return f;
        }
        await win.waitForTimeout(500);
    }
    return undefined;
}

/** Waits until fn() is true (settings are written and read back asynchronously) */
async function until(fn, seconds = 10) {
    for (let i = 0; i < seconds * 4; i++) {
        if (await fn()) return true;
        await win.waitForTimeout(250);
    }
    return false;
}

try {
    const explorer = await openSolutionExplorer(win);
    const toolbarPressed = () => explorer.getByRole('button', { name: 'Preview Selected Items' }).getAttribute('aria-pressed');
    let options;

    await part('opens from the palette', async () => {
        await runCommand(win, '.NET: Options...');
        options = await optionsFrame();
        check('.NET: Options... opens the Options tab', !!options);
        const tree = options.getByRole('tree', { name: 'Options pages' });
        const pages = (await tree.innerText()).replace(/\s+/g, ' ');
        check('the tree has Visual Studio\'s pages', ['Projects and Solutions', 'General', 'Build and Run', 'NuGet Package Manager', 'Test'].every(name => pages.includes(name)), pages);
    });

    await part('Preview Selected Items: tab -> settings.json -> toolbar', async () => {
        await options.getByRole('treeitem', { name: 'Projects and Solutions' }).getByRole('treeitem', { name: 'General' }).click();
        check('the page Projects and Solutions > General shows', (await options.getByRole('heading', { level: 2 }).innerText()) === 'Projects and Solutions > General');
        const box = options.getByLabel('Preview Selected Items', { exact: true });
        check('Preview Selected Items is checked (its default) and says Default', await box.isChecked()
            && (await options.getByTestId(`origin-${KEY}`).innerText()) === 'Default');
        check('the toolbar button is pressed', await toolbarPressed() === 'true');
        await box.click();
        check('unchecking it writes false to the user settings.json', await until(() => readJson(userSettingsPath)[KEY] === false), JSON.stringify(readJson(userSettingsPath)[KEY]));
        check('the toolbar button is no longer pressed', await until(async () => await toolbarPressed() === 'false'), await toolbarPressed());
        check('the tab says the value comes from User', await until(async () => (await options.getByTestId(`origin-${KEY}`).innerText()) === 'User'));
        await box.click();
        check('checking it again (the default) removes the entry', await until(() => !(KEY in readJson(userSettingsPath))), JSON.stringify(readJson(userSettingsPath)));
        check('and the toolbar button is pressed again', await until(async () => await toolbarPressed() === 'true'), await toolbarPressed());
    });

    await part('a change in settings.json shows in the tab', async () => {
        writeFileSync(userSettingsPath, JSON.stringify({ ...readJson(userSettingsPath), [KEY]: false }, null, 2));
        const box = options.getByLabel('Preview Selected Items', { exact: true });
        check('the checkbox follows settings.json', await until(async () => !await box.isChecked(), 15));
        check('with the origin User', (await options.getByTestId(`origin-${KEY}`).innerText()) === 'User');
        check('and the toolbar button too', await until(async () => await toolbarPressed() === 'false'), await toolbarPressed());
    });

    await part('the Workspace scope writes to .vscode/settings.json', async () => {
        await options.getByRole('radio', { name: 'Workspace' }).check();
        const box = options.getByLabel('Preview Selected Items', { exact: true });
        // The workspace has no value: it shows what it inherits from the user settings (false)
        check('the Workspace scope shows the user value it inherits', !await box.isChecked());
        await box.click();
        check('checking it writes true to the workspace settings', await until(() => readJson(workspaceSettingsPath)[KEY] === true), JSON.stringify(readJson(workspaceSettingsPath)));
        check('the user settings keep false', readJson(userSettingsPath)[KEY] === false);
        check('the origin is Workspace', await until(async () => (await options.getByTestId(`origin-${KEY}`).innerText()) === 'Workspace'));
        check('the toolbar follows the workspace value', await until(async () => await toolbarPressed() === 'true'), await toolbarPressed());
    });

    await part('opens from the toolbar\'s More menu', async () => {
        // Closing the tab first: the menu then has to open a new one
        await win.keyboard.press('Control+w');
        await win.waitForTimeout(800);
        await explorer.getByRole('button', { name: 'More', exact: true }).click();
        await explorer.getByRole('menuitem', { name: 'Options...' }).click();
        check('More > Options... opens the Options tab', !!await optionsFrame(20));
    });
} catch (error) {
    await screenshotFailure(win);
    throw error;
} finally { await app.close(); }
