// docs/enhanced-refactorings.md, issue #18: Ctrl+. on a class with the C# extension lists our refactorings (they run inside its
// language server), and no "cannot run in the language server" warning shows. Ctrl+. asks every refactoring at the same time: on a
// server that only knows the old dispatch name ("dipatch", Roslyn 5.12, the Open VSX C# extension 2.160) the requests used to switch
// the name back and forth and gave up (#18). Needs the C# extension (linked from ~/.vscode-oss or ~/.vscode, as capture.sh does).
import { execSync } from 'node:child_process';
import { prepareWorkspace, launch, openSolutionExplorer, settle, check, toasts } from './lib.mjs';

const ws = prepareWorkspace({});
execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
const csharpLog = () => { try { return execSync(`grep -rh "Completed (re)load" ${ws.work}/profile/logs --include=*C#*.log`).toString(); } catch { return ''; } };
const { app, win } = await launch(ws, { csharp: true });
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    for (let i = 0; i < 180 && !csharpLog(); i++) await win.waitForTimeout(1000);
    check('the C# language server loaded the solution', !!csharpLog());

    // Product.cs, the cursor on the class name
    await win.keyboard.press('Control+p');
    await win.keyboard.type('Product.cs');
    await win.waitForTimeout(1000);
    await win.keyboard.press('Enter');
    await win.waitForTimeout(3000);
    await win.keyboard.press('Control+f');
    await win.keyboard.type('class Product');
    await win.keyboard.press('Escape');
    await win.keyboard.press('ArrowRight');
    await win.keyboard.press('ArrowLeft');

    // The server needs a moment after the load for code actions; Ctrl+. again until ours are there
    let items = [];
    for (let attempt = 0; attempt < 12 && !items.some(item => /Extract superclass/.test(item)); attempt++) {
        await win.keyboard.press('Control+.');
        await win.waitForTimeout(4000);
        items = (await win.locator('.action-widget .monaco-list-row').allInnerTexts().catch(() => [])).map(item => item.trim());
        await win.keyboard.press('Escape');
    }
    check('Ctrl+. on the class lists our refactorings (Extract superclass, Extract class, Pull members up...)',
        ['Extract superclass', 'Extract class', 'Extract members to partial class'].every(title => items.some(item => item.startsWith(title))), JSON.stringify(items));
    const warnings = (await toasts(win)).filter(text => /cannot run in the language server/.test(text));
    check('no "cannot run in the language server" warning (#18)', warnings.length === 0, JSON.stringify(warnings));
} finally {
    await app.close();
}
