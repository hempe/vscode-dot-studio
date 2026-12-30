// The steps S-configurations.12-.16 of the side tour S-configurations (side/configurations.mjs): check-configuration-grid.mjs's parts on
// the configurations fixture, moved in nearly as they were (their assertions recorded with ctx.record; a part of both kinds records each
// slug in both steps). Each step writes its solution into a folder of its own below the side tour's folder and opens it with Open
// Solution...: the grid's Platform column against `dotnet build`; a project's own platforms (#143) on a .slnx and a .sln; the solution
// lists with project entries (#145, #146) on a .slnx and a .sln.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fresh, json, recorded, tfm } from '../steps-lib.mjs';
import { configurationManager } from './p3.mjs';

const FIXTURE = fileURLToPath(new URL('../../../../__fixtures__/configurations/', import.meta.url));
const fixtureText = name => readFileSync(join(FIXTURE, name), 'utf8');

/** Writes the files (path below `folder` -> text) and opens `solution` (a file name in it) with Open Solution... */
async function openFresh(ctx, folder, files, solution) {
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(dirname(ctx.at(folder, path)), { recursive: true });
        writeFileSync(ctx.at(folder, path), text);
    }
    // Browse...: the list offers only the folder's own solution (Fw.slnx)
    await ctx.L.runCommand(ctx.win, '.NET: Open Solution...');
    await ctx.L.pickQuick(ctx.win, /Browse\.\.\./, 30);
    await ctx.L.answerFileDialog(ctx.win, ctx.at(folder, solution));
    const name = solution.replace(/\.slnx?$/, '');
    if (!await ctx.waitFor(async () => await ctx.L.rowByName(await ctx.tree(), name).count() > 0, 60, 500)) throw new Error(`${solution} did not open`);
}
/** The Configuration Manager of the solution just opened: the palette, until its grid lists `project` */
async function manager(ctx, project) {
    await ctx.L.runCommand(ctx.win, '.NET: Configuration Manager...');
    const cm = await configurationManager(ctx, 40);
    if (cm) await cm.getByLabel(`${project} configuration`, { exact: true }).waitFor({ timeout: 20000 }).catch(() => {});
    return cm;
}
const shown = (cm, label) => cm.getByLabel(label, { exact: true }).innerText({ timeout: 1000 }).catch(() => '');
/** The machine field of a PE file's COFF header: 0x8664 x64, 0x14c x86 (also what an AnyCPU assembly says), 0xaa64 ARM64 */
const machineOf = file => { const bytes = readFileSync(file); return bytes.readUInt16LE(bytes.readUInt32LE(0x3c) + 4); };

/** The grid's Platform column against dotnet build (configuration-grid's "platform column") */
async function platformColumn(ctx) {
    const project = platforms => `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm()}</TargetFramework>\n${platforms ? `    <Platforms>${platforms}</Platforms>\n` : ''}  </PropertyGroup>\n</Project>\n`;
    const folder = 'grid-platform';
    await openFresh(ctx, folder, {
        'GridPlatform.slnx': fixtureText('Sample.slnx'), 'src/App/App.csproj': project('AnyCPU;x64'), 'src/App/App.cs': 'namespace App;\n\npublic class Thing { }\n', 'src/Lib/Lib.csproj': project(),
    }, 'GridPlatform.slnx');
    const cm = await manager(ctx, 'App');
    ctx.record('tab-opens', !!cm, 'platform column');
    if (!cm) return;
    ctx.record('active-any-cpu', await ctx.waitFor(async () => /Any CPU/.test(await shown(cm, 'Active solution platform')), 15, 250), await shown(cm, 'Active solution platform'));
    ctx.record('app-any-cpu-before', await ctx.waitFor(async () => /Any ?CPU/.test(await shown(cm, 'App platform')), 15, 250), await shown(cm, 'App platform'));
    await cm.getByLabel('App platform', { exact: true }).click();
    await cm.getByRole('option', { name: 'x64', exact: true }).click();
    const slnx = await ctx.file(`${folder}/GridPlatform.slnx`, /Project Path="src\/App\/App\.csproj"[^>]*>[\s\S]*?<Platform[^>]*Project="x64"/, 10);
    ctx.record('maps-app-x64', slnx.ok, slnx.text);
    const output = await ctx.L.sh({ folder: ctx.at(folder) }, 'dotnet build GridPlatform.slnx -c Debug -p:Platform="Any CPU" -nologo');
    ctx.record('builds-x64', existsSync(ctx.at(folder, `src/App/bin/x64/Debug/${tfm()}/App.dll`)), output.slice(-800));
    ctx.record('not-any-cpu', !existsSync(ctx.at(folder, 'src/App/bin/Debug')), 'App/bin/Debug exists');
    ctx.record('lib-any-cpu', existsSync(ctx.at(folder, `src/Lib/bin/Debug/${tfm()}/Lib.dll`)), output.slice(-800));
}

