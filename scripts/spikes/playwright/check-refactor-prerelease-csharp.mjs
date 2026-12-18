// docs/manual-testing.md, "Refactorings in the editor": with Microsoft's pre-release C# extension (ms-dotnettools.csharp installed with
// --pre-release: CI runs `node ci-install-csharp.mjs pre-release` for this check), Ctrl+. on a class lists "Extract interface (choose
// members)...", it writes the interface (ICat.cs, Cat implements it), and the log (Output > Shinobi .NET Studio, debug level) names the
// assembly of ours that answered: out/server-extension/roslyn-5.13/Shinobi.Refactorings.dll for Roslyn 5.13 and later. Microsoft's
// stable extension and the Open VSX one are covered by check-refactor-use-base-type.mjs.
// Locally: PW_EXTENSIONS_HOME=<folder> CODE_EXECUTABLE=<Microsoft's VS Code> node ci-install-csharp.mjs pre-release, then the check with the same two.
import { readFileSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { launch, openSolutionExplorer, settle, check, part } from './lib.mjs';
import { prepareRefactorings, waitForCSharp, waitForText, cursorOnName, codeActions, runCodeAction, refactorForm, clickClosing, logText, build } from './lib-refactor.mjs';

const ws = prepareRefactorings();
const { app, win } = await launch(ws, { csharp: 'pre-release', args: ['--password-store=basic', '--log=shinobi.dotnet-studio:debug'] });
try {
    // the C# extension linked into the profile: Microsoft's, a pre-release
    const linked = readdirSync(join(ws.work, 'extensions')).find(name => name.startsWith('ms-dotnettools.csharp-'));
    // the installation's metadata is in extensions.json beside the installed folder (the profile has a link to it)
    const installed = linked ? realpathSync(join(ws.work, 'extensions', linked)) : '';
    const entries = installed ? JSON.parse(readFileSync(join(dirname(installed), 'extensions.json'), 'utf8')) : [];
    const metadata = entries.find(entry => entry.relativeLocation === basename(installed))?.metadata ?? {};
    const preRelease = metadata.preRelease === true || metadata.isPreReleaseVersion === true;
    console.log(`      ${linked}: ${JSON.stringify({ preRelease: metadata.preRelease, isPreReleaseVersion: metadata.isPreReleaseVersion })}`);
    check('the C# extension is Microsoft\'s pre-release', !!linked && preRelease, linked ?? 'none linked');

    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    check('the C# language server loaded the solution', await waitForCSharp(ws, win));

    await part('extract interface', async () => {
        await cursorOnName(win, ws, 'Zoo.Core/Animals/Cat.cs', 'public class Cat', 'Cat');
        const items = await codeActions(win, /^Extract interface \(choose members\)\.\.\./, 15);
        await win.keyboard.press('Escape');
        check('Ctrl+. on a class lists "Extract interface (choose members)..."', items.some(item => /^Extract interface \(choose members\)/.test(item)), JSON.stringify(items));
        await runCodeAction(win, /^Extract interface \(choose members\)\.\.\./);
        const frame = await refactorForm(win, /Extract Interface/);
        await clickClosing(frame.getByRole('button', { name: 'Extract', exact: true }));
        const icat = await waitForText(win, ws, 'Zoo.Core/Animals/ICat.cs', /interface ICat/, 60);
        check('the interface is written to ICat.cs', /public interface ICat/.test(icat) && /string Sound\(\);/.test(icat), icat);
        const cat = await waitForText(win, ws, 'Zoo.Core/Animals/Cat.cs', /class Cat : Animal, ICat/, 20);
        check('Cat implements it', /class Cat : Animal, ICat/.test(cat), cat);
        const requests = logText(ws, 'Shinobi .NET Studio').split('\n').filter(line => /ExtractInterfaceHandler/.test(line) && /assemblyFilePath/.test(line));
        const assembly = /"assemblyFilePath":"([^"]+)"/.exec(requests.at(-1) ?? '')?.[1] ?? '';
        console.log(`      assembly: ${assembly}`);
        check('the log (debug) names the assembly for Roslyn 5.13 and later (roslyn-5.13/Shinobi.Refactorings.dll)', /roslyn-5\.13[\\/]+Shinobi\.Refactorings\.dll$/.test(assembly), JSON.stringify(requests.slice(-2)));
        const result = build(ws);
        check('the solution builds', result.ok, result.output);
    });
} finally {
    await app.close();
}
