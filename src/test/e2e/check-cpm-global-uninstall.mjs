// manual-testing.md, Central Package Management, global packages and uninstall, on a copy of src/__fixtures__/central-packages/cpm whose packages
// come from a local feed (cpm-lib.mjs):
// - Update Selected with two central packages (Newtonsoft.Json, Serilog) that reach another project asks once and writes both: on App's
//   Updates tab (OptOut uses both too); the solution's tab selects every project of a package, so it reaches no other and asks nothing
// - Uninstall Microsoft.SourceLink.GitHub on App: the question names App, GlobalOnly and Override; Remove from This Project Only adds
//   <GlobalPackageReference Remove="..." /> to App.csproj only
// - Install of the global package on OptOut takes its opt-out back (the Remove item goes)
// - Remove for All Projects deletes the GlobalPackageReference from Directory.Packages.props
// - Uninstall Polly from App asks whether to remove its now unused PackageVersion: Cancel keeps it in Packages.Extra.props; Uninstall of Serilog
//   from OptOut and then App, answered with Remove, takes its PackageVersion out of Directory.Packages.props
import { openSolutionExplorer, settle, modal, part, check, clearToasts } from './lib.mjs';
import { prepareCpm, launch, until, closeEditors, openProjectManager, openTab, selectPackage, button, text, packageRow, search } from './cpm-lib.mjs';

