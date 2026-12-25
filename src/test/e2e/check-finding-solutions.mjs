// manual-testing.md, finding solutions (each part its own window and folder):
// - #142: a folder with solutions only in subfolders (src/App.sln, samples/Demo.slnx) is a plain folder: nothing opens, no pick, no
//   notification; the Solution Explorer's empty state has Open Solution... and Create New Project...; its Open Solution... lists both
//   and opens the one picked, which opens again at the next start
// - #142: projects only in subfolders and no solution anywhere: the temporary solution with them; an empty folder: no notification
// - two solutions: the pick "Multiple Solution Files Found"; the choice is remembered at the next start of the same workspace; .NET: Open
//   Solution... switches to the other, and its Browse... opens a solution outside the folder
// - #212: two solutions, Escape on the pick: the empty state; a changed project or solution file does not bring the pick back; a new
//   solution file in the folder asks again
// - .NET: Create New Project... in an open folder without a solution (both layouts: a solution folder with the project folder in it, and
//   "Place solution and project in the same directory") opens the new solution in this window (no "No solution found" notification
//   since #142; the first from the empty state's button); in an empty window it opens the new solution's folder
// - a multi-root workspace with the solution in the second folder: the startup project chosen in the status bar writes launch.json and
//   tasks.json into that folder's .vscode, F5 builds with its task
// - scale: a solution with 100 projects loads and its solution folder expands within a bound (the times are printed)
// - a .csproj passed as argument without a folder (what a double-click in the file manager does with the --new-window launcher) whose
//   solution one folder up lists it: the window opens on that folder with that solution, not a temporary "(not saved)" one
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    tempRoot, launch, openSolutionExplorer, expandPath, rowByName, settle, check, part, quickItems, pickQuick, runCommand,
    answerFileDialog, isolateHome, writeSln, modal, screenshotFailure, waitForToast, samePath, findFrame, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 4; i++) { if (await Promise.resolve().then(fn).catch(() => false)) return true; await new Promise(r => setTimeout(r, 250)); } return false; };

/** A work folder (profile, extensions) with an empty folder `name` to open */
function workspace(name) {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const folder = join(work, name);
    mkdirSync(folder, { recursive: true });
    return { work, folder };
}

