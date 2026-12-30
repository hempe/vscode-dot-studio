// Side tour S-tree-items: where the Solution Explorer sits (shinobi.solutionExplorer.location) and its toolbar on a narrow side bar,
// Show All Files (pressed state, greyed rows, a linked file's badge, remembered per solution over a reload), Exclude From Project /
// Include In Project in every case the project file has. Moved in nearly as they were from check-explorer-location.mjs,
// check-show-all-files.mjs and check-exclude-include.mjs (each check(...) is a ctx.record of the same label; the IDs chapter 2's
// 2.15/2.16/2.21/2.22 already cover stay mapped there, coverage/02.json). Without the C# extension, as the old checks.
//
// Fixtures -> how they enter the chain: a fresh copy of Contoso (`from: 'contoso'`, as prepareWorkspace). The old checks' extra files
// are written by a setup step while VS Code runs (show-all-files: S-tree-items.7, exclude-include: S-tree-items.12), the settings the
// explorer-location check wrote while VS Code ran are written the same way; show-all-files' second start on the same profile is a
// Developer: Reload Window (the per-solution state lives in the workspace's storage either way). S-tree-items.11 puts the sample back
// before exclude-include; exclude-include is the last part (the side tour ends with it).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { json, recorded, rowNames, sampleText } from '../steps-lib.mjs';

// --- explorer-location ---------------------------------------------------------------------------------------------------------

const OWN = 'workbench.view.extension.shinobi-solution-explorer';
const SECONDARY = 'workbench.view.extension.shinobi-solution-explorer-secondary-sidebar';
const EXPLORER = 'workbench.view.explorer';
const setLocation = (ctx, location) => writeFileSync(ctx.at('.vscode/settings.json'), JSON.stringify({ 'shinobi.solutionExplorer.location': location }, null, 2));

/** The Solution Explorer's frame with rows, or undefined (the view is resolved again after each move: a new frame) */
async function treeFrame(win) {
    for (const frame of win.frames().filter(f => f.url().includes('fake.html'))) {
        if (await frame.locator('[data-vscode-context]').count().catch(() => 0) > 0) return frame;
    }
    return undefined;
}

/** { part, container } under the center of the frame's iframe */
async function whereIs(win, frame) {
    const box = await (await frame.frameElement()).boundingBox();
    if (!box) return { part: 'hidden', container: '' };
    return win.evaluate(({ x, y }) => {
        for (const name of ['sidebar', 'auxiliarybar', 'panel']) {
            const element = document.querySelector(`.part.${name}`);
            const r = element?.getBoundingClientRect();
            if (r && r.width > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) {
                const container = [...element.querySelectorAll('.content > .composite[id]')].find(c => c.offsetParent !== null);
                return { part: name, container: container?.id ?? '' };
            }
        }
        return { part: 'none', container: '' };
    }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
}

/** Ctrl+Alt+L (Focus Solution Explorer) until the tree's rows are visible where the setting put them */
async function showTree(ctx, wanted, seconds = 30) {
    let frame;
    let where;
    let tries = 0;
    await ctx.waitFor(async () => {
        if (tries++ % 6 === 0) await ctx.win.keyboard.press('Control+Alt+L');
        frame = await treeFrame(ctx.win);
        if (!frame || !await frame.locator('[data-vscode-context]').first().isVisible().catch(() => false)) return false;
        where = await whereIs(ctx.win, frame);
        return where.container === wanted;
    }, seconds, 500);
    return { frame, where };
}

const explorerHasSection = win => win.locator(`[id="${EXPLORER}"] .pane-header`, { hasText: /Solution Explorer/i }).count();
const headers = (win, container) => win.locator(`[id="${container}"] .pane-header`).evaluateAll(all => all.map(header => header.textContent.trim()));
const ownActivityItems = win => win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])').count();

/** Endpoints Explorer is a section of `container`, below the Solution Explorer (it moves with it) */
async function recordEndpointsWith(ctx, container, label) {
    let found = [];
    const ok = await ctx.waitFor(async () => {
        found = await headers(ctx.win, container);
        const solution = found.findIndex(h => /Solution Explorer/i.test(h));
        const endpoints = found.findIndex(h => /Endpoints Explorer/i.test(h));
        return solution >= 0 && endpoints > solution;
    }, 10, 250);
    ctx.record('endpoints-below', ok, `${label}: ${json(found)}`);
}

// --- show-all-files ------------------------------------------------------------------------------------------------------------

const CORE = 'src/Shop.Core/Shop.Core.csproj';
const SHOW_ALL_FILES = {
    'src/Shop.Core/Old/Hidden.cs': 'namespace Shop.Core.Old;\n\npublic class Hidden { }\n',
    'src/Shared/x.cs': 'namespace Shop.Shared;\n\npublic class X { }\n',
    // What a build leaves (the copy of the sample has none)
    'src/Shop.Core/bin/Debug/Shop.Core.dll': '',
    'src/Shop.Core/obj/project.assets.json': '{}',
};
const rowOf = (tree, name) => tree.locator('.tree-node').filter({ has: tree.locator(`xpath=.//*[normalize-space(.)="${name}"]`) }).first();
const classesOf = (tree, name) => rowOf(tree, name).evaluate(e => e.className, undefined, { timeout: 2000 }).catch(() => '');
const writeAll = (ctx, files) => {
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(join(ctx.at(path), '..'), { recursive: true });
        writeFileSync(ctx.at(path), text);
    }
};
/** .NET: Open Solution... and the solution's row picked; the tree's root row's name once it is `name` (or what it is after 20 s) */
async function openSolution(ctx, tree, name) {
    await ctx.L.runCommand(ctx.win, '.NET: Open Solution...');
    await ctx.L.pickQuick(ctx.win, new RegExp(`^${name}\\.slnx`));
    const root = () => tree.locator('.tree-node').first().textContent().then(t => t.trim(), () => '');
    await ctx.waitFor(async () => await root() === name, 20, 500);
    return root();
}

// --- exclude-include -----------------------------------------------------------------------------------------------------------

