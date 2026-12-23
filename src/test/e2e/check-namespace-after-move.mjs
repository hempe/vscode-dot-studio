// manual-testing.md, "Namespaces after Cut/Paste": cut a folder with three C# files and paste it elsewhere: one question (Update All / Review Each /
// Skip), Update All rewrites the namespaces and the references follow (the C# language server's rename, so the C# extension is in the profile);
// Review Each asks per file; a single cut file asks about that file; Copy/Paste asks nothing; renaming a folder asks, and not when the namespaces
// match already. Modal questions are HTML dialogs here (`window.dialogStyle: custom`, set by lib.mjs).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, expandPath, check, part, rowByName, contextMenu, modal, waitForToast, clearToasts, toasts,
    editorTabs, runCommand, screenshotFailure,
} from './lib.mjs';
import { logText, waitForCSharp } from './lib-refactor.mjs';
import { checkEventually } from './expect.mjs';

const cs = (ns, cls, extra = '') => `namespace ${ns};\n\npublic class ${cls} { ${extra} }\n`;
const inventory = { 'src/Shop.Core/Inventory/A.cs': cs('Shop.Core.Inventory', 'AItem'), 'src/Shop.Core/Inventory/B.cs': cs('Shop.Core.Inventory', 'BItem'), 'src/Shop.Core/Inventory/C.cs': cs('Shop.Core.Inventory', 'CItem') };
const editorconfig = { '.editorconfig': 'root = true\n\n[*.cs]\ndotnet_diagnostic.IDE0130.severity = suggestion\n' };
const uses = { 'src/Shop.Core/Catalog/UsesInventory.cs': `using Shop.Core.Inventory;\n\nnamespace Shop.Core.Catalog;\n\npublic class UsesInventory { public AItem Item = new(); }\n` };

// IDE0130 (the namespace does not match the folder) is an analyzer diagnostic: without a full-solution scope the server reports it for open files only
const settings = { 'dotnet.backgroundAnalysis.analyzerDiagnosticsScope': 'fullSolution', 'dotnet.backgroundAnalysis.compilerDiagnosticsScope': 'fullSolution' };

async function session(name, files, run) {
    console.log(name);
    const ws = prepareWorkspace(settings, files);
    const { app, win } = await launch(ws, { csharp: true });
    try {
        const tree = await openSolutionExplorer(win);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
        await win.waitForTimeout(20000); // the language server loads the projects
        const row = n => tree.locator('.tree-node').filter({ has: tree.locator(`xpath=.//*[normalize-space(.)="${n}"]`) }).first();
        const select = async n => { await row(n).click(); await win.waitForTimeout(1000); };
        const dialog = () => win.locator('.monaco-dialog-box');
        const dialogText = async () => { await dialog().waitFor({ timeout: 20000 }); return (await dialog().innerText()).replace(/\s+/g, ' '); };
        const buttons = () => dialog().locator('.dialog-buttons a, .dialog-buttons .monaco-button, .dialog-buttons button').allInnerTexts();
        const read = p => readFileSync(join(ws.folder, 'src/Shop.Core', p), 'utf8');
        await run({ win, tree, row, select, dialog, dialogText, buttons, read, ws });
    } finally { await app.close(); }
}

