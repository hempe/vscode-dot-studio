// Side tour S-tree-menus: the Solution Explorer's menus and drops on a fresh Contoso without the C# extension (as the old checks ran),
// moved here nearly as they were (ctx.record per old check() label, 1.9 chain migration, package P2):
// - S-tree-menus.1, check-dependencies.mjs: Dependencies > Frameworks, a project dropped onto another's Dependencies (link pointer,
//   already referenced, circular, onto Dependencies > Projects, an incompatible framework), a FrameworkReference written from outside;
// - S-tree-menus.2 and .5, check-tree-menus-audit.mjs: the entries no other check drove through the menu, on the .slnx (.2, with the
//   project-file parts: Add Assembly Reference, Restore Dependencies, Load Entire Dependency Tree, copy and paste of folders, #121/#122)
//   and on a .sln (.5, the solution-file parts again: the workspace converted as lib's toSln does);
// - S-tree-menus.3 and .4, check-linked-files.mjs: Remove Link, Delete on a linked file, several selected, two projects (.3); a linked
//   file's build warning and the xUnit v2 project's hidden package links after the build (.4).
// Each step is a detour: the next one starts from the plain sample again (bin and obj stay: the audit's restore check runs before the
// linked files' build). The run has a HOME of its own (`ownHome`; check-linked-files isolated it: Delete moves a file to the trash).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { collapseAll, fresh, json, recorded } from '../steps-lib.mjs';

/** Runs one part of an old check: an error is noted and the part's assertions it did not record yet fail as "not recorded" */
async function part(ctx, name, fn) {
    try { await fn(); } catch (e) { ctx.note(`${name}: ${String(e?.message ?? e).split('\n')[0]}`); }
}
/** Each step starts as the old check's fresh window did: no editor, no toast, the tree collapsed (a detour keeps the rows a step opened) */
async function start(ctx) {
    await fresh(ctx);
    await collapseAll(ctx, await ctx.tree());
}
const read = (ctx, path) => readFileSync(ctx.at(path), 'utf8');
const toastTexts = ctx => ctx.win.locator('.notification-toast').allInnerTexts().catch(() => []);
const closeToast = ctx => ctx.win.locator('.notification-toast .codicon-close').first().click({ timeout: 2000 }).catch(() => {});

// --- check-dependencies.mjs ------------------------------------------------------------------------------------------------------

const library = framework => `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>${framework}</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n`;

