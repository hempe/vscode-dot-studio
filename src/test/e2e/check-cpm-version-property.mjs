// manual-testing.md, Central versions as a property, on copies of src/__fixtures__/central-packages/cpm whose packages come from a local feed
// (cpm-lib.mjs): <SerilogVersion>3.1.1</SerilogVersion> in Directory.Packages.props, Version="$(SerilogVersion)" on Serilog (App, OptOut) and on
// Serilog.Sinks.Console (Override); Serilog updated with Update Selected on the solution's Updates tab:
// - the question offers Change SerilogVersion / Set Serilog Only and names Serilog.Sinks.Console and Override; Cancel changes nothing
// - Change SerilogVersion edits the property; the trees show Serilog (4.0.0) in App and Serilog.Sinks.Console (4.0.0) in Override after the restore
// - Serilog 4.1.0 published, again: Set Serilog Only writes Version="4.1.0" on Serilog, the property stays 4.0.0
// - with the property used by Serilog alone nothing is asked and the property changes
import { openSolutionExplorer, settle, modal, part, check, clearToasts, openNuGetManager } from './lib.mjs';
import { FEED, prepareCpm, launch, until, openTab, button, text, packageRow, expandAfter, projectPackages } from './cpm-lib.mjs';

const props = withSinks => `<Project>
  <PropertyGroup>
    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>
    <SerilogVersion>3.1.1</SerilogVersion>
  </PropertyGroup>
  <Import Project="Packages.Extra.props" />
  <ItemGroup>
    <PackageVersion Include="Newtonsoft.Json" Version="13.0.1" />
    <PackageVersion Include="Serilog" Version="$(SerilogVersion)" />${withSinks ? '\n    <PackageVersion Include="Serilog.Sinks.Console" Version="$(SerilogVersion)" />' : ''}
  </ItemGroup>
  <ItemGroup>
    <GlobalPackageReference Include="Microsoft.SourceLink.GitHub" Version="8.0.0" />
  </ItemGroup>
</Project>
`;
const override = `<Project Sdk="Microsoft.NET.Sdk">

  <PropertyGroup>
    <TargetFramework>net8.0</TargetFramework>
  </PropertyGroup>

  <ItemGroup>
    <PackageReference Include="Newtonsoft.Json" VersionOverride="13.0.2" />
    <PackageReference Include="Serilog.Sinks.Console" />
  </ItemGroup>

</Project>
`;

/** Ticks Serilog on the Updates tab and presses Update Selected (1) */
async function updateSerilog(win, manager) {
    await openTab(win, manager, 'Updates');
    await until(win, async () => await packageRow(manager, 'Serilog').count() > 0, 60);
    // Ticked once: a tick stays after a cancelled update
    const box = packageRow(manager, 'Serilog').getByRole('checkbox');
    if (!await box.evaluate(e => e.checked)) await box.evaluate(e => e.click());
    await until(win, async () => /Update Selected \(1\)/.test(await text(manager)), 10);
    await button(manager, 'Update Selected (1)').click();
}