const WEB = 'src/Shop.Web/Shop.Web.csproj';
const CONSOLE = 'src/NewConsole/NewConsole.csproj';
function excludeIncludeFiles(ctx) {
    const tfm = ctx.L.appFramework();
    const core = sampleText(ctx, CORE).replace('</Project>', `  <PropertyGroup>
    <DefaultItemExcludes>$(DefaultItemExcludes);Skipped\\**;Big\\**</DefaultItemExcludes>
  </PropertyGroup>

  <ItemGroup>
    <Compile Include="..\\Shared\\Linked.cs" Link="Linked\\Linked.cs" />
    <Compile Include="Explicit.cs" />
  </ItemGroup>

  <ItemGroup>
    <Compile Remove="Block.cs"></Compile>
  </ItemGroup>

</Project>`);
    const web = sampleText(ctx, WEB).replace('</Project>', `  <PropertyGroup>
    <DefaultItemExcludes>$(DefaultItemExcludes);Pages\\Legacy\\**</DefaultItemExcludes>
  </PropertyGroup>

</Project>`);
    const files = {
        [CORE]: core,
        'src/Shop.Core/Exclude/A.cs': 'namespace Shop.Core.Exclude;\n\npublic class A { }\n',
        'src/Shop.Core/Exclude/notes.txt': 'notes\n',
        'src/Shop.Core/Skipped/B.cs': 'namespace Shop.Core.Skipped;\n\npublic class B { }\n',
        'src/Shop.Core/Explicit.cs': 'namespace Shop.Core;\n\npublic class Explicit { }\n',
        'src/Shop.Core/FromTargets.cs': 'namespace Shop.Core;\n\npublic class FromTargets { }\n',
        'src/Shop.Core/Directory.Build.targets': '<Project>\n  <ItemGroup>\n    <Compile Include="FromTargets.cs" />\n  </ItemGroup>\n</Project>\n',
        'src/Shop.Core/Block.cs': 'namespace Shop.Core;\n\npublic class Block { }\n',
        'src/Shared/Linked.cs': 'namespace Shop.Shared;\n\npublic class Linked { }\n',
        [WEB]: web,
        'src/Shop.Web/Pages/Legacy/Hello.cshtml': '@page\n@model Shop.Web.Pages.Legacy.HelloModel\n<p>Hello legacy</p>\n',
        'src/Shop.Web/Pages/Legacy/Hello.cshtml.cs': 'using Microsoft.AspNetCore.Mvc.RazorPages;\n\nnamespace Shop.Web.Pages.Legacy;\n\npublic class HelloModel : PageModel { }\n',
        'src/Shop.Web/Pages/Legacy/Strings.resx': '<?xml version="1.0" encoding="utf-8"?>\n<root>\n  <resheader name="resmimetype"><value>text/microsoft-resx</value></resheader>\n  <resheader name="version"><value>2.0</value></resheader>\n  <resheader name="reader"><value>System.Resources.ResXResourceReader, System.Windows.Forms, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089</value></resheader>\n  <resheader name="writer"><value>System.Resources.ResXResourceWriter, System.Windows.Forms, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b77a5c561934e089</value></resheader>\n</root>\n',
        'src/Shop.Web/Pages/Legacy/data.json': '{ "a": 1 }\n',
        'src/Shop.Web/Pages/Legacy/notes.txt': 'notes\n',
        'src/Shop.Web/Tools/Tools.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`,
        'src/Shop.Web/Tools/Tool.cs': 'namespace Shop.Web.Tools;\n\npublic class Tool { }\n',
        'src/Legacy/Legacy.csproj': '<?xml version="1.0" encoding="utf-8"?>\n<Project ToolsVersion="15.0" xmlns="http://schemas.microsoft.com/developer/msbuild/2003">\n  <PropertyGroup>\n    <OutputType>Library</OutputType>\n    <TargetFrameworkVersion>v4.8</TargetFrameworkVersion>\n  </PropertyGroup>\n  <ItemGroup>\n    <Compile Include="Class1.cs" />\n  </ItemGroup>\n  <Import Project="$(MSBuildToolsPath)\\Microsoft.CSharp.targets" />\n</Project>\n',
        'src/Legacy/Class1.cs': 'namespace Legacy { public class Class1 { } }\n',
        [CONSOLE]: `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${tfm}</TargetFramework>\n    <DefaultItemExcludes>$(DefaultItemExcludes);Legacy\\**</DefaultItemExcludes>\n  </PropertyGroup>\n</Project>\n`,
        'src/NewConsole/Program.cs': 'System.Console.WriteLine("hi");\n',
        'src/NewConsole/Legacy/Hello.cshtml': '<p>Hello</p>\n',
    };
    for (let i = 0; i < 210; i++) files[`src/Shop.Core/Big/F${i}.cs`] = `namespace Shop.Core.Big;\n\npublic class F${i} { }\n`;
    for (const f of ['.git/HEAD', '.vs/state.json', 'node_modules/x.js', 'bin/x.dll', 'obj/x.json', 'Big.csproj.user']) files[`src/Shop.Core/Big/${f}`] = 'x\n';
    return files;
}
const read = (ctx, path) => readFileSync(ctx.at(path), 'utf8');
/** The project file once `test` holds for its text (Windows writes files empty first): true/false within `seconds` */
const until = (ctx, fn, seconds = 20) => ctx.waitFor(async () => !!await fn(), seconds, 500);
const greyed = async (ctx, tree, name) => /\bexcluded\b/.test(await ctx.L.rowByName(tree, name).evaluate(e => e.className, undefined, { timeout: 2000 }).catch(() => ''));

