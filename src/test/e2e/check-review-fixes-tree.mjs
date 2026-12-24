// manual-testing.md, "Review fixes in VS Code" (the tree's file and reference operations) and "Review fixes, solution model":
// - Delete on a project whose project file sits next to the solution (`dotnet new console -o .`): the question says only the project file goes to
//   the trash because the folder holds the solution; after Delete the solution and Program.cs stay. On a project in its own folder: the folder goes
// - Add File... and Add Folder... with the name of an existing file or folder: "already exists", the file keeps its content
// - names with /, \, .., :, *, a trailing dot or CON: refused with the reason for Add File..., Add Folder... and Rename of a file, a folder, a project
//   and a solution item; nothing changes on disk
// - Dependencies > Projects/Assemblies/Packages > Remove (one, and two selected, from the menu): only the exact reference goes (Core leaves
//   MyCore), comments, blank lines and CRLF stay, a strong-named Reference Include="Legacy, Version=..." is removed; under Central Package
//   Management the last user's Remove asks about the unused PackageVersion (check-cpm-*'s local feed, cpm-lib.mjs)
// - solution model: `dotnet sln add` / `remove` from a shell while open (the new project with its files, no row for the removed one, the other
//   projects keep their expansion); a solution item written as `docs\readme.md` shows as readme.md, opens, Remove from Solution removes it; a
//   project with a self-closing <Target Name="X" /> before its items takes Remove Link, Remove of a package and a drop onto Dependencies; a folder
//   `build/` holding compiled files of the project shows in the tree
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, expandPath, rowInfo, rowsNamed, rowByName, contextMenu, contextMenuOn, renameRow, modal, waitForToast, clearToasts,
    editorTabs, isolateHome, sh, settle, part, writeSln, tempRoot, check, appFramework } from './lib.mjs';
import { expect } from './expect.mjs';
import { prepareCpm, launch as launchCpm, openProjectManager, openTab, selectPackage, chooseVersion, button, closeEditors } from './cpm-lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const until = async (win, fn, seconds = 20) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
const toastTexts = async win => JSON.stringify(await win.locator('.notification-toast').allInnerTexts());

/** Every file and folder below `root` with its size (bin, obj and .vs left out): what "nothing on disk changed" compares */
function listing(root) {
    const out = [];
    const walk = dir => {
        for (const entry of readdirSync(dir).sort()) {
            if (['bin', 'obj', '.vs'].includes(entry)) continue;
            const full = join(dir, entry);
            const stat = statSync(full);
            out.push(`${relative(root, full)}${stat.isDirectory() ? '/' : `:${stat.size}`}`);
            if (stat.isDirectory()) walk(full);
        }
    };
    walk(root);
    return out.join('\n');
}

const deepest = async (tree, name) => (await rowsNamed(tree, name)).sort((a, b) => b.depth - a.depth)[0]?.locator;

