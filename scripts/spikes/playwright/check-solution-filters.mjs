// Solution filters (.slnf) and Visual Studio's Unload/Reload in the real VS Code (docs/solution-explorer.md):
// - opening Shop.slnf (Shop.Web, Shop.Core) from Open Solution...: only its projects show, the solution row has the funnel and "Shop (2 of 7 projects)"
// - Show / Hide Unloaded Projects on the solution
// - Ctrl+click two unloaded projects, Reload Project: both load, the .slnf file is not touched (the session changes, not the file)
// - Load Direct Dependencies on Shop.Web after Shop.Core was unloaded
// - Save As Solution Filter... writes Web.slnf (paths relative) and the row then says "Web (...)"
// - Build of the solution builds a .slnf (the temporary build filter)
// - Reload Window opens the filter again
// - Unload of a project with a changed open file: the question, Cancel keeps everything; Don't Save closes the tab without another prompt, the file unchanged
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, expandPath, rowByName, rowInfo, rows, settle, check, part, contextMenu,
    pickQuick, answerFileDialog, modal, terminalText, editorTabs, quickInput,
} from './lib.mjs';

const ws = prepareWorkspace({});
const total = (readFileSync(join(ws.folder, 'Contoso.slnx'), 'utf8').match(/<Project /g) ?? []).length;
// Shop.Web references Shop.Core (Shop.Core references Shop.Generators as an analyzer)
const shopFilter = join(ws.folder, 'Shop.slnf');
writeFileSync(shopFilter, JSON.stringify({ solution: { path: 'Contoso.slnx', projects: ['src\\Shop.Web\\Shop.Web.csproj', 'src\\Shop.Core\\Shop.Core.csproj'] } }, null, 2) + '\n');
const shopFilterText = readFileSync(shopFilter, 'utf8');
const others = ['Shop.Generators', 'Shop.Worker', 'Shop.Core.NUnitTests', 'Shop.Core.Tests', 'Shop.Core.XUnit2Tests'];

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
    const ctrlClick = async name => { await rowByName(tree, name).click({ modifiers: ['Control'] }); await win.waitForTimeout(300); };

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
            await win.waitForTimeout(1000);
            text += ' ' + (await terminalText(win)).replace(/\n/g, '');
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
        await win.waitForTimeout(1500);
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
