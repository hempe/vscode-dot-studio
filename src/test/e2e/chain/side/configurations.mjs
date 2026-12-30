// Side tour S-configurations: solution configurations and platforms and the frameworks of a project, on solutions of their own (moved in
// nearly as they were from check-framework-context.mjs, check-tree-configuration.mjs and check-solution-platform.mjs: their assertions
// recorded with ctx.record). One folder, a copy of src/__fixtures__/configurations, holds Fw.slnx at its root (it opens at the start, and the
// C# server loads it) and the other solutions in subfolders, which their steps open with Open Solution... > Browse...:
// - Fw.slnx (written here): Lib targets the SDK's framework and net471 with `#if NET471` regions, App is the startup project. Select
//   Framework switches the C# server's project context of Lib's files to net471 (the regions swap, Dependencies > Frameworks follows, #53),
//   App keeps its framework, Auto switches nothing back (#51). The inactive region gets a colour of its own (the workspace's
//   editor.semanticTokenColorCustomizations), so it is told by colour in any theme;
// - tree/TreeConfiguration.sln (src/__fixtures__/tree-configuration): the tree follows the active configuration (Debug-only file,
//   Release-only nested file, a Debug-only package);
// - platform/Sample.slnx (the configurations fixture with App and Lib written here): the view title and the toolbar's menu name the
//   platform, Select Solution Platform..., Pack and F5 build what the solution maps the active configuration and platform to, one platform
//   left names none;
// - grid-*/ (written by S-configurations.12-.16, helpers/p3-grid.mjs): check-configuration-grid.mjs's parts on the fixture.
import { readdirSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fresh, json, quickOpen, recorded, runIn, tfm } from '../steps-lib.mjs';
import { gridSteps } from '../helpers/p3-grid.mjs';

const FIXTURES = fileURLToPath(new URL('../../../../__fixtures__/', import.meta.url));
/** The files of a fixture folder (path below it -> text), for `fixture.files` below another folder */
function fixtureFiles(name, below) {
    const out = {};
    const walk = (dir, rel) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.isDirectory()) { if (!/^(bin|obj)$/.test(entry.name)) walk(join(dir, entry.name), `${rel}${entry.name}/`); continue; }
            out[`${below}/${rel}${entry.name}`] = readFileSync(join(dir, entry.name), 'utf8');
        }
    };
    walk(join(FIXTURES, name), '');
    return out;
}

// Fw.slnx: check-framework-context.mjs's solution ('net10.0' is retargeted to the run's framework when the copy is made)
const region = (cls, what) => `namespace Lib;\n\npublic static class ${cls}\n{\n#if NET471\n    public static string Name => "${what} framework region";\n#else\n    public static string Name => "${what} modern region";\n#endif\n}\n`;
const FW = {
    'Fw.slnx': '<Solution>\n  <Project Path="App/App.csproj" />\n  <Project Path="Lib/Lib.csproj" />\n</Solution>\n',
    'Lib/Lib.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFrameworks>net10.0;net471</TargetFrameworks>\n    <LangVersion>latest</LangVersion>\n  </PropertyGroup>\n</Project>\n',
    'Lib/Which.cs': region('Which', 'which'),
    'Lib/Other.cs': region('Other', 'other'),
    'App/App.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n    <ProjectReference Include="..\\Lib\\Lib.csproj" />\n  </ItemGroup>\n</Project>\n',
    'App/Program.cs': 'System.Console.WriteLine(Lib.Which.Name);\n',
};
// platform/: check-solution-platform.mjs's libraries (Pack is offered on libraries only); for F5 they become console apps that write the
// path of their assembly into location.txt in the working folder (the project's)
const library = name => `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n    <RootNamespace>${name}</RootNamespace>\n  </PropertyGroup>\n\n</Project>\n`;
const program = name => `namespace ${name};\n\npublic class ${name}Class\n{\n    public static void Main() => System.IO.File.WriteAllText("location.txt", typeof(${name}Class).Assembly.Location);\n}\n`;
// App builds as x64 under the solution's x64 (the rule Visual Studio writes for it)
const SAMPLE_SLNX = readFileSync(join(FIXTURES, 'configurations', 'Sample.slnx'), 'utf8').replace('<Project Path="src/App/App.csproj" />',
    '<Project Path="src/App/App.csproj">\n    <Platform Solution="*|x64" Project="x64" />\n  </Project>');