/** A project's own platforms (#143), one kind (configuration-grid's "[kind] project platforms") */
async function projectPlatforms(ctx, kind) {
    const project = `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>${tfm()}</TargetFramework>\n  </PropertyGroup>\n\n`
        + '  <PropertyGroup Condition="\'$(Configuration)|$(Platform)\'==\'Debug|AnyCPU\'">\n    <DefineConstants>$(DefineConstants);FROM_ANYCPU</DefineConstants>\n  </PropertyGroup>\n\n</Project>\n';
    const onAnyCpu = path => `  <Project Path="${path}">\n    <Platform Solution="*|x64" Project="Any CPU" />\n  </Project>\n`;
    const slnx = '<Solution>\n  <Configurations>\n    <BuildType Name="Debug" />\n    <BuildType Name="Release" />\n    <Platform Name="Any CPU" />\n    <Platform Name="x64" />\n  </Configurations>\n'
        + `${onAnyCpu('src/App/App.csproj')}${onAnyCpu('src/Lib/Lib.csproj')}</Solution>\n`;
    const folder = `grid-platforms-${kind}`;
    const solution = `ProjectPlatforms.${kind}`;
    await openFresh(ctx, folder, {
        [solution]: kind === 'sln' ? fixtureText('Sample.sln') : slnx,
        'src/App/App.csproj': project, 'src/App/App.cs': 'namespace App;\n\npublic class Thing { }\n', 'src/Lib/Lib.csproj': project,
    }, solution);
    const at = path => ctx.at(folder, path);
    const text = () => readFileSync(at(solution), 'utf8');
    /** What the solution file says App builds in under Debug|x64 */
    const appUnderDebugX64 = () => {
        if (kind === 'sln') return /\{11111111-1111-1111-1111-111111111111\}\.Debug\|x64\.ActiveCfg = Debug\|([^\r\n]+)/.exec(text())?.[1]?.trim();
        const element = /<Project Path="src\/App\/App\.csproj"(\s*\/>|>[\s\S]*?<\/Project>)/.exec(text())?.[0] ?? '';
        // Without a rule a .slnx builds a .NET project in Any CPU on every solution platform
        return /<Platform Solution="(?:Debug|\*)\|(?:x64|\*)" Project="([^"]+)"/.exec(element)?.[1] ?? 'Any CPU';
    };
    const cm = await manager(ctx, 'App');
    ctx.record('pp-tab-opens', !!cm, kind);
    if (!cm) return;
    ctx.record('app-any-cpu', await ctx.waitFor(async () => /Any CPU/.test(await shown(cm, 'App platform')), 15, 250), await shown(cm, 'App platform'));
    ctx.record('solution-any-cpu-before', appUnderDebugX64() === 'Any CPU', text());

    // <New...>: x64, copied from Any CPU, with "Create new solution platforms"
    await cm.getByLabel('App platform', { exact: true }).click();
    let options = [];
    ctx.record('dropdown-new-edit', await ctx.waitFor(async () => (options = await cm.getByRole('option').allInnerTexts()).slice(-2).join() === '<New...>,<Edit...>', 10, 250), json(options));
    await cm.getByRole('option', { name: '<New...>', exact: true }).click();
    const dialog = cm.getByRole('dialog', { name: 'New Project Platform: App' });
    ctx.record('new-opens', await ctx.waitFor(async () => await dialog.count() === 1, 10, 250), 'no dialog');
    ctx.record('offers-x64', /x64/.test(await dialog.getByLabel('New platform').innerText().catch(() => ''))
        && /Any CPU/.test(await dialog.getByLabel('Copy settings from').innerText().catch(() => '')) && await dialog.getByLabel('Create new solution platforms').isChecked().catch(() => false), kind);
    await dialog.getByRole('button', { name: 'OK', exact: true }).click();
    const written = await ctx.file(`${folder}/src/App/App.csproj`, /<Platforms>AnyCPU;x64<\/Platforms>/, 15);
    ctx.record('csproj-platforms', written.ok, written.text);
    const copy = /  <PropertyGroup Condition="'\$\(Configuration\)\|\$\(Platform\)'=='Debug\|x64'">\n    <DefineConstants>\$\(DefineConstants\);FROM_ANYCPU<\/DefineConstants>\n  <\/PropertyGroup>\n/;
    const normalized = written.text.replace(/\r\n/g, '\n');
    ctx.record('property-group-copy', copy.test(normalized) && normalized.replace('    <Platforms>AnyCPU;x64</Platforms>\n', '').replace(copy, '') === project, written.text);
    ctx.record('solution-x64', await ctx.waitFor(() => appUnderDebugX64() === 'x64', 15, 250), text());
    ctx.record('lib-unchanged', readFileSync(at('src/Lib/Lib.csproj'), 'utf8') === project, readFileSync(at('src/Lib/Lib.csproj'), 'utf8'));

    // dotnet build of the solution in Debug|x64 builds App as x64
    const output = await ctx.L.sh({ folder: ctx.at(folder) }, `dotnet build ${solution} -c Debug -p:Platform=x64 -nologo`);
    const dll = at(`src/App/bin/x64/Debug/${tfm()}/App.dll`);
    ctx.record('build-x64', existsSync(dll), output.slice(-800));
    ctx.record('64-bit', existsSync(dll) && machineOf(dll) === 0x8664, existsSync(dll) ? machineOf(dll).toString(16) : 'no dll');

    // <Edit...>: rename x64 to ARM64, then remove it
    await cm.getByLabel('App platform', { exact: true }).click();
    ctx.record('dropdown-lists-x64', await ctx.waitFor(async () => (await cm.getByRole('option').allInnerTexts()).includes('x64'), 10, 250), json(await cm.getByRole('option').allInnerTexts()));
    await cm.getByRole('option', { name: '<Edit...>', exact: true }).click();
    const edit = cm.getByRole('dialog', { name: 'Edit Project Platforms: App' });
    ctx.record('edit-opens', await ctx.waitFor(async () => await edit.count() === 1, 10, 250), 'no dialog');
    await edit.getByRole('button', { name: 'Rename x64' }).click();
    await edit.getByLabel('New name for x64').fill('ARM64');
    await edit.getByLabel('New name for x64').press('Enter');
    const renamed = await ctx.file(`${folder}/src/App/App.csproj`, /<Platforms>AnyCPU;ARM64<\/Platforms>/, 15);
    ctx.record('rename-writes', renamed.ok && /=='Debug\|ARM64'/.test(renamed.text) && !/x64/.test(renamed.text), renamed.text);
    ctx.record('solution-arm64', await ctx.waitFor(() => appUnderDebugX64() === 'ARM64', 15, 250), text());
    ctx.record('dialog-lists-arm64', await ctx.waitFor(async () => await edit.getByRole('button', { name: 'Remove ARM64' }).count() === 1, 10, 250), 'no Remove ARM64');
    await edit.getByRole('button', { name: 'Remove ARM64' }).click();
    const removed = await ctx.file(`${folder}/src/App/App.csproj`, /<Platforms>AnyCPU<\/Platforms>/, 15);
    ctx.record('remove-writes', removed.ok && !/ARM64/.test(removed.text) && /FROM_ANYCPU/.test(removed.text), removed.text);
    ctx.record('solution-any-cpu-again', await ctx.waitFor(() => appUnderDebugX64() === 'Any CPU', 15, 250), text());
    ctx.record('last-platform-stays', await ctx.waitFor(() => edit.getByRole('button', { name: 'Remove Any CPU' }).isDisabled({ timeout: 1000 }).catch(() => false), 10, 250), 'Remove Any CPU enabled');
    await edit.getByRole('button', { name: 'Close', exact: true }).click();
    ctx.record('close-closes', await ctx.waitFor(async () => await edit.count() === 0, 10, 250), 'still open');
}
const PROJECT_PLATFORM_SLUGS = ['pp-tab-opens', 'app-any-cpu', 'solution-any-cpu-before', 'dropdown-new-edit', 'new-opens', 'offers-x64', 'csproj-platforms', 'property-group-copy',
    'solution-x64', 'lib-unchanged', 'build-x64', '64-bit', 'dropdown-lists-x64', 'edit-opens', 'rename-writes', 'solution-arm64', 'dialog-lists-arm64', 'remove-writes',
    'solution-any-cpu-again', 'last-platform-stays', 'close-closes'];

