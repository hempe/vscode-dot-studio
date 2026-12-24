// #140: many files created, deleted and edited from outside VS Code (another program, an AI agent) within a few seconds. Found on Windows
// (1.5.0): the Solution Explorer stopped showing new files and kept deleted ones, the Error List kept entries after a build that succeeded,
// open editors kept the old content; Unload and Reload Project did not help, restarting the extension did.
// The check makes the changes from its own Node process (outside VS Code) on the sample (Contoso), with Shop.Core > Orders and
// Pricing > Discounts open in the tree and Order.cs open in an editor:
// - a burst: BURST files created in Orders (default 40) and a new folder Orders/Batch with 20 more, the first 10 of Orders deleted again,
//   the next 10 rewritten, Pricing/Discounts renamed to Pricing/Rebates, Order.cs edited; Shop.Api (collapsed, never opened, so no
//   folder of it is watched) loses Catalog/Temp.cs. Then the tree shows exactly the files on disk (Orders, Orders/Batch, Pricing, Rebates,
//   and Shop.Api > Catalog when opened), the editor shows the new text of Order.cs. Found (1.6.0): Temp.cs stayed in Shop.Api >
//   Catalog as missing, as any deletion no watcher told (on Windows also one dropped in a burst) did until something else evaluated the project;
// - the Error List after builds: an error in a new file and one in a file deleted later are listed after the build; open in editors, fixed
//   and deleted from outside, the next build lists only the sample's two warnings (no entry of the deleted or the fixed file).
// BURST=300 makes the burst bigger. PW_LOG=shinobi.dotnet-studio=trace keeps the extension's log (the file events it got): on a failure
// the check prints where it is. Runs without the C# extension (the Error List is the build's); CSHARP=1 adds it (live diagnostics too).
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, settle, part, rowByName, appFramework } from './lib.mjs';
import { treeMatchesDisk, openErrorList, same, startBuild } from './lib-external-changes.mjs';
import { checkEventually } from './expect.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const BURST = Number(process.env.BURST ?? 40);
const classText = (name, body = '') => `namespace Shop.Core.Orders;\n\npublic class ${name}\n{\n${body}}\n`;

const ws = prepareWorkspace({}, {
    // In Shop.Api, which stays collapsed: deleted from outside while no watcher of its folder exists
    'src/Shop.Api/Catalog/Temp.cs': 'namespace Shop.Api.Catalog;\n\npublic class Temp { }\n',
});
const core = join(ws.folder, 'src/Shop.Core');
const orders = join(core, 'Orders');
const pricing = join(core, 'Pricing');
const apiCatalog = join(ws.folder, 'src/Shop.Api/Catalog');

const { app, win } = await launch(ws, { csharp: process.env.CSHARP === '1' });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

/** Opens the file of a row of the tree in an editor of its own (a double-click keeps it, a click is a preview the next one replaces) */
async function openFile(frame, name) {
    await rowByName(frame, name).dblclick();
    await win.locator(`.tab[aria-label*="${name}"]`).first().waitFor({ timeout: 15000 });
}

// The editor draws spaces as no-break spaces
const editorText = () => win.locator('.editor-instance .view-lines').first().innerText({ timeout: 3000 }).then(text => text.replace(/\u00a0/g, ' '), () => '');

