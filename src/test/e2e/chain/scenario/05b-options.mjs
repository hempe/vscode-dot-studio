// Chapter 5, part b: the rest of the Options tab (check-options-tab.mjs, moved in nearly as it was: its assertions recorded with
// ctx.record; 5.8 and 5.9 have its first parts). Preview Selected Items checked again removes the user entry; a value written into the
// user settings.json shows in the tab; the Workspace scope writes .vscode/settings.json; File nesting's dropdown (mouse and Up); the number
// box of Maximum number of parallel project builds (refused values); Edit in settings.json of a list setting; More > Options... in the
// Solution Explorer's toolbar. The last step leaves the settings as the sample has them (no user or workspace value of these settings).
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fresh, json, recorded } from '../steps-lib.mjs';
import { editorTabs, frameWhere, readJson, userSettings, userSettingsPath, workspaceSettingsPath, command, freshP6 } from '../helpers/p6.mjs';

const KEY = 'shinobi.solutionExplorer.previewSelectedItems';
const NESTING = 'shinobi.solutionExplorer.fileNesting';
const COUNT = 'shinobi.build.maxCpuCount';

const isOptions = frame => frame.getByRole('tree', { name: 'Options pages' }).count().then(n => n > 0);
/** The Options tab's frame; opened with .NET: Options... when it is not (a reset closed it) */
async function options(ctx) {
    let frame = await frameWhere(ctx, isOptions, 2);
    if (!frame) {
        await command(ctx, '.NET: Options...');
        frame = await frameWhere(ctx, isOptions, 30);
    }
    if (!frame) throw new Error('the Options tab did not open');
    return frame;
}
const general = async frame => frame.getByRole('treeitem', { name: 'Projects and Solutions' }).getByRole('treeitem', { name: 'General' }).click();
const origin = (frame, key) => frame.getByTestId(`origin-${key}`).innerText({ timeout: 1000 }).catch(() => '');
/** The Solution Explorer toolbar's Preview Selected Items: 'true' / 'false' (in the row or its ... menu, #141) */
const toolbarPressed = async ctx => ctx.L.solutionToolbar(ctx.win, await ctx.tree()).pressed('Preview Selected Items');