const PLATFORM = {
    'platform/Sample.slnx': SAMPLE_SLNX,
    'platform/src/App/App.csproj': library('App'),
    'platform/src/App/AppClass.cs': program('App'),
    'platform/src/Lib/Lib.csproj': library('Lib'),
    'platform/src/Lib/LibClass.cs': program('Lib'),
};
// The server marks an inactive region's text with the semantic token `excludedCode`; few themes colour it: a colour of its own
const INACTIVE = 'rgb(128, 128, 128)';

/** Open Solution... > Browse... and the file (a path in the workspace): the list offers only Fw.slnx, the folder's own solution */
async function openSolution(ctx, path) {
    await ctx.L.runCommand(ctx.win, '.NET: Open Solution...');
    await ctx.L.pickQuick(ctx.win, /Browse\.\.\./, 30);
    await ctx.L.answerFileDialog(ctx.win, ctx.at(path));
}
const header = ctx => ctx.win.locator('.pane-header', { hasText: 'Solution Explorer' }).first().innerText({ timeout: 2000 }).then(text => text.replace(/\s+/g, ' '), () => '');
const names = async ctx => (await ctx.L.rows(await ctx.tree())).map(row => row.name);
const visible = async (ctx, name) => await ctx.L.rowByName(await ctx.tree(), name).count() > 0;
/** The toolbar's configuration menu: { label, checked } of its radio items, closed again */
async function configurationMenu(ctx) {
    const tree = await ctx.tree();
    await tree.getByRole('button', { name: 'Solution Configuration' }).click();
    const items = tree.getByRole('menuitemradio');
    await items.first().waitFor({ timeout: 5000 });
    const list = await items.evaluateAll(all => all.map(item => ({ label: item.textContent.trim(), checked: item.getAttribute('aria-checked') === 'true' })));
    await ctx.win.keyboard.press('Escape');
    return list;
}
async function chooseConfiguration(ctx, name) {
    const tree = await ctx.tree();
    await tree.getByRole('button', { name: 'Solution Configuration' }).click();
    await tree.getByRole('menuitemradio', { name, exact: true }).click();
}
/** VS Code's logs of this run whose file names contain `namePart` */
function logText(ctx, namePart) {
    const out = [];
    const walk = dir => {
        for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
            if (entry.isDirectory()) walk(join(dir, entry.name));
            else if (entry.name.includes(namePart) && entry.name.endsWith('.log')) out.push(readFileSync(join(dir, entry.name), 'utf8'));
        }
    };
    walk(join(ctx.ws.work, 'profile', 'logs'));
    return out.join('\n');
}
/** The C# project context of the active editor, from the language status hover (the `{}` item in the status bar) */
async function projectContext(ctx) {
    const win = ctx.win;
    await win.locator('.statusbar-item[id*="languageStatus"]').first().hover().catch(() => {});
    await win.locator('.hover-language-status').first().waitFor({ timeout: 5000 }).catch(() => {});
    const text = (await win.locator('.hover-language-status').allInnerTexts().catch(() => [])).join(' | ').replace(/\s+/g, ' ');
    await win.mouse.move(800, 300);
    return text;
}
/** The colour of the string on the active editor's line that contains `needle` */
const lineColour = (ctx, needle) => ctx.win.locator('.editor-group-container.active .view-lines .view-line').evaluateAll((lines, n) => {
    const line = lines.find(l => (l.textContent ?? '').replace(/\u00a0/g, ' ').includes(n));
    const span = line && [...line.querySelectorAll('span span')].find(s => (s.textContent ?? '').includes(n.split(' ').pop()));
    return span ? getComputedStyle(span).color : undefined;
}, needle).catch(() => undefined);
const regions = async (ctx, what) => ({ framework: await lineColour(ctx, `${what} framework region`), modern: await lineColour(ctx, `${what} modern region`) });
/** Lib's rows below it (App, above it, has a Dependencies row too) */
async function libRows(ctx) {
    const all = (await ctx.L.rows(await ctx.tree())).slice(1);
    const lib = all.findIndex(r => r.name === 'Lib');
    const below = [];
    for (const r of all.slice(lib + 1)) { if (r.depth <= all[lib].depth) break; below.push(r.name); }
    return below;
}
async function libDependencies(ctx) {
    const tree = await ctx.tree();
    // the Dependencies row can be rebuilt while it opens (the project's evaluation arrives): tried again until its categories show
    for (let attempt = 1; attempt <= 5 && !(await libRows(ctx)).includes('Frameworks'); attempt++) {
        const appChevron = ctx.L.rowByName(tree, 'App').locator('.expand-icon').first();
        if (await appChevron.evaluate(e => e.style.transform.includes('rotate(90deg)'), undefined, { timeout: 1000 }).catch(() => false)) await appChevron.click();
        await ctx.L.expandPath(ctx.win, tree, ['Fw', 'Lib', 'Dependencies']).catch(() => {});
        await ctx.waitFor(async () => (await libRows(ctx)).includes('Frameworks'), 3, 250);
    }
    for (const node of ['Frameworks', 'Packages', 'Analyzers']) await ctx.L.expandPath(ctx.win, tree, ['Fw', 'Lib', 'Dependencies', node]).catch(() => {});
    await ctx.L.settle(ctx.win, tree, 1500);
    return libRows(ctx);
}
const frameworksOf = list => { const i = list.indexOf('Frameworks'); const p = list.indexOf('Packages'); return i < 0 ? [] : list.slice(i + 1, p < 0 ? undefined : p); };
/** Select Framework (from the palette) and a pick; the picks it listed */
async function selectFramework(ctx, pattern) {
    await ctx.L.runCommand(ctx.win, '.NET: Select Framework');
    const items = await ctx.L.quickItems(ctx.win);
    await ctx.L.pickQuick(ctx.win, pattern);
    return items;
}

