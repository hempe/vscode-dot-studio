// DotRush drop-in probe (issue #27, branch dotrush; not a CI check): what DotRush's lightbulb offers where dot-studio needs the server.
// - on a namespace that does not match its folder (Shop.Core/Billing/Invoice.cs with `namespace Shop.Core.Wrong;`): is there
//   "Change namespace to 'Shop.Core.Billing'" (Sync Namespaces applies it)?
// - on `class Product`: which refactorings show (ours need the C# extension's server; DotRush has its own Extract interface)
// Run like probe-dotrush-basics.mjs.
import { execSync } from 'node:child_process';
import { prepareWorkspace, launch, openSolutionExplorer, settle, check, part } from './lib.mjs';

const ws = prepareWorkspace({}, { 'src/Shop.Core/Billing/Invoice.cs': 'namespace Shop.Core.Wrong;\n\npublic class Invoice\n{\n    public decimal Total { get; set; }\n}\n' });
console.log(`work folder: ${ws.work}`);
execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
const open = async (name, line, column) => {
    await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
    await win.keyboard.press('Control+p');
    await win.keyboard.type(name);
    await win.waitForTimeout(1200);
    await win.keyboard.press('Enter');
    await win.waitForTimeout(1500);
    await win.keyboard.press('Control+g');
    await win.keyboard.type(`${line}:${column}`);
    await win.keyboard.press('Enter');
    await win.waitForTimeout(500);
};
/** The lightbulb menu's entries (Ctrl+.), asked until the server answers with something */
const actions = async () => {
    let items = [];
    for (let i = 0; i < 12 && !items.length; i++) {
        await win.keyboard.press('Control+.');
        await win.waitForTimeout(2500);
        items = (await win.locator('.action-widget .monaco-list-row').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
        await win.keyboard.press('Escape');
        if (!items.length || items.every(t => /No code actions/i.test(t))) { items = []; await win.waitForTimeout(5000); }
    }
    return items;
};
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    await part('Change namespace', async () => {
        await open('Invoice.cs', 1, 12);
        const items = await actions();
        console.log(`      Ctrl+. on the namespace: ${JSON.stringify(items)}`);
        check('DotRush offers "Change namespace to \'Shop.Core.Billing\'"', items.some(t => /Change namespace to/.test(t)), JSON.stringify(items));
    });
    await part('refactorings on a class', async () => {
        await open('Product.cs', 7, 23);
        const items = await actions();
        console.log(`      Ctrl+. on class Product: ${JSON.stringify(items)}`);
        check('none of ours (they need the C# extension\'s server)', !items.some(t => /choose members|Extract superclass|Extract members to partial/.test(t)), JSON.stringify(items));
    });
} finally {
    await app.close();
}
