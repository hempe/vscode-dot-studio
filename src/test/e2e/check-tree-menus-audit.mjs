// docs/context-menus.md, the Solution Explorer entries no other check drove through the menu (1.6 audit), on the Contoso sample with two
// projects outside the solution written by the check (extra/Shop.Extra, lib/Legacy), for a .slnx and a .sln:
// - solution folder "tests" > Add > Existing Project...: Shop.Extra goes into the solution, nested under tests (the file and the tree); the
//   same project again from the solution's Add > Existing Project... says "Shop.Extra.csproj is already in the solution." and writes nothing
// - Add > New Solution Folder "tools" on the solution, Rename to "build-tools"; Cut on Shop.Extra and Paste on build-tools moves it there;
//   Remove on build-tools asks naming the 1 project, then the folder and Shop.Extra leave the solution file and the tree, the files stay on disk
// - a solution item (README.md; on the .sln added first with the solution's Add > Existing Item...) renamed in the tree: the file on disk and
//   the solution entry follow
// - `dotnet sln list` reads the result: the nine projects of the sample
// On the .slnx only (project files, not the solution file):
// - Shop.Worker > Dependencies > Add Assembly Reference...: lib/Legacy's built Legacy.dll becomes <Reference Include="Legacy"> with its
//   HintPath, Assemblies > Legacy shows in the tree, `dotnet build` of Shop.Worker succeeds; the same dll again warns and writes nothing
// - Dependencies > Restore Dependencies restores Shop.Worker (its obj/project.assets.json is written)
// - Shop.Generators and Shop.Core unloaded: Shop.Web's menu has Load Entire Dependency Tree, which loads both again (Shop.Core needs
//   Shop.Generators: also through another project)
// - Ctrl+C on the folder Pricing/Discounts and Ctrl+V on Catalog: a copy with both files, the originals stay; Ctrl+V on Discounts itself
//   (a folder into itself) is refused with Visual Studio's message (#122) and makes no Discounts/Discounts
// - Ctrl+C at once after a click (on a folder, on a file) acts on the row clicked, not on the one focused before (#121)
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, toSln, launch, openSolutionExplorer, expandPath, rowByName, contextMenu, answerInput, answerFileDialog, modal, waitForToast,
    clearToasts, renameRow, settle, rowInfo, rowsNamed, contextMenuOn, part, check, sh, waitForFileContent, closeHint, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const kinds = (process.env.KINDS ?? 'slnx,sln').split(',');
const files = {
    'extra/Shop.Extra/Shop.Extra.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`,
    'extra/Shop.Extra/Extra.cs': 'namespace Shop.Extra;\n\npublic class Extra { }\n',
    'lib/Legacy/Legacy.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`,
    'lib/Legacy/LegacyApi.cs': 'namespace Legacy;\n\npublic static class LegacyApi { public static int Answer => 42; }\n',
};

