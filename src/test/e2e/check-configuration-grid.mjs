// manual-testing.md, "Configuration Manager", on a `.sln` and a `.slnx`: Copy settings from, the last configuration cannot be removed, the grid's Configuration
// decides which configuration a project builds in under `dotnet build` of the solution, a renamed configuration leaves the projects building in their own Release,
// and the active solution configuration chosen in the tab is what Ctrl+Shift+B builds. check-configuration-manager.mjs covers the rest on the .slnx.
// The grid's Platform column on `src/__fixtures__/configurations` (Any CPU and x64): App set to x64 under Debug|Any CPU builds into App/bin/x64/Debug.
// A project's own platforms (#143) on a `.sln` and a `.slnx`: App's Platform dropdown > <New...> adds x64 with "Create new solution platforms": the .csproj
// gets <Platforms>AnyCPU;x64</Platforms>, the solution maps App to x64 under Debug|x64, and `dotnet build` of the solution in Debug|x64 builds App as x64
// (bin/x64/Debug, a 64-bit PE); <Edit...> renames it to ARM64 and removes it (the last one cannot be removed), in the .csproj and the solution file.
// Not covered: F5 and Pack using the mapped configuration.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, prepareFixture, launch, openSolutionExplorer, findFrame, sh, writeSln, part, check, waitForFileContent, runCommand, repo, appFramework } from './lib.mjs';
import { checkEventually } from './expect.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

for (const kind of ['slnx', 'sln']) await part(`[${kind}] configurations`, async () => {
    const ws = prepareWorkspace({});
    const solution = `Contoso.${kind}`;
    if (kind === 'sln') {
        rmSync(join(ws.folder, 'Contoso.slnx'));
        writeSln(ws, 'Contoso.sln', { '': ['src/Shop.Core/Shop.Core.csproj', 'src/Shop.Web/Shop.Web.csproj'] });
    }
    const text = () => readFileSync(join(ws.folder, solution), 'utf8');
    const built = (project, configuration) => existsSync(join(ws.folder, 'src', project, 'bin', configuration));
    const clean = () => { for (const p of ['Shop.Core', 'Shop.Web']) for (const d of ['bin', 'obj']) rmSync(join(ws.folder, 'src', p, d), { recursive: true, force: true }); };
    const { app, win } = await launch(ws);
    try {
        await openSolutionExplorer(win);
        // runCommand waits until the palette has the command focused (a fixed pause before Enter missed it now and then)
        await runCommand(win, '.NET: Configuration Manager...');
        let cm;
        for (let i = 0; i < 40 && !cm; i++) {
            for (const f of win.frames()) if (await f.getByRole('heading', { name: 'Configuration Manager' }).count().catch(() => 0)) cm = f;
            if (!cm) await win.waitForTimeout(500); // deliberate: the pause of the polling loop above (until the tab's frame is there)
        }
        check(`[${kind}] the tab opens`, !!cm);
        if (!cm) return;
        const settle = () => win.waitForTimeout(1800);
        const pick = async (label, option) => { await cm.getByLabel(label, { exact: true }).click(); await cm.getByRole('option', { name: option, exact: true }).click(); await settle(); };

        // The grid's Configuration against dotnet build
        await pick('Shop.Core configuration', 'Release');
        clean();
        await sh(ws, `dotnet build ${solution} -c Debug -nologo`);
        check(`[${kind}] Shop.Core, set to Release in the grid, builds in Release under Debug`, built('Shop.Core', 'Release') && !built('Shop.Core', 'Debug') && built('Shop.Web', 'Debug'), `Core Release ${built('Shop.Core', 'Release')} Debug ${built('Shop.Core', 'Debug')}; Web Debug ${built('Shop.Web', 'Debug')}`);
        await pick('Shop.Core configuration', 'Debug');

        // Add Staging copying Release, rename it: the projects keep building in Release (without "Create new project configurations", which would give them a Staging)
        await cm.getByRole('button', { name: 'Edit Configurations...' }).click();
        await cm.getByLabel('Create new project configurations').uncheck();
        await cm.getByLabel('New configuration name').fill('Staging');
        await cm.getByLabel('Copy settings from', { exact: true }).click();
        await cm.getByRole('option', { name: 'Release', exact: true }).click();
        await cm.getByRole('button', { name: 'Add', exact: true }).click();
        await settle();
        await cm.getByLabel('Rename Staging').click();
        await cm.getByLabel('New name for Staging').fill('Qa');
        await cm.getByLabel('New name for Staging').press('Enter');
        await checkEventually(`[${kind}] the renamed configuration is Qa`, () => cm.getByLabel('Rename Qa').count(), n => n === 1, { detail: () => text().slice(-500) });
        await settle(); // the file written before dotnet build reads it
        clean();
        const qaBuild = await sh(ws, `dotnet build ${solution} -c Qa -nologo`);
        check(`[${kind}] dotnet build -c Qa builds the projects in their own Release (copied from Release)`, built('Shop.Core', 'Release') && built('Shop.Web', 'Release') && !built('Shop.Core', 'Qa'), `Core Release ${built('Shop.Core', 'Release')} Qa ${built('Shop.Core', 'Qa')}; Web Release ${built('Shop.Web', 'Release')}\n${qaBuild.slice(-700)}\n${text().slice(0, 1500)}`);

        // The active configuration chosen in the tab is what Ctrl+Shift+B builds
        await pick('Active solution configuration', 'Release');
        clean();
        await win.keyboard.press('Control+Shift+b');
        for (let i = 0; i < 90 && !built('Shop.Web', 'Release'); i++) await win.waitForTimeout(2000);
        check(`[${kind}] Ctrl+Shift+B builds the active configuration (Release)`, built('Shop.Web', 'Release') && !built('Shop.Web', 'Debug'), `Web Release ${built('Shop.Web', 'Release')} Debug ${built('Shop.Web', 'Debug')}`);
        await pick('Active solution configuration', 'Debug');

        // Remove until one is left: the last cannot be removed
        for (const name of ['Qa', 'Release']) { await cm.getByLabel(`Remove ${name}`).click(); await win.waitForTimeout(800); for (const label of ['Remove', 'Delete', 'Yes']) { const b = win.getByRole('button', { name: label, exact: true }); if (await b.count()) { await b.first().click(); break; } } await settle(); }
        check(`[${kind}] with Debug the only one, its Remove button is disabled`, await cm.getByLabel('Remove Debug').isDisabled(), String(await cm.locator('.names').first().innerText().catch(() => '')));
        check(`[${kind}] the file lists no Release or Qa configuration any more`, !/\|(Release|Qa)\b|"(Release|Qa)"/.test(text()), text().slice(-600));
    } finally { await app.close(); }
});

