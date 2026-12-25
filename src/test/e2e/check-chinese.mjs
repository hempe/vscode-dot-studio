// manual-testing.md, "Needs a Chinese VS Code": VS Code started in Chinese (`--locale=zh-cn` with the Chinese language pack
// MS-CEINTL.vscode-language-pack-zh-hans installed into the test profile's extensions folder) shows the extension in Chinese:
// - the manifest (package.nls.zh-cn.json): the Solution Explorer's view title and activity bar entry, command titles in the palette,
//   the tree's context menu (drawn in the page, window.menuStyle custom), a setting's description in the Settings editor;
// - the webviews (l10n/bundle.l10n.zh-cn.json, handed into the page): the tree's toolbar, a row's problems in its label and hint, the
//   Error List's counts, the NuGet manager's tabs, the Project Properties pages, the Add New Item wizard and the Options tab
//   (page names, titles and descriptions from package.nls.zh-cn.json, the setting keys in English);
// - the extension host (t() / vscode.l10n): the input box of Add Solution Folder and the error for a taken name.
// The expected texts are read from the two Chinese files by their keys, so the check follows a changed wording; code words (project and
// file names, setting keys) stay English.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import {
    repo, tempRoot, prepareWorkspace, launch, expandPath, rowByName, contextMenu, findFrame, editorTabs, answerInput, quickInput, waitForToast,
    closeHint, mouseOffTree, part, check, screenshotFailure, solutionToolbar, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const json = file => JSON.parse(readFileSync(join(repo, file), 'utf8'));
const nlsEn = json('package.nls.json');
const nlsZh = json('package.nls.zh-cn.json');
const bundleZh = json('l10n/bundle.l10n.zh-cn.json');
/** A manifest text in Chinese, by its key in package.nls.zh-cn.json */
const nls = key => {
    if (!nlsZh[key] || nlsZh[key] === nlsEn[key]) throw new Error(`package.nls.zh-cn.json has no Chinese text for ${key}`);
    return nlsZh[key];
};
/** A text of the extension host or a webview in Chinese, by its English key in bundle.l10n.zh-cn.json, with {0}... filled in */
const zh = (key, ...args) => {
    if (!bundleZh[key] || bundleZh[key] === key) throw new Error(`bundle.l10n.zh-cn.json has no Chinese text for "${key}"`);
    return bundleZh[key].replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)]));
};

const ws = prepareWorkspace({});
const extensions = join(ws.work, 'extensions');
mkdirSync(extensions, { recursive: true });

/** Installs the Chinese language pack into the test profile (its own extensions and user data folders, never the user's) with the CLI of the
 *  VS Code under test: CODE_EXECUTABLE (CI, Microsoft's VS Code from the Marketplace) or Code - OSS (Open VSX) */
