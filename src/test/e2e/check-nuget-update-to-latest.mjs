// docs/nuget.md, "Update to Latest Version" (#89): right-click a package under Dependencies > Packages > Update to Latest Version, on a copy
// of src/__fixtures__/central-packages/cpm whose packages come from a local feed (cpm-lib.mjs), with prereleases added to the feed:
// - Legacy (CPM off), Polly 8.0.0: 8.2.0, the newest stable (not 9.0.0-beta.1), written into Legacy.csproj; the tree shows Polly (8.2.0)
// - again on Polly (8.2.0): says it is the latest version, the project file stays as it is
// - Legacy's Humanizer.Core 3.0.0-beta.1 (a prerelease): 3.0.0-beta.2, the newest prerelease
// - App's Serilog 3.1.1 (Central Package Management, shared with OptOut): the confirmation names OptOut; Update All Projects changes the
//   PackageVersion in Directory.Packages.props to 4.0.0, App.csproj stays without a version
import { openSolutionExplorer, settle, modal, part, check, clearToasts, contextMenu, waitForToast } from './lib.mjs';
import { FEED, prepareCpm, launch, until, expandAfter, projectPackages } from './cpm-lib.mjs';

const LEGACY = `<Project Sdk="Microsoft.NET.Sdk">

  <PropertyGroup>
    <TargetFramework>net8.0</TargetFramework>
    <ManagePackageVersionsCentrally>false</ManagePackageVersionsCentrally>
  </PropertyGroup>

  <ItemGroup>
    <PackageReference Include="Polly" Version="8.0.0" />
    <PackageReference Include="Humanizer.Core" Version="3.0.0-beta.1" />
  </ItemGroup>

</Project>
`;

const cpm = await prepareCpm({
    files: { 'Legacy/Legacy.csproj': LEGACY },
    packages: { ...FEED, Polly: [...FEED.Polly, '9.0.0-beta.1'], 'Humanizer.Core': ['2.14.1', '3.0.0-beta.1', '3.0.0-beta.2'] },
});
const { app, win } = await launch(cpm.ws);
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    await expandAfter(win, tree, ['Central', 'App', 'Dependencies', 'Packages']);
    await expandAfter(win, tree, ['Legacy', 'Dependencies', 'Packages']);
    const packageIn = async (project, id) => (await projectPackages(tree, project)).find(name => name.startsWith(`${id} (`)) ?? '';
    check('before: Legacy shows Polly (8.0.0) and Humanizer.Core (3.0.0-beta.1)',
        await until(win, async () => (await packageIn('Legacy', 'Polly')).startsWith('Polly (8.0.0)') && (await packageIn('Legacy', 'Humanizer.Core')).startsWith('Humanizer.Core (3.0.0-beta.1)'), 60),
        `${await packageIn('Legacy', 'Polly')} / ${await packageIn('Legacy', 'Humanizer.Core')}`);

    await part('a stable version: the newest stable one', async () => {
        await contextMenu(win, tree, 'Polly (8.0.0)', ['Update to Latest Version']);
        check('Legacy.csproj gets Version="8.2.0" (not the prerelease 9.0.0-beta.1)',
            await until(win, async () => /<PackageReference Include="Polly" Version="8\.2\.0" \/>/.test(cpm.read('Legacy/Legacy.csproj')), 120), cpm.read('Legacy/Legacy.csproj'));
        check('it says so', !!await waitForToast(win, /Updated Polly to 8\.2\.0 in Legacy\./, 60));
        check('the tree shows Polly (8.2.0)', await until(win, async () => (await packageIn('Legacy', 'Polly')).startsWith('Polly (8.2.0)'), 120), await packageIn('Legacy', 'Polly'));
        await clearToasts(win);
    });

    await part('already the newest', async () => {
        const before = cpm.read('Legacy/Legacy.csproj');
        await contextMenu(win, tree, 'Polly (8.2.0)', ['Update to Latest Version']);
        check('it says Polly 8.2.0 is the latest version', !!await waitForToast(win, /Polly 8\.2\.0 is the latest version\./, 60));
        check('Legacy.csproj is not changed', cpm.read('Legacy/Legacy.csproj') === before, cpm.read('Legacy/Legacy.csproj'));
        await clearToasts(win);
    });

    await part('a prerelease: the newest prerelease', async () => {
        await contextMenu(win, tree, 'Humanizer.Core (3.0.0-beta.1)', ['Update to Latest Version']);
        check('Legacy.csproj gets Version="3.0.0-beta.2"',
            await until(win, async () => /<PackageReference Include="Humanizer\.Core" Version="3\.0\.0-beta\.2" \/>/.test(cpm.read('Legacy/Legacy.csproj')), 120), cpm.read('Legacy/Legacy.csproj'));
        check('the tree shows Humanizer.Core (3.0.0-beta.2)',
            await until(win, async () => (await packageIn('Legacy', 'Humanizer.Core')).startsWith('Humanizer.Core (3.0.0-beta.2)'), 120), await packageIn('Legacy', 'Humanizer.Core'));
        await clearToasts(win);
    });

    await part('Central Package Management: the central version, after asking', async () => {
        check('App shows Serilog (3.1.1)', await until(win, async () => (await packageIn('App', 'Serilog')).startsWith('Serilog (3.1.1)'), 60), await packageIn('App', 'Serilog'));
        await contextMenu(win, tree, 'Serilog (3.1.1)', ['Update to Latest Version']);
        const question = await modal(win, 60);
        check('the confirmation names OptOut', !!question && /Serilog/.test(question.text) && /4\.0\.0/.test(question.text) && /OptOut/.test(question.text), question?.text);
        await question?.press('Update All Projects');
        check('Directory.Packages.props: Serilog 4.0.0',
            await until(win, async () => /<PackageVersion Include="Serilog" Version="4\.0\.0" \/>/.test(cpm.read('Directory.Packages.props')), 120), cpm.read('Directory.Packages.props'));
        check('App.csproj gets no version', !/Version=/.test(cpm.read('App/App.csproj')), cpm.read('App/App.csproj'));
        check('the tree shows Serilog (4.0.0) in App', await until(win, async () => (await packageIn('App', 'Serilog')).startsWith('Serilog (4.0.0)'), 120), await packageIn('App', 'Serilog'));
    });
} finally {
    await app.close();
    await cpm.feed.close();
}
