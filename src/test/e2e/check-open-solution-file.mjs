// #103 and #101: opening a solution file opens the solution, like Visual Studio
// - App.sln passed as argument without a folder (`code App.sln`) in a folder with two solutions: the window reopens on the folder (same
//   window) with App.sln in the Solution Explorer, no pick; the next start of the folder opens App.sln again (remembered)
// - an empty window where the extension already runs: Show Error List says it needs a folder; File > Open File... on a .slnx reopens the
//   window on its folder with that solution; with an unsaved editor it asks first (Cancel: the file stays open as text)
// - shinobi.solution.openFolderOfFile off: the file stays text; Show Error List says why and its button opens the file's folder
// - App.SLN (upper-case extension) in a folder loads
// - #136: a window with another folder and solution (running), File > Open File... of App.sln in another folder (what a double-click or
//   `code App.sln` does: VS Code gives the file to the window used last): a new window opens on App.sln's folder with App.sln (not the
//   pick of its two); the running window keeps its folder and solution, its unsaved editor stays, and App.sln's text tab is gone there.
//   A project file in the running window's own folder stays text there (no new window)
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    tempRoot, launch, openSolutionExplorer, expandPath, check, part, runCommand, answerFileDialog, writeSln, modal, screenshotFailure,
    waitForToast, quickItems, editorTabs, appFramework } from './lib.mjs';
import { expect } from './expect.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 4; i++) { if (await Promise.resolve().then(fn).catch(() => false)) return true; await new Promise(r => setTimeout(r, 250)); } return false; };

/** A work folder (profile, extensions) with an empty folder `name` */
function workspace(name) {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const folder = join(work, name);
    mkdirSync(folder, { recursive: true });
    return { work, folder };
}

