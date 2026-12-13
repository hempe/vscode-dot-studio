// manual-testing.md, Central Package Management, what is shown and the NuGet webview, on a copy of src/__fixtures__/central-packages/cpm whose
// packages come from a local feed (cpm-lib.mjs: SourceLink has no newer version there, the others have):
// - the tree: App's Packages show Newtonsoft.Json (13.0.1), Polly (8.1.0), Serilog (3.1.1) and Microsoft.SourceLink.GitHub (8.0.0, global);
//   Override shows Newtonsoft.Json (13.0.2, override); GlobalOnly's Packages only the global package; OptOut no global package
// - the solution's manager: no "Unknown" anywhere; Updates lists the packages with newer versions and not SourceLink; the global badge; the
//   project list shows v13.0.1 for App and v13.0.2 (override) for Override; the note names Directory.Packages.props, "used by App" and
//   "Override sets its own version"
// - App's manager: the global badge; Set for This Project Only for Serilog, not for the global package; Legacy's: not for Polly; Set for This
//   Project Only writes VersionOverride into App.csproj without a question, OptOut keeps the central version
// - a project the SDK cannot evaluate (an Import of a missing file) shows "version not known" and nothing in Updates
// Not covered: the GIF docs/images/central-packages.gif (a person compares it).
import { openSolutionExplorer, expandPath, rowInfo, rows, settle, openNuGetManager, modal, part, check } from './lib.mjs';
import { prepareCpm, launch, until, closeEditors, openProjectManager, openTab, selectPackage, chooseVersion, button, projectVersions, text } from './cpm-lib.mjs';

const under = async (tree, parentName) => {
    // The rows below a row (deeper than it, up to the next row of its depth)
    const all = await rows(tree);
    const at = all.findIndex(r => r.name === parentName || r.name.startsWith(`${parentName}`));
    if (at < 0) return [];
    const out = [];
    for (const r of all.slice(at + 1)) { if (r.depth <= all[at].depth) break; out.push(r.name); }
    return out;
};

await part('tree and solution manager', async () => {
    const cpm = await prepareCpm();
    const before = { props: cpm.read('Directory.Packages.props'), app: cpm.read('App/App.csproj') };
    const { app, win } = await launch(cpm.ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        await expandPath(win, tree, ['Central', 'App', 'Dependencies', 'Packages']);
        for (const name of ['Newtonsoft.Json (13.0.1)', 'Polly (8.1.0)', 'Serilog (3.1.1)', 'Microsoft.SourceLink.GitHub (8.0.0, global)']) {
            check(`App's Packages show ${name}`, await until(win, async () => !!await rowInfo(tree, name), 30), JSON.stringify(await under(tree, 'Packages')));
        }
        await expandPath(win, tree, ['Override', 'Dependencies', 'Packages']);
        check('Override shows Newtonsoft.Json (13.0.2, override)', await until(win, async () => !!await rowInfo(tree, 'Newtonsoft.Json (13.0.2, override)'), 30), JSON.stringify((await rows(tree)).map(r => r.name)));
        // The other projects one at a time: closed again so that "Packages" names one row
        await win.keyboard.press('ArrowLeft');
        for (const name of ['App', 'Override']) { await tree.locator('.tree-node').filter({ has: tree.locator(`xpath=.//*[normalize-space(.)="${name}"]`) }).first().click(); await win.keyboard.press('ArrowLeft'); }
        await expandPath(win, tree, ['GlobalOnly', 'Dependencies']);
        const globalDeps = await under(tree, 'Dependencies');
        check('GlobalOnly has a Dependencies node with Packages', globalDeps.some(n => n.startsWith('Packages')), JSON.stringify(globalDeps));
        await expandPath(win, tree, ['Packages']);
        await settle(win, tree);
        const globalOnly = (await under(tree, 'Packages')).filter(n => !/^(Analyzers|Frameworks)/.test(n));
        check('GlobalOnly\'s Packages has only the global package', globalOnly.length === 1 && /^Microsoft\.SourceLink\.GitHub \(8\.0\.0, global\)/.test(globalOnly[0]), JSON.stringify(globalOnly));
        await tree.locator('.tree-node').filter({ has: tree.locator('xpath=.//*[normalize-space(.)="GlobalOnly"]') }).first().click();
        await win.keyboard.press('ArrowLeft');
        await expandPath(win, tree, ['OptOut', 'Dependencies', 'Packages']);
        await settle(win, tree);
        const optOut = await under(tree, 'Packages');
        check('OptOut shows Serilog and no global package', optOut.some(n => n.startsWith('Serilog (3.1.1)')) && !optOut.some(n => /SourceLink/.test(n)), JSON.stringify(optOut));

        const manager = await openNuGetManager(win);
        check('the solution\'s manager opens', !!manager);
        await openTab(win, manager, 'Installed');
        await until(win, async () => /Serilog/.test(await text(manager)) && /by Feed Author/.test(await text(manager)), 60);
        let body = await text(manager);
        check('Installed lists the four packages', ['Newtonsoft.Json', 'Polly', 'Serilog', 'Microsoft.SourceLink.GitHub'].every(id => body.includes(id)), body.slice(0, 800));
        check('Installed: no "Unknown"', !/Unknown/i.test(body), body.slice(0, 1200));
        check('the global badge on Microsoft.SourceLink.GitHub', /Microsoft\.SourceLink\.GitHub\s*global/.test(body), body.slice(0, 800));
        await selectPackage(win, manager, 'Newtonsoft.Json');
        await until(win, async () => /v13\.0\.2 \(override\)/.test(await text(manager)), 20);
        const versions = await projectVersions(manager, ['App', 'Override']);
        check('the project list shows v13.0.1 for App and v13.0.2 (override) for Override', versions.App === 'v13.0.1' && versions.Override === 'v13.0.2 (override)', JSON.stringify(versions));
        body = await text(manager);
        check('the note names Directory.Packages.props, used by App, and Override sets its own version',
            /Version set centrally in Directory\.Packages\.props, used by App\./.test(body) && /Override sets its own version \(VersionOverride\)/.test(body), body.slice(-1500));
        check('details: no "Unknown"', !/Unknown/i.test(body), body.slice(-1500));
        await openTab(win, manager, 'Updates');
        await until(win, async () => /Updates \(\d+\)/.test(await text(manager)), 60);
        body = await text(manager);
        const updates = body.split(/Updates \(\d+\)/)[1] ?? '';
        check('Updates lists Newtonsoft.Json, Polly and Serilog', /Newtonsoft\.Json/.test(updates) && /Polly/.test(updates) && /Serilog/.test(updates), body.slice(0, 1200));
        check('Updates does not list Microsoft.SourceLink.GitHub (no newer version)', !/SourceLink/.test(updates.split(/Select a package|Package Details/)[0]), body.slice(0, 1200));
        check('Updates: no "Unknown"', !/Unknown/i.test(body), body.slice(0, 1200));
        check('nothing was written', cpm.read('Directory.Packages.props') === before.props && cpm.read('App/App.csproj') === before.app);
    } finally { await app.close(); cpm.feed.close(); }
});

