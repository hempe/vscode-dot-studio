// Solution filters (.slnf) and Visual Studio's Unload/Reload in the real VS Code (docs/solution-explorer.md):
// - opening Shop.slnf (Shop.Web, Shop.Core) from Open Solution...: only its projects show, the solution row has the funnel and "Shop (2 of 9 projects)"
// - Show / Hide Unloaded Projects on the solution
// - Ctrl+click two unloaded projects, Reload Project: both load, the .slnf file is not touched (the session changes, not the file)
// - Load Direct Dependencies on Shop.Web after Shop.Core was unloaded
// - Save As Solution Filter... writes Web.slnf (paths relative) and the row then says "Web (...)"
// - Build of the solution builds a .slnf (the temporary build filter)
// - Reload Window opens the filter again
// - Unload of a project with a changed open file: the question, Cancel keeps everything; Don't Save closes the tab without another prompt, the file unchanged
// - with the C# extension (its own start): the filter loaded in the language server, Ctrl+Shift+B builds only its projects, F12 across them,
//   Reload Window offered for the projects the running server keeps (#64), no Problems of a project left out, a hidden project reloaded
//   (no Reload Window offered) stays after Reload Window
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, expandPath, rowByName, rowInfo, rows, settle, check, part, contextMenu,
    pickQuick, answerFileDialog, modal, terminalText, editorTabs, quickInput, runCommand, clearToasts, screenshotFailure, waitForToast, toasts,
} from './lib.mjs';
import { logText, cursorOnName } from './lib-refactor.mjs';

const ws = prepareWorkspace({});
const total = (readFileSync(join(ws.folder, 'Contoso.slnx'), 'utf8').match(/<Project /g) ?? []).length;
// Shop.Web references Shop.Core (Shop.Core references Shop.Generators as an analyzer)
const shopFilter = join(ws.folder, 'Shop.slnf');
writeFileSync(shopFilter, JSON.stringify({ solution: { path: 'Contoso.slnx', projects: ['src\\Shop.Web\\Shop.Web.csproj', 'src\\Shop.Core\\Shop.Core.csproj'] } }, null, 2) + '\n');
const shopFilterText = readFileSync(shopFilter, 'utf8');
const others = ['Shop.Api', 'Shop.Generators', 'Shop.Storefront', 'Shop.Worker', 'Shop.Core.NUnitTests', 'Shop.Core.Tests', 'Shop.Core.XUnit2Tests'];

