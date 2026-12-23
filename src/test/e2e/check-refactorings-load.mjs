// docs/enhanced-refactorings.md, issue #18: Ctrl+. on a class with the C# extension lists our refactorings (they run inside its
// language server), and no "cannot run in the language server" warning shows. Ctrl+. asks every refactoring at the same time: on a
// server that only knows the old dispatch name ("dipatch", Roslyn 5.12, the Open VSX C# extension 2.160) the requests used to switch
// the name back and forth and gave up (#18). Needs the C# extension (linked from ~/.vscode-oss or ~/.vscode, as capture.sh does).
// Also which of our two builds the server took (roslyn-5.13 for Roslyn 5.13 and later, the other for older servers: the extension's
// debug log names it), and that the C# log has no "conflicts with extension" line (both builds were named for the server's start).
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, settle, check, toasts } from './lib.mjs';
import { cursorOnName } from './lib-refactor.mjs';

const ws = prepareWorkspace({});
execSync('dotnet restore Contoso.slnx', { cwd: ws.folder, stdio: 'ignore' });
const { app, win } = await launch(ws, { csharp: true, args: ['--password-store=basic', '--log=shinobi.dotnet-studio:debug'] });
/** The logs of this start whose file name contains `namePart` (a profile copied from the template has the logs of the first run too) */
const sessionLog = namePart => {
    const logs = join(ws.work, 'profile', 'logs');
    const out = [];
    const walk = dir => readdirSync(dir).forEach(entry => {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) walk(full);
        else if (entry.includes(namePart) && entry.endsWith('.log')) out.push(readFileSync(full, 'utf8'));
    });
    const latest = readdirSync(logs).sort().at(-1);
    if (latest) walk(join(logs, latest));
    return out.join('\n');
};
const csharpLog = () => /Completed \(re\)load/.test(sessionLog('C#'));
/** The Roslyn version of the linked C# extension's server (from its deps file), e.g. [5, 14] */
const roslyn = () => {
    const extensions = join(ws.work, 'extensions');
    for (const name of existsSync(extensions) ? readdirSync(extensions).filter(n => /\.csharp-/.test(n)) : []) {
        const deps = join(extensions, name, '.roslyn', 'Microsoft.CodeAnalysis.LanguageServer.deps.json');
        if (!existsSync(deps)) continue;
        const common = Object.keys(JSON.parse(readFileSync(deps, 'utf8')).libraries ?? {}).find(n => n.startsWith('Microsoft.CodeAnalysis.Common/'));
        if (common) return common.split('/')[1].split('.').slice(0, 2).map(Number);
    }
    return undefined;
};
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    for (let i = 0; i < 180 && !csharpLog(); i++) await win.waitForTimeout(1000);
    check('the C# language server loaded the solution', !!csharpLog());

    // Product.cs, the cursor on the class name: opened until its tab is the active one (typed blind, Ctrl+P had opened nothing on
    // Windows in run 50481418173, so Ctrl+. listed nothing and no build was taken)
    await cursorOnName(win, ws, 'src/Shop.Core/Catalog/Product.cs', 'public partial class Product', 'Product');

    // The server needs a moment after the load for code actions; Ctrl+. again until ours are there
    let items = [];
    for (let attempt = 0; attempt < 12 && !items.some(item => /Extract superclass/.test(item)); attempt++) {
        await win.keyboard.press('Control+.');
        // up to 4 s for ours in the list, then Escape and Ctrl+. again
        const listed = async () => (await win.locator('.action-widget .monaco-list-row').allInnerTexts().catch(() => [])).map(item => item.trim());
        items = await listed();
        for (let i = 0; i < 16 && !items.some(item => /Extract superclass/.test(item)); i++) { await win.waitForTimeout(250); items = await listed(); }
        await win.keyboard.press('Escape');
    }
    check('Ctrl+. on the class lists our refactorings (Extract superclass, Extract class, Pull members up...)',
        ['Extract superclass', 'Extract class', 'Extract members to partial class'].every(title => items.some(item => item.startsWith(title))), JSON.stringify(items));
    const warnings = (await toasts(win)).filter(text => /cannot run in the language server/.test(text));
    check('no "cannot run in the language server" warning (#18)', warnings.length === 0, JSON.stringify(warnings));

    // Which build the server took: the one for its Roslyn, named once; the other one is not activated on a 5.13+ server
    const version = roslyn();
    const newApi = !!version && (version[0] > 5 || (version[0] === 5 && version[1] >= 13));
    const took = [...sessionLog('Shinobi .NET Studio').matchAll(/The server took the handlers of (.+)$/gm)].map(m => m[1].trim());
    const expected = newApi ? /[\\/]roslyn-5\.13[\\/]Shinobi\.Refactorings\.dll$/ : /[\\/]server-extension[\\/]Shinobi\.Refactorings\.dll$/;
    check(`the server (Roslyn ${version?.join('.') ?? '?'}) took the build for its Roslyn`, took.length > 0 && took.every(path => expected.test(path)), JSON.stringify(took));
    console.log(`      assembly: ${took.at(-1) ?? 'none'}`);
    const csharp = sessionLog('C#');
    const conflict = csharp.split('\n').filter(line => /conflicts with extension loaded from/.test(line));
    check('the C# log has no "conflicts with extension loaded from" line', conflict.length === 0, conflict.join('\n').slice(0, 300));
    if (newApi) {
        const failed = csharp.split('\n').filter(line => /ReflectionTypeLoadException/.test(line));
        check('and no ReflectionTypeLoadException (the build for older servers is not activated)', failed.length === 0, failed.join('\n').slice(0, 300));
    }
} finally {
    await app.close();
}
