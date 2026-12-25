// docs/solution-explorer.md, "Without a solution": a folder with projects and no solution shows Visual Studio's temporary solution
// ("Contoso (not saved)" with the projects); the default build task builds it; Add Solution Folder asks to save first: Cancel leaves
// the folder without a solution file, Save writes Contoso.slnx next to the projects with the folder in it, and the tree loses "(not saved)".
// Review fixes batch 6 (5): a folder with neither a solution nor a project (a Node project): .NET: Create New Project... cancelled leaves
// Ctrl+F5 and F5 to VS Code (its debugger picker, not "There is no startup project"), no Error List; the Solution Explorer shows its empty
// state (Create New Project... / Open Solution...; since 2026-11-03 it is there in every folder). A solution created in the folder turns
// the .NET features on: the Error List, Ctrl+F5 is the extension's, the tree shows the solution.
// Not covered: a file opened without a folder (the window reloads; unit tests and manual-testing.md).
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, expandPath, contextMenu, answerInput, answerFileDialog, modal, settle, check, part, runCommand, findFrame,
    quickInput, waitForToast, clearToasts, sh, tempRoot, waitForFileContent, appFramework } from './lib.mjs';
import { expect } from './expect.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

await part('temporary solution', async () => {
const ws = prepareWorkspace({});
rmSync(join(ws.folder, 'Contoso.slnx'));
const solutionFiles = () => readdirSync(ws.folder).filter(f => /\.slnx?$/.test(f));
const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    // A row's text without what is there only for a screen reader (", 2 warnings" after a build, #94)
    const rows = async () => (await tree.locator('.tree-node').evaluateAll(nodes => nodes.map(node => {
        const copy = node.cloneNode(true);
        copy.querySelectorAll('.visually-hidden').forEach(hidden => hidden.remove());
        return copy.textContent;
    }))).map(t => t.trim());
    await expandPath(win, tree, ['Contoso (not saved)']);
    await settle(win, tree);
    const rowsNow = await rows();
    check('the folder opens as a temporary solution, "Contoso (not saved)"', rowsNow.includes('Contoso (not saved)'), JSON.stringify(rowsNow.slice(0, 3)));
    check('with its projects at the root (no solution folders)', ['Shop.Core', 'Shop.Web', 'Shop.Worker'].every(name => rowsNow.includes(name)), JSON.stringify(rowsNow));

    await win.keyboard.press('Control+Shift+b');
    const dll = join(ws.folder, `src/Shop.Core/bin/Debug/${tfm}/Shop.Core.dll`);
    for (let i = 0; i < 90 && !existsSync(dll); i++) await win.waitForTimeout(2000);
    check('the default build task builds the temporary solution', existsSync(dll));
    check('and writes no solution file into the folder', solutionFiles().length === 0, JSON.stringify(solutionFiles()));

    await contextMenu(win, tree, 'Contoso (not saved)', ['Add', 'New Solution Folder']);
    await answerInput(win, 'Libs');
    const ask = await modal(win);
    check('Add Solution Folder asks to save the solution first', !!ask && /not saved yet/.test(ask.text), ask?.text);
    if (ask) await ask.press('Cancel');
    await win.waitForTimeout(1000); // deliberate: Cancel must write NO solution file, nothing to wait for
    check('Cancel writes no solution file', solutionFiles().length === 0, JSON.stringify(solutionFiles()));
    check('and the solution stays "(not saved)"', (await rows()).includes('Contoso (not saved)'));

    await contextMenu(win, tree, 'Contoso (not saved)', ['Add', 'New Solution Folder']);
    await answerInput(win, 'Libs');
    await (await modal(win))?.press('Save...');
    await answerFileDialog(win, join(ws.folder, 'Contoso.slnx'));
    const saved = join(ws.folder, 'Contoso.slnx');
    // On Windows the file cannot be read while dotnet sln add writes it (EBUSY: it opens the file without sharing, run 50408482202):
    // such a read counts as not written yet
    const { text: xml } = await waitForFileContent(saved, /Libs[\s\S]*<\/Solution>/);
    check('Save writes Contoso.slnx next to the projects, with the projects', /src\/Shop\.Core\/Shop\.Core\.csproj/.test(xml) && /Shop\.Web\.csproj/.test(xml), xml);
    check('and the new solution folder in it', /<Folder Name="\/Libs\/"/.test(xml), xml);
    await settle(win, tree);
    await expandPath(win, tree, ['Contoso']);
    await settle(win, tree);
    check('the tree shows the saved solution', (await rows()).includes('Contoso') && !(await rows()).some(r => /not saved/.test(r)), JSON.stringify((await rows()).slice(0, 3)));
    check('with the Libs folder', (await rows()).includes('Libs'), JSON.stringify(await rows()));
} finally {
    await app.close();
}
});