/** A console project `dir/Name/Name.csproj` with a Program.cs */
function project(dir, name) {
    mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, name, `${name}.csproj`), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`);
    writeFileSync(join(dir, name, 'Program.cs'), `System.Console.WriteLine("${name}");\n`);
}

/** A .slnx in `dir` listing the given project paths (relative, forward slashes) */
function slnx(dir, file, projects) {
    writeFileSync(join(dir, file), `<Solution>\n${projects.map(p => `  <Project Path="${p}" />`).join('\n')}\n</Solution>\n`);
}

/** The name of the tree's solution row (its first row) */
const rootName = async tree => (await tree.locator('.tree-node .node-name').first().textContent({ timeout: 2000 }).catch(() => ''))?.trim();
/** The solution's row text, waiting until it is `name` */
const waitForRoot = async (win, name, seconds = 60) => {
    return until(async () => {
        for (const frame of win.frames().filter(f => f.url().includes('fake.html'))) {
            if (await rootName(frame) === name) return true;
        }
        return false;
    }, seconds);
};
const windowTitle = win => win.title().catch(() => '');

/** Shows the Solution Explorer and returns its frame once it shows the empty state (no rows, so not openSolutionExplorer) */
async function emptySolutionExplorer(win) {
    const tab = win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])');
    await tab.waitFor({ timeout: 30000 });
    if ((await tab.getAttribute('aria-expanded', { timeout: 5000 })) !== 'true') await tab.click();
    return findFrame(win, /No solution in this folder/, 60);
}

await part('#142: solutions only in subfolders: a plain folder', async () => {
    const ws = workspace('repo');
    mkdirSync(join(ws.folder, 'src'));
    project(join(ws.folder, 'src'), 'App');
    writeSln({ folder: join(ws.folder, 'src') }, 'App.sln', { '': ['App/App.csproj'] });
    mkdirSync(join(ws.folder, 'samples'));
    project(join(ws.folder, 'samples'), 'Demo');
    slnx(join(ws.folder, 'samples'), 'Demo.slnx', ['Demo/Demo.csproj']);
    {
        const { app, win } = await launch(ws);
        try {
            const tree = await emptySolutionExplorer(win);
            const text = tree ? (await tree.locator('body').innerText({ timeout: 5000 })).replace(/\s+/g, ' ') : '';
            check('the Solution Explorer shows its empty state, "No solution in this folder"', !!tree, text.slice(0, 200));
            check('with Create New Project... and Open Solution...', !!tree
                && await tree.getByRole('button', { name: 'Create New Project...' }).count() === 1
                && await tree.getByRole('button', { name: 'Open Solution...' }).count() === 1, text.slice(0, 200));
            check('and no tree', !!tree && await tree.locator('.tree-node').count() === 0);
            // Nothing is to come: the pick and the notification came within seconds of the view showing before #142
            const toast = await waitForToast(win, /No solution found|Multiple Solution/, 8);
            check('no "No solution found" notification', !toast, toast && await toast.innerText({ timeout: 2000 }).catch(() => ''));
            check('no pick of a solution', (await quickItems(win)).length === 0, JSON.stringify(await quickItems(win)));

            await tree.getByRole('button', { name: 'Open Solution...' }).click();
            const items = await until(async () => (await quickItems(win)).some(i => /Browse/.test(i)), 15) ? await quickItems(win) : [];
            check('its Open Solution... lists both solutions of the subfolders', items.some(i => /^App\.sln/.test(i)) && items.some(i => /^Demo\.slnx/.test(i)), JSON.stringify(items));
            await pickQuick(win, /^App\.sln/);
            check('picking App opens it', await waitForRoot(win, 'App'));
        } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
    }
    {
        const { app, win } = await launch(ws);
        try {
            const tree = await openSolutionExplorer(win);
            check('at the next start App opens again, without asking', await until(async () => await rootName(tree) === 'App', 30) && (await quickItems(win)).length === 0, await rootName(tree));
        } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
    }
});

await part('#142: projects only in subfolders, no solution: the temporary solution', async () => {
    const ws = workspace('loose');
    mkdirSync(join(ws.folder, 'src'));
    project(join(ws.folder, 'src'), 'Api');
    project(join(ws.folder, 'src'), 'Worker');
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        const first = async () => (await tree.locator('.tree-node').first().innerText({ timeout: 2000 }).catch(() => '')).replace(/\s+/g, ' ').trim();
        check('the folder opens as the temporary solution "loose (not saved)"', await until(async () => /^loose \(not saved\)/.test(await first()), 30), await first());
        await expandPath(win, tree, ['loose (not saved)']);
        check('with both projects', await until(async () => await rowByName(tree, 'Api').count() > 0 && await rowByName(tree, 'Worker').count() > 0, 15),
            JSON.stringify(await tree.locator('.tree-node').allInnerTexts()));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

await part('#142: an empty folder: no notification', async () => {
    const ws = workspace('nothing');
    const { app, win } = await launch(ws);
    try {
        const tree = await emptySolutionExplorer(win);
        check('the Solution Explorer shows its empty state', !!tree);
        const toast = await waitForToast(win, /No solution found/, 8);
        check('no "No solution found" notification', !toast, toast && await toast.innerText({ timeout: 2000 }).catch(() => ''));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

await part('two solutions: the pick, remembered, Open Solution... and Browse...', async () => {
    const ws = workspace('two');
    project(ws.folder, 'Alpha');
    project(ws.folder, 'Beta');
    slnx(ws.folder, 'Alpha.slnx', ['Alpha/Alpha.csproj']);
    slnx(ws.folder, 'Beta.slnx', ['Beta/Beta.csproj']);
    // A solution outside the workspace, for Browse...
    const outside = join(ws.work, 'elsewhere');
    mkdirSync(outside);
    project(outside, 'Gamma');
    slnx(outside, 'Gamma.slnx', ['Gamma/Gamma.csproj']);
    {
        const { app, win } = await launch(ws);
        try {
            // The pick comes when the Solution Explorer looks for the solution
            const tab = win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])');
            await tab.waitFor({ timeout: 30000 });
            // The extension shows the Solution Explorer at the start: the tab is clicked only when it did not, and not while the pick is
            // up (a click into the workbench closes a quick pick: the empty state "No solution in this folder" and items [] in run
            // 50423272510, where the click came as the view was being shown)
            const listed = async () => (await quickItems(win)).some(i => /Beta\.slnx/.test(i));
            if (!await until(listed, 15) && (await tab.getAttribute('aria-expanded')) !== 'true') await tab.click();
            const items = await until(listed, 30) ? await quickItems(win) : [];
            const title = await win.locator('.quick-input-widget .quick-input-title').innerText().catch(() => '');
            check('two solutions: a pick lists both', items.some(i => /^Alpha\.slnx/.test(i)) && items.some(i => /^Beta\.slnx/.test(i)), JSON.stringify(items));
            check('titled Multiple Solution Files Found', /Multiple Solution Files Found/.test(title), title);
            await pickQuick(win, /^Beta\.slnx/);
            check('picking Beta opens it', await waitForRoot(win, 'Beta'));
        } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
    }
    {
        const { app, win } = await launch(ws);
        try {
            const tree = await openSolutionExplorer(win);
            await settle(win, tree, 1500);
            check('at the next start Beta opens again without asking', await rootName(tree) === 'Beta' && (await quickItems(win)).length === 0, `${await rootName(tree)} ${JSON.stringify(await quickItems(win))}`);
            await runCommand(win, '.NET: Open Solution...');
            const items = await until(async () => (await quickItems(win)).some(i => /Browse/.test(i)), 15) ? await quickItems(win) : [];
            check('.NET: Open Solution... lists both, Beta as open now, and Browse...', items.some(i => /^Alpha\.slnx/.test(i)) && items.some(i => /^Beta\.slnx.*Open now/.test(i)) && items.some(i => /Browse\.\.\./.test(i)), JSON.stringify(items));
            await pickQuick(win, /^Alpha\.slnx/);
            check('picking Alpha switches the tree to it', await waitForRoot(win, 'Alpha'));
            await runCommand(win, '.NET: Open Solution...');
            await pickQuick(win, /Browse\.\.\./);
            await answerFileDialog(win, join(outside, 'Gamma.slnx'));
            check('Browse... opens a solution outside the folder (Gamma)', await waitForRoot(win, 'Gamma'));
        } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
    }
});

// #212: Escape on the pick left the tree empty (right), but the pick came back whenever a project or solution file changed
await part('two solutions: Escape on the pick, not asked again on a refresh', async () => {
    const ws = workspace('escape');
    project(ws.folder, 'Alpha');
    project(ws.folder, 'Beta');
    slnx(ws.folder, 'Alpha.slnx', ['Alpha/Alpha.csproj']);
    slnx(ws.folder, 'Beta.slnx', ['Beta/Beta.csproj']);
    const { app, win } = await launch(ws);
    try {
        const tab = win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])');
        await tab.waitFor({ timeout: 30000 });
        const listed = async () => (await quickItems(win)).some(i => /Beta\.slnx/.test(i));
        if (!await until(listed, 15) && (await tab.getAttribute('aria-expanded')) !== 'true') await tab.click();
        check('two solutions: the pick shows', await until(listed, 30));
        // Escape where the pick has the focus (Windows CI, run 51767686614: the pick was there after the change; an Escape that went
        // elsewhere would leave it open): pressed again in its input while it shows
        const pickShown = () => win.locator('.quick-input-widget').isVisible().catch(() => false);
        await win.keyboard.press('Escape');
        for (let i = 0; i < 3 && !await until(async () => !await pickShown(), 3); i++) {
            console.log('      the pick still shows after Escape: Escape in its input');
            await win.locator('.quick-input-widget .quick-input-box input').click({ timeout: 2000 }).catch(() => {});
            await win.keyboard.press('Escape');
        }
        check('Escape: the Solution Explorer shows its empty state', !!await emptySolutionExplorer(win));
        // a project file and a solution file change: the tree refreshes; the pick must not come back
        writeFileSync(join(ws.folder, 'Alpha/Alpha.csproj'), readFileSync(join(ws.folder, 'Alpha/Alpha.csproj'), 'utf8').replace('</Project>', '<!-- changed -->\n</Project>'));
        slnx(ws.folder, 'Beta.slnx', ['Beta/Beta.csproj', 'Alpha/Alpha.csproj']);
        const back = await until(() => win.locator('.quick-input-widget').isVisible(), 10);
        check('a changed project or solution file does not bring the pick back', !back, `${JSON.stringify(await quickItems(win))}${back ? `\n${discoveryLog(ws.work)}` : ''}`);
        if (back) await win.keyboard.press('Escape');
        // a third solution appears: asked again, with it
        slnx(ws.folder, 'Gamma.slnx', ['Alpha/Alpha.csproj']);
        const again = await until(async () => (await quickItems(win)).some(i => /^Gamma\.slnx/.test(i)), 30);
        check('a new solution file in the folder: asked again, with it', again, JSON.stringify(await quickItems(win)));
        if (again) await pickQuick(win, /^Gamma\.slnx/);
        check('picking Gamma opens it', await waitForRoot(win, 'Gamma'));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

/** The extension log's lines of the solution discovery (which pick was shown, and why), for a failure's detail */
function discoveryLog(work) {
    const lines = [];
    const walk = dir => {
        for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
            const full = join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.name.endsWith('.log') && /shinobi/i.test(full)) lines.push(...readFileSync(full, 'utf8').split('\n').filter(line => /SolutionDiscovery|Several solutions|closed without a choice/.test(line)));
        }
    };
    walk(join(work, 'profile', 'logs'));
    return lines.join('\n') || '(no discovery lines in the logs)';
}

/** Creates a solution with the wizard of .NET: Create New Project... (Console App); `sameDirectory` ticks the layout box. Returns the location shown */
async function createNewProject(win, name, { sameDirectory = false, start } = {}) {
    // The wizard's frame, once its templates are read (dotnet new in a new home folder takes a while the first time)
    let wiz;
    const wizard = seconds => until(async () => {
        for (const frame of win.frames().filter(f => f.url().includes('fake.html'))) {
            if (await frame.getByPlaceholder('Search templates').count() > 0) { wiz = frame; return true; }
        }
        return false;
    }, seconds);
    // From the palette; run again when the command was not there yet (the extension still starting)
    for (let attempt = 1; attempt <= 3 && !wiz; attempt++) {
        if (start && attempt === 1) await start().catch(() => runCommand(win, '.NET: Create New Project...')); else await runCommand(win, '.NET: Create New Project...');
        await wizard(attempt === 3 ? 180 : 60);
    }
    if (!wiz) throw new Error('the Create a New Project wizard did not open');
    await wiz.getByPlaceholder('Search templates').fill('Console App');
    await win.waitForTimeout(800);
    await wiz.locator('[role=listbox] [role=option]').filter({ hasText: /^Console App/ }).first().click();
    await wiz.getByRole('button', { name: 'Next' }).click();
    await wiz.locator('#name').waitFor({ timeout: 20000 });
    await wiz.locator('#name').fill(name);
    if (sameDirectory) await wiz.locator('#same-directory').check();
    const location = await wiz.locator('#location').inputValue();
    await wiz.getByRole('button', { name: 'Create', exact: true }).click();
    return location;
}
const solutionFileIn = dir => existsSync(dir) ? readdirSync(dir).find(f => /\.slnx?$/.test(f)) : undefined;

await part('Create New Project... in an open folder (both layouts)', async () => {
    const ws = workspace('empty');
    isolateHome(ws);
    // Something that is no .NET file, so the folder is not empty
    writeFileSync(join(ws.folder, 'notes.md'), '# notes\n');
    const { app, win } = await launch(ws);
    try {
        // The Solution Explorer finds nothing and offers to open or create a solution in its empty state (no notification since #142)
        const empty = await emptySolutionExplorer(win);
        check('no solution: the empty state offers to open or create one', !!empty && await empty.getByRole('button', { name: 'Create New Project...' }).count() === 1);
        const location = await createNewProject(win, 'Hello', { start: empty && (() => empty.getByRole('button', { name: 'Create New Project...' }).click({ timeout: 5000 })) });
        check('the location is the opened folder', samePath(location, ws.folder), location);
        // Visual Studio's spelling, not VS Code's c:\... (#65)
        if (process.platform === 'win32') check('with the drive letter in upper case', /^[A-Z]:\\/.test(location), location);
        const dir = join(ws.folder, 'Hello');
        check('a solution folder Hello with the solution and the project folder Hello/Hello', await until(() => !!solutionFileIn(dir) && existsSync(join(dir, 'Hello', 'Hello.csproj')), 180), JSON.stringify(existsSync(dir) ? readdirSync(dir) : []));
        check('opens in this window: the tree shows Hello', await waitForRoot(win, 'Hello', 60));

        // From the palette
        await createNewProject(win, 'Same', { sameDirectory: true });
        const same = join(ws.folder, 'Same');
        check('"Place solution and project in the same directory": solution and Same.csproj in one folder', await until(() => !!solutionFileIn(same) && existsSync(join(same, 'Same.csproj')), 180), JSON.stringify(existsSync(same) ? readdirSync(same) : []));
        check('and the tree switches to Same', await waitForRoot(win, 'Same', 60));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

await part('Create New Project... in an empty window', async () => {
    const ws = workspace('unused');
    const home = isolateHome(ws);
    const { app, win } = await launch({ work: ws.work, folder: null });
    try {
        const location = await createNewProject(win, 'Fresh');
        check('the location is the home folder', location === home, location);
        const dir = join(home, 'Fresh');
        check('the solution is created there', await until(() => !!solutionFileIn(dir) && existsSync(join(dir, 'Fresh', 'Fresh.csproj')), 180), JSON.stringify(existsSync(dir) ? readdirSync(dir) : []));
        // The window opens the solution's folder (it reloads, or another window takes it)
        let opened;
        check('the window opens the solution\'s folder', await until(async () => {
            for (const page of app.windows()) if (/Fresh/.test(await windowTitle(page))) { opened = page; return true; }
            return false;
        }, 60), JSON.stringify(await Promise.all(app.windows().map(windowTitle))));
        if (opened) check('and shows the solution Fresh', await waitForRoot(opened, 'Fresh', 90));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

await part('multi-root workspace: the solution in the second folder', async () => {
    const ws = workspace('multi');
    const docs = join(ws.folder, 'docs');
    const code = join(ws.folder, 'code');
    mkdirSync(docs);
    writeFileSync(join(docs, 'readme.md'), '# docs\n');
    mkdirSync(code);
    project(code, 'Tool');
    slnx(code, 'Tool.slnx', ['Tool/Tool.csproj']);
    const file = join(ws.folder, 'both.code-workspace');
    writeFileSync(file, JSON.stringify({ folders: [{ path: 'docs' }, { path: 'code' }] }, null, 2));
    const { app, win } = await launch({ work: ws.work, folder: file });
    try {
        const tree = await openSolutionExplorer(win);
        check('the solution of the second folder opens', await until(async () => await rootName(tree) === 'Tool', 30), await rootName(tree));
        await expandPath(win, tree, ['Tool']);
        await settle(win, tree, 2000);
        const launchJson = join(code, '.vscode', 'launch.json');
        check('no launch.json before F5', !existsSync(launchJson));
        // No startup project yet: the status bar's "Set Startup Project" lists the startable projects
        const item = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
        check('the status bar offers Set Startup Project', await until(async () => /Set Startup Project/.test(await item.innerText({ timeout: 1000 })), 30), await item.innerText().catch(() => ''));
        await item.click();
        await pickQuick(win, /^Tool/, 60);
        check('choosing Tool writes .vscode/launch.json in the solution\'s folder (the second)', await until(() => existsSync(launchJson), 60));
        check('with the Startup configuration of Tool', existsSync(launchJson) && /"Startup"/.test(readFileSync(launchJson, 'utf8')) && /Tool/.test(readFileSync(launchJson, 'utf8')), existsSync(launchJson) ? readFileSync(launchJson, 'utf8').slice(0, 300) : '');
        check('and tasks.json next to it', existsSync(join(code, '.vscode', 'tasks.json')));
        check('nothing in the first folder or next to the workspace file', !existsSync(join(docs, '.vscode')) && !existsSync(join(ws.folder, '.vscode')));
        // No C# extension here: F5 asks for one and starts nothing (since the first-run work); Ctrl+F5 runs without it and builds
        // with the task of the second folder
        await win.locator('.part.sidebar').click({ position: { x: 150, y: 400 } }).catch(() => {});
        await win.keyboard.press('F5');
        const ask = await modal(win, 30);
        check('F5 without a C# extension asks for one', /C# extension/.test(ask?.text ?? ''), ask?.text);
        if (ask) await ask.press('Cancel');
        await win.locator('.part.sidebar').click({ position: { x: 150, y: 400 } }).catch(() => {});
        await win.keyboard.press('Control+F5');
        const dll = join(code, 'Tool', 'bin', 'Debug', tfm, 'Tool.dll');
        check('Ctrl+F5 builds the startup project with the task of the second folder', await until(() => existsSync(dll), 240));
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

await part('scale: 100 projects', async () => {
    const ws = workspace('Big');
    const count = 100;
    const names = Array.from({ length: count }, (_, i) => `Lib${String(i + 1).padStart(3, '0')}`);
    mkdirSync(join(ws.folder, 'src'));
    for (const name of names) {
        mkdirSync(join(ws.folder, 'src', name), { recursive: true });
        writeFileSync(join(ws.folder, 'src', name, `${name}.csproj`), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`);
        writeFileSync(join(ws.folder, 'src', name, 'Class1.cs'), `namespace ${name};\n\npublic class Class1 { }\n`);
    }
    writeSln(ws, 'Big.sln', { src: names.map(name => `src/${name}/${name}.csproj`) });
    const started = Date.now();
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        const shown = await until(async () => await rootName(tree) === 'Big', 120);
        const loaded = (Date.now() - started) / 1000;
        check(`the solution shows (${loaded.toFixed(1)} s after the start, bound 60 s)`, shown && loaded < 60);
        const expandStart = Date.now();
        await expandPath(win, tree, ['Big', 'src']);
        const all = await until(async () => (await tree.locator('.tree-node.project').count()) === count, 60);
        const expanded = (Date.now() - expandStart) / 1000;
        check(`the solution folder src shows all ${count} projects (${expanded.toFixed(1)} s, bound 20 s)`, all && expanded < 20, String(await tree.locator('.tree-node.project').count()));
        const projectStart = Date.now();
        await expandPath(win, tree, ['Lib100']);
        const files = await until(async () => await rowByName(tree, 'Class1.cs').count() > 0, 60);
        const opened = (Date.now() - projectStart) / 1000;
        check(`the last project opens with its file (${opened.toFixed(1)} s, bound 20 s)`, files && opened < 20);
        console.log(`SCALE  ${count} projects: solution shown ${loaded.toFixed(1)} s after the start, src expanded in ${expanded.toFixed(1)} s, Lib100 in ${opened.toFixed(1)} s`);
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});