// The Platform column against `dotnet build`: the fixture's solution has Any CPU and x64; App (its project file says it builds for both) is set to x64
// under Debug|Any CPU in the grid, and `dotnet build` of the solution in Debug|Any CPU writes App/bin/x64/Debug
await part('platform column', async () => {
    const project = platforms => `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n${platforms ? `    <Platforms>${platforms}</Platforms>\n` : ''}  </PropertyGroup>\n</Project>\n`;
    const ws = prepareFixture('configurations', {}, { 'src/App/App.csproj': project('AnyCPU;x64'), 'src/App/App.cs': 'namespace App;\n\npublic class Thing { }\n', 'src/Lib/Lib.csproj': project() });
    // One solution in the folder (the .sln twin would make the extension ask which one)
    rmSync(join(ws.folder, 'Sample.sln'));
    const { app, win } = await launch(ws);
    try {
        await openSolutionExplorer(win);
        await runCommand(win, '.NET: Configuration Manager...');
        const cm = await findFrame(win, /Configuration Manager[\s\S]*App/, 40);
        check('[platform] the tab opens on the fixture', !!cm);
        if (!cm) return;
        await checkEventually('[platform] the active solution platform is Any CPU', () => cm.getByLabel('Active solution platform', { exact: true }).innerText({ timeout: 1000 }), text => /Any CPU/.test(text));
        await checkEventually('[platform] App builds for Any CPU before', () => cm.getByLabel('App platform', { exact: true }).innerText({ timeout: 1000 }), text => /Any ?CPU/.test(text));
        await cm.getByLabel('App platform', { exact: true }).click();
        await cm.getByRole('option', { name: 'x64', exact: true }).click();
        const slnx = await waitForFileContent(join(ws.folder, 'Sample.slnx'), /Project Path="src\/App\/App\.csproj"[^>]*>[\s\S]*?<Platform[^>]*Project="x64"/, { seconds: 10 });
        check('[platform] the solution maps App to x64 under Debug|Any CPU', slnx.ok, slnx.text);
        const output = await sh(ws, 'dotnet build Sample.slnx -c Debug -p:Platform="Any CPU" -nologo');
        const x64 = join(ws.folder, `src/App/bin/x64/Debug/${tfm}/App.dll`);
        check('[platform] dotnet build of the solution writes App/bin/x64/Debug', existsSync(x64), output.slice(-800));
        check('[platform] and not App/bin/Debug (Any CPU)', !existsSync(join(ws.folder, 'src/App/bin/Debug')));
        check('[platform] Lib stays Any CPU (bin/Debug)', existsSync(join(ws.folder, `src/Lib/bin/Debug/${tfm}/Lib.dll`)), output.slice(-800));
    } finally { await app.close(); }
});