async function dependencies(ctx) {
    await start(ctx);
    const check = (slug, ok, detail) => ctx.record(slug, !!ok, detail);
    const { win } = ctx;
    const tfm = ctx.L.appFramework();
    const until = (fn, timeout = 10000) => ctx.waitFor(fn, timeout / 1000, 250);
    // Two more libraries in the solution: Old (net8.0) and Shop.Extra (the apps' framework), written before the tree is opened below
    writeAll(ctx, { 'src/Old/Old.csproj': library('net8.0'), 'src/Shop.Extra/Shop.Extra.csproj': library(tfm) });
    writeFileSync(ctx.at('Contoso.slnx'), read(ctx, 'Contoso.slnx').replace('<Folder Name="/src/">', '<Folder Name="/src/">\n    <Project Path="src/Old/Old.csproj" />\n    <Project Path="src/Shop.Extra/Shop.Extra.csproj" />'));
    const csproj = p => read(ctx, `src/${p}`);
    const tree = await ctx.tree();
    const row = (n, i = 0) => tree.locator('.tree-node').filter({ has: tree.locator(`xpath=.//*[normalize-space(.)="${n}"]`) }).nth(i);
    const names = () => tree.locator('.tree-node').evaluateAll(l => l.map(e => ({ name: e.textContent.trim(), depth: parseFloat(getComputedStyle(e).paddingLeft) || 0 })));
    const below = async (name, nth = 0) => {
        const rows = await names();
        const idx = rows.map((r, i) => r.name === name ? i : -1).filter(i => i >= 0)[nth];
        const out = [];
        for (let i = idx + 1; idx !== undefined && i < rows.length && rows[i].depth > rows[idx].depth; i++) out.push(rows[i].name);
        return out;
    };
    const toast = async () => { const t = win.locator('.notification-toast').first(); await t.waitFor({ timeout: 8000 }).catch(() => {}); return (await t.innerText().catch(() => '')).replace(/\s+/g, ' '); };
    // the solution has the two new projects before the tree is used
    await until(async () => { await ctx.L.expandPath(win, tree, ['Contoso', 'src']).catch(() => {}); return !!await ctx.L.rowInfo(tree, 'Old'); }, 30000);

    await part(ctx, 'frameworks', async () => {
        await ctx.L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Dependencies', 'Frameworks']);
        await until(async () => (await below('Frameworks')).length > 0);
        const coreFrameworks = await below('Frameworks');
        check('core-netcore-only', coreFrameworks.length === 1 && coreFrameworks[0].startsWith('Microsoft.NETCore.App'), json(coreFrameworks));
        check('not-in-the-csproj', !/Microsoft\.NETCore\.App/.test(csproj('Shop.Core/Shop.Core.csproj')));
        await ctx.L.expandPath(win, tree, ['Shop.Web']);
        await until(async () => (await below('Shop.Web')).includes('Dependencies'));
        const webRows = await below('Shop.Web');
        check('web-has-dependencies', webRows.includes('Dependencies'), json(webRows));
        const open = async (locator, name, nth) => { await locator.click(); await win.keyboard.press('ArrowRight'); await until(async () => (await below(name, nth)).length > 0); };
        await open(row('Dependencies', 1), 'Dependencies', 1);
        await open(row('Frameworks', 1), 'Frameworks', 1);
        const webFrameworks = await below('Frameworks', 1);
        check('web-frameworks', webFrameworks.some(n => n.startsWith('Microsoft.NETCore.App')) && webFrameworks.some(n => n.startsWith('Microsoft.AspNetCore.App')), json(webFrameworks));
    });

    const centre = async locator => { await locator.scrollIntoViewIfNeeded(); const b = await locator.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
    // Both rows scrolled into view and measured before the button goes down (check-dependencies: a target below the fold started no drag)
    const drag = async (from, to) => {
        await to.scrollIntoViewIfNeeded();
        const a = await centre(from);
        const b = await centre(to);
        await win.mouse.move(a.x, a.y, { steps: 3 });
        await win.mouse.down();
        await win.mouse.move(b.x, b.y - 3, { steps: 12 });
        await win.mouse.move(b.x, b.y, { steps: 4 });
        await win.waitForTimeout(300); // deliberate: the last dragover before the drop, as a hand rests
        await win.mouse.up();
    };
    const webDependencies = () => row('Dependencies', 1);
    const lastOver = async () => (await ctx.L.takeDragEvents(tree)).over.at(-1);

    await part(ctx, 'project onto Dependencies', async () => {
        await ctx.L.recordDragEvents(tree);
        await ctx.L.takeDragEvents(tree);
        await drag(row('Shop.Generators'), webDependencies());
        const overDependencies = await lastOver();
        check('link-over-dependencies', overDependencies?.name === 'Dependencies' && overDependencies.effect === 'link', json(overDependencies));
        check('drop-adds-reference', await until(() => /ProjectReference Include="\.\.[\\/]Shop\.Generators[\\/]Shop\.Generators\.csproj"/.test(csproj('Shop.Web/Shop.Web.csproj'))), csproj('Shop.Web/Shop.Web.csproj'));
        await ctx.L.clearToasts(win);
        await drag(row('Shop.Generators'), webDependencies());
        const again = await toast();
        check('already-referenced', /already/i.test(again), again);
        await ctx.L.clearToasts(win);
        const before = csproj('Shop.Core/Shop.Core.csproj');
        await drag(row('Shop.Web'), row('Dependencies', 0));
        const cycle = await toast();
        check('circular', /circular/i.test(cycle) && csproj('Shop.Core/Shop.Core.csproj') === before, cycle);
        await ctx.L.clearToasts(win);
    });

    await part(ctx, 'onto Projects', async () => {
        const webProjects = async () => {
            const all = await tree.locator('.tree-node').evaluateAll(l => l.map(e => e.querySelector('.node-name')?.textContent.trim()));
            const web = all.indexOf('Shop.Web');
            const nth = all.slice(0, all.indexOf('Projects', all.indexOf('Dependencies', web))).filter(n => n === 'Projects').length;
            return row('Projects', nth);
        };
        await until(async () => (await tree.locator('.tree-node .node-name', { hasText: /^Projects$/ }).count()) > 0);
        const projectsRow = await webProjects();
        await ctx.L.takeDragEvents(tree);
        await drag(row('Shop.Extra'), projectsRow);
        const events = await ctx.L.takeDragEvents(tree);
        const overProjects = events.over.at(-1);
        check('link-over-projects', overProjects?.name === 'Projects' && overProjects.effect === 'link', `${events.starts} dragstart(s), last dragover ${json(overProjects)}`);
        check('library-onto-projects', await until(() => /ProjectReference Include="\.\.[\\/]Shop\.Extra[\\/]Shop\.Extra\.csproj"/.test(csproj('Shop.Web/Shop.Web.csproj'))), csproj('Shop.Web/Shop.Web.csproj'));
        await ctx.L.clearToasts(win);
    });

    await part(ctx, 'incompatible framework', async () => {
        const oldBefore = csproj('Old/Old.csproj');
        await ctx.L.expandPath(win, tree, ['Old']);
        await until(async () => (await below('Old')).includes('Dependencies'));
        const all = await tree.locator('.tree-node').evaluateAll(l => l.map(e => e.querySelector('.node-name')?.textContent.trim()));
        const oldDependencies = row('Dependencies', all.slice(0, all.indexOf('Dependencies', all.indexOf('Old'))).filter(n => n === 'Dependencies').length);
        await drag(row('Shop.Core'), oldDependencies);
        const incompatible = await toast();
        check('incompatible-framework', /incompatible targeted frameworks/i.test(incompatible) && /net8\.0/.test(incompatible), incompatible);
        check('old-unchanged', csproj('Old/Old.csproj') === oldBefore, csproj('Old/Old.csproj'));
    });

    // A FrameworkReference written from outside (EnableWindowsTargeting: Linux evaluates Microsoft.WindowsDesktop.App only with it)
    await part(ctx, 'framework reference written', async () => {
        await ctx.L.clearToasts(win);
        const file = ctx.at('src/Shop.Core/Shop.Core.csproj');
        writeFileSync(file, readFileSync(file, 'utf8').replace('</Project>', '  <PropertyGroup>\n    <EnableWindowsTargeting>true</EnableWindowsTargeting>\n  </PropertyGroup>\n  <ItemGroup>\n    <FrameworkReference Include="Microsoft.WindowsDesktop.App" />\n  </ItemGroup>\n</Project>'));
        let frameworks = [];
        await until(async () => (frameworks = await below('Frameworks')).some(n => n.startsWith('Microsoft.WindowsDesktop.App')), 30000);
        check('windows-desktop-shows', frameworks.some(n => n.startsWith('Microsoft.WindowsDesktop.App')), json(frameworks));
        check('next-to-netcore', frameworks.some(n => n.startsWith('Microsoft.NETCore.App')), json(frameworks));
    });
}

// --- check-tree-menus-audit.mjs ----------------------------------------------------------------------------------------------------

const auditFiles = tfm => ({
    'extra/Shop.Extra/Shop.Extra.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`,
    'extra/Shop.Extra/Extra.cs': 'namespace Shop.Extra;\n\npublic class Extra { }\n',
    'lib/Legacy/Legacy.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`,
    'lib/Legacy/LegacyApi.cs': 'namespace Legacy;\n\npublic static class LegacyApi { public static int Answer => 42; }\n',
});
const AUDIT_SOLUTION = ['extra-nested-under-tests', 'extra-in-the-tree', 'already-in-the-solution', 'already-writes-nothing', 'new-solution-folder',
    'rename-solution-folder', 'cut-paste-project', 'remove-asks', 'folder-leaves-the-file', 'folder-leaves-the-tree', 'files-stay-on-disk',
    'item-renamed-on-disk', 'item-renamed-in-the-solution', 'item-renamed-in-the-tree', 'nine-projects'];

async function auditSolution(ctx, kind) {
    const check = (slug, ok, detail) => ctx.record(slug, !!ok, detail);
    const { win } = ctx;
    const until = (fn, seconds = 20) => ctx.waitFor(fn, seconds, 250);
    const solutionFile = kind === 'sln' ? 'Contoso.sln' : 'Contoso.slnx';
    const solution = () => read(ctx, solutionFile);
    const extraPath = ctx.at('extra/Shop.Extra/Shop.Extra.csproj');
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
    const tree = await ctx.tree();
    await ctx.L.closeHint(win, tree);
    await ctx.L.expandPath(win, tree, ['Contoso']);

    await part(ctx, 'Add > Existing Project... on a solution folder', async () => {
        await ctx.L.contextMenu(win, tree, 'tests', ['Add', 'Existing Project...']);
        await ctx.L.answerFileDialog(win, extraPath);
        check('extra-nested-under-tests', await until(() => folderOf('Shop.Extra') === 'tests'), solution());
        await ctx.L.expandPath(win, tree, ['tests']);
        await until(() => ctx.L.rowInfo(tree, 'Shop.Extra'));
        const extra = await ctx.L.rowInfo(tree, 'Shop.Extra');
        const tests = await ctx.L.rowInfo(tree, 'tests');
        check('extra-in-the-tree', !!extra && !!tests && extra.depth > tests.depth, json({ extra, tests }));
    });

    await part(ctx, 'the same project again', async () => {
        const before = solution();
        await ctx.L.clearToasts(win);
        await ctx.L.contextMenu(win, tree, 'Contoso', ['Add', 'Existing Project...']);
        await ctx.L.answerFileDialog(win, extraPath);
        check('already-in-the-solution', !!await ctx.L.waitForToast(win, /Shop\.Extra\.csproj is already in the solution\./, 15), json(await toastTexts(ctx)));
        check('already-writes-nothing', solution() === before, solution());
        await ctx.L.clearToasts(win);
    });

    await part(ctx, 'a new solution folder: rename, paste a project, remove', async () => {
        await ctx.L.contextMenu(win, tree, 'Contoso', ['Add', 'New Solution Folder']);
        await ctx.L.answerInput(win, 'tools');
        check('new-solution-folder', await until(() => kind === 'slnx' ? /<Folder Name="\/tools\/"/.test(solution()) : /= "tools", "tools"/.test(solution())), solution());
        await until(() => ctx.L.rowInfo(tree, 'tools'));
        await ctx.L.renameRow(win, tree, 'tools', 'build-tools');
        check('rename-solution-folder', await until(() => kind === 'slnx' ? /<Folder Name="\/build-tools\/"/.test(solution()) && !/\/tools\//.test(solution()) : /= "build-tools", "build-tools"/.test(solution()) && !/= "tools"/.test(solution())), solution());

        await until(() => ctx.L.rowInfo(tree, 'Shop.Extra'));
        await ctx.L.contextMenu(win, tree, 'Shop.Extra', ['Cut']);
        await until(() => ctx.L.rowInfo(tree, 'build-tools'));
        await ctx.L.contextMenu(win, tree, 'build-tools', ['Paste']);
        check('cut-paste-project', await until(() => folderOf('Shop.Extra') === 'build-tools'), solution());

        await ctx.L.settle(win, tree);
        await ctx.L.contextMenu(win, tree, 'build-tools', ['Remove']);
        const question = await ctx.L.modal(win, 10);
        check('remove-asks', /Remove solution folder 'build-tools' and the 1 project in it from the solution\? The files stay on disk\./.test(question?.text ?? ''), question?.text);
        await question?.press('Remove');
        check('folder-leaves-the-file', await until(() => !/build-tools/.test(solution()) && folderOf('Shop.Extra') === undefined), solution());
        check('folder-leaves-the-tree', await until(async () => !await ctx.L.rowInfo(tree, 'build-tools') && !await ctx.L.rowInfo(tree, 'Shop.Extra')));
        check('files-stay-on-disk', existsSync(extraPath) && existsSync(ctx.at('extra/Shop.Extra/Extra.cs')));
    });

    await part(ctx, 'rename a solution item', async () => {
        if (kind === 'sln') {
            // The .sln of toSln has no solution items: Add > Existing Item... on the solution makes "Solution Items" with README.md
            await ctx.L.contextMenu(win, tree, 'Contoso', ['Add', 'Existing Item...']);
            await ctx.L.answerFileDialog(win, ctx.at('README.md'));
            check('existing-item-on-the-sln',
                await until(() => /= "Solution Items", "Solution Items"[\s\S]*?ProjectSection\(SolutionItems\) = preProject\s+README\.md = README\.md/.test(solution())), solution());
        }
        await ctx.L.expandPath(win, tree, ['Solution Items']);
        await until(() => ctx.L.rowInfo(tree, 'README.md'));
        await ctx.L.renameRow(win, tree, 'README.md', 'ABOUT.md');
        check('item-renamed-on-disk', await until(() => existsSync(ctx.at('ABOUT.md')) && !existsSync(ctx.at('README.md'))));
        check('item-renamed-in-the-solution', await until(() => /ABOUT\.md/.test(solution()) && !/README\.md/.test(solution())), solution());
        check('item-renamed-in-the-tree', await until(async () => !!await ctx.L.rowInfo(tree, 'ABOUT.md')));
    });

    await part(ctx, 'dotnet sln list reads the result', async () => {
        const out = await ctx.L.sh(ctx.ws, `dotnet sln ${solutionFile} list`);
        const listed = out.split(/\r?\n/).filter(line => /\.csproj\s*$/.test(line));
        check('nine-projects', listed.length === 9 && !/Shop\.Extra/.test(out), out);
        if (kind === 'sln') check('sln-keeps-crlf', !/[^\r]\n/.test(solution()), json(solution().slice(0, 400)));
    });
}

async function auditProjects(ctx) {
    const check = (slug, ok, detail) => ctx.record(slug, !!ok, detail);
    const { win } = ctx;
    const tfm = ctx.L.appFramework();
    const until = (fn, seconds = 20) => ctx.waitFor(fn, seconds, 250);
    const tree = await ctx.tree();

    await part(ctx, 'Add Assembly Reference...', async () => {
        const build = await ctx.L.sh(ctx.ws, 'dotnet build lib/Legacy/Legacy.csproj -nologo');
        const dll = ctx.at(`lib/Legacy/bin/Debug/${tfm}/Legacy.dll`);
        check('legacy-built', existsSync(dll), build.slice(-600));
        const csproj = () => read(ctx, 'src/Shop.Worker/Shop.Worker.csproj');
        await ctx.L.expandPath(win, tree, ['src', 'Shop.Worker']);
        await ctx.L.contextMenu(win, tree, 'Dependencies', ['Add Assembly Reference...']);
        await ctx.L.answerFileDialog(win, dll);
        check('reference-with-hintpath',
            await until(() => new RegExp(String.raw`<Reference Include="Legacy">\s*<HintPath>\.\.[\\/]\.\.[\\/]lib[\\/]Legacy[\\/]bin[\\/]Debug[\\/]${tfm.replace('.', '\\.')}[\\/]Legacy\.dll<\/HintPath>\s*<\/Reference>`).test(csproj()), 60), csproj());
        await ctx.L.expandPath(win, tree, ['Dependencies', 'Assemblies']);
        check('assemblies-shows-legacy', await until(async () => !!await ctx.L.rowInfo(tree, 'Legacy')));
        const before = csproj();
        await ctx.L.clearToasts(win);
        await ctx.L.contextMenu(win, tree, 'Dependencies', ['Add Assembly Reference...']);
        await ctx.L.answerFileDialog(win, dll);
        const warning = await ctx.L.waitForToast(win, /Legacy/, 15);
        check('same-dll-warns', !!warning, json(await toastTexts(ctx)));
        check('same-dll-writes-nothing', csproj() === before, csproj());
        await ctx.L.clearToasts(win);
        const out = await ctx.L.sh(ctx.ws, 'dotnet build src/Shop.Worker/Shop.Worker.csproj -nologo');
        check('worker-builds', /Build succeeded/.test(out), out.slice(-1200));
    });

    await part(ctx, 'Restore Dependencies', async () => {
        // Not built yet (Shop.Worker's build restored Shop.Worker and Shop.Core only)
        const assets = 'tests/Shop.Core.Tests/obj/project.assets.json';
        check('tests-not-restored-yet', !existsSync(ctx.at(assets)));
        await ctx.L.expandPath(win, tree, ['tests', 'Shop.Core.Tests']);
        // Shop.Worker's Dependencies is open above; the test project's is the last one
        const deps = await ctx.L.rowsNamed(tree, 'Dependencies');
        await ctx.L.contextMenuOn(win, deps[deps.length - 1].locator, ['Restore Dependencies']);
        const { ok, text } = await ctx.file(assets, s => /"project"\s*:/.test(s), 180);
        check('restore-writes-assets', ok, (text ?? '').slice(0, 200));
    });

    await part(ctx, 'Load Entire Dependency Tree', async () => {
        await ctx.L.expandPath(win, tree, ['src']);
        await ctx.L.contextMenu(win, tree, 'Shop.Generators', ['Unload Project']);
        await until(() => ctx.L.rowInfo(tree, 'Shop.Generators (unloaded)'));
        await ctx.L.contextMenu(win, tree, 'Shop.Core', ['Unload Project']);
        check('core-and-generators-unloaded', await until(() => ctx.L.rowInfo(tree, 'Shop.Core (unloaded)')) && !!await ctx.L.rowInfo(tree, 'Shop.Generators (unloaded)'));
        await ctx.L.contextMenu(win, tree, 'Shop.Web', ['Load Entire Dependency Tree']);
        check('load-entire-dependency-tree',
            await until(async () => !await ctx.L.rowInfo(tree, 'Shop.Core (unloaded)') && !await ctx.L.rowInfo(tree, 'Shop.Generators (unloaded)') && !!await ctx.L.rowInfo(tree, 'Shop.Core'), 30));
    });

    const copy = ctx.L.key('Control+c');
    const paste = ctx.L.key('Control+v');
    await part(ctx, 'copy and paste a folder', async () => {
        const core = p => ctx.at('src/Shop.Core', p);
        await ctx.L.expandPath(win, tree, ['src', 'Shop.Core', 'Pricing']);
        await ctx.L.rowByName(tree, 'Discounts').click();
        await win.waitForTimeout(500); // deliberate: the click settles before the key (as the old check)
        await win.keyboard.press(copy);
        await ctx.L.rowByName(tree, 'Catalog').click();
        await win.waitForTimeout(500); // deliberate: as above
        await win.keyboard.press(paste);
        const copied = await until(() => existsSync(core('Catalog/Discounts/BulkDiscount.cs')) && existsSync(core('Catalog/Discounts/IDiscount.cs')));
        check('copy-folder', copied);
        check('originals-stay', existsSync(core('Pricing/Discounts/BulkDiscount.cs')));
        await ctx.L.clearToasts(win);
        await ctx.L.settle(win, tree);
        // Pricing's Discounts (the last row of the name), onto itself
        const discounts = await ctx.L.rowsNamed(tree, 'Discounts');
        await discounts[discounts.length - 1].locator.click();
        await win.waitForTimeout(500); // deliberate: as above
        await win.keyboard.press(copy);
        await win.waitForTimeout(300); // deliberate: as above
        await win.keyboard.press(paste);
        const message = await ctx.L.waitForToast(win, /Cannot paste 'Discounts': the destination folder is a subfolder of the source folder\./, 10);
        check('no-copy-into-itself', !existsSync(core('Catalog/Discounts/Discounts')) && !existsSync(core('Pricing/Discounts/Discounts')));
        check('says-why', !!message, json(await toastTexts(ctx)));
    });

    // #121: Ctrl+C at once after a click on another row acts on the row clicked, not on the one focused before
    await part(ctx, 'a key at once after a click', async () => {
        const core = p => ctx.at('src/Shop.Core', p);
        await ctx.L.settle(win, tree);
        await ctx.L.rowByName(tree, 'Catalog').click();
        await win.waitForTimeout(800); // deliberate: Catalog is the focused row for sure
        await ctx.L.rowByName(tree, 'Orders').click();
        await win.keyboard.press(copy);
        await win.waitForTimeout(800); // deliberate: the copy is taken before the next click
        await ctx.L.rowByName(tree, 'Pricing').click();
        await win.waitForTimeout(800); // deliberate: as above
        await win.keyboard.press(paste);
        const orders = await until(() => existsSync(core('Pricing/Orders/Order.cs')), 10);
        check('copy-right-after-click-folder', orders && !existsSync(core('Pricing/Catalog')));

        await ctx.L.expandPath(win, tree, ['Catalog']);
        await ctx.L.rowByName(tree, 'Order.cs').click();
        await win.waitForTimeout(800); // deliberate: Order.cs (in Orders) is the focused row for sure
        await ctx.L.rowByName(tree, 'Product.cs').click();
        await win.keyboard.press(copy);
        await win.waitForTimeout(800); // deliberate: as above
        await ctx.L.rowByName(tree, 'Pricing').click();
        await win.waitForTimeout(800); // deliberate: as above
        await win.keyboard.press(paste);
        const product = await until(() => existsSync(core('Pricing/Product.cs')), 10);
        check('copy-right-after-click-file', product && !existsSync(core('Pricing/Order.cs')));
    });
}

const writeAll = (ctx, files) => {
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(ctx.at(path)), { recursive: true });
        writeFileSync(ctx.at(path), text);
    }
};

// --- check-linked-files.mjs --------------------------------------------------------------------------------------------------------

const LINK = '    <Compile Include="..\\Shared\\Shared.cs" Link="Linked\\Shared.cs" />\n';
const withLink = text => text.replace(/<\/Project>\s*$/, `  <ItemGroup>\n${LINK}  </ItemGroup>\n\n</Project>\n`);

async function linkedFiles(ctx) {
    await start(ctx);
    const check = (slug, ok, detail) => ctx.record(slug, !!ok, detail);
    const { win } = ctx;
    const coreProj = ctx.at('src/Shop.Core/Shop.Core.csproj');
    const shared = ctx.at('src/Shared/Shared.cs');
    const core = withLink(readFileSync(coreProj, 'utf8'));
    writeFileSync(coreProj, core);
    writeAll(ctx, { 'src/Shared/Shared.cs': 'namespace Shop.Shared;\n\npublic class Shared { }\n' });
    const tree = await ctx.tree();
    const until = (fn, seconds = 20) => ctx.waitFor(fn, seconds, 500);
    const relink = async () => { writeFileSync(coreProj, core); return until(async () => !!await ctx.L.rowInfo(tree, 'Shared.cs'), 40); };
    await until(async () => { await ctx.L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Linked']).catch(() => {}); return !!await ctx.L.rowInfo(tree, 'Shared.cs'); }, 40);
    await ctx.L.settle(win, tree);

    await part(ctx, 'menu and Remove Link', async () => {
        const menu = await ctx.L.menuLabels(win, tree, 'Shared.cs');
        check('remove-link-in-the-menu', menu.includes('Remove Link') && !menu.includes('Exclude From Project'), json(menu));
        await ctx.L.contextMenu(win, tree, 'Shared.cs', ['Remove Link']);
        check('remove-link-takes-the-line', await until(() => !readFileSync(coreProj, 'utf8').includes('Shared.cs')), readFileSync(coreProj, 'utf8'));
        check('file-stays', existsSync(shared));
        check('node-leaves-the-tree', await until(async () => !await ctx.L.rowInfo(tree, 'Shared.cs')));
    });

    await part(ctx, 'Delete on a linked file', async () => {
        check('link-back-shows', await relink());
        await ctx.L.expandPath(win, tree, ['Linked']);
        await ctx.L.contextMenu(win, tree, 'Shared.cs', ['Delete']);
        const ask = await ctx.L.modal(win);
        check('delete-asks-with-the-path', !!ask && /Delete the linked file 'Shared\.cs'\?/.test(ask.text) && ask.text.includes(join('src', 'Shared', 'Shared.cs')), ask?.text);
        const buttons = (await win.locator('.monaco-dialog-box .monaco-button').allInnerTexts()).map(b => b.trim());
        check('delete-buttons', buttons.includes('Remove Link') && buttons.includes('Delete'), json(buttons));
        if (ask) await ask.press('Remove Link');
        // the row leaves too, as in the part before, and before the link comes back: relinked while the tree still showed the old row,
        // relink() took that row for the new link, and the Delete key could come after the evaluation without the link (or a failed one
        // of the relinked file) but before the one with it: the question then rightly asks about a plain file
        check('remove-link-in-the-question', await until(() => !readFileSync(coreProj, 'utf8').includes('Shared.cs')) && existsSync(shared)
            && await until(async () => !await ctx.L.rowInfo(tree, 'Shared.cs')));

        check('link-back', await relink());
        await ctx.L.expandPath(win, tree, ['Linked']);
        const sharedRow = (await ctx.L.rowsNamed(tree, 'Shared.cs'))[0].locator;
        await sharedRow.click();
        await ctx.waitFor(async () => /\bselected\b/.test(await sharedRow.getAttribute('class', { timeout: 2000 }).catch(() => '')), 10, 200);
        await win.keyboard.press('Delete');
        const viaKey = await ctx.L.modal(win);
        check('delete-key-asks', !!viaKey && /Delete the linked file 'Shared\.cs'\?/.test(viaKey.text), viaKey?.text);
        if (viaKey) await viaKey.press('Delete');
        check('delete-moves-to-trash', await until(() => !existsSync(shared), 20));
    });

    await part(ctx, 'several selected', async () => {
        writeFileSync(shared, 'namespace Shop.Shared;\n\npublic class Shared { }\n');
        check('link-back-file-restored', await relink());
        await ctx.L.expandPath(win, tree, ['Linked', 'Pricing']);
        await ctx.L.settle(win, tree);
        const sharedRow = (await ctx.L.rowsNamed(tree, 'Shared.cs'))[0].locator;
        await sharedRow.click();
        await ctx.waitFor(async () => /\bselected\b/.test(await sharedRow.getAttribute('class', { timeout: 2000 }).catch(() => '')), 10, 200);
        const other = tree.locator('.tree-node').filter({ has: tree.locator('xpath=.//*[normalize-space(.)="PriceCalculator.cs"]') }).first();
        await win.keyboard.down('ControlOrMeta');
        await other.click();
        await win.keyboard.up('ControlOrMeta');
        await ctx.waitFor(async () => await tree.locator('.tree-node.selected').count() === 2, 10, 200);
        await win.keyboard.press('Delete');
        const ask = await ctx.L.modal(win);
        check('several-selected-names-the-linked-file', !!ask && /Shared\.cs/.test(ask.text), ask?.text);
        if (ask) await win.keyboard.press('Escape');
        // (the question does not always take the key: the Ctrl+click opened PriceCalculator.cs, the editor may keep the focus)
        if (ask && !await ctx.waitFor(async () => await win.locator('.monaco-dialog-box').count() === 0, 5, 200)) {
            ctx.note('Escape did not close the question: Cancel');
            await ask.press('Cancel');
        }
        await win.waitForTimeout(800); // deliberate: nothing may be deleted, nothing to wait for
        check('escape-changes-nothing', existsSync(shared) && existsSync(ctx.at('src/Shop.Core/Pricing/PriceCalculator.cs')));
    });

    await part(ctx, 'two projects', async () => {
        const worker = ctx.at('src/Shop.Worker/Shop.Worker.csproj');
        writeFileSync(worker, withLink(readFileSync(worker, 'utf8')));
        await ctx.L.expandPath(win, tree, ['Shop.Worker']);
        await ctx.L.settle(win, tree, 3000, 40000);
        await ctx.L.contextMenuOn(win, (await ctx.L.rowsNamed(tree, 'Shared.cs'))[0].locator, ['Delete']);
        const ask = await ctx.L.modal(win);
        if (ask) await ask.press('Remove Link');
        const items = await ctx.L.quickItems(win);
        check('two-projects-asks-which', items.some(i => /Shop\.Core/.test(i)) && items.some(i => /Shop\.Worker/.test(i)), json(items));
        if (items.length) await win.keyboard.press('Escape');
    });
}

async function linkedBuild(ctx) {
    await start(ctx);
    const check = (slug, ok, detail) => ctx.record(slug, !!ok, detail);
    const { win } = ctx;
    const tree = await ctx.tree();
    const until = (fn, seconds = 20) => ctx.waitFor(fn, seconds, 500);

    await part(ctx, 'build warning of a linked file', async () => {
        writeAll(ctx, { 'src/Shared/Util.cs': 'namespace Shop.Shared;\n\n#warning linked\npublic static class Util { }\n' });
        const worker = ctx.at('src/Shop.Worker/Shop.Worker.csproj');
        writeFileSync(worker, readFileSync(worker, 'utf8').replace('</Project>', '  <ItemGroup>\n    <Compile Include="..\\Shared\\Util.cs" Link="Helpers\\Util.cs" />\n  </ItemGroup>\n</Project>'));
        await ctx.L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Worker']);
        check('helpers-folder-shows', await until(async () => !!await ctx.L.rowInfo(tree, 'Helpers'), 40));
        await ctx.L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Worker', 'Helpers']);
        check('util-in-it', await until(async () => !!await ctx.L.rowInfo(tree, 'Util.cs'), 20));
        const warned = name => ctx.L.rowsNamed(tree, name).then(rows => Promise.all(rows.map(r => r.locator.locator('.node-name.diagnostic-warning, .node-name.diagnostic-error').count()))).then(c => c.some(n => n > 0), () => false);
        const markers = () => tree.locator('.node-name[class*=diagnostic]').allTextContents();
        // The build task (a click on a row to focus the window could close it: the keys go to the window)
        await win.keyboard.press(ctx.L.key('Control+Shift+b'));
        check('util-warning-marker', await until(() => warned('Util.cs'), 240), json(await markers()));
        check('helpers-warning-marker', await warned('Helpers'), json(await markers()));
        check('project-warning-marker', await warned('Shop.Worker'), json(await markers()));
        // Collapsed: the folder keeps the marker
        await (await ctx.L.rowsNamed(tree, 'Helpers'))[0].locator.click();
        await win.keyboard.press('ArrowLeft');
        const kept = await until(async () => !await ctx.L.rowInfo(tree, 'Util.cs') && await warned('Helpers'), 20);
        check('collapsed-keeps-the-marker', kept, json(await markers()));
    });

    await part(ctx, 'xunit.runner.visualstudio', async () => {
        // The build above restored the test projects
        check('xunit2-restored', await until(() => existsSync(ctx.at('tests/Shop.Core.XUnit2Tests/obj/project.assets.json')), 120));
        await ctx.L.expandPath(win, tree, ['Contoso', 'tests', 'Shop.Core.XUnit2Tests']);
        await ctx.L.settle(win, tree);
        const all = await tree.locator('.tree-node').evaluateAll(l => l.map(e => ({ name: e.textContent.trim(), depth: parseFloat(getComputedStyle(e).paddingLeft) || 0 })));
        const at = all.findIndex(r => r.name === 'Shop.Core.XUnit2Tests');
        const below = [];
        for (let i = at + 1; at >= 0 && i < all.length && all[i].depth > all[at].depth; i++) below.push(all[i].name);
        check('xunit2-rows', below.length > 0, json(all.map(r => r.name)));
        check('no-hidden-package-links', !below.some(n => /xunit\.abstractions\.dll|xunit\.runner\.visualstudio\.testadapter\.dll/.test(n)) && !all.some(r => /xunit\.(abstractions|runner\.visualstudio\.testadapter)\.dll/.test(r.name)), json(below));
        await ctx.L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Worker', 'Helpers']);
        check('linked-file-still-shows', await until(async () => !!await ctx.L.rowInfo(tree, 'Util.cs'), 20));
    });
}

export default {
    id: 'S-tree-menus', title: 'Solution Explorer menus, drops and linked files', from: 'contoso',
    leaves: 'Contoso as the sample (each step is a detour)',
    launch: { ownHome: true },
    steps: [
        {
            id: 'S-tree-menus.1', title: 'Dependencies: frameworks, projects dropped onto Dependencies, a FrameworkReference written from outside', budget: 240, detour: true,
            tour: {
                do: 'Add the libraries Old (net8.0) and Shop.Extra to the solution; open **Shop.Core** and **Shop.Web** > **Dependencies** > **Frameworks**; drag **Shop.Generators** onto Shop.Web\'s **Dependencies** (twice), **Shop.Web** onto Shop.Core\'s, **Shop.Extra** onto **Projects**, **Shop.Core** onto Old\'s; write a FrameworkReference into Shop.Core.csproj.',
                expect: 'The framework references show; a drop adds a ProjectReference with the link pointer, again says already referenced, a cycle and an older framework are refused; Microsoft.WindowsDesktop.App shows under Frameworks without a reload.',
                doc: 'docs/solution-explorer.md',
            },
            run: dependencies,
            expect: recorded(['core-netcore-only', 'not-in-the-csproj', 'web-has-dependencies', 'web-frameworks', 'link-over-dependencies', 'drop-adds-reference',
                'already-referenced', 'circular', 'link-over-projects', 'library-onto-projects', 'incompatible-framework', 'old-unchanged', 'windows-desktop-shows', 'next-to-netcore']),
        },
        {
            id: 'S-tree-menus.2', title: 'Menu entries on the .slnx: Existing Project, solution folders, solution items, assembly references, restore, load, copy and paste', budget: 600, detour: true,
            tour: {
                do: 'With extra/Shop.Extra and lib/Legacy on disk: **tests** > **Add** > **Existing Project...** (Shop.Extra), the same again on the solution; **Add** > **New Solution Folder** "tools", rename it, **Cut** Shop.Extra and **Paste** it there, **Remove** the folder; rename README.md; Shop.Worker > **Dependencies** > **Add Assembly Reference...** (Legacy.dll, twice); **Restore Dependencies** on Shop.Core.Tests; unload Shop.Generators and Shop.Core, **Load Entire Dependency Tree** on Shop.Web; Ctrl+C/Ctrl+V of folders and files.',
                expect: 'Each edit lands in the .slnx or the project file and the tree; the duplicates are refused; a folder is not pasted into itself (#122); the key acts on the row just clicked (#121).',
                doc: 'docs/context-menus.md',
            },
            run: async ctx => {
                await start(ctx);
                writeAll(ctx, auditFiles(ctx.L.appFramework()));
                await auditSolution(ctx, 'slnx');
                await auditProjects(ctx);
            },
            expect: recorded([...AUDIT_SOLUTION, 'legacy-built', 'reference-with-hintpath', 'assemblies-shows-legacy', 'same-dll-warns', 'same-dll-writes-nothing', 'worker-builds',
                'tests-not-restored-yet', 'restore-writes-assets', 'core-and-generators-unloaded', 'load-entire-dependency-tree', 'copy-folder', 'originals-stay',
                'no-copy-into-itself', 'says-why', 'copy-right-after-click-folder', 'copy-right-after-click-file']),
        },
        {
            id: 'S-tree-menus.3', title: 'A linked file: Remove Link, Delete, several selected, linked by two projects', budget: 240, detour: true,
            tour: {
                do: 'Link ..\\Shared\\Shared.cs into Shop.Core as Linked\\Shared.cs; right-click it > **Remove Link**; link it back, **Delete** > **Remove Link**; again, the Delete key > **Delete**; select it and PriceCalculator.cs, Delete, Escape; link it into Shop.Worker too, Delete > **Remove Link**.',
                expect: 'Remove Link takes the line out and leaves the file; Delete asks with the real path and the buttons Remove Link and Delete, Delete moves it to the trash; the question names the linked file; with two projects Remove Link asks which.',
                doc: 'docs/solution-explorer.md',
            },
            run: linkedFiles,
            expect: recorded(['remove-link-in-the-menu', 'remove-link-takes-the-line', 'file-stays', 'node-leaves-the-tree', 'link-back-shows', 'delete-asks-with-the-path',
                'delete-buttons', 'remove-link-in-the-question', 'link-back', 'delete-key-asks', 'delete-moves-to-trash', 'link-back-file-restored',
                'several-selected-names-the-linked-file', 'escape-changes-nothing', 'two-projects-asks-which']),
        },
        {
            id: 'S-tree-menus.4', title: "A linked file's build warning marks it, its folder and its project; the xUnit v2 project hides the package's links", budget: 420, detour: true,
            tour: {
                do: 'Link ..\\Shared\\Util.cs (with a #warning) into Shop.Worker as Helpers\\Util.cs; **Ctrl+Shift+B**; collapse **Helpers**; open **Shop.Core.XUnit2Tests**.',
                expect: 'Util.cs, Helpers (also collapsed) and Shop.Worker carry the warning marker; Shop.Core.XUnit2Tests lists no xunit.abstractions.dll or testadapter dll.',
                doc: 'docs/solution-explorer.md',
            },
            run: linkedBuild,
            expect: recorded(['helpers-folder-shows', 'util-in-it', 'util-warning-marker', 'helpers-warning-marker', 'project-warning-marker', 'collapsed-keeps-the-marker',
                'xunit2-restored', 'xunit2-rows', 'no-hidden-package-links', 'linked-file-still-shows']),
        },
        {
            id: 'S-tree-menus.5', title: 'The solution-file entries again on a .sln', budget: 300, detour: true,
            tour: {
                do: 'Replace Contoso.slnx with a Contoso.sln of the same projects; repeat the Existing Project, solution folder and solution item steps of S-tree-menus.2 (README.md added first with **Add** > **Existing Item...**).',
                expect: 'The same results in the .sln, which keeps its CRLF line ends; `dotnet sln list` reads the nine projects.',
                doc: 'docs/context-menus.md',
            },
            run: async ctx => {
                await start(ctx);
                writeAll(ctx, auditFiles(ctx.L.appFramework()));
                await ctx.L.toSln(ctx.ws);
                const tree = await ctx.tree();
                // The tree shows "No solution in this folder" once the .slnx is gone (it does not look for another one by itself; the old
                // check started VS Code on the .sln): opened as a person would, with .NET: Open Solution...
                await ctx.waitFor(async () => !existsSync(ctx.at('Contoso.slnx')) && !await ctx.L.rowInfo(tree, 'Contoso'), 10, 500);
                await ctx.L.runCommand(ctx.win, '.NET: Open Solution...');
                await ctx.L.pickQuick(ctx.win, /^Contoso\.sln(?!x)/);
                if (!await ctx.waitFor(async () => !!await ctx.L.rowInfo(tree, 'Contoso'), 60)) throw new Error('the tree did not show Contoso.sln');
                await auditSolution(ctx, 'sln');
            },
            expect: recorded([...AUDIT_SOLUTION, 'existing-item-on-the-sln', 'sln-keeps-crlf']),
        },
    ],
};