export default {
    id: 5, title: 'Project settings', from: 'checkpoint-2',
    steps: [
        {
            id: '5.11', title: 'Options: Preview Selected Items checked again (its default) removes the user entry; the toolbar follows', budget: 120,
            tour: {
                do: 'Run **.NET: Options...**; on **Projects and Solutions > General** uncheck **Preview Selected Items**, then check it again.',
                expect: 'Unchecked writes `false` to the user settings.json; checked again removes the entry, and the Solution Explorer\'s Preview Selected Items button is pressed again.',
                doc: 'docs/settings.md',
            },
            run: async ctx => {
                await freshP6(ctx, fresh);
                await ctx.pose({ sidebarWidth: 423 });
                const frame = await options(ctx);
                await general(frame);
                const box = frame.getByLabel('Preview Selected Items', { exact: true });
                await box.click();
                if (!await ctx.waitFor(() => userSettings(ctx)[KEY] === false, 15, 250)) ctx.note('unchecking did not write false');
                await ctx.waitFor(async () => await toolbarPressed(ctx) === 'false', 10, 250);
                await box.click();
                ctx.record('checking-again-removes', await ctx.waitFor(() => !(KEY in userSettings(ctx)), 10, 250), json(userSettings(ctx)));
                ctx.record('toolbar-pressed-again', await ctx.waitFor(async () => await toolbarPressed(ctx) === 'true', 10, 250), await toolbarPressed(ctx));
            },
            expect: recorded(['checking-again-removes', 'toolbar-pressed-again']),
        },
        {
            id: '5.12', title: 'Options: a value written into the user settings.json shows in the tab, marked User; the toolbar follows', budget: 90,
            tour: {
                do: 'With the Options tab open, write `"shinobi.solutionExplorer.previewSelectedItems": false` into the user settings.json.',
                expect: 'The box is unchecked at once, marked User; the toolbar\'s Preview Selected Items button is no longer pressed.',
                doc: 'docs/settings.md',
            },
            run: async ctx => {
                const frame = await options(ctx);
                await general(frame);
                writeFileSync(userSettingsPath(ctx), JSON.stringify({ ...userSettings(ctx), [KEY]: false }, null, 2));
                const box = frame.getByLabel('Preview Selected Items', { exact: true });
                ctx.record('checkbox-follows', await ctx.waitFor(async () => !await box.isChecked({ timeout: 1000 }), 15, 250));
                ctx.record('origin-user', await origin(frame, KEY) === 'User', await origin(frame, KEY));
                ctx.record('toolbar-too', await ctx.waitFor(async () => await toolbarPressed(ctx) === 'false', 10, 250), await toolbarPressed(ctx));
            },
            expect: recorded(['checkbox-follows', 'origin-user', 'toolbar-too']),
        },
        {
            id: '5.13', title: 'Options: the Workspace scope shows the inherited user value and writes .vscode/settings.json', budget: 90,
            tour: {
                do: 'In the Options tab pick the scope **Workspace**; check **Preview Selected Items**.',
                expect: 'Unchecked first (the user value it inherits); checked writes `true` to .vscode/settings.json, the user settings keep `false`, the origin says Workspace and the toolbar button is pressed.',
                doc: 'docs/settings.md',
            },
            run: async ctx => {
                if (!('workspaceSettings' in ctx.state)) ctx.state.workspaceSettings = existsSync(workspaceSettingsPath(ctx)) ? readFileSync(workspaceSettingsPath(ctx), 'utf8') : null;
                const frame = await options(ctx);
                await general(frame);
                await frame.getByRole('radio', { name: 'Workspace' }).check();
                const box = frame.getByLabel('Preview Selected Items', { exact: true });
                // the workspace has no value: it shows what it inherits from the user settings (false)
                ctx.record('workspace-inherits', await ctx.waitFor(async () => !await box.isChecked({ timeout: 1000 }), 5, 250));
                await box.click();
                ctx.record('workspace-true', await ctx.waitFor(() => readJson(workspaceSettingsPath(ctx))[KEY] === true, 10, 250), json(readJson(workspaceSettingsPath(ctx))));
                ctx.record('user-keeps-false', userSettings(ctx)[KEY] === false, json(userSettings(ctx)));
                ctx.record('origin-workspace', await ctx.waitFor(async () => await origin(frame, KEY) === 'Workspace', 10, 250), await origin(frame, KEY));
                ctx.record('toolbar-workspace', await ctx.waitFor(async () => await toolbarPressed(ctx) === 'true', 10, 250), await toolbarPressed(ctx));
            },
            expect: recorded(['workspace-inherits', 'workspace-true', 'user-keeps-false', 'origin-workspace', 'toolbar-workspace']),
        },
        {
            id: '5.14', title: 'Options: File nesting is a dropdown; web picked writes the user setting, Up picks default and removes it', budget: 90,
            tour: {
                do: 'Back in the scope **User**, open the **File nesting** dropdown and pick **web**; then press **Up** on the closed dropdown.',
                expect: 'The dropdown shows default and lists off, default, web; web lands in the user settings.json, marked User; Up picks default and the entry is gone.',
                doc: 'docs/settings.md',
            },
            run: async ctx => {
                const frame = await options(ctx);
                await frame.getByRole('radio', { name: 'User' }).check();
                await general(frame);
                const dropdown = frame.getByRole('combobox', { name: 'File nesting', exact: true });
                ctx.record('dropdown-default', (await dropdown.innerText()).trim() === 'default', await dropdown.innerText());
                await dropdown.click();
                const list = frame.getByRole('listbox', { name: 'File nesting' });
                const choices = (await list.getByRole('option').allInnerTexts()).map(t => t.trim());
                ctx.record('choices', json(choices) === '["off","default","web"]', json(choices));
                await list.getByRole('option', { name: 'web', exact: true }).click();
                ctx.record('web-written', await ctx.waitFor(() => userSettings(ctx)[NESTING] === 'web', 10, 250), json(userSettings(ctx)));
                ctx.record('list-closes', await ctx.waitFor(async () => await list.count() === 0 && (await dropdown.innerText({ timeout: 1000 })).trim() === 'web', 5, 250), await dropdown.innerText());
                ctx.record('nesting-origin-user', await ctx.waitFor(async () => await origin(frame, NESTING) === 'User', 10, 250), await origin(frame, NESTING));
                // the keyboard: Up on the closed dropdown picks the value before
                await dropdown.focus();
                await ctx.win.keyboard.press('ArrowUp');
                ctx.record('up-picks-default', await ctx.waitFor(() => !(NESTING in userSettings(ctx)), 10, 250), json(userSettings(ctx)));
            },
            expect: recorded(['dropdown-default', 'choices', 'web-written', 'list-closes', 'nesting-origin-user', 'up-picks-default']),
        },
        {
            id: '5.15', title: 'Options: Maximum number of parallel project builds takes 4 and refuses 0, -2, 2.5 and 1-1; emptied, the entry goes', budget: 120,
            tour: {
                do: 'On **Projects and Solutions > Build and Run** type `4` and Enter into **Maximum number of parallel project builds**; then `0`, `-2`, `2.5` and `1-1`, each with Enter; empty it.',
                expect: 'The box is empty first; 4 lands in the user settings.json; every other value is refused (the file keeps 4, the box shows 4 again); emptied, the entry is gone.',
                doc: 'docs/settings.md',
            },
            run: async ctx => {
                const frame = await options(ctx);
                await frame.getByRole('treeitem', { name: 'Projects and Solutions' }).getByRole('treeitem', { name: 'Build and Run' }).click();
                const box = frame.getByLabel('Maximum number of parallel project builds', { exact: true });
                ctx.record('number-box-empty', await box.getAttribute('type') === 'number' && await box.inputValue() === '', `${await box.getAttribute('type')} ${await box.inputValue()}`);
                await box.click();
                await ctx.win.keyboard.type('4');
                await ctx.win.keyboard.press('Enter');
                ctx.record('four-written', await ctx.waitFor(() => userSettings(ctx)[COUNT] === 4, 10, 250), json(userSettings(ctx)));
                // values the setting does not take (below its minimum 1, not a whole number, text that is no number) are refused
                for (const typed of ['0', '-2', '2.5', '1-1']) {
                    if (typed === '1-1') {
                        // fill() refuses text that is no number; only the keyboard types it, into the emptied box
                        await box.fill('');
                        await box.click();
                        await ctx.win.keyboard.type(typed);
                    } else await box.fill(typed);
                    const typedIn = await box.evaluate(e => e.validity.badInput ? 'bad input' : e.value);
                    ctx.record('box-holds-typed', typedIn === (typed === '1-1' ? 'bad input' : typed), `${typed}: ${typedIn}`);
                    await ctx.win.keyboard.press('Enter');
                    // a refused value must NOT reach settings.json: a write would come within 1.5 s
                    const written = await ctx.waitFor(() => userSettings(ctx)[COUNT] !== 4, 1.5, 250);
                    ctx.record('typed-refused', !written && userSettings(ctx)[COUNT] === 4, `${typed}: ${json(userSettings(ctx)[COUNT])}`);
                    ctx.record('box-shows-four', await ctx.waitFor(async () => await box.inputValue({ timeout: 1000 }) === '4', 3, 250), `${typed}: ${await box.inputValue()}`);
                }
                await box.fill('');
                await box.press('Enter');
                ctx.record('emptied-removes', await ctx.waitFor(() => !(COUNT in userSettings(ctx)), 10, 250), json(userSettings(ctx)));
            },
            expect: recorded(['number-box-empty', 'four-written', 'box-holds-typed', 'typed-refused', 'box-shows-four', 'emptied-removes']),
        },
        {
            id: '5.16', title: 'Options: Reset of the user value; a list setting\'s Edit in settings.json opens the user settings.json', budget: 90,
            tour: {
                do: 'On **Projects and Solutions > General** click **Reset** under Preview Selected Items; on **Refactorings** click **Edit in settings.json**.',
                expect: 'The user value (false) is gone; the user settings.json opens in an editor.',
                doc: 'docs/settings.md',
            },
            run: async ctx => {
                const frame = await options(ctx);
                await frame.getByRole('radio', { name: 'User' }).check();
                await general(frame);
                // the user settings still have false from 5.12
                ctx.record('user-false', userSettings(ctx)[KEY] === false, json(userSettings(ctx)));
                await frame.getByRole('button', { name: 'Reset Preview Selected Items', exact: true }).click();
                if (!await ctx.waitFor(() => !(KEY in userSettings(ctx)), 10, 250)) ctx.note(`Reset left ${json(userSettings(ctx))}`);
                await frame.getByRole('treeitem', { name: 'Refactorings' }).click();
                await frame.getByRole('button', { name: 'Edit in settings.json' }).first().click();
                // VS Code opens settings.json as a tab, or (newer builds) in a modal editor over the editor area, which has no tab
                const modalEditor = ctx.win.locator('.modal-editor-part').filter({ hasText: 'settings.json' });
                ctx.record('edit-in-settings-json', await ctx.waitFor(async () => (await editorTabs(ctx)).some(t => /settings\.json/.test(t)) || await modalEditor.isVisible().catch(() => false), 15, 250), json(await editorTabs(ctx)));
                if (await modalEditor.isVisible().catch(() => false)) await ctx.L.closeActiveEditor(ctx.win);
            },
            expect: recorded(['user-false', 'edit-in-settings-json']),
        },
        {
            id: '5.17', title: 'More > Options... in the Solution Explorer\'s toolbar opens the Options tab; the settings as the sample has them', budget: 90,
            tour: {
                do: 'Close every editor; in the Solution Explorer\'s toolbar click **More** (...) > **Options...**.',
                expect: 'The Options tab opens. (The workspace value of 5.13 is taken out again.)',
                doc: 'docs/settings.md',
            },
            run: async ctx => {
                await freshP6(ctx, fresh);
                const tree = await ctx.tree();
                await tree.getByRole('button', { name: 'More', exact: true }).click();
                await tree.getByRole('menuitem', { name: 'Options...' }).click();
                ctx.record('more-options-opens', !!await frameWhere(ctx, isOptions, 20));
                // the sample's settings again: no workspace value of Preview Selected Items, no user values of this part
                const before = ctx.state.workspaceSettings;
                if (before === null) rmSync(workspaceSettingsPath(ctx), { force: true });
                else if (before !== undefined) writeFileSync(workspaceSettingsPath(ctx), before);
                else {
                    const ws = readJson(workspaceSettingsPath(ctx));
                    delete ws[KEY];
                    writeFileSync(workspaceSettingsPath(ctx), JSON.stringify(ws, null, 4) + '\n');
                }
                const user = userSettings(ctx);
                for (const key of [KEY, NESTING, COUNT]) delete user[key];
                writeFileSync(userSettingsPath(ctx), JSON.stringify(user, null, 2));
                await freshP6(ctx, fresh);
            },
            expect: recorded(['more-options-opens']),
        },
    ],
};