/** The solution lists with project entries (#145, #146), one kind (configuration-grid's "[kind] solution lists with project entries") */
async function solutionLists(ctx, kind) {
    const app = `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>${tfm()}</TargetFramework>\n  </PropertyGroup>\n\n`
        + '  <PropertyGroup Condition="\'$(Configuration)|$(Platform)\'==\'Release|AnyCPU\'">\n    <DefineConstants>$(DefineConstants);FROM_RELEASE</DefineConstants>\n  </PropertyGroup>\n\n</Project>\n';
    const lib = `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm()}</TargetFramework>\n  </PropertyGroup>\n`
        + '  <PropertyGroup Condition="\'$(OS)\'==\'Windows_NT\'">\n    <Platforms>AnyCPU;x86</Platforms>\n  </PropertyGroup>\n</Project>\n';
    // The fixture's .sln without its x64 lines: Debug and Release, Any CPU only
    const sln = fixtureText('Sample.sln').split('\n').filter(line => !/x64/.test(line)).join('\n');
    const slnx = '<Solution>\n  <Project Path="src/App/App.csproj" />\n  <Project Path="src/Lib/Lib.csproj" />\n</Solution>\n';
    const folder = `grid-lists-${kind}`;
    const solution = `SolutionLists.${kind}`;
    await openFresh(ctx, folder, {
        [solution]: kind === 'sln' ? sln : slnx, 'src/App/App.csproj': app, 'src/App/App.cs': 'namespace App;\n\npublic class Thing { }\n', 'src/Lib/Lib.csproj': lib,
    }, solution);
    const at = path => ctx.at(folder, path);
    const appFile = `${folder}/src/App/App.csproj`;
    const libFile = `${folder}/src/Lib/Lib.csproj`;
    const text = () => readFileSync(at(solution), 'utf8');
    const cm = await manager(ctx, 'Lib');
    ctx.record('sl-tab-opens', !!cm, kind);
    if (!cm) return;
    const alert = cm.locator('[role=alert]');
    const alertText = () => alert.innerText({ timeout: 1000 }).catch(() => '');
    const activeConfiguration = () => shown(cm, 'Active solution configuration');
    const activePlatform = () => shown(cm, 'Active solution platform');
    const choose = async (label, option) => { await cm.getByLabel(label, { exact: true }).click(); await cm.getByRole('option', { name: option, exact: true }).click(); };
    const until = (fn, seconds = 10) => ctx.waitFor(fn, seconds, 250);

    // Add x64 with "Create new project platforms" (the default): App gets it, Lib (its <Platforms> under a condition) is left as it is (#146)
    await cm.getByRole('button', { name: 'Edit Platforms...' }).click();
    ctx.record('create-project-platforms-ticked', await cm.getByLabel('Create new project platforms').isChecked().catch(() => false), kind);
    await cm.getByLabel('New platform name').fill('x64');
    await cm.getByRole('button', { name: 'Add', exact: true }).click();
    const appX64 = await ctx.file(appFile, /<Platforms>AnyCPU;x64<\/Platforms>/, 15);
    ctx.record('app-gets-x64', appX64.ok, `${appX64.text}\n${await alertText()}`);
    ctx.record('sl-lib-unchanged', readFileSync(ctx.at(libFile), 'utf8') === lib, readFileSync(ctx.at(libFile), 'utf8'));
    ctx.record('no-error-message', await alert.count() === 0, await alertText());
    const appOnX64 = kind === 'sln' ? /\{11111111-1111-1111-1111-111111111111\}\.Debug\|x64\.ActiveCfg = Debug\|x64/ : /<Project Path="src\/App\/App\.csproj">[\s\S]*?<Platform Solution="Debug\|x64" Project="x64" \/>/;
    const libOnAny = kind === 'sln' ? /\{22222222-2222-2222-2222-222222222222\}\.Debug\|x64\.ActiveCfg = Debug\|Any CPU/ : /<Project Path="src\/Lib\/Lib\.csproj" \/>/;
    ctx.record('maps-app-x64-lib-any', await until(() => appOnX64.test(text()) && libOnAny.test(text()), 15), text().slice(-1500));
    const x64Build = await ctx.L.sh({ folder: ctx.at(folder) }, `dotnet build ${solution} -c Debug -p:Platform=x64 -nologo`);
    const dll = at(`src/App/bin/x64/Debug/${tfm()}/App.dll`);
    ctx.record('build-x64-app-lib', existsSync(dll) && machineOf(dll) === 0x8664 && existsSync(at(`src/Lib/bin/Debug/${tfm()}/Lib.dll`)), x64Build.slice(-800));

    // The active platform renamed: it stays active under its new name (#145)
    await choose('Active solution platform', 'x64');
    ctx.record('x64-active', await until(async () => (await activePlatform()).includes('x64')), await activePlatform());
    await cm.getByLabel('Rename x64').click();
    await cm.getByLabel('New name for x64').fill('Win64');
    await cm.getByLabel('New name for x64').press('Enter');
    ctx.record('renamed-platform-active', await until(async () => (await activePlatform()).includes('Win64')), await activePlatform());
    await choose('Active solution platform', 'Any CPU');
    // The tab draws again when the solution changed; a name typed before that is gone and Add then adds nothing
    ctx.record('any-cpu-active-again', await until(async () => (await activePlatform()).includes('Any CPU')), await activePlatform());
    await cm.getByRole('button', { name: 'Edit Platforms...' }).click();

    // Refusals, then Staging copied from Release with "Create new project configurations"
    await cm.getByRole('button', { name: 'Edit Configurations...' }).click();
    await cm.getByLabel('New configuration name').fill('release');
    ctx.record('name-typed', await until(async () => await cm.getByLabel('New configuration name').inputValue({ timeout: 1000 }).catch(() => '') === 'release'), 'not typed');
    await cm.getByRole('button', { name: 'Add', exact: true }).click();
    ctx.record('taken-name-refused', await until(async () => (await alertText()).includes('The configuration "release" already exists')), await alertText());
    await cm.getByLabel('New configuration name').fill('A;B');
    await cm.getByRole('button', { name: 'Add', exact: true }).click();
    ctx.record('invalid-name-refused', await until(async () => (await alertText()).includes('"A;B" is an invalid name')), await alertText());
    ctx.record('nothing-written', !/A;B|"release"|\|release/.test(text()) && !/A;B/.test(readFileSync(ctx.at(appFile), 'utf8')), text().slice(0, 600));
    await alert.getByRole('button', { name: 'Dismiss' }).click();
    ctx.record('dismiss-closes', await until(async () => await alert.count() === 0), await alertText());
    await cm.getByLabel('New configuration name').fill('Staging');
    await choose('Copy settings from', 'Release');
    await cm.getByRole('button', { name: 'Add', exact: true }).click();
    const staging = await ctx.file(appFile, /<Configurations>Debug;Release;Staging<\/Configurations>[\s\S]*=='Staging\|AnyCPU'">\s*<DefineConstants>\$\(DefineConstants\);FROM_RELEASE/, 15);
    ctx.record('app-gets-staging', staging.ok, staging.text);
    const libStaging = await ctx.file(libFile, /<Configurations>Debug;Release;Staging<\/Configurations>/, 15);
    ctx.record('lib-gets-staging', libStaging.ok, libStaging.text);
    const stagingBuild = await ctx.L.sh({ folder: ctx.at(folder) }, `dotnet build ${solution} -c Staging -nologo`);
    ctx.record('staging-build', existsSync(at('src/App/bin/Staging')) && existsSync(at('src/Lib/bin/Staging')), stagingBuild.slice(-800));

    // The active configuration renamed: it stays active (#145)
    await choose('Active solution configuration', 'Staging');
    ctx.record('staging-active', await until(async () => (await activeConfiguration()).includes('Staging')), await activeConfiguration());
    await cm.getByLabel('Rename Staging').click();
    await cm.getByLabel('New name for Staging').fill('Qa');
    await cm.getByLabel('New name for Staging').press('Enter');
    ctx.record('renamed-configuration-active', await until(async () => (await activeConfiguration()).includes('Qa')), await activeConfiguration());
    const keepsStaging = value => kind === 'sln' ? /\.Qa\|Any CPU\.ActiveCfg = Staging\|Any CPU/.test(value) : /<BuildType Solution="Qa\|[^"]+" Project="Staging" \/>/.test(value);
    ctx.record('projects-keep-staging', await until(() => keepsStaging(text())), text().slice(-1500));
    await cm.getByRole('button', { name: 'Edit Configurations...' }).click();
    await choose('Active solution configuration', 'Debug');
    ctx.record('debug-active-again', await until(async () => (await activeConfiguration()).includes('Debug')), await activeConfiguration());

    // The project's <New...> configuration: Escape and Cancel, then Dev without "Create new solution configurations"
    const dialog = cm.getByRole('dialog', { name: 'New Project Configuration: App' });
    await choose('App configuration', '<New...>');
    ctx.record('new-configuration-opens', await until(async () => await dialog.count() === 1), 'no dialog');
    await dialog.getByLabel('Name', { exact: true }).press('Escape');
    ctx.record('escape-closes', await until(async () => await dialog.count() === 0), 'still open');
    await choose('App configuration', '<New...>');
    await dialog.getByLabel('Name', { exact: true }).fill('Dev');
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
    ctx.record('cancel-closes', await until(async () => await dialog.count() === 0), 'still open');
    ctx.record('cancel-writes-nothing', !/Dev/.test(readFileSync(ctx.at(appFile), 'utf8')), readFileSync(ctx.at(appFile), 'utf8'));
    await choose('App configuration', '<New...>');
    ctx.record('copy-defaults-to-row', /Debug/.test(await dialog.getByLabel('Copy settings from').innerText().catch(() => '')), await dialog.getByLabel('Copy settings from').innerText().catch(() => ''));
    await dialog.getByLabel('Name', { exact: true }).fill('Dev');
    await dialog.getByLabel('Create new solution configurations').uncheck();
    await dialog.getByRole('button', { name: 'OK', exact: true }).click();
    const dev = await ctx.file(appFile, /<Configurations>Debug;Release;Staging;Dev<\/Configurations>/, 15);
    ctx.record('app-gets-dev', dev.ok, dev.text);
    ctx.record('grid-builds-dev', await until(async () => (await shown(cm, 'App configuration')).includes('Dev')), await shown(cm, 'App configuration'));
    const devMapped = value => !(kind === 'sln' ? /Dev\|Any CPU = Dev/ : /BuildType Name="Dev"/).test(value)
        && (kind === 'sln' ? /\{11111111-1111-1111-1111-111111111111\}\.Debug\|Any CPU\.ActiveCfg = Dev\|Any CPU/ : /<BuildType Solution="Debug\|Any CPU" Project="Dev" \/>/).test(value);
    ctx.record('solution-no-dev', await until(() => devMapped(text())), text().slice(-1500));
    await choose('App configuration', '<New...>');
    await dialog.getByLabel('Name', { exact: true }).fill('dev');
    await dialog.getByRole('button', { name: 'OK', exact: true }).click();
    ctx.record('dev-refused', await until(async () => (await alertText()).includes('The project already has the configuration "dev"')), await alertText());

    // <Edit...> configurations of App: Rename Dev to Local, Remove Local (App back to Debug under Debug|Any CPU)
    await choose('App configuration', '<Edit...>');
    const edit = cm.getByRole('dialog', { name: 'Edit Project Configurations: App' });
    ctx.record('edit-configurations-opens', await until(async () => await edit.count() === 1), 'no dialog');
    await edit.getByRole('button', { name: 'Rename Dev' }).click();
    await edit.getByLabel('New name for Dev').fill('Local');
    await edit.getByLabel('New name for Dev').press('Enter');
    const local = await ctx.file(appFile, /<Configurations>Debug;Release;Staging;Local<\/Configurations>/, 15);
    ctx.record('rename-local', local.ok, local.text);
    ctx.record('grid-builds-local', await until(async () => (await shown(cm, 'App configuration')).includes('Local')), await shown(cm, 'App configuration'));
    ctx.record('dialog-lists-local', await until(async () => await edit.getByRole('button', { name: 'Remove Local' }).count() === 1), 'no Remove Local');
    await edit.getByRole('button', { name: 'Remove Local' }).click();
    const removed = await ctx.file(appFile, /<Configurations>Debug;Release;Staging<\/Configurations>/, 15);
    ctx.record('remove-local', removed.ok, removed.text);
    ctx.record('grid-builds-debug', await until(async () => (await shown(cm, 'App configuration')).trim() === 'Debug'), await shown(cm, 'App configuration'));
    await edit.getByRole('button', { name: 'Close', exact: true }).click();
    ctx.record('edit-close-closes', await until(async () => await edit.count() === 0), 'still open');

    // Lib's own platform list is under a condition: its <New...> says so and changes nothing
    await choose('Lib platform', '<New...>');
    await cm.getByRole('dialog', { name: 'New Project Platform: Lib' }).getByRole('button', { name: 'OK', exact: true }).click();
    ctx.record('lib-platform-refused', await until(async () => (await alertText()).includes('declares <Platforms> under a condition')), await alertText());
    ctx.record('lib-gets-no-platform', !/x64|x86;/.test(readFileSync(ctx.at(libFile), 'utf8').replace('AnyCPU;x86', '')), readFileSync(ctx.at(libFile), 'utf8'));
}
const SOLUTION_LIST_SLUGS = ['sl-tab-opens', 'create-project-platforms-ticked', 'app-gets-x64', 'sl-lib-unchanged', 'no-error-message', 'maps-app-x64-lib-any', 'build-x64-app-lib',
    'x64-active', 'renamed-platform-active', 'any-cpu-active-again', 'name-typed', 'taken-name-refused', 'invalid-name-refused', 'nothing-written', 'dismiss-closes',
    'app-gets-staging', 'lib-gets-staging', 'staging-build', 'staging-active', 'renamed-configuration-active', 'projects-keep-staging', 'debug-active-again',
    'new-configuration-opens', 'escape-closes', 'cancel-closes', 'cancel-writes-nothing', 'copy-defaults-to-row', 'app-gets-dev', 'grid-builds-dev', 'solution-no-dev',
    'dev-refused', 'edit-configurations-opens', 'rename-local', 'grid-builds-local', 'dialog-lists-local', 'remove-local', 'grid-builds-debug', 'edit-close-closes',
    'lib-platform-refused', 'lib-gets-no-platform'];