export default {
    id: 'S-tree-items', title: 'Where the Solution Explorer sits, Show All Files, Exclude and Include', from: 'contoso',
    leaves: 'Contoso with the exclude-include files (the side tour ends there)',
    steps: [
        // ---------------------------------------------------------------- explorer-location
        {
            id: 'S-tree-items.1', title: 'location sidebar (the default): the Solution Explorer in its own container, Endpoints Explorer below it', budget: 90,
            tour: { do: 'Press **Ctrl+Alt+L**.', expect: 'The Solution Explorer shows its rows in its own container of the side bar; Endpoints Explorer is a section below it.', doc: 'docs/solution-explorer.md#moving-the-solution-explorer' },
            run: async ctx => {
                const { frame, where } = await showTree(ctx, OWN);
                ctx.record('own-container-at-start', !!frame && where?.part === 'sidebar' && where?.container === OWN, json(where));
                await recordEndpointsWith(ctx, OWN, 'sidebar');
            },
            expect: recorded(['own-container-at-start', 'endpoints-below']),
        },
        {
            id: 'S-tree-items.2', title: 'location explorer: Endpoints Explorer moves with it into the Explorer', budget: 90,
            tour: { do: 'Set `"shinobi.solutionExplorer.location": "explorer"` in the workspace settings.', expect: "The Solution Explorer and below it Endpoints Explorer are sections of VS Code's Explorer.", doc: 'docs/solution-explorer.md#moving-the-solution-explorer' },
            run: async ctx => {
                setLocation(ctx, 'explorer');
                const { frame, where } = await showTree(ctx, EXPLORER);
                if (!frame || where?.container !== EXPLORER) ctx.note(`the tree is not in the Explorer: ${json(where)}`);
                await recordEndpointsWith(ctx, EXPLORER, 'explorer');
            },
            expect: recorded(['endpoints-below']),
        },
        {
            id: 'S-tree-items.3', title: 'location sidebar after explorer: back in its own container, Endpoints Explorer too', budget: 90,
            tour: { do: 'Set the location to `"sidebar"`.', expect: "The Solution Explorer is back in its own container, no section of VS Code's Explorer; Endpoints Explorer below it.", doc: 'docs/solution-explorer.md#moving-the-solution-explorer' },
            run: async ctx => {
                setLocation(ctx, 'sidebar');
                const { frame, where } = await showTree(ctx, OWN);
                if (!frame || where?.container !== OWN) ctx.note(`not back in its own container: ${json(where)}`);
                await recordEndpointsWith(ctx, OWN, 'sidebar after explorer');
            },
            expect: recorded(['endpoints-below']),
        },
        {
            id: 'S-tree-items.4', title: 'location secondary-sidebar: in the secondary side bar, our activity bar item gone', budget: 90,
            tour: { do: 'Set the location to `"secondary-sidebar"`.', expect: 'The Solution Explorer and Endpoints Explorer are in the secondary side bar; the activity bar has no Solution Explorer item.', doc: 'docs/solution-explorer.md#moving-the-solution-explorer' },
            run: async ctx => {
                setLocation(ctx, 'secondary-sidebar');
                const { frame, where } = await showTree(ctx, SECONDARY);
                ctx.record('in-the-secondary-side-bar', !!frame && where?.part === 'auxiliarybar' && where?.container === SECONDARY, json(where));
                await recordEndpointsWith(ctx, SECONDARY, 'secondary-sidebar');
                const activity = await ownActivityItems(ctx.win);
                ctx.record('no-activity-bar-item', activity === 0, `${activity} items`);
            },
            expect: recorded(['in-the-secondary-side-bar', 'endpoints-below', 'no-activity-bar-item']),
        },
        {
            id: 'S-tree-items.5', title: 'location sidebar after secondary-sidebar: back in its own container', budget: 90,
            tour: { do: 'Set the location to `"sidebar"` again.', expect: 'The Solution Explorer is back in its own container of the side bar, Endpoints Explorer below it.', doc: 'docs/solution-explorer.md#moving-the-solution-explorer' },
            run: async ctx => {
                setLocation(ctx, 'sidebar');
                const { frame, where } = await showTree(ctx, OWN);
                ctx.record('back-from-the-secondary-side-bar', !!frame && where?.part === 'sidebar' && where?.container === OWN, json(where));
                await recordEndpointsWith(ctx, OWN, 'sidebar after secondary-sidebar');
            },
            expect: recorded(['back-from-the-secondary-side-bar', 'endpoints-below']),
        },
        {
            id: 'S-tree-items.6', title: 'A narrow side bar: the toolbar stays one line, the buttons that do not fit are in its ... menu and work there (#141)', budget: 180,
            tour: {
                do: 'Drag the side bar to its minimum width; use **Preview Selected Items**, **Collapse All** and **Show All Files** from the toolbar\'s **...** menu; widen it to about 260 px, then wide.',
                expect: 'The toolbar stays one line; the buttons that do not fit move into the ... menu (Preview Selected Items first) and work from there; wide, every button is back in the row.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const { frame } = await showTree(ctx, OWN);
                if (!frame) throw new Error('no Solution Explorer frame');
                const toolbar = frame.locator('[role=toolbar]');
                const height = async () => (await toolbar.boundingBox({ timeout: 2000 }))?.height ?? -1;
                const inRow = label => toolbar.locator(`button[aria-label="${label}"]`).count();
                const rowButtons = ['Start Debugging', 'Sync with Active Document', 'Refresh', 'Show All Files', 'Preview Selected Items', 'Collapse All'];
                const shownButtons = async () => { const shown = []; for (const label of rowButtons) if (await inRow(label) > 0) shown.push(label); return shown; };
                const buttons = L.solutionToolbar(win, frame);
                const moreMenu = () => buttons.moreEntries();
                const pickMore = async entry => {
                    ctx.record('in-the-more-menu', await buttons.where(entry) === 'menu', entry);
                    await buttons.click(entry);
                };
                const eventually = async (slug, read, test, seconds = 10, detail = v => json(v)) => {
                    let value;
                    const ok = await ctx.waitFor(async () => test(value = await read()), seconds, 250);
                    ctx.record(slug, ok, detail(value));
                };
                const sidebarWidth = () => L.sideBarWidth(win);
                const showAllFilesBothWays = async (label, where) => {
                    ctx.record('helper-finds-show-all-files', await buttons.where('Show All Files') === where, `${label}: ${where}`);
                    const before = await buttons.pressed('Show All Files');
                    ctx.record('helper-reads-its-state', before === 'true' || before === 'false', `${label}: ${json(before)}`);
                    const after = String(before !== 'true');
                    await buttons.click('Show All Files');
                    await eventually('helper-switches-it', () => buttons.pressed('Show All Files'), state => state === after, 10, s => `${label}: ${s}`);
                    await buttons.click('Show All Files');
                    await eventually('helper-and-back', () => buttons.pressed('Show All Files'), state => state === before, 10, s => `${label}: ${s}`);
                };
                // the rows are there before the toolbar is measured
                await ctx.waitFor(async () => await height() > 0, 15, 250);
                const left = await win.locator('.part.sidebar').evaluate(element => element.getBoundingClientRect().left);
                const wide = await height();
                ctx.record('one-line-at-start', wide > 0 && wide <= 32, `${wide}px`);

                // At its minimum (VS Code stops the side bar at 170 px; dragged much further it snaps closed)
                await L.dragSideBarTo(win, left + 140);
                await eventually('side-bar-at-minimum', sidebarWidth, width => width >= 160 && width < 200, 5, w => `${w}px`);
                await eventually('narrowest-one-line', height, h => h > 0 && h <= wide + 0.5, 5, h => `${h}px, was ${wide}px`);
                const narrowest = await shownButtons();
                ctx.record('narrowest-buttons-moved', !narrowest.includes('Preview Selected Items') && narrowest.length < rowButtons.length, json(narrowest));
                const menu = await moreMenu();
                const moved = rowButtons.filter(label => !narrowest.includes(label));
                ctx.record('narrowest-moved-in-the-menu', moved.every(label => menu.some(entry => entry.replace(/^✓ /, '') === label)) && menu.indexOf('Open Solution...') > 0, json(menu));
                ctx.record('narrowest-dropdowns-in-the-row', await toolbar.locator('button[aria-label^="Solution Configuration: "]').isVisible({ timeout: 2000 })
                    && await toolbar.locator('button[aria-label^="Target Framework or Startup Profile: "]').isVisible({ timeout: 2000 }));

                // A moved switch works from the menu: Preview Selected Items off and on again (its check mark follows)
                const previewOn = menu.includes('✓ Preview Selected Items');
                await pickMore('Preview Selected Items');
                await eventually('preview-from-the-menu', moreMenu, entries => entries.includes(previewOn ? 'Preview Selected Items' : '✓ Preview Selected Items'));
                await pickMore('Preview Selected Items');
                await eventually('preview-and-back', moreMenu, entries => entries.includes(previewOn ? '✓ Preview Selected Items' : 'Preview Selected Items'));
                if (moved.includes('Collapse All')) {
                    await L.expandPath(win, frame, ['Contoso', 'tests', 'Shop.Core.Tests']);
                    await L.rowByName(frame, 'Shop.Core.Tests').waitFor({ timeout: 10000 });
                    await pickMore('Collapse All');
                    await eventually('collapse-all-from-the-menu', () => L.rowByName(frame, 'Shop.Core.Tests').isVisible(), visible => !visible);
                } else ctx.record('collapse-all-from-the-menu', false, `Collapse All did not move into the menu: row ${json(narrowest)}`);

                await showAllFilesBothWays('narrowest', 'menu');

                // About 260 px
                await L.dragSideBarTo(win, left + 260);
                await eventually('side-bar-about-260', sidebarWidth, width => Math.abs(width - 260) < 15, 5, w => `${w}px`);
                await eventually('260-one-line', height, h => h > 0 && h <= wide + 0.5, 5, h => `${h}px, was ${wide}px`);
                const at260 = await shownButtons();
                const menu260 = await moreMenu();
                ctx.record('260-every-button-somewhere', rowButtons.every(label => at260.includes(label) || menu260.some(entry => entry.replace(/^✓ /, '') === label)), `row ${json(at260)}, menu ${json(menu260)}`);
                ctx.record('260-more-buttons', at260.length > narrowest.length, `${json(narrowest)} -> ${json(at260)}`);

                // Wide again: everything back in the row, the menu has only its own entries
                await L.dragSideBarTo(win, left + 520);
                await eventually('wide-every-button-back', shownButtons, shown => shown.length === rowButtons.length, 5);
                const own = await moreMenu();
                ctx.record('wide-menu-own-entries', json(own) === json(['Open Solution...', 'Recent Projects and Solutions...', 'Create New Project...', 'Options...']), json(own));
                ctx.record('wide-one-line', await height() <= wide + 0.5, `${await height()}px`);
                await showAllFilesBothWays('wide again', 'row');
            },
            expect: recorded(['one-line-at-start', 'side-bar-at-minimum', 'narrowest-one-line', 'narrowest-buttons-moved', 'narrowest-moved-in-the-menu',
                'narrowest-dropdowns-in-the-row', 'in-the-more-menu', 'preview-from-the-menu', 'preview-and-back', 'collapse-all-from-the-menu',
                'helper-finds-show-all-files', 'helper-reads-its-state', 'helper-switches-it', 'helper-and-back', 'side-bar-about-260', '260-one-line',
                '260-every-button-somewhere', '260-more-buttons', 'wide-every-button-back', 'wide-menu-own-entries', 'wide-one-line']),
        },
        // ---------------------------------------------------------------- show-all-files
        {
            id: 'S-tree-items.7', title: 'Show All Files: a click presses it, a second click hides the removed files again; a linked file shows under Links', budget: 120,
            tour: {
                do: 'Add `<Compile Remove="Old/**" />` and a linked `..\\Shared\\x.cs` (Link `Links/x.cs`) to Shop.Core; expand **Shop.Core**; click **Show All Files** twice.',
                expect: 'Links shows; the button reads pressed after the first click, and after the second Old is hidden again.',
                doc: 'docs/solution-explorer.md#show-all-files-and-linked-files',
            },
            run: async ctx => {
                writeAll(ctx, SHOW_ALL_FILES);
                // written in place (a replaced file reads as deleted to the solution's watcher)
                writeFileSync(ctx.at(CORE), sampleText(ctx, CORE).replace('</Project>', '  <ItemGroup>\n    <Compile Remove="Old/**" />\n    <Compile Include="..\\Shared\\x.cs" Link="Links/x.cs" />\n  </ItemGroup>\n</Project>'));
                const tree = await ctx.tree();
                const toolbar = ctx.L.solutionToolbar(ctx.win, tree);
                const pressed = () => toolbar.pressed('Show All Files');
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Core']);
                ctx.record('linked-under-links', await ctx.waitFor(async () => await rowOf(tree, 'Links').count() > 0, 30), json(await rowNames(tree)));
                if (!await ctx.waitFor(async () => await pressed() === 'false', 10)) ctx.note(`Show All Files starts ${await pressed()}`);
                await toolbar.click('Show All Files');
                ctx.record('pressed-after-a-click', await ctx.waitFor(async () => await pressed() === 'true', 10, 250), await pressed());
                await ctx.waitFor(async () => /\bexcluded\b/.test(await classesOf(tree, 'Old')), 20, 250);
                await toolbar.click('Show All Files');
                ctx.record('off-again-old-hidden', await ctx.waitFor(async () => await rowOf(tree, 'Old').count() === 0 && await pressed() === 'false', 10, 250), await pressed());
            },
            expect: recorded(['linked-under-links', 'pressed-after-a-click', 'off-again-old-hidden']),
        },
        {
            id: 'S-tree-items.8', title: "The linked file's link badge sits beside its name, not over it", budget: 60,
            tour: { do: 'Expand **Links**.', expect: 'x.cs has a link badge beside its name.', doc: 'docs/solution-explorer.md#show-all-files-and-linked-files' },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Links']);
                const linked = rowOf(tree, 'x.cs');
                await linked.locator('.link-overlay').waitFor({ timeout: 10000 }).catch(() => {});
                const badge = await linked.locator('.link-overlay').boundingBox().catch(() => null);
                const name = await linked.locator('.node-name').boundingBox().catch(() => null);
                const overlap = !!badge && !!name && badge.x < name.x + name.width && name.x < badge.x + badge.width && badge.y < name.y + name.height && name.y < badge.y + badge.height;
                ctx.record('link-badge', !!badge, String(await linked.innerHTML().catch(() => '')).slice(0, 300));
                ctx.record('badge-beside-the-name', !!badge && !!name && !overlap, `badge ${json(badge)} name ${json(name)}`);
            },
            expect: recorded(['link-badge', 'badge-beside-the-name']),
        },
        {
            id: 'S-tree-items.9', title: 'Show All Files is remembered for the solution over a reload of the window', budget: 150,
            tour: { do: 'Click **Show All Files**; run **Developer: Reload Window**; expand **Shop.Core**.', expect: 'After the reload the button is still pressed and Old still shows greyed out.', doc: 'docs/solution-explorer.md#show-all-files-and-linked-files' },
            run: async ctx => {
                let tree = await ctx.tree();
                let toolbar = ctx.L.solutionToolbar(ctx.win, tree);
                await toolbar.click('Show All Files');
                ctx.record('on-before-the-reload', await ctx.waitFor(async () => await toolbar.pressed('Show All Files') === 'true', 10, 250), await toolbar.pressed('Show All Files'));
                // (the old check closed VS Code and started it again on the same profile and folder: the state is the workspace's either way)
                await ctx.L.runCommand(ctx.win, 'Developer: Reload Window');
                await ctx.win.waitForLoadState('domcontentloaded');
                await ctx.waitFor(async () => !!await treeFrame(ctx.win), 90, 1000);
                tree = await ctx.tree();
                toolbar = ctx.L.solutionToolbar(ctx.win, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Core']);
                ctx.record('pressed-after-the-reload', await ctx.waitFor(async () => await toolbar.pressed('Show All Files') === 'true', 20, 250), await toolbar.pressed('Show All Files'));
                const shown = await ctx.waitFor(async () => /\bexcluded\b/.test(await classesOf(tree, 'Old')), 20, 500);
                ctx.record('old-still-greyed', shown, json(await tree.locator('.tree-node').allInnerTexts()));
            },
            expect: recorded(['on-before-the-reload', 'pressed-after-the-reload', 'old-still-greyed']),
        },
        {
            id: 'S-tree-items.10', title: 'Show All Files is per solution: another solution opened with Open Solution... starts without it', budget: 120,
            tour: { do: 'Add Other.slnx (Shop.Core only) to the folder; **.NET: Open Solution...** > Other.slnx; then Contoso.slnx again.', expect: 'Show All Files is unpressed for Other and pressed again for Contoso.', doc: 'docs/solution-explorer.md#show-all-files-and-linked-files' },
            run: async ctx => {
                writeFileSync(ctx.at('Other.slnx'), '<Solution>\n  <Project Path="src/Shop.Core/Shop.Core.csproj" />\n</Solution>\n');
                const tree = await ctx.tree();
                const pressed = () => ctx.L.solutionToolbar(ctx.win, tree).pressed('Show All Files');
                const other = await openSolution(ctx, tree, 'Other');
                ctx.record('switches-to-other', other === 'Other', other);
                ctx.record('unpressed-for-other', await ctx.waitFor(async () => await pressed() === 'false', 10, 250), await pressed());
                const back = await openSolution(ctx, tree, 'Contoso');
                ctx.record('back-on-contoso', back === 'Contoso', back);
                ctx.record('pressed-again-for-contoso', await ctx.waitFor(async () => await pressed() === 'true', 10, 250), await pressed());
            },
            expect: recorded(['switches-to-other', 'unpressed-for-other', 'back-on-contoso', 'pressed-again-for-contoso']),
        },
        {
            id: 'S-tree-items.11', title: 'Clean-up: Show All Files off, Shop.Core as in the sample, Other.slnx gone', budget: 90, cleanup: 'S-tree-items.7',
            tour: { do: '(Show All Files off; the files of the Show All Files part deleted, Shop.Core.csproj put back)', expect: 'Contoso as the sample, Show All Files unpressed.' },
            run: async ctx => {
                const tree = await ctx.tree();
                const toolbar = ctx.L.solutionToolbar(ctx.win, tree);
                if (await toolbar.pressed('Show All Files') === 'true') await toolbar.click('Show All Files');
                await ctx.waitFor(async () => await toolbar.pressed('Show All Files') === 'false', 10, 250);
                writeFileSync(ctx.at(CORE), sampleText(ctx, CORE));
                for (const path of ['Other.slnx', 'src/Shared/x.cs', 'src/Shop.Core/bin/Debug/Shop.Core.dll', 'src/Shop.Core/obj/project.assets.json']) rmSync(ctx.at(path), { force: true });
                rmSync(ctx.at('src/Shop.Core/Old'), { recursive: true, force: true });
            },
            expect: [{
                id: 'S-tree-items.11/sample-again',
                check: async ctx => {
                    const tree = await ctx.tree();
                    const pressed = await ctx.L.solutionToolbar(ctx.win, tree).pressed('Show All Files');
                    const ok = read(ctx, CORE) === sampleText(ctx, CORE) && !existsSync(ctx.at('Other.slnx')) && !existsSync(ctx.at('src/Shop.Core/Old')) && pressed === 'false';
                    return { ok, detail: `Show All Files ${pressed}` };
                },
            }],
        },
        // ---------------------------------------------------------------- exclude-include
        {
            id: 'S-tree-items.12', title: 'Exclude/Include setup: Shop.Core with excluded, linked, explicit and block-form items; three more projects', budget: 180,
            tour: {
                do: 'Write the files of the Exclude/Include part (Shop.Core: Exclude/, Skipped/, Big/ (210 files), Linked.cs, Explicit.cs, FromTargets.cs, Block.cs; Shop.Web/Pages/Legacy; the projects Tools, Legacy (old style) and NewConsole) and add the three projects to the solution; expand **Shop.Core** > **Exclude**.',
                expect: 'The tree shows A.cs under Exclude.',
                doc: 'docs/solution-explorer.md#show-all-files-and-linked-files',
            },
            run: async ctx => {
                writeAll(ctx, excludeIncludeFiles(ctx));
                mkdirSync(ctx.at('src/Shop.Core/Empty'), { recursive: true });
                const out = await ctx.L.sh(ctx.ws, 'dotnet sln Contoso.slnx add --solution-folder src src/Shop.Web/Tools/Tools.csproj src/Legacy/Legacy.csproj src/NewConsole/NewConsole.csproj');
                if (!await ctx.file('Contoso.slnx', /NewConsole\.csproj/, 30).then(r => r.ok)) throw new Error(`dotnet sln add: ${out}`);
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Core', 'Exclude']);
                if (!await ctx.waitFor(async () => !!await ctx.L.rowInfo(tree, 'A.cs'), 30)) throw new Error('A.cs is not in the tree');
            },
        },
        {
            id: 'S-tree-items.13', title: 'Exclude on a file keeps the rest of the project file; with Show All Files it shows greyed out; Include puts it back', budget: 90,
            tour: { do: 'Right-click **A.cs** > **Exclude From Project**; **Show All Files**; right-click **A.cs** > **Include In Project**.', expect: 'The Remove is written with the other lines kept; A.cs shows greyed out; Include gives the file as before.', doc: 'docs/solution-explorer.md#show-all-files-and-linked-files' },
            run: async ctx => {
                const tree = await ctx.tree();
                const before = read(ctx, CORE);
                await ctx.L.contextMenu(ctx.win, tree, 'A.cs', ['Exclude From Project']);
                const removed = await until(ctx, () => /<Compile Remove="Exclude\\A\.cs" \/>/.test(read(ctx, CORE)));
                ctx.record('rest-of-the-file-unchanged', removed && before.split(/\r?\n/).filter(l => l.trim()).every(l => read(ctx, CORE).includes(l)), read(ctx, CORE));
                await until(ctx, async () => !await ctx.L.rowInfo(tree, 'A.cs'));
                await ctx.L.solutionToolbar(ctx.win, tree).click('Show All Files');
                ctx.record('greyed-with-show-all-files', await until(ctx, async () => !!await ctx.L.rowInfo(tree, 'A.cs') && await greyed(ctx, tree, 'A.cs')));
                await ctx.L.contextMenu(ctx.win, tree, 'A.cs', ['Include In Project']);
                if (!await until(ctx, () => read(ctx, CORE) === before)) ctx.note(`Include did not give the file as before: ${read(ctx, CORE)}`);
            },
            expect: recorded(['rest-of-the-file-unchanged', 'greyed-with-show-all-files']),
        },
        {
            id: 'S-tree-items.14', title: 'Exclude on a folder writes Remove="Exclude\\**" (Compile and None); Include deletes them', budget: 90,
            tour: { do: 'Right-click **Exclude** > **Exclude From Project**, then > **Include In Project**.', expect: 'Compile and None Remove="Exclude\\**" are written, then gone again.', doc: 'docs/solution-explorer.md#show-all-files-and-linked-files' },
            run: async ctx => {
                const tree = await ctx.tree();
                const before = read(ctx, CORE);
                await ctx.L.contextMenu(ctx.win, tree, 'Exclude', ['Exclude From Project']);
                ctx.record('folder-remove-written', await until(ctx, () => /<Compile Remove="Exclude\\\*\*" \/>/.test(read(ctx, CORE)) && /<None Remove="Exclude\\\*\*" \/>/.test(read(ctx, CORE))), read(ctx, CORE));
                // the row greyed out (the tree has the new state) before the next menu
                await until(ctx, () => greyed(ctx, tree, 'Exclude'), 10);
                await ctx.L.contextMenu(ctx.win, tree, 'Exclude', ['Include In Project']);
                ctx.record('folder-include-deletes-them', await until(ctx, () => read(ctx, CORE) === before), read(ctx, CORE));
            },
            expect: recorded(['folder-remove-written', 'folder-include-deletes-them']),
        },
        {
            id: 'S-tree-items.15', title: 'Include on a file DefaultItemExcludes leaves out writes an Include item', budget: 60,
            tour: { do: 'Expand **Skipped**; right-click **B.cs** > **Include In Project**.', expect: '`<Compile Include="Skipped\\B.cs" />` is written.', doc: 'docs/solution-explorer.md#show-all-files-and-linked-files' },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Skipped']);
                await ctx.L.contextMenu(ctx.win, tree, 'B.cs', ['Include In Project']);
                ctx.record('default-excludes-include', await until(ctx, () => /<Compile Include="Skipped\\B\.cs" \/>/.test(read(ctx, CORE))), read(ctx, CORE));
            },
            expect: recorded(['default-excludes-include']),
        },
        {
            id: 'S-tree-items.16', title: 'No Exclude or Include on linked files, an empty folder, a folder of linked files, an old-style project', budget: 90,
            tour: { do: "Open the context menus of **Linked.cs**, **Empty**, **Linked** and the old-style project's **Class1.cs**.", expect: 'None of them offers Exclude From Project (nor Include In Project for the files).', doc: 'docs/solution-explorer.md#show-all-files-and-linked-files' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await L.expandPath(win, tree, ['Linked']);
                const linked = await L.menuLabels(win, tree, 'Linked.cs');
                ctx.record('linked-file-no-entry', !linked.some(l => /Exclude From Project|Include In Project/.test(l)), json(linked));
                const empty = await L.menuLabels(win, tree, 'Empty');
                ctx.record('empty-folder-no-exclude', !empty.includes('Exclude From Project'), json(empty));
                const linkedFolder = await L.menuLabels(win, tree, 'Linked');
                ctx.record('linked-folder-no-exclude', !linkedFolder.includes('Exclude From Project'), json(linkedFolder));
                await L.expandPath(win, tree, ['Legacy']);
                const old = await L.menuLabels(win, tree, 'Class1.cs');
                ctx.record('old-style-no-entry', !old.some(l => /Exclude From Project|Include In Project/.test(l)), json(old));
            },
            expect: recorded(['linked-file-no-entry', 'empty-folder-no-exclude', 'linked-folder-no-exclude', 'old-style-no-entry']),
        },
        {
            id: 'S-tree-items.17', title: 'The project decides it elsewhere: Directory.Build.targets (a warning) and an explicit Include (the Remove after it)', budget: 90,
            tour: { do: 'Right-click **FromTargets.cs** > **Exclude From Project**; right-click **Explicit.cs** > **Exclude From Project**.', expect: 'Both get a Remove; the first warns that other items decide it; Explicit.cs shows greyed out.', doc: 'docs/solution-explorer.md#show-all-files-and-linked-files' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await L.contextMenu(win, tree, 'FromTargets.cs', ['Exclude From Project']);
                ctx.record('targets-remove-written', await until(ctx, () => /<Compile Remove="FromTargets\.cs" \/>/.test(read(ctx, CORE))), read(ctx, CORE));
                ctx.record('warning-other-items-decide', !!await L.waitForToast(win, /other items decide it/, 20), json(await win.locator('.notification-toast').allInnerTexts()));
                await L.clearToasts(win);
                await L.contextMenu(win, tree, 'Explicit.cs', ['Exclude From Project']);
                ctx.record('remove-after-the-include', await until(ctx, () => /<Compile Include="Explicit\.cs" \/>[\s\S]*<Compile Remove="Explicit\.cs" \/>/.test(read(ctx, CORE))), read(ctx, CORE));
                ctx.record('explicit-greyed', await until(ctx, () => greyed(ctx, tree, 'Explicit.cs')));
            },
            expect: recorded(['targets-remove-written', 'warning-other-items-decide', 'remove-after-the-include', 'explicit-greyed']),
        },
        {
            id: 'S-tree-items.18', title: 'A block-form Remove: Include deletes it and its empty ItemGroup; Exclude writes one self-closing Remove', budget: 90,
            tour: { do: 'Right-click **Block.cs** > **Include In Project**, then > **Exclude From Project**.', expect: 'Block.cs starts greyed out; Include leaves no trace of it; Exclude writes `<Compile Remove="Block.cs" />` once.', doc: 'docs/solution-explorer.md#show-all-files-and-linked-files' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                ctx.record('block-starts-greyed', await until(ctx, async () => !!await L.rowInfo(tree, 'Block.cs') && await greyed(ctx, tree, 'Block.cs')));
                await L.contextMenu(win, tree, 'Block.cs', ['Include In Project']);
                ctx.record('include-deletes-the-block', await until(ctx, () => !/Block\.cs/.test(read(ctx, CORE)) && !/<ItemGroup>\s*<\/ItemGroup>/.test(read(ctx, CORE))), read(ctx, CORE));
                // the row no longer greyed (the tree has the new state) before the next menu
                await until(ctx, async () => !await greyed(ctx, tree, 'Block.cs'), 10);
                await L.contextMenu(win, tree, 'Block.cs', ['Exclude From Project']);
                ctx.record('one-self-closing-remove', await until(ctx, () => (read(ctx, CORE).match(/<Compile Remove="Block\.cs" \/>/g) ?? []).length === 1 && !/<\/Compile>/.test(read(ctx, CORE))), read(ctx, CORE));
            },
            expect: recorded(['block-starts-greyed', 'include-deletes-the-block', 'one-self-closing-remove']),
        },
        {
            id: 'S-tree-items.19', title: 'Include on a folder of 210 files asks first; Cancel writes nothing; Include skips .git, .vs, node_modules, bin, obj, .user', budget: 120,
            tour: { do: 'Right-click **Big** > **Include In Project**, **Cancel**; again, **Include**.', expect: '"Include 210 files?"; Cancel leaves the project file; Include writes 210 Compile items and none for the tool folders.', doc: 'docs/solution-explorer.md#show-all-files-and-linked-files' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                const before = read(ctx, CORE);
                await L.contextMenu(win, tree, 'Big', ['Include In Project']);
                const ask = await L.modal(win, 20);
                ctx.record('asks-include-210-files', !!ask && /Include 210 files\?/.test(ask.text), ask?.text);
                if (ask) await ask.press('Cancel');
                // deliberate: Cancel must write NOTHING, nothing to wait for
                await ctx.waitFor(() => false, 1.5);
                ctx.record('cancel-writes-nothing', read(ctx, CORE) === before);
                await L.contextMenu(win, tree, 'Big', ['Include In Project']);
                const again = await L.modal(win, 20);
                if (again) await again.press('Include');
                ctx.record('include-each-file', await until(ctx, () => (read(ctx, CORE).match(/<Compile Include="Big\\F\d+\.cs" \/>/g) ?? []).length === 210, 40), String((read(ctx, CORE).match(/Big\\F/g) ?? []).length));
                ctx.record('none-for-tool-folders', !/Big\\(\.git|\.vs|node_modules|bin|obj)\\|Big\.csproj\.user/.test(read(ctx, CORE)), read(ctx, CORE).slice(-600));
            },
            expect: recorded(['asks-include-210-files', 'cancel-writes-nothing', 'include-each-file', 'none-for-tool-folders']),
        },
        {
            id: 'S-tree-items.20', title: 'Include picks the item type (Content, Compile, EmbeddedResource, None); the Razor page answers; a console project gets None', budget: 300,
            tour: {
                do: "Look at **Tools**' menu; right-click **Shop.Web/Pages/Legacy** > **Include In Project**; run Shop.Web and open /Legacy/Hello; right-click **NewConsole/Legacy** > **Include In Project**.",
                expect: 'The nested project folder has no Exclude; Hello.cshtml and data.json become Content (publish/output copy), the .cs Compile, the .resx EmbeddedResource, notes.txt None; the page answers; in NewConsole the .cshtml is None.',
                doc: 'docs/solution-explorer.md#show-all-files-and-linked-files',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await L.expandPath(win, tree, ['Shop.Web', 'Pages']);
                const nested = await L.menuLabels(win, tree, 'Tools');
                ctx.record('nested-project-folder-no-exclude', !nested.includes('Exclude From Project'), json(nested));
                // Three rows are called Legacy: the old-style project, Shop.Web/Pages/Legacy (the deepest) and later NewConsole/Legacy
                const pagesLegacy = (await L.rowsNamed(tree, 'Legacy')).sort((a, b) => b.depth - a.depth)[0];
                await L.contextMenuOn(win, pagesLegacy.locator, ['Include In Project']);
                const ok = await until(ctx, () => /Hello\.cshtml\.cs/.test(read(ctx, WEB)), 30);
                const text = read(ctx, WEB);
                ctx.record('content-with-publish-copy', ok && /<Content Include="Pages\\Legacy\\Hello\.cshtml"[^>]*CopyToPublishDirectory=/.test(text), text);
                ctx.record('content-with-output-copy', /<Content Include="Pages\\Legacy\\data\.json"[^>]*CopyToOutputDirectory=/.test(text), text);
                ctx.record('compile-embedded-none', /<Compile Include="Pages\\Legacy\\Hello\.cshtml\.cs"/.test(text) && /<EmbeddedResource Include="Pages\\Legacy\\Strings\.resx"/.test(text) && /<None Include="Pages\\Legacy\\notes\.txt"/.test(text), text);
                const { answer, log } = await L.runAndFetch(ctx.ws.folder, ['run', '--project', join('src', 'Shop.Web'), '--no-launch-profile', '--urls', 'http://127.0.0.1:5198'], 'http://127.0.0.1:5198/Legacy/Hello');
                ctx.record('legacy-hello-answers', /Hello legacy/.test(answer), answer.slice(-300) + log.slice(-400));
                await L.expandPath(win, tree, ['NewConsole']);
                await ctx.waitFor(async () => (await L.rowsNamed(tree, 'Legacy')).length >= 3, 10, 250);
                // NewConsole/Legacy is neither the old-style project (the shallowest) nor Shop.Web/Pages/Legacy (the deepest)
                const consoleLegacy = (await L.rowsNamed(tree, 'Legacy')).sort((a, b) => a.depth - b.depth)[1];
                await L.contextMenuOn(win, consoleLegacy.locator, ['Include In Project']);
                ctx.record('console-cshtml-none', await until(ctx, () => /<None Include="Legacy\\Hello\.cshtml"/.test(read(ctx, CONSOLE))), read(ctx, CONSOLE));
            },
            expect: recorded(['nested-project-folder-no-exclude', 'content-with-publish-copy', 'content-with-output-copy', 'compile-embedded-none', 'legacy-hello-answers', 'console-cshtml-none']),
        },
        {
            id: 'S-tree-items.21', title: 'Excluding Index.cshtml.cs under Index.cshtml writes its Remove only and leaves the parent alone', budget: 90,
            tour: { do: 'Expand **Shop.Web** > **Pages** > **Index.cshtml**; right-click **Index.cshtml.cs** > **Exclude From Project**.', expect: 'Index.cshtml.cs is still nested under Index.cshtml; its Remove is written; Index.cshtml is not greyed out.', doc: 'docs/solution-explorer.md#show-all-files-and-linked-files' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await L.expandPath(win, tree, ['Shop.Web', 'Pages', 'Index.cshtml']);
                let count = 0;
                ctx.record('code-behind-still-nested', await ctx.waitFor(async () => (count = (await L.rowsNamed(tree, 'Index.cshtml.cs')).length) === 1, 10, 250), `${count} rows`);
                await L.contextMenu(win, tree, 'Index.cshtml.cs', ['Exclude From Project']);
                ctx.record('code-behind-remove-only', await until(ctx, () => /<Compile Remove="Pages\\Index\.cshtml\.cs" \/>/.test(read(ctx, WEB))) && !/Remove="Pages\\Index\.cshtml"/.test(read(ctx, WEB)), read(ctx, WEB));
                ctx.record('parent-not-greyed', !!await L.rowInfo(tree, 'Index.cshtml') && !await greyed(ctx, tree, 'Index.cshtml'));
            },
            expect: recorded(['code-behind-still-nested', 'code-behind-remove-only', 'parent-not-greyed']),
        },
    ],
};
