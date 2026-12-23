// docs/solution-explorer.md, "Unload and reload projects": an unloaded project is gone for the C# language server too, as in Visual Studio.
// Unload Project on Shop.Core.Tests writes .vs/Contoso/Contoso.slnf (the other projects; a .gitignore of * next to it), points
// dotnet.defaultSolution at it and has the running server open it; that server only adds projects (#64), so Reload Window is offered,
// after which the new server loads the filter without the test project and the project's file is in no project of it; Reload Project
// takes the setting out again, the server opens the solution, and nothing is offered. Needs the C# extension (linked from ~/.vscode-oss or ~/.vscode, as capture.sh does).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, settle, contextMenu, check, part, waitForToast, toasts, clearToasts } from './lib.mjs';

const ws = prepareWorkspace({});
execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
const settings = () => JSON.parse(readFileSync(join(ws.folder, '.vscode/settings.json'), 'utf8') || '{}');
const filter = join(ws.folder, '.vs/Contoso/Contoso.slnf');
const csharpLog = () => { try { return execSync(`grep -rh "LanguageServerProjectSystem" ${ws.work}/profile/logs --include=*C#*.log`).toString(); } catch { return ''; } };
let { app, win } = await launch(ws, { csharp: true });
/** Opens a file with Ctrl+P */
const openFile = async name => {
    await win.keyboard.press('Escape');
    await win.keyboard.press('Control+p');
    await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
    await win.keyboard.type(name);
    await win.waitForTimeout(1200);
    await win.keyboard.press('Enter');
    for (let i = 0; i < 20 && (await win.locator('.tabs-container .tab.active .label-name').first().textContent({ timeout: 1000 }).catch(() => ''))?.trim() !== name; i++) await win.waitForTimeout(500);
};
/** The C# language status of the active editor (the `{}` item's hover): its project context and the open solution */
const projectContext = async () => {
    await win.locator('.statusbar-item[id*="languageStatus"]').first().hover().catch(() => {});
    await win.locator('.hover-language-status').first().waitFor({ timeout: 5000 }).catch(() => {});
    const text = (await win.locator('.hover-language-status').allInnerTexts().catch(() => [])).join(' | ').replace(/\s+/g, ' ');
    await win.mouse.move(800, 300);
    await win.waitForTimeout(300);
    return text;
};
try {
    let tree = await openSolutionExplorer(win);
    await settle(win, tree);
    await expandPath(win, tree, ['Contoso', 'tests']);
    // The server's first load of the whole solution
    for (let i = 0; i < 120 && !/Completed \(re\)load of \d+ project/.test(csharpLog()); i++) await win.waitForTimeout(1000);

    await part('Unload', async () => {
        await contextMenu(win, tree, 'Shop.Core.Tests', ['Unload Project']);
        for (let i = 0; i < 40 && settings()['dotnet.defaultSolution'] !== '.vs/Contoso/Contoso.slnf'; i++) await win.waitForTimeout(250);
        check('dotnet.defaultSolution names .vs/Contoso/Contoso.slnf', settings()['dotnet.defaultSolution'] === '.vs/Contoso/Contoso.slnf', JSON.stringify(settings()));
        const projects = existsSync(filter) ? JSON.parse(readFileSync(filter, 'utf8')).solution.projects : [];
        check('the filter has the other projects, not the unloaded one', projects.length === 8 && !projects.some(p => /Shop\.Core\.Tests\.csproj/.test(p)), JSON.stringify(projects));
        check('with a .gitignore of * next to it', readFileSync(join(ws.folder, '.vs/Contoso/.gitignore'), 'utf8').trim() === '*');
        let loadedFilter = false;
        for (let i = 0; i < 120 && !loadedFilter; i++) { await win.waitForTimeout(1000); loadedFilter = /Loading .*Contoso\.slnf/.test(csharpLog()); }
        check('the running C# language server opens the filter', loadedFilter, csharpLog().split('\n').slice(-6).join('\n'));
        // #64: the running server only adds projects (it keeps Shop.Core.Tests): Reload Window is offered, and the new window's server
        // opens the filter from its start
        const toast = await waitForToast(win, /keeps the projects it has loaded until the window reloads/, 30);
        check('a notification offers Reload Window (the server keeps the projects it has loaded)', !!toast && await toast.getByRole('button', { name: 'Reload Window' }).count() === 1, JSON.stringify(await toasts(win)));
        const loads = csharpLog().split(/Loading .*Contoso\.slnf/).length;
        await toast.getByRole('button', { name: 'Reload Window' }).click();
        await win.waitForTimeout(3000);
        win = app.windows().at(-1);
        await win.waitForLoadState('domcontentloaded');
        tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const fresh = () => csharpLog().split(/Loading .*Contoso\.slnf/).slice(loads).join('\n');
        let completed = false;
        for (let i = 0; i < 180 && !completed; i++) { await win.waitForTimeout(1000); completed = /Completed \(re\)load of \d+ project/.test(fresh()); }
        check('after Reload Window the new server loads the filter', completed, csharpLog().split('\n').slice(-6).join('\n'));
        const loaded = [...fresh().matchAll(/Successfully completed load of (\S+)/g)].map(m => m[1].replace(/^.*[\\/]/, ''));
        check('without the unloaded project', loaded.length > 0 && !loaded.includes('Shop.Core.Tests.csproj'), JSON.stringify(loaded));
        // the effect: a file of the unloaded project is in no project of the server
        await openFile('PriceCalculatorTests.cs');
        let context = '';
        for (let i = 0; i < 10 && !/\S/.test(context); i++) { context = await projectContext(); if (!/\S/.test(context)) await win.waitForTimeout(2000); }
        check('PriceCalculatorTests.cs (Shop.Core.Tests) is in no project of the language server', /\S/.test(context) && !/Shop\.Core\.Tests \(net/.test(context), context);
    });

    await part('Reload', async () => {
        await clearToasts(win);
        await expandPath(win, tree, ['Contoso', 'tests']);
        const opens = csharpLog().split(/Loading .*Contoso\.slnx/).length;
        await contextMenu(win, tree, 'Shop.Core.Tests (unloaded)', ['Reload Project']);
        for (let i = 0; i < 40 && 'dotnet.defaultSolution' in settings(); i++) await win.waitForTimeout(250);
        check('Reload Project takes the setting out again (one solution)', !('dotnet.defaultSolution' in settings()), JSON.stringify(settings()));
        // the server only gains a project: it opens the solution, and no Reload Window is offered
        let opened = false;
        for (let i = 0; i < 30 && !opened; i++) { await win.waitForTimeout(1000); opened = csharpLog().split(/Loading .*Contoso\.slnx/).length > opens; }
        check('the running server opens Contoso.slnx again', opened, csharpLog().split('\n').slice(-4).join('\n'));
        await win.waitForTimeout(2000); // deliberate: no Reload Window notification may come within 2 s (nothing to wait for)
        check('without the Reload Window notification', !(await toasts(win)).some(text => /until the window reloads/.test(text)), JSON.stringify(await toasts(win)));
    });
} finally {
    await app.close();
}