/** A console project `dir/Name/Name.csproj` */
function project(dir, name) {
    mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, name, `${name}.csproj`), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`);
    writeFileSync(join(dir, name, 'Program.cs'), `System.Console.WriteLine("${name}");\n`);
}

/** A .slnx in `dir` listing the given project paths */
function slnx(dir, file, projects) {
    writeFileSync(join(dir, file), `<Solution>\n${projects.map(p => `  <Project Path="${p}" />`).join('\n')}\n</Solution>\n`);
}

/** A folder with App (App.sln) and Other (Other.slnx): two solutions, so discovery alone would ask which */
function twoSolutions(name) {
    const ws = workspace(name);
    project(ws.folder, 'App');
    project(ws.folder, 'Other');
    writeSln(ws, 'App.sln', { '': ['App/App.csproj'] });
    slnx(ws.folder, 'Other.slnx', ['Other/Other.csproj']);
    return ws;
}

const rootName = async tree => (await tree.locator('.tree-node .node-name').first().textContent({ timeout: 2000 }).catch(() => ''))?.trim();
const windowTitle = win => win.title().catch(() => '');
/** The window whose title names the folder (the same window after its reload), or undefined after the wait */
async function windowOn(app, folderName, seconds = 60) {
    let found;
    await until(async () => {
        for (const page of app.windows()) if (new RegExp(`\\b${folderName}\\b`).test(await windowTitle(page))) { found = page; return true; }
        return false;
    }, seconds);
    return found;
}
// A window of an earlier start (the profile template's) must not come back: each part starts in its own empty window
const noRestore = { 'window.restoreWindows': 'none' };
const titles = app => Promise.all(app.windows().map(windowTitle)).then(JSON.stringify);

await part('App.sln as argument without a folder, in a folder with two solutions', async () => {
    const ws = twoSolutions('pair');
    // What `code App.sln` (or a double-click with the --new-window launcher) runs: the file, no folder
    const { app, win } = await launch({ work: ws.work, folder: null }, { args: [join(ws.folder, 'App.sln')], userSettings: noRestore });
    try {
        const opened = await windowOn(app, 'pair');
        check('the window reopens on the solution\'s folder', !!opened, await titles(app));
        if (!opened) return;
        check('in the same window (no second one)', app.windows().length === 1, await titles(app));
        const tree = await openSolutionExplorer(opened);
        check('the Solution Explorer opens App.sln, the file that was opened', await until(async () => await rootName(tree) === 'App', 60), await rootName(tree));
        check('without asking which of the two solutions', !(await quickItems(opened)).some(item => /Other/.test(item)));
        await expandPath(opened, tree, ['App']);
        check('with its project', await tree.locator('.tree-node.project').count() === 1);
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
    // The next start of the folder: App.sln is remembered (no pick of the two)
    const again = await launch(ws);
    try {
        const tree = await openSolutionExplorer(again.win);
        check('the folder\'s next start opens App.sln again (remembered)', await until(async () => await rootName(tree) === 'App', 60), await rootName(tree));
        check('still without the pick', !(await quickItems(again.win)).some(item => /Other/.test(item)));
    } catch (e) { await screenshotFailure(again.win); throw e; } finally { await again.app.close(); }
});

await part('File > Open File... in an empty window where the extension already runs', async () => {
    const ws = twoSolutions('later');
    // A plain text file as argument: an empty window with that file (VS Code started with nothing to open restores the profile's last window)
    const notes = join(ws.work, 'notes.txt');
    writeFileSync(notes, 'notes\n');
    const { app, win } = await launch({ work: ws.work, folder: null }, { args: [notes], userSettings: noRestore });
    try {
        // Show Error List starts the extension; without a folder it says why it can't show
        await runCommand(win, '.NET: Show Error List');
        const toast = await waitForToast(win, /Error List needs a folder/, 20);
        check('Show Error List without a folder says it needs one', !!toast);
        check('and offers Open Folder...', !!toast && await toast.getByRole('button', { name: 'Open Folder...' }).count() === 1);
        await win.keyboard.press('Escape');

        // An unsaved editor: asked first; Cancel keeps the window (the solution file stays open as text)
        await win.keyboard.press('Control+n');
        await expect(win.locator('.tab.active')).toContainText(/Untitled/);
        await win.keyboard.type('unsaved notes');
        await runCommand(win, 'File: Open File...');
        await answerFileDialog(win, join(ws.folder, 'App.sln'));
        const asked = await modal(win, 20);
        check('with an unsaved editor it asks first', !!asked && /unsaved/.test(asked.text), asked?.text);
        if (asked) await asked.press('Cancel');
        await win.waitForTimeout(3000); // deliberate: the window must NOT switch to the folder, nothing to wait for
        check('Cancel: the window stays without a folder', !/\blater\b/.test(await windowTitle(win)) && app.windows().length === 1, await titles(app));
        check('and App.sln is open as text', (await editorTabs(win)).some(tab => /App\.sln/.test(tab)), JSON.stringify(await editorTabs(win)));
        // The unsaved editor closed without saving
        await win.keyboard.press('Control+k');
        await win.keyboard.press('Control+w');
        const save = await modal(win, 5);
        if (save) await save.press(save.buttons.find(label => /Don.t Save/.test(label)) ?? save.buttons[1]);
        await win.waitForTimeout(1000);

        // Now nothing unsaved: opening Other.slnx reopens the window on its folder with that solution
        await runCommand(win, 'File: Open File...');
        await answerFileDialog(win, join(ws.folder, 'Other.slnx'));
        const opened = await windowOn(app, 'later');
        check('File > Open File... on a .slnx reopens the window on its folder', !!opened, await titles(app));
        if (!opened) return;
        const tree = await openSolutionExplorer(opened);
        check('with that solution (Other), not the pick', await until(async () => await rootName(tree) === 'Other', 60), await rootName(tree));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

await part('the setting off: the file stays text, Show Error List says why and opens its folder', async () => {
    const ws = twoSolutions('off');
    const { app, win } = await launch({ work: ws.work, folder: null }, { args: [join(ws.folder, 'App.sln')], userSettings: { ...noRestore, 'shinobi.solution.openFolderOfFile': false } });
    try {
        await until(async () => (await editorTabs(win)).some(tab => /App\.sln/.test(tab)), 20);
        await win.waitForTimeout(5000); // deliberate: the window must NOT open the folder, nothing to wait for
        check('the window stays without a folder', !/\boff\b/.test(await windowTitle(win)), await titles(app));
        check('App.sln is open as text', (await editorTabs(win)).some(tab => /App\.sln/.test(tab)), JSON.stringify(await editorTabs(win)));
        await runCommand(win, '.NET: Show Error List');
        const toast = await waitForToast(win, /Error List needs a folder/, 20);
        check('Show Error List says it needs a folder', !!toast);
        const button = toast?.getByRole('button', { name: 'Open off' });
        check('with a button that opens the file\'s folder', !!button && await button.count() === 1, toast ? await toast.innerText() : '');
        if (!button || !await button.count()) return;
        await button.click();
        const opened = await windowOn(app, 'off');
        check('the button reopens the window on the folder', !!opened, await titles(app));
        if (!opened) return;
        const tree = await openSolutionExplorer(opened);
        check('with App.sln', await until(async () => await rootName(tree) === 'App', 60), await rootName(tree));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

await part('a window with another folder: a new window on the solution, the running window stays (#136)', async () => {
    const ws = workspace('running');
    project(ws.folder, 'Shop');
    slnx(ws.folder, 'Shop.slnx', ['Shop/Shop.csproj']);
    // The solution to open, beside it, in a folder with two solutions
    const other = join(ws.work, 'elsewhere');
    mkdirSync(other, { recursive: true });
    project(other, 'App');
    project(other, 'Other');
    writeSln({ work: ws.work, folder: other }, 'App.sln', { '': ['App/App.csproj'] });
    slnx(other, 'Other.slnx', ['Other/Other.csproj']);
    const { app, win } = await launch(ws, { userSettings: noRestore });
    try {
        const tree = await openSolutionExplorer(win);
        check('the running window has Shop', await until(async () => await rootName(tree) === 'Shop', 60), await rootName(tree));
        // An unsaved editor in the running window: no question, it stays
        await win.keyboard.press('Control+n');
        await expect(win.locator('.tab.active')).toContainText(/Untitled/);
        await win.keyboard.type('unsaved notes');

        await runCommand(win, 'File: Open File...');
        await answerFileDialog(win, join(other, 'App.sln'));
        const opened = await windowOn(app, 'elsewhere');
        check('a new window opens on the solution\'s folder', !!opened && opened !== win, await titles(app));
        if (!opened) return;
        check('two windows', app.windows().length === 2, await titles(app));
        check('without a question in the running window', !(await modal(win, 2)));
        const newTree = await openSolutionExplorer(opened);
        check('the new window opens App.sln, not the pick of its two', await until(async () => await rootName(newTree) === 'App', 60), await rootName(newTree));
        check('without asking which', !(await quickItems(opened)).some(item => /Other/.test(item)));
        check('the running window keeps its folder', /\brunning\b/.test(await windowTitle(win)), await windowTitle(win));
        check('and its solution', await rootName(tree) === 'Shop', await rootName(tree));
        check('App.sln\'s text tab is gone from it', await until(async () => !(await editorTabs(win)).some(tab => /App\.sln/.test(tab)), 20), JSON.stringify(await editorTabs(win)));
        check('its unsaved editor stays', (await editorTabs(win)).some(tab => /Untitled|unsaved notes/.test(tab)), JSON.stringify(await editorTabs(win)));

        // A project file of the running window's own folder: text there, as a click in the Explorer
        await win.bringToFront();
        await runCommand(win, 'File: Open File...');
        await answerFileDialog(win, join(ws.folder, 'Shop', 'Shop.csproj'));
        check('a project file in its own folder opens as text', await until(async () => (await editorTabs(win)).some(tab => /Shop\.csproj/.test(tab)), 20), JSON.stringify(await editorTabs(win)));
        await win.waitForTimeout(4000); // deliberate: no third window may open, nothing to wait for
        check('no new window for it', app.windows().length === 2, await titles(app));
        check('the running window still has Shop', await rootName(tree) === 'Shop', await rootName(tree));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

await part('App.SLN (upper-case extension) loads', async () => {
    const ws = workspace('upper');
    project(ws.folder, 'App');
    writeSln(ws, 'App.SLN', { '': ['App/App.csproj'] });
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        check('the Solution Explorer opens App.SLN', await until(async () => await rootName(tree) === 'App', 60), await rootName(tree));
        await expandPath(win, tree, ['App']);
        check('with its project', await until(async () => await tree.locator('.tree-node.project').count() === 1, 30));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});
