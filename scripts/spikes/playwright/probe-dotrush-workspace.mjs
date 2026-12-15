// DotRush drop-in probe (issue #27, branch dotrush; not a CI check): changes of the projects reach DotRush's server?
// Run like probe-dotrush-basics.mjs (PW_CSHARP_EXTENSIONS_DIR with only DotRush).
// - a package added to Shop.Core.csproj on disk (as the NuGet manager's `dotnet add package` does): the CS0246 of a file that uses it goes away
// - Unload Project on Shop.Core.Tests: DotRush is pointed at .vs/Contoso/Contoso.slnf (dotrush.roslyn.projectOrSolutionFiles), Reload takes it out
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, settle, check, part, expandPath, contextMenu } from './lib.mjs';

const USES_PACKAGE = 'namespace Shop.Core;\n\npublic class ProbeJson\n{\n    public string M() => Newtonsoft.Json.JsonConvert.SerializeObject(1);\n}\n';
const ws = prepareWorkspace({}, { 'src/Shop.Core/ProbeJson.cs': USES_PACKAGE });
console.log(`work folder: ${ws.work}`);
execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
const settings = () => JSON.parse(readFileSync(join(ws.folder, '.vscode/settings.json'), 'utf8') || '{}');
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
const waitFor = async (condition, seconds) => {
    for (let i = 0; i < seconds * 2; i++) {
        if (await condition()) return true;
        await win.waitForTimeout(500);
    }
    return false;
};
const squiggles = () => win.locator('.monaco-editor .squiggly-error').count();
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);

    await part('a package added on disk', async () => {
        await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
        await win.keyboard.press('Control+p');
        await win.keyboard.type('ProbeJson.cs');
        await win.waitForTimeout(1200);
        await win.keyboard.press('Enter');
        check('before: Newtonsoft.Json is unknown (an error in ProbeJson.cs)', await waitFor(async () => await squiggles() > 0, 240));
        execSync('dotnet add src/Shop.Core/Shop.Core.csproj package Newtonsoft.Json --version 13.0.3', { cwd: ws.folder, stdio: 'ignore' });
        const started = Date.now();
        // DotRush publishes a document's diagnostics again when it becomes the active editor: after its reload (the status bar's
        // progress), another file and back
        const progress = async () => (await win.locator('.statusbar').innerText().catch(() => '')).replace(/\s+/g, ' ');
        await win.waitForTimeout(8000);
        await waitFor(async () => !/Indexing|Restoring|Compiling|Loading/i.test(await progress()), 150);
        console.log(`      reload done after ${Math.round((Date.now() - started) / 1000)} s (status bar: ${await progress()})`);
        let gone = await waitFor(async () => await squiggles() === 0, 10);
        console.log(`      gone without switching editors: ${gone}`);
        for (let i = 0; i < 3 && !gone; i++) {
            await win.keyboard.press('Control+p');
            await win.keyboard.type('Order.cs');
            await win.waitForTimeout(1200);
            await win.keyboard.press('Enter');
            await win.waitForTimeout(2000);
            await win.keyboard.press('Control+p');
            await win.keyboard.type('ProbeJson.cs');
            await win.waitForTimeout(1200);
            await win.keyboard.press('Enter');
            gone = await waitFor(async () => await squiggles() === 0, 15);
        }
        check('after `dotnet add package`: DotRush picks the package up (the error goes away)', gone, `${Math.round((Date.now() - started) / 1000)} s`);
        if (gone) console.log(`      gone after ${Math.round((Date.now() - started) / 1000)} s`);
        const notes = (await win.locator('.notification-toast').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' '));
        console.log(`      toasts: ${JSON.stringify(notes)}`);
    });

    await part('Unload Project', async () => {
        const frame = await openSolutionExplorer(win);
        await expandPath(win, frame, ['Contoso', 'tests']);
        await contextMenu(win, frame, 'Shop.Core.Tests', ['Unload Project']);
        const named = await waitFor(async () => JSON.stringify(settings()['dotrush.roslyn.projectOrSolutionFiles'] ?? null) === '[".vs/Contoso/Contoso.slnf"]', 15);
        check('dotrush.roslyn.projectOrSolutionFiles names .vs/Contoso/Contoso.slnf', named, JSON.stringify(settings()));
        await win.waitForTimeout(20000);
        await contextMenu(win, frame, 'Shop.Core.Tests (unloaded)', ['Reload Project']);
        const removed = await waitFor(async () => !('dotrush.roslyn.projectOrSolutionFiles' in settings()), 15);
        check('Reload Project takes it out again (one solution: DotRush finds it by itself)', removed, JSON.stringify(settings()));
    });
} finally {
    await app.close();
}