await part('a .csproj as argument whose solution is one folder up', async () => {
    const ws = workspace('repo');
    project(ws.folder, 'App');
    writeSln(ws, 'App.sln', { '': ['App/App.csproj'] });
    const csproj = join(ws.folder, 'App', 'App.csproj');
    // What the --new-window launcher of docs/solution-explorer.md runs for a double-click: the file, no folder
    const { app, win } = await launch({ work: ws.work, folder: null }, { args: [csproj] });
    try {
        let opened;
        check('the window opens on the repository folder', await until(async () => {
            for (const page of app.windows()) if (/\brepo\b/.test(await windowTitle(page))) { opened = page; return true; }
            return false;
        }, 60), JSON.stringify(await Promise.all(app.windows().map(windowTitle))));
        if (!opened) return;
        const tree = await openSolutionExplorer(opened);
        check('with the solution App.sln that lists the project', await until(async () => await rootName(tree) === 'App', 60), await rootName(tree));
        check('not a temporary "(not saved)" solution', !/not saved/.test(await tree.locator('body').innerText()), (await tree.locator('body').innerText()).slice(0, 200));
        await expandPath(opened, tree, ['App']);
        check('and its project', await tree.locator('.tree-node.project').count() === 1);
        const modalBox = await modal(opened, 1);
        check('no question on the way', !modalBox, modalBox?.text);
    } catch (e) { await screenshotFailure(win); throw e; } finally { await app.close(); }
});