// --- Delete Project (its own small solution: a console project next to Side.sln, a library in its own folder) ---
{
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const ws = { work, folder: join(work, 'Side') };
    mkdirSync(join(ws.folder, '.vscode'), { recursive: true });
    mkdirSync(join(ws.folder, 'Lib'), { recursive: true });
    writeFileSync(join(ws.folder, '.vscode/settings.json'), '{}');
    // As `dotnet new console -o .` writes it, next to the solution; it compiles Lib's file too (no Remove), like the real thing
    writeFileSync(join(ws.folder, 'Side.csproj'), `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n`);
    writeFileSync(join(ws.folder, 'Program.cs'), 'Console.WriteLine("Hello, World!");\n');
    writeFileSync(join(ws.folder, 'Lib/Lib.csproj'), `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n`);
    writeFileSync(join(ws.folder, 'Lib/Class1.cs'), 'namespace Lib;\n\npublic class Class1 { }\n');
    writeSln(ws, 'Side.sln', { '': ['Side.csproj', 'Lib/Lib.csproj'] });
    // A solution item as Visual Studio writes it into a .sln: with a backslash
    mkdirSync(join(ws.folder, 'docs'));
    writeFileSync(join(ws.folder, 'docs/readme.md'), '# Side\n');
    const slnPath = join(ws.folder, 'Side.sln');
    writeFileSync(slnPath, readFileSync(slnPath, 'utf8').replace('\r\nGlobal\r\n', '\r\nProject("{2150E333-8FDC-42A3-9474-1A3956D46DE8}") = "Solution Items", "Solution Items", "{0000000A-0000-4000-8000-000000000000}"\r\n\tProjectSection(SolutionItems) = preProject\r\n\t\tdocs\\readme.md = docs\\readme.md\r\n\tEndProjectSection\r\nEndProject\r\nGlobal\r\n'));
    isolateHome(ws);
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        await expandPath(win, tree, ['Side']);
        await settle(win, tree);
        const sln = () => readFileSync(join(ws.folder, 'Side.sln'), 'utf8');

        await part('a solution item written with a backslash', async () => {
            await expandPath(win, tree, ['Solution Items']);
            check('docs\\readme.md shows as readme.md', !!await rowInfo(tree, 'readme.md'), JSON.stringify(await tree.locator('.tree-node').allTextContents()));
            await contextMenu(win, tree, 'readme.md', ['Open']);
            check('it opens', await until(win, async () => (await editorTabs(win)).includes('readme.md')), JSON.stringify(await editorTabs(win)));
            await contextMenu(win, tree, 'readme.md', ['Remove from Solution']);
            // A question first, if any
            const ask = await modal(win, 3);
            if (ask) await ask.press('Remove');
            check('Remove from Solution takes it out of the .sln', await until(win, () => !/readme\.md/.test(sln())), sln());
            check('the file stays on disk', existsSync(join(ws.folder, 'docs/readme.md')));
            check('and the row leaves the tree', await until(win, async () => !await rowInfo(tree, 'readme.md')));
        });

        await part('Delete a project next to the solution', async () => {
            await contextMenuOn(win, await deepest(tree, 'Side'), ['Delete']);
            const ask = await modal(win);
            check('the question says only the project file goes to the trash, the folder holds the solution', !!ask && /Delete project 'Side'\?/.test(ask.text) && /only the project file is moved to the trash, because its folder also holds the solution/.test(ask.text), ask?.text);
            if (ask) await ask.press('Delete');
            // Without a trash (a desktop without one) the extension asks to delete permanently
            const permanently = await modal(win, 3);
            if (permanently) await permanently.press('Delete Permanently');
            check('Side.csproj is gone', await until(win, () => !existsSync(join(ws.folder, 'Side.csproj'))));
            check('Side.sln and Program.cs stay, Lib too', existsSync(join(ws.folder, 'Side.sln')) && existsSync(join(ws.folder, 'Program.cs')) && existsSync(join(ws.folder, 'Lib/Lib.csproj')));
            check('the solution no longer lists Side', await until(win, () => !/"Side", "Side\.csproj"/.test(sln())) && /"Lib"/.test(sln()), sln());
        });

        await part('Delete a project in its own folder', async () => {
            await settle(win, tree);
            await contextMenuOn(win, await deepest(tree, 'Lib'), ['Delete']);
            const ask = await modal(win);
            check('the question says its folder is moved to the trash', !!ask && /Delete project 'Lib'\? It is removed from the solution and its folder is moved to the trash\./.test(ask.text), ask?.text);
            if (ask) await ask.press('Delete');
            const permanently = await modal(win, 3);
            if (permanently) await permanently.press('Delete Permanently');
            check('the folder Lib is gone', await until(win, () => !existsSync(join(ws.folder, 'Lib'))));
            check('the solution and Program.cs stay', existsSync(join(ws.folder, 'Side.sln')) && existsSync(join(ws.folder, 'Program.cs')) && !/"Lib"/.test(sln()), sln());
        });
    } finally { await app.close(); }
}