/** The .nupkg files below a project's bin folder of platform/, as paths with / */
const packages = (ctx, project) => {
    const bin = ctx.at('platform', 'src', project, 'bin');
    return existsSync(bin) ? readdirSync(bin, { recursive: true }).map(file => String(file).replace(/\\/g, '/')).filter(file => file.endsWith('.nupkg')) : [];
};
const location = (ctx, project) => { try { return readFileSync(ctx.at('platform', 'src', project, 'location.txt'), 'utf8').replace(/\\/g, '/'); } catch { return ''; } };
const toastText = async ctx => json(await ctx.win.locator('.notification-toast').allInnerTexts().catch(() => []));
/** F5 on a project of platform/ (made the startup project first): the path its assembly ran from */
async function f5(ctx, project) {
    rmSync(ctx.at('platform', 'src', project, 'location.txt'), { force: true });
    const tree = await ctx.tree();
    await ctx.L.contextMenu(ctx.win, tree, project, ['Set as Startup Project']);
    await ctx.waitFor(async () => (await tree.locator('.node-name.startup-project').allTextContents().catch(() => [])).map(t => t.trim()).includes(project), 10, 250);
    await ctx.L.runCommand(ctx.win, 'Debug: Start Debugging');
    await ctx.waitFor(() => location(ctx, project), 240, 1000);
    // The app ends by itself; the session too
    await ctx.waitFor(async () => !await ctx.win.locator('.debug-toolbar').isVisible().catch(() => false), 30, 500);
    return location(ctx, project);
}
const ranFrom = (configuration, project, platform) => new RegExp(String.raw`\/${project}\/bin\/${platform ? `${platform}\/` : ''}${configuration}\/${tfm().replace('.', '\\.')}\/${project}\.dll$`);

