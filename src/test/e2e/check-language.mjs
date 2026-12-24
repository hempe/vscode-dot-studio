// VS Code in another display language (PW_LANG, a code of scripts/languages.js: zh-cn, the default, de or pt-br; not LANG, which is the
// shell's locale) shows the extension in that language: its language pack (MS-CEINTL.vscode-language-pack-...) installed into the test
// profile's extensions folder, `--locale=<code>`:
// - the manifest (package.nls.<code>.json): the Solution Explorer's view title and activity bar entry, command titles in the palette,
//   the tree's context menu (drawn in the page, window.menuStyle custom), a setting's description in the Settings editor;
// - the webviews (l10n/bundle.l10n.<code>.json, handed into the page): the tree's toolbar, a row's problems in its label and hint, the
//   Error List's counts, the NuGet manager's tabs, the Project Properties pages, the Add New Item wizard and the Options tab
//   (page names, titles and descriptions from package.nls.<code>.json, the setting keys in English);
// - the extension host (t() / vscode.l10n): the input box of Add Solution Folder and the error for a taken name.
// The expected texts are read from the language's two files by their keys, so the check follows a changed wording; code words (project
// and file names, setting keys) stay English. PW_LANG_SHOTS=<folder> keeps a screenshot of each screen the check looks at (the tree, a
// context menu, the NuGet manager, Project Properties, the wizard, the Options tab...) for a person to read for cut-off or wrong words.
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import {
    launch, prepareWorkspace, displayLanguage, uiLanguage, translations, expandPath, rowByName, contextMenu, findFrame, editorTabs, answerInput,
    quickInput, waitForToast, closeHint, mouseOffTree, part, check, screenshotFailure, solutionToolbar } from './lib.mjs';

const code = process.env.PW_LANG ?? 'zh-cn';
const { name: languageName } = uiLanguage(code);
// Texts that are the same word in English and this language, as in Visual Studio's own translation (its NuGet manager's "Updates" tab)
const same = { de: ['Updates', 'Code', 'Build'], 'pt-br': ['Build'] }[code] ?? [];
const { text: tr, nls } = translations(code, { same });
const escape = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const shots = process.env.PW_LANG_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
let shotCount = 0;
/** A screenshot of the window for the language review (PW_LANG_SHOTS), numbered in the order taken */
async function shot(win, name) {
    if (!shots) return;
    const file = join(shots, `${String(++shotCount).padStart(2, '0')}-${code}-${name}.png`);
    await win.screenshot({ path: file }).then(() => console.log(`      screenshot ${file}`), () => {});
}

const ws = prepareWorkspace({});
const args = await displayLanguage(ws, code);
check(`the language pack is registered in the profile (languagepacks.json names ${code})`, true);

