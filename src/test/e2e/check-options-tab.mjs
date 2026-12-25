// The Options tab (Visual Studio's Tools > Options for this extension's settings): opens from the palette and from the Solution Explorer
// toolbar's More menu; on Projects and Solutions > General, Preview Selected Items unchecked writes `false` to the user settings.json and
// the toolbar's Preview Selected Items button follows; a value written into settings.json shows in the tab (live, with its origin);
// the Workspace scope writes to .vscode/settings.json; Reset removes a user value; a list setting has Edit in settings.json, which opens it.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, check, part, runCommand, screenshotFailure, editorTabs, closeActiveEditor, solutionToolbar } from './lib.mjs';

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
        if (await Promise.resolve().then(fn).catch(() => false)) return true; // a read that timed out: not yet
        await win.waitForTimeout(250);
    }
    return false;
}

try {
    const explorer = await openSolutionExplorer(win);
    // In the toolbar's row or its ... menu (#141: Preview Selected Items is the first to move on a narrow side bar)
    const toolbarPressed = () => solutionToolbar(win, explorer).pressed('Preview Selected Items');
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
        check('the tab says the value comes from User', await until(async () => (await options.getByTestId(`origin-${KEY}`).innerText({ timeout: 1000 })) === 'User'));
        await box.click();
        check('checking it again (the default) removes the entry', await until(() => !(KEY in readJson(userSettingsPath))), JSON.stringify(readJson(userSettingsPath)));
        check('and the toolbar button is pressed again', await until(async () => await toolbarPressed() === 'true'), await toolbarPressed());
    });

    await part('a change in settings.json shows in the tab', async () => {
        writeFileSync(userSettingsPath, JSON.stringify({ ...readJson(userSettingsPath), [KEY]: false }, null, 2));
        const box = options.getByLabel('Preview Selected Items', { exact: true });
        check('the checkbox follows settings.json', await until(async () => !await box.isChecked({ timeout: 1000 }), 15));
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
        check('the origin is Workspace', await until(async () => (await options.getByTestId(`origin-${KEY}`).innerText({ timeout: 1000 })) === 'Workspace'));
        check('the toolbar follows the workspace value', await until(async () => await toolbarPressed() === 'true'), await toolbarPressed());
    });

    await part('a dropdown: File nesting', async () => {
        await options.getByRole('radio', { name: 'User' }).check();
        await options.getByRole('treeitem', { name: 'Projects and Solutions' }).getByRole('treeitem', { name: 'General' }).click();
        const dropdown = options.getByRole('combobox', { name: 'File nesting', exact: true });
        check('File nesting is a dropdown showing its default (default)', (await dropdown.innerText()).trim() === 'default', await dropdown.innerText());
        await dropdown.click();
        const list = options.getByRole('listbox', { name: 'File nesting' });
        const choices = (await list.getByRole('option').allInnerTexts()).map(text => text.trim());
        check('its list has the setting\'s values', JSON.stringify(choices) === '["off","default","web"]', JSON.stringify(choices));
        await list.getByRole('option', { name: 'web', exact: true }).click();
        check('picking web writes it to the user settings.json', await until(() => readJson(userSettingsPath)['shinobi.solutionExplorer.fileNesting'] === 'web'),
            JSON.stringify(readJson(userSettingsPath)));
        check('the list closes and the dropdown shows web', await list.count() === 0 && (await dropdown.innerText()).trim() === 'web', await dropdown.innerText());
        check('the origin is User', await until(async () => (await options.getByTestId('origin-shinobi.solutionExplorer.fileNesting').innerText({ timeout: 1000 })) === 'User'));
        // The keyboard: Up on the closed dropdown picks the value before
        await dropdown.focus();
        await win.keyboard.press('ArrowUp');
        check('Up on the dropdown picks default, which removes the entry', await until(() => !('shinobi.solutionExplorer.fileNesting' in readJson(userSettingsPath))),
            JSON.stringify(readJson(userSettingsPath)));
    });

    await part('a number box: Maximum number of parallel project builds', async () => {
        const COUNT = 'shinobi.build.maxCpuCount';
        await options.getByRole('treeitem', { name: 'Projects and Solutions' }).getByRole('treeitem', { name: 'Build and Run' }).click();
        const box = options.getByLabel('Maximum number of parallel project builds', { exact: true });
        check('the number box is empty (not set)', await box.getAttribute('type') === 'number' && await box.inputValue() === '', `${await box.getAttribute('type')} ${await box.inputValue()}`);
        await box.click();
        await win.keyboard.type('4');
        await win.keyboard.press('Enter');
        check('4 and Enter writes 4 to the user settings.json', await until(() => readJson(userSettingsPath)[COUNT] === 4), JSON.stringify(readJson(userSettingsPath)));
        // Values the setting does not take (below its minimum 1, not a whole number, text that is no number: the box lets 1-1 through, not letters) are refused: settings.json keeps 4
        for (const typed of ['0', '-2', '2.5', '1-1']) {
            // fill() sets a number; text that is no number only the keyboard can type (fill refuses it), into the emptied box
            if (typed === '1-1') {
                await box.fill('');
                await box.click();
                await win.keyboard.type(typed);
            } else await box.fill(typed);
            const typedIn = await box.evaluate(e => e.validity.badInput ? 'bad input' : e.value);
            check(`the box holds ${typed} before Enter`, typedIn === (typed === '1-1' ? 'bad input' : typed), typedIn);
            await win.keyboard.press('Enter');
            await win.waitForTimeout(1500); // deliberate: a refused value must NOT reach settings.json; a write would come within this
            check(`typing ${typed} is refused: settings.json keeps 4`, readJson(userSettingsPath)[COUNT] === 4, JSON.stringify(readJson(userSettingsPath)[COUNT]));
            check(`and the box shows 4 again, not ${typed}`, await until(async () => await box.inputValue({ timeout: 1000 }) === '4', 3), await box.inputValue());
        }
        // Emptied: the setting has no value
        await box.fill('');
        await box.press('Enter');
        check('emptied and Enter removes the entry', await until(() => !(COUNT in readJson(userSettingsPath))), JSON.stringify(readJson(userSettingsPath)));
    });

    await part('Reset, and a list setting edited in settings.json', async () => {
        await options.getByRole('radio', { name: 'User' }).check();
        await options.getByRole('treeitem', { name: 'Projects and Solutions' }).getByRole('treeitem', { name: 'General' }).click();
        // The user settings still have false from the part before
        check('(Preview Selected Items is false in the user settings)', readJson(userSettingsPath)[KEY] === false, JSON.stringify(readJson(userSettingsPath)));
        await options.getByRole('button', { name: 'Reset Preview Selected Items', exact: true }).click();
        check('Reset removes the entry from the user settings.json', await until(() => !(KEY in readJson(userSettingsPath))), JSON.stringify(readJson(userSettingsPath)));
        check('and the box shows the default again (checked, Default)', await until(async () => await options.getByLabel('Preview Selected Items', { exact: true }).isChecked({ timeout: 1000 })
            && (await options.getByTestId(`origin-${KEY}`).innerText({ timeout: 1000 })) === 'Default'));
        await options.getByRole('treeitem', { name: 'Refactorings' }).click();
        await options.getByRole('button', { name: 'Edit in settings.json' }).first().click();
        // VS Code opens settings.json as a tab, or (newer builds) in a modal editor over the editor area, which has no tab
        const modalEditor = win.locator('.modal-editor-part').filter({ hasText: 'settings.json' });
        check('a list setting (disabled refactorings) has Edit in settings.json, which opens the user settings.json',
            await until(async () => (await editorTabs(win)).some(tab => /settings\.json/.test(tab)) || await modalEditor.isVisible().catch(() => false), 15),
            JSON.stringify(await editorTabs(win)));
        if (await modalEditor.isVisible().catch(() => false)) await closeActiveEditor(win);
        await win.locator('.tabs-container .tab').filter({ hasText: 'Options' }).first().click();
    });

    await part('opens from the toolbar\'s More menu', async () => {
        // Closing the tab first: the menu then has to open a new one. With its close button: Ctrl+W pressed with the focus in the tab's
        // webview (the number box of the part before) hung Playwright once (keyboard.press never returned)
        await win.locator('.tab.active .tab-actions .action-label').first().click();
        await win.waitForTimeout(800); // deliberate: lets the tab close before the More menu opens (input; optionsFrame below waits for the tab)
        await explorer.getByRole('button', { name: 'More', exact: true }).click();
        await explorer.getByRole('menuitem', { name: 'Options...' }).click();
        check('More > Options... opens the Options tab', !!await optionsFrame(20));
    });
} catch (error) {
    await screenshotFailure(win);
    throw error;
} finally { await app.close(); }
