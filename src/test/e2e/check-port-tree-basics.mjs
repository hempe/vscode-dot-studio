// The first features taken over from vscode-solution-explorer, in the real VS Code (docs/solution-explorer.md, docs/keyboard-shortcuts.md):
// project icons by kind (web: globe, test: beaker, others: code) and wwwroot (globe) right after Properties; Copy and Paste of a file onto
// its own folder makes "Name - Copy.cs" without a question; Ctrl+Shift+A opens Add New Item and Shift+Alt+A Add Existing Item on the
// focused project; Open in Solution Explorer on a .slnx in VS Code's Explorer switches the tree to it.
// Not covered: the C# language server question (needs the C# extension and two solutions: unit tests and manual-testing.md).
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, rowByName, rows, settle, check, part, editorTabs, quickInput, modal, contextMenuOn, contextMenu, answerFileDialog, menuLabels, sh, rowInfo, renameRow, solutionToolbar, appFramework } from './lib.mjs';
import { expect } from './expect.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const ws = prepareWorkspace({});
// The solution lists a project whose file is missing (a branch without it): Visual Studio's "unavailable"
writeFileSync(join(ws.folder, 'Contoso.slnx'), readFileSync(join(ws.folder, 'Contoso.slnx'), 'utf8').replace('<Folder Name="/src/">', '<Folder Name="/src/">\n    <Project Path="src/Gone/Gone.csproj" />'));
// Shop.Core lists a file that is not on disk (deleted outside, still in the project file)
const coreProject = join(ws.folder, 'src/Shop.Core/Shop.Core.csproj');
writeFileSync(coreProject, readFileSync(coreProject, 'utf8').replace('</Project>', '  <ItemGroup>\n    <Compile Include="Deleted.cs" />\n  </ItemGroup>\n</Project>'));
// Dependencies > Projects: Shop.Core brings a package and a project to Shop.Web (the sample's own are private: an analyzer, PrivateAssets)
mkdirSync(join(ws.folder, 'src/Shop.Shared'), { recursive: true });
writeFileSync(join(ws.folder, 'src/Shop.Shared/Shop.Shared.csproj'), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`);
writeFileSync(coreProject, readFileSync(coreProject, 'utf8').replace('</Project>', '  <ItemGroup>\n    <PackageReference Include="SQLitePCLRaw.core" Version="2.1.13" />\n    <ProjectReference Include="..\\Shop.Shared\\Shop.Shared.csproj" />\n  </ItemGroup>\n</Project>'));
// A file to rename by case only (Windows and macOS file systems ignore case: the "new" name exists already)
writeFileSync(join(ws.folder, 'src/Shop.Core/notes.txt'), 'notes\n');
// project.assets.json, where the tree reads what a referenced project brings
// (the project, not the solution: the missing Gone.csproj above makes a restore of the solution fail)
await sh(ws, 'dotnet restore src/Shop.Web/Shop.Web.csproj');
const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    await expandPath(win, tree, ['Contoso', 'src']);
    await expandPath(win, tree, ['Contoso', 'tests']);
    await settle(win, tree);
    const iconOf = async name => rowByName(tree, name).locator('.node-icon .codicon').first().getAttribute('class').catch(() => '');

    await part('project icons', async () => {
        check('the web project shows a globe', /codicon-globe/.test(await iconOf('Shop.Web')), await iconOf('Shop.Web'));
        check('a test project shows a beaker', /codicon-beaker/.test(await iconOf('Shop.Core.Tests')), await iconOf('Shop.Core.Tests'));
        check('a library keeps the code icon', /codicon-file-code/.test(await iconOf('Shop.Core')), await iconOf('Shop.Core'));
    });

    await part('nested project references', async () => {
        // Before the parts that open Shop.Core: rows are found by name, and Shop.Core has a Dependencies row of its own
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Dependencies', 'Projects']);
        await settle(win, tree);
        const all = await rows(tree);
        const at = all.findIndex(row => row.name === 'Shop.Core' && row.depth > all.find(r => r.name === 'Projects').depth);
        check('Dependencies > Projects > Shop.Core can be expanded', at >= 0 && (await rowInfo(tree, 'Shop.Core'))?.expandable !== false);
        // The Shop.Core row under Projects (the second one in the tree)
        const coreRows = tree.locator('.tree-node').filter({ has: tree.locator('xpath=.//*[normalize-space(.)="Shop.Core"]') });
        await coreRows.nth(1).locator('.expand-icon').first().click();
        let names = [];
        for (let i = 0; i < 20 && !names.some(name => name.startsWith('SQLitePCLRaw.core')); i++) { await win.waitForTimeout(250); names = (await rows(tree)).map(row => row.name); }
        check('it shows the package Shop.Core brings (SQLitePCLRaw.core; not a package of the ASP.NET Core framework: .NET 10 prunes those)', names.some(name => /^SQLitePCLRaw\.core \(\d/.test(name)), JSON.stringify(names.slice(at, at + 8)));
        check('and the project it references (Shop.Shared)', names.includes('Shop.Shared'), JSON.stringify(names.slice(at, at + 8)));
    });

    await part('unavailable project', async () => {
        check('a project whose file is missing shows as "Gone (unavailable)"', await rowByName(tree, 'Gone (unavailable)').count() > 0);
        const labels = await menuLabels(win, tree, 'Gone (unavailable)');
        check('its menu has only Remove from Solution and Copy Full Path', labels.join(',') === 'Remove from Solution,Copy Full Path', JSON.stringify(labels));
    });

    await part('missing file', async () => {
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
        let row = 0;
        for (let i = 0; i < 60 && !row; i++) { await win.waitForTimeout(500); row = await rowByName(tree, 'Deleted.cs').count(); }
        check('a Compile item whose file is missing shows in Shop.Core', row > 0);
        check('with a warning badge', await rowByName(tree, 'Deleted.cs').locator('.missing-overlay .codicon-warning').count() > 0);
        const labels = await menuLabels(win, tree, 'Deleted.cs');
        check('its menu has Remove from Project and Copy Full Path', labels.join(',') === 'Remove from Project,Copy Full Path', JSON.stringify(labels));
        await contextMenu(win, tree, 'Deleted.cs', ['Remove from Project']);
        for (let i = 0; i < 40 && /Deleted\.cs/.test(readFileSync(coreProject, 'utf8')); i++) await win.waitForTimeout(250);
        check('Remove from Project takes the item out of Shop.Core.csproj', !/Deleted\.cs/.test(readFileSync(coreProject, 'utf8')));
        let gone = false;
        for (let i = 0; i < 40 && !gone; i++) { await win.waitForTimeout(250); gone = await rowByName(tree, 'Deleted.cs').count() === 0; }
        check('and the row goes away', gone);
    });

    await part('rename by case only', async () => {
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
        await settle(win, tree);
        await renameRow(win, tree, 'notes.txt', 'NOTES.txt');
        const names = () => readdirSync(join(ws.folder, 'src/Shop.Core'));
        let renamed = false;
        for (let i = 0; i < 20 && !renamed; i++) { await win.waitForTimeout(250); renamed = names().includes('NOTES.txt'); }
        check('notes.txt renamed to NOTES.txt (only the case differs)', renamed && !names().includes('notes.txt'), JSON.stringify(names()));
        const errors = (await win.locator('.notification-toast').allInnerTexts().catch(() => [])).filter(text => /exist|error|fail/i.test(text));
        check('without an "already exists" or other error', errors.length === 0, JSON.stringify(errors));
    });

    await part('wwwroot', async () => {
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web']);
        await settle(win, tree);
        const all = await rows(tree);
        const at = all.findIndex(row => row.name === 'Shop.Web');
        const children = [];
        for (const row of all.slice(at + 1)) {
            if (row.depth <= all[at].depth) break;
            if (row.depth === all.slice(at + 1)[0].depth) children.push(row.name);
        }
        check('Shop.Web starts with Dependencies, Properties, wwwroot, then its folders A-Z (Data, Migrations, Models, Pages)', children.slice(0, 7).join(',') === 'Dependencies,Properties,wwwroot,Data,Migrations,Models,Pages', JSON.stringify(children));
        check('wwwroot shows a globe', /codicon-globe/.test(await iconOf('wwwroot')), await iconOf('wwwroot'));
    });

    await part('Preview Selected Items', async () => {
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Pages']);
        await settle(win, tree);
        await rowByName(tree, 'Privacy.cshtml').click();
        let tabs = [];
        for (let i = 0; i < 20 && !tabs.includes('Privacy.cshtml'); i++) { await win.waitForTimeout(250); tabs = await editorTabs(win); }
        check('a click on a file shows it in a tab', tabs.includes('Privacy.cshtml'), JSON.stringify(tabs));
        // A preview tab's label is italic (VS Code marks the label, not the tab)
        const preview = await win.locator('.tabs-container .tab', { hasText: 'Privacy.cshtml' }).locator('.italic').count();
        check('the preview tab (italic, replaced by the next file)', preview > 0,
            await win.locator('.tabs-container .tab', { hasText: 'Privacy.cshtml' }).evaluate(e => e.outerHTML.slice(0, 600)).catch(() => ''));
        const inTree = await tree.evaluate(() => document.hasFocus() && !!document.activeElement?.closest('.solution-tree, [data-vscode-context]')).catch(() => false);
        check('the keyboard focus stays in the tree', inTree);
        await solutionToolbar(win, tree).click('Preview Selected Items'); // in the row or its ... menu (#141)
        await win.waitForTimeout(500);
        await rowByName(tree, 'Error.cshtml').click();
        await win.waitForTimeout(1000); // deliberate: the click must open NOTHING, nothing to wait for
        check('turned off with the toolbar button, a click opens nothing', !(await editorTabs(win)).includes('Error.cshtml'), JSON.stringify(await editorTabs(win)));
        await solutionToolbar(win, tree).click('Preview Selected Items');
        await win.locator('.tabs-container .tab', { hasText: 'Privacy.cshtml' }).locator('.codicon-close').click().catch(() => undefined);
    });

    await part('paste into the same folder', async () => {
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Web', 'Pages']);
        await settle(win, tree);
        const pages = join(ws.folder, 'src/Shop.Web/Pages');
        await rowByName(tree, 'Index.cshtml').click();
        await win.waitForTimeout(500);
        await win.keyboard.press('Control+c');
        await win.waitForTimeout(500);
        await win.keyboard.press('Control+v');
        const copy = join(pages, 'Index - Copy.cshtml');
        for (let i = 0; i < 40 && !existsSync(copy); i++) await win.waitForTimeout(250);
        check('Ctrl+C, Ctrl+V on a file makes "Index - Copy.cshtml" next to it', existsSync(copy));
        const question = await modal(win, 2);
        check('without asking to replace anything', !question, question?.text);
        if (question) await question.press('Cancel');
    });

    await part('Ctrl+Shift+A', async () => {
        await rowByName(tree, 'Shop.Core').click();
        await win.waitForTimeout(500);
        await win.keyboard.press('Control+Shift+A');
        let tabs = [];
        for (let i = 0; i < 40 && !tabs.some(tab => /Add New Item/.test(tab)); i++) { await win.waitForTimeout(250); tabs = await editorTabs(win); }
        check('Ctrl+Shift+A on a project opens Add New Item', tabs.some(tab => /Add New Item/.test(tab)), JSON.stringify(tabs));
        // The tab's close button (the wizard has the keyboard focus: a palette command would land in its search box)
        await win.locator('.tabs-container .tab', { hasText: 'Add New Item' }).locator('.codicon-close').click().catch(() => undefined);
    });

    await part('Shift+Alt+A', async () => {
        await rowByName(tree, 'Shop.Core').click();
        await expect(rowByName(tree, 'Shop.Core')).toHaveClass(/\bselected\b/);
        await win.keyboard.press('Shift+Alt+A');
        const dialog = await quickInput(win, 8);
        check('Shift+Alt+A on a project opens the file picker of Add Existing Item', !!dialog);
        await win.keyboard.press('Escape');
    });

    await part('Add Existing Item As Link', async () => {
        // A file shared by several projects, outside Shop.Core's folder
        const shared = join(ws.folder, 'shared', 'Version.cs');
        mkdirSync(join(ws.folder, 'shared'), { recursive: true });
        writeFileSync(shared, 'namespace Shop;\npublic static class Version { public const string Value = "1.0"; }\n');
        await contextMenu(win, tree, 'Shop.Core', ['Add', 'Existing Item As Link...']);
        await answerFileDialog(win, shared);
        const csproj = join(ws.folder, 'src/Shop.Core/Shop.Core.csproj');
        let xml = '';
        for (let i = 0; i < 40 && !/Link=/.test(xml); i++) { await win.waitForTimeout(250); xml = readFileSync(csproj, 'utf8'); }
        check('the project gets a Compile item with a Link', /<Compile Include="\.\.\\\.\.\\shared\\Version\.cs" Link="Version\.cs" \/>/.test(xml), xml.match(/<Compile[^>]*>/)?.[0] ?? xml.slice(-300));
        check('the file stays where it is (no copy)', !existsSync(join(ws.folder, 'src/Shop.Core/Version.cs')));
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
        await settle(win, tree);
        let row = 0;
        for (let i = 0; i < 40 && !row; i++) { await win.waitForTimeout(250); row = await rowByName(tree, 'Version.cs').count(); }
        check('the tree shows Version.cs in Shop.Core', row > 0);
        const badge = await rowByName(tree, 'Version.cs').locator('.link-badge, [title*="link" i], .codicon-link').count();
        check('with the link badge', badge > 0, await rowByName(tree, 'Version.cs').evaluate(e => e.outerHTML.slice(0, 500)).catch(() => ''));
    });

    await part('Refresh', async () => {
        // The button runs end to end (what it reads again is in the unit tests; a file in a closed folder would show without it too)
        writeFileSync(join(ws.folder, 'src/Shop.Core/Catalog/Refreshed.cs'), 'namespace Shop.Core.Catalog;\npublic class Refreshed { }\n');
        await solutionToolbar(win, tree).click('Refresh');
        await settle(win, tree);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Catalog']);
        let found = 0;
        for (let i = 0; i < 40 && !found; i++) { await win.waitForTimeout(250); found = await rowByName(tree, 'Refreshed.cs').count(); }
        check('Refresh runs, and the tree still shows the project with a file added outside VS Code', found > 0);
        const errors = (await win.locator('.notifications-toasts .notification-toast').allInnerTexts().catch(() => [])).filter(text => /error/i.test(text));
        check('without an error message', errors.length === 0, JSON.stringify(errors));
    });

    await part('Cut and Paste a project', async () => {
        const slnx = join(ws.folder, 'Contoso.slnx');
        const folderOf = name => (readFileSync(slnx, 'utf8').match(new RegExp(`<Folder Name="([^"]+)">(?:(?!</Folder>)[\\s\\S])*${name}\\.csproj`)) ?? [])[1];
        await rowByName(tree, 'Shop.Worker').click();
        await win.waitForTimeout(500);
        await win.keyboard.press('Control+x');
        await win.waitForTimeout(500);
        await rowByName(tree, 'tests').click();
        await win.waitForTimeout(500);
        await win.keyboard.press('Control+v');
        for (let i = 0; i < 40 && folderOf('Shop.Worker') !== '/tests/'; i++) await win.waitForTimeout(250);
        check('Ctrl+X on Shop.Worker, Ctrl+V on tests moves it into /tests/ in Contoso.slnx', folderOf('Shop.Worker') === '/tests/', String(folderOf('Shop.Worker')));
        await settle(win, tree);
        await contextMenu(win, tree, 'Shop.Worker', ['Cut']);
        await contextMenu(win, tree, 'src', ['Paste']);
        for (let i = 0; i < 40 && folderOf('Shop.Worker') !== '/src/'; i++) await win.waitForTimeout(250);
        check('Cut and Paste from the context menu moves it back into /src/', folderOf('Shop.Worker') === '/src/', String(folderOf('Shop.Worker')));
    });

    await part('Open in Solution Explorer', async () => {
        // A second solution with one project (written now: with two at the start, the Solution Explorer would ask which to open)
        writeFileSync(join(ws.folder, 'Core.slnx'), '<Solution>\n  <Project Path="src/Shop.Core/Shop.Core.csproj" />\n</Solution>\n');
        // The Explorer by its activity bar item, not Ctrl+Shift+E: the paste before left the keyboard focus in the Solution Explorer's
        // webview, and a key press there that moves the view away hung Playwright (runs 49634886387, 50170131712, Linux and Windows)
        await win.locator('.activitybar [role=tab] a[aria-label^="Explorer"]').first().click();
        const file = win.locator('.explorer-folders-view .monaco-list-row', { hasText: /^Core\.slnx$/ }).first();
        await file.waitFor({ timeout: 10000 });
        await contextMenuOn(win, file, ['Open in Solution Explorer']);
        // The Solution Explorer comes back to the front with a new webview: find the frame whose rows start with Core
        const treeFrame = async () => {
            for (const frame of win.frames().filter(f => f.url().includes('fake.html'))) {
                const first = await frame.locator('[data-vscode-context]').first().innerText({ timeout: 500 }).catch(() => '');
                if (first.trim() === 'Core') return frame;
            }
            return undefined;
        };
        let view;
        for (let i = 0; i < 60 && !view; i++) { await win.waitForTimeout(500); view = await treeFrame(); }
        if (view) await expandPath(win, view, ['Core']);
        const names = view ? (await rows(view)).map(row => row.name) : [];
        check('the tree switches to Core.slnx', !!view && names.includes('Core') && !names.includes('Contoso'), JSON.stringify(names.slice(0, 3)));
        check('with its one project', names.includes('Shop.Core') && !names.includes('Shop.Web'), JSON.stringify(names));
    });
} finally {
    await app.close();
}
