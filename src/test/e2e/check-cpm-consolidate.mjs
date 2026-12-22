// manual-testing.md, Central Package Management, Consolidate, on a copy of src/__fixtures__/central-packages/cpm whose packages come from a local
// feed (cpm-lib.mjs) where Polly's newest version is the central 8.1.0 and Newtonsoft.Json's is 13.0.3 (Consolidate takes the newest):
// - the solution manager's Consolidate tab lists Newtonsoft.Json (App v13.0.1, Override v13.0.2 (override)) and Polly (App v8.1.0, Legacy v8.0.0)
// - Consolidate Newtonsoft.Json, Cancel: nothing changes; again, Consolidate: asked once, Directory.Packages.props has 13.0.3 and Override's
//   VersionOverride is gone
// - Consolidate Polly: Legacy's Version attribute becomes 8.1.0 (dotnet add package), Packages.Extra.props stays as it was (same version)
import { openSolutionExplorer, settle, modal, part, check, clearToasts, openNuGetManager } from './lib.mjs';
import { FEED, prepareCpm, launch, until, openTab, selectPackage, button, text, packageRow, projectVersions } from './cpm-lib.mjs';

const cpm = await prepareCpm({ packages: { ...FEED, Polly: ['8.0.0', '8.1.0'] } });
const files = () => ['Directory.Packages.props', 'Packages.Extra.props', 'App/App.csproj', 'Override/Override.csproj', 'Legacy/Legacy.csproj'].map(cpm.read).join('\n----\n');
const { app, win } = await launch(cpm.ws);
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    const manager = await openNuGetManager(win);
    await openTab(win, manager, 'Consolidate');
    const tick = async id => { await packageRow(manager, id).getByRole('checkbox').evaluate(e => e.click()); await win.waitForTimeout(300); };

    await part('the Consolidate tab', async () => {
        await until(win, async () => /Newtonsoft\.Json/.test(await text(manager)) && /Polly/.test(await text(manager)), 30);
        const body = await text(manager);
        check('Consolidate lists Newtonsoft.Json and Polly', /Newtonsoft\.Json/.test(body) && /Polly/.test(body), body.slice(0, 800));
        check('and not Serilog (one version)', !/Serilog/.test(body.split(/Select a package|Package Details/)[0]), body.slice(0, 800));
        await selectPackage(win, manager, 'Newtonsoft.Json');
        const newtonsoft = await projectVersions(manager, ['App', 'Override']);
        check('Newtonsoft.Json: App v13.0.1, Override v13.0.2 (override)', newtonsoft.App === 'v13.0.1' && newtonsoft.Override === 'v13.0.2 (override)', JSON.stringify(newtonsoft));
        await selectPackage(win, manager, 'Polly');
        const polly = await projectVersions(manager, ['App', 'Legacy']);
        check('Polly: App v8.1.0, Legacy v8.0.0', polly.App === 'v8.1.0' && polly.Legacy === 'v8.0.0', JSON.stringify(polly));
    });

    await part('Newtonsoft.Json: Cancel, then Consolidate', async () => {
        const before = files();
        await tick('Newtonsoft.Json');
        await button(manager, 'Consolidate (1)').click();
        const question = await modal(win, 30);
        check('the confirmation names Newtonsoft.Json 13.0.3 and the removed override', !!question && /Consolidate Newtonsoft\.Json to 13\.0\.3\?/.test(question.text) && /Override: VersionOverride 13\.0\.2 removed/.test(question.text), question?.text);
        await question?.press('Cancel');
        await win.waitForTimeout(3000); // deliberate: Cancel writes nothing, so there is no state to wait for; no file may change after it
        check('Cancel changes nothing', files() === before);
        await clearToasts(win);
        // The tick may have stayed after Cancel
        await until(win, async () => /Newtonsoft\.Json/.test(await text(manager)), 30);
        if (!/Consolidate \(1\)/.test(await text(manager))) await tick('Newtonsoft.Json');
        await button(manager, 'Consolidate (1)').click();
        let questions = 0;
        const end = Date.now() + 60000;
        while (Date.now() < end) {
            const again = await modal(win, 2);
            if (again) { questions++; await again.press('Consolidate'); continue; }
            if (/<PackageVersion Include="Newtonsoft\.Json" Version="13\.0\.3" \/>/.test(cpm.read('Directory.Packages.props')) && !/VersionOverride/.test(cpm.read('Override/Override.csproj'))) break;
        }
        check('asked once', questions === 1, String(questions));
        check('Directory.Packages.props has Newtonsoft.Json 13.0.3', /<PackageVersion Include="Newtonsoft\.Json" Version="13\.0\.3" \/>/.test(cpm.read('Directory.Packages.props')), cpm.read('Directory.Packages.props'));
        check('Override\'s VersionOverride is gone', /<PackageReference Include="Newtonsoft\.Json" \/>/.test(cpm.read('Override/Override.csproj')), cpm.read('Override/Override.csproj'));
        await win.waitForTimeout(3000);
        await clearToasts(win);
    });

    await part('Polly: Legacy by dotnet add package, the central version as it is', async () => {
        const extra = cpm.read('Packages.Extra.props');
        await until(win, async () => /Polly/.test(await text(manager)) && !/Newtonsoft\.Json/.test((await text(manager)).split(/Select a package|Package Details/)[0]), 60);
        await tick('Polly');
        await button(manager, 'Consolidate (1)').click();
        const question = await modal(win, 5);
        if (question) { console.log(`Consolidate Polly asked: ${question.text}`); await question.press('Consolidate'); }
        check('Legacy\'s Version attribute becomes 8.1.0', await until(win, async () => /<PackageReference Include="Polly" Version="8\.1\.0" \/>/.test(cpm.read('Legacy/Legacy.csproj')), 120), cpm.read('Legacy/Legacy.csproj'));
        check('Packages.Extra.props stays as it was (Polly is 8.1.0 there already)', cpm.read('Packages.Extra.props') === extra, cpm.read('Packages.Extra.props'));
        check('the Consolidate tab has nothing left', await until(win, async () => /No packages need consolidation/.test(await text(manager)), 60), (await text(manager)).slice(0, 600));
        await clearToasts(win);
    });

    await part('Polly with a newer version: the central version changes too', async () => {
        // Legacy back at 8.0.0 and Polly 8.2.0 published: Consolidate takes 8.2.0, which differs from the central 8.1.0
        cpm.write('Legacy/Legacy.csproj', cpm.read('Legacy/Legacy.csproj').replace('Version="8.1.0"', 'Version="8.0.0"'));
        await cpm.pack('Polly', '8.2.0');
        await win.waitForTimeout(3000);
        await manager.locator('span[title="Refresh"] button').click();
        check('Polly is listed again', await until(win, async () => /Polly/.test((await text(manager)).split(/Select a package|Package Details/)[0]), 90), (await text(manager)).slice(0, 600));
        await tick('Polly');
        await button(manager, 'Consolidate (1)').click();
        const question = await modal(win, 30);
        check('the confirmation names Polly 8.2.0', !!question && /Polly/.test(question.text) && /8\.2\.0/.test(question.text), question?.text);
        await question?.press('Consolidate');
        check('Packages.Extra.props gets Polly 8.2.0', await until(win, async () => /<PackageVersion Include="Polly" Version="8\.2\.0" \/>/.test(cpm.read('Packages.Extra.props')), 60), cpm.read('Packages.Extra.props'));
        check('Legacy gets 8.2.0', await until(win, async () => /<PackageReference Include="Polly" Version="8\.2\.0" \/>/.test(cpm.read('Legacy/Legacy.csproj')), 120), cpm.read('Legacy/Legacy.csproj'));
        check('Directory.Packages.props gets no Polly', !/Polly/.test(cpm.read('Directory.Packages.props')));
    });
} finally { await app.close(); cpm.feed.close(); }
