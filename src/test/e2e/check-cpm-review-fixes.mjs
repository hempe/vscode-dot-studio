// manual-testing.md, Central Package Management, review fixes, on copies of src/__fixtures__/central-packages/cpm whose packages come from a local
// feed (cpm-lib.mjs) (the Versions.props part is in check-cpm-watching.mjs):
// - a <PackageReference Include="Serilog" /> in GlobalOnly/Directory.Build.props: Set for This Project Only is not offered for Serilog on
//   GlobalOnly, neither under Install nor in the confirmation of another version (Cancel there writes nothing)
// - with a multi-targeted project in the solution (GlobalOnly: net8.0;net10.0), Uninstall of Polly from its last user (App) does not ask to
//   remove its PackageVersion, which stays in Packages.Extra.props
// - closing the solution and opening another (Open Solution... > Browse... to Other/Other.slnx, whose own Directory.Packages.props cuts it off from the
//   first's) leaves no watcher of the first behind: counted in the extension's log (debug level, each evaluation logs "Evaluating
//   <project>"), an edit of the first's Packages.Extra.props (watched only for the first solution) starts no evaluation at all, and an edit of
//   its Directory.Packages.props none of the first solution's projects; no log line names the first solution or its projects
import { join } from 'node:path';
import { openSolutionExplorer, settle, modal, part, check, runCommand, pickQuick, answerFileDialog, rows, appFramework } from './lib.mjs';
import { prepareCpm, launch, until, openProjectManager, openTab, selectPackage, chooseVersion, button, text, DEBUG_LOG, extensionLog, isEvaluation, logQuiet } from './cpm-lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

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
        check('no Set for This Project Only under Update', await button(manager, 'Update').count() === 1 && await button(manager, 'Set for This Project Only').count() === 0);
        await chooseVersion(win, manager, '4.0.0');
        await button(manager, 'Update').click();
        const question = await modal(win, 30);
        check('the confirmation names App and OptOut', !!question && /App/.test(question.text) && /OptOut/.test(question.text), question?.text);
        check('the confirmation offers no Set for This Project Only', !!question && !/Set for This Project Only/.test(question.text) && /Update All Projects/.test(question.text), question?.text);
        await question?.press('Cancel');
        await win.waitForTimeout(3000); // deliberate: Cancel writes nothing, so there is no state to wait for; no file may change after it
        check('Cancel writes nothing', ['Directory.Packages.props', 'GlobalOnly/GlobalOnly.csproj', 'GlobalOnly/Directory.Build.props', 'App/App.csproj'].map(cpm.read).join('\n') === before);
    } finally { await app.close(); cpm.feed.close(); }
});

await part('a multi-targeted project', async () => {
    const cpm = await prepareCpm({
        files: { 'GlobalOnly/GlobalOnly.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFrameworks>net8.0;${tfm}</TargetFrameworks>\n  </PropertyGroup>\n\n</Project>\n` },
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

await part('no watcher of the first solution left after opening another', async () => {
    const cpm = await prepareCpm({
        files: {
            'Other/Other.slnx': '<Solution>\n  <Project Path="Lib/Lib.csproj" />\n</Solution>\n',
            'Other/Lib/Lib.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n',
            // The nearest Directory.Packages.props wins: Other's projects get nothing from the first's files
            'Other/Directory.Packages.props': '<Project>\n  <PropertyGroup>\n    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>\n  </PropertyGroup>\n</Project>\n',
        },
    });
    const log = () => extensionLog(cpm.ws);
    const first = ['App', 'GlobalOnly', 'Legacy', 'OptOut', 'Override'];
    const namesFirst = line => /Central\.slnx/.test(line) || first.some(name => line.includes(`${name}.csproj`));
    const { app, win } = await launch(cpm.ws, { args: DEBUG_LOG });
    try {
        let tree = await openSolutionExplorer(win);
        await settle(win, tree);
        check('the first solution\'s projects are evaluated (the log has debug lines)', await until(win, async () => log().some(l => isEvaluation(l) && /App\.csproj/.test(l)), 60), log().slice(0, 5).join('\n'));
        // Its Packages.Extra.props is watched while it is open: an edit evaluates again
        await logQuiet(win, cpm.ws);
        let from = log().length;
        cpm.write('Packages.Extra.props', cpm.read('Packages.Extra.props').replace('Version="8.1.0"', 'Version="8.2.0"'));
        check('while the first solution is open, an edit of Packages.Extra.props evaluates its projects', await until(win, async () => log().slice(from).some(l => isEvaluation(l) && /App\.csproj/.test(l)), 60), log().slice(from).join('\n'));
        await logQuiet(win, cpm.ws);

        await runCommand(win, '.NET: Open Solution...');
        // Other.slnx is below the folder (the list has the solutions at the top): Browse... and the simple file dialog
        await pickQuick(win, /^Browse/, 20);
        await answerFileDialog(win, join(cpm.ws.folder, 'Other', 'Other.slnx'));
        check('Open Solution switched to Other', await until(win, async () => { tree = await openSolutionExplorer(win); return (await rows(tree))[0]?.name === 'Other'; }, 60), JSON.stringify((await rows(tree)).slice(0, 3).map(r => r.name)));
        await settle(win, tree);
        check('Other\'s project is evaluated', await until(win, async () => log().some(l => isEvaluation(l) && /Lib\.csproj/.test(l)), 60));
        await logQuiet(win, cpm.ws);

        from = log().length;
        const edits = from;
        cpm.write('Packages.Extra.props', cpm.read('Packages.Extra.props').replace('Version="8.2.0"', 'Version="8.0.0"'));
        await win.waitForTimeout(15000); // deliberate: no evaluation may start after the edit (one would within a few seconds); nothing to wait for
        let after = log().slice(from);
        check('an edit of the first\'s Packages.Extra.props starts no evaluation', !after.some(isEvaluation), after.join('\n'));

        from = log().length;
        cpm.write('Directory.Packages.props', cpm.read('Directory.Packages.props').replace('Include="Serilog" Version="3.1.1"', 'Include="Serilog" Version="4.0.0"'));
        await win.waitForTimeout(15000); // deliberate: none of the first solution's projects may be evaluated after the edit; nothing to wait for
        await logQuiet(win, cpm.ws);
        after = log().slice(from);
        console.log(`after the edit of the first's Directory.Packages.props:\n${after.map(l => `  ${l.slice(0, 220)}`).join('\n')}`);
        check('an edit of the first\'s Directory.Packages.props evaluates none of the first solution\'s projects', !after.some(l => isEvaluation(l) && namesFirst(l)), after.filter(isEvaluation).join('\n'));
        const sinceEdits = log().slice(edits);
        check('no log line names the first solution or its projects after the two edits', !sinceEdits.some(namesFirst), sinceEdits.filter(namesFirst).join('\n'));
        check('the Solution Explorer still shows Other', (await rows(tree))[0]?.name === 'Other', JSON.stringify((await rows(tree)).slice(0, 3).map(r => r.name)));
    } finally { await app.close(); cpm.feed.close(); }
});