try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);

    await part('a burst of changes from outside', async () => {
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Orders']);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Pricing', 'Discounts']);
        await treeMatchesDisk(tree, 'before: Orders shows its files', ['Shop.Core', 'Orders'], orders);
        await openFile(tree, 'Order.cs');
        // The project's first evaluation is in (the tree is drawn from MSBuild's list), so the burst changes a list, not the disk listing
        await settle(win, tree, 3000);

        const started = Date.now();
        for (let i = 1; i <= BURST; i++) {
            writeFileSync(join(orders, `Gen${String(i).padStart(3, '0')}.cs`), classText(`Gen${i}`));
            if (i % 10 === 0) await pause(50);
        }
        mkdirSync(join(orders, 'Batch'));
        for (let i = 1; i <= 20; i++) writeFileSync(join(orders, 'Batch', `B${i}.cs`), classText(`B${i}`));
        await pause(300);
        for (let i = 1; i <= Math.min(10, BURST); i++) rmSync(join(orders, `Gen${String(i).padStart(3, '0')}.cs`));
        for (let i = 11; i <= Math.min(20, BURST); i++) writeFileSync(join(orders, `Gen${String(i).padStart(3, '0')}.cs`), classText(`Gen${i}`, '    public int Changed { get; set; }\n'));
        renameSync(join(pricing, 'Discounts'), join(pricing, 'Rebates'));
        const order = join(orders, 'Order.cs');
        const marker = `// edited outside ${Date.now()}`;
        writeFileSync(order, `${marker}\n${readFileSync(order, 'utf8')}`);
        rmSync(join(apiCatalog, 'Temp.cs'));
        console.log(`burst: ${BURST + 20} files created, 10 deleted, 10 rewritten, a folder renamed, Order.cs edited, in ${Date.now() - started} ms`);

        await treeMatchesDisk(tree, 'after the burst: Orders shows exactly the files on disk', ['Shop.Core', 'Orders'], orders);
        await treeMatchesDisk(tree, 'Pricing shows Rebates and not Discounts', ['Shop.Core', 'Pricing'], pricing);
        await checkEventually('the open editor of Order.cs shows the text written outside', editorText, text => text.includes(marker), { timeout: 30000, detail: text => text.slice(0, 120) });

        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Orders', 'Batch']);
        await treeMatchesDisk(tree, 'Orders/Batch (created outside) shows its 20 files', ['Shop.Core', 'Orders', 'Batch'], join(orders, 'Batch'));
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Pricing', 'Rebates']);
        await treeMatchesDisk(tree, 'Rebates (renamed outside) shows its files', ['Shop.Core', 'Pricing', 'Rebates'], join(pricing, 'Rebates'));
        // Shop.Api was collapsed: no watcher saw Temp.cs go
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Api', 'Catalog']);
        await treeMatchesDisk(tree, 'Shop.Api > Catalog (collapsed during the burst) does not show the deleted Temp.cs', ['Shop.Api', 'Catalog'], apiCatalog);
    });

    await part('the Error List after builds with changes from outside', async () => {
        writeFileSync(join(orders, 'Broken.cs'), classText('Broken', '    public int Value = "not a number";\n'));
        writeFileSync(join(orders, 'Doomed.cs'), classText('Doomed', '    public int Value = "not a number either";\n'));
        const dll = join(core, `bin/Debug/${tfm}/Shop.Core.dll`);
        await win.keyboard.press('Control+Shift+b');
        const listed = await openErrorList(win);
        await checkEventually('the build lists both errors (Broken.cs, Doomed.cs) and the two warnings', listed,
            rows => rows.filter(r => /^CS0029/.test(r)).length === 2 && rows.some(r => /Broken\.cs/.test(r)) && rows.some(r => /Doomed\.cs/.test(r)), { timeout: 240000 });

        // Both open in an editor (with the C# extension their entries are then the language server's), fixed and deleted from outside;
        // the next build succeeds
        await openFile(tree, 'Broken.cs');
        await openFile(tree, 'Doomed.cs');
        writeFileSync(join(orders, 'Broken.cs'), classText('Broken', '    public int Value = 42;\n'));
        rmSync(join(orders, 'Doomed.cs'));
        await treeMatchesDisk(tree, 'Doomed.cs leaves the tree', ['Shop.Core', 'Orders'], orders);
        const before = existsSync(dll) ? statSync(dll).mtimeMs : 0;
        // the first build may still run (it lists its errors before it ends): startBuild presses again until it builds
        if (!await startBuild(win, 240)) throw new Error('the build before did not end within 240 s: Ctrl+Shift+B asks which instance to terminate');
        await checkEventually('the build succeeds (Shop.Core.dll written)', () => existsSync(dll) && statSync(dll).mtimeMs > before, Boolean, { timeout: 240000 });
        await checkEventually('after it: only the two warnings, nothing of the fixed or the deleted file', listed,
            rows => same(rows.map(r => r.split(' ')[0]), ['CS0168', 'CS8602']), { timeout: 60000 });
    });
} finally {
    if (process.exitCode) console.log(`work folder: ${ws.work} (log: profile/logs/*/window1/exthost/shinobi.dotnet-studio/)`);
    await app.close();
}
