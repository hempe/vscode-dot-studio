// manual-testing.md, Central Package Management, review fixes, on copies of src/__fixtures__/central-packages/cpm whose packages come from a local
// feed (cpm-lib.mjs) (the Versions.props part is in check-cpm-watching.mjs):
// - a <PackageReference Include="Serilog" /> in GlobalOnly/Directory.Build.props: Set for This Project Only is not offered for Serilog on
//   GlobalOnly, neither under Install nor in the confirmation of another version (Cancel there writes nothing)
// - with a multi-targeted project in the solution (GlobalOnly: net8.0;net10.0), Uninstall of Polly from its last user (App) does not ask to
//   remove its PackageVersion, which stays in Packages.Extra.props
// Not covered: closing the solution and opening another leaves no watcher of the first behind (nothing in the window shows a watcher).
import { openSolutionExplorer, settle, modal, part, check } from './lib.mjs';
import { prepareCpm, launch, until, openProjectManager, openTab, selectPackage, chooseVersion, button, text } from './cpm-lib.mjs';

await part('PackageReference from Directory.Build.props', async () => {
    const cpm = await prepareCpm({
        // Directory.Build.props of GlobalOnly's folder imports the one above it (none here) and adds Serilog
        files: { 'GlobalOnly/Directory.Build.props': '<Project>\n  <ItemGroup>\n    <PackageReference Include="Serilog" />\n  </ItemGroup>\n</Project>\n' },
    });
    const before = ['Directory.Packages.props', 'GlobalOnly/GlobalOnly.csproj', 'GlobalOnly/Directory.Build.props', 'App/App.csproj'].map(cpm.read).join('\n');
    const { app, win } = await launch(cpm.ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const manager = await openProjectManager(win, tree, 'GlobalOnly');
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, 'Serilog');
        check('GlobalOnly\'s manager lists Serilog (from Directory.Build.props)', /Serilog/.test(await text(manager)));
        check('no Set for This Project Only under Install', await button(manager, 'Install').count() === 1 && await button(manager, 'Set for This Project Only').count() === 0);
        await chooseVersion(win, manager, '4.0.0');
        await button(manager, 'Install').click();
        const question = await modal(win, 30);
        check('the confirmation names App and OptOut', !!question && /App/.test(question.text) && /OptOut/.test(question.text), question?.text);
        check('the confirmation offers no Set for This Project Only', !!question && !/Set for This Project Only/.test(question.text) && /Update All Projects/.test(question.text), question?.text);
        await question?.press('Cancel');
        await win.waitForTimeout(3000);
        check('Cancel writes nothing', ['Directory.Packages.props', 'GlobalOnly/GlobalOnly.csproj', 'GlobalOnly/Directory.Build.props', 'App/App.csproj'].map(cpm.read).join('\n') === before);
    } finally { await app.close(); cpm.feed.close(); }
});

await part('a multi-targeted project', async () => {
    const cpm = await prepareCpm({
        files: { 'GlobalOnly/GlobalOnly.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFrameworks>net8.0;net10.0</TargetFrameworks>\n  </PropertyGroup>\n\n</Project>\n' },
    });
    const extra = cpm.read('Packages.Extra.props');
    const { app, win } = await launch(cpm.ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const manager = await openProjectManager(win, tree, 'App');
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, 'Polly');
        await button(manager, 'Uninstall').click();
        check('App.csproj loses Polly', await until(win, async () => !/Polly/.test(cpm.read('App/App.csproj')), 60), cpm.read('App/App.csproj'));
        const question = await modal(win, 8);
        check('no question about the unused PackageVersion', !question, question?.text);
        check('Packages.Extra.props keeps Polly', cpm.read('Packages.Extra.props') === extra, cpm.read('Packages.Extra.props'));
    } finally { await app.close(); cpm.feed.close(); }
});