export default {
    id: 'S-configurations', title: 'Configurations, platforms and frameworks', from: 'fixture:configurations',
    fixture: {
        // the C# server's solution: with several in the folder it would ask which one (check-framework-context.mjs had only Fw.slnx)
        settings: { 'editor.semanticTokenColorCustomizations': { rules: { excludedCode: '#808080' } }, 'dotnet.defaultSolution': 'Fw.slnx' },
        files: { ...FW, ...fixtureFiles('tree-configuration', 'tree'), ...PLATFORM },
        // the fixture's solutions out of the folder's root: Fw.slnx is its own solution
        rename: { 'Sample.sln': null, 'Sample.slnx': null },
    },
    launch: { csharp: true, args: ['--password-store=basic'] },
    leaves: 'platform/Sample.slnx open with one platform, Release',
    steps: [
        {
            id: 'S-configurations.1', title: 'Fw.slnx: Select Framework lists Lib\'s frameworks; on the SDK\'s framework the #if NET471 region is inactive', budget: 420,
            tour: {
                do: 'Open the folder (**Fw.slnx** opens); set **App** as the startup project; open **Lib/Which.cs**; **.NET: Select Framework** > the SDK\'s framework.',
                expect: 'Select Framework lists net471 and the SDK\'s framework; Which.cs is in Lib (the SDK\'s framework), its #if NET471 region grey; Lib\'s Dependencies > Frameworks has Microsoft.NETCore.App.',
                doc: 'docs/configuration-manager.md',
            },
            run: async ctx => {
                // Fw.slnx is the folder's own solution: it opened at the start, and the C# server loads it
                await runIn(ctx, 'dotnet', ['restore', 'Fw.slnx', '-nologo', '-v', 'q'], { seconds: 240 });
                const tree = await ctx.tree();
                if (!await ctx.waitFor(async () => await visible(ctx, 'Fw'), 60, 500)) throw new Error(`Fw.slnx did not open: ${json(await names(ctx))}`);
                ctx.record('server-loaded', await ctx.waitFor(() => /Completed \(re\)load of \d+ project/.test(logText(ctx, 'C#')), 240, 1000),
                    logText(ctx, 'C#').split('\n').slice(-6).join('\n'));
                await ctx.L.expandPath(ctx.win, tree, ['Fw']);
                await ctx.L.contextMenu(ctx.win, tree, 'App', ['Set as Startup Project']);
                await ctx.file('.vscode/launch.json', /App/, 15);
                await quickOpen(ctx, 'Lib/Which.cs');
                // The server starts a file on one of its frameworks: the SDK's is picked first, to know where the switch starts from
                const items = await selectFramework(ctx, new RegExp(String.raw`^${tfm().replace('.', '\\.')}`));
                ctx.record('lists-frameworks', items.some(i => /^net471/.test(i)) && items.some(i => i.startsWith(tfm())), json(items));
                ctx.record('modern-context', await ctx.waitFor(async () => (await projectContext(ctx)).includes(`Lib (${tfm()})`), 60, 500), await projectContext(ctx));
                // the inactive region's colour shows once the server has classified the file
                let start;
                const started = await ctx.waitFor(async () => { const r = await regions(ctx, 'which'); start = r; return r.framework === INACTIVE && r.modern && r.modern !== INACTIVE; }, 60, 500);
                ctx.state.start = start;
                ctx.record('net471-region-inactive', started, json(start));
                const deps = await libDependencies(ctx);
                ctx.note(`Lib's Dependencies on ${tfm()}: ${json(deps)}`);
                ctx.record('netcore-framework', frameworksOf(deps).includes('Microsoft.NETCore.App'), json(deps));
            },
            expect: recorded(['server-loaded', 'lists-frameworks', 'modern-context', 'net471-region-inactive', 'netcore-framework']),
        },
        {
            id: 'S-configurations.2', title: 'net471 picked: Which.cs is in Lib (net471), the regions swap; Other.cs opens in net471; Dependencies follow (#53)', budget: 240,
            tour: {
                do: '**.NET: Select Framework** > **net471**; open **Lib/Other.cs**; expand Lib\'s **Dependencies**.',
                expect: 'The language status says Lib (net471); the #if NET471 region turns active, the #else grey; Other.cs too; Frameworks loses Microsoft.NETCore.App.',
                doc: 'docs/configuration-manager.md',
            },
            run: async ctx => {
                await quickOpen(ctx, 'Lib/Which.cs');
                await selectFramework(ctx, /^net471/);
                ctx.record('net471-context', await ctx.waitFor(async () => /Lib \(net471\)/.test(await projectContext(ctx)), 30, 500), await projectContext(ctx));
                ctx.record('regions-swap', await ctx.waitFor(async () => { const r = await regions(ctx, 'which'); return r.modern === INACTIVE && r.framework && r.framework !== INACTIVE; }, 30, 500),
                    `${json(ctx.state.start)} -> ${json(await regions(ctx, 'which'))}`);
                await quickOpen(ctx, 'Lib/Other.cs');
                ctx.record('other-net471', await ctx.waitFor(async () => /Lib \(net471\)/.test(await projectContext(ctx)), 30, 500), await projectContext(ctx));
                ctx.record('other-region-active', await ctx.waitFor(async () => { const r = await regions(ctx, 'other'); return r.modern === INACTIVE && r.framework && r.framework !== INACTIVE; }, 30, 500), json(await regions(ctx, 'other')));
                const deps = await libDependencies(ctx);
                ctx.note(`Lib's Dependencies on net471: ${json(deps)}`);
                ctx.record('net471-dependencies', deps.includes('Frameworks') && !frameworksOf(deps).includes('Microsoft.NETCore.App'), json(deps));
            },
            expect: recorded(['net471-context', 'regions-swap', 'other-net471', 'other-region-active', 'net471-dependencies']),
        },
        {
            id: 'S-configurations.3', title: 'App keeps its framework in the Startup configuration; Auto switches nothing back (#51)', budget: 90,
            tour: { do: 'Look at .vscode/launch.json; open **Which.cs**; **.NET: Select Framework** > **Auto**.', expect: 'App runs from its own framework\'s output (no net471); Which.cs stays Lib (net471).', doc: 'docs/configuration-manager.md' },
            run: async ctx => {
                const { text: launchText } = await ctx.file('.vscode/launch.json', /App[\\/]+bin/, 10);
                ctx.record('app-keeps-framework', new RegExp(`App[\\\\/]+bin[\\\\/]+Debug[\\\\/]+${tfm().replace('.', '\\.')}`).test(launchText) && !/net471/.test(launchText), launchText.slice(0, 800));
                await quickOpen(ctx, 'Lib/Which.cs');
                ctx.record('still-net471', await ctx.waitFor(async () => /Lib \(net471\)/.test(await projectContext(ctx)), 20, 500), await projectContext(ctx));
                await selectFramework(ctx, /^Auto/);
                // Auto must switch nothing back: the context stays as it was for 5 s (nothing to wait for)
                const switched = await ctx.waitFor(async () => !/Lib \(net471\)/.test(await projectContext(ctx)), 5, 1000);
                ctx.record('auto-switches-nothing', !switched && /Lib \(net471\)/.test(await projectContext(ctx)), await projectContext(ctx));
            },
            expect: recorded(['app-keeps-framework', 'still-net471', 'auto-switches-nothing']),
        },
        {
            id: 'S-configurations.4', title: 'TreeConfiguration.sln in Debug: DebugOnly.cs and the Debug-only package show, appsettings.Release.json does not', budget: 240,
            tour: { do: '**Open Solution...** > **Browse...** > **tree/TreeConfiguration.sln**; expand **ConfigApp** > **Dependencies** > **Packages** and **appsettings.json**.', expect: 'DebugOnly.cs and Microsoft.Extensions.Logging.Debug show; appsettings.Release.json does not.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                await fresh(ctx);
                await openSolution(ctx, 'tree/TreeConfiguration.sln');
                if (!await ctx.waitFor(async () => await visible(ctx, 'TreeConfiguration'), 60, 500)) throw new Error(`TreeConfiguration.sln did not open: ${json(await names(ctx))}`);
                await openTreeConfiguration(ctx);
                ctx.record('debug-only-file', await ctx.waitFor(() => visible(ctx, 'DebugOnly.cs'), 30, 250), json(await names(ctx)));
                ctx.record('no-release-file', !await visible(ctx, 'appsettings.Release.json'), json(await names(ctx)));
                ctx.record('debug-package', await ctx.waitFor(() => hasDebugPackage(ctx), 30, 250), json(await names(ctx)));
            },
            expect: recorded(['debug-only-file', 'no-release-file', 'debug-package']),
        },
        {
            id: 'S-configurations.5', title: 'Release from the toolbar: the Debug-only file and package go, appsettings.Release.json shows nested; the folders stay open', budget: 180,
            tour: { do: 'The toolbar\'s configuration menu > **Release**.', expect: 'DebugOnly.cs and the package are gone, appsettings.Release.json shows under appsettings.json, Program.cs and Dependencies stay; the view says Release.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                await chooseConfiguration(ctx, 'Release');
                ctx.record('release-debug-only-gone', await ctx.waitFor(async () => !await visible(ctx, 'DebugOnly.cs'), 60, 250), json(await names(ctx)));
                await openTreeConfiguration(ctx);
                ctx.record('release-file-shows', await ctx.waitFor(() => visible(ctx, 'appsettings.Release.json'), 30, 250), json(await names(ctx)));
                ctx.record('release-package-gone', await ctx.waitFor(async () => !await hasDebugPackage(ctx), 30, 250), json(await names(ctx)));
                ctx.record('project-stays-open', await visible(ctx, 'Program.cs') && await visible(ctx, 'Dependencies'), json(await names(ctx)));
                ctx.record('view-says-release', /Release/.test(await header(ctx)), await header(ctx));
            },
            expect: recorded(['release-debug-only-gone', 'release-file-shows', 'release-package-gone', 'project-stays-open', 'view-says-release']),
        },
        {
            id: 'S-configurations.6', title: 'Debug again: back as before (cached per configuration)', budget: 60,
            tour: { do: 'The toolbar\'s configuration menu > **Debug**.', expect: 'DebugOnly.cs and the package are back, appsettings.Release.json is gone, within seconds.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                await chooseConfiguration(ctx, 'Debug');
                ctx.record('debug-file-back', await ctx.waitFor(() => visible(ctx, 'DebugOnly.cs'), 10, 250), json(await names(ctx)));
                ctx.record('release-file-gone', await ctx.waitFor(async () => !await visible(ctx, 'appsettings.Release.json'), 10, 250), json(await names(ctx)));
                ctx.record('package-back', await ctx.waitFor(() => hasDebugPackage(ctx), 10, 250), json(await names(ctx)));
            },
            expect: recorded(['debug-file-back', 'release-file-gone', 'package-back']),
        },
        // check-configuration-grid.mjs's parts on the fixture: the Platform column, a project's platforms, the solution lists. Before the
        // platform steps: they start from Debug | Any CPU, which the workspace keeps (the platform steps leave Release and one platform)
        ...gridSteps,
        {
            id: 'S-configurations.7', title: 'Sample.slnx (Any CPU and x64): the view title says Debug | Any CPU, the toolbar\'s menu lists the platforms', budget: 120,
            tour: { do: '**Open Solution...** > **Browse...** > **platform/Sample.slnx**; open the toolbar\'s configuration menu.', expect: 'The title says "Debug | Any CPU"; the menu lists Any CPU (checked) and x64.', doc: 'docs/configuration-manager.md' },
            run: async ctx => {
                await fresh(ctx);
                await openSolution(ctx, 'platform/Sample.slnx');
                if (!await ctx.waitFor(async () => await visible(ctx, 'Sample'), 60, 500)) throw new Error(`Sample.slnx did not open: ${json(await names(ctx))}`);
                ctx.record('title-debug-any-cpu', await ctx.waitFor(async () => /Debug \| Any CPU/.test(await header(ctx)), 20, 250), await header(ctx));
                const items = await configurationMenu(ctx);
                ctx.record('menu-lists-platforms', items.some(item => item.label === 'Any CPU' && item.checked) && items.some(item => item.label === 'x64' && !item.checked), json(items));
            },
            expect: recorded(['title-debug-any-cpu', 'menu-lists-platforms']),
        },
        {
            id: 'S-configurations.8', title: '.NET: Select Solution Platform... lists them; x64 makes the title Debug | x64; Release from the toolbar Release | x64', budget: 90,
            tour: { do: '**.NET: Select Solution Platform...** > **x64**; the toolbar\'s menu > **Release**.', expect: 'Any CPU (current) and x64 listed; the title says "Debug | x64", the menu checks x64; then "Release | x64".', doc: 'docs/configuration-manager.md' },
            run: async ctx => {
                await ctx.L.runCommand(ctx.win, '.NET: Select Solution Platform...');
                let items = [];
                await ctx.waitFor(async () => (items = await ctx.L.quickItems(ctx.win)).length > 0, 10, 250);
                ctx.record('lists-platforms', items.length === 2 && /^Any CPU.*current/.test(items[0]) && /^x64/.test(items[1]), json(items));
                await ctx.L.pickQuick(ctx.win, /^x64/);
                ctx.record('title-debug-x64', await ctx.waitFor(async () => /Debug \| x64/.test(await header(ctx)), 20, 250), await header(ctx));
                const radios = await configurationMenu(ctx);
                ctx.record('menu-checks-x64', radios.some(item => item.label === 'x64' && item.checked), json(radios));
                await chooseConfiguration(ctx, 'Release');
                ctx.record('title-release-x64', await ctx.waitFor(async () => /Release \| x64/.test(await header(ctx)), 20, 250), await header(ctx));
            },
            expect: recorded(['lists-platforms', 'title-debug-x64', 'menu-checks-x64', 'title-release-x64']),
        },
        {
            id: 'S-configurations.9', title: 'Pack under Release|x64: App into bin/x64/Release, Lib in what the solution maps it to (bin/Debug)', budget: 420,
            tour: { do: 'Right-click **App** > **Pack**; right-click **Lib** > **Pack**.', expect: 'App.1.0.0.nupkg in bin/x64/Release (the message names it), Lib.1.0.0.nupkg in bin/Debug.', doc: 'docs/configuration-manager.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Sample']);
                await ctx.L.contextMenu(ctx.win, tree, 'App', ['Pack']);
                const appPacked = await ctx.waitFor(() => packages(ctx, 'App').length > 0, 180, 1000);
                ctx.record('app-packed', appPacked && json(packages(ctx, 'App')) === json(['x64/Release/App.1.0.0.nupkg']), json(packages(ctx, 'App')));
                // The message names the package in the folder MSBuild evaluates for Release|x64 (bin/x64/Release), not the bin/<configuration> fallback
                const packed = await ctx.L.waitForToast(ctx.win, /App\.1\.0\.0\.nupkg|App wrote no package/, 60);
                ctx.record('app-message', !!packed && /Packed App\.1\.0\.0\.nupkg into .*bin[\\/]x64[\\/]Release/.test(await packed.innerText()), await toastText(ctx));
                await ctx.L.clearToasts(ctx.win);
                await ctx.L.contextMenu(ctx.win, tree, 'Lib', ['Pack']);
                const lib = await ctx.L.waitForToast(ctx.win, /Lib\.1\.0\.0\.nupkg/, 180);
                ctx.record('lib-message', !!lib, await toastText(ctx));
                ctx.record('lib-packed-mapped', json(packages(ctx, 'Lib')) === json(['Debug/Lib.1.0.0.nupkg']), json(packages(ctx, 'Lib')));
                await ctx.L.clearToasts(ctx.win);
            },
            expect: recorded(['app-packed', 'app-message', 'lib-message', 'lib-packed-mapped']),
        },
        {
            id: 'S-configurations.10', title: 'F5 runs what the solution maps the configuration and platform to (Release|x64, then Debug|x64)', budget: 900,
            tour: {
                do: 'Make App and Lib console apps; set each as the startup project and press **F5** under Release|x64; the toolbar\'s menu > **Debug**; F5 on App.',
                expect: 'Release|x64: App runs from bin/x64/Release, Lib (mapped to Debug|Any CPU) from bin/Debug; Debug|x64: App from bin/x64/Debug.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                for (const project of ['App', 'Lib']) {
                    const file = ctx.at('platform', 'src', project, `${project}.csproj`);
                    writeFileSync(file, readFileSync(file, 'utf8').replace('<TargetFramework>', '<OutputType>Exe</OutputType>\n    <TargetFramework>'));
                }
                const tree = await ctx.tree();
                // The menus offer Set as Startup Project once MSBuild says they are executables
                for (const project of ['App', 'Lib']) {
                    ctx.record('startup-offered', await ctx.waitFor(async () => (await ctx.L.menuLabels(ctx.win, tree, project)).includes('Set as Startup Project'), 60, 1000), project);
                }
                let ran = await f5(ctx, 'App');
                ctx.record('release-x64-app', ranFrom('Release', 'App', 'x64').test(ran), ran || '(did not run)');
                ran = await f5(ctx, 'Lib');
                ctx.record('release-x64-lib-mapped', ranFrom('Debug', 'Lib').test(ran), ran || '(did not run)');
                await chooseConfiguration(ctx, 'Debug');
                ctx.record('title-debug-x64', await ctx.waitFor(async () => /Debug \| x64/.test(await header(ctx)), 20, 250), await header(ctx));
                ran = await f5(ctx, 'App');
                ctx.record('debug-x64-app', ranFrom('Debug', 'App', 'x64').test(ran), ran || '(did not run)');
                // Back to Release for the step below
                await chooseConfiguration(ctx, 'Release');
                await ctx.waitFor(async () => /Release \| x64/.test(await header(ctx)), 20, 250);
            },
            expect: recorded(['startup-offered', 'release-x64-app', 'release-x64-lib-mapped', 'title-debug-x64', 'debug-x64-app']),
        },
        {
            id: 'S-configurations.11', title: 'With one platform left in Sample.slnx the title and the menu name no platform', budget: 60,
            tour: { do: 'Take x64 out of Sample.slnx (from outside).', expect: 'The title says Release without a platform; the menu lists no platform.', doc: 'docs/configuration-manager.md' },
            run: async ctx => {
                const slnx = ctx.at('platform', 'Sample.slnx');
                writeFileSync(slnx, readFileSync(slnx, 'utf8').replace(/\s*<Platform Name="x64" \/>/, '').replace(/\s*<Platform Solution="\*\|x64" Project="(Any CPU|x64)" \/>/g, '').replace(/\s*<Build Solution="Debug\|x64" Project="false" \/>/, ''));
                ctx.record('title-no-platform', await ctx.waitFor(async () => /Release/.test(await header(ctx)) && !/\|/.test(await header(ctx)), 30, 250), await header(ctx));
                const items = await configurationMenu(ctx);
                ctx.record('menu-no-platform', !items.some(item => /Any CPU|x64/.test(item.label)) && items.some(item => item.label === 'Release' && item.checked), json(items));
            },
            expect: recorded(['title-no-platform', 'menu-no-platform']),
        },
    ],
};