/** The machine field of a PE file's COFF header: 0x8664 x64, 0x14c x86 (also what an AnyCPU assembly says), 0xaa64 ARM64 */
const machineOf = file => { const bytes = readFileSync(file); return bytes.readUInt16LE(bytes.readUInt32LE(0x3c) + 4); };

// A project's own platforms (#143), the user's case: the solution has Any CPU and x64 made as a copy of it, so every project builds in Any CPU under x64.
// App's Platform dropdown > <New...> x64 with "Create new solution platforms", a build in Debug|x64, then <Edit...> Rename and Remove.
for (const kind of ['slnx', 'sln']) await part(`[${kind}] project platforms`, async () => {
    const project = `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n\n`
        + '  <PropertyGroup Condition="\'$(Configuration)|$(Platform)\'==\'Debug|AnyCPU\'">\n    <DefineConstants>$(DefineConstants);FROM_ANYCPU</DefineConstants>\n  </PropertyGroup>\n\n</Project>\n';
    const onAnyCpu = path => `  <Project Path="${path}">\n    <Platform Solution="*|x64" Project="Any CPU" />\n  </Project>\n`;
    const slnx = '<Solution>\n  <Configurations>\n    <BuildType Name="Debug" />\n    <BuildType Name="Release" />\n    <Platform Name="Any CPU" />\n    <Platform Name="x64" />\n  </Configurations>\n'
        + `${onAnyCpu('src/App/App.csproj')}${onAnyCpu('src/Lib/Lib.csproj')}</Solution>\n`;
    const ws = prepareFixture('configurations', {}, {
        'src/App/App.csproj': project, 'src/App/App.cs': 'namespace App;\n\npublic class Thing { }\n', 'src/Lib/Lib.csproj': project, 'Sample.slnx': slnx,
    });
    // One solution in the folder (two would make the extension ask which one)
    rmSync(join(ws.folder, kind === 'sln' ? 'Sample.slnx' : 'Sample.sln'));
    const solution = join(ws.folder, `Sample.${kind}`);
    const csproj = join(ws.folder, 'src/App/App.csproj');
    const text = () => readFileSync(solution, 'utf8');
    /** What the solution file says App builds in under Debug|x64 */
    const appUnderDebugX64 = () => {
        if (kind === 'sln') return /\{11111111-1111-1111-1111-111111111111\}\.Debug\|x64\.ActiveCfg = Debug\|([^\r\n]+)/.exec(text())?.[1]?.trim();
        const element = /<Project Path="src\/App\/App\.csproj"(\s*\/>|>[\s\S]*?<\/Project>)/.exec(text())?.[0] ?? '';
        // Without a rule a .slnx builds a .NET project in Any CPU on every solution platform
        return /<Platform Solution="(?:Debug|\*)\|(?:x64|\*)" Project="([^"]+)"/.exec(element)?.[1] ?? 'Any CPU';
    };
    const { app: vscode, win } = await launch(ws);
    try {
        await openSolutionExplorer(win);
        await runCommand(win, '.NET: Configuration Manager...');
        const cm = await findFrame(win, /Configuration Manager[\s\S]*App/, 40);
        check(`[${kind}] the tab opens on the fixture`, !!cm);
        if (!cm) return;
        await checkEventually(`[${kind}] App's platform is Any CPU under Debug|Any CPU`, () => cm.getByLabel('App platform', { exact: true }).innerText({ timeout: 1000 }), value => /Any CPU/.test(value));
        check(`[${kind}] the solution builds App as Any CPU under Debug|x64 before`, appUnderDebugX64() === 'Any CPU', text());

        // <New...>: x64, copied from Any CPU, with "Create new solution platforms"
        await cm.getByLabel('App platform', { exact: true }).click();
        await checkEventually(`[${kind}] the Platform dropdown ends with <New...> and <Edit...>`, () => cm.getByRole('option').allInnerTexts(), options => options.slice(-2).join() === '<New...>,<Edit...>');
        await cm.getByRole('option', { name: '<New...>', exact: true }).click();
        const dialog = cm.getByRole('dialog', { name: 'New Project Platform: App' });
        await checkEventually(`[${kind}] <New...> opens New Project Platform`, () => dialog.count(), n => n === 1);
        check(`[${kind}] it offers x64, copies from Any CPU and creates solution platforms`, /x64/.test(await dialog.getByLabel('New platform').innerText())
            && /Any CPU/.test(await dialog.getByLabel('Copy settings from').innerText()) && await dialog.getByLabel('Create new solution platforms').isChecked());
        await dialog.getByRole('button', { name: 'OK', exact: true }).click();
        const written = await waitForFileContent(csproj, /<Platforms>AnyCPU;x64<\/Platforms>/, { seconds: 15 });
        check(`[${kind}] the .csproj gets <Platforms>AnyCPU;x64</Platforms>`, written.ok, written.text);
        const copy = /  <PropertyGroup Condition="'\$\(Configuration\)\|\$\(Platform\)'=='Debug\|x64'">\n    <DefineConstants>\$\(DefineConstants\);FROM_ANYCPU<\/DefineConstants>\n  <\/PropertyGroup>\n/;
        check(`[${kind}] and a copy of the Debug|AnyCPU property group for Debug|x64, the rest of the file as it was`,
            copy.test(written.text) && written.text.replace('    <Platforms>AnyCPU;x64</Platforms>\n', '').replace(copy, '') === project, written.text);
        await checkEventually(`[${kind}] the solution builds App as x64 under Debug|x64`, appUnderDebugX64, value => value === 'x64', { detail: () => text() });
        check(`[${kind}] Lib's project file is unchanged`, readFileSync(join(ws.folder, 'src/Lib/Lib.csproj'), 'utf8') === project);

        // dotnet build of the solution in Debug|x64 builds App as x64
        const output = await sh(ws, `dotnet build Sample.${kind} -c Debug -p:Platform=x64 -nologo`);
        const dll = join(ws.folder, `src/App/bin/x64/Debug/${tfm}/App.dll`);
        check(`[${kind}] dotnet build in Debug|x64 writes App/bin/x64/Debug`, existsSync(dll), output.slice(-800));
        check(`[${kind}] as a 64-bit assembly (PlatformTarget x64)`, existsSync(dll) && machineOf(dll) === 0x8664, existsSync(dll) ? machineOf(dll).toString(16) : 'no dll');

        // <Edit...>: rename x64 to ARM64, then remove it
        await cm.getByLabel('App platform', { exact: true }).click();
        await checkEventually(`[${kind}] the dropdown now lists x64`, () => cm.getByRole('option').allInnerTexts(), options => options.includes('x64'));
        await cm.getByRole('option', { name: '<Edit...>', exact: true }).click();
        const edit = cm.getByRole('dialog', { name: 'Edit Project Platforms: App' });
        await checkEventually(`[${kind}] <Edit...> opens Edit Project Platforms`, () => edit.count(), n => n === 1);
        await edit.getByRole('button', { name: 'Rename x64' }).click();
        await edit.getByLabel('New name for x64').fill('ARM64');
        await edit.getByLabel('New name for x64').press('Enter');
        const renamed = await waitForFileContent(csproj, /<Platforms>AnyCPU;ARM64<\/Platforms>/, { seconds: 15 });
        check(`[${kind}] Rename writes <Platforms>AnyCPU;ARM64</Platforms> and renames the condition`, renamed.ok && /=='Debug\|ARM64'/.test(renamed.text) && !/x64/.test(renamed.text), renamed.text);
        await checkEventually(`[${kind}] the solution builds App as ARM64 under Debug|x64`, appUnderDebugX64, value => value === 'ARM64', { detail: () => text() });
        await checkEventually(`[${kind}] the dialog lists ARM64`, () => edit.getByRole('button', { name: 'Remove ARM64' }).count(), n => n === 1);
        await edit.getByRole('button', { name: 'Remove ARM64' }).click();
        const removed = await waitForFileContent(csproj, /<Platforms>AnyCPU<\/Platforms>/, { seconds: 15 });
        check(`[${kind}] Remove leaves <Platforms>AnyCPU</Platforms> and drops the ARM64 property group`, removed.ok && !/ARM64/.test(removed.text) && /FROM_ANYCPU/.test(removed.text), removed.text);
        await checkEventually(`[${kind}] the solution builds App as Any CPU under Debug|x64 again`, appUnderDebugX64, value => value === 'Any CPU', { detail: () => text() });
        await checkEventually(`[${kind}] the last platform cannot be removed`, () => edit.getByRole('button', { name: 'Remove Any CPU' }).isDisabled({ timeout: 1000 }), Boolean);
        await edit.getByRole('button', { name: 'Close', exact: true }).click();
        await checkEventually(`[${kind}] Close closes the dialog`, () => edit.count(), n => n === 0);
    } finally { await vscode.close(); }
});