const SOURCELINK = 'Microsoft.SourceLink.GitHub';
// OptOut uses the central Newtonsoft.Json too: an update of Newtonsoft.Json and Serilog from App reaches it with both
const cpm = await prepareCpm({ files: { 'OptOut/OptOut.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n\n  <ItemGroup>\n    <PackageReference Include="Serilog" />\n    <PackageReference Include="Newtonsoft.Json" />\n    <GlobalPackageReference Remove="Microsoft.SourceLink.GitHub" />\n  </ItemGroup>\n\n</Project>\n' } });
const { app, win } = await launch(cpm.ws);
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    await clearToasts(win);

    await part('Update Selected with two central packages', async () => {
        // In the solution's manager every project of a package is selected, so nothing else is reached and nothing is asked; App's
        // Updates tab reaches OptOut with both packages: one question for the two
        const manager = await openProjectManager(win, tree, 'App');
        await openTab(win, manager, 'Updates');
        for (const id of ['Newtonsoft.Json', 'Serilog']) {
            await packageRow(manager, id).getByRole('checkbox').evaluate(e => e.click());
            await win.waitForTimeout(300);
        }
        check('two packages ticked', await until(win, async () => /Update Selected \(2\)/.test(await text(manager)), 10), (await text(manager)).slice(0, 600));
        await button(manager, 'Update Selected (2)').click();
        const texts = [];
        // Every question that comes is counted and answered with Update All Projects
        const end = Date.now() + 60000;
        while (Date.now() < end) {
            const question = await modal(win, 2);
            if (question) { texts.push(question.text); await question.press('Update All Projects').catch(() => question.press('OK')); continue; }
            const props = cpm.read('Directory.Packages.props');
            if (/Include="Serilog" Version="4\.0\.0"/.test(props) && /Include="Newtonsoft\.Json" Version="13\.0\.3"/.test(props)) break;
        }
        check('Update Selected asks once, for both packages', texts.length === 1 && /Change the central versions of 2 packages\?/.test(texts[0]) && /OptOut/.test(texts[0]), JSON.stringify(texts));
        const props = cpm.read('Directory.Packages.props');
        check('Directory.Packages.props has Serilog 4.0.0 and Newtonsoft.Json 13.0.3', /Include="Serilog" Version="4\.0\.0"/.test(props) && /Include="Newtonsoft\.Json" Version="13\.0\.3"/.test(props), props);
        check('OptOut gets no VersionOverride', !/VersionOverride/.test(cpm.read('OptOut/OptOut.csproj')));
        await win.waitForTimeout(3000);
        await clearToasts(win);
        await closeEditors(win);
    });

    await part('Remove the global package from App only', async () => {
        const props = cpm.read('Directory.Packages.props');
        const manager = await openProjectManager(win, tree, 'App');
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, SOURCELINK);
        await button(manager, 'Uninstall').click();
        const question = await modal(win, 30);
        check('the question names App, GlobalOnly and Override', !!question && /It applies to App, GlobalOnly, Override\./.test(question.text), question?.text);
        check('it offers Remove for All Projects and Remove from This Project Only', !!question && /Remove for All Projects/.test(question.text) && /Remove from This Project Only/.test(question.text), question?.text);
        await question?.press('Remove from This Project Only');
        check('App.csproj gets <GlobalPackageReference Remove=... />', await until(win, async () => /<GlobalPackageReference Remove="Microsoft\.SourceLink\.GitHub" \/>/.test(cpm.read('App/App.csproj')), 60), cpm.read('App/App.csproj'));
        check('the other projects and Directory.Packages.props are not changed', !/GlobalPackageReference/.test(cpm.read('GlobalOnly/GlobalOnly.csproj') + cpm.read('Override/Override.csproj')) && cpm.read('Directory.Packages.props') === props);
        await win.waitForTimeout(3000);
        await clearToasts(win);
        await closeEditors(win);
    });

    await part('Install on OptOut takes its opt-out back', async () => {
        const manager = await openProjectManager(win, tree, 'OptOut');
        await search(win, manager, 'SourceLink');
        await selectPackage(win, manager, SOURCELINK);
        await button(manager, 'Install').click();
        const question = await modal(win, 5);
        if (question) { console.log(`Install on OptOut asked: ${question.text}`); await question.press('Update All Projects').catch(() => {}); }
        check('OptOut.csproj loses its GlobalPackageReference Remove', await until(win, async () => !/GlobalPackageReference/.test(cpm.read('OptOut/OptOut.csproj')), 60), cpm.read('OptOut/OptOut.csproj'));
        check('and gets no PackageReference of it', !/SourceLink/.test(cpm.read('OptOut/OptOut.csproj')), cpm.read('OptOut/OptOut.csproj'));
        check('the global package stays in Directory.Packages.props', /<GlobalPackageReference Include="Microsoft\.SourceLink\.GitHub" Version="8\.0\.0" \/>/.test(cpm.read('Directory.Packages.props')));
        await win.waitForTimeout(3000);
        await clearToasts(win);
        await closeEditors(win);
    });

    await part('Remove the global package for all projects', async () => {
        const manager = await openProjectManager(win, tree, 'GlobalOnly');
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, SOURCELINK);
        await button(manager, 'Uninstall').click();
        const question = await modal(win, 30);
        check('the question comes', !!question && /global package/.test(question.text), question?.text);
        await question?.press('Remove for All Projects');
        check('Directory.Packages.props loses the GlobalPackageReference', await until(win, async () => !/GlobalPackageReference/.test(cpm.read('Directory.Packages.props')), 60), cpm.read('Directory.Packages.props'));
        await win.waitForTimeout(3000);
        await clearToasts(win);
        await closeEditors(win);
    });

    const uninstall = async (project, id) => {
        const manager = await openProjectManager(win, tree, project);
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, id);
        await button(manager, 'Uninstall').click();
    };

    await part('Uninstall Polly from App: Cancel keeps its PackageVersion', async () => {
        await uninstall('App', 'Polly');
        const question = await modal(win, 60);
        check('asks whether to remove the unused PackageVersion', !!question && /No project uses Polly any more\. Remove its version from Packages\.Extra\.props\?/.test(question.text), question?.text);
        await question?.press('Cancel');
        check('App.csproj loses Polly', await until(win, async () => !/Polly/.test(cpm.read('App/App.csproj')), 30), cpm.read('App/App.csproj'));
        await win.waitForTimeout(2000); // deliberate: Cancel removes nothing from the props file, so there is no state to wait for
        check('Packages.Extra.props keeps Polly', /<PackageVersion Include="Polly" Version="8\.1\.0" \/>/.test(cpm.read('Packages.Extra.props')), cpm.read('Packages.Extra.props'));
        await win.waitForTimeout(2000);
        await clearToasts(win);
        await closeEditors(win);
    });

    await part('Uninstall Serilog from OptOut, then App: Remove takes its PackageVersion out', async () => {
        await uninstall('OptOut', 'Serilog');
        check('no question while App still uses Serilog', !await modal(win, 8));
        check('OptOut.csproj loses Serilog', await until(win, async () => !/Serilog/.test(cpm.read('OptOut/OptOut.csproj')), 30), cpm.read('OptOut/OptOut.csproj'));
        await win.waitForTimeout(2000); // deliberate: lets the uninstall's notification come before the toasts are cleared (input; the checks below wait for theirs)
        await clearToasts(win);
        await closeEditors(win);
        await uninstall('App', 'Serilog');
        const question = await modal(win, 60);
        check('then it asks', !!question && /No project uses Serilog any more\. Remove its version from Directory\.Packages\.props\?/.test(question.text), question?.text);
        await question?.press('Remove');
        check('Directory.Packages.props loses Serilog', await until(win, async () => !/Serilog/.test(cpm.read('Directory.Packages.props')), 30), cpm.read('Directory.Packages.props'));
        check('App.csproj loses Serilog', !/Serilog/.test(cpm.read('App/App.csproj')), cpm.read('App/App.csproj'));
    });
} finally { await app.close(); cpm.feed.close(); }
