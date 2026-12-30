// manual-testing.md, "the new settings": `shinobi.build.emitGeneratedFiles` on: after a build the source generators under Shop.Core >
// Dependencies > Analyzers expand to their files; off: they show none. The build is the default build task (Ctrl+Shift+B), which needs
// the .NET SDK and the packages of the sample in the NuGet cache (or network).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, rowInfo, settle, check, appFramework } from './lib.mjs';
import { checkEventually } from './expect.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

for (const emit of [true, false]) {
    console.log(`emitGeneratedFiles: ${emit}`);
    const ws = prepareWorkspace({ 'shinobi.build.emitGeneratedFiles': emit });
    const { app, win } = await launch(ws);
    try {
        const f = await openSolutionExplorer(win);
        await win.keyboard.press('Control+Shift+b');
        const dll = join(ws.folder, `src/Shop.Web/bin/Debug/${tfm}/Shop.Web.dll`);
        for (let i = 0; i < 90 && !existsSync(dll); i++) await win.waitForTimeout(2000);
        check('the build ran', existsSync(dll));
        await settle(win, f, 3000);
        await expandPath(win, f, ['Contoso', 'src', 'Shop.Core', 'Dependencies', 'Analyzers']);
        // Riok.Mapperly: a generator whose name no project row shares
        await checkEventually(emit ? 'the generator has files to expand' : 'the generator has no files', () => rowInfo(f, 'Riok.Mapperly'),
            generator => generator && generator.expandable === emit, { timeout: 10000 });
        if (emit) {
            await expandPath(win, f, ['Riok.Mapperly']);
            const below = async () => {
                const rows = await f.locator('.tree-node').evaluateAll(l => l.map(e => ({ name: e.textContent.trim(), depth: parseFloat(getComputedStyle(e).paddingLeft) || 0 })));
                const at = rows.findIndex(r => r.name === 'Riok.Mapperly');
                const children = [];
                for (let i = at + 1; i < rows.length && rows[i].depth > rows[at].depth; i++) children.push(rows[i].name);
                return children;
            };
            await checkEventually('something is listed below it', below, children => children.length > 0);
        }
    } finally { await app.close(); }
}