await part('Node folder', async () => {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const folder = join(work, 'web');
    mkdirSync(join(folder, '.vscode'), { recursive: true });
    writeFileSync(join(folder, '.vscode/settings.json'), '{}');
    writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: 'web', version: '1.0.0', main: 'index.js', scripts: { start: 'node index.js' } }, null, 2));
    writeFileSync(join(folder, 'index.js'), "console.log('hello');\n");
    const ws = { work, folder };
    const { app, win } = await launch(ws);
    try {
        const until = async (fn, seconds = 20) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
        const toastText = async () => JSON.stringify(await win.locator('.notification-toast').allInnerTexts().catch(() => []));
        /**
         * The views of the panel: its tabs and those in its "Additional Views" menu. A narrow panel moves the last tabs there (on Windows
         * the wider font moves the Error List there: run 50408482202 saw Problems, Output, Debug Console, Terminal, Additional Views)
         */
        const panelViews = async () => {
            const tabs = await win.locator('.part.panel .composite-bar .action-label').evaluateAll(l => l.map(e => e.getAttribute('aria-label') ?? ''));
            const more = win.locator('.part.panel .composite-bar .action-label[aria-label="Additional Views"]').first();
            if (!await more.isVisible().catch(() => false)) return tabs;
            await more.click();
            const menu = win.locator('.context-view .monaco-menu:visible').first();
            if (!await menu.waitFor({ timeout: 5000 }).then(() => true, () => false)) return tabs;
            const hidden = (await menu.locator('.action-label').allTextContents()).map(t => t.trim()).filter(Boolean);
            await win.keyboard.press('Escape');
            await win.waitForTimeout(300);
            return [...tabs.filter(label => label !== 'Additional Views'), ...hidden];
        };
        const hasErrorList = async () => (await panelViews()).some(label => /^Error List/.test(label));
        const showPanel = async () => {
            if (!await win.locator('.part.panel').isVisible().catch(() => false)) await win.keyboard.press('Control+j');
            await win.locator('.part.panel').waitFor({ state: 'visible', timeout: 8000 });
            await win.waitForTimeout(800);
        };
        // The view shows its empty state, which has no rows to wait for (openSolutionExplorer waits for rows)
        const tab = win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])');
        await tab.waitFor({ timeout: 15000 });
        if (await tab.getAttribute('aria-expanded') !== 'true') await tab.click();
        const tree = await findFrame(win, /Create New Project/, 60);
        const empty = tree ? (await tree.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ') : '';
        check('the Solution Explorer shows its empty state (Create New Project... / Open Solution...), no tree', !!tree && /Open Solution/.test(empty) && await tree.locator('.tree-node').count() === 0, empty.slice(0, 300));

        await runCommand(win, '.NET: Create New Project...');
        const wizard = await findFrame(win, /Create a New Project/, 60);
        check('.NET: Create New Project... opens the wizard', !!wizard);
        const cancel = wizard?.getByRole('button', { name: 'Cancel', exact: true });
        if (cancel && await cancel.count()) await cancel.click();
        else await win.locator('.tabs-container .tab.active .codicon-close').first().click();
        check('cancelled: the wizard closes', await until(async () => !(await win.locator('.tabs-container .tab .label-name').allTextContents()).some(t => /New Project/i.test(t)), 10),
            JSON.stringify(await win.locator('.tabs-container .tab .label-name').allTextContents()));
        check('nothing is created in the folder', readdirSync(folder).sort().join(',') === '.vscode,index.js,package.json', readdirSync(folder).join(','));

        await showPanel();
        check('no Error List in the panel', !await hasErrorList(), JSON.stringify(await panelViews()));

        // Ctrl+F5 and F5 from the editor of index.js: VS Code's own (its debugger picker for a folder without launch.json), not the extension's
        await win.keyboard.press('Control+p');
        await win.keyboard.type('index.js');
        await win.waitForTimeout(800);
        await win.keyboard.press('Enter');
        await until(async () => (await win.locator('.tabs-container .tab .label-name').allTextContents()).includes('index.js'), 10);
        for (const key of ['Control+F5', 'F5']) {
            await clearToasts(win);
            await win.locator('.editor-instance .view-lines').first().click();
            await win.keyboard.press(key);
            const picker = await quickInput(win, 10);
            const text = picker ? (await picker.innerText()).replace(/\s+/g, ' ') : '';
            const shinobi = await waitForToast(win, /There is no startup project|startup project/i, 3);
            check(`${key} stays VS Code's: no "There is no startup project" from the extension`, !shinobi, await toastText());
            check(`${key}: VS Code's debugger picker (or its run) answers`, !!picker || await win.locator('.debug-toolbar, .part.panel .repl').first().isVisible().catch(() => false), text.slice(0, 300));
            await win.keyboard.press('Escape');
            await expect(win.locator('.quick-input-widget')).toBeHidden();
        }

        // A solution created in the folder turns the .NET features on
        const created = await sh(ws, 'dotnet new sln -n Web --format slnx 2>&1');
        check('(dotnet new sln writes Web.slnx)', existsSync(join(folder, 'Web.slnx')), created);
        await showPanel();
        check('with a solution the Error List is there', await until(hasErrorList, 30), JSON.stringify(await panelViews()));
        await clearToasts(win);
        await win.locator('.editor-instance .view-lines').first().click();
        await win.keyboard.press('Control+F5');
        check('and Ctrl+F5 is the extension\'s ("There is no startup project" in a blank solution)', !!await waitForToast(win, /There is no startup project/, 15), await toastText());
        await win.keyboard.press('Escape');
        const shown = await openSolutionExplorer(win);
        check('the Solution Explorer shows the solution', await until(async () => (await shown.locator('.tree-node').allInnerTexts()).some(t => t.trim() === 'Web'), 30),
            JSON.stringify(await shown.locator('.tree-node').allInnerTexts()));
    } finally {
        await app.close();
    }
});
