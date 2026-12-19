// DotRush probe 2 (issue #27, branch probe/dotrush-2; not a CI check): can our refactorings run inside DotRush's language server without
// any change to DotRush? DotRush loads the assemblies named in its user setting dotrush.roslyn.analyzerAssemblies into its server and
// instantiates their CodeRefactoringProviders; server-extension/Shinobi.Refactorings.DotRush (build it first: dotnet build -c Release) is
// one that keeps the server's Workspace and answers our handlers over a Unix socket ($TMPDIR/shinobi-dotrush-<pid>.sock).
// Run: PW_CSHARP_EXTENSIONS_DIR=<folder with only DotRush> CODE_EXECUTABLE=<VS Code> node probe-dotrush-refactorings.mjs (own Xvfb display)
import { execSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { createConnection } from 'node:net';
import { join } from 'node:path';
import { prepareWorkspace, launch, check, part, tempRoot, repo } from './lib.mjs';
import { cursorOnName, codeActions, runCodeAction, refactorForm, clickClosing, waitForText } from './lib-refactor.mjs';

const dll = join(repo, 'server-extension/Shinobi.Refactorings.DotRush/bin/Release/net10.0/Shinobi.Refactorings.DotRush.dll');
if (!existsSync(dll)) throw new Error(`build ${dll} first`);
const ws = prepareWorkspace({ 'shinobi.solutionExplorer.trackActiveItem': false });
console.log(`work folder: ${ws.work}`);
execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
const before = new Set(readdirSync(tempRoot).filter(n => /^shinobi-dotrush-\d+\.sock$/.test(n)));
const started = Date.now();
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic'], userSettings: { 'dotrush.roslyn.analyzerAssemblies': [dll] }, env: { SHINOBI_DOTRUSH_BRIDGE: '1' } });

/** One JSON line to the socket, one back */
const ask = (socket, request) => new Promise((resolve, reject) => {
    const c = createConnection(socket);
    let data = '';
    c.on('data', d => { data += d; if (data.includes('\n')) { c.end(); resolve(JSON.parse(data.split('\n')[0])); } });
    c.on('error', reject);
    c.write(JSON.stringify(request) + '\n');
    setTimeout(() => { c.destroy(); reject(new Error('timeout')); }, 60000);
});
const sockets = () => readdirSync(tempRoot).filter(n => /^shinobi-dotrush-\d+\.sock$/.test(n) && !before.has(n)).map(n => join(tempRoot, n));
const openFile = async name => {
    await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
    await win.keyboard.press('Control+p');
    await win.keyboard.type(name);
    await win.waitForTimeout(1200);
    await win.keyboard.press('Enter');
    await win.waitForTimeout(1500);
};
const file = join(ws.folder, 'src/Shop.Core/Catalog/Product.cs');
try {
    let socket;
    await part('the bridge loads into DotRush', async () => {
        await openFile('Product.cs');
        // DotRush instantiates refactoring providers at its first code action request: the lightbulb on `class Product` (line 7)
        for (let i = 0; i < 40 && sockets().length === 0; i++) {
            await win.keyboard.press('Control+g'); await win.keyboard.type('7:22'); await win.keyboard.press('Enter');
            await win.keyboard.press('Control+.');
            await win.waitForTimeout(3000);
            await win.keyboard.press('Escape');
        }
        socket = sockets()[0];
        check(`its socket appears (${((Date.now() - started) / 1000).toFixed(0)} s after the start)`, !!socket, socket);
        const hello = socket && await ask(socket, { hello: true });
        console.log('      hello:', JSON.stringify(hello));
        check('it has DotRush\'s workspace (the solution)', !!hello?.hello?.solution, JSON.stringify(hello));
    });
    await part('our Extract Interface handlers run in DotRush\'s server', async () => {
        if (!socket) return;
        let t = Date.now();
        const info = await ask(socket, { handler: 'Shinobi.Refactorings.ExtractInterfaceInfoHandler', file, message: { position: { line: 6, character: 21 } } });
        console.log(`      info (${Date.now() - t} ms):`, JSON.stringify(info).slice(0, 600));
        check('ExtractInterfaceInfoHandler names Product', info?.value?.typeName === 'Product', JSON.stringify(info).slice(0, 300));
        check('with its members (Name, Price, Stock)', (info?.value?.members?.length ?? 0) >= 3, JSON.stringify(info?.value?.members));
        t = Date.now();
        const result = await ask(socket, { handler: 'Shinobi.Refactorings.ExtractInterfaceHandler', file, message: { position: { line: 6, character: 21 }, interfaceName: 'IProduct', memberIds: (info?.value?.members ?? []).map(m => m.id), newFile: true } });
        console.log(`      result (${Date.now() - t} ms):`, JSON.stringify(result).slice(0, 900));
        check('ExtractInterfaceHandler returns IProduct.cs', !!result?.value?.newFileContent?.includes('interface IProduct'), JSON.stringify(result).slice(0, 300));
        check('and the edit of Product.cs (": IProduct")', (result?.value?.edits?.length ?? 0) > 0, JSON.stringify(result?.value?.edits));
        const refused = await ask(socket, { handler: 'Shinobi.Refactorings.ExtractInterfaceInfoHandler', file, message: { position: { line: 0, character: 0 } } });
        console.log('      on line 1:', JSON.stringify(refused));
        const pull = await ask(socket, { handler: 'Shinobi.Refactorings.ChangeSignatureInfoHandler', file, message: { position: { line: 6, character: 21 } } });
        console.log('      ChangeSignatureInfoHandler on the class:', JSON.stringify(pull).slice(0, 300));
    });
    await part('end to end: Ctrl+. > Extract interface (choose members)... in the editor, with DotRush as the backend', async () => {
        if (!socket) return;
        await cursorOnName(win, ws, 'src/Shop.Core/Catalog/Product.cs', 'public partial class Product', 'Product');
        const items = await codeActions(win, /^Extract interface \(choose members\)\.\.\./, 15);
        await win.keyboard.press('Escape');
        console.log('      Ctrl+. lists:', JSON.stringify(items));
        check('Ctrl+. lists our "Extract interface (choose members)..." next to DotRush\'s own', items.some(item => /^Extract interface \(choose members\)/.test(item)), JSON.stringify(items));
        check('and our other type refactorings (Extract superclass, Extract class, Extract members to partial class)', ['Extract superclass', 'Extract class', 'Extract members to partial class'].every(title => items.some(item => item.startsWith(title))), JSON.stringify(items));
        await runCodeAction(win, /^Extract interface \(choose members\)\.\.\./);
        const frame = await refactorForm(win, /Extract Interface/);
        await clickClosing(frame.getByRole('button', { name: 'Extract', exact: true }));
        const iface = await waitForText(win, ws, 'src/Shop.Core/Catalog/IProduct.cs', /interface IProduct/, 60);
        check('the interface is written to IProduct.cs', /public interface IProduct/.test(iface), iface);
        const product = await waitForText(win, ws, 'src/Shop.Core/Catalog/Product.cs', /IProduct/, 20);
        check('Product implements it', /class Product : IProduct/.test(product), product.slice(0, 300));
        let result = { ok: true, output: '' }; try { execSync('dotnet build src/Shop.Core/Shop.Core.csproj -nologo -v q -clp:NoSummary\;ErrorsOnly', { cwd: ws.folder, encoding: 'utf8' }); } catch (e) { result = { ok: false, output: String(e.stdout) }; }
        check('Shop.Core builds', result.ok, result.output?.slice?.(-500));
    });
} finally {
    await app.close();
}
