// Chapter 4, NuGet, on Contoso with the C# extension and nuget.org: the Dependencies node (source generators and their files, packages
// several levels deep), the NuGet Package Manager of a project and of the solution (Installed, Updates, Block Updates), NuGet in project
// files (the underline, the hover, version completion, the quick fix), the .NET Tools manager, Convert to Central Package Management and
// a solution with Central Package Management (an override, a global package, Set for This Project Only, Consolidate). Each image of
// capture.sh's chapter 4 scenes is the `capture` of the step that reaches its state (1.9 plan, section 4; CM3): dependencies.png (4.2),
// nuget.gif (4.3), nuget-block-updates.png (4.4), the site's nuget.png (4.5), nuget-in-project-files.gif (4.7), the site's csproj.gif
// (4.8), dotnet-tools.png (4.10), convert-cpm.gif (4.11), central-packages.gif (4.14); CM5: nuget-local-folder.png (4.20) and
// nuget-sources.png (4.21), a folder of packages as a source.
//
// The chapter has a HOME of its own (`ownHome`, runner/fixtures.mjs): the user's NuGet.Config (credentials, private feeds) is never read,
// the manager lists nuget.org only. The versions nuget.org offers change; the steps assert what holds for any newer version.
//
// Fixtures -> how they enter the chain: chapter 2's checkpoint (Contoso as the sample). Serilog 4.1.0 in Shop.Core.csproj (4.6), the
// conversion of 4.11 and capture.sh's Central Package Management setup of 4.13 are written by the steps and taken out again by a clean-up
// step, so the chapters after this one see the plain sample.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deleteOutputs, MACHINE_WIDE_LINUX, removeWhenFree, writeWhenFree } from '../helpers/p4.mjs';
import { buildContoso, collapseAll, contosoOutputs, tfm, doNotDisturb, editorText, expandUnder, frameWith, fresh, isOpen, json, quickOpen, rowNames, rowsUnder, runIn, sampleText } from '../steps-lib.mjs';

const SAMPLE = 'scripts/screenshots/sample';
/** A file of the sample as the copy has it (retargeted to the run's framework: steps-lib.mjs sampleText) */
const sampleFile = sampleText;
const read = (ctx, path) => existsSync(ctx.at(path)) ? readFileSync(ctx.at(path), 'utf8') : '';
/** The project files of the sample (paths in the workspace) */
const projectFiles = ctx => {
    const out = [];
    const walk = dir => {
        for (const name of readdirSync(join(ctx.L.repo, SAMPLE, dir))) {
            const rel = `${dir}/${name}`;
            if (statSync(join(ctx.L.repo, SAMPLE, rel)).isDirectory()) { if (!['bin', 'obj'].includes(name)) walk(rel); } else if (name.endsWith('.csproj')) out.push(rel);
        }
    };
    walk('src');
    walk('tests');
    return out;
};
/**
 * Every project file, Contoso.slnx and no Directory.Packages.props: as in the sample (written in place: a replaced file reads as deleted;
 * again while Windows has one busy)
 */
async function sampleAgain(ctx) {
    for (const path of [...projectFiles(ctx), 'Contoso.slnx']) if (read(ctx, path) !== sampleFile(ctx, path)) await writeWhenFree(ctx, path, sampleFile(ctx, path));
    await removeWhenFree(ctx, ctx.at('Directory.Packages.props'));
}
const isSample = ctx => [...projectFiles(ctx), 'Contoso.slnx'].every(path => read(ctx, path) === sampleFile(ctx, path)) && !existsSync(ctx.at('Directory.Packages.props'));

/** The NuGet manager's frame (the tabs Browse, Installed, Updates) */
const nugetManager = (ctx, seconds = 90) => frameWith(ctx, /Browse\s+Installed\s+Updates/, seconds);
const body = frame => frame.locator('body').innerText().catch(() => '');
/** A package's row in the manager's list */
const packageRow = (frame, id) => frame.locator('[role="option"]').filter({ has: frame.getByText(id, { exact: true }) }).first();
/** The ids of the rows the manager's list shows */
const listedIds = async frame => (await frame.locator('[role="option"]').evaluateAll(rows => rows.map(r => r.querySelector('span[style*="font-weight"]')?.textContent?.trim() ?? r.textContent.trim()))).filter(Boolean);
/** A tab of the manager, until its list is loaded (not "Loading ...") */
async function openTab(ctx, frame, name, loaded) {
    await frame.getByRole('tab', { name, exact: true }).click();
    // (while the manager initializes its lists say "(0)" and the filter "Initializing...")
    return ctx.waitFor(async () => {
        const text = await body(frame);
        return loaded.test(text) && !/Loading (installed|consolidation|updates)/i.test(text) && await frame.getByPlaceholder('Initializing...').count() === 0;
    }, 180);
}
/** The details' Version dropdown (vscrui: a button that opens a list) */
const versionDropdown = frame => frame.getByText('Version:', { exact: true }).locator('xpath=following-sibling::*[1]');

/** The menu's labels (the open context menu) */
const menuLabels = async ctx => (await ctx.win.locator('.context-view .monaco-menu:visible .action-label').allTextContents()).map(t => t.trim()).filter(Boolean);

/** The editor's text spans drawn with a wavy underline */
const wavy = ctx => ctx.win.locator('.editor-group-container.active .view-lines span').evaluateAll(spans => spans
    .filter(span => !span.querySelector('span') && getComputedStyle(span).textDecorationStyle === 'wavy' && getComputedStyle(span).textDecorationLine.includes('underline'))
    .map(span => span.textContent));
const hoverText = async ctx => (await ctx.win.locator('.monaco-hover:visible').allTextContents().catch(() => [])).join(' | ');
/** The suggestions of the open completion list (once they are no longer "Loading...") */
async function suggestions(ctx) {
    let labels = [];
    await ctx.waitFor(async () => {
        labels = await ctx.win.locator('.suggest-widget .monaco-list-row').evaluateAll(list => list.map(row => row.querySelector('.label-name')?.textContent?.trim() ?? ''));
        return labels.length > 0 && !labels.every(label => /loading/i.test(label));
    }, 30, 300);
    return labels;
}
const quickFixes = async ctx => (await ctx.win.locator('.action-widget .monaco-list-row').allTextContents()).map(text => text.trim());

/** Shop.Core.csproj with an old Serilog (nuget.org has newer ones), as capture.sh's scene */
const SHOP_CORE = 'src/Shop.Core/Shop.Core.csproj';
const withSerilog = text => text.replace('<ItemGroup>\r\n', '<ItemGroup>\n').replace('<ItemGroup>\n', '<ItemGroup>\n    <PackageReference Include="Serilog" Version="4.1.0" />\n');
/** Shop.Core.csproj open, the cursor inside the version of Serilog (line 10), once the version is underlined */
async function openWithSerilog(ctx) {
    // nuget.org not answering within 30 s (the solution's manager of 4.5 asks it for hundreds of packages at once) leaves it marked
    // unreachable for a while, and a file opened then gets no underline until it is opened again (run 5, 2026-12-25): up to three opens
    for (let attempt = 0; attempt < 3; attempt++) {
        if (attempt > 0) {
            ctx.note(`no underline after ${attempt * 60} s: Shop.Core.csproj opened again`);
            await ctx.L.runCommand(ctx.win, 'View: Close All Editors');
            await ctx.waitFor(async () => await ctx.win.locator('.tabs-container .tab').count() === 0, 10, 200);
        }
        await quickOpen(ctx, SHOP_CORE);
        await ctx.win.locator('.editor-group-container.active .view-lines').first().click();
        await cursorInVersion(ctx);
        if (await ctx.waitFor(async () => (await wavy(ctx)).includes('4.1.0'), 60)) return true;
    }
    return false;
}
/** Go to Line 10, column 50 (inside Version=""), until the status bar says so and the editor has the keys again */
async function cursorInVersion(ctx) {
    await ctx.win.keyboard.press('Control+g');
    await ctx.win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
    await ctx.win.keyboard.type('10:50');
    await ctx.win.keyboard.press('Enter');
    await ctx.win.locator('.quick-input-widget').waitFor({ state: 'hidden', timeout: 8000 });
    await ctx.waitFor(async () => await ctx.win.locator('.statusbar').getByText(/Ln 10, Col 50/).count() > 0, 10, 200);
}
/** Ctrl+Space inside Version="" until the completion list shows (a key right after Go to Line at times reached no editor) */
async function completeVersion(ctx) {
    for (let attempt = 0; attempt < 3; attempt++) {
        await ctx.win.keyboard.press('Control+Space');
        if (await ctx.waitFor(async () => await ctx.win.locator('.suggest-widget.visible').count() > 0, 5, 200)) break;
    }
    return suggestions(ctx);
}
/** The mouse on Serilog's underlined version, until the hover says what is available */
async function hoverVersion(ctx) {
    const span = ctx.win.locator('.editor-group-container.active .view-lines span', { hasText: /^4\.1\.0$/ }).last();
    const box = await span.boundingBox();
    await ctx.win.mouse.move(box.x + 4, box.y + box.height / 2, { steps: 4 });
    await ctx.waitFor(async () => /available/.test(await hoverText(ctx)), 30, 300);
    return hoverText(ctx);
}