await part('used by two packages', async () => {
    const cpm = await prepareCpm({
        files: { 'Directory.Packages.props': props(true), 'Override/Override.csproj': override },
        packages: { ...FEED, 'Serilog.Sinks.Console': ['3.1.1', '4.0.0'] },
    });
    const { app, win } = await launch(cpm.ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        await expandAfter(win, tree, ['Central', 'App', 'Dependencies', 'Packages']);
        await expandAfter(win, tree, ['Override', 'Dependencies', 'Packages']);
        const versionIn = async (project, id) => (await projectPackages(tree, project)).find(name => name.startsWith(`${id} (`)) ?? '';
        check('before: App Serilog (3.1.1), Override Serilog.Sinks.Console (3.1.1)', await until(win, async () => (await versionIn('App', 'Serilog')).startsWith('Serilog (3.1.1)') && (await versionIn('Override', 'Serilog.Sinks.Console')).startsWith('Serilog.Sinks.Console (3.1.1)'), 30),
            `${await versionIn('App', 'Serilog')} / ${await versionIn('Override', 'Serilog.Sinks.Console')}`);
        const manager = await openNuGetManager(win);
        const before = () => [cpm.read('Directory.Packages.props'), cpm.read('App/App.csproj'), cpm.read('Override/Override.csproj')].join('\n');

        await part('Cancel', async () => {
            const was = before();
            await updateSerilog(win, manager);
            const question = await modal(win, 30);
            check('the question offers Change SerilogVersion and Set Serilog Only', !!question && /Change SerilogVersion/.test(question.text) && /Set Serilog Only/.test(question.text), question?.text);
            check('it names Serilog.Sinks.Console and Override', !!question && /Serilog\.Sinks\.Console \(used by Override\)/.test(question.text), question?.text);
            await question?.press('Cancel');
            await win.waitForTimeout(3000); // deliberate: Cancel writes nothing, so there is no state to wait for; no file may change after it
            check('Cancel changes nothing', before() === was);
            await clearToasts(win);
        });

        await part('Change SerilogVersion', async () => {
            await updateSerilog(win, manager);
            const question = await modal(win, 30);
            await question?.press('Change SerilogVersion');
            const expected = props(true).replace('<SerilogVersion>3.1.1</SerilogVersion>', '<SerilogVersion>4.0.0</SerilogVersion>');
            check('the property is 4.0.0, nothing else changed', await until(win, async () => cpm.read('Directory.Packages.props') === expected, 60), cpm.read('Directory.Packages.props'));
            check('both trees show the new version after the restore', await until(win, async () => (await versionIn('App', 'Serilog')).startsWith('Serilog (4.0.0)') && (await versionIn('Override', 'Serilog.Sinks.Console')).startsWith('Serilog.Sinks.Console (4.0.0)'), 120),
                `${await versionIn('App', 'Serilog')} / ${await versionIn('Override', 'Serilog.Sinks.Console')}`);
            await win.waitForTimeout(2000);
            await clearToasts(win);
        });

        await part('Set Serilog Only', async () => {
            await cpm.pack('Serilog', '4.1.0');
            await openTab(win, manager, 'Updates');
            await manager.locator('span[title="Refresh"] button').click();
            check('Updates offers Serilog 4.1.0', await until(win, async () => /Serilog[\s\S]{0,200}v4\.0\.0 → v4\.1\.0/.test(await text(manager)), 60), (await text(manager)).slice(0, 800));
            await updateSerilog(win, manager);
            const question = await modal(win, 30);
            check('asked again', !!question && /Set Serilog Only/.test(question.text), question?.text);
            await question?.press('Set Serilog Only');
            check('Serilog gets Version="4.1.0"', await until(win, async () => /<PackageVersion Include="Serilog" Version="4\.1\.0" \/>/.test(cpm.read('Directory.Packages.props')), 60), cpm.read('Directory.Packages.props'));
            check('the property and Serilog.Sinks.Console stay', /<SerilogVersion>4\.0\.0<\/SerilogVersion>/.test(cpm.read('Directory.Packages.props')) && /<PackageVersion Include="Serilog\.Sinks\.Console" Version="\$\(SerilogVersion\)" \/>/.test(cpm.read('Directory.Packages.props')), cpm.read('Directory.Packages.props'));
        });
    } finally { await app.close(); cpm.feed.close(); }
});

await part('used by Serilog alone', async () => {
    const cpm = await prepareCpm({ files: { 'Directory.Packages.props': props(false) } });
    const { app, win } = await launch(cpm.ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const manager = await openNuGetManager(win);
        await updateSerilog(win, manager);
        const expected = props(false).replace('<SerilogVersion>3.1.1</SerilogVersion>', '<SerilogVersion>4.0.0</SerilogVersion>');
        let asked;
        const end = Date.now() + 60000;
        while (Date.now() < end && cpm.read('Directory.Packages.props') !== expected) {
            const question = await modal(win, 1);
            if (question) { asked = question.text; await question.press('Cancel'); break; }
        }
        check('nothing is asked', !asked, asked);
        check('the property is 4.0.0', await until(win, async () => cpm.read('Directory.Packages.props') === expected, 30), cpm.read('Directory.Packages.props'));
    } finally { await app.close(); cpm.feed.close(); }
});
