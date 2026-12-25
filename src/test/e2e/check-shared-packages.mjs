// Move Shared Packages to Directory.Build.props... on the solution (docs/nuget.md#move-shared-packages-to-directorybuildprops, #178), on the
// fixture central-packages/shared (src/App and src/Lib share Newtonsoft.Json in 13.0.3 and 13.0.1 and StyleCop.Analyzers; tests/App.Tests and
// tests/Lib.Tests share coverlet.collector and Microsoft.NET.Test.Sdk; tests/Other.Tests has no packages):
// - the list offers the four packages with the file each goes into; those every project of their folder has are ticked, coverlet.collector is
//   not and names Other.Tests; Escape writes nothing
// - coverlet.collector ticked too: the preview names the new files, the project that gains a package and the raised version; Cancel writes
//   nothing; Move writes src/Directory.Build.props (importing the one above, StyleCop's PrivateAssets kept) and tests/Directory.Build.props,
//   the references leave the project files (Microsoft.NET.Test.Sdk, not picked, stays), the restore is reported, Other.Tests' Packages in the
//   tree show coverlet.collector
// Needs the network for the restore (nuget.org), as the other NuGet checks.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareFixture, launch, openSolutionExplorer, contextMenu, modal, waitForToast, quickInput, quickItems, pickQuick, settle, part, check, clearToasts, waitForFileContent } from './lib.mjs';
import { expandAfter, projectPackages, until } from './cpm-lib.mjs';

const MENU = 'Move Shared Packages to Directory.Build.props...';
const PROJECTS = ['src/App/App.csproj', 'src/Lib/Lib.csproj', 'tests/App.Tests/App.Tests.csproj', 'tests/Lib.Tests/Lib.Tests.csproj', 'tests/Other.Tests/Other.Tests.csproj'];

await part('move', async () => {
    const ws = prepareFixture('central-packages/shared');
    const file = relative => join(ws.folder, ...relative.split('/'));
    const read = relative => readFileSync(file(relative), 'utf8');
    const snapshot = () => PROJECTS.map(read).join('\n');
    const before = snapshot();
    const nothingWritten = () => snapshot() === before && !existsSync(file('src/Directory.Build.props')) && !existsSync(file('tests/Directory.Build.props'));
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);

        await contextMenu(win, tree, 'Shared', [MENU]);
        const widget = await quickInput(win, 60);
        check('the list opens', !!widget);
        let items = [];
        await until(win, async () => (items = await quickItems(win)).length === 4, 30);
        check('it offers the four shared packages with their files', /^Newtonsoft\.Json 13\.0\.3 → src[\\/]Directory\.Build\.props/.test(items[0] ?? '')
            && /^StyleCop\.Analyzers 1\.1\.118 → src/.test(items[1] ?? '') && /^coverlet\.collector 6\.0\.4 → tests[\\/]Directory\.Build\.props/.test(items[2] ?? '')
            && /^Microsoft\.NET\.Test\.Sdk 17\.14\.1 → tests/.test(items[3] ?? ''), JSON.stringify(items));
        check('the line of a package some projects lack names them', /In 2 of 3 projects there; also added to Other\.Tests/.test(items[2] ?? ''), items[2]);
        check('different versions: the highest for all', /versions 13\.0\.3, 13\.0\.1: 13\.0\.3 for all/.test(items[0] ?? ''), items[0]);
        const ticked = await widget.locator('.quick-input-list .monaco-list-row').evaluateAll(rows => rows.map(row => row.getAttribute('aria-checked')));
        check('packages every project there has are ticked, the others not', JSON.stringify(ticked) === '["true","true","false","false"]', JSON.stringify(ticked));
        await win.keyboard.press('Escape');
        await win.waitForTimeout(1500); // deliberate: Escape writes nothing, so there is no state to wait for; no file may change after it
        check('Escape writes nothing', nothingWritten());

        await contextMenu(win, tree, 'Shared', [MENU]);
        await pickQuick(win, /^coverlet\.collector/, 60);
        await win.keyboard.press('Enter');
        let preview = await modal(win, 30);
        check('the preview names the new files', !!preview && /Move 3 packages to Directory\.Build\.props\?/.test(preview.text)
            && /New file src[\\/]Directory\.Build\.props: Newtonsoft\.Json 13\.0\.3 StyleCop\.Analyzers 1\.1\.118/.test(preview.text)
            && /New file tests[\\/]Directory\.Build\.props: coverlet\.collector 6\.0\.4/.test(preview.text), preview?.text);
        check('the preview names the project that gains a package and the raised version', /Other\.Tests\.csproj: coverlet\.collector/.test(preview?.text ?? '')
            && /Lib\.csproj: Newtonsoft\.Json 13\.0\.1 → 13\.0\.3/.test(preview?.text ?? ''), preview?.text);
        await preview.press('Cancel');
        await win.waitForTimeout(1500); // deliberate: Cancel writes nothing, as above
        check('Cancel in the preview writes nothing', nothingWritten());

        await contextMenu(win, tree, 'Shared', [MENU]);
        await pickQuick(win, /^coverlet\.collector/, 60);
        await win.keyboard.press('Enter');
        preview = await modal(win, 30);
        await preview.press('Move');
        const src = (await waitForFileContent(file('src/Directory.Build.props'), text => /<\/Project>/.test(text))).text;
        check('src/Directory.Build.props imports the one above and has both packages, StyleCop with its metadata',
            /GetPathOfFileAbove\('Directory\.Build\.props'/.test(src) && /<PackageReference Include="Newtonsoft\.Json" Version="13\.0\.3" \/>/.test(src)
            && /<PackageReference Include="StyleCop\.Analyzers" Version="1\.1\.118">\s*<PrivateAssets>all<\/PrivateAssets>/.test(src), src);
        const tests = (await waitForFileContent(file('tests/Directory.Build.props'), text => /<\/Project>/.test(text))).text;
        check('tests/Directory.Build.props has coverlet.collector only', /<PackageReference Include="coverlet\.collector" Version="6\.0\.4" \/>/.test(tests) && !/Test\.Sdk/.test(tests), tests);
        // The props files are written before the project files: wait for those too
        check('the references leave the project files', await until(win, async () => !/PackageReference/.test(read('src/App/App.csproj')) && !/coverlet/.test(read('tests/Lib.Tests/Lib.Tests.csproj'))),
            read('src/App/App.csproj'));
        check('a package not picked stays in its projects', /Microsoft\.NET\.Test\.Sdk" Version="17\.14\.0"/.test(read('tests/Lib.Tests/Lib.Tests.csproj')), read('tests/Lib.Tests/Lib.Tests.csproj'));
        const toast = await waitForToast(win, /Moved 3 packages to Directory\.Build\.props/, 240);
        const toastText = toast ? (await toast.innerText()).replace(/\s+/g, ' ') : '';
        check('the restore is reported as done', /The solution restored\./.test(toastText), toastText);
        await clearToasts(win);

        await expandAfter(win, tree, ['Shared', 'tests', 'Other.Tests', 'Dependencies', 'Packages']);
        let packages = [];
        check('the tree shows the package Other.Tests got', await until(win, async () => (packages = await projectPackages(tree, 'Other.Tests')).some(row => row.startsWith('coverlet.collector')), 60),
            JSON.stringify(packages));
    } finally { await app.close(); }
});