/** Capture.sh's Central Package Management of the sample: the versions in Directory.Packages.props, an override, a global package */
const PROPS = `<Project>
  <PropertyGroup>
    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>
  </PropertyGroup>
  <ItemGroup>
    <PackageVersion Include="coverlet.collector" Version="6.0.4" />
    <PackageVersion Include="Microsoft.AspNetCore.Components.WebAssembly" Version="10.0.16" />
    <PackageVersion Include="Microsoft.AspNetCore.Components.WebAssembly.DevServer" Version="10.0.16" />
    <PackageVersion Include="Microsoft.CodeAnalysis.CSharp" Version="4.14.0" />
    <PackageVersion Include="Microsoft.EntityFrameworkCore.Design" Version="10.0.13" />
    <PackageVersion Include="Microsoft.EntityFrameworkCore.Sqlite" Version="10.0.13" />
    <PackageVersion Include="Microsoft.Extensions.Hosting" Version="10.0.11" />
    <PackageVersion Include="Microsoft.NET.Test.Sdk" Version="17.14.1" />
    <PackageVersion Include="NUnit" Version="4.3.2" />
    <PackageVersion Include="NUnit.Analyzers" Version="4.7.0" />
    <PackageVersion Include="NUnit3TestAdapter" Version="5.0.0" />
    <PackageVersion Include="Riok.Mapperly" Version="4.3.1" />
    <PackageVersion Include="xunit" Version="2.9.3" />
    <PackageVersion Include="xunit.runner.visualstudio" Version="3.1.4" />
    <PackageVersion Include="xunit.v3" Version="3.2.2" />
  </ItemGroup>
  <ItemGroup>
    <GlobalPackageReference Include="Microsoft.SourceLink.GitHub" Version="8.0.0" />
  </ItemGroup>
</Project>
`;
const NUNIT = 'tests/Shop.Core.NUnitTests/Shop.Core.NUnitTests.csproj';
const XUNIT2 = 'tests/Shop.Core.XUnit2Tests/Shop.Core.XUnit2Tests.csproj';

/** A folder of packages as a source (4.19-4.22): three Contoso packages with icons and READMEs, packed into the workspace's packages/ */
const LOCAL_PACKAGES = [
    { id: 'Contoso.Pricing', versions: ['2.0.0', '2.1.0'], description: 'Price rules, bulk discounts and currency rounding shared by the Contoso shop services.' },
    { id: 'Contoso.Telemetry', versions: ['1.4.2'], description: 'OpenTelemetry setup and log enrichment for the Contoso services.' },
    { id: 'Contoso.Testing.Fakes', versions: ['1.0.0'], description: 'Test data builders and in-memory fakes for the Contoso domain types.' },
];
const packageProject = ({ id, description }) => `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <TargetFramework>${tfm()}</TargetFramework>
    <PackageId>${id}</PackageId>
    <Authors>Contoso Platform Team</Authors>
    <Description>${description}</Description>
    <PackageTags>contoso internal</PackageTags>
    <PackageIcon>icon.png</PackageIcon>
    <PackageReadmeFile>README.md</PackageReadmeFile>
  </PropertyGroup>
  <ItemGroup>
    <None Include="icon.png" Pack="true" PackagePath="\\" />
    <None Include="README.md" Pack="true" PackagePath="\\" />
  </ItemGroup>
</Project>
`;
/** Visual Studio's nuget.config next to the solution: nuget.org and the folder only (<clear />: nothing of this machine's config shows) */
const LOCAL_NUGET_CONFIG = `<?xml version="1.0" encoding="utf-8"?>
<configuration>
  <packageSources>
    <clear />
    <add key="nuget.org" value="https://api.nuget.org/v3/index.json" protocolVersion="3" />
    <add key="Contoso Packages" value="packages" />
  </packageSources>
</configuration>
`;
const SETTINGS = '.vscode/settings.json';

/** dotnet restore of the solution (the chapter's HOME) */
const restore = ctx => runIn(ctx, 'dotnet', ['restore', 'Contoso.slnx', '-v', 'q', '-nologo'], { seconds: 600 });