// The 1.7 audit (#145, #146): the solution lists' Add with "Create new project configurations/platforms" (ticked, the default), a project
// whose <Platforms> is set under a condition (Lib: skipped, not a refusal of the whole platform), a renamed active configuration and
// platform that stay active, the refusals in the tab's message (a taken name, a character a project file cannot take; Dismiss), the
// project's <New...> configuration without "Create new solution configurations" (only the pair shown), its <Edit...> Rename and Remove,
// Escape and Cancel on the dialogs, and `dotnet build` of the solution in Debug|x64 and in the new configuration.
for (const kind of ['slnx', 'sln']) await part(`[${kind}] solution lists with project entries`, async () => {
    const app = `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n\n`
        + '  <PropertyGroup Condition="\'$(Configuration)|$(Platform)\'==\'Release|AnyCPU\'">\n    <DefineConstants>$(DefineConstants);FROM_RELEASE</DefineConstants>\n  </PropertyGroup>\n\n</Project>\n';
    const lib = `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n`
        + '  <PropertyGroup Condition="\'$(OS)\'==\'Windows_NT\'">\n    <Platforms>AnyCPU;x86</Platforms>\n  </PropertyGroup>\n</Project>\n';
    // The fixture's .sln without its x64 lines: Debug and Release, Any CPU only
    const sln = readFileSync(join(repo, 'src/__fixtures__/configurations/Sample.sln'), 'utf8').split('\n').filter(line => !/x64/.test(line)).join('\n');
    const slnx = '<Solution>\n  <Project Path="src/App/App.csproj" />\n  <Project Path="src/Lib/Lib.csproj" />\n</Solution>\n';
    const ws = prepareFixture('configurations', {}, {
        'src/App/App.csproj': app, 'src/App/App.cs': 'namespace App;\n\npublic class Thing { }\n', 'src/Lib/Lib.csproj': lib, 'Sample.sln': sln, 'Sample.slnx': slnx,
    });
    rmSync(join(ws.folder, kind === 'sln' ? 'Sample.slnx' : 'Sample.sln'));
    const solution = join(ws.folder, `Sample.${kind}`);
    const appFile = join(ws.folder, 'src/App/App.csproj');
    const libFile = join(ws.folder, 'src/Lib/Lib.csproj');
    const text = () => readFileSync(solution, 'utf8');
    const { app: vscode, win } = await launch(ws);
    try {
        await openSolutionExplorer(win);
        await runCommand(win, '.NET: Configuration Manager...');
        const cm = await findFrame(win, /Configuration Manager[\s\S]*Lib/, 40);
        check(`[${kind}] the tab opens on the fixture`, !!cm);
        if (!cm) return;
        const alert = cm.locator('[role=alert]');
        const alertText = () => alert.innerText({ timeout: 1000 }).catch(() => '');
        const activeConfiguration = () => cm.getByLabel('Active solution configuration', { exact: true }).innerText({ timeout: 1000 }).catch(() => '');
        const activePlatform = () => cm.getByLabel('Active solution platform', { exact: true }).innerText({ timeout: 1000 }).catch(() => '');
        const shown = label => cm.getByLabel(label, { exact: true }).innerText({ timeout: 1000 }).catch(() => '');
        const choose = async (label, option) => { await cm.getByLabel(label, { exact: true }).click(); await cm.getByRole('option', { name: option, exact: true }).click(); };

        // Add x64 with "Create new project platforms" (the default): App gets it, Lib (its <Platforms> under a condition) is left as it is (#146)
        await cm.getByRole('button', { name: 'Edit Platforms...' }).click();
        check(`[${kind}] "Create new project platforms" is ticked by default`, await cm.getByLabel('Create new project platforms').isChecked());
        await cm.getByLabel('New platform name').fill('x64');
        await cm.getByRole('button', { name: 'Add', exact: true }).click();
        const appX64 = await waitForFileContent(appFile, /<Platforms>AnyCPU;x64<\/Platforms>/, { seconds: 15 });
        check(`[${kind}] App's project file gets <Platforms>AnyCPU;x64</Platforms> (#146: Lib's conditional list refused the whole platform)`, appX64.ok, `${appX64.text}\n${await alertText()}`);
        check(`[${kind}] Lib's project file is unchanged`, readFileSync(libFile, 'utf8') === lib);
        check(`[${kind}] no error message`, await alert.count() === 0, await alertText());
        const appOnX64 = kind === 'sln' ? /\{11111111-1111-1111-1111-111111111111\}\.Debug\|x64\.ActiveCfg = Debug\|x64/ : /<Project Path="src\/App\/App\.csproj">[\s\S]*?<Platform Solution="Debug\|x64" Project="x64" \/>/;
        const libOnAny = kind === 'sln' ? /\{22222222-2222-2222-2222-222222222222\}\.Debug\|x64\.ActiveCfg = Debug\|Any CPU/ : /<Project Path="src\/Lib\/Lib\.csproj" \/>/;
        await checkEventually(`[${kind}] the solution builds App as x64 and Lib as Any CPU under Debug|x64`, text, value => appOnX64.test(value) && libOnAny.test(value), { detail: value => value.slice(-1500) });
        const x64Build = await sh(ws, `dotnet build Sample.${kind} -c Debug -p:Platform=x64 -nologo`);
        const dll = join(ws.folder, `src/App/bin/x64/Debug/${tfm}/App.dll`);
        check(`[${kind}] dotnet build in Debug|x64 builds App as a 64-bit assembly in bin/x64/Debug, Lib in bin/Debug`,
            existsSync(dll) && machineOf(dll) === 0x8664 && existsSync(join(ws.folder, `src/Lib/bin/Debug/${tfm}/Lib.dll`)), x64Build.slice(-800));

        // The active platform renamed: it stays active under its new name (#145)
        await choose('Active solution platform', 'x64');
        await checkEventually(`[${kind}] x64 is the active platform`, activePlatform, value => value.includes('x64'));
        await cm.getByLabel('Rename x64').click();
        await cm.getByLabel('New name for x64').fill('Win64');
        await cm.getByLabel('New name for x64').press('Enter');
        await checkEventually(`[${kind}] the renamed active platform stays active: Win64 (#145: Any CPU)`, activePlatform, value => value.includes('Win64'), { timeout: 10000 });
        await choose('Active solution platform', 'Any CPU');
        // The tab draws again when the solution changed; a name typed before that is gone and Add then adds nothing (2 of 3 runs, 2026-12-24)
        await checkEventually(`[${kind}] (Any CPU is the active platform again)`, activePlatform, value => value.includes('Any CPU'), { timeout: 10000 });
        await cm.getByRole('button', { name: 'Edit Platforms...' }).click();

        // Refusals, then Staging copied from Release with "Create new project configurations"
        await cm.getByRole('button', { name: 'Edit Configurations...' }).click();
        await cm.getByLabel('New configuration name').fill('release');
        await checkEventually(`[${kind}] (the name is typed)`, () => cm.getByLabel('New configuration name').inputValue({ timeout: 1000 }).catch(() => ''), value => value === 'release');
        await cm.getByRole('button', { name: 'Add', exact: true }).click();
        await checkEventually(`[${kind}] a taken name (any case) is refused in the tab's message`, alertText, value => value.includes('The configuration "release" already exists'));
        await cm.getByLabel('New configuration name').fill('A;B');
        await cm.getByRole('button', { name: 'Add', exact: true }).click();
        await checkEventually(`[${kind}] a name a project file cannot take is refused`, alertText, value => value.includes('"A;B" is an invalid name'));
        check(`[${kind}] and nothing is written`, !/A;B|"release"|\|release/.test(text()) && !/A;B/.test(readFileSync(appFile, 'utf8')), text().slice(0, 600));
        await alert.getByRole('button', { name: 'Dismiss' }).click();
        await checkEventually(`[${kind}] Dismiss closes the message`, () => alert.count(), n => n === 0);
        await cm.getByLabel('New configuration name').fill('Staging');
        await choose('Copy settings from', 'Release');
        await cm.getByRole('button', { name: 'Add', exact: true }).click();
        const staging = await waitForFileContent(appFile, /<Configurations>Debug;Release;Staging<\/Configurations>[\s\S]*=='Staging\|AnyCPU'">\s*<DefineConstants>\$\(DefineConstants\);FROM_RELEASE/, { seconds: 15 });
        check(`[${kind}] App gets <Configurations>Debug;Release;Staging</Configurations> and a copy of the Release|AnyCPU group`, staging.ok, staging.text);
        const libStaging = await waitForFileContent(libFile, /<Configurations>Debug;Release;Staging<\/Configurations>/, { seconds: 15 });
        check(`[${kind}] Lib (its configurations not under a condition) gets Staging too`, libStaging.ok, libStaging.text);
        const stagingBuild = await sh(ws, `dotnet build Sample.${kind} -c Staging -nologo`);
        check(`[${kind}] dotnet build -c Staging builds the projects in their Staging`, existsSync(join(ws.folder, 'src/App/bin/Staging')) && existsSync(join(ws.folder, 'src/Lib/bin/Staging')), stagingBuild.slice(-800));

        // The active configuration renamed: it stays active (#145)
        await choose('Active solution configuration', 'Staging');
        await checkEventually(`[${kind}] Staging is active`, activeConfiguration, value => value.includes('Staging'));
        await cm.getByLabel('Rename Staging').click();
        await cm.getByLabel('New name for Staging').fill('Qa');
        await cm.getByLabel('New name for Staging').press('Enter');
        await checkEventually(`[${kind}] the renamed active configuration stays active: Qa (#145: Debug)`, activeConfiguration, value => value.includes('Qa'), { timeout: 10000 });
        await checkEventually(`[${kind}] the projects keep building in their own Staging under Qa`, text,
            value => kind === 'sln' ? /\.Qa\|Any CPU\.ActiveCfg = Staging\|Any CPU/.test(value) : /<BuildType Solution="Qa\|[^"]+" Project="Staging" \/>/.test(value), { detail: value => value.slice(-1500) });
        await cm.getByRole('button', { name: 'Edit Configurations...' }).click();
        await choose('Active solution configuration', 'Debug');
        await checkEventually(`[${kind}] Debug is active again`, activeConfiguration, value => value.includes('Debug'));

        // The project's <New...> configuration: Escape and Cancel, then Dev without "Create new solution configurations"
        const dialog = cm.getByRole('dialog', { name: 'New Project Configuration: App' });
        await choose('App configuration', '<New...>');
        await checkEventually(`[${kind}] <New...> opens New Project Configuration`, () => dialog.count(), n => n === 1);
        await dialog.getByLabel('Name', { exact: true }).press('Escape');
        await checkEventually(`[${kind}] Escape closes it`, () => dialog.count(), n => n === 0);
        await choose('App configuration', '<New...>');
        await dialog.getByLabel('Name', { exact: true }).fill('Dev');
        await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        await checkEventually(`[${kind}] Cancel closes it`, () => dialog.count(), n => n === 0);
        check(`[${kind}] and writes nothing (no Dev in App's file)`, !/Dev/.test(readFileSync(appFile, 'utf8')));
        await choose('App configuration', '<New...>');
        check(`[${kind}] Copy settings from defaults to what the row shows (Debug)`, /Debug/.test(await dialog.getByLabel('Copy settings from').innerText()));
        await dialog.getByLabel('Name', { exact: true }).fill('Dev');
        await dialog.getByLabel('Create new solution configurations').uncheck();
        await dialog.getByRole('button', { name: 'OK', exact: true }).click();
        const dev = await waitForFileContent(appFile, /<Configurations>Debug;Release;Staging;Dev<\/Configurations>/, { seconds: 15 });
        check(`[${kind}] App's project file gets Dev`, dev.ok, dev.text);
        await checkEventually(`[${kind}] the grid builds App in Dev under Debug|Any CPU`, () => shown('App configuration'), value => value.includes('Dev'));
        await checkEventually(`[${kind}] the solution gets no Dev configuration, only App's mapping under Debug|Any CPU`, text,
            value => !(kind === 'sln' ? /Dev\|Any CPU = Dev/ : /BuildType Name="Dev"/).test(value)
                && (kind === 'sln' ? /\{11111111-1111-1111-1111-111111111111\}\.Debug\|Any CPU\.ActiveCfg = Dev\|Any CPU/ : /<BuildType Solution="Debug\|Any CPU" Project="Dev" \/>/).test(value),
            { detail: value => value.slice(-1500) });
        await choose('App configuration', '<New...>');
        await dialog.getByLabel('Name', { exact: true }).fill('dev');
        await dialog.getByRole('button', { name: 'OK', exact: true }).click();
        await checkEventually(`[${kind}] a configuration App has already is refused`, alertText, value => value.includes('The project already has the configuration "dev"'));

        // <Edit...> configurations of App: Rename Dev to Local, Remove Local (App back to Debug under Debug|Any CPU)
        await choose('App configuration', '<Edit...>');
        const edit = cm.getByRole('dialog', { name: 'Edit Project Configurations: App' });
        await checkEventually(`[${kind}] <Edit...> opens Edit Project Configurations`, () => edit.count(), n => n === 1);
        await edit.getByRole('button', { name: 'Rename Dev' }).click();
        await edit.getByLabel('New name for Dev').fill('Local');
        await edit.getByLabel('New name for Dev').press('Enter');
        const local = await waitForFileContent(appFile, /<Configurations>Debug;Release;Staging;Local<\/Configurations>/, { seconds: 15 });
        check(`[${kind}] Rename writes Local into App's list`, local.ok, local.text);
        await checkEventually(`[${kind}] and the grid builds App in Local`, () => shown('App configuration'), value => value.includes('Local'));
        await checkEventually(`[${kind}] the dialog lists Local`, () => edit.getByRole('button', { name: 'Remove Local' }).count(), n => n === 1);
        await edit.getByRole('button', { name: 'Remove Local' }).click();
        const removed = await waitForFileContent(appFile, /<Configurations>Debug;Release;Staging<\/Configurations>/, { seconds: 15 });
        check(`[${kind}] Remove takes it out of App's list`, removed.ok, removed.text);
        await checkEventually(`[${kind}] the grid builds App in Debug again`, () => shown('App configuration'), value => value.trim() === 'Debug');
        await edit.getByRole('button', { name: 'Close', exact: true }).click();
        await checkEventually(`[${kind}] Close closes Edit Project Configurations`, () => edit.count(), n => n === 0);

        // Lib's own platform list is under a condition: its <New...> says so and changes nothing
        await choose('Lib platform', '<New...>');
        await cm.getByRole('dialog', { name: 'New Project Platform: Lib' }).getByRole('button', { name: 'OK', exact: true }).click();
        await checkEventually(`[${kind}] Lib's <New...> platform is refused: its <Platforms> is under a condition`, alertText, value => value.includes('declares <Platforms> under a condition'));
        check(`[${kind}] and Lib's project file gets no platform`, !/x64|x86;/.test(readFileSync(libFile, 'utf8').replace('AnyCPU;x86', '')));
    } finally { await vscode.close(); }
});
