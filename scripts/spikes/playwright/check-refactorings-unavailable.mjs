// docs/manual-testing.md, "Refactorings in the editor": refactorings that cannot load. A copy of this extension whose two assemblies of
// the server extension (out/server-extension/roslyn-5.13/Shinobi.Refactorings.dll, out/server-extension/Shinobi.Refactorings.dll) are
// renamed is started instead of the repository: the first Ctrl+. on a class shows the warning "The refactorings of Shinobi .NET Studio
// cannot run in the language server of ..." once; Ctrl+. still lists the server's own refactorings and none of ours; Report Issue opens a
// GitHub issue with the C# extension's version (on every system: the URL is recorded in VS Code's main process instead of a browser
// starting, see recordOpenedUrls); the Solution Explorer keeps working. The same in Chinese: check-refactorings-chinese.mjs.
// Needs the C# extension (csharp: true).
import { launch, openSolutionExplorer, settle, check, part, rows, expandPath } from './lib.mjs';
import { prepareRefactorings, waitForCSharp, extensionWithoutRefactorings, recordOpenedUrls, checkUnavailableWarning } from './lib-refactor.mjs';

const ws = prepareRefactorings();
const extension = extensionWithoutRefactorings(ws);
const { app, win } = await launch(ws, { csharp: true, extensionPath: extension, args: ['--password-store=basic'] });
try {
    await recordOpenedUrls(app);
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    check('the C# language server loaded the solution', await waitForCSharp(ws, win));

    await part('warning', () => checkUnavailableWarning(app, win, ws, { warning: /The refactorings of Shinobi \.NET Studio cannot run in the language server/, report: 'Report Issue',
        full: version => `The refactorings of Shinobi .NET Studio cannot run in the language server of ${version}, so Ctrl+. shows only the server's own. Everything else works; an update of Shinobi .NET Studio will support this version.` }));

    await part('solution explorer', async () => {
        await expandPath(win, tree, ['Refactor']);
        const names = (await rows(tree)).map(row => row.name);
        check('the Solution Explorer still shows the solution', names.some(name => /Zoo\.Core/.test(name)) && names.some(name => /Zoo\.App/.test(name)), JSON.stringify(names));
    });
} finally {
    await app.close();
}