// --- Names, existing names and references on the Contoso sample with three projects added ---
const crlf = text => text.replace(/\r?\n/g, '\r\n');
const appProject = crlf(`<Project Sdk="Microsoft.NET.Sdk">

  <!-- App: references to remove one by one -->
  <PropertyGroup>
    <TargetFramework>${tfm}</TargetFramework>
  </PropertyGroup>

  <ItemGroup>
    <!-- the two cores -->
    <ProjectReference Include="..\\Core\\Core.csproj" />

    <ProjectReference Include="..\\MyCore\\MyCore.csproj" />
  </ItemGroup>

  <ItemGroup>
    <Reference Include="Legacy, Version=1.2.0.0, Culture=neutral, PublicKeyToken=0123456789abcdef">
      <HintPath>lib\\Legacy.dll</HintPath>
    </Reference>
    <!-- kept until the multi-selection -->
    <Reference Include="MyLegacy">
      <HintPath>lib\\MyLegacy.dll</HintPath>
    </Reference>
  </ItemGroup>

  <ItemGroup>
    <!-- packages -->
    <PackageReference Include="Humanizer.Core" Version="2.14.1" />

    <PackageReference Include="Humanizer.Core.de" Version="2.14.1" />
  </ItemGroup>

</Project>
`);
const library = `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n`;
{
    const sample = join(import.meta.dirname, '../../../scripts/screenshots/sample');
    const slnx = readFileSync(join(sample, 'Contoso.slnx'), 'utf8').replace('  <Folder Name="/tests/">',
        '  <Folder Name="/refs/">\n    <Project Path="src/App/App.csproj" />\n    <Project Path="src/Core/Core.csproj" />\n    <Project Path="src/MyCore/MyCore.csproj" />\n  </Folder>\n  <Folder Name="/tests/">');
    const ws = prepareWorkspace({}, {
        'Contoso.slnx': slnx, 'src/App/App.csproj': appProject, 'src/Core/Core.csproj': library, 'src/MyCore/MyCore.csproj': library,
        'src/Core/CoreThing.cs': 'namespace Core;\n\npublic class CoreThing { }\n',
        // Folders the tree skips unless the project compiles files from them
        'src/Shop.Generators/build/BuildStep.cs': 'namespace Shop.Generators;\n\ninternal static class BuildStep { }\n',
        'src/Shop.Generators/packages/PackageInfo.cs': 'namespace Shop.Generators;\n\ninternal static class PackageInfo { }\n',
        'src/Shop.Generators/coverage/CoverageInfo.cs': 'namespace Shop.Generators;\n\ninternal static class CoverageInfo { }\n',
    });
    isolateHome(ws);
    const appPath = join(ws.folder, 'src/App/App.csproj');
    const app_ = () => readFileSync(appPath, 'utf8');
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Orders']);
        await settle(win, tree);
        const orderFile = join(ws.folder, 'src/Shop.Core/Orders/Order.cs');
        const order = readFileSync(orderFile, 'utf8');

        /** Add File... / Add Folder... on a row, the name typed into the new row's input */
        const addNew = async (rowName, kind, name) => {
            await contextMenu(win, tree, rowName, ['Add', kind === 'file' ? 'New File' : 'New Folder']);
            const input = tree.locator('input.rename-input').first();
            await input.waitFor({ timeout: 8000 });
            await input.fill(name);
            await input.press('Enter');
            await win.waitForTimeout(1200);
        };

        await part('existing names', async () => {
            const before = listing(ws.folder);
            await addNew('Orders', 'file', 'Order.cs');
            const file = await waitForToast(win, /Order\.cs already exists/, 10);
            check('Add File... with the name of an existing file: "already exists"', !!file, await toastTexts(win));
            check('the file keeps its content', readFileSync(orderFile, 'utf8') === order);
            await clearToasts(win);
            await addNew('Shop.Core', 'folder', 'Pricing');
            const folder = await waitForToast(win, /Pricing already exists/, 10);
            check('Add Folder... with the name of an existing folder: "already exists"', !!folder, await toastTexts(win));
            await clearToasts(win);
            check('nothing changed on disk', listing(ws.folder) === before);
            await settle(win, tree);
            check('no new row is left over', (await rowsNamed(tree, 'Order.cs')).length === 1 && (await rowsNamed(tree, 'Pricing')).length === 1 && await tree.locator('input.rename-input').count() === 0);
        });

        const bad = [
            ['a/b', /A name cannot contain \/ or \\\./],
            ['a\\b', /A name cannot contain \/ or \\\./],
            ['..', /"\.\." is not a valid name\./],
            ['a:b', /A name cannot contain any of the characters/],
            ['a*b', /A name cannot contain any of the characters/],
            ['a.', /A name cannot end with a dot or a space\./],
            ['CON', /"CON" is a reserved name on Windows\./],
        ];
        const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

        await part('names refused for Add File... and Add Folder...', async () => {
            const before = listing(ws.folder);
            for (const [name, reason] of bad) {
                for (const kind of ['file', 'folder']) {
                    await addNew('Orders', kind, name);
                    const toast = await waitForToast(win, new RegExp(`Cannot create "${esc(name)}": ${reason.source}`), 10);
                    check(`Add ${kind === 'file' ? 'File' : 'Folder'}... "${name}": refused with the reason`, !!toast, await toastTexts(win));
                    await clearToasts(win);
                }
            }
            check('nothing changed on disk', listing(ws.folder) === before, listing(ws.folder));
            await settle(win, tree);
            check('no new row is left over', await tree.locator('input.rename-input').count() === 0);
        });

        await part('names refused for Rename', async () => {
            await expandPath(win, tree, ['Solution Items']);
            const before = listing(ws.folder);
            const slnxText = readFileSync(join(ws.folder, 'Contoso.slnx'), 'utf8');
            for (const [what, row] of [['a file', 'Order.cs'], ['a folder', 'Orders'], ['a project', 'Shop.Worker'], ['a solution item', 'README.md']]) {
                for (const [name, reason] of bad) {
                    await renameRow(win, tree, row, name);
                    const toast = await waitForToast(win, new RegExp(`Cannot rename to "${esc(name)}": ${reason.source}`), 10);
                    check(`Rename of ${what} (${row}) to "${name}": refused with the reason`, !!toast, await toastTexts(win));
                    await clearToasts(win);
                    // Escape leaves an input that stayed (the rename is over either way)
                    if (await tree.locator('input.rename-input').count()) await win.keyboard.press('Escape');
                }
            }
            check('nothing changed on disk', listing(ws.folder) === before, listing(ws.folder));
            check('the solution file is unchanged', readFileSync(join(ws.folder, 'Contoso.slnx'), 'utf8') === slnxText);
        });

        await part('Remove of references', async () => {
            await expandPath(win, tree, ['refs', 'App', 'Dependencies', 'Projects']);
            await settle(win, tree);
            let expected = appProject;

            await contextMenuOn(win, await deepest(tree, 'Core'), ['Remove']);
            let ask = await modal(win);
            check('Remove on the project reference Core asks', !!ask && /remove Core from the project/.test(ask.text), ask?.text);
            if (ask) await ask.press('Remove');
            expected = expected.replace('    <ProjectReference Include="..\\Core\\Core.csproj" />\r\n', '');
            check('only Core goes: MyCore, the comments, blank lines and CRLF stay (byte for byte)', await until(win, () => app_() === expected), JSON.stringify(app_()));

            await expandPath(win, tree, ['Assemblies']);
            await settle(win, tree);
            await contextMenuOn(win, tree.locator('.tree-node').filter({ hasText: /Legacy \(1\.2\.0\.0\)/ }).first(), ['Remove']);
            ask = await modal(win);
            if (ask) await ask.press('Remove');
            expected = expected.replace('    <Reference Include="Legacy, Version=1.2.0.0, Culture=neutral, PublicKeyToken=0123456789abcdef">\r\n      <HintPath>lib\\Legacy.dll</HintPath>\r\n    </Reference>\r\n', '');
            check('the strong-named Reference Include="Legacy, Version=..." is removed, MyLegacy stays (byte for byte)', await until(win, () => app_() === expected), JSON.stringify(app_()));

            // Two selected (Ctrl+click) and Remove from the menu: one question, both go
            await settle(win, tree);
            await (await deepest(tree, 'MyCore')).click();
            await win.waitForTimeout(500);
            await win.keyboard.down('ControlOrMeta');
            await (await deepest(tree, 'MyLegacy')).click();
            await win.keyboard.up('ControlOrMeta');
            await expect(tree.locator('.tree-node.selected')).toHaveCount(2);
            // Remove from the menu of a selected row acts on the selection (the Delete key needs the webview to have reported its focus,
            // which Playwright's clicks after a menu do not always bring about)
            await contextMenuOn(win, await deepest(tree, 'MyLegacy'), ['Remove']);
            ask = await modal(win);
            check('MyCore and MyLegacy selected, Remove: one question for 2 references', !!ask && /Remove 2 references from their projects\?/.test(ask.text), ask?.text);
            if (ask) await ask.press('Remove');
            expected = expected.replace('    <ProjectReference Include="..\\MyCore\\MyCore.csproj" />\r\n', '')
                .replace('    <Reference Include="MyLegacy">\r\n      <HintPath>lib\\MyLegacy.dll</HintPath>\r\n    </Reference>\r\n', '');
            check('both go, the rest byte for byte', await until(win, () => app_() === expected), JSON.stringify(app_()));

            await expandPath(win, tree, ['Packages']);
            await settle(win, tree);
            const humanizer = (await tree.locator('.tree-node').filter({ hasText: /Humanizer\.Core(?!\.de)/ }).all()).at(-1);
            await contextMenuOn(win, humanizer, ['Remove']);
            ask = await modal(win);
            if (ask) await ask.press('Remove');
            expected = expected.replace('    <PackageReference Include="Humanizer.Core" Version="2.14.1" />\r\n', '');
            // dotnet remove package writes the project file: it truncates it first, and a read meanwhile gets an empty file (Windows, run
            // 50408482202: both checks read ""). The file counts as written once it is a project again
            const written = () => /<\/Project>/.test(app_());
            const removed = await until(win, () => written() && !/"Humanizer\.Core"/.test(app_()), 60);
            check('Remove on the package Humanizer.Core: only it goes, Humanizer.Core.de stays', removed && /"Humanizer\.Core\.de"/.test(app_()), app_());
            check('and the project file keeps its comments, blank lines and CRLF (byte for byte)', await until(win, () => app_() === expected, 10), JSON.stringify(app_()));
        });

        await part('build, packages and coverage folders with compiled files', async () => {
            await expandPath(win, tree, ['src', 'Shop.Generators']);
            await settle(win, tree);
            for (const [folder, file] of [['build', 'BuildStep.cs'], ['packages', 'PackageInfo.cs'], ['coverage', 'CoverageInfo.cs']]) {
                const row = await rowInfo(tree, folder);
                check(`Shop.Generators shows its folder ${folder}/ (it compiles ${file})`, !!row && row.expandable, JSON.stringify(row));
                if (!row) continue;
                await expandPath(win, tree, [folder]);
                check(`and ${folder}/ holds ${file}`, await until(win, async () => !!await rowInfo(tree, file), 10));
            }
        });

        await part('a project added and removed from a shell', async () => {
            // Shop.Core > Orders is open (the first part): it stays open through both changes
            await expandPath(win, tree, ['src', 'Shop.Core', 'Orders']);
            await settle(win, tree);
            mkdirSync(join(ws.folder, 'src/Added'), { recursive: true });
            writeFileSync(join(ws.folder, 'src/Added/Added.csproj'), library);
            writeFileSync(join(ws.folder, 'src/Added/AddedThing.cs'), 'namespace Added;\n\npublic class AddedThing { }\n');
            const added = await sh(ws, 'dotnet sln Contoso.slnx add --solution-folder src src/Added/Added.csproj');
            check('dotnet sln add wrote it', /Added\.csproj/.test(readFileSync(join(ws.folder, 'Contoso.slnx'), 'utf8')), added);
            check('the tree shows the new project without a reload', await until(win, async () => !!await rowInfo(tree, 'Added'), 30));
            await expandPath(win, tree, ['Added']);
            check('with its own files', await until(win, async () => !!await rowInfo(tree, 'AddedThing.cs'), 30), JSON.stringify(await tree.locator('.tree-node').allTextContents()));
            check('Shop.Core > Orders stays open (Order.cs shows)', !!await rowInfo(tree, 'Order.cs'));
            const removed = await sh(ws, 'dotnet sln Contoso.slnx remove src/Added/Added.csproj');
            check('dotnet sln remove took it out', !/Added\.csproj/.test(readFileSync(join(ws.folder, 'Contoso.slnx'), 'utf8')), removed);
            check('the row of the removed project goes', await until(win, async () => !await rowInfo(tree, 'Added') && !await rowInfo(tree, 'AddedThing.cs'), 30));
            check('Shop.Core > Orders is still open', !!await rowInfo(tree, 'Order.cs'));
        });
    } finally { await app.close(); }
}