await part('cut a folder, Update All', () => session('cut a folder, Update All', { ...inventory, ...uses, ...editorconfig }, async ({ win, select, dialog, dialogText, buttons, read }) => {
    await select('Inventory');
    await win.keyboard.press('Control+x');
    await win.waitForTimeout(800); // deliberate: a pause before the next input (the cut reaches the extension); the check after waits for the question
    await select('Orders');
    await win.keyboard.press('Control+v');
    const text = await dialogText();
    check('one question for the three files', /3 C# files have a namespace that does not match their new folder/.test(text), text);
    const names = await buttons();
    check('with Update All, Review Each and Skip', ['Update All', 'Review Each', 'Skip'].every(b => names.includes(b)), JSON.stringify(names));
    await win.getByRole('button', { name: 'Update All' }).click().catch(async () => dialog().getByText('Update All').click());
    // The rename goes through the language server: wait for the files
    for (let i = 0; i < 60 && !/Shop\.Core\.Orders\.Inventory/.test(read('Orders/Inventory/C.cs')); i++) await win.waitForTimeout(1000);
    check('all three files have the new namespace', ['A', 'B', 'C'].every(n => /namespace Shop\.Core\.Orders\.Inventory;/.test(read(`Orders/Inventory/${n}.cs`))), read('Orders/Inventory/A.cs'));
    // The files that use them following: the part "the files using the moved types follow" (the server loaded first, IDE0130 on)
}));

await part('cut a folder, Review Each', () => session('cut a folder, Review Each', { ...inventory, ...editorconfig }, async ({ win, select, dialog, dialogText, buttons, read }) => {
    await select('Inventory');
    await win.keyboard.press('Control+x');
    await win.waitForTimeout(800);
    await select('Orders');
    await win.keyboard.press('Control+v');
    await dialogText();
    await dialog().getByText('Review Each').click();
    const seen = [];
    // The per-file questions are notifications with Update / Skip / Skip All Remaining
    for (let i = 0; i < 3; i++) {
        const toast = win.locator('.notification-toast', { hasText: /Update namespace in/ }).first();
        await toast.waitFor({ timeout: 30000 });
        const text = (await toast.innerText()).replace(/\s+/g, ' ');
        seen.push(text);
        await toast.getByRole('button', { name: i === 1 ? 'Skip' : 'Update', exact: true }).click();
        // the answered question leaves before the next one is looked for
        await win.locator('.notification-toast', { hasText: `Update namespace in '${'ABC'[i]}.cs'?` }).waitFor({ state: 'hidden', timeout: 15000 }).catch(() => {});
    }
    check('Review Each asks once per file', seen.length === 3 && seen.every((t, i) => t.includes(`Update namespace in '${'ABC'[i]}.cs'?`)), JSON.stringify(seen.map(t => t.slice(-90))));
    await checkEventually('A.cs and C.cs were updated, B.cs was skipped', () => ['A', 'B', 'C'].map(n => read(`Orders/Inventory/${n}.cs`)),
        ([a, b, c]) => /Shop\.Core\.Orders\.Inventory/.test(a) && /Shop\.Core\.Orders\.Inventory/.test(c) && /namespace Shop\.Core\.Inventory;/.test(b),
        { timeout: 60000, detail: texts => texts.map(t => /namespace [\w.]+/.exec(t)?.[0]).join(', ') });
}));

await part('a single file, Skip; a copy asks nothing', () => session('a single file, Skip; a copy asks nothing', { 'src/Shop.Core/Single/S.cs': cs('Shop.Core.Single', 'SItem'), ...editorconfig }, async ({ win, tree, row, select, dialog, dialogText, buttons, read }) => {
    await expandPath(win, tree, ['Single']);
    await select('S.cs');
    await win.keyboard.press('Control+x');
    await win.waitForTimeout(800); // deliberate: a pause before the next input (the cut reaches the extension); the check after waits for the question
    await select('Catalog');
    await win.keyboard.press('Control+v');
    const text = await dialogText();
    check('a single cut file asks about that file', /Update namespace in 'S\.cs'\?/.test(text), text);
    check('with Update Namespace and Skip', JSON.stringify(await buttons()).includes('Update Namespace') && JSON.stringify(await buttons()).includes('Skip'), JSON.stringify(await buttons()));
    await dialog().getByText('Skip').click();
    await win.waitForTimeout(1500); // deliberate: Skip writes nothing, so there is no state to wait for
    check('Skip leaves the namespace', /namespace Shop\.Core\.Single;/.test(read('Catalog/S.cs')));
    // Copy and paste asks nothing
    await select('Product.cs').catch(() => {});
    await expandPath(win, tree, ['Catalog']);
    await select('Product.cs');
    await win.keyboard.press('Control+c');
    await win.waitForTimeout(800);
    await select('Pricing');
    await win.keyboard.press('Control+v');
    await win.waitForTimeout(5000); // deliberate: no question may come within 5 s (nothing to wait for)
    check('copy and paste asks nothing', await dialog().count() === 0);
}));

await part('renaming a folder', () => session('renaming a folder', { 'src/Shop.Core/Match/M.cs': cs('Shop.Core.Matched', 'MItem'), ...editorconfig }, async ({ win, tree, select, dialog, dialogText, read }) => {
    const rename = async (from, to) => {
        await select(from);
        await win.keyboard.press('F2');
        // F2 goes through VS Code's key binding and back to the webview: typed before the box is there, the first letters went to the tree
        const input = tree.locator('input.rename-input').first();
        await input.waitFor({ timeout: 10000 });
        await input.fill(to);
        await input.press('Enter');
    };
    // The namespaces match the new name already: no question
    await rename('Match', 'Matched');
    await win.waitForTimeout(6000); // deliberate: no question may come within 6 s (nothing to wait for)
    check('a rename that fits the namespaces asks nothing', await dialog().count() === 0);
    // Catalog's files say Shop.Core.Catalog
    await rename('Catalog', 'Products');
    const text = await dialogText();
    check('a rename that does not fit asks the same question', /2 C# files have a namespace that does not match their new folder/.test(text), text);
    await dialog().getByText('Skip', { exact: true }).click();
    await win.waitForTimeout(1500); // deliberate: Skip writes nothing, so there is no state to wait for
    check('Skip leaves the namespaces', /namespace Shop\.Core\.Catalog;/.test(read('Products/Product.cs')));
}));

// manual-testing.md, "Namespaces after Cut/Paste: that the files using the moved types follow" (and "Review fixes, batch 6" (1)): set up as
// check-sync-namespaces.mjs does it (IDE0130 in .editorconfig; the server has loaded the projects: a probe folder synced first, tried again
// until the server offers its fix), then cut a folder whose types are used in another folder and paste it: Update All changes the `using`
// of the file that uses them, Shop.Core builds, no editor tab stays open. Without a C# extension the text fallback changes the declarations
// only and a warning says the references were not updated.
const ide0130 = { '.editorconfig': 'root = true\n\n[*.cs]\ndotnet_diagnostic.IDE0130.severity = warning\ndotnet_style_namespace_match_folder = true\n' };
const usesBoth = {
    'src/Shop.Core/Catalog/UsesInventory.cs': 'using Shop.Core.Inventory;\n\nnamespace Shop.Core.Catalog;\n\npublic class UsesInventory\n{\n    public AItem Item { get; } = new();\n    public BItem Other { get; } = new();\n}\n',
    'src/Shop.Core/Probe/Probe.cs': 'namespace Shop.Core.NotProbe;\n\npublic class Probe\n{\n}\n',
};
/** Cuts the row `from` and pastes onto the row `to` */
async function cutPaste(win, tree, from, to) {
    await rowByName(tree, from).click();
    await win.waitForTimeout(1000);
    await win.keyboard.press('Control+x');
    await win.waitForTimeout(800);
    await rowByName(tree, to).click();
    await win.waitForTimeout(1000);
    await win.keyboard.press('Control+v');
}
const toastOf = async toast => toast ? (await toast.innerText()).replace(/\s+/g, ' ') : '';

await part('the files using the moved types follow', async () => {
    console.log('cut a folder whose types are used elsewhere, Update All (server loaded, IDE0130 on)');
    const ws = prepareWorkspace({}, { ...inventory, ...usesBoth, ...ide0130 });
    execFileSync('dotnet', ['restore', 'Contoso.slnx', '-nologo', '-v', 'q'], { cwd: ws.folder, stdio: 'ignore' });
    const read = p => readFileSync(join(ws.folder, 'src/Shop.Core', p), 'utf8');
    const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'] });
    try {
        const tree = await openSolutionExplorer(win);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
        check('the C# language server loaded the solution', await waitForCSharp(ws, win), logText(ws, 'C#').split('\n').slice(-5).join('\n'));
        // The server offers its "Change namespace" fix only once it has the projects: Sync Namespaces on the probe until it does
        let probe = '';
        for (let attempt = 1; attempt <= 8 && !/Synced namespaces/.test(probe); attempt++) {
            await clearToasts(win);
            await contextMenu(win, tree, 'Probe', ['Sync Namespaces']);
            await (await modal(win, 20))?.press('Sync');
            probe = await toastOf(await waitForToast(win, /Synced namespaces|All namespaces already match|offered no fix/, 120));
            if (!/Synced namespaces/.test(probe)) await win.waitForTimeout(10000); // deliberate: the pause of the retry loop above (the server is still loading)
        }
        check('the server offers its fix (the probe is synced)', /Synced namespaces in 1 of 1 files/.test(probe), probe);
        await clearToasts(win);
        await runCommand(win, 'View: Close All Editors');
        await win.locator('.tabs-container .tab').first().waitFor({ state: 'detached', timeout: 10000 }).catch(() => {});

        await cutPaste(win, tree, 'Inventory', 'Orders');
        const question = await modal(win, 20);
        check('one question for the three files', /3 C# files have a namespace that does not match their new folder/.test(question?.text ?? ''), question?.text);
        await question?.press('Update All');
        const summary = await toastOf(await waitForToast(win, /Namespace updates: updated/, 180));
        check('Update All updated the three files', /updated 3 file/.test(summary) && !/skipped/.test(summary), summary || JSON.stringify(await toasts(win)));
        check('the declarations have the new namespace', ['A', 'B', 'C'].every(n => /namespace Shop\.Core\.Orders\.Inventory;/.test(read(`Orders/Inventory/${n}.cs`))), read('Orders/Inventory/A.cs'));
        const uses = read('Catalog/UsesInventory.cs');
        check('the using of the file that uses them follows', /^using Shop\.Core\.Orders\.Inventory;$/m.test(uses) && !/^using Shop\.Core\.Inventory;$/m.test(uses), uses);
        const warned = (await toasts(win)).filter(text => /were not updated/.test(text));
        check('no warning that the references were not updated', warned.length === 0, JSON.stringify(warned));
        const tabs = await editorTabs(win);
        check('no editor tabs stay open', tabs.length === 0, JSON.stringify(tabs));
        let build = '';
        try { build = execFileSync('dotnet', ['build', 'src/Shop.Core/Shop.Core.csproj', '-nologo'], { cwd: ws.folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { build = `${e.stdout ?? ''}${e.stderr ?? ''}`; }
        check('Shop.Core builds', /Build succeeded/.test(build), build.slice(-1500));
    } finally {
        await screenshotFailure(win);
        await app.close();
    }
});

await part('without a C# extension: the warning', async () => {
    console.log('cut a folder, Update All without a C# extension');
    const ws = prepareWorkspace({}, { ...inventory, ...usesBoth, ...ide0130 });
    const read = p => readFileSync(join(ws.folder, 'src/Shop.Core', p), 'utf8');
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
        await cutPaste(win, tree, 'Inventory', 'Orders');
        await (await modal(win, 20))?.press('Update All');
        const text = await toastOf(await waitForToast(win, /files that use them were not updated/, 60));
        check('a warning says the references were not updated (3 files)', /changed in 3 file\(s\), but the files that use them were not updated/.test(text), text || JSON.stringify(await toasts(win)));
        check('the declarations changed (the text fallback)', /namespace Shop\.Core\.Orders\.Inventory;/.test(read('Orders/Inventory/A.cs')), read('Orders/Inventory/A.cs'));
        check('the using of the file that uses them did not', /^using Shop\.Core\.Inventory;$/m.test(read('Catalog/UsesInventory.cs')), read('Catalog/UsesInventory.cs'));
    } finally {
        await screenshotFailure(win);
        await app.close();
    }
});
