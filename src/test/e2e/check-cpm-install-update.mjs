// manual-testing.md, Central Package Management, install and update, on a copy of src/__fixtures__/central-packages/cpm whose packages come from a
// local feed (cpm-lib.mjs), Directory.Packages.props with a comment and a blank line added:
// - App's manager > Installed > Serilog > 4.0.0 > Update: the confirmation names OptOut; Update All Projects changes the PackageVersion in
//   Directory.Packages.props and nothing else (comment, blank line, indentation kept); App's and OptOut's trees show Serilog (4.0.0) after the restore
// - again (3.1.1) with Set for This Project Only: App.csproj gets VersionOverride="3.1.1", the central version and OptOut stay at 4.0.0
// - Polly (from the imported Packages.Extra.props) to 8.2.0: changed in that file, not in Directory.Packages.props
// - Browse > Humanizer.Core > Install on GlobalOnly: a PackageReference without Version and a PackageVersion in Directory.Packages.props
// - the same on Legacy (CPM off): a PackageReference with a Version attribute
// - Legacy (CPM off), test audit 1.6: Updates > Polly > 8.1.0 (not the newest) > Update writes Version="8.1.0" and Updates still offers 8.2.0;
//   Installed > Humanizer.Core > Uninstall takes its PackageReference out; the solution builds afterwards
import { openSolutionExplorer, settle, modal, part, check, clearToasts, sh } from './lib.mjs';
import {
    prepareCpm, launch, until, closeEditors, openProjectManager, openTab, selectPackage, chooseVersion, button, text, expandAfter, projectPackages, search, packageRow,
} from './cpm-lib.mjs';

const PROPS = `<Project>
  <PropertyGroup>
    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>
  </PropertyGroup>
  <Import Project="Packages.Extra.props" />
  <!-- Logging: keep Serilog in step with the sinks -->
  <ItemGroup>
    <PackageVersion Include="Newtonsoft.Json" Version="13.0.1" />

    <PackageVersion Include="Serilog"   Version="3.1.1" />
  </ItemGroup>
  <ItemGroup>
    <GlobalPackageReference Include="Microsoft.SourceLink.GitHub" Version="8.0.0" />
  </ItemGroup>
</Project>
`;