export default {
    id: 4, title: 'NuGet', from: 'checkpoint-2',
    leaves: 'Contoso built (Debug), as the sample: no Serilog, no Central Package Management; dotnet-ef restored from the tool manifest',
    // (the C# extension's "not part of the open workspace" notification came now and then over the NuGet manager's custom editor)
    // NUGET_COMMON_APPLICATION_DATA: the machine-wide NuGet config folder 4.35-4.41 write a source into (check-nuget-sources.mjs; NuGet reads
    // /etc/opt's otherwise, which only root may write); Windows has no variable for it
    launch: {
        csharp: true, ownHome: true, userSettings: { 'dotnet.server.suppressMiscellaneousFilesToasts': true },
        env: process.platform === 'win32' ? {} : { NUGET_COMMON_APPLICATION_DATA: MACHINE_WIDE_LINUX },
    },
    steps: [
        {
            id: '4.1', title: 'Build Solution builds every project (packages from nuget.org); dotnet-ef restored from the tool manifest', budget: 900,
            tour: { do: 'Press **Ctrl+Shift+B**; run `dotnet tool restore`.', expect: 'Every project has its output; the source generators wrote their files; dotnet-ef is restored.', doc: 'docs/nuget.md' },
            run: async ctx => {
                await fresh(ctx);
                await ctx.tree();
                // (Windows: the Test Explorer's discovery has Shop.Core.Tests' bin open right after the start, buildContoso's delete failed)
                for (const note of await deleteOutputs(ctx)) ctx.note(note);
                await buildContoso(ctx);
                ctx.state.tools = await runIn(ctx, 'dotnet', ['tool', 'restore'], { seconds: 300 });
            },
            expect: [
                {
                    id: '4.1/outputs',
                    check: async ctx => {
                        const generated = `src/Shop.Core/obj/Debug/${tfm()}/generated/Shop.Generators/Shop.Generators.BuildInfoGenerator/Product.Describe.g.cs`;
                        const outputs = [...contosoOutputs(), generated];
                        const ok = await ctx.waitFor(() => outputs.every(p => existsSync(ctx.at(p))), 120, 1000);
                        return { ok, detail: `missing: ${outputs.filter(p => !existsSync(ctx.at(p))).join(', ')}` };
                    },
                },
                { id: '4.1/tools-restored', check: async ctx => ({ ok: ctx.state.tools?.code === 0 && /dotnet-ef/.test(ctx.state.tools.out), detail: ctx.state.tools?.out }) },
            ],
        },
        {
            id: '4.2', title: 'Dependencies: a source generator lists its files (one open), a package opens several levels deep', budget: 150,
            tour: {
                do: 'Expand **Shop.Core** > **Dependencies** > **Analyzers** > **Shop.Generators** > **Shop.Generators.BuildInfoGenerator**, open **Product.Describe.g.cs**; expand **Shop.Web** > **Dependencies** > **Packages** > **Microsoft.EntityFrameworkCore.Sqlite** > **Microsoft.EntityFrameworkCore.Sqlite.Core**.',
                expect: 'The generator lists BuildInfo.g.cs, DescribeAttribute.g.cs and Product.Describe.g.cs; the generated file opens read-only; the package shows the packages it brings in, and they theirs.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await expandUnder(ctx, tree, ['Contoso', 'src', 'Shop.Core', 'Dependencies', 'Analyzers', 'Shop.Generators', 'Shop.Generators.BuildInfoGenerator']);
                const file = ctx.L.rowByName(tree, 'Product.Describe.g.cs');
                await file.waitFor({ timeout: 30000 });
                await file.click();
                await ctx.win.keyboard.press('Enter');
                await ctx.win.locator('.tabs-container .tab.active', { hasText: 'Product.Describe.g.cs' }).waitFor({ timeout: 20000 });
                await expandUnder(ctx, tree, ['Shop.Web', 'Dependencies', 'Packages', 'Microsoft.EntityFrameworkCore.Sqlite*', 'Microsoft.EntityFrameworkCore.Sqlite.Core*']);
                // selected (the image's focus); the click on an open row closes it a moment later (runs i and k): once the tree is
                // still, Right opens it again
                await ctx.L.rowByName(tree, 'Microsoft.EntityFrameworkCore.Sqlite.Core*').locator('.node-name').click();
                const sqliteCore = () => isOpen(ctx, tree, 'Microsoft.EntityFrameworkCore.Sqlite.Core*');
                for (let attempt = 0; attempt < 3; attempt++) {
                    await ctx.L.settle(ctx.win, tree, 1500, 10000);
                    if (await sqliteCore()) break;
                    await ctx.win.keyboard.press('ArrowRight');
                    await ctx.waitFor(sqliteCore, 10, 200);
                }
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [
                {
                    id: '4.2/generator-files',
                    check: async ctx => {
                        const files = await rowsUnder(await ctx.tree(), 'Shop.Generators.BuildInfoGenerator');
                        return { ok: ['BuildInfo.g.cs', 'DescribeAttribute.g.cs', 'Product.Describe.g.cs'].every(f => files.includes(f)), detail: json(files) };
                    },
                },
                {
                    id: '4.2/generated-file-open',
                    check: async ctx => {
                        const ok = await ctx.waitFor(async () => /public string Describe\(\)/.test(await editorText(ctx)), 20);
                        return { ok, detail: (await editorText(ctx)).slice(0, 300) };
                    },
                },
                {
                    id: '4.2/package-levels',
                    check: async ctx => {
                        const tree = await ctx.tree();
                        let below = [];
                        const ok = await ctx.waitFor(async () => (below = await rowsUnder(tree, 'Microsoft.EntityFrameworkCore.Sqlite.Core*')).length > 0, 30);
                        return { ok: ok && (await rowsUnder(tree, 'Microsoft.EntityFrameworkCore.Sqlite*')).length > 0, detail: json(below) };
                    },
                },
            ],
            capture: {
                file: 'docs/images/dependencies.png', panel: 'closed',
                shows: async ctx => [
                    { name: 'the generated file in the editor', locator: ctx.win.locator('.tabs-container .tab.active', { hasText: 'Product.Describe.g.cs' }) },
                    { name: 'the package two levels deep', locator: ctx.L.rowByName(await ctx.tree(), 'Microsoft.EntityFrameworkCore.Sqlite.Core*') },
                ],
            },
        },
        {
            // (a GIF is recorded from its step's start: the steps before each GIF set its first frame)
            id: '4.16', title: 'Contoso and src expanded, no editor (before the manager)', budget: 90,
            tour: { do: 'Close the editors; expand **Contoso** > **src**.', expect: 'The projects of src.', doc: 'docs/nuget.md' },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [{ id: '4.16/src-open', check: async ctx => ({ ok: (await rowNames(await ctx.tree())).includes('Shop.Web') && await ctx.win.locator('.tabs-container .tab').count() === 0, detail: json(await rowNames(await ctx.tree())) }) }],
        },
        {
            id: '4.3', title: "Shop.Web's menu > Manage NuGet Packages... opens its manager on Installed: its two packages, the transitive ones collapsed", budget: 180,
            tour: {
                do: 'Right-click **Shop.Web** > **Manage NuGet Packages...**.',
                expect: 'The tab "NuGet Package Manager - Shop.Web.nuget" on Installed: Top-level packages (2), the EF Core packages with their newer versions, "Transitive packages (N)" collapsed; the first package\'s details.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.hold(1);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Manage NuGet Packages...']);
                ctx.state.manager = await nugetManager(ctx);
                if (!ctx.state.manager) throw new Error('the NuGet manager did not open');
                await ctx.waitFor(async () => /Top-level packages \(2\)/.test(await body(ctx.state.manager)) && await ctx.state.manager.getByText('Version:', { exact: true }).count() > 0, 120);
                await ctx.pose({ toasts: 'clear' });
                await ctx.win.mouse.move(1000, 900);
                await ctx.hold(2);
            },
            expect: [
                {
                    id: '4.3/installed',
                    check: async ctx => {
                        const ids = await listedIds(ctx.state.manager);
                        const text = await body(ctx.state.manager);
                        const ok = ['Microsoft.EntityFrameworkCore.Design', 'Microsoft.EntityFrameworkCore.Sqlite'].every(id => ids.includes(id)) && /Top-level packages \(2\)/.test(text);
                        return { ok, detail: `${json(ids)} ${text.slice(0, 300)}` };
                    },
                },
                {
                    id: '4.3/transitive-collapsed',
                    check: async ctx => {
                        const header = ctx.state.manager.getByText(/Transitive packages \(\d+\)/).first();
                        return { ok: await header.count() > 0 && await header.getAttribute('aria-expanded') === 'false', detail: await header.innerText().catch(() => '(none)') };
                    },
                },
                { id: '4.3/tab-title', check: async ctx => ({ ok: (await ctx.L.editorTabs(ctx.win)).some(t => /NuGet Package Manager - Shop\.Web\.nuget/.test(t)), detail: json(await ctx.L.editorTabs(ctx.win)) }) },
            ],
            capture: {
                file: 'docs/images/nuget.gif', panel: 'closed',
                shows: async ctx => [{ name: 'the installed packages', locator: packageRow(ctx.state.manager, 'Microsoft.EntityFrameworkCore.Design') }],
            },
        },
        {
            id: '4.4', title: "A package row's context menu offers Block Updates (not Allow Updates)", budget: 90,
            tour: { do: 'Right-click **Microsoft.EntityFrameworkCore.Design** in the list.', expect: 'Its menu: Block Updates.', doc: 'docs/nuget.md' },
            run: async ctx => {
                const manager = ctx.state.manager ?? await nugetManager(ctx);
                const row = packageRow(manager, 'Microsoft.EntityFrameworkCore.Design');
                await row.click();
                await ctx.L.openContextMenu(ctx.win, row);
            },
            expect: [{
                id: '4.4/block-updates-offered',
                check: async ctx => { const labels = await menuLabels(ctx); return { ok: labels.includes('Block Updates') && !labels.includes('Allow Updates'), detail: json(labels) }; },
            }],
            capture: {
                file: 'docs/images/nuget-block-updates.png', panel: 'closed', allow: ['menu'],
                shows: async ctx => [{ name: 'Block Updates', locator: ctx.win.locator('.context-view .monaco-menu .action-label', { hasText: /^Block Updates$/ }) }],
            },
        },
        {
            id: '4.5', title: "The solution's manager: Updates filtered to NUnit, its versions listed (the site's nuget image)", budget: 240,
            tour: {
                do: 'Press **Escape**; run **.NET: Open NuGet Package Manager for Solution**, click **Updates**, type **NUnit** in the filter, select **NUnit**, open its **Version** list.',
                expect: 'NUnit, NUnit.Analyzers and NUnit3TestAdapter have updates; NUnit\'s details list the nine projects (Shop.Core.NUnitTests has it) and its versions, newest first.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                await fresh(ctx);
                await ctx.L.runCommand(ctx.win, '.NET: Open NuGet Package Manager for Solution');
                const manager = ctx.state.manager = await nugetManager(ctx);
                if (!manager) throw new Error('the NuGet manager did not open');
                await ctx.pose({ panel: 'closed' });
                if (!await openTab(ctx, manager, 'Updates', /Updates \(\d+\)/)) throw new Error(`Updates did not load: ${(await body(manager)).slice(0, 300)}`);
                await manager.getByPlaceholder('Filter packages with updates...').fill('NUnit');
                // nuget.org did not answer within 30 s now and then (CI 51665817193: "Some package sources could not be read", Updates (0)):
                // the banner's Refresh, as a user would, up to three times
                for (let attempt = 0; attempt < 3; attempt++) {
                    if (await ctx.waitFor(async () => (await listedIds(manager)).length === 3, 60)) break;
                    const refresh = manager.getByRole('button', { name: 'Refresh', exact: true }).first();
                    if (!/could not be read/.test(await body(manager)) || await refresh.count() === 0) break;
                    ctx.note(`nuget.org did not answer, Refresh (${attempt + 1}): ${(await body(manager)).slice(0, 200)}`);
                    await refresh.click();
                    await ctx.waitFor(async () => !/could not be read/.test(await body(manager)), 90);
                }
                await packageRow(manager, 'NUnit').click();
                await manager.getByText('Version:', { exact: true }).waitFor({ timeout: 60000 });
                await ctx.waitFor(async () => /Shop\.Core\.NUnitTests/.test(await body(manager)), 30);
                await versionDropdown(manager).locator('.vscrui-checkbox__trigger').click();
                await ctx.waitFor(async () => await versionDropdown(manager).locator('.vscrui-checkbox__listbox__item').count() > 3, 15);
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [
                {
                    id: '4.5/nunit-updates',
                    check: async ctx => {
                        // (the list is drawn again when a late update check comes in: read until it holds the three, at most 30 s)
                        let ids = [];
                        const ok = await ctx.waitFor(async () => json([...(ids = await listedIds(ctx.state.manager))].sort()) === json(['NUnit', 'NUnit.Analyzers', 'NUnit3TestAdapter']), 30);
                        return { ok, detail: json(ids) };
                    },
                },
                {
                    id: '4.5/versions-listed',
                    check: async ctx => {
                        const versions = (await versionDropdown(ctx.state.manager).locator('.vscrui-checkbox__listbox__item').allInnerTexts()).map(t => t.trim());
                        const newer = versions.indexOf('4.3.2') > 0 && /^\d+\.\d+\.\d+$/.test(versions[0]);
                        return { ok: newer, detail: json(versions.slice(0, 10)) };
                    },
                },
            ],
            capture: {
                file: 'site/assets/images/nuget.png', box: { x: 488, y: 70, width: 1092, height: 720 }, panel: 'closed',
                shows: async ctx => [{ name: 'the version list', locator: versionDropdown(ctx.state.manager).locator('.vscrui-checkbox__listbox__item').first() }],
            },
        },
        {
            id: '4.6', title: 'An old Serilog in Shop.Core.csproj: its version is underlined (not in Problems)', budget: 300,
            tour: {
                do: 'Add `<PackageReference Include="Serilog" Version="4.1.0" />` to **Shop.Core.csproj**; open it.',
                expect: 'Serilog\'s 4.1.0 gets a wavy underline in the warning colour; nothing else is underlined.',
                doc: 'docs/nuget.md#in-project-files',
            },
            run: async ctx => {
                await fresh(ctx);
                await writeWhenFree(ctx, SHOP_CORE, withSerilog(sampleFile(ctx, SHOP_CORE)));
                await ctx.pose({ panel: 'closed' });
                ctx.state.underlined = await openWithSerilog(ctx);
            },
            expect: [
                {
                    id: '4.6/underlined',
                    check: async ctx => {
                        const found = await wavy(ctx);
                        const color = await ctx.win.locator('.editor-group-container.active .view-lines span').evaluateAll(spans => spans
                            .filter(span => !span.querySelector('span') && span.textContent === '4.1.0').map(span => getComputedStyle(span).textDecorationColor)[0]);
                        return { ok: !!ctx.state.underlined && found.every(t => t === '4.1.0') && !!color && color !== 'rgba(0, 0, 0, 0)', detail: `${json(found)} ${color}` };
                    },
                },
            ],
        },
        {
            id: '4.7', title: 'The hover names the newer version; Ctrl+Space lists the versions; Ctrl+. opens Shop.Core\'s manager on Updates at Serilog', budget: 180,
            tour: {
                do: 'Point at **4.1.0**; inside `Version=""` press **Ctrl+Space**, then **Escape**; press **Ctrl+.** and pick **Update Serilog in NuGet Package Manager...**.',
                expect: 'The hover says "Serilog 4.1.0 — x.y.z available" with Open in NuGet Package Manager; the completion lists Serilog\'s versions, newest first; the quick fix opens Shop.Core\'s manager on Updates with Serilog selected.',
                doc: 'docs/nuget.md#in-project-files',
            },
            run: async ctx => {
                await ctx.win.mouse.move(1000, 700);
                await ctx.hold(1);
                ctx.state.hover = await hoverVersion(ctx);
                await ctx.hold(2);
                await ctx.win.mouse.move(1000, 700);
                await ctx.win.keyboard.press('Escape');
                await cursorInVersion(ctx);
                ctx.state.versions = await completeVersion(ctx);
                await ctx.hold(2);
                await ctx.win.keyboard.press('Escape');
                await ctx.win.keyboard.press('Control+.');
                await ctx.waitFor(async () => (await quickFixes(ctx)).length > 0, 20, 300);
                ctx.state.fixes = await quickFixes(ctx);
                await ctx.hold(1);
                await ctx.win.keyboard.press('Enter');
                ctx.state.manager = await nugetManager(ctx);
                await ctx.waitFor(async () => /Serilog/.test(await ctx.state.manager?.locator('[role="option"][aria-selected="true"]').first().innerText({ timeout: 1000 }).catch(() => '') ?? ''), 60);
                await ctx.state.manager?.getByText('Version:', { exact: true }).waitFor({ timeout: 30000 }).catch(() => {});
                await ctx.win.mouse.move(1000, 700);
                await ctx.hold(2);
            },
            expect: [
                { id: '4.7/hover-names-newer', check: async ctx => ({ ok: /Serilog 4\.1\.0 — \d+\.\d+\.\d+ available/.test(ctx.state.hover ?? '') && /Open in NuGet Package Manager/.test(ctx.state.hover ?? ''), detail: ctx.state.hover }) },
                {
                    id: '4.7/versions-completed',
                    check: async ctx => {
                        const labels = ctx.state.versions ?? [];
                        return { ok: labels.includes('4.1.0') && labels.includes('3.1.1') && /^\d+\.\d+\.\d+$/.test(labels[0] ?? '') && labels.every(l => !l.includes('-')), detail: json(labels.slice(0, 12)) };
                    },
                },
                {
                    id: '4.7/quick-fix-opens-updates',
                    check: async ctx => {
                        const fixes = ctx.state.fixes ?? [];
                        const manager = ctx.state.manager;
                        const tab = (await manager?.locator('[role="tab"][aria-selected="true"]').first().innerText().catch(() => '') ?? '').trim();
                        const row = (await manager?.locator('[role="option"][aria-selected="true"]').first().innerText().catch(() => '') ?? '').trim();
                        const tabs = await ctx.L.editorTabs(ctx.win);
                        const ok = fixes.some(f => /Update Serilog in NuGet Package Manager/.test(f)) && fixes.some(f => /Update to \d/.test(f)) && tab === 'Updates' && /(?:^|[^\w.])Serilog(?![\w.])/.test(row) && tabs.some(t => /Shop\.Core\.nuget/.test(t));
                        return { ok, detail: `${json(fixes)} ${tab} / ${row} ${json(tabs)}` };
                    },
                },
            ],
            capture: {
                file: 'docs/images/nuget-in-project-files.gif', panel: 'closed',
                shows: async ctx => [{ name: 'Serilog on Updates', locator: ctx.state.manager.locator('[role="option"][aria-selected="true"]').first() }],
            },
        },
        {
            id: '4.17', title: 'Shop.Core.csproj alone in the editor again, the cursor in Serilog\'s version', budget: 300,
            tour: { do: 'Close the editors; open **Shop.Core.csproj**.', expect: 'Serilog\'s 4.1.0 underlined.', doc: 'docs/nuget.md#in-project-files' },
            run: async ctx => {
                await fresh(ctx);
                ctx.state.underlined = await openWithSerilog(ctx);
                await ctx.win.mouse.move(1000, 700);
            },
            expect: [{ id: '4.17/underlined', check: async ctx => ({ ok: !!ctx.state.underlined && json(await ctx.L.editorTabs(ctx.win)) === json(['Shop.Core.csproj']), detail: json(await ctx.L.editorTabs(ctx.win)) }) }],
        },
        {
            id: '4.8', title: "The hover, then Ctrl+.'s quick fixes (the site's csproj image)", budget: 150,
            tour: { do: 'Point at **4.1.0**, then press **Ctrl+.**.', expect: 'The hover; then the quick fixes Update Serilog in NuGet Package Manager... and Update to x.y.z.', doc: 'docs/nuget.md#in-project-files' },
            run: async ctx => {
                await ctx.hold(1.5);
                ctx.state.hover = await hoverVersion(ctx);
                await ctx.hold(2);
                await ctx.win.mouse.move(1000, 700);
                await ctx.win.keyboard.press('Escape');
                await ctx.win.keyboard.press('Control+.');
                await ctx.waitFor(async () => (await quickFixes(ctx)).length > 1, 20, 300);
                await ctx.hold(2);
            },
            expect: [{
                id: '4.8/quick-fixes',
                check: async ctx => {
                    const fixes = await quickFixes(ctx);
                    return { ok: /available/.test(ctx.state.hover ?? '') && fixes.some(f => /Update Serilog in NuGet Package Manager/.test(f)) && fixes.some(f => /Update to \d/.test(f)), detail: `${ctx.state.hover} ${json(fixes)}` };
                },
            }],
            capture: {
                file: 'site/assets/images/csproj.gif', box: { x: 470, y: 60, width: 990, height: 400 }, panel: 'closed', allow: ['menu'],
                shows: async ctx => [{ name: 'the quick fixes', locator: ctx.win.locator('.action-widget .monaco-list-row').first() }],
            },
        },
        {
            id: '4.9', title: 'Clean-up: Shop.Core.csproj as in the sample again', budget: 60, cleanup: '4.6',
            tour: { do: '(the sample as it was: Serilog taken out)', expect: 'Shop.Core.csproj is as in the sample.' },
            run: async ctx => {
                await ctx.win.keyboard.press('Escape');
                await fresh(ctx);
                await writeWhenFree(ctx, SHOP_CORE, sampleFile(ctx, SHOP_CORE));
            },
            expect: [{ id: '4.9/sample-again', check: async ctx => ({ ok: read(ctx, SHOP_CORE) === sampleFile(ctx, SHOP_CORE), detail: read(ctx, SHOP_CORE) }) }],
        },
        {
            id: '4.10', title: '.NET: Manage .NET Tools...: Installed, filtered to dotnet-ef: the repository\'s tool, its version and command', budget: 150,
            tour: {
                do: 'Run **.NET: Manage .NET Tools...**, click **Installed**, type **dotnet-ef** in the filter, select it.',
                expect: 'Repository tools (tool manifest) (1): dotnet-ef; no global tools; its details: installed for the repository, the command dotnet ef.',
                doc: 'docs/dotnet-tools.md',
            },
            run: async ctx => {
                await fresh(ctx);
                await collapseAll(ctx, await ctx.tree());
                await ctx.L.runCommand(ctx.win, '.NET: Manage .NET Tools...');
                const tools = ctx.state.tools = await frameWith(ctx, /Tool manifest:/, 60);
                if (!tools) throw new Error('the .NET Tools tab did not open');
                await ctx.pose({ panel: 'closed' });
                await tools.getByRole('tab', { name: 'Installed', exact: true }).click();
                await ctx.waitFor(async () => /Repository tools \(tool manifest\) \(\d+\)/.test(await body(tools)), 60);
                await tools.getByPlaceholder('Filter .NET tools...').fill('dotnet-ef');
                const row = tools.locator('[role="option"]').filter({ hasText: 'dotnet-ef' }).first();
                await row.click();
                await ctx.waitFor(async () => await tools.getByText('dotnet ef', { exact: true }).count() > 0 && /Entity Framework Core Tools/.test(await body(tools)), 60);
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [
                {
                    id: '4.10/repository-tool',
                    check: async ctx => {
                        const text = await body(ctx.state.tools);
                        const ok = /Repository tools \(tool manifest\) \(1\)/.test(text) && /Global tools \(for me only\) \(0\)/.test(text) && /Installed for the repository: \d+\.\d+\.\d+/.test(text);
                        return { ok, detail: text.slice(0, 600) };
                    },
                },
                { id: '4.10/command', check: async ctx => ({ ok: await ctx.state.tools.getByText('dotnet ef', { exact: true }).count() > 0, detail: (await body(ctx.state.tools)).slice(0, 600) }) },
            ],
            capture: {
                file: 'docs/images/dotnet-tools.png', panel: 'closed',
                shows: async ctx => [{ name: 'dotnet-ef', locator: ctx.state.tools.locator('[role="option"]').filter({ hasText: 'dotnet-ef' }).first() }],
                // (the work folder's random name is in the manifest's path)
                volatile: async ctx => [ctx.state.tools.locator('a').filter({ hasText: 'dotnet-tools.json' }).first()],
            },
        },
        {
            id: '4.18', title: 'The tree collapsed, no editor (before the conversion)', budget: 90,
            tour: { do: 'Close the editors; **Collapse All**.', expect: 'The solution with its folders.', doc: 'docs/nuget.md#convert-to-central-package-management' },
            run: async ctx => {
                await fresh(ctx);
                await collapseAll(ctx, await ctx.tree());
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [{ id: '4.18/collapsed', check: async ctx => ({ ok: await ctx.win.locator('.tabs-container .tab').count() === 0, detail: json(await ctx.L.editorTabs(ctx.win)) }) }],
        },
        {
            id: '4.11', title: 'Convert to Central Package Management...: Use the Highest Version, Convert; Directory.Packages.props in Solution Items', budget: 420,
            tour: {
                do: 'Right-click **Contoso** > **Convert to Central Package Management...**; **Use the Highest Version**; **Convert**; open **Solution Items** > **Directory.Packages.props**, then **Shop.Core.NUnitTests.csproj**.',
                expect: 'The question lists Microsoft.NET.Test.Sdk in 17.14.0 and 17.14.1; the preview the new file with 15 versions; Directory.Packages.props turns CPM on, no project file keeps a Version, the file is a solution item; the solution restores.',
                doc: 'docs/nuget.md#convert-to-central-package-management',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.hold(1);
                await ctx.L.contextMenu(ctx.win, tree, 'Contoso', ['Convert to Central Package Management...']);
                const question = await ctx.L.modal(ctx.win, 30);
                ctx.state.question = question?.text ?? '';
                await ctx.hold(2.5);
                await question.press('Use the Highest Version');
                const preview = await ctx.L.modal(ctx.win, 30);
                ctx.state.preview = preview?.text ?? '';
                await ctx.hold(3);
                await preview.press('Convert');
                await ctx.file('Directory.Packages.props', /<\/Project>/, 60);
                await ctx.waitFor(() => projectFiles(ctx).every(p => !/<PackageReference\b[^>]*\sVersion\s*=/.test(read(ctx, p))), 60);
                ctx.state.restored = await ctx.L.waitForToast(ctx.win, /Converted to Central Package Management/, 300).then(t => t?.innerText(), () => '');
                await ctx.L.clearToasts(ctx.win);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'Solution Items']);
                await ctx.L.rowByName(tree, 'Directory.Packages.props').locator('.node-name').click();
                await ctx.win.locator('.tabs-container .tab.active', { hasText: 'Directory.Packages.props' }).waitFor({ timeout: 20000 });
                await ctx.hold(2);
                await quickOpen(ctx, NUNIT);
                await ctx.win.mouse.move(1000, 700);
                await ctx.hold(2);
            },
            expect: [
                { id: '4.11/question-lists-versions', check: async ctx => ({ ok: /1 package has different versions/.test(ctx.state.question) && /Microsoft\.NET\.Test\.Sdk: 17\.14\.0, 17\.14\.1/.test(ctx.state.question), detail: ctx.state.question }) },
                { id: '4.11/preview', check: async ctx => ({ ok: /Directory\.Packages\.props with 15 package versions/.test(ctx.state.preview) && /Riok\.Mapperly 4\.3\.1/.test(ctx.state.preview) && /Shop\.Core\.NUnitTests\.csproj: Microsoft\.NET\.Test\.Sdk 17\.14\.0 → 17\.14\.1/.test(ctx.state.preview), detail: ctx.state.preview }) },
                {
                    id: '4.11/props-written',
                    check: async ctx => {
                        const { ok, text } = await ctx.file('Directory.Packages.props', /<\/Project>/, 30);
                        const versions = (text.match(/<PackageVersion /g) ?? []).length;
                        return { ok: ok && /<ManagePackageVersionsCentrally>true</.test(text) && versions === 15 && /Include="Microsoft\.NET\.Test\.Sdk" Version="17\.14\.1"/.test(text), detail: text };
                    },
                },
                {
                    id: '4.11/no-project-version',
                    check: async ctx => {
                        const versioned = projectFiles(ctx).filter(p => /<PackageReference\b[^>]*\sVersion\s*=/.test(read(ctx, p)));
                        const core = /<PackageReference Include="Riok\.Mapperly" PrivateAssets="all" ExcludeAssets="runtime" \/>/.test(read(ctx, SHOP_CORE));
                        return { ok: versioned.length === 0 && core, detail: `versioned: ${json(versioned)}; Shop.Core keeps its attributes: ${core}` };
                    },
                },
                {
                    id: '4.11/solution-item',
                    check: async ctx => {
                        const { ok } = await ctx.file('Contoso.slnx', /<File Path="Directory\.Packages\.props" \/>/, 30);
                        return { ok: ok && (await rowNames(await ctx.tree())).includes('Directory.Packages.props'), detail: read(ctx, 'Contoso.slnx') };
                    },
                },
                { id: '4.11/restored', check: async ctx => ({ ok: /15 package versions in Directory\.Packages\.props\. The solution restored\./.test((ctx.state.restored ?? '').replace(/\s+/g, ' ')), detail: ctx.state.restored }) },
            ],
            capture: {
                file: 'docs/images/convert-cpm.gif', panel: 'closed',
                shows: async ctx => [{ name: 'the NUnit project without versions', locator: ctx.win.locator('.tabs-container .tab.active', { hasText: 'Shop.Core.NUnitTests.csproj' }) }],
            },
        },
        {
            id: '4.12', title: 'Clean-up: the project files and Contoso.slnx as in the sample, no Directory.Packages.props, restored', budget: 420, cleanup: '4.10',
            tour: { do: '(the sample as it was: the conversion undone, `dotnet restore`)', expect: 'The project files are as in the sample; the solution restores.' },
            run: async ctx => {
                await fresh(ctx);
                await sampleAgain(ctx);
                ctx.state.restore = await restore(ctx);
            },
            expect: [{ id: '4.12/sample-again', check: async ctx => ({ ok: isSample(ctx) && ctx.state.restore?.code === 0, detail: ctx.state.restore?.out?.slice(-800) }) }],
        },
        {
            id: '4.13', title: 'Central Package Management as capture.sh set it: the versions centrally, an override in Shop.Core.NUnitTests, a global package', budget: 420,
            tour: {
                do: 'Write `Directory.Packages.props` (the 15 versions, Microsoft.SourceLink.GitHub as a GlobalPackageReference), take the versions out of the project files, give Shop.Core.NUnitTests `VersionOverride="17.14.0"`; `dotnet restore`.',
                expect: 'The solution restores.',
                doc: 'docs/nuget.md#central-package-management',
            },
            run: async ctx => {
                await fresh(ctx);
                await writeWhenFree(ctx, 'Directory.Packages.props', PROPS);
                // (Windows: EBUSY while the extension's evaluation had Shop.Worker.csproj open, CI 51673752992)
                for (const path of projectFiles(ctx)) {
                    let text = read(ctx, path).replace(/(<PackageReference [^>]*?) Version="[^"]*"/g, '$1');
                    if (path === NUNIT) text = text.replace('<PackageReference Include="Microsoft.NET.Test.Sdk"', '<PackageReference Include="Microsoft.NET.Test.Sdk" VersionOverride="17.14.0"');
                    if (text !== read(ctx, path)) await writeWhenFree(ctx, path, text);
                }
                ctx.state.restore = await restore(ctx);
                // the start of 4.14's GIF: the tree collapsed, no panel, no notification
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                // the C# extension warns while it reloads the edited projects: do not disturb (the confirmation is a dialog in the window)
                if (!await doNotDisturb(ctx)) await ctx.L.runCommand(ctx.win, 'Notifications: Toggle Do Not Disturb Mode');
                if (!await ctx.waitFor(() => doNotDisturb(ctx), 10, 200)) ctx.note('Do Not Disturb did not show in the status bar');
                await ctx.win.mouse.move(1000, 600);
            },
            expect: [{
                id: '4.13/restored',
                check: async ctx => ({ ok: ctx.state.restore?.code === 0 && /VersionOverride="17\.14\.0"/.test(read(ctx, NUNIT)), detail: ctx.state.restore?.out?.slice(-800) }),
            }],
        },
        {
            id: '4.14', title: 'The override and the global package in the tree and the manager; Set for This Project Only; Consolidate', budget: 600,
            tour: {
                do: 'Expand **tests** > **Shop.Core.NUnitTests** > **Dependencies** > **Packages**; open the solution\'s NuGet manager, filter **Test.Sdk**, select it; tick **Shop.Core.XUnit2Tests**, pick the newest version, **Set for This Project Only**; **Consolidate**, **Select all**, **Consolidate**, confirm.',
                expect: 'The tree shows Microsoft.NET.Test.Sdk (17.14.0, override) and the global package; the details name Directory.Packages.props and show v17.14.1 and v17.14.0 (override); Shop.Core.XUnit2Tests.csproj gets a VersionOverride; after Consolidate no package needs consolidation.',
                doc: 'docs/nuget.md#central-package-management',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.hold(1);
                await expandUnder(ctx, tree, ['Contoso', 'tests', 'Shop.Core.NUnitTests', 'Dependencies', 'Packages']);
                ctx.state.packages = await rowsUnder(tree, 'Packages');
                await ctx.hold(2);
                await ctx.L.runCommand(ctx.win, '.NET: Open NuGet Package Manager for Solution');
                const manager = ctx.state.manager = await nugetManager(ctx);
                if (!manager) throw new Error('the NuGet manager did not open');
                await ctx.waitFor(async () => /Top-level packages \(\d+\)/.test(await body(manager)) && !/Loading installed/.test(await body(manager))
                    && await manager.getByPlaceholder('Initializing...').count() === 0, 180);
                await manager.getByPlaceholder('Filter installed packages...').click();
                await manager.getByPlaceholder('Filter installed packages...').pressSequentially('Test.Sdk', { delay: 30 });
                await packageRow(manager, 'Microsoft.NET.Test.Sdk').click();
                await manager.getByText('Version:', { exact: true }).waitFor({ timeout: 60000 });
                await ctx.waitFor(async () => /\(override\)/.test(await body(manager)), 60);
                ctx.state.details = await body(manager);
                await ctx.hold(2);
                // Shop.Core.XUnit2Tests ticked, the newest version, Set for This Project Only: a VersionOverride in that project, no question
                // (vscrui's checkbox: a label drawn over a hidden input)
                const row = manager.locator('div').filter({ has: manager.getByText('Shop.Core.XUnit2Tests', { exact: true }) }).filter({ has: manager.locator('label.checkbox') }).last();
                await row.locator('label.checkbox').first().click();
                await ctx.waitFor(() => row.getByRole('checkbox').first().isChecked({ timeout: 1000 }), 10, 200);
                await versionDropdown(manager).locator('.vscrui-checkbox__trigger').click();
                const newest = versionDropdown(manager).locator('.vscrui-checkbox__listbox__item').first();
                await newest.waitFor({ timeout: 15000 });
                ctx.state.newest = (await newest.innerText()).trim();
                await newest.click();
                await manager.getByRole('button', { name: 'Set for This Project Only', exact: true }).click();
                ctx.state.override = (await ctx.file(XUNIT2, /Microsoft\.NET\.Test\.Sdk" VersionOverride="/, 120)).text;
                ctx.state.centralThen = read(ctx, 'Directory.Packages.props');
                await ctx.win.mouse.move(760, 750);
                // the restore after the edit: until the manager has the new version
                await ctx.waitFor(async () => !/Loading/.test(await body(manager)), 120);
                await ctx.hold(1);
                if (!await openTab(ctx, manager, 'Consolidate', /Consolidate \(\d+\)/)) throw new Error(`Consolidate did not load: ${(await body(manager)).slice(0, 300)}`);
                ctx.state.toConsolidate = await listedIds(manager);
                await manager.getByText('Select all', { exact: true }).click();
                await manager.getByRole('button', { name: /^Consolidate \(\d+\)$/ }).click();
                const confirm = await ctx.L.modal(ctx.win, 30);
                ctx.state.confirm = confirm?.text ?? '';
                await ctx.hold(2);
                await confirm.press('Consolidate');
                await ctx.waitFor(async () => /No packages need consolidation/.test(await body(manager)), 300);
                // The consolidation edits the project files: the manager reads them again and the open tab asks for its list once more
                // (#216), "Loading consolidation data..." for a while (Windows CI 51841314562: the pose came during it). Until the empty
                // list has stayed for 5 s in a row
                let quiet = 0;
                await ctx.waitFor(async () => {
                    quiet = await manager.getByText('No packages need consolidation').first().isVisible().catch(() => false) ? quiet + 1 : 0;
                    return quiet >= 5;
                }, 180, 1000);
                await ctx.win.mouse.move(1000, 700);
                await ctx.hold(1.5);
            },
            expect: [
                {
                    id: '4.14/tree-override-and-global',
                    check: async ctx => {
                        const packages = ctx.state.packages ?? [];
                        return { ok: packages.some(p => /^Microsoft\.NET\.Test\.Sdk \(17\.14\.0, override\)/.test(p)) && packages.some(p => /^Microsoft\.SourceLink\.GitHub/.test(p)), detail: json(packages) };
                    },
                },
                {
                    id: '4.14/details-central-and-override',
                    check: async ctx => {
                        const text = ctx.state.details ?? '';
                        return { ok: /Directory\.Packages\.props/.test(text) && /v17\.14\.1/.test(text) && /v17\.14\.0 \(override\)/.test(text), detail: text.slice(-1200) };
                    },
                },
                {
                    id: '4.14/set-for-this-project-only',
                    check: async ctx => {
                        // (as written then: Consolidate afterwards takes the override out again)
                        const text = ctx.state.override ?? '';
                        const ok = text.includes(`Include="Microsoft.NET.Test.Sdk" VersionOverride="${ctx.state.newest}"`);
                        return { ok: ok && /Include="Microsoft\.NET\.Test\.Sdk" Version="17\.14\.1"/.test(ctx.state.centralThen ?? ''), detail: `${ctx.state.newest}: ${text}` };
                    },
                },
                {
                    id: '4.14/consolidated',
                    check: async ctx => {
                        const text = await body(ctx.state.manager);
                        return { ok: (ctx.state.toConsolidate ?? []).includes('Microsoft.NET.Test.Sdk') && /Microsoft\.NET\.Test\.Sdk/.test(ctx.state.confirm) && /No packages need consolidation/.test(text), detail: `${json(ctx.state.toConsolidate)} | ${ctx.state.confirm}` };
                    },
                },
            ],
            capture: {
                file: 'docs/images/central-packages.gif', panel: 'closed',
                shows: async ctx => [{ name: 'the Consolidate tab', locator: ctx.state.manager.getByText('No packages need consolidation') }],
            },
        },
        {
            id: '4.15', title: 'Clean-up: notifications on again; the project files as in the sample, no Directory.Packages.props, restored', budget: 420, cleanup: '4.13',
            tour: { do: '(the sample as it was: Do Not Disturb off, Central Package Management undone, `dotnet restore`)', expect: 'The project files are as in the sample; the solution restores.' },
            run: async ctx => {
                await fresh(ctx);
                // (also after a reset: Do Not Disturb is kept in the window's storage, not in the workspace)
                if (await doNotDisturb(ctx)) await ctx.L.runCommand(ctx.win, 'Notifications: Toggle Do Not Disturb Mode');
                await ctx.waitFor(async () => !await doNotDisturb(ctx), 10, 200);
                await sampleAgain(ctx);
                ctx.state.restore = await restore(ctx);
            },
            expect: [{
                id: '4.15/sample-again',
                check: async ctx => ({ ok: isSample(ctx) && ctx.state.restore?.code === 0 && !await doNotDisturb(ctx), detail: ctx.state.restore?.out?.slice(-800) }),
            }],
        },
        {
            id: '4.19', title: 'A folder of packages: three Contoso packages packed into packages/, a nuget.config naming it, the Sources tab on', budget: 420,
            tour: {
                do: 'Pack Contoso.Pricing (2.0.0, 2.1.0), Contoso.Telemetry and Contoso.Testing.Fakes into **packages/**; add a **nuget.config** with nuget.org and **Contoso Packages** (`packages`); set `shinobi.nuget.packageSources` in the workspace settings.',
                expect: 'packages/ holds four .nupkg files; Contoso Packages is a source of the solution.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                await fresh(ctx);
                ctx.state.settings = existsSync(ctx.at(SETTINGS)) ? readFileSync(ctx.at(SETTINGS), 'utf8') : undefined;
                ctx.state.packed = [];
                for (const pkg of LOCAL_PACKAGES) {
                    const dir = ctx.at('..', 'contoso-packages-src', pkg.id);
                    mkdirSync(dir, { recursive: true });
                    writeFileSync(join(dir, `${pkg.id}.csproj`), packageProject(pkg));
                    writeFileSync(join(dir, 'README.md'), `# ${pkg.id}\n\n${pkg.description}\n\n## Usage\n\n\`\`\`csharp\nservices.Add${pkg.id.replace(/^Contoso\./, '').replace(/\./g, '')}();\n\`\`\`\n`);
                    writeFileSync(join(dir, 'Marker.cs'), `namespace ${pkg.id}; public static class Marker { }\n`);
                    copyFileSync(join(ctx.L.repo, 'src/test/e2e/chain/fixtures/contoso-packages', `${pkg.id}.png`), join(dir, 'icon.png'));
                    for (const version of pkg.versions) {
                        const packed = await runIn(ctx, 'dotnet', ['pack', join(dir, `${pkg.id}.csproj`), '-c', 'Release', '-nologo', '-v', 'q', `-p:Version=${version}`, '-o', ctx.at('packages')], { seconds: 240 });
                        ctx.state.packed.push(`${pkg.id} ${version}: ${packed.code}`);
                    }
                }
                writeFileSync(ctx.at('nuget.config'), LOCAL_NUGET_CONFIG);
                const settings = ctx.state.settings ? JSON.parse(ctx.state.settings) : {};
                mkdirSync(ctx.at('.vscode'), { recursive: true });
                writeFileSync(ctx.at(SETTINGS), `${JSON.stringify({ ...settings, 'shinobi.nuget.packageSources': true }, null, 2)}\n`);
            },
            expect: [{
                id: '4.19/packed',
                check: async ctx => {
                    const files = existsSync(ctx.at('packages')) ? readdirSync(ctx.at('packages')).filter(name => name.endsWith('.nupkg')).sort() : [];
                    return { ok: json(files) === json(['Contoso.Pricing.2.0.0.nupkg', 'Contoso.Pricing.2.1.0.nupkg', 'Contoso.Telemetry.1.4.2.nupkg', 'Contoso.Testing.Fakes.1.0.0.nupkg']), detail: `${json(files)} ${json(ctx.state.packed)}` };
                },
            }],
        },
        {
            id: '4.20', title: "Shop.Web's manager on Browse with the folder as the source: the three packages with their icons, Contoso.Pricing's details", budget: 240,
            tour: {
                do: 'Right-click **Shop.Web** > **Manage NuGet Packages...**; **Browse**; **Package source** > **Contoso Packages**; search **Contoso**; click **Contoso.Pricing**.',
                expect: 'Contoso.Pricing, Contoso.Telemetry and Contoso.Testing.Fakes with the icons from their packages; the details of Contoso.Pricing (2.1.0, its description and README).',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Manage NuGet Packages...']);
                const manager = ctx.state.manager = await nugetManager(ctx);
                if (!manager) throw new Error('the NuGet manager did not open');
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await openTab(ctx, manager, 'Browse', /Browse/);
                await manager.getByLabel('Package source', { exact: true }).click();
                await manager.getByRole('option', { name: 'Contoso Packages', exact: true }).click();
                const search = manager.getByPlaceholder('Search for packages...');
                await search.click();
                await search.pressSequentially('Contoso', { delay: 30 });
                await search.press('Enter');
                await ctx.waitFor(async () => { const ids = await listedIds(manager); return ['Contoso.Pricing', 'Contoso.Telemetry', 'Contoso.Testing.Fakes'].every(id => ids.includes(id)); }, 60);
                await packageRow(manager, 'Contoso.Pricing').click();
                await ctx.waitFor(async () => /Price rules, bulk discounts/.test(await body(manager)) && await manager.getByText('Version:', { exact: true }).count() > 0, 60);
                // the icons from the packages (an image each, loaded)
                await ctx.waitFor(() => manager.locator('[role="option"] img').evaluateAll(images => images.length >= 3 && images.every(i => i.complete && i.naturalWidth > 0)).catch(() => false), 30);
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [
                {
                    id: '4.20/folder-packages',
                    check: async ctx => {
                        const ids = await listedIds(ctx.state.manager);
                        return { ok: json([...ids].sort()) === json(['Contoso.Pricing', 'Contoso.Telemetry', 'Contoso.Testing.Fakes']), detail: json(ids) };
                    },
                },
                {
                    id: '4.20/icons',
                    check: async ctx => {
                        const icons = await ctx.state.manager.locator('[role="option"] img').evaluateAll(images => images.map(i => `${i.complete && i.naturalWidth > 0}`)).catch(() => []);
                        return { ok: icons.length === 3 && icons.every(i => i === 'true'), detail: json(icons) };
                    },
                },
                { id: '4.20/details', check: async ctx => { const text = await body(ctx.state.manager); return { ok: /Price rules, bulk discounts/.test(text) && /2\.1\.0/.test(text), detail: text.slice(0, 600) }; } },
            ],
            capture: {
                file: 'docs/images/nuget-local-folder.png', panel: 'closed',
                shows: async ctx => [{ name: 'Contoso.Pricing', locator: packageRow(ctx.state.manager, 'Contoso.Pricing') }],
            },
        },
        {
            id: '4.21', title: 'The Sources tab: nuget.org and Contoso Packages with the nuget.config that defines them; Add with Browse... for a folder', budget: 120,
            tour: {
                do: 'Click the **Sources** tab.',
                expect: 'nuget.org and Contoso Packages (a folder), each with the nuget.config that defines it and Remove; below, Add a package source with Name, the address, Browse..., where to save it and Add.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const manager = ctx.state.manager ?? await nugetManager(ctx);
                await manager.getByRole('tab', { name: 'Sources', exact: true }).click();
                await ctx.waitFor(async () => /Contoso Packages[\s\S]*nuget\.config/.test(await body(manager)), 30);
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [{
                id: '4.21/sources',
                check: async ctx => {
                    const manager = ctx.state.manager;
                    const text = await body(manager);
                    const rows = await manager.locator('tr').filter({ hasText: /nuget\.org|Contoso Packages/ }).count();
                    return { ok: rows >= 2 && /nuget\.config/.test(text) && await manager.getByRole('button', { name: 'Browse...' }).count() > 0, detail: text.slice(0, 600) };
                },
            }],
            capture: {
                file: 'docs/images/nuget-sources.png', box: { x: 0, y: 0, width: 1600, height: 340 }, panel: 'closed',
                shows: async ctx => [{ name: 'Contoso Packages', locator: ctx.state.manager.locator('tr').filter({ hasText: 'Contoso Packages' }).first() }],
                // the folder's path has the work folder's random name
                volatile: async ctx => [ctx.state.manager.locator('tr').filter({ hasText: 'Contoso Packages' }).locator('td').nth(2)],
            },
        },
        {
            id: '4.22', title: 'Clean-up: no packages folder, nuget.config or Sources setting; restored', budget: 420, cleanup: '4.19',
            tour: { do: '(the sample as it was: packages/, nuget.config and the setting gone, `dotnet restore`)', expect: 'The solution restores from nuget.org.' },
            run: async ctx => {
                await fresh(ctx);
                await removeWhenFree(ctx, ctx.at('packages'));
                await removeWhenFree(ctx, ctx.at('nuget.config'));
                await removeWhenFree(ctx, ctx.at('..', 'contoso-packages-src'));
                if (ctx.state.settings === undefined) await removeWhenFree(ctx, ctx.at(SETTINGS));
                else await writeWhenFree(ctx, SETTINGS, ctx.state.settings);
                ctx.state.restore = await restore(ctx);
            },
            expect: [{
                id: '4.22/sample-again',
                check: async ctx => ({
                    ok: !existsSync(ctx.at('packages')) && !existsSync(ctx.at('nuget.config')) && ctx.state.restore?.code === 0,
                    detail: `packages/ ${existsSync(ctx.at('packages'))}, nuget.config ${existsSync(ctx.at('nuget.config'))}, restore exit ${ctx.state.restore?.code}: ${ctx.state.restore?.out?.slice(-800)}`,
                }),
            }],
        },
        {
            // the tour video's install (tour-video.mjs); no image
            id: '4.62', title: "Shop.Web's manager > Browse: Humanizer.Core found on nuget.org and installed; Shop.Web.csproj references it", budget: 300,
            tour: {
                do: 'Right-click **Shop.Web** > **Manage NuGet Packages...**; **Browse**, search **Humanizer.Core**, select it, click **Install**.',
                expect: 'Humanizer.Core is listed with its details; after Install, Shop.Web.csproj has `<PackageReference Include="Humanizer.Core" Version="...">` and the manager offers Uninstall.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Manage NuGet Packages...']);
                const manager = ctx.state.manager = await nugetManager(ctx);
                if (!manager) throw new Error('the NuGet manager did not open');
                await ctx.waitFor(async () => /Top-level packages \(2\)/.test(await body(manager)), 120);
                await ctx.hold(1);
                await manager.getByRole('tab', { name: 'Browse', exact: true }).click();
                const search = manager.getByPlaceholder('Search for packages...');
                await search.click();
                await search.pressSequentially('Humanizer.Core', { delay: 40 });
                await search.press('Enter');
                const row = packageRow(manager, 'Humanizer.Core');
                await row.waitFor({ timeout: 60000 });
                await row.click();
                await manager.getByText('Version:', { exact: true }).waitFor({ timeout: 30000 });
                await ctx.hold(1.5);
                const install = manager.getByRole('button', { name: 'Install', exact: true });
                if (!await ctx.waitFor(() => install.isEnabled({ timeout: 1000 }), 15, 200)) throw new Error('Install is not enabled');
                await install.click();
                ctx.state.installed = await ctx.file('src/Shop.Web/Shop.Web.csproj', text => /<PackageReference Include="Humanizer\.Core" Version="[^"]+"/.test(text), 180);
                await ctx.waitFor(() => manager.getByRole('button', { name: 'Uninstall', exact: true }).isEnabled({ timeout: 1000 }), 60, 300);
                await ctx.win.mouse.move(1000, 990);
                await ctx.hold(2);
            },
            expect: [
                { id: '4.62/reference-written', check: async ctx => ({ ok: !!ctx.state.installed?.ok, detail: ctx.state.installed?.text?.slice(0, 800) }) },
                {
                    id: '4.62/uninstall-offered',
                    check: async ctx => {
                        const enabled = await ctx.state.manager.getByRole('button', { name: 'Uninstall', exact: true }).isEnabled().catch(() => false);
                        return { ok: enabled, detail: (await body(ctx.state.manager)).slice(0, 400) };
                    },
                },
            ],
        },
        {
            id: '4.63', title: 'Clean-up: Shop.Web.csproj as in the sample again, restored', budget: 420, cleanup: '4.62',
            tour: { do: '(the editors closed; Shop.Web.csproj as in the sample; `dotnet restore`)', expect: 'The solution restores from nuget.org.' },
            run: async ctx => {
                await fresh(ctx);
                ctx.state.manager = undefined;
                sampleAgain(ctx);
                ctx.state.restore = await restore(ctx);
            },
            expect: [{ id: '4.63/sample-again', check: async ctx => ({ ok: isSample(ctx) && ctx.state.restore?.code === 0, detail: ctx.state.restore?.out?.slice(-800) }) }],
        },
    ],
};