async function hasDebugPackage(ctx) { return (await names(ctx)).some(name => name.startsWith('Microsoft.Extensions.Logging.Debug')); }
/** ConfigApp's Dependencies > Packages open, and appsettings.json open when it has a child (Release: appsettings.Release.json nested) */
async function openTreeConfiguration(ctx) {
    const tree = await ctx.tree();
    await ctx.L.expandPath(ctx.win, tree, ['TreeConfiguration', 'ConfigApp', 'Dependencies', 'Packages']);
    const row = ctx.L.rowByName(tree, 'appsettings.json');
    await row.waitFor({ timeout: 30000 }).catch(() => {});
    const icon = row.locator('.expand-icon').first();
    // a row without a child (Debug) has no expand icon: looked at once, not waited for (evaluate waited its 30 s for it, 2026-12-30)
    if (await icon.count() > 0 && await icon.evaluate(e => e.style.visibility !== 'hidden' && e.style.transform.includes('rotate(0deg)'), undefined, { timeout: 1000 }).catch(() => false)) {
        await icon.click();
        await ctx.waitFor(async () => await icon.evaluate(e => !e.style.transform.includes('rotate(0deg)'), undefined, { timeout: 1000 }).catch(() => true), 3, 200);
    }
    await ctx.L.settle(ctx.win, tree, 1000);
}
