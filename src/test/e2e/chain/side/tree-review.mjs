// Side tour S-tree-review: the Solution Explorer's review fixes on Contoso, without the C# extension (as the old checks ran), moved in
// nearly as they were (ctx.record per check() of the old check):
// - check-tracking.mjs: trackActiveItem off and on, Ctrl+Alt+L (S-tree-review.1, .2)
// - check-hover.mjs: the hover highlight under Playwright's mouse, after a drop (.3)
// - check-hover-real-mouse.mjs: the same with the X pointer (xdotool) onto another webview; Linux only, as the old check (.4)
// - check-review-fixes-tree.mjs: a solution item with a backslash and Delete of projects on a small Side.sln next to Contoso.slnx, opened
//   with Open Solution... (the old check's own folder; .5); existing and refused names, Remove of references, folders with compiled
//   files, dotnet sln add/remove from a shell on Contoso with three projects added (.6-.12). Its last part (Central Package Management on
//   the cpm fixture with a local feed) is not here: it needs the feed of check-cpm-*'s side tour (S-cpm).
//
// Fixtures -> how they enter the chain: `from: 'contoso'` (prepareWorkspace's copy); the files the old checks gave prepareWorkspace are
// written by the steps (a detour or the side tour's end takes them out again); `ownHome`: Delete moves files to the trash of the run's home.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { collapseAll, escapeRegExp, fresh, json, quickOpen, recorded, tfm } from '../steps-lib.mjs';

const SETTINGS = '.vscode/settings.json';
/** Writes `values` into the workspace settings (kept what is there) */
function setSettings(ctx, values) {
    let current = {};
    try { current = JSON.parse(readFileSync(ctx.at(SETTINGS), 'utf8')); } catch { /* none yet */ }
    mkdirSync(dirname(ctx.at(SETTINGS)), { recursive: true });
    writeFileSync(ctx.at(SETTINGS), JSON.stringify({ ...current, ...values }, null, 2));
}
const writeFiles = (ctx, files) => {
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(ctx.at(path)), { recursive: true });
        writeFileSync(ctx.at(path), text);
    }
};
const read = (ctx, path) => readFileSync(ctx.at(path), 'utf8');
const toastTexts = async ctx => json(await ctx.win.locator('.notification-toast').allInnerTexts());
const deepest = async (ctx, tree, name) => (await ctx.L.rowsNamed(tree, name)).sort((a, b) => b.depth - a.depth)[0]?.locator;
const rowOf = (tree, name) => tree.locator('.tree-node').filter({ has: tree.locator(`xpath=.//*[normalize-space(.)="${name}"]`) }).first();
const hoveredRows = tree => tree.locator('.tree-node.hovered').evaluateAll(l => l.map(e => e.textContent.trim()));

/** Every file and folder below `root` with its size (bin, obj, .vs and the chain's .git left out): what "nothing on disk changed" compares */
function listing(root) {
    const out = [];
    const walk = dir => {
        for (const entry of readdirSync(dir).sort()) {
            if (['bin', 'obj', '.vs', '.git'].includes(entry)) continue;
            const full = join(dir, entry);
            const stat = statSync(full);
            out.push(`${relative(root, full)}${stat.isDirectory() ? '/' : `:${stat.size}`}`);
            if (stat.isDirectory()) walk(full);
        }
    };
    walk(root);
    return out.join('\n');
}

/** .NET: Open Solution... and the solution's row in the quick pick; true once the tree's root row is that solution */
async function openSolution(ctx, tree, name) {
    await ctx.L.runCommand(ctx.win, '.NET: Open Solution...');
    await ctx.L.pickQuick(ctx.win, new RegExp(`^${escapeRegExp(name)}\\.slnx?\\b`));
    const root = () => tree.locator('.tree-node').first().textContent().then(t => t.trim(), () => '');
    return ctx.waitFor(async () => await root() === name, 30);
}

// --- check-review-fixes-tree's files ------------------------------------------------------------------------------------------