// --- Central Package Management: the last user's Remove asks about the PackageVersion (the cpm fixture on a local feed) ---
{
    // App starts with a self-closing <Target Name="X" /> before its items (it used to hide the rest of the file from the item edits)
    // and links ../Shared/Shared.cs
    const cpm = await prepareCpm({ files: {
        'App/App.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n\n  <Target Name="X" />\n\n  <ItemGroup>\n    <PackageReference Include="Newtonsoft.Json" />\n    <PackageReference Include="Serilog" />\n    <PackageReference Include="Polly" />\n    <Compile Include="..\\Shared\\Shared.cs" Link="Shared.cs" />\n  </ItemGroup>\n\n</Project>\n',
        'Shared/Shared.cs': 'public class Shared { }\n',
    } });
    const { app, win } = await launchCpm(cpm.ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        await clearToasts(win);
        await part('a self-closing Target before the items', async () => {
            const target = '  <Target Name="X" />\n';
            // A package version edit: Set for This Project Only writes VersionOverride
            const manager = await openProjectManager(win, tree, 'App');
            await openTab(win, manager, 'Installed');
            await selectPackage(win, manager, 'Serilog');
            await chooseVersion(win, manager, '4.0.0');
            await button(manager, 'Set for This Project Only').click();
            check('Set for This Project Only writes VersionOverride into App.csproj', await until(win, () => /<PackageReference Include="Serilog" VersionOverride="4\.0\.0" \/>/.test(cpm.read('App/App.csproj')), 60), cpm.read('App/App.csproj'));
            await closeEditors(win);
            // Remove Link
            await expandPath(win, tree, ['Central', 'App']);
            await settle(win, tree);
            await contextMenu(win, tree, 'Shared.cs', ['Remove Link']);
            check('Remove Link takes the linked Compile item out', await until(win, () => !/Shared\.cs/.test(cpm.read('App/App.csproj')), 30), cpm.read('App/App.csproj'));
            check('the file stays', existsSync(join(cpm.ws.folder, 'Shared/Shared.cs')));
            // The drop of Legacy onto App's Dependencies
            await settle(win, tree);
            const from = rowByName(tree, 'Legacy');
            const to = (await rowsNamed(tree, 'Dependencies'))[0].locator;
            const centre = async locator => { await locator.scrollIntoViewIfNeeded(); const b = await locator.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
            const a = await centre(from);
            await win.mouse.move(a.x, a.y, { steps: 3 });
            await win.mouse.down();
            const b = await centre(to);
            await win.mouse.move(b.x, b.y - 3, { steps: 12 });
            await win.mouse.move(b.x, b.y, { steps: 4 });
            await win.waitForTimeout(300);
            await win.mouse.up();
            check('Legacy dropped onto App\'s Dependencies adds the ProjectReference', await until(win, () => /<ProjectReference Include="\.\.[\\/]Legacy[\\/]Legacy\.csproj"/.test(cpm.read('App/App.csproj')), 30), cpm.read('App/App.csproj'));
            check('the Target stays where it was', cpm.read('App/App.csproj').includes(`</PropertyGroup>\n\n${target}`), cpm.read('App/App.csproj'));
            await clearToasts(win);
        });
        await part('Remove of a package under Central Package Management', async () => {
            await expandPath(win, tree, ['Central', 'App', 'Dependencies', 'Packages']);
            await settle(win, tree);
            await contextMenuOn(win, tree.locator('.tree-node').filter({ hasText: /^\W*Serilog\b/ }).last(), ['Remove']);
            let ask = await modal(win);
            if (ask) await ask.press('Remove');
            check('Remove on Serilog in App (OptOut still uses it): no PackageVersion question, the PackageReference goes', await until(win, () => !/"Serilog"/.test(cpm.read('App/App.csproj')), 60), cpm.read('App/App.csproj'));
            check('no question about the PackageVersion yet', !await modal(win, 3));
            check('Directory.Packages.props keeps Serilog', /Include="Serilog"/.test(cpm.read('Directory.Packages.props')));

            await expandPath(win, tree, ['OptOut']);
            await settle(win, tree);
            const optOut = (await rowsNamed(tree, 'OptOut'))[0];
            // OptOut's Dependencies > Packages: the Dependencies and Packages rows right below OptOut
            const below = tree.locator('.tree-node').filter({ hasText: /^\W*Serilog\b/ });
            const deps = (await rowsNamed(tree, 'Dependencies')).filter(r => r.depth > optOut.depth);
            await deps.at(-1).locator.click();
            await win.keyboard.press('ArrowRight');
            await win.waitForTimeout(800);
            const packages = (await rowsNamed(tree, 'Packages')).at(-1);
            await packages.locator.click();
            await win.keyboard.press('ArrowRight');
            await settle(win, tree);
            await contextMenuOn(win, below.last(), ['Remove']);
            ask = await modal(win);
            if (ask) await ask.press('Remove');
            const question = await modal(win, 60);
            check('Remove on Serilog in OptOut, its last user: asks whether to remove its version from Directory.Packages.props', !!question && /No project uses Serilog any more\. Remove its version from Directory\.Packages\.props\?/.test(question.text), question?.text);
            if (question) await question.press('Remove');
            check('Remove takes the PackageVersion out', await until(win, () => !/Include="Serilog"/.test(cpm.read('Directory.Packages.props')), 30), cpm.read('Directory.Packages.props'));
            check('and the PackageReference out of OptOut', !/"Serilog"/.test(cpm.read('OptOut/OptOut.csproj')), cpm.read('OptOut/OptOut.csproj'));
        });
    } finally { await app.close(); cpm.feed.close(); }
}