let { app, win } = await launch(ws);
try {
    let tree = await openSolutionExplorer(win);
    await settle(win, tree);
    const solutionRow = () => rowByName(tree, 'Contoso');
    const solutionText = async () => (await solutionRow().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
    const names = async () => (await rows(tree)).map(row => row.name);
    const until = async (fn, seconds = 15) => { for (let i = 0; i < seconds * 4; i++) { if (await fn()) return true; await win.waitForTimeout(250); } return false; };
    const openAll = async () => { await expandPath(win, tree, ['Contoso', 'src']); await expandPath(win, tree, ['Contoso', 'tests']); await settle(win, tree, 1000); };
    // Ctrl+click: the multi-selection
    // A command from the palette, picked by its exact title (the first match after typing can be another command)
    const palette = async title => {
        await win.keyboard.press('Control+Shift+p');
        await quickInput(win);
        await win.keyboard.type(title);
        await pickQuick(win, new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
    };
    const ctrlClick = async name => { await rowByName(tree, name).click({ modifiers: ['ControlOrMeta'] }); await win.waitForTimeout(300); };

    await part('open a filter', async () => {
        await palette('.NET: Open Solution...');
        await pickQuick(win, /^Shop\.slnf/);
        check('the solution row says "Shop (2 of N projects)"', await until(async () => (await solutionText()).includes(`Shop (2 of ${total} projects)`), 30), await solutionText());
        await openAll();
        const shown = await names();
        check('Shop.Web and Shop.Core show', shown.includes('Shop.Web') && shown.includes('Shop.Core'), JSON.stringify(shown));
        check('the projects outside the filter are hidden', others.every(name => !shown.some(row => row.startsWith(name))), JSON.stringify(shown));
        check('the solution row has the funnel', await solutionRow().locator('.codicon-filter').count() > 0, await solutionRow().evaluate(e => e.outerHTML.slice(0, 600)).catch(() => ''));
    });

    await part('show and hide unloaded', async () => {
        await contextMenu(win, tree, 'Contoso', ['Show Unloaded Projects']);
        await until(async () => (await names()).includes('Shop.Worker (unloaded)'));
        await openAll();
        const shown = await names();
        check('Show Unloaded Projects: the hidden ones show as "(unloaded)"', others.every(name => shown.includes(`${name} (unloaded)`)), JSON.stringify(shown));
        await contextMenu(win, tree, 'Contoso', ['Hide Unloaded Projects']);
        const gone = await until(async () => !(await names()).some(row => row.endsWith('(unloaded)')));
        check('Hide Unloaded Projects: gone again', gone, JSON.stringify(await names()));
    });

    await part('reload two', async () => {
        await contextMenu(win, tree, 'Contoso', ['Show Unloaded Projects']);
        await until(async () => (await names()).includes('Shop.Worker (unloaded)'));
        await openAll();
        await rowByName(tree, 'Shop.Generators (unloaded)').click();
        await win.waitForTimeout(300);
        await ctrlClick('Shop.Worker (unloaded)');
        await contextMenu(win, tree, 'Shop.Worker (unloaded)', ['Reload Project']);
        const loaded = await until(async () => { const shown = await names(); return shown.includes('Shop.Worker') && shown.includes('Shop.Generators'); }, 20);
        await settle(win, tree, 1000);
        const worker = await rowInfo(tree, 'Shop.Worker');
        const generators = await rowInfo(tree, 'Shop.Generators');
        check('Ctrl+click two unloaded projects, Reload Project: both load', loaded, JSON.stringify(await names()));
        check('both can be expanded', !!worker?.expandable && !!generators?.expandable, JSON.stringify({ worker, generators }));
        check('the row says 4 of N', (await solutionText()).includes(`Shop (4 of ${total} projects)`), await solutionText());
        check('Shop.slnf is byte-identical', readFileSync(shopFilter, 'utf8') === shopFilterText, readFileSync(shopFilter, 'utf8'));
    });

    await part('load direct dependencies', async () => {
        await openAll();
        await contextMenu(win, tree, 'Shop.Core', ['Unload Project']);
        check('Shop.Core unloaded', await until(async () => (await names()).includes('Shop.Core (unloaded)')), JSON.stringify(await names()));
        await contextMenu(win, tree, 'Shop.Web', ['Load Direct Dependencies']);
        const back = await until(async () => (await names()).includes('Shop.Core'), 20);
        check('Load Direct Dependencies on Shop.Web loads Shop.Core again', back && !(await names()).includes('Shop.Core (unloaded)'), JSON.stringify(await names()));
    });

    const webFilter = join(ws.folder, 'Web.slnf');
    await part('save as filter', async () => {
        await contextMenu(win, tree, 'Contoso', ['Save As Solution Filter...']);
        await answerFileDialog(win, webFilter);
        check('Web.slnf is written', await until(() => existsSync(webFilter)), webFilter);
        const json = existsSync(webFilter) ? JSON.parse(readFileSync(webFilter, 'utf8')) : {};
        const projects = (json.solution?.projects ?? []).map(p => p.replace(/\\/g, '/')).sort();
        const expected = ['src/Shop.Core/Shop.Core.csproj', 'src/Shop.Generators/Shop.Generators.csproj', 'src/Shop.Web/Shop.Web.csproj', 'src/Shop.Worker/Shop.Worker.csproj'];
        check('it lists the loaded projects relative to the solution', JSON.stringify(projects) === JSON.stringify(expected), JSON.stringify(json));
        check('and the solution relative to the filter', json.solution?.path === 'Contoso.slnx', JSON.stringify(json));
        check('the solution row now says "Web (4 of N projects)"', await until(async () => (await solutionText()).includes(`Web (4 of ${total} projects)`)), await solutionText());
    });

    await part('filtered build', async () => {
        await contextMenu(win, tree, 'Contoso', ['Build']);
        // Everything the terminal showed while polling: on Windows the build output scrolls the command line out of view quickly
        let text = '';
        await until(async () => { text += ' ' + (await terminalText(win)).replace(/\n/g, ''); return /dotnet(\.exe)? build[^\n]*\.slnf/i.test(text); }, 60);
        if (!/dotnet(\.exe)? build[^\n]*\.slnf/i.test(text)) {
            // Not seen while polling: the command line is at the top of the terminal's scrollback
            await palette('Terminal: Scroll to Top');
            const seen = async () => text + ' ' + (await terminalText(win)).replace(/\n/g, '');
            await until(async () => /dotnet(\.exe)? build[^\n]*\.slnf/i.test(await seen()), 5);
            text = await seen();
        }
        check('the build task builds a .slnf', /dotnet(\.exe)? build[^\n]*\.slnf/i.test(text), text.slice(0, 600));
        // The build itself runs on in the terminal; nothing below needs its result
    });

    await part('reload window', async () => {
        await palette('Developer: Reload Window');
        await win.waitForTimeout(3000);
        win = app.windows().at(-1);
        await win.waitForLoadState('domcontentloaded');
        tree = await openSolutionExplorer(win);
        await settle(win, tree);
        check('after Reload Window the filter is open again', await until(async () => / \(\d+ of \d+ projects\)/.test(await solutionText()), 30), await solutionText());
        console.log(`note: after the reload the row says "${await solutionText()}"`);
    });

    await part('unload with a changed file', async () => {
        const product = join(ws.folder, 'src/Shop.Core/Catalog/Product.cs');
        const productText = readFileSync(product, 'utf8');
        await win.keyboard.press('Control+p');
        await quickInput(win);
        await win.keyboard.type('Catalog/Product.cs');
        await win.waitForTimeout(1200);
        await win.keyboard.press('Enter');
        check('Product.cs opens', await until(async () => (await editorTabs(win)).includes('Product.cs')), JSON.stringify(await editorTabs(win)));
        await win.locator('.editor-group-container.active .monaco-editor .view-lines').first().click();
        await win.keyboard.press('Control+End');
        await win.keyboard.type('// changed\n');
        const tab = win.locator('.tabs-container .tab', { hasText: 'Product.cs' }).first();
        const dirty = () => tab.evaluate(e => e.classList.contains('dirty')).catch(() => false);
        check('the editor is dirty', await until(dirty), await tab.evaluate(e => e.className).catch(() => ''));

        await openAll();
        await contextMenu(win, tree, 'Shop.Core', ['Unload Project']);
        let question = await modal(win, 8);
        check('Unload asks about the unsaved file', !!question && /Shop\.Core has unsaved changes in 1 file/.test(question.text), question?.text);
        if (question) await question.press('Cancel');
        await win.waitForTimeout(1500); // deliberate: Cancel changes nothing, so there is no state to wait for
        check('Cancel: Shop.Core stays loaded', (await names()).includes('Shop.Core'), JSON.stringify(await names()));
        check('the editor stays open and dirty', (await editorTabs(win)).includes('Product.cs') && await dirty(), JSON.stringify(await editorTabs(win)));

        await contextMenu(win, tree, 'Shop.Core', ['Unload Project']);
        question = await modal(win, 8);
        check('the question again', !!question, question?.text);
        if (question) await question.press("Don't Save");
        const second = await modal(win, 4);
        check("Don't Save: no second prompt of VS Code", !second, second?.text);
        if (second) await second.press('Cancel');
        check('Shop.Core is unloaded', await until(async () => (await names()).some(row => row === 'Shop.Core (unloaded)') || !(await names()).includes('Shop.Core'), 15), JSON.stringify(await names()));
        check('the Product.cs tab is closed', await until(async () => !(await editorTabs(win)).includes('Product.cs')), JSON.stringify(await editorTabs(win)));
        check('the file on disk is unchanged', readFileSync(product, 'utf8') === productText, readFileSync(product, 'utf8').slice(-200));
    });
} finally {
    await app.close();
}

// manual-testing.md, "Solution filters (1.3.0) with a team's real .slnf", the parts with the C# extension: Shop.slnf opened (the language server gets
// the filter of the loaded projects, as for Unload Project), with full-solution diagnostics and a warning in a file of Shop.Core and of Shop.Worker (left out):
// the running server keeps the projects it loaded at its start (#64), so Reload Window is offered and the new window's server loads only
// the filter's; Build (Ctrl+Shift+B) builds Shop.Web and Shop.Core and not the projects left out; F12 in Shop.Web lands in Shop.Core; the Problems panel has
// Shop.Core's warning and none of Shop.Worker; Reload Project of the hidden Shop.Worker (Show Unloaded Projects) stays after Reload Window.
await part('with the C# extension', async () => {
    const warn = (ns, cls) => `namespace ${ns};\n\npublic class ${cls}\n{\n    public void Run()\n    {\n        int unused;\n    }\n}\n`;
    const ws = prepareWorkspace({
        'dotnet.backgroundAnalysis.compilerDiagnosticsScope': 'fullSolution',
        'dotnet.backgroundAnalysis.analyzerDiagnosticsScope': 'fullSolution',
    }, {
        'Shop.slnf': shopFilterText,
        'src/Shop.Core/Catalog/CoreWarning.cs': warn('Shop.Core.Catalog', 'CoreWarning'),
        'src/Shop.Worker/WorkerWarning.cs': warn('Shop.Worker', 'WorkerWarning'),
        'src/Shop.Web/UsesCore.cs': 'using Shop.Core.Catalog;\n\nnamespace Shop.Web;\n\npublic class UsesCore\n{\n    public ProductDto? Dto { get; set; }\n}\n',
    });
    execFileSync('dotnet', ['restore', 'Contoso.slnx', '-nologo', '-v', 'q'], { cwd: ws.folder, stdio: 'ignore' });
    let { app, win } = await launch(ws, { csharp: true });
    try {
        let tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const solutionText = async () => (await rowByName(tree, 'Contoso').innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
        const names = async () => (await rows(tree)).map(row => row.name);
        const until = async (fn, seconds = 15) => { for (let i = 0; i < seconds * 4; i++) { if (await fn()) return true; await win.waitForTimeout(250); } return false; };
        const csharpLog = () => logText(ws, 'C#');
        await runCommand(win, '.NET: Open Solution...');
        await pickQuick(win, /^Shop\.slnf/);
        check('C#: Shop.slnf opens ("Shop (2 of N projects)")', await until(async () => (await solutionText()).includes(`Shop (2 of ${total} projects)`), 30), await solutionText());
        // A filter's left-out projects are unloaded projects, which the language server gets as its own filter of the loaded ones
        // (.vs/Contoso/Contoso.slnf, as for Unload Project), without a question
        // this run's load of the filter (the profile template's copy brings the logs of the run that made it); a server that has the projects
        // already logs no "Completed (re)load" for a filter that only leaves some out
        const serverFilter = join(ws.folder, '.vs', 'Contoso', 'Contoso.slnf');
        check('C#: the language server opens the filter of the loaded projects (.vs/Contoso/Contoso.slnf)', await until(() => csharpLog().includes(`Loading ${serverFilter}`), 180), csharpLog().split('\n').slice(-6).join('\n'));
        const serverProjects = existsSync(serverFilter) ? JSON.parse(readFileSync(serverFilter, 'utf8')).solution.projects.map(p => p.replace(/\\/g, '/')).sort() : [];
        check('C#: with Shop.Web and Shop.Core, not Shop.Worker', JSON.stringify(serverProjects) === JSON.stringify(['src/Shop.Core/Shop.Core.csproj', 'src/Shop.Web/Shop.Web.csproj']), JSON.stringify(serverProjects));

        // #64: the running server (it loaded all of Contoso.slnx at its start) only adds projects: it keeps Shop.Worker until the window
        // reloads, which a notification offers; the new window's server opens the filter (dotnet.defaultSolution) and only its projects
        await part('C#: Reload Window for the projects the server keeps', async () => {
            const toast = await waitForToast(win, /keeps the projects it has loaded until the window reloads/, 30);
            check('C#: a notification offers Reload Window (the server keeps the projects it has loaded)', !!toast && await toast.getByRole('button', { name: 'Reload Window' }).count() === 1, JSON.stringify(await toasts(win)));
            const loads = csharpLog().split(`Loading ${serverFilter}`).length;
            await toast.getByRole('button', { name: 'Reload Window' }).click();
            await win.waitForTimeout(3000);
            win = app.windows().at(-1);
            await win.waitForLoadState('domcontentloaded');
            tree = await openSolutionExplorer(win);
            await settle(win, tree);
            check('C#: after Reload Window "Shop (2 of N projects)"', await until(async () => (await solutionText()).includes(`Shop (2 of ${total} projects)`), 30), await solutionText());
            // The new server's load of the filter, from its start: the projects it loads are listed until "Completed (re)load"
            const fresh = () => csharpLog().split(`Loading ${serverFilter}`).slice(loads).join('\n');
            check('C#: the new server loads the filter', await until(() => /Completed \(re\)load of \d+ project/.test(fresh()), 180), csharpLog().split('\n').slice(-6).join('\n'));
            const loaded = [...fresh().matchAll(/Successfully completed load of (\S+)/g)].map(m => m[1].replace(/^.*[\\/]/, '')).sort();
            check('C#: with Shop.Web and Shop.Core, not Shop.Worker', loaded.includes('Shop.Core.csproj') && loaded.includes('Shop.Web.csproj') && !loaded.includes('Shop.Worker.csproj'), JSON.stringify(loaded));
        });

        await part('C#: build', async () => {
            await clearToasts(win);
            await win.keyboard.press('Control+Shift+b');
            let text = '';
            const done = await until(async () => { text += '\n' + (await terminalText(win)); return /\d+ Error\(s\)|Build FAILED|Terminal will be reused/.test(text); }, 240);
            // The build filter the task builds (its command line): the projects it lists are what is built. Windows names the program
            // `C:\Program Files\dotnet\dotnet.EXE` (run 50408482202): the extension is matched in any case
            const filterPath = /dotnet(?:\.exe)? build (\S+\.slnf)/i.exec(text.replace(/\n/g, ''))?.[1];
            const filterProjects = filterPath && existsSync(filterPath) ? JSON.parse(readFileSync(filterPath, 'utf8')).solution.projects.map(p => p.replace(/\\/g, '/')).sort() : [];
            check('C#: Ctrl+Shift+B builds a filter of Shop.Core and Shop.Web', done && JSON.stringify(filterProjects) === JSON.stringify(['src/Shop.Core/Shop.Core.csproj', 'src/Shop.Web/Shop.Web.csproj']), `${filterPath} ${JSON.stringify(filterProjects)} ${text.slice(-600)}`);
            check('C#: the build succeeds (0 errors)', /\b0 Error\(s\)/.test(text), text.slice(-600));
            const built = [...new Set([...text.matchAll(/^\s*([\w.]+) -> /gm)].map(m => m[1]))];
            console.log(`note: project lines seen in the terminal: ${JSON.stringify(built)}`);
            check('C#: no project line of the projects left out (Shop.Worker, the tests; Shop.Generators only as Shop.Core\'s analyzer)', built.length > 0 && !built.some(name => /Shop\.Worker|Tests$/.test(name)), JSON.stringify(built));
        });

        await part('C#: go to definition', async () => {
            let landed = false;
            for (let attempt = 1; attempt <= 6 && !landed; attempt++) {
                await cursorOnName(win, ws, 'src/Shop.Web/UsesCore.cs', 'public ProductDto? Dto', 'ProductDto');
                await win.keyboard.press('F12');
                landed = await until(async () => (await win.locator('.tabs-container .tab.active .label-name').first().textContent({ timeout: 1000 }).catch(() => ''))?.trim() === 'Product.cs', 10);
                if (!landed) await win.waitForTimeout(5000); // deliberate: the pause of the retry loop above (the server may still be loading)
            }
            check('C#: F12 on ProductDto in Shop.Web opens Shop.Core\'s Product.cs', landed, JSON.stringify(await editorTabs(win)));
        });

        await part('C#: problems', async () => {
            await win.keyboard.press('Control+Shift+m');
            // The panel's list draws only the rows in view: its filter narrows it to one file's entries
            const filter = win.locator('.part.panel .viewpane-filter input, .part.panel .markers-panel-action-filter input').first();
            const problems = async file => { await filter.fill(file); await win.waitForTimeout(500); return win.locator('.markers-panel .monaco-list-row').allTextContents(); };
            // the server's own entry (the build's names the project file): its full-solution analysis has run
            const live = rows => rows.some(row => /CS0168/.test(row) && !/\.csproj\]/.test(row));
            check('C#: the Problems panel has the language server\'s warning of Shop.Core (CoreWarning.cs)', await until(async () => live(await problems('CoreWarning.cs')), 120), JSON.stringify(await problems('CoreWarning.cs')));
            // the server analyses project by project; before #64's Reload Window Shop.Worker's came within a second of Shop.Core's
            await win.waitForTimeout(5000); // deliberate: no entry of Shop.Worker may come within 5 s (nothing to wait for)
            check('C#: and none of Shop.Worker, which the filter leaves out (WorkerWarning.cs)', (await problems('WorkerWarning.cs')).length === 0, JSON.stringify(await problems('WorkerWarning.cs')));
            await filter.fill('');
            await win.keyboard.press('Control+Shift+m');
        });

        await part('C#: reload a hidden project, Reload Window', async () => {
            await contextMenu(win, tree, 'Contoso', ['Show Unloaded Projects']);
            await expandPath(win, tree, ['Contoso', 'src']);
            await until(async () => (await names()).includes('Shop.Worker (unloaded)'));
            await clearToasts(win);
            const opens = csharpLog().split(`Loading ${serverFilter}`).length;
            await contextMenu(win, tree, 'Shop.Worker (unloaded)', ['Reload Project']);
            check('C#: Reload Project of the hidden Shop.Worker: "Shop (3 of N)"', await until(async () => (await solutionText()).includes(`Shop (3 of ${total} projects)`), 20), await solutionText());
            // the server only gains a project: it opens the new filter, and no Reload Window is offered
            check('C#: the server opens the filter with Shop.Worker', await until(() => csharpLog().split(`Loading ${serverFilter}`).length > opens, 30), csharpLog().split('\n').slice(-4).join('\n'));
            await win.waitForTimeout(2000); // deliberate: no Reload Window notification may come within 2 s (nothing to wait for)
            check('C#: without the Reload Window notification', !(await toasts(win)).some(text => /until the window reloads/.test(text)), JSON.stringify(await toasts(win)));
            await runCommand(win, 'Developer: Reload Window');
            await win.waitForTimeout(3000);
            win = app.windows().at(-1);
            await win.waitForLoadState('domcontentloaded');
            tree = await openSolutionExplorer(win);
            await settle(win, tree);
            check('C#: after Reload Window still "Shop (3 of N projects)"', await until(async () => (await solutionText()).includes(`Shop (3 of ${total} projects)`), 30), await solutionText());
            await expandPath(win, tree, ['Contoso', 'src']);
            check('C#: with Shop.Worker loaded', await until(async () => (await names()).includes('Shop.Worker')), JSON.stringify(await names()));
            check('C#: Shop.slnf is byte-identical', readFileSync(join(ws.folder, 'Shop.slnf'), 'utf8') === shopFilterText, readFileSync(join(ws.folder, 'Shop.slnf'), 'utf8'));
        });
    } finally {
        await screenshotFailure(win);
        await app.close();
    }
});