function installLanguagePack() {
    const target = ['--install-extension', 'MS-CEINTL.vscode-language-pack-zh-hans', '--extensions-dir', extensions, `--user-data-dir=${join(ws.work, 'profile')}`];
    if (process.env.CODE_EXECUTABLE) {
        return import('@vscode/test-electron').then(({ resolveCliArgsFromVSCodeExecutablePath }) => {
            const [cli] = resolveCliArgsFromVSCodeExecutablePath(process.env.CODE_EXECUTABLE);
            execFileSync(cli, target, { stdio: 'inherit', shell: process.platform === 'win32' });
        });
    }
    execFileSync(process.env.ELECTRON_BIN ?? '/usr/lib/electron42/electron', [join(process.env.CODE_MAIN ?? '/usr/lib/code/code.mjs', '..', 'out/cli.js'), process.env.CODE_MAIN ?? '/usr/lib/code/code.mjs', ...target],
        { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
}
await installLanguagePack();

// VS Code finds a language pack through languagepacks.json in the profile, which it writes while it runs, not the CLI that installed the
// pack: the first start writes it (still in English), the second one starts in Chinese
// (the profile template that launch copies must not bring one that names the language pack of an earlier run's folder)
const languagePacks = join(ws.work, 'profile', 'languagepacks.json');
const templatePacks = join(tempRoot, 'shinobi-pw-profile-template', 'languagepacks.json');
rmSync(templatePacks, { force: true });
{
    const first = await launch(ws, { args: ['--locale=zh-cn'] });
    for (let i = 0; i < 120 && !existsSync(languagePacks); i++) await first.win.waitForTimeout(250);
    await first.app.close();
}
rmSync(templatePacks, { force: true });
check('the language pack is registered in the profile (languagepacks.json names zh-cn)', existsSync(languagePacks) && readFileSync(languagePacks, 'utf8').includes('"zh-cn"'));

const { app, win } = await launch(ws, { args: ['--locale=zh-cn'] });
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
        // The activity bar entry carries the view container's title (in Chinese, so lib's openSolutionExplorer, which looks for the English one, cannot be used)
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
        check(`the side bar's title says ${title}`, headers.some(h => h.toUpperCase().includes(title)), JSON.stringify(headers));
    });

    await part('manifest: command titles in the palette', async () => {
        const nuget = nls('command.shinobi.openNuGetManagerForSolution.title');
        const rows = await paletteRows(nuget);
        await win.keyboard.press('Escape');
        check(`the palette lists ".NET: ${nuget}"`, rows.some(r => r.includes(`.NET: ${nuget}`)), JSON.stringify(rows.slice(0, 5)));
        // Typed in English, the palette still finds the command (VS Code matches the English title too) and shows it in Chinese
        const english = await paletteRows('Open NuGet Package Manager for Solution');
        await win.keyboard.press('Escape');
        check('typed in English, the palette shows the Chinese title', english.some(r => r.includes(nuget)), JSON.stringify(english.slice(0, 5)));
    });

    await part('manifest: context menu', async () => {
        await expandPath(win, tree, ['Contoso', 'src']);
        await rowByName(tree, 'Shop.Web').click({ button: 'right' });
        await win.locator('.context-view .monaco-menu:visible').first().waitFor({ timeout: 8000 });
        const labels = (await win.locator('.context-view .monaco-menu:visible .action-label').allTextContents()).map(t => t.trim()).filter(Boolean);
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
        check(`the Settings editor describes previewSelectedItems in Chinese ("${start}...")`, await until(async () => (await text(description)).includes(start)), await text(description));
        await win.keyboard.press('Escape'); await win.keyboard.press('Escape');
        if (await win.locator('.settings-editor').first().isVisible().catch(() => false)) await closeActiveEditor(win);
    });

    await part('webview: tree toolbar', async () => {
        // The row's buttons and the ... menu's entries (a narrow side bar moves buttons into the menu, #141)
        const buttons = await solutionToolbar(win, tree).names();
        for (const key of ['Show All Files', 'Collapse All', 'Sync with Active Document']) {
            check(`the toolbar has ${zh(key)}`, buttons.some(b => b?.startsWith(zh(key))), JSON.stringify(buttons));
        }
        check('and no English toolbar names', !buttons.some(b => ['Show All Files', 'Collapse All'].includes(b)), JSON.stringify(buttons));
    });

    await part('webview: problems in the tree and the Error List', async () => {
        // The sample's build gives two warnings (CS0168 in Order.cs, CS8602 in PriceCalculator.cs, both in Shop.Core)
        await win.keyboard.press('Control+Shift+b');
        const dll = join(ws.folder, `src/Shop.Core/bin/Debug/${tfm}/Shop.Core.dll`);
        await until(() => existsSync(dll), 240);
        // A row with problems is read with them: its name, then a visually hidden ", 2 个警告" (#94; the hint shows them when the mouse
        // rests on it)
        const row = rowByName(tree, 'Shop.Core');
        // The warnings arrive one by one after the build (the row says 1 个警告 for a moment): wait for both
        const expected = `Shop.Core, ${zh('{0} warnings', 2)}`;
        let label = '';
        await until(async () => {
            const name = await row.locator('.node-name').textContent({ timeout: 1000 }).catch(() => '') ?? '';
            const problems = await row.locator('.visually-hidden').first().textContent({ timeout: 1000 }).catch(() => '') ?? '';
            label = `${name.trim()}${problems}`;
            return label === expected;
        }, 90);
        check(`the row of Shop.Core says "${zh('{0} warnings', 2)}" (its name stays English)`, label === expected, label);
        // The hint opens over the name (not the whole row): hovered until it shows
        const hint = tree.locator('.diagnostics-hint');
        await until(async () => {
            await row.locator('.node-name').first().hover({ timeout: 2000 }).catch(() => {});
            return hint.isVisible().catch(() => false);
        }, 20);
        check(`its hint says "${zh('{0} warnings', 2)}" and links to the Error List in Chinese`, (await text(hint)).includes(zh('{0} warnings', 2))
            && await tree.locator('.diagnostics-hint-link').getAttribute('title').catch(() => '') === zh('Show the warnings in the Error List'), await text(hint));
        await mouseOffTree(win, tree);
        await closeHint(win, tree);
        await runPalette(nls('command.shinobi.errorList.show.title'));
        const list = await until(async () => {
            for (const f of win.frames()) if (await f.locator('.toolbar .toggle').count().catch(() => 0)) return f;
            return undefined;
        }, 30);
        const toggles = list ? (await list.locator('.toolbar .toggle').allInnerTexts()).map(t => t.trim()) : [];
        check(`the Error List counts "${zh('{0} Warnings', 2)}" and "${zh('{0} Errors', 0)}"`, toggles.includes(zh('{0} Warnings', 2)) && toggles.includes(zh('{0} Errors', 0)), JSON.stringify(toggles));
        const headers = list ? (await list.locator('thead th').allInnerTexts()).map(t => t.trim()) : [];
        check(`its columns are ${['Code', 'Description', 'Project', 'File'].map(k => zh(k)).join(', ')}`, ['Code', 'Description', 'Project', 'File'].every(k => headers.some(h => h.startsWith(zh(k)))), JSON.stringify(headers));
    });

    await part('webview: NuGet manager', async () => {
        await runPalette(nls('command.shinobi.openNuGetManagerForSolution.title'));
        const tabs = ['Browse', 'Installed', 'Updates', 'Consolidate'].map(k => zh(k));
        const page = await findFrame(win, new RegExp(tabs.slice(0, 3).join('\\s+')), 60);
        // Consolidate shows once the manager knows the solution has more than one project
        const body = page ? await until(async () => { const b = await text(page.locator('body')); return tabs.every(tab => b.includes(tab)) ? b : undefined; }, 30) ?? await text(page.locator('body')) : '';
        check(`the NuGet manager's tabs are ${tabs.join(', ')}`, !!page && tabs.every(tab => body.includes(tab)), page ? body.slice(0, 300) : 'no frame with the Chinese tabs');
        if (page) {
            check(`with "${zh('Include prerelease')}"`, body.includes(zh('Include prerelease')), body.slice(0, 300));
            check('and no English Browse / Installed tab', !/\bBrowse\b|\bInstalled\b/.test(body), body.slice(0, 300));
        }
        await closeActiveEditor();
    });

    await part('webview: Project Properties', async () => {
        await contextMenu(win, tree, 'Shop.Web', [nls('command.shinobi.solutionExplorer.properties.title')]);
        const page = await findFrame(win, new RegExp(`Shop\\.Web\\s+${zh('Configuration: {0}', 'Debug').replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s*')}`), 40)
            ?? await findFrame(win, new RegExp(zh('Application')), 5);
        const tabs = page ? (await page.getByRole('tab').allTextContents()).map(t => t.trim()) : [];
        const wanted = ['Application', 'Build', 'Package', 'Debug'].map(k => zh(k));
        check(`the Properties tab is "${zh('{0} Properties', 'Shop.Web')}"`, (await editorTabs(win)).includes(zh('{0} Properties', 'Shop.Web')), JSON.stringify(await editorTabs(win)));
        check(`with the pages ${wanted.join(', ')}`, tabs.join(',') === wanted.join(','), JSON.stringify(tabs));
        await closeActiveEditor();
    });

    await part('webview: Add New Item wizard', async () => {
        await expandPath(win, tree, ['Shop.Web']);
        await contextMenu(win, tree, 'Pages', [nls('submenu.shinobi.solutionExplorer.addToFolder.label'), nls('command.shinobi.solutionExplorer.addNewItem.title')]);
        const wizard = await findFrame(win, new RegExp(zh('Add New Item to {0}', 'XX').split('XX')[0]), 60);
        check(`the wizard's title is "${zh('Add New Item to {0}', '...')}"`, !!wizard, 'no frame with the Chinese title');
        if (wizard) {
            check(`its search box says "${zh('Search templates')}"`, await wizard.getByPlaceholder(zh('Search templates')).count() > 0);
            check(`its button says "${zh('Add')}"`, await wizard.getByRole('button', { name: zh('Add'), exact: true }).count() > 0,
                JSON.stringify(await wizard.getByRole('button').allInnerTexts()));
        }
        await closeActiveEditor();
    });

    await part('webview: Options tab', async () => {
        await runPalette(nls('command.shinobi.options.open.title'));
        const options = await until(async () => {
            for (const f of win.frames()) if (f.url().includes('fake.html') && await f.getByRole('tree', { name: zh('Options pages') }).count().catch(() => 0)) return f;
            return undefined;
        }, 30);
        check(`.NET: ${nls('command.shinobi.options.open.title')} opens the Options tab with the tree "${zh('Options pages')}"`, !!options);
        if (!options) return;
        const projects = zh('Projects and Solutions');
        await options.getByRole('treeitem', { name: projects }).getByRole('treeitem', { name: zh('General') }).click();
        const heading = await text(options.getByRole('heading', { level: 2 }));
        check(`the page ${projects} > ${zh('General')} shows`, heading === `${projects} > ${zh('General')}`, heading);
        const body = await text(options.locator('body'));
        const description = nls('config.shinobi.solutionExplorer.previewSelectedItems.markdownDescription').replace(/[`*]/g, '').slice(0, 12);
        check(`Preview Selected Items is described in Chinese ("${description}...")`, body.includes(description), body.slice(0, 600));
        check('the setting key stays English', body.includes('shinobi.solutionExplorer.previewSelectedItems'), body.slice(0, 600));
        await closeActiveEditor();
    });

    await part('extension host: input box and error message', async () => {
        await contextMenu(win, tree, 'Contoso', [nls('submenu.shinobi.solutionExplorer.addToSolution.label'), nls('command.shinobi.solutionExplorer.addSolutionFolder.title')]);
        const widget = await quickInput(win, 10);
        const prompt = widget ? await text(widget) : '';
        const placeholder = widget ? await widget.locator('.quick-input-box input').getAttribute('placeholder') : '';
        check(`Add Solution Folder asks "${zh('Enter solution folder name')}"`, prompt.includes(zh('Enter solution folder name')), prompt);
        check(`with the placeholder "${zh('Solution folder name')}"`, placeholder === zh('Solution folder name'), placeholder);
        // A name the solution has already (the sample's folder src) is refused with a message of the extension host
        await answerInput(win, 'src');
        const error = await waitForToast(win, /src/, 15);
        const message = error ? await text(error) : '';
        const prefix = zh('Error adding solution folder: {0}', '').trim();
        check(`a taken name gets the message "${prefix} ..."`, message.includes(prefix), message);
        check('and its reason is Chinese too', !!error && !/already exists/i.test(message), message);
    });
} catch (e) {
    await screenshotFailure(win);
    check('ran through', false, String(e?.message ?? e).split('\n')[0]);
} finally {
    await app.close();
}