const cpm = await prepareCpm({ files: { 'Directory.Packages.props': PROPS } });
const { app, win } = await launch(cpm.ws);
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    await expandAfter(win, tree, ['Central', 'App', 'Dependencies', 'Packages']);
    await expandAfter(win, tree, ['OptOut', 'Dependencies', 'Packages']);
    const serilogIn = async project => (await projectPackages(tree, project)).find(name => name.startsWith('Serilog')) ?? '';
    check('before: App and OptOut show Serilog (3.1.1)', await until(win, async () => (await serilogIn('App')).startsWith('Serilog (3.1.1)') && (await serilogIn('OptOut')).startsWith('Serilog (3.1.1)'), 30),
        `${await serilogIn('App')} / ${await serilogIn('OptOut')}`);

    await part('Update All Projects', async () => {
        const manager = await openProjectManager(win, tree, 'App');
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, 'Serilog');
        await chooseVersion(win, manager, '4.0.0');
        await button(manager, 'Update').click();
        const question = await modal(win, 30);
        check('the confirmation names OptOut', !!question && /Change Serilog to 4\.0\.0 for every project that uses it\?/.test(question.text) && /OptOut/.test(question.text), question?.text);
        check('it offers Update All Projects and Set for This Project Only', !!question && /Update All Projects/.test(question.text) && /Set for This Project Only/.test(question.text), question?.text);
        await question?.press('Update All Projects');
        const expected = PROPS.replace('Version="3.1.1"', 'Version="4.0.0"');
        check('Directory.Packages.props: only the version changed (comment, blank line, spacing kept)', await until(win, async () => cpm.read('Directory.Packages.props') === expected, 60), cpm.read('Directory.Packages.props'));
        check('App.csproj is not changed', !/Version/.test(cpm.read('App/App.csproj').replace(/TargetFramework/g, '')), cpm.read('App/App.csproj'));
        check('both trees show Serilog (4.0.0) after the restore', await until(win, async () => (await serilogIn('App')).startsWith('Serilog (4.0.0)') && (await serilogIn('OptOut')).startsWith('Serilog (4.0.0)'), 120),
            `${await serilogIn('App')} / ${await serilogIn('OptOut')}`);
        await clearToasts(win);
        await closeEditors(win);
    });

    await part('Set for This Project Only from the confirmation', async () => {
        const manager = await openProjectManager(win, tree, 'App');
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, 'Serilog');
        await until(win, async () => /v4\.0\.0|4\.0\.0/.test(await text(manager)), 30);
        await chooseVersion(win, manager, '3.1.1');
        await button(manager, 'Update').click();
        const question = await modal(win, 30);
        check('the confirmation comes again', !!question && /OptOut/.test(question.text), question?.text);
        await question?.press('Set for This Project Only');
        check('App.csproj gets VersionOverride="3.1.1"', await until(win, async () => /<PackageReference Include="Serilog" VersionOverride="3\.1\.1" \/>/.test(cpm.read('App/App.csproj')), 60), cpm.read('App/App.csproj'));
        check('the central version stays 4.0.0', /<PackageVersion Include="Serilog"\s+Version="4\.0\.0" \/>/.test(cpm.read('Directory.Packages.props')), cpm.read('Directory.Packages.props'));
        check('OptOut keeps the central version (no VersionOverride)', !/VersionOverride/.test(cpm.read('OptOut/OptOut.csproj')));
        check('the trees: App Serilog (3.1.1, override), OptOut Serilog (4.0.0)', await until(win, async () => (await serilogIn('App')).startsWith('Serilog (3.1.1, override)') && (await serilogIn('OptOut')).startsWith('Serilog (4.0.0)'), 120),
            `${await serilogIn('App')} / ${await serilogIn('OptOut')}`);
        await clearToasts(win);
        await closeEditors(win);
    });

    await part('Polly in the imported props file', async () => {
        const extra = cpm.read('Packages.Extra.props');
        const manager = await openProjectManager(win, tree, 'App');
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, 'Polly');
        await chooseVersion(win, manager, '8.2.0');
        await button(manager, 'Update').click();
        // Legacy has CPM off: no other project uses the central Polly, so there may be no question; answer one if it comes
        const question = await modal(win, 5);
        if (question) await question.press('Update All Projects').catch(() => {});
        check('Packages.Extra.props gets Polly 8.2.0 (nothing else changed)', await until(win, async () => cpm.read('Packages.Extra.props') === extra.replace('Version="8.1.0"', 'Version="8.2.0"'), 60), cpm.read('Packages.Extra.props'));
        check('Directory.Packages.props gets no Polly', !/Polly/.test(cpm.read('Directory.Packages.props')));
        check('Legacy keeps its own Polly 8.0.0', /<PackageReference Include="Polly" Version="8\.0\.0" \/>/.test(cpm.read('Legacy/Legacy.csproj')));
        await clearToasts(win);
        await closeEditors(win);
    });

    const installFromBrowse = async project => {
        const manager = await openProjectManager(win, tree, project);
        await search(win, manager, 'Humanizer');
        await selectPackage(win, manager, 'Humanizer.Core');
        await button(manager, 'Install').click();
    };

    await part('Install on GlobalOnly from Browse', async () => {
        await installFromBrowse('GlobalOnly');
        check('GlobalOnly.csproj gets a PackageReference without Version', await until(win, async () => /<PackageReference Include="Humanizer\.Core" \/>/.test(cpm.read('GlobalOnly/GlobalOnly.csproj')), 90), cpm.read('GlobalOnly/GlobalOnly.csproj'));
        // Waited for: written after the project file, and read once it was caught empty while being written (2026-12-23)
        check('Directory.Packages.props gets its PackageVersion', await until(win, async () => /<PackageVersion Include="Humanizer\.Core" Version="2\.14\.1" \/>/.test(cpm.read('Directory.Packages.props')), 30), cpm.read('Directory.Packages.props'));
        await clearToasts(win);
        await closeEditors(win);
    });

    await part('Install on Legacy (CPM off) from Browse', async () => {
        await installFromBrowse('Legacy');
        check('Legacy.csproj gets a PackageReference with a Version attribute', await until(win, async () => /<PackageReference Include="Humanizer\.Core" Version="2\.14\.1" \/>/.test(cpm.read('Legacy/Legacy.csproj')), 120), cpm.read('Legacy/Legacy.csproj'));
        check('Directory.Packages.props keeps one Humanizer.Core', (cpm.read('Directory.Packages.props').match(/Humanizer\.Core/g) ?? []).length === 1);
    });

    await part('Update and Uninstall on Legacy (CPM off)', async () => {
        await clearToasts(win);
        await closeEditors(win);
        const legacy = () => cpm.read('Legacy/Legacy.csproj');
        const manager = await openProjectManager(win, tree, 'Legacy');
        await openTab(win, manager, 'Updates');
        await selectPackage(win, manager, 'Polly');
        await chooseVersion(win, manager, '8.1.0');
        await button(manager, 'Update').click();
        const asked = await modal(win, 3);
        check('one project, no CPM: no question', !asked, asked?.text);
        check('Updates > Polly > 8.1.0: Legacy.csproj gets Version="8.1.0"', await until(win, async () => /<PackageReference Include="Polly" Version="8\.1\.0" \/>/.test(legacy()), 120), legacy());
        check('Directory.Packages.props is not changed by it', /<PackageVersion Include="Polly" Version="8\.1\.0" \/>/.test(cpm.read('Packages.Extra.props')) || !/Polly/.test(cpm.read('Directory.Packages.props')), cpm.read('Directory.Packages.props'));
        check('Updates still offers Polly (8.2.0 is newer)', await until(win, async () => /Polly[\s\S]{0,200}8\.2\.0/.test(await text(manager)), 60), (await text(manager)).slice(0, 600));

        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, 'Humanizer.Core');
        await button(manager, 'Uninstall').click();
        await modal(win, 3).then(question => question?.press(question.buttons.find(b => /Uninstall|Remove|OK/.test(b)) ?? question.buttons[0]));
        check('Installed > Humanizer.Core > Uninstall takes it out of Legacy.csproj', await until(win, async () => !/Humanizer/.test(legacy()) && /<\/Project>/.test(legacy()), 120), legacy());
        check('the other projects keep it (GlobalOnly)', /Humanizer\.Core/.test(cpm.read('GlobalOnly/GlobalOnly.csproj')));
        check('Installed no longer lists Humanizer.Core', await until(win, async () => await packageRow(manager, 'Humanizer.Core').count() === 0 && await packageRow(manager, 'Polly').count() === 1, 60), (await text(manager)).slice(0, 600));
    });

    await part('builds', async () => {
        const out = await sh(cpm.ws, 'dotnet build Central.slnx --disable-build-servers -nologo -v q 2>&1');
        check('the solution builds with what the manager wrote', /Build succeeded/i.test(out) && !/ error /i.test(out), out.slice(-1500));
    });
} finally { await app.close(); cpm.feed.close(); }
