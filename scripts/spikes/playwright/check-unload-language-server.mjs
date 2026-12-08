// docs/solution-explorer.md, "Unload and reload projects": an unloaded project is gone for the C# language server too, as in Visual Studio.
// Unload Project on Shop.Core.Tests writes .vs/Contoso/Contoso.slnf (the other projects; a .gitignore of * next to it), points
// dotnet.defaultSolution at it and restarts the server, which loads the filter without the test project; Reload Project takes the
// setting out again. Needs the C# extension (linked from ~/.vscode-oss or ~/.vscode, as capture.sh does).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, settle, contextMenu, check, part } from './lib.mjs';

const ws = prepareWorkspace({});
execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
const settings = () => JSON.parse(readFileSync(join(ws.folder, '.vscode/settings.json'), 'utf8') || '{}');
const filter = join(ws.folder, '.vs/Contoso/Contoso.slnf');
const csharpLog = () => { try { return execSync(`grep -rh "LanguageServerProjectSystem" ${ws.work}/profile/logs --include=*C#*.log`).toString(); } catch { return ''; } };
const { app, win } = await launch(ws, { csharp: true });
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    await expandPath(win, tree, ['Contoso', 'tests']);
    // The server's first load of the whole solution
    for (let i = 0; i < 120 && !/Completed \(re\)load of \d+ project/.test(csharpLog()); i++) await win.waitForTimeout(1000);

    await part('Unload', async () => {
        await contextMenu(win, tree, 'Shop.Core.Tests', ['Unload Project']);
        for (let i = 0; i < 40 && settings()['dotnet.defaultSolution'] !== '.vs/Contoso/Contoso.slnf'; i++) await win.waitForTimeout(250);
        check('dotnet.defaultSolution names .vs/Contoso/Contoso.slnf', settings()['dotnet.defaultSolution'] === '.vs/Contoso/Contoso.slnf', JSON.stringify(settings()));
        const projects = existsSync(filter) ? JSON.parse(readFileSync(filter, 'utf8')).solution.projects : [];
        check('the filter has the other projects, not the unloaded one', projects.length === 6 && !projects.some(p => /Shop\.Core\.Tests\.csproj/.test(p)), JSON.stringify(projects));
        check('with a .gitignore of * next to it', readFileSync(join(ws.folder, '.vs/Contoso/.gitignore'), 'utf8').trim() === '*');
        let loadedFilter = false;
        for (let i = 0; i < 120 && !loadedFilter; i++) { await win.waitForTimeout(1000); loadedFilter = /Loading .*Contoso\.slnf/.test(csharpLog()); }
        check('the C# language server restarts and loads the filter', loadedFilter, csharpLog().split('\n').slice(-6).join('\n'));
        const afterFilter = csharpLog().split(/Loading .*Contoso\.slnf/).pop() ?? '';
        await win.waitForTimeout(5000);
        check('without the unloaded project', !/Shop\.Core\.Tests\.csproj/.test(csharpLog().split(/Loading .*Contoso\.slnf/).pop() ?? afterFilter));
    });

    await part('Reload', async () => {
        await contextMenu(win, tree, 'Shop.Core.Tests (unloaded)', ['Reload Project']);
        for (let i = 0; i < 40 && 'dotnet.defaultSolution' in settings(); i++) await win.waitForTimeout(250);
        check('Reload Project takes the setting out again (one solution)', !('dotnet.defaultSolution' in settings()), JSON.stringify(settings()));
    });
} finally {
    await app.close();
}
