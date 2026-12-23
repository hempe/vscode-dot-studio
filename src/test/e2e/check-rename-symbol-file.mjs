// docs/enhanced-refactorings.md, issue #19: Rename Symbol from the command palette (VS Code's own command, not our F2) on a class named like its
// file offers to rename the file too, and Yes renames it. Typing in the name asks nothing. Needs the C# extension (linked from ~/.vscode-oss or ~/.vscode).
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, settle, check, runCommand, waitForToast, toasts } from './lib.mjs';
import { checkEventually } from './expect.mjs';

const ws = prepareWorkspace({}, { 'src/Shop.Core/Gadget.cs': 'namespace Shop.Core;\n\npublic class Gadget\n{\n    public int Size { get; set; }\n}\n' });
execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
const csharpLog = () => { try { return execSync(`grep -rh "Completed (re)load" ${ws.work}/profile/logs --include=*C#*.log`).toString(); } catch { return ''; } };
const file = name => join(ws.folder, 'src/Shop.Core', name);
const { app, win } = await launch(ws, { csharp: true });
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    for (let i = 0; i < 180 && !csharpLog(); i++) await win.waitForTimeout(1000);
    check('the C# language server loaded the solution', !!csharpLog());

    await win.keyboard.press('Control+p');
    await win.keyboard.type('Gadget.cs');
    await win.waitForTimeout(1000);
    await win.keyboard.press('Enter');
    await win.waitForTimeout(3000);
    await win.keyboard.press('Control+f');
    await win.keyboard.type('class Gadget');
    await win.keyboard.press('Escape');
    await win.keyboard.press('ArrowRight');
    await win.keyboard.press('ArrowLeft');

    // Typing into the name is no rename: no question
    await win.keyboard.type('X');
    await win.waitForTimeout(3000); // deliberate: no question may come within 3 s (nothing to wait for)
    check('typing in the name asks nothing', !(await toasts(win)).some(text => /rename the file/.test(text)), JSON.stringify(await toasts(win)));
    await win.keyboard.press('Control+z');
    await win.waitForTimeout(1000);

    // Rename Symbol from the palette; the server needs a moment after the load, so it is tried again
    let question;
    for (let attempt = 0; attempt < 6 && !question; attempt++) {
        await runCommand(win, 'Rename Symbol');
        await win.waitForTimeout(2000);
        await win.keyboard.press('Control+a');
        await win.keyboard.type('Widget');
        await win.keyboard.press('Enter');
        question = await waitForToast(win, /rename the file/, 12);
        if (!question) { await win.keyboard.press('Escape'); await win.waitForTimeout(3000); } // deliberate: the pause of the retry loop above
    }
    check('the question to rename Gadget.cs to Widget.cs shows', !!question && /Gadget\.cs.*Widget\.cs/.test((await question.innerText()).replace(/\s+/g, ' ')), JSON.stringify(await toasts(win)));
    if (question) await question.getByRole('button', { name: 'Yes' }).click();
    for (let i = 0; i < 20 && !existsSync(file('Widget.cs')); i++) await win.waitForTimeout(500);
    check('the file is now Widget.cs', existsSync(file('Widget.cs')) && !existsSync(file('Gadget.cs')));
    await checkEventually('the editor tab follows the file', async () => (await win.locator('.tab .label-name').allInnerTexts().catch(() => [])).join(' '), names => /Widget\.cs/.test(names));
} finally {
    await app.close();
}