const crlf = text => text.replace(/\r?\n/g, '\r\n');
const appProject = () => crlf(`<Project Sdk="Microsoft.NET.Sdk">

  <!-- App: references to remove one by one -->
  <PropertyGroup>
    <TargetFramework>${tfm()}</TargetFramework>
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
const library = () => `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>${tfm()}</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n`;
const APP = 'src/App/App.csproj';

const BAD = [
    ['a/b', /A name cannot contain \/ or \\\./],
    ['a\\b', /A name cannot contain \/ or \\\./],
    ['..', /"\.\." is not a valid name\./],
    ['a:b', /A name cannot contain any of the characters/],
    ['a*b', /A name cannot contain any of the characters/],
    ['a.', /A name cannot end with a dot or a space\./],
    ['CON', /"CON" is a reserved name on Windows\./],
];

/** Add File... / Add Folder... on a row, the name typed into the new row's input; waits until the input is gone */
async function addNew(ctx, tree, rowName, kind, name) {
    await ctx.L.contextMenu(ctx.win, tree, rowName, ['Add', kind === 'file' ? 'New File' : 'New Folder']);
    const input = tree.locator('input.rename-input').first();
    await input.waitFor({ timeout: 8000 });
    await input.fill(name);
    await input.press('Enter');
    await ctx.waitFor(async () => await tree.locator('input.rename-input').count() === 0, 10, 200);
}

export default {
    id: 'S-tree-review', title: 'Solution Explorer review fixes: tracking, hover, names, references, Delete', from: 'contoso',
    leaves: 'Contoso with the projects App, Core and MyCore added under refs (references partly removed)',
    launch: { ownHome: true },
    steps: [
        {
            id: 'S-tree-review.1', title: 'trackActiveItem off (the default): opening a file leaves the tree alone', budget: 120,
            tour: { do: 'Open **src/Shop.Web/Program.cs** with Quick Open.', expect: 'No row of the Solution Explorer is selected.', doc: 'docs/settings.md' },
            run: async ctx => {
                // the tree as VS Code starts it (no row clicked: a click selects it)
                const tree = await ctx.tree();
                await ctx.waitFor(async () => await tree.locator('.tree-node').count() > 0, 30);
                await quickOpen(ctx, 'src/Shop.Web/Program.cs');
                // the tree must NOT select a row: watched for 3 s
                const selected = await ctx.waitFor(async () => await tree.locator('.tree-node.selected').count() > 0, 3, 250);
                ctx.record('tracking-off-selects-nothing', !selected, json(await tree.locator('.tree-node.selected').allTextContents()));
            },
            expect: recorded(['tracking-off-selects-nothing']),
        },
        {
            id: 'S-tree-review.2', title: 'trackActiveItem on: the tree follows the editor without taking the focus; Ctrl+Alt+L focuses it', budget: 120, detour: true,
            tour: {
                do: 'Set `shinobi.solutionExplorer.trackActiveItem` to true; open **Shop.Web/Program.cs**, then **Index.cshtml.cs**; press **Ctrl+Alt+L**.',
                expect: 'Each file is selected in the tree (Index.cshtml.cs revealed under Index.cshtml) while the editor keeps the focus; Ctrl+Alt+L moves the focus to the tree.',
                doc: 'docs/settings.md',
            },
            run: async ctx => {
                await fresh(ctx);
                setSettings(ctx, { 'shinobi.solutionExplorer.trackActiveItem': true });
                const tree = await ctx.tree();
                const selectedRows = () => tree.locator('.tree-node.selected').allTextContents();
                const editorFocused = () => ctx.win.locator('.monaco-editor.focused').count().then(n => n > 0);
                // the setting read on the next editor change: until it is, the editor is opened again
                let ok = false;
                for (let i = 0; i < 3 && !ok; i++) {
                    await quickOpen(ctx, 'src/Shop.Web/Program.cs');
                    ok = await ctx.waitFor(async () => (await selectedRows()).some(t => t.includes('Program.cs')), 10, 250);
                    if (!ok) await ctx.L.runCommand(ctx.win, 'View: Close All Editors');
                }
                ctx.record('program-cs-selected', ok, json(await selectedRows()));
                ctx.record('editor-kept-focus', await editorFocused(), 'the editor lost the focus after Program.cs');
                await quickOpen(ctx, 'src/Shop.Web/Pages/Index.cshtml.cs');
                ctx.record('index-cshtml-cs-selected', await ctx.waitFor(async () => (await selectedRows()).some(t => t.includes('Index.cshtml.cs')), 15, 250), json(await selectedRows()));
                ctx.record('editor-kept-focus-2', await editorFocused(), 'the editor lost the focus after Index.cshtml.cs');
                await ctx.win.keyboard.press('Control+Alt+l');
                const focused = await ctx.waitFor(async () => await tree.evaluate(() => document.hasFocus()) && !await editorFocused(), 15, 250);
                ctx.record('ctrl-alt-l-focuses', focused, `tree focus ${await tree.evaluate(() => document.hasFocus()).catch(() => '?')}, editor focused ${await editorFocused()}`);
            },
            expect: recorded(['program-cs-selected', 'editor-kept-focus', 'index-cshtml-cs-selected', 'editor-kept-focus-2', 'ctrl-alt-l-focuses']),
        },
        {
            id: 'S-tree-review.3', title: 'The hover highlight follows the mouse, leaves with it and after a drop', budget: 120, detour: true,
            tour: {
                do: 'Expand **Shop.Web**; move the mouse over **Pages**, **wwwroot**, onto the activity bar, below the last row; drag **appsettings.json** onto **wwwroot**; move the mouse again.',
                expect: 'The row under the mouse is highlighted; nothing when the mouse is off the rows and right after the drop; the highlight returns when the mouse moves.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const { win } = ctx;
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Web']);
                const hovered = () => hoveredRows(tree);
                const centre = async name => { const b = await rowOf(tree, name).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
                const moveTo = async name => { const p = await centre(name); await win.mouse.move(p.x, p.y, { steps: 4 }); };
                const is = async (slug, want, seconds = 10) => ctx.record(slug, await ctx.waitFor(async () => want(await hovered()), seconds, 200), json(await hovered()));

                await moveTo('Pages');
                await is('row-under-mouse-highlighted', n => json(n) === '["Pages"]');
                await moveTo('wwwroot');
                await is('highlight-moves', n => json(n) === '["wwwroot"]');
                await win.mouse.move(24, 400, { steps: 6 });
                await is('goes-when-mouse-leaves', n => n.length === 0);
                await moveTo('wwwroot');
                await win.mouse.move(200, 800, { steps: 6 });
                await is('goes-below-last-row', n => n.length === 0);

                // appsettings.json dragged onto wwwroot
                const from = await centre('appsettings.json');
                const to = await centre('wwwroot');
                await win.mouse.move(from.x, from.y, { steps: 3 });
                await win.mouse.down();
                await win.mouse.move(to.x, to.y - 4, { steps: 12 });
                await win.mouse.move(to.x, to.y, { steps: 4 });
                // the drop target shows before the release (what the old check gave 300 ms)
                await ctx.waitFor(async () => await tree.locator('.tree-node.drag-over, .tree-node.drop-target').count() > 0, 1, 100);
                await win.mouse.up();
                ctx.record('drop-moved-file', await ctx.waitFor(() => existsSync(ctx.at('src/Shop.Web/wwwroot/appsettings.json')), 15), 'src/Shop.Web/wwwroot/appsettings.json not there');
                await is('nothing-highlighted-after-drop', n => n.length === 0);
                // The tree may still change after the drop (Windows CI: wwwroot's new child moved the rows, the mouse landed on
                // favicon.ico, run 51750909277): each try finds Pages where it is now and moves onto it
                let nudge = 0;
                ctx.record('returns-when-mouse-moves', await ctx.waitFor(async () => {
                    const p = await centre('Pages');
                    nudge = (nudge + 1) % 4;
                    await win.mouse.move(p.x + 2 + nudge, p.y, { steps: 3 });
                    await win.mouse.move(p.x + 6 + nudge, p.y + 1, { steps: 3 });
                    return json(await hovered()) === '["Pages"]';
                }, 10, 200), json(await hovered()));
            },
            expect: recorded(['row-under-mouse-highlighted', 'highlight-moves', 'goes-when-mouse-leaves', 'goes-below-last-row', 'drop-moved-file', 'nothing-highlighted-after-drop', 'returns-when-mouse-moves']),
        },
        {
            id: 'S-tree-review.4', title: 'The real X pointer: the highlight goes when the pointer moves onto the Options tab', budget: 120, detour: true,
            // as check-hover-real-mouse.mjs: Linux only (the X server's pointer), with xdotool
            only: ['linux'], needs: ['xdotool'],
            tour: {
                do: 'Open **.NET: Options...**; move the mouse over **Pages**, **wwwroot**, straight onto the Options tab, back onto **Pages**.',
                expect: 'The row under the pointer is highlighted; the highlight goes on the Options tab and returns on a row.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const { win } = ctx;
                const tree = await ctx.tree();
                await ctx.L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Web']);
                await ctx.L.runCommand(win, '.NET: Options...');
                const options = await ctx.L.findFrame(win, /Options pages|Projects and Solutions/, 60);
                ctx.record('options-tab-open', !!options, json(await ctx.L.editorTabs(win)));
                if (!options) return;
                // page coordinates to the screen: the window's place on the X screen (no window manager under Xvfb)
                const origin = await win.evaluate(() => ({ x: window.screenX, y: window.screenY, ratio: window.devicePixelRatio }));
                const pointerTo = (x, y) => execFileSync('xdotool', ['mousemove', String(Math.round((origin.x + x) * origin.ratio)), String(Math.round((origin.y + y) * origin.ratio))]);
                let at = { x: 0, y: 0 };
                const glide = (x, y, steps = 6) => {
                    for (let i = 1; i <= steps; i++) pointerTo(at.x + (x - at.x) * i / steps, at.y + (y - at.y) * i / steps);
                    at = { x, y };
                };
                const centre = async name => { const b = await rowOf(tree, name).boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
                const only = name => async () => json(await hoveredRows(tree)) === json([name]);

                let p = await centre('Pages');
                glide(p.x, p.y);
                ctx.record('row-under-pointer-highlighted', await ctx.waitFor(only('Pages'), 10, 250), json(await hoveredRows(tree)));
                p = await centre('wwwroot');
                glide(p.x, p.y);
                ctx.record('highlight-moves-with-pointer', await ctx.waitFor(only('wwwroot'), 10, 250), json(await hoveredRows(tree)));
                const target = await options.locator('body').boundingBox();
                glide(target.x + target.width / 2, target.y + target.height / 2, 4);
                ctx.record('goes-onto-options-tab', await ctx.waitFor(async () => (await hoveredRows(tree)).length === 0, 10, 250), json(await hoveredRows(tree)));
                p = await centre('Pages');
                glide(p.x, p.y, 4);
                ctx.record('returns-on-a-row', await ctx.waitFor(only('Pages'), 10, 250), json(await hoveredRows(tree)));
            },
            expect: recorded(['options-tab-open', 'row-under-pointer-highlighted', 'highlight-moves-with-pointer', 'goes-onto-options-tab', 'returns-on-a-row']),
        },
        {
            id: 'S-tree-review.5', title: 'Side.sln: a solution item written with a backslash; Delete of a project next to the solution and of one in its own folder', budget: 240, detour: true,
            tour: {
                do: 'Write Side.sln next to Contoso.slnx (Side.csproj beside it, Lib/Lib.csproj, the solution item `docs\\readme.md`); **.NET: Open Solution...** > Side; open and **Remove from Solution** readme.md; **Delete** the project Side, then Lib; open Contoso again.',
                expect: 'readme.md shows, opens and leaves the .sln (the file stays); Delete of Side says only the project file goes to the trash (the folder holds the solution) and leaves Side.sln and Program.cs; Delete of Lib moves its folder to the trash.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const { win, L } = ctx;
                // as `dotnet new console -o .` writes it, next to the solution
                await writeFiles(ctx, {
                    'Side.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${tfm()}</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n`,
                    'Program.cs': 'Console.WriteLine("Hello, World!");\n',
                    'Lib/Lib.csproj': library(),
                    'Lib/Class1.cs': 'namespace Lib;\n\npublic class Class1 { }\n',
                    'docs/readme.md': '# Side\n',
                });
                L.writeSln(ctx.ws, 'Side.sln', { '': ['Side.csproj', 'Lib/Lib.csproj'] });
                // a solution item as Visual Studio writes it into a .sln: with a backslash
                writeFileSync(ctx.at('Side.sln'), read(ctx, 'Side.sln').replace('\r\nGlobal\r\n', '\r\nProject("{2150E333-8FDC-42A3-9474-1A3956D46DE8}") = "Solution Items", "Solution Items", "{0000000A-0000-4000-8000-000000000000}"\r\n\tProjectSection(SolutionItems) = preProject\r\n\t\tdocs\\readme.md = docs\\readme.md\r\n\tEndProjectSection\r\nEndProject\r\nGlobal\r\n'));
                const sln = () => read(ctx, 'Side.sln');
                const tree = await ctx.tree();
                if (!await openSolution(ctx, tree, 'Side')) throw new Error(`Open Solution... did not switch to Side: ${json(await ctx.L.rowsNamed(tree, 'Side').then(r => r.length))}`);
                await L.expandPath(win, tree, ['Side', 'Solution Items']);

                // a solution item written with a backslash
                ctx.record('readme-shows', await ctx.waitFor(async () => !!await L.rowInfo(tree, 'readme.md'), 20), json(await tree.locator('.tree-node').allTextContents()));
                await L.contextMenu(win, tree, 'readme.md', ['Open']);
                ctx.record('readme-opens', await ctx.waitFor(async () => (await L.editorTabs(win)).includes('readme.md'), 20), json(await L.editorTabs(win)));
                await L.contextMenu(win, tree, 'readme.md', ['Remove from Solution']);
                const question = await L.modal(win, 3);
                if (question) await question.press('Remove');
                ctx.record('readme-removed-from-sln', (await ctx.file('Side.sln', text => /EndGlobal/.test(text) && !/readme\.md/.test(text), 20)).ok, sln());
                ctx.record('readme-stays-on-disk', existsSync(ctx.at('docs/readme.md')), 'docs/readme.md is gone');
                ctx.record('readme-row-goes', await ctx.waitFor(async () => !await L.rowInfo(tree, 'readme.md'), 20), json(await tree.locator('.tree-node').allTextContents()));

                // Delete a project next to the solution
                await L.contextMenuOn(win, await deepest(ctx, tree, 'Side'), ['Delete']);
                let ask = await L.modal(win);
                ctx.record('side-question', !!ask && /Delete project 'Side'\?/.test(ask.text) && /only the project file is moved to the trash, because its folder also holds the solution/.test(ask.text), ask?.text);
                if (ask) await ask.press('Delete');
                // without a trash (a desktop without one) the extension asks to delete permanently
                let permanently = await L.modal(win, 3);
                if (permanently) await permanently.press('Delete Permanently');
                ctx.record('side-csproj-gone', await ctx.waitFor(() => !existsSync(ctx.at('Side.csproj')), 20), 'Side.csproj is still there');
                ctx.record('side-sln-program-lib-stay', existsSync(ctx.at('Side.sln')) && existsSync(ctx.at('Program.cs')) && existsSync(ctx.at('Lib/Lib.csproj')), listing(ctx.ws.folder).split('\n').filter(l => !l.includes('/')).join(', '));
                ctx.record('sln-no-longer-lists-side', (await ctx.file('Side.sln', text => /EndGlobal/.test(text) && !/"Side", "Side\.csproj"/.test(text) && /"Lib"/.test(text), 20)).ok, sln());

                // Delete a project in its own folder
                await L.settle(win, tree);
                await L.contextMenuOn(win, await deepest(ctx, tree, 'Lib'), ['Delete']);
                ask = await L.modal(win);
                ctx.record('lib-question', !!ask && /Delete project 'Lib'\? It is removed from the solution and its folder is moved to the trash\./.test(ask.text), ask?.text);
                if (ask) await ask.press('Delete');
                permanently = await L.modal(win, 3);
                if (permanently) await permanently.press('Delete Permanently');
                ctx.record('lib-folder-gone', await ctx.waitFor(() => !existsSync(ctx.at('Lib')), 20), 'Lib is still there');
                const { ok: noLib } = await ctx.file('Side.sln', text => /EndGlobal/.test(text) && !/"Lib"/.test(text), 20);
                ctx.record('solution-and-program-stay', noLib && existsSync(ctx.at('Side.sln')) && existsSync(ctx.at('Program.cs')), sln());

                // Contoso again for the steps after this one
                await fresh(ctx);
                if (!await openSolution(ctx, tree, 'Contoso')) ctx.note('Open Solution... did not switch back to Contoso');
            },
            expect: recorded(['readme-shows', 'readme-opens', 'readme-removed-from-sln', 'readme-stays-on-disk', 'readme-row-goes', 'side-question', 'side-csproj-gone', 'side-sln-program-lib-stay', 'sln-no-longer-lists-side', 'lib-question', 'lib-folder-gone', 'solution-and-program-stay']),
        },
        {
            id: 'S-tree-review.6', title: 'Contoso gets a solution folder refs with App, Core and MyCore, and Shop.Generators compiles files in build, packages and coverage', budget: 120,
            tour: {
                do: 'Add the projects App (references to Core and MyCore, two assemblies, two packages, comments and CRLF), Core and MyCore to Contoso.slnx under `/refs/`; add build/, packages/ and coverage/ with a C# file each to Shop.Generators.',
                expect: 'The tree shows refs with App, Core and MyCore.',
            },
            run: async ctx => {
                await fresh(ctx);
                await writeFiles(ctx, {
                    [APP]: appProject(), 'src/Core/Core.csproj': library(), 'src/MyCore/MyCore.csproj': library(),
                    'src/Core/CoreThing.cs': 'namespace Core;\n\npublic class CoreThing { }\n',
                    // folders the tree skips unless the project compiles files from them
                    'src/Shop.Generators/build/BuildStep.cs': 'namespace Shop.Generators;\n\ninternal static class BuildStep { }\n',
                    'src/Shop.Generators/packages/PackageInfo.cs': 'namespace Shop.Generators;\n\ninternal static class PackageInfo { }\n',
                    'src/Shop.Generators/coverage/CoverageInfo.cs': 'namespace Shop.Generators;\n\ninternal static class CoverageInfo { }\n',
                });
                // Shop.Generators.csproj written again (the same text): the project is evaluated again with the new folders' files (the old
                // check had them before VS Code started; a project read before only learns of compiled files by a change of its file)
                writeFileSync(ctx.at('src/Shop.Generators/Shop.Generators.csproj'), read(ctx, 'src/Shop.Generators/Shop.Generators.csproj'));
                // written in place: a replaced file reads as deleted to the solution's watcher
                writeFileSync(ctx.at('Contoso.slnx'), read(ctx, 'Contoso.slnx').replace('  <Folder Name="/tests/">',
                    '  <Folder Name="/refs/">\n    <Project Path="src/App/App.csproj" />\n    <Project Path="src/Core/Core.csproj" />\n    <Project Path="src/MyCore/MyCore.csproj" />\n  </Folder>\n  <Folder Name="/tests/">'));
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso']);
                if (!await ctx.waitFor(async () => !!await ctx.L.rowInfo(tree, 'refs'), 30)) throw new Error(`no refs row: ${json(await tree.locator('.tree-node').allTextContents())}`);
            },
        },
        {
            id: 'S-tree-review.7', title: 'Add File... and Add Folder... with an existing name: "already exists", nothing changes', budget: 120,
            tour: { do: 'Right-click **Orders** > **Add** > **New File**, type **Order.cs**; right-click **Shop.Core** > **Add** > **New Folder**, type **Pricing**.', expect: 'Each time "... already exists"; Order.cs keeps its content; no row left over.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Orders']);
                await L.settle(win, tree);
                const order = read(ctx, 'src/Shop.Core/Orders/Order.cs');
                const before = listing(ctx.ws.folder);
                await addNew(ctx, tree, 'Orders', 'file', 'Order.cs');
                ctx.record('file-already-exists', !!await L.waitForToast(win, /Order\.cs already exists/, 10), await toastTexts(ctx));
                ctx.record('file-keeps-content', read(ctx, 'src/Shop.Core/Orders/Order.cs') === order, 'Order.cs changed');
                await L.clearToasts(win);
                await addNew(ctx, tree, 'Shop.Core', 'folder', 'Pricing');
                ctx.record('folder-already-exists', !!await L.waitForToast(win, /Pricing already exists/, 10), await toastTexts(ctx));
                await L.clearToasts(win);
                ctx.record('nothing-changed-on-disk', listing(ctx.ws.folder) === before, listing(ctx.ws.folder));
                await L.settle(win, tree);
                ctx.record('no-row-left-over', (await L.rowsNamed(tree, 'Order.cs')).length === 1 && (await L.rowsNamed(tree, 'Pricing')).length === 1 && await tree.locator('input.rename-input').count() === 0, json(await tree.locator('.tree-node').allTextContents()));
            },
            expect: recorded(['file-already-exists', 'file-keeps-content', 'folder-already-exists', 'nothing-changed-on-disk', 'no-row-left-over']),
        },
        {
            id: 'S-tree-review.8', title: 'Add File... and Add Folder... refuse names with /, \\, .., :, *, a trailing dot or CON', budget: 240,
            tour: { do: 'On **Orders**: **Add** > **New File** and **New Folder** with `a/b`, `a\\b`, `..`, `a:b`, `a*b`, `a.`, `CON`.', expect: 'Each is refused with its reason ("Cannot create ..."); nothing changes on disk.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Orders']);
                const before = listing(ctx.ws.folder);
                for (const [name, reason] of BAD) {
                    for (const kind of ['file', 'folder']) {
                        await addNew(ctx, tree, 'Orders', kind, name);
                        const toast = await L.waitForToast(win, new RegExp(`Cannot create "${escapeRegExp(name)}": ${reason.source}`), 10);
                        ctx.record('add-refused-with-reason', !!toast, `${kind} "${name}": ${await toastTexts(ctx)}`);
                        await L.clearToasts(win);
                    }
                }
                ctx.record('nothing-changed-on-disk', listing(ctx.ws.folder) === before, listing(ctx.ws.folder));
                await L.settle(win, tree);
                ctx.record('no-row-left-over', await tree.locator('input.rename-input').count() === 0, 'an input is left');
            },
            expect: recorded(['add-refused-with-reason', 'nothing-changed-on-disk', 'no-row-left-over']),
        },
        {
            id: 'S-tree-review.9', title: 'Rename refuses the same names for a file, a folder, a project and a solution item', budget: 360,
            tour: { do: 'Rename **Order.cs**, **Orders**, **Shop.Worker** and **README.md** to each of those names.', expect: 'Each is refused with its reason ("Cannot rename to ..."); nothing changes on disk or in Contoso.slnx.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await L.expandPath(win, tree, ['Contoso', 'Solution Items']);
                await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Orders']);
                const before = listing(ctx.ws.folder);
                const slnxText = read(ctx, 'Contoso.slnx');
                for (const [what, row] of [['a file', 'Order.cs'], ['a folder', 'Orders'], ['a project', 'Shop.Worker'], ['a solution item', 'README.md']]) {
                    for (const [name, reason] of BAD) {
                        // no pause after Enter: the refusal's message is waited for (28 renames x 1.5 s fixed, 42 s, 2026-12-30)
                        await L.renameRow(win, tree, row, name, { pause: 0 });
                        const toast = await L.waitForToast(win, new RegExp(`Cannot rename to "${escapeRegExp(name)}": ${reason.source}`), 10);
                        ctx.record('rename-refused-with-reason', !!toast, `${what} (${row}) to "${name}": ${await toastTexts(ctx)}`);
                        await L.clearToasts(win);
                        // Escape leaves an input that stayed (the rename is over either way)
                        if (await tree.locator('input.rename-input').count()) await win.keyboard.press('Escape');
                    }
                }
                ctx.record('nothing-changed-on-disk', listing(ctx.ws.folder) === before, listing(ctx.ws.folder));
                ctx.record('slnx-unchanged', read(ctx, 'Contoso.slnx') === slnxText, read(ctx, 'Contoso.slnx'));
            },
            expect: recorded(['rename-refused-with-reason', 'nothing-changed-on-disk', 'slnx-unchanged']),
        },
        {
            id: 'S-tree-review.10', title: "Remove of App's references: only the exact one goes, the file's comments, blank lines and CRLF stay", budget: 240,
            tour: {
                do: 'Expand **refs** > **App** > **Dependencies**: **Remove** the project reference Core; the assembly Legacy (1.2.0.0); MyCore and MyLegacy selected together; the package Humanizer.Core.',
                expect: 'One question each (one for the two); only the named reference leaves App.csproj (MyCore stays after Core goes, Humanizer.Core.de stays), the rest of the file byte for byte.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                const app = () => read(ctx, APP);
                await L.expandPath(win, tree, ['Contoso', 'refs', 'App', 'Dependencies', 'Projects']);
                await L.settle(win, tree);
                let expected = appProject();

                await L.contextMenuOn(win, await deepest(ctx, tree, 'Core'), ['Remove']);
                let ask = await L.modal(win);
                ctx.record('core-asks', !!ask && /remove Core from the project/.test(ask.text), ask?.text);
                if (ask) await ask.press('Remove');
                expected = expected.replace('    <ProjectReference Include="..\\Core\\Core.csproj" />\r\n', '');
                ctx.record('only-core-goes', (await ctx.file(APP, text => text === expected, 20)).ok, json(app()));

                await L.expandPath(win, tree, ['Assemblies']);
                await L.settle(win, tree);
                await L.contextMenuOn(win, tree.locator('.tree-node').filter({ hasText: /Legacy \(1\.2\.0\.0\)/ }).first(), ['Remove']);
                ask = await L.modal(win);
                if (ask) await ask.press('Remove');
                expected = expected.replace('    <Reference Include="Legacy, Version=1.2.0.0, Culture=neutral, PublicKeyToken=0123456789abcdef">\r\n      <HintPath>lib\\Legacy.dll</HintPath>\r\n    </Reference>\r\n', '');
                ctx.record('strong-named-removed', (await ctx.file(APP, text => text === expected, 20)).ok, json(app()));

                // two selected (Ctrl+click), Remove from the menu of a selected row: one question, both go
                await L.settle(win, tree);
                await (await deepest(ctx, tree, 'MyCore')).click();
                await ctx.waitFor(async () => await tree.locator('.tree-node.selected').count() === 1, 5, 100);
                await win.keyboard.down('ControlOrMeta');
                await (await deepest(ctx, tree, 'MyLegacy')).click();
                await win.keyboard.up('ControlOrMeta');
                if (!await ctx.waitFor(async () => await tree.locator('.tree-node.selected').count() === 2, 10, 200)) ctx.note(`selected ${json(await tree.locator('.tree-node.selected').allTextContents())}`);
                await L.contextMenuOn(win, await deepest(ctx, tree, 'MyLegacy'), ['Remove']);
                ask = await L.modal(win);
                ctx.record('two-selected-one-question', !!ask && /Remove 2 references from their projects\?/.test(ask.text), ask?.text);
                if (ask) await ask.press('Remove');
                expected = expected.replace('    <ProjectReference Include="..\\MyCore\\MyCore.csproj" />\r\n', '')
                    .replace('    <Reference Include="MyLegacy">\r\n      <HintPath>lib\\MyLegacy.dll</HintPath>\r\n    </Reference>\r\n', '');
                ctx.record('both-go', (await ctx.file(APP, text => text === expected, 20)).ok, json(app()));

                await L.expandPath(win, tree, ['Packages']);
                await L.settle(win, tree);
                const humanizer = (await tree.locator('.tree-node').filter({ hasText: /Humanizer\.Core(?!\.de)/ }).all()).at(-1);
                await L.contextMenuOn(win, humanizer, ['Remove']);
                ask = await L.modal(win);
                if (ask) await ask.press('Remove');
                expected = expected.replace('    <PackageReference Include="Humanizer.Core" Version="2.14.1" />\r\n', '');
                // dotnet remove package truncates the file first: it counts once it is a project again
                const { ok: removed, text } = await ctx.file(APP, t => /<\/Project>/.test(t) && !/"Humanizer\.Core"/.test(t), 60);
                ctx.record('package-only-it-goes', removed && /"Humanizer\.Core\.de"/.test(text), text);
                ctx.record('package-file-byte-for-byte', (await ctx.file(APP, t => t === expected, 10)).ok, json(app()));
            },
            expect: recorded(['core-asks', 'only-core-goes', 'strong-named-removed', 'two-selected-one-question', 'both-go', 'package-only-it-goes', 'package-file-byte-for-byte']),
        },
        {
            id: 'S-tree-review.11', title: 'Shop.Generators shows its folders build, packages and coverage, which hold compiled files', budget: 120,
            tour: { do: 'Expand **Shop.Generators**, then **build**, **packages** and **coverage**.', expect: 'Each folder shows with its C# file.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Generators']);
                await L.settle(win, tree);
                for (const [folder, file] of [['build', 'BuildStep.cs'], ['packages', 'PackageInfo.cs'], ['coverage', 'CoverageInfo.cs']]) {
                    await ctx.waitFor(async () => !!await L.rowInfo(tree, folder), 20);
                    const row = await L.rowInfo(tree, folder);
                    ctx.record('folder-shows', !!row && row.expandable, `${folder}: ${json(row)}`);
                    if (!row) { ctx.record('folder-holds-file', false, `${folder} not shown`); continue; }
                    await L.expandPath(win, tree, [folder]);
                    ctx.record('folder-holds-file', await ctx.waitFor(async () => !!await L.rowInfo(tree, file), 10), `${folder}/${file}`);
                }
            },
            expect: recorded(['folder-shows', 'folder-holds-file']),
        },
        {
            id: 'S-tree-review.12', title: 'dotnet sln add / remove from a shell: the tree follows, open folders stay open', budget: 180,
            tour: { do: 'With **Shop.Core** > **Orders** open, run `dotnet sln Contoso.slnx add --solution-folder src src/Added/Added.csproj`, expand **Added**; then `dotnet sln Contoso.slnx remove src/Added/Added.csproj`.', expect: 'Added shows with its file and goes again; Orders stays open throughout.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Orders']);
                await L.settle(win, tree);
                await writeFiles(ctx, { 'src/Added/Added.csproj': library(), 'src/Added/AddedThing.cs': 'namespace Added;\n\npublic class AddedThing { }\n' });
                const added = await L.sh(ctx.ws, 'dotnet sln Contoso.slnx add --solution-folder src src/Added/Added.csproj');
                ctx.record('sln-add-wrote-it', (await ctx.file('Contoso.slnx', /Added\.csproj/, 30)).ok, added);
                ctx.record('tree-shows-new-project', await ctx.waitFor(async () => !!await L.rowInfo(tree, 'Added'), 30), json(await tree.locator('.tree-node').allTextContents()));
                await L.expandPath(win, tree, ['Added']);
                ctx.record('with-its-own-files', await ctx.waitFor(async () => !!await L.rowInfo(tree, 'AddedThing.cs'), 30), json(await tree.locator('.tree-node').allTextContents()));
                ctx.record('orders-stays-open', !!await L.rowInfo(tree, 'Order.cs'), json(await tree.locator('.tree-node').allTextContents()));
                const removed = await L.sh(ctx.ws, 'dotnet sln Contoso.slnx remove src/Added/Added.csproj');
                ctx.record('sln-remove-took-it-out', (await ctx.file('Contoso.slnx', text => /<\/Solution>/.test(text) && !/Added\.csproj/.test(text), 30)).ok, removed);
                ctx.record('removed-row-goes', await ctx.waitFor(async () => !await L.rowInfo(tree, 'Added') && !await L.rowInfo(tree, 'AddedThing.cs'), 30), json(await tree.locator('.tree-node').allTextContents()));
                ctx.record('orders-still-open', !!await L.rowInfo(tree, 'Order.cs'), json(await tree.locator('.tree-node').allTextContents()));
            },
            expect: recorded(['sln-add-wrote-it', 'tree-shows-new-project', 'with-its-own-files', 'orders-stays-open', 'sln-remove-took-it-out', 'removed-row-goes', 'orders-still-open']),
        },
    ],
};