const { app, win } = await launch(ws, { args });
const until = async (fn, seconds = 20) => {
    let value;
    for (let i = 0; i < seconds * 4; i++) { value = await fn(); if (value) return value; await win.waitForTimeout(250); }
    return value;
};
const text = async locator => (await locator.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();

/** The palette's rows for a typed text (the palette stays closed afterwards) */
async function paletteRows(typed) {
    await win.keyboard.press('Control+Shift+p');
    const widget = await quickInput(win, 8);
    await win.keyboard.type(typed);
    await win.waitForTimeout(1200);
    const rows = await widget.locator('.quick-input-list .monaco-list-row').allInnerTexts();
    return rows.map(r => r.replace(/\s+/g, ' ').trim());
}
/** Closes the active editor with the mouse (its tab's close button): Ctrl+W pressed while a webview had the focus once never returned */
async function closeActiveEditor() {
    await win.locator('.tabs-container .tab.active .tab-actions .action-label').first().click({ timeout: 5000 }).catch(() => {});
    await win.waitForTimeout(500);
}
async function runPalette(typed) {
    await paletteRows(typed);
    await win.keyboard.press('Enter');
}

try {
    let tree;

    await part('manifest: view title and activity bar', async () => {
        const title = nls('view.shinobi-solution-webview.name');
        // The activity bar entry carries the view container's title (translated, so lib's openSolutionExplorer, which looks for the English one, cannot be used)
        const tab = win.locator(`.activitybar [role=tab]:has(a[aria-label^="${nls('viewContainer.shinobi-solution-explorer.title')}"])`);
        check(`the activity bar entry is called ${nls('viewContainer.shinobi-solution-explorer.title')}`, await tab.waitFor({ timeout: 20000 }).then(() => true, () => false),
            JSON.stringify(await win.locator('.activitybar [role=tab] a').evaluateAll(l => l.map(a => a.getAttribute('aria-label')))));
        const sideBar = win.locator('.part.sidebar');
        if (!((await tab.getAttribute('aria-expanded')) === 'true' && await sideBar.isVisible())) await tab.click();
        tree = await until(async () => {
            const frame = win.frames().find(f => f.url().includes('fake.html'));
            return frame && await frame.locator('[data-vscode-context]').count().catch(() => 0) > 0 ? frame : undefined;
        }, 60);
        if (!tree) throw new Error('the Solution Explorer did not show any rows');
        const headers = (await win.locator('.part.sidebar .title-label, .part.sidebar .pane-header .title').allInnerTexts()).map(t => t.trim());
        check(`the side bar's title says ${title}`, headers.some(h => h.toUpperCase().includes(title.toUpperCase())), JSON.stringify(headers));
    });

    await part('manifest: command titles in the palette', async () => {
        const nuget = nls('command.shinobi.openNuGetManagerForSolution.title');
        const rows = await paletteRows(nuget);
        await shot(win, 'palette');
        await win.keyboard.press('Escape');
        check(`the palette lists ".NET: ${nuget}"`, rows.some(r => r.includes(`.NET: ${nuget}`)), JSON.stringify(rows.slice(0, 5)));
        // Typed in English, the palette still finds the command (VS Code matches the English title too) and shows it translated
        const english = await paletteRows('Open NuGet Package Manager for Solution');
        await win.keyboard.press('Escape');
        check(`typed in English, the palette shows the ${languageName} title`, english.some(r => r.includes(nuget)), JSON.stringify(english.slice(0, 5)));
    });

    await part('manifest: context menu', async () => {
        await expandPath(win, tree, ['Contoso', 'src']);
        await shot(win, 'solution-explorer');
        await rowByName(tree, 'Shop.Web').click({ button: 'right' });
        await win.locator('.context-view .monaco-menu:visible').first().waitFor({ timeout: 8000 });
        const labels = (await win.locator('.context-view .monaco-menu:visible .action-label').allTextContents()).map(t => t.trim()).filter(Boolean);
        await shot(win, 'project-context-menu');
        await win.keyboard.press('Escape');
        const wanted = ['build', 'rebuild', 'rename', 'properties'].map(c => nls(`command.shinobi.solutionExplorer.${c}.title`));
        check(`the project's menu has ${wanted.join(', ')}`, wanted.every(w => labels.includes(w)), JSON.stringify(labels));
        check('and no English Build, Rebuild, Rename', !labels.some(l => ['Build', 'Rebuild', 'Rename', 'Properties'].includes(l)), JSON.stringify(labels));
    });

    await part('manifest: setting description', async () => {
        await win.keyboard.press('Control+,');
        // The Settings editor opens with the focus in its search box (in newer builds as an overlay over the window)
        await win.locator('.settings-editor').first().waitFor({ timeout: 15000 });
        await win.waitForTimeout(1000);
        await win.keyboard.type('shinobi.solutionExplorer.previewSelectedItems');
        const description = win.locator('.settings-editor .setting-item-contents .setting-item-description').first();
        const wanted = nls('config.shinobi.solutionExplorer.previewSelectedItems.markdownDescription');
        // The description is Markdown: compare its first sentence without the markup
        const start = wanted.replace(/[`*]/g, '').slice(0, 12);
        check(`the Settings editor describes previewSelectedItems in ${languageName} ("${start}...")`, await until(async () => (await text(description)).includes(start)), await text(description));
        await shot(win, 'settings-editor');
        await win.keyboard.press('Escape'); await win.keyboard.press('Escape');
        if (await win.locator('.settings-editor').first().isVisible().catch(() => false)) await closeActiveEditor(win);
    });

    await part('webview: tree toolbar', async () => {
        // The row's buttons and the ... menu's entries (a narrow side bar moves buttons into the menu, #141)
        const buttons = await solutionToolbar(win, tree).names();
        for (const key of ['Show All Files', 'Collapse All', 'Sync with Active Document']) {
            check(`the toolbar has ${tr(key)}`, buttons.some(b => b?.startsWith(tr(key))), JSON.stringify(buttons));
        }
        check('and no English toolbar names', !buttons.some(b => ['Show All Files', 'Collapse All'].includes(b)), JSON.stringify(buttons));
    });

    await part('webview: problems in the tree and the Error List', async () => {
        // The sample's build gives two warnings (CS0168 in Order.cs, CS8602 in PriceCalculator.cs, both in Shop.Core)
        await win.keyboard.press('Control+Shift+b');
        const dll = join(ws.folder, 'src/Shop.Core/bin/Debug/net10.0/Shop.Core.dll');
        await until(() => existsSync(dll), 240);
        // The name of a row with problems carries them in its aria-label (the hint shows them when the mouse rests on it)
        const row = rowByName(tree, 'Shop.Core').locator('.node-name');
        // The warnings arrive one by one after the build (the row says "1 warning" for a moment): wait for both
        const expected = `Shop.Core, ${tr('{0} warnings', 2)}`;
        let label = '';
        await until(async () => { label = await row.getAttribute('aria-label', { timeout: 1000 }).catch(() => '') ?? ''; return label === expected; }, 90);
        check(`the row of Shop.Core says "${tr('{0} warnings', 2)}" (its name stays English)`, label === expected, label);
        await row.hover();
        const hint = tree.locator('.diagnostics-hint');
        await hint.waitFor({ timeout: 5000 }).catch(() => {});
        check(`its hint says "${tr('{0} warnings', 2)}" and links to the Error List in ${languageName}`, (await text(hint)).includes(tr('{0} warnings', 2))
            && await tree.locator('.diagnostics-hint-link').getAttribute('title').catch(() => '') === tr('Show them in the Error List'), await text(hint));
        await shot(win, 'tree-problems-hint');
        await mouseOffTree(win, tree);
        await closeHint(win, tree);
        await runPalette(nls('command.shinobi.errorList.show.title'));
        const list = await until(async () => {
            for (const f of win.frames()) if (await f.locator('.toolbar .toggle').count().catch(() => 0)) return f;
            return undefined;
        }, 30);
        const toggles = list ? (await list.locator('.toolbar .toggle').allInnerTexts()).map(t => t.trim()) : [];
        check(`the Error List counts "${tr('{0} Warnings', 2)}" and "${tr('{0} Errors', 0)}"`, toggles.includes(tr('{0} Warnings', 2)) && toggles.includes(tr('{0} Errors', 0)), JSON.stringify(toggles));
        const headers = list ? (await list.locator('thead th').allInnerTexts()).map(t => t.trim()) : [];
        check(`its columns are ${['Code', 'Description', 'Project', 'File'].map(k => tr(k)).join(', ')}`, ['Code', 'Description', 'Project', 'File'].every(k => headers.some(h => h.startsWith(tr(k)))), JSON.stringify(headers));
        await shot(win, 'error-list');
    });

    await part('webview: NuGet manager', async () => {
        await runPalette(nls('command.shinobi.openNuGetManagerForSolution.title'));
        const tabs = ['Browse', 'Installed', 'Updates', 'Consolidate'].map(k => tr(k));
        const page = await findFrame(win, new RegExp(tabs.slice(0, 3).map(escape).join('\\s+')), 60);
        // Consolidate shows once the manager knows the solution has more than one project (its first load took over 30 s on a busy machine)
        const body = page ? await until(async () => { const b = await text(page.locator('body')); return tabs.every(tab => b.includes(tab)) ? b : undefined; }, 90) ?? await text(page.locator('body')) : '';
        check(`the NuGet manager's tabs are ${tabs.join(', ')}`, !!page && tabs.every(tab => body.includes(tab)), page ? body.slice(0, 300) : `no frame with the ${languageName} tabs`);
        if (page) {
            check(`with "${tr('Include prerelease')}"`, body.includes(tr('Include prerelease')), body.slice(0, 300));
            check('and no English Browse / Installed tab', !/\bBrowse\b|\bInstalled\b/.test(body), body.slice(0, 300));
        }
        await shot(win, 'nuget-manager');
        await closeActiveEditor();
    });

    await part('webview: Project Properties', async () => {
        await contextMenu(win, tree, 'Shop.Web', [nls('command.shinobi.solutionExplorer.properties.title')]);
        const page = await findFrame(win, new RegExp(`Shop\\.Web\\s+${escape(tr('Configuration: {0}', 'Debug')).replace(/ /g, '\\s*')}`), 40)
            ?? await findFrame(win, new RegExp(escape(tr('Application'))), 5);
        const tabs = page ? (await page.getByRole('tab').allTextContents()).map(t => t.trim()) : [];
        const wanted = ['Application', 'Build', 'Package', 'Debug'].map(k => tr(k));
        check(`the Properties tab is "${tr('{0} Properties', 'Shop.Web')}"`, (await editorTabs(win)).includes(tr('{0} Properties', 'Shop.Web')), JSON.stringify(await editorTabs(win)));
        check(`with the pages ${wanted.join(', ')}`, tabs.join(',') === wanted.join(','), JSON.stringify(tabs));
        await shot(win, 'project-properties');
        await closeActiveEditor();
    });

    await part('webview: Add New Item wizard', async () => {
        await expandPath(win, tree, ['Shop.Web']);
        await contextMenu(win, tree, 'Pages', [nls('submenu.shinobi.solutionExplorer.addToFolder.label'), nls('command.shinobi.solutionExplorer.addNewItem.title')]);
        const wizard = await findFrame(win, new RegExp(escape(tr('Add New Item to {0}', 'XX').split('XX')[0])), 60);
        check(`the wizard's title is "${tr('Add New Item to {0}', '...')}"`, !!wizard, `no frame with the ${languageName} title`);
        if (wizard) {
            check(`its search box says "${tr('Search templates')}"`, await wizard.getByPlaceholder(tr('Search templates')).count() > 0);
            check(`its button says "${tr('Add')}"`, await wizard.getByRole('button', { name: tr('Add'), exact: true }).count() > 0,
                JSON.stringify(await wizard.getByRole('button').allInnerTexts()));
        }
        await shot(win, 'add-new-item');
        await closeActiveEditor();
    });

    await part('webview: Options tab', async () => {
        await runPalette(nls('command.shinobi.options.open.title'));
        const options = await until(async () => {
            for (const f of win.frames()) if (f.url().includes('fake.html') && await f.getByRole('tree', { name: tr('Options pages') }).count().catch(() => 0)) return f;
            return undefined;
        }, 30);
        check(`.NET: ${nls('command.shinobi.options.open.title')} opens the Options tab with the tree "${tr('Options pages')}"`, !!options);
        if (!options) return;
        const projects = tr('Projects and Solutions');
        await options.getByRole('treeitem', { name: projects }).getByRole('treeitem', { name: tr('General') }).click();
        const heading = await text(options.getByRole('heading', { level: 2 }));
        check(`the page ${projects} > ${tr('General')} shows`, heading === `${projects} > ${tr('General')}`, heading);
        const body = await text(options.locator('body'));
        const description = nls('config.shinobi.solutionExplorer.previewSelectedItems.markdownDescription').replace(/[`*]/g, '').slice(0, 12);
        check(`Preview Selected Items is described in ${languageName} ("${description}...")`, body.includes(description), body.slice(0, 600));
        check('the setting key stays English', body.includes('shinobi.solutionExplorer.previewSelectedItems'), body.slice(0, 600));
        await shot(win, 'options');
        await closeActiveEditor();
    });

    await part('extension host: input box and error message', async () => {
        await contextMenu(win, tree, 'Contoso', [nls('submenu.shinobi.solutionExplorer.addToSolution.label'), nls('command.shinobi.solutionExplorer.addSolutionFolder.title')]);
        const widget = await quickInput(win, 10);
        const prompt = widget ? await text(widget) : '';
        const placeholder = widget ? await widget.locator('.quick-input-box input').getAttribute('placeholder') : '';
        check(`Add Solution Folder asks "${tr('Enter solution folder name')}"`, prompt.includes(tr('Enter solution folder name')), prompt);
        check(`with the placeholder "${tr('Solution folder name')}"`, placeholder === tr('Solution folder name'), placeholder);
        await shot(win, 'input-box');
        // A name the solution has already (the sample's folder src) is refused with a message of the extension host
        await answerInput(win, 'src');
        const error = await waitForToast(win, /src/, 15);
        const message = error ? await text(error) : '';
        const prefix = tr('Error adding solution folder: {0}', '').trim();
        check(`a taken name gets the message "${prefix} ..."`, message.includes(prefix), message);
        check(`and its reason is ${languageName} too`, !!error && !/already exists/i.test(message), message);
        await shot(win, 'error-message');
    });
} catch (e) {
    await screenshotFailure(win);
    check('ran through', false, String(e?.message ?? e).split('\n')[0]);
} finally {
    await app.close();
}
