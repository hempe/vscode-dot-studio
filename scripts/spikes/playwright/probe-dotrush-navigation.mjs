// DotRush probe 2 (issue #27, branch probe/dotrush-2; not a CI check): go to definition with DotRush as the only C# backend: into the
// solution (Worker.cs > PriceCalculator), into the framework (ILogger: decompiled, outside the workspace: Sync with Active Document
// finds no node), and what a Razor page (Index.cshtml) gets (an error typed into it: a squiggle or not).
// Run: PW_CSHARP_EXTENSIONS_DIR=<folder with only DotRush> CODE_EXECUTABLE=<VS Code> node probe-dotrush-navigation.mjs (own Xvfb display)
import { execSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, check, part, openSolutionExplorer, settle } from './lib.mjs';
import { cursorOnName } from './lib-refactor.mjs';

const ws = prepareWorkspace({ 'shinobi.solutionExplorer.trackActiveItem': false });
execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
const razor = join(ws.folder, 'src/Shop.Web/Pages/Index.cshtml');
writeFileSync(razor, readFileSync(razor, 'utf8') + '\n@{ int broken = "not an int"; }\n<p>@Model.NoSuchMember</p>\n');
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
const activeTab = async () => (await win.locator('.tab.active').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
const activePath = async () => (await win.locator('.tab.active').first().getAttribute('title').catch(() => '')) ?? '';
const problems = async () => {
    await win.keyboard.press('Control+Shift+m');
    await win.waitForTimeout(1500);
    return (await win.locator('.markers-panel .monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
};
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    await win.waitForTimeout(20000);
    await part('go to definition in the solution', async () => {
        await cursorOnName(win, ws, 'src/Shop.Worker/Worker.cs', 'private readonly PriceCalculator', 'PriceCalculator');
        let tab = '';
        for (let i = 0; i < 20 && !/PriceCalculator\.cs/.test(tab); i++) {
            await win.keyboard.press('F12');
            await win.waitForTimeout(2000);
            tab = await activeTab();
        }
        check('F12 on PriceCalculator opens PriceCalculator.cs', /PriceCalculator\.cs/.test(tab), tab);
    });
    await part('go to definition into the framework', async () => {
        await cursorOnName(win, ws, 'src/Shop.Worker/Worker.cs', 'ILogger<Worker>', 'ILogger');
        await win.keyboard.press('F12');
        await win.waitForTimeout(8000);
        const tab = await activeTab(); const path = await activePath();
        console.log(`      opened: ${tab} (${path})`);
        check('F12 on ILogger opens a file of ILogger', /ILogger/.test(tab), `${tab} ${path}`);
        const head = (await win.locator('.part.editor .view-lines').first().innerText().catch(() => '')).slice(0, 300);
        console.log(`      its first lines: ${JSON.stringify(head)}`);
    });
    await part('Razor', async () => {
        await cursorOnName(win, ws, 'src/Shop.Web/Pages/Index.cshtml', 'NoSuchMember', 'NoSuchMember');
        await win.waitForTimeout(15000);
        const rows = await problems();
        console.log(`      Problems: ${JSON.stringify(rows).slice(0, 800)}`);
        check('an error in Index.cshtml (CS0029 / NoSuchMember) shows in Problems', rows.some(r => /NoSuchMember|CS0029|CS1061/.test(r) && /cshtml/.test(JSON.stringify(rows))), JSON.stringify(rows).slice(0, 300));
    });
} finally {
    await app.close();
}
