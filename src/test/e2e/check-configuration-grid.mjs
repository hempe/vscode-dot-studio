// manual-testing.md, "Configuration Manager", on a `.sln` and a `.slnx`: Copy settings from, the last configuration cannot be removed, the grid's Configuration
// decides which configuration a project builds in under `dotnet build` of the solution, a renamed configuration leaves the projects building in their own Release,
// and the active solution configuration chosen in the tab is what Ctrl+Shift+B builds. check-configuration-manager.mjs covers the rest on the .slnx.
// The grid's Platform column on `src/__fixtures__/configurations` (Any CPU and x64): App set to x64 under Debug|Any CPU builds into App/bin/x64/Debug.
// Not covered: F5 and Pack using the mapped configuration.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, prepareFixture, launch, openSolutionExplorer, findFrame, sh, writeSln, part, check, waitForFileContent } from './lib.mjs';
import { checkEventually } from './expect.mjs';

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
        await win.keyboard.press('Control+Shift+p');
        await win.keyboard.type('.NET: Configuration Manager');
        await win.waitForTimeout(1200);
        await win.keyboard.press('Enter');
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

        // Add Staging copying Release, rename it: the projects keep building in Release
        await cm.getByRole('button', { name: 'Edit Configurations...' }).click();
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
    const project = platforms => `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n${platforms ? `    <Platforms>${platforms}</Platforms>\n` : ''}  </PropertyGroup>\n</Project>\n`;
    const ws = prepareFixture('configurations', {}, { 'src/App/App.csproj': project('AnyCPU;x64'), 'src/App/App.cs': 'namespace App;\n\npublic class Thing { }\n', 'src/Lib/Lib.csproj': project() });
    // One solution in the folder (the .sln twin would make the extension ask which one)
    rmSync(join(ws.folder, 'Sample.sln'));
    const { app, win } = await launch(ws);
    try {
        await openSolutionExplorer(win);
        await win.keyboard.press('Control+Shift+p');
        await win.keyboard.type('.NET: Configuration Manager');
        await win.waitForTimeout(1200); // deliberate: lets the palette filter its list before Enter (input; the check below waits with findFrame)
        await win.keyboard.press('Enter');
        const cm = await findFrame(win, /Configuration Manager[\s\S]*App/, 40);
        check('[platform] the tab opens on the fixture', !!cm);
        if (!cm) return;
        await checkEventually('[platform] the active solution platform is Any CPU', () => cm.getByLabel('Active solution platform', { exact: true }).innerText(), text => /Any CPU/.test(text));
        await checkEventually('[platform] App builds for Any CPU before', () => cm.getByLabel('App platform', { exact: true }).innerText(), text => /Any ?CPU/.test(text));
        await cm.getByLabel('App platform', { exact: true }).click();
        await cm.getByRole('option', { name: 'x64', exact: true }).click();
        const slnx = await waitForFileContent(join(ws.folder, 'Sample.slnx'), /Project Path="src\/App\/App\.csproj"[^>]*>[\s\S]*?<Platform[^>]*Project="x64"/, { seconds: 10 });
        check('[platform] the solution maps App to x64 under Debug|Any CPU', slnx.ok, slnx.text);
        const output = await sh(ws, 'dotnet build Sample.slnx -c Debug -p:Platform="Any CPU" -nologo');
        const x64 = join(ws.folder, 'src/App/bin/x64/Debug/net10.0/App.dll');
        check('[platform] dotnet build of the solution writes App/bin/x64/Debug', existsSync(x64), output.slice(-800));
        check('[platform] and not App/bin/Debug (Any CPU)', !existsSync(join(ws.folder, 'src/App/bin/Debug')));
        check('[platform] Lib stays Any CPU (bin/Debug)', existsSync(join(ws.folder, 'src/Lib/bin/Debug/net10.0/Lib.dll')), output.slice(-800));
    } finally { await app.close(); }
});