await part('project managers and Set for This Project Only', async () => {
    const cpm = await prepareCpm();
    const props = cpm.read('Directory.Packages.props');
    const optOut = cpm.read('OptOut/OptOut.csproj');
    const { app, win } = await launch(cpm.ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        await expandPath(win, tree, ['Central']);
        let manager = await openProjectManager(win, tree, 'App');
        check('App\'s manager opens', !!manager);
        await openTab(win, manager, 'Installed');
        await until(win, async () => /SourceLink/.test(await text(manager)), 60);
        check('App\'s manager: the global badge on Microsoft.SourceLink.GitHub', /Microsoft\.SourceLink\.GitHub\s*global/.test(await text(manager)), (await text(manager)).slice(0, 800));
        await selectPackage(win, manager, 'Microsoft.SourceLink.GitHub');
        check('no Set for This Project Only for the global package', await button(manager, 'Set for This Project Only').count() === 0);
        check('the note says it is a global package', /Global package \(GlobalPackageReference in Directory\.Packages\.props\)/.test(await text(manager)), (await text(manager)).slice(-1200));
        await selectPackage(win, manager, 'Serilog');
        check('Set for This Project Only for Serilog on App', await until(win, async () => await button(manager, 'Set for This Project Only').count() === 1, 10));
        check('the note names Directory.Packages.props', /Version set centrally in Directory\.Packages\.props/.test(await text(manager)), (await text(manager)).slice(-1200));
        await chooseVersion(win, manager, '4.0.0');
        await button(manager, 'Set for This Project Only').click();
        check('App.csproj gets VersionOverride="4.0.0"', await until(win, async () => /<PackageReference Include="Serilog" VersionOverride="4\.0\.0" \/>/.test(cpm.read('App/App.csproj')), 60), cpm.read('App/App.csproj'));
        check('without a question', !await modal(win, 1));
        check('Directory.Packages.props and OptOut keep the central version', cpm.read('Directory.Packages.props') === props && cpm.read('OptOut/OptOut.csproj') === optOut);
        await closeEditors(win);

        manager = await openProjectManager(win, tree, 'Legacy');
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, 'Polly');
        check('no Set for This Project Only for Polly on Legacy (CPM off)', await button(manager, 'Set for This Project Only').count() === 0 && await button(manager, 'Install').count() === 1);
    } finally { await app.close(); cpm.feed.close(); }
});

await part('a project the SDK cannot evaluate', async () => {
    const cpm = await prepareCpm();
    // Added after the restore: the SDK cannot evaluate it (an Import of a file that is not there)
    cpm.write('Broken/Broken.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n  <Import Project="missing.props" />\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include="Serilog" />\n  </ItemGroup>\n</Project>\n');
    cpm.write('Central.slnx', cpm.read('Central.slnx').replace('<Project Path="GlobalOnly', '<Project Path="Broken/Broken.csproj" />\n  <Project Path="GlobalOnly'));
    const { app, win } = await launch(cpm.ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const manager = await openNuGetManager(win);
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, 'Serilog');
        await until(win, async () => /version not known/.test(await text(manager)), 30);
        const versions = await projectVersions(manager, ['Broken', 'App']);
        check('Broken shows "version not known" for Serilog', versions.Broken === 'version not known', JSON.stringify(versions));
        await openTab(win, manager, 'Updates');
        await selectPackage(win, manager, 'Serilog');
        const inUpdates = await projectVersions(manager, ['Broken', 'App', 'OptOut']);
        check('Updates still offers Serilog (App, OptOut) and shows Broken as not known', inUpdates.App === 'v3.1.1' && inUpdates.Broken === 'version not known', JSON.stringify(inUpdates));
        // Nothing of Broken in Updates: ticking Serilog and updating would leave Broken alone; here only the list is read
        const body = await text(manager);
        check('Updates names no version of Broken', !/Broken[\s\S]{0,20}v\d/.test(body), body.slice(-1200));
    } finally { await app.close(); cpm.feed.close(); }
});