/** The slugs per step, in assertions.json's order of configuration-grid's IDs from index 7 (the coverage map is written from them) */
export const GRID_SLUGS = { platform: ['tab-opens', 'active-any-cpu', 'app-any-cpu-before', 'maps-app-x64', 'builds-x64', 'not-any-cpu', 'lib-any-cpu'], projectPlatforms: PROJECT_PLATFORM_SLUGS, solutionLists: SOLUTION_LIST_SLUGS };

export const gridSteps = [
    {
        id: 'S-configurations.12', title: 'The grid\'s Platform column: App set to x64 under Debug|Any CPU builds into App/bin/x64/Debug', budget: 300,
        tour: { do: 'Open **GridPlatform.slnx**; in the Configuration Manager set **App**\'s Platform to **x64**; `dotnet build` in Debug|Any CPU.', expect: 'The solution maps App to x64 under Debug|Any CPU; App builds into bin/x64/Debug, Lib stays Any CPU.', doc: 'docs/configuration-manager.md' },
        run: async ctx => { await fresh(ctx); await platformColumn(ctx); },
        expect: recorded(GRID_SLUGS.platform),
    },
    ...['slnx', 'sln'].map((kind, i) => ({
        id: `S-configurations.${13 + i}`, title: `[${kind}] A project's own platforms (#143): <New...> x64, a build in Debug|x64, <Edit...> Rename and Remove`, budget: 360,
        tour: {
            do: `Open **ProjectPlatforms.${kind}**; App's Platform dropdown > **<New...>** > **OK**; \`dotnet build\` in Debug|x64; **<Edit...>**: rename x64 to ARM64, remove it, **Close**.`,
            expect: 'App.csproj gets <Platforms>AnyCPU;x64</Platforms> and a copy of the Debug|AnyCPU group; the solution maps App to x64 under Debug|x64 and the build writes a 64-bit App; the rename and the removal follow in both files; the last platform cannot be removed.',
            doc: 'docs/configuration-manager.md',
        },
        run: async ctx => { await fresh(ctx); await projectPlatforms(ctx, kind); },
        expect: recorded(PROJECT_PLATFORM_SLUGS),
    })),
    ...['slnx', 'sln'].map((kind, i) => ({
        id: `S-configurations.${15 + i}`, title: `[${kind}] The solution lists with project entries (#145, #146): add, rename the active one, refusals, a project's own configuration`, budget: 600,
        tour: {
            do: `Open **SolutionLists.${kind}**; add the platform x64; rename the active platform and configuration; try the names "release" and "A;B"; add Staging; App's **<New...>** and **<Edit...>** configuration; Lib's **<New...>** platform.`,
            expect: 'App gets x64, Lib (its <Platforms> under a condition) is left alone; renamed active ones stay active; the refusals show in the tab\'s message; a project\'s configuration without "Create new solution configurations" maps only that row; Lib\'s platform is refused.',
            doc: 'docs/configuration-manager.md',
        },
        run: async ctx => { await fresh(ctx); await solutionLists(ctx, kind); },
        expect: recorded(SOLUTION_LIST_SLUGS),
    })),
];