for (const kind of kinds) {
    const ws = prepareWorkspace({}, files);
    if (kind === 'sln') await toSln(ws);
    const solutionFile = join(ws.folder, kind === 'sln' ? 'Contoso.sln' : 'Contoso.slnx');
    const solution = () => readFileSync(solutionFile, 'utf8');
    const extraPath = join(ws.folder, 'extra/Shop.Extra/Shop.Extra.csproj');
    /** The solution folder (name) a project is nested in, read from the solution file; '' at the root, undefined when absent */
    const folderOf = project => {
        const text = solution();
        if (kind === 'slnx') {
            if (!new RegExp(`Path="[^"]*${project}\\.csproj"`).test(text)) return undefined;
            return (text.match(new RegExp(`<Folder Name="/([^"]+)/">(?:(?!</Folder>)[\\s\\S])*${project}\\.csproj`)) ?? [])[1] ?? '';
        }
        const guidOf = name => (text.match(new RegExp(`^Project\\("\\{[^}]+\\}"\\) = "${name}", "[^"]*", "(\\{[^}]+\\})"`, 'm')) ?? [])[1];
        const projectGuid = guidOf(project);
        if (!projectGuid) return undefined;
        const parent = (text.match(new RegExp(`^\\s*${projectGuid.replace(/[{}]/g, '\\$&')} = (\\{[^}]+\\})`, 'm')) ?? [])[1];
        if (!parent) return '';
        return (text.match(new RegExp(`^Project\\("\\{2150E333-8FDC-42A3-9474-1A3956D46DE8\\}"\\) = "([^"]+)", "[^"]*", "${parent.replace(/[{}]/g, '\\$&')}"`, 'm')) ?? [])[1];
    };

    const { app, win } = await launch(ws);
    const until = async (condition, seconds = 20) => {
        let value;
        for (let i = 0; i < seconds * 4; i++) {
            value = await condition();
            if (value) return value;
            await win.waitForTimeout(250);
        }
        return value;
    };
    const k = `[${kind}]`;

    try {
        const tree = await openSolutionExplorer(win);
        await closeHint(win, tree);
        await expandPath(win, tree, ['Contoso']);

        await part(`${k} Add > Existing Project... on a solution folder`, async () => {
            await contextMenu(win, tree, 'tests', ['Add', 'Existing Project...']);
            await answerFileDialog(win, extraPath);
            check(`${k} Shop.Extra goes into the solution, nested under tests`, await until(() => folderOf('Shop.Extra') === 'tests'), solution());
            await expandPath(win, tree, ['tests']);
            const extra = await until(() => rowInfo(tree, 'Shop.Extra'));
            const tests = await rowInfo(tree, 'tests');
            check(`${k} and shows under tests in the tree`, !!extra && !!tests && extra.depth > tests.depth, JSON.stringify({ extra, tests }));
        });

        await part(`${k} the same project again`, async () => {
            const before = solution();
            await clearToasts(win);
            await contextMenu(win, tree, 'Contoso', ['Add', 'Existing Project...']);
            await answerFileDialog(win, extraPath);
            check(`${k} says "Shop.Extra.csproj is already in the solution."`, !!await waitForToast(win, /Shop\.Extra\.csproj is already in the solution\./, 15),
                JSON.stringify(await win.locator('.notification-toast').allInnerTexts().catch(() => [])));
            check(`${k} and writes nothing`, solution() === before, solution());
            await clearToasts(win);
        });

        await part(`${k} a new solution folder: rename, paste a project, remove`, async () => {
            await contextMenu(win, tree, 'Contoso', ['Add', 'New Solution Folder']);
            await answerInput(win, 'tools');
            check(`${k} Add > New Solution Folder writes tools`, await until(() => kind === 'slnx' ? /<Folder Name="\/tools\/"/.test(solution()) : /= "tools", "tools"/.test(solution())), solution());
            await until(() => rowInfo(tree, 'tools'));
            await renameRow(win, tree, 'tools', 'build-tools');
            check(`${k} Rename makes it build-tools in the file`, await until(() => kind === 'slnx' ? /<Folder Name="\/build-tools\/"/.test(solution()) && !/\/tools\//.test(solution()) : /= "build-tools", "build-tools"/.test(solution()) && !/= "tools"/.test(solution())), solution());

            await until(() => rowInfo(tree, 'Shop.Extra'));
            await contextMenu(win, tree, 'Shop.Extra', ['Cut']);
            await until(() => rowInfo(tree, 'build-tools'));
            await contextMenu(win, tree, 'build-tools', ['Paste']);
            check(`${k} Cut on Shop.Extra, Paste on build-tools moves it there`, await until(() => folderOf('Shop.Extra') === 'build-tools'), solution());

            await settle(win, tree);
            await contextMenu(win, tree, 'build-tools', ['Remove']);
            const question = await modal(win, 10);
            check(`${k} Remove asks, naming the project in it`, /Remove solution folder 'build-tools' and the 1 project in it from the solution\? The files stay on disk\./.test(question?.text ?? ''), question?.text);
            await question?.press('Remove');
            check(`${k} the folder and Shop.Extra leave the solution file`, await until(() => !/build-tools/.test(solution()) && folderOf('Shop.Extra') === undefined), solution());
            check(`${k} and the tree`, await until(async () => !await rowInfo(tree, 'build-tools') && !await rowInfo(tree, 'Shop.Extra')));
            check(`${k} the project's files stay on disk`, existsSync(extraPath) && existsSync(join(ws.folder, 'extra/Shop.Extra/Extra.cs')));
        });

        await part(`${k} rename a solution item`, async () => {
            if (kind === 'sln') {
                // The .sln of toSln has no solution items: Add > Existing Item... on the solution makes "Solution Items" with README.md
                await contextMenu(win, tree, 'Contoso', ['Add', 'Existing Item...']);
                await answerFileDialog(win, join(ws.folder, 'README.md'));
                check(`${k} Add > Existing Item... on the solution puts README.md into "Solution Items"`,
                    await until(() => /= "Solution Items", "Solution Items"[\s\S]*?ProjectSection\(SolutionItems\) = preProject\s+README\.md = README\.md/.test(solution())), solution());
            }
            await expandPath(win, tree, ['Solution Items']);
            await until(() => rowInfo(tree, 'README.md'));
            await renameRow(win, tree, 'README.md', 'ABOUT.md');
            check(`${k} the file is renamed on disk`, await until(() => existsSync(join(ws.folder, 'ABOUT.md')) && !existsSync(join(ws.folder, 'README.md'))));
            check(`${k} and in the solution file`, await until(() => /ABOUT\.md/.test(solution()) && !/README\.md/.test(solution())), solution());
            check(`${k} and the tree`, await until(async () => !!await rowInfo(tree, 'ABOUT.md')));
        });

        await part(`${k} dotnet sln list reads the result`, async () => {
            const out = await sh(ws, `dotnet sln ${kind === 'sln' ? 'Contoso.sln' : 'Contoso.slnx'} list`);
            const listed = out.split(/\r?\n/).filter(line => /\.csproj\s*$/.test(line));
            check(`${k} the nine projects of the sample`, listed.length === 9 && !/Shop\.Extra/.test(out), out);
            if (kind === 'sln') check(`${k} the .sln keeps its CRLF line ends after all these edits`, !/[^\r]\n/.test(solution()), JSON.stringify(solution().slice(0, 400)));
        });

        if (kind === 'slnx') {
            await part('Add Assembly Reference...', async () => {
                const build = await sh(ws, 'dotnet build lib/Legacy/Legacy.csproj -nologo');
                const dll = join(ws.folder, `lib/Legacy/bin/Debug/${tfm}/Legacy.dll`);
                check('(lib/Legacy built)', existsSync(dll), build.slice(-600));
                const csprojPath = join(ws.folder, 'src/Shop.Worker/Shop.Worker.csproj');
                const csproj = () => readFileSync(csprojPath, 'utf8');
                await expandPath(win, tree, ['src', 'Shop.Worker']);
                await contextMenu(win, tree, 'Dependencies', ['Add Assembly Reference...']);
                await answerFileDialog(win, dll);
                check('Legacy.dll becomes a <Reference> with its HintPath',
                    await until(() => new RegExp(String.raw`<Reference Include="Legacy">\s*<HintPath>\.\.[\\/]\.\.[\\/]lib[\\/]Legacy[\\/]bin[\\/]Debug[\\/]${tfm.replace('.', '\\.')}[\\/]Legacy\.dll<\/HintPath>\s*<\/Reference>`).test(csproj())), csproj());
                await expandPath(win, tree, ['Dependencies', 'Assemblies']);
                check('Dependencies > Assemblies shows Legacy', await until(async () => !!await rowInfo(tree, 'Legacy')));
                const before = csproj();
                await clearToasts(win);
                await contextMenu(win, tree, 'Dependencies', ['Add Assembly Reference...']);
                await answerFileDialog(win, dll);
                const warning = await waitForToast(win, /Legacy/, 15);
                check('the same dll again warns', !!warning, JSON.stringify(await win.locator('.notification-toast').allInnerTexts().catch(() => [])));
                check('and writes nothing', csproj() === before, csproj());
                await clearToasts(win);
                const out = await sh(ws, 'dotnet build src/Shop.Worker/Shop.Worker.csproj -nologo');
                check('dotnet build of Shop.Worker with the reference succeeds', /Build succeeded/.test(out), out.slice(-1200));
            });

            await part('Restore Dependencies', async () => {
                // Not built yet (Shop.Worker's build restored Shop.Worker and Shop.Core only)
                const assets = join(ws.folder, 'tests/Shop.Core.Tests/obj/project.assets.json');
                check('(Shop.Core.Tests is not restored yet)', !existsSync(assets));
                await expandPath(win, tree, ['tests', 'Shop.Core.Tests']);
                // Shop.Worker's Dependencies is open above; the test project's is the last one
                const deps = await rowsNamed(tree, 'Dependencies');
                await contextMenuOn(win, deps[deps.length - 1].locator, ['Restore Dependencies']);
                const { ok, text } = await waitForFileContent(assets, s => /"project"\s*:/.test(s), { seconds: 180 });
                check('Restore Dependencies on Shop.Core.Tests writes its obj/project.assets.json', ok, text.slice(0, 200));
            });

            await part('Load Entire Dependency Tree', async () => {
                await expandPath(win, tree, ['src']);
                await contextMenu(win, tree, 'Shop.Generators', ['Unload Project']);
                await until(() => rowInfo(tree, 'Shop.Generators (unloaded)'));
                await contextMenu(win, tree, 'Shop.Core', ['Unload Project']);
                check('Shop.Core and Shop.Generators unloaded', !!await until(() => rowInfo(tree, 'Shop.Core (unloaded)')) && !!await rowInfo(tree, 'Shop.Generators (unloaded)'));
                await contextMenu(win, tree, 'Shop.Web', ['Load Entire Dependency Tree']);
                check('Load Entire Dependency Tree on Shop.Web loads Shop.Core and Shop.Generators (through Shop.Core) again',
                    await until(async () => !await rowInfo(tree, 'Shop.Core (unloaded)') && !await rowInfo(tree, 'Shop.Generators (unloaded)') && !!await rowInfo(tree, 'Shop.Core'), 30));
            });

            await part('copy and paste a folder', async () => {
                const core = join(ws.folder, 'src/Shop.Core');
                await expandPath(win, tree, ['src', 'Shop.Core', 'Pricing']);
                await rowByName(tree, 'Discounts').click();
                await win.waitForTimeout(500);
                await win.keyboard.press('Control+c');
                await rowByName(tree, 'Catalog').click();
                await win.waitForTimeout(500);
                await win.keyboard.press('Control+v');
                const copied = await until(() => existsSync(join(core, 'Catalog/Discounts/BulkDiscount.cs')) && existsSync(join(core, 'Catalog/Discounts/IDiscount.cs')));
                check('Ctrl+C on Discounts, Ctrl+V on Catalog copies the folder with its files', copied);
                check('the originals stay', existsSync(join(core, 'Pricing/Discounts/BulkDiscount.cs')));
                await clearToasts(win);
                await settle(win, tree);
                // Pricing's Discounts (the last row of the name), onto itself
                const discounts = await rowsNamed(tree, 'Discounts');
                await discounts[discounts.length - 1].locator.click();
                await win.waitForTimeout(500);
                await win.keyboard.press('Control+c');
                await win.waitForTimeout(300);
                await win.keyboard.press('Control+v');
                const nested = join(core, 'Catalog/Discounts/Discounts');
                const nestedPricing = join(core, 'Pricing/Discounts/Discounts');
                const message = await waitForToast(win, /Cannot paste 'Discounts': the destination folder is a subfolder of the source folder\./, 10);
                check('Ctrl+V of a folder onto itself makes no copy inside it', !existsSync(nested) && !existsSync(nestedPricing));
                check('and says why, as Visual Studio does (#122)', !!message, JSON.stringify(await win.locator('.notification-toast').allInnerTexts().catch(() => [])));
            });

            // #121: Ctrl+C at once after a click on another row acts on the row clicked, not on the one focused before (a click on a file
            // waited 250 ms for a double click before it selected the row)
            await part('a key at once after a click', async () => {
                const core = join(ws.folder, 'src/Shop.Core');
                await settle(win, tree);
                await rowByName(tree, 'Catalog').click();
                await win.waitForTimeout(800); // Catalog is the focused row for sure
                await rowByName(tree, 'Orders').click();
                await win.keyboard.press('Control+c');
                await win.waitForTimeout(800);
                await rowByName(tree, 'Pricing').click();
                await win.waitForTimeout(800);
                await win.keyboard.press('Control+v');
                const orders = await until(() => existsSync(join(core, 'Pricing/Orders/Order.cs')), 10);
                check('Ctrl+C right after a click on the folder Orders copies Orders, not Catalog focused before (#121)', orders && !existsSync(join(core, 'Pricing/Catalog')));

                await expandPath(win, tree, ['Catalog']);
                await rowByName(tree, 'Order.cs').click();
                await win.waitForTimeout(800); // Order.cs (in Orders) is the focused row for sure
                await rowByName(tree, 'Product.cs').click();
                await win.keyboard.press('Control+c');
                await win.waitForTimeout(800);
                await rowByName(tree, 'Pricing').click();
                await win.waitForTimeout(800);
                await win.keyboard.press('Control+v');
                const product = await until(() => existsSync(join(core, 'Pricing/Product.cs')), 10);
                check('Ctrl+C right after a click on the file Product.cs copies Product.cs, not Order.cs focused before (#121)', product && !existsSync(join(core, 'Pricing/Order.cs')));
            });
        }
    } finally {
        await app.close();
    }
}
