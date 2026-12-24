// NuGet manager, Block Updates / Allow Updates (right-click a package in Installed or Updates), on a copy of src/__fixtures__/central-packages/cpm
// whose packages come from a local feed (cpm-lib.mjs), in every place a version is written:
// - the solution's manager > Installed > right-click Serilog (central 3.1.1, used by App and OptOut) > Block Updates: Cancel writes nothing; the question names App and
//   OptOut; Directory.Packages.props gets Version="[3.1.1]"; the row gets a lock, the details say it is blocked, Updates no longer lists Serilog;
//   the menu then offers Allow Updates only, which writes 3.1.1 back (Updates lists it again)
// - a central version written as a property ($(SerilogVersion)): Block Updates writes the property's definition, [3.1.1], Allow Updates 3.1.1
// - Legacy's manager (CPM off, #79): Installed and Updates show its own 8.0.0 (not the central 8.1.0); Block Updates from the Updates tab writes
//   Version="[8.0.0]" into Legacy.csproj without a question; Allow Updates from Installed writes 8.0.0 back
// - Override's manager: Block Updates on its VersionOverride writes VersionOverride="[13.0.2]", the central version stays; Allow Updates writes 13.0.2
// - the solution's manager: Block Updates on Polly writes [8.1.0] into the imported Packages.Extra.props (App) and [8.0.0] into Legacy.csproj; on the
//   GlobalPackageReference SourceLink it asks and writes Version="[8.0.0]" there; the solution builds with the exact versions
// - Update Selected in the solution's manager with Serilog blocked and Newtonsoft.Json written as [13.0.1,13.0.3): the details name the range and
//   offer only 13.0.1 and 13.0.2; Serilog stays, Newtonsoft.Json goes to 13.0.2 (the newest inside the range, as Visual Studio offers; the list
//   shows "v13.0.1 → v13.0.2"), Polly goes to 8.2.0 in App's Packages.Extra.props while the blocked Legacy keeps [8.0.0]; the solution builds
// - Legacy made multi-target with Polly 8.0.0 for net8.0 and 8.1.0 for net10.0 (ItemGroups with a Condition, one Version as an element):
//   Block Updates makes each exact, [8.0.0] and [8.1.0] (dotnet add package wrote [8.0.0] into both), Allow Updates writes both back
import { openSolutionExplorer, openNuGetManager, contextMenuOn, settle, modal, part, check, clearToasts, sh, toasts, appFramework } from './lib.mjs';
import { prepareCpm, launch, until, closeEditors, openProjectManager, openTab, packageRow, selectPackage, button, text } from './cpm-lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

// Legacy is made multi-target (net8.0;net10.0) in the last part: the net10.0 targeting packs on the feed too
const cpm = await prepareCpm();
const { app, win } = await launch(cpm.ws);
const props = () => cpm.read('Directory.Packages.props');
const originalProps = props();
const originalExtra = cpm.read('Packages.Extra.props');
const originalLegacy = cpm.read('Legacy/Legacy.csproj');

/** The labels of a package row's context menu (closed again) */
async function rowMenu(row) {
    await row.click({ button: 'right' });
    const menu = win.locator('.context-view .monaco-menu:visible').first();
    await menu.waitFor({ timeout: 8000 });
    const labels = (await menu.locator('.action-item .action-label').allInnerTexts()).map(label => label.trim()).filter(Boolean);
    await win.keyboard.press('Escape');
    await win.waitForTimeout(300);
    return labels;
}

/** The ids listed on the Updates tab */
const updateIds = async manager => (await manager.locator('[role="option"] span[style*="font-weight: 500"]').allInnerTexts()).map(id => id.trim());

/** Answers a question when one comes (a change that reaches several projects asks; one project does not) */
async function answerIfAsked(label, seconds = 5) {
    const question = await modal(win, seconds);
    if (question) await question.press(label);
    return question;
}

/** `dotnet build` of the solution: what was written restores and builds */
const builds = async () => {
    const out = await sh(cpm.ws, 'dotnet build Central.slnx --disable-build-servers -nologo -v q 2>&1');
    return { ok: /Build succeeded/i.test(out) && !/ error /i.test(out), out: out.slice(-1500) };
};

try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);

    await part('Block Updates on a central version asks, writes [3.1.1], and Allow Updates writes 3.1.1 back', async () => {
        const manager = await openNuGetManager(win);
        await openTab(win, manager, 'Installed');
        const serilog = packageRow(manager, 'Serilog');
        await serilog.waitFor({ timeout: 60000 });
        const before = await rowMenu(serilog);
        check('a package row\'s menu offers Block Updates, not Allow Updates', before.includes('Block Updates') && !before.includes('Allow Updates'), JSON.stringify(before));

        await contextMenuOn(win, serilog, ['Block Updates']);
        const first = await modal(win, 30);
        check('the question offers Cancel', !!first && first.buttons.includes('Cancel'), JSON.stringify(first?.buttons));
        await first?.press('Cancel');
        await win.waitForTimeout(1500); // deliberate: Cancel writes nothing, so there is no state to wait for; the file must still be as it was after it
        check('Cancel writes nothing', props() === originalProps, props());
        await contextMenuOn(win, serilog, ['Block Updates']);
        const question = await modal(win, 30);
        check('the question names App and OptOut', !!question && /Block updates of Serilog for every project that uses it\?/.test(question.text) && /App, OptOut/.test(question.text), question?.text);
        await question?.press('Block Updates');
        check('Directory.Packages.props: Version="[3.1.1]"', await until(win, async () => /Include="Serilog" Version="\[3\.1\.1\]"/.test(props()), 60), props());
        check('the row gets a lock', await until(win, async () => await packageRow(manager, 'Serilog').locator('.codicon-lock').count() > 0, 120));
        const lockTitle = await packageRow(manager, 'Serilog').locator('[aria-label="Updates blocked"]').first().getAttribute('title').catch(() => null);
        check('the lock\'s tooltip names the exact version [3.1.1]', /exact version \[3\.1\.1\]/.test(lockTitle ?? ''), `${lockTitle} / row: ${await packageRow(manager, 'Serilog').innerText()}`);
        await selectPackage(win, manager, 'Serilog');
        check('the details say it is blocked', /Updates are blocked: the project writes the exact version \[3\.1\.1\]/.test(await text(manager)), (await text(manager)).slice(0, 800));
        await openTab(win, manager, 'Updates');
        check('Updates no longer lists Serilog (Polly still)', await until(win, async () => { const ids = await updateIds(manager); return ids.includes('Polly') && !ids.includes('Serilog'); }, 60),
            JSON.stringify(await updateIds(manager)));

        await openTab(win, manager, 'Installed');
        const blocked = await rowMenu(packageRow(manager, 'Serilog'));
        check('blocked, the menu offers Allow Updates, not Block Updates', blocked.includes('Allow Updates') && !blocked.includes('Block Updates'), JSON.stringify(blocked));
        await contextMenuOn(win, packageRow(manager, 'Serilog'), ['Allow Updates']);
        const allow = await modal(win, 30);
        check('Allow Updates asks the same way', !!allow && /Allow updates of Serilog for every project that uses it\?/.test(allow.text), allow?.text);
        await allow?.press('Allow Updates');
        check('Directory.Packages.props: Version="3.1.1" again', await until(win, async () => /Include="Serilog" Version="3\.1\.1"/.test(props()), 60), props());
        await openTab(win, manager, 'Updates');
        check('Updates lists Serilog again', await until(win, async () => (await updateIds(manager)).includes('Serilog'), 120), JSON.stringify(await updateIds(manager)));
        await clearToasts(win);
        await closeEditors(win);
    });

    await part('a central version written as a property: blocked where the property is defined', async () => {
        cpm.write('Directory.Packages.props', originalProps
            .replace('<ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>', '<ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>\n    <SerilogVersion>3.1.1</SerilogVersion>')
            .replace('Include="Serilog" Version="3.1.1"', 'Include="Serilog" Version="$(SerilogVersion)"'));
        const manager = await openNuGetManager(win);
        await openTab(win, manager, 'Installed');
        await packageRow(manager, 'Serilog').waitFor({ timeout: 60000 });
        // The edit is seen once the projects are evaluated again
        await win.waitForTimeout(4000);
        await contextMenuOn(win, packageRow(manager, 'Serilog'), ['Block Updates']);
        const question = await modal(win, 30);
        await question?.press(question.buttons.find(b => /Block Updates|Change SerilogVersion/.test(b)) ?? 'Block Updates');
        check('the property gets the exact version: <SerilogVersion>[3.1.1]</SerilogVersion>', await until(win, async () => /<SerilogVersion>\[3\.1\.1\]<\/SerilogVersion>/.test(props()), 60), props());
        check('the PackageVersion still names the property', /Include="Serilog" Version="\$\(SerilogVersion\)"/.test(props()), props());
        check('the row gets a lock', await until(win, async () => await packageRow(manager, 'Serilog').locator('.codicon-lock').count() > 0, 120));
        await contextMenuOn(win, packageRow(manager, 'Serilog'), ['Allow Updates']);
        const allow = await modal(win, 30);
        await allow?.press(allow.buttons.find(b => /Allow Updates|Change SerilogVersion/.test(b)) ?? 'Allow Updates');
        check('Allow Updates writes <SerilogVersion>3.1.1</SerilogVersion>', await until(win, async () => /<SerilogVersion>3\.1\.1<\/SerilogVersion>/.test(props()), 60), props());
        cpm.write('Directory.Packages.props', originalProps);
        await clearToasts(win);
        await closeEditors(win);
    });

    await part('a project without CPM (#79): its own version; Block Updates from Updates writes [8.0.0], Allow Updates 8.0.0', async () => {
        const manager = await openProjectManager(win, tree, 'Legacy');
        await openTab(win, manager, 'Installed');
        const polly = packageRow(manager, 'Polly');
        await polly.waitFor({ timeout: 60000 });
        const installed = await polly.innerText();
        check('Installed shows Legacy\'s own Polly 8.0.0, not the central 8.1.0 (#79)', /8\.0\.0/.test(installed) && !/8\.1\.0/.test(installed), installed);
        await openTab(win, manager, 'Updates');
        const update = packageRow(manager, 'Polly');
        check('Updates offers v8.0.0 → v8.2.0', await until(win, async () => /v8\.0\.0 → v8\.2\.0/.test(await update.innerText({ timeout: 1000 })), 60), await update.innerText().catch(() => ''));
        const menu = await rowMenu(update);
        check('a row of Updates has Block Updates too', menu.includes('Block Updates'), JSON.stringify(menu));
        await contextMenuOn(win, update, ['Block Updates']);
        check('Legacy.csproj: Version="[8.0.0]"', await until(win, async () => /Include="Polly" Version="\[8\.0\.0\]"/.test(cpm.read('Legacy/Legacy.csproj')), 90), cpm.read('Legacy/Legacy.csproj'));
        check('no question for one project', !(await win.locator('.monaco-dialog-box').isVisible().catch(() => false)));
        check('its Updates has no Polly', await until(win, async () => /No updates available|Updates \(0\)/.test(await text(manager)), 120), (await text(manager)).slice(0, 600));
        await openTab(win, manager, 'Installed');
        check('Installed: the row has a lock', await until(win, async () => await packageRow(manager, 'Polly').locator('.codicon-lock').count() > 0, 60));
        await contextMenuOn(win, packageRow(manager, 'Polly'), ['Allow Updates']);
        check('Allow Updates: Legacy.csproj Version="8.0.0" again', await until(win, async () => /Include="Polly" Version="8\.0\.0"/.test(cpm.read('Legacy/Legacy.csproj')), 90), cpm.read('Legacy/Legacy.csproj'));
        await clearToasts(win);
        await closeEditors(win);
    });

    await part('a VersionOverride: Block Updates writes VersionOverride="[13.0.2]", the central version stays', async () => {
        const manager = await openProjectManager(win, tree, 'Override');
        await openTab(win, manager, 'Installed');
        const newtonsoft = packageRow(manager, 'Newtonsoft.Json');
        await newtonsoft.waitFor({ timeout: 60000 });
        await contextMenuOn(win, newtonsoft, ['Block Updates']);
        await answerIfAsked('Block Updates');
        check('Override.csproj: VersionOverride="[13.0.2]"', await until(win, async () => /Include="Newtonsoft\.Json" VersionOverride="\[13\.0\.2\]"/.test(cpm.read('Override/Override.csproj')), 90), cpm.read('Override/Override.csproj'));
        check('Directory.Packages.props keeps 13.0.1', /Include="Newtonsoft\.Json" Version="13\.0\.1"/.test(props()), props());
        check('the row gets a lock', await until(win, async () => await packageRow(manager, 'Newtonsoft.Json').locator('.codicon-lock').count() > 0, 120));
        await contextMenuOn(win, packageRow(manager, 'Newtonsoft.Json'), ['Allow Updates']);
        await answerIfAsked('Allow Updates');
        check('Allow Updates: VersionOverride="13.0.2" again', await until(win, async () => /Include="Newtonsoft\.Json" VersionOverride="13\.0\.2"/.test(cpm.read('Override/Override.csproj')), 90), cpm.read('Override/Override.csproj'));
        await clearToasts(win);
        await closeEditors(win);
    });

    await part('the solution\'s manager: an imported props file, a project without CPM and a GlobalPackageReference', async () => {
        const manager = await openNuGetManager(win);
        await openTab(win, manager, 'Installed');
        await packageRow(manager, 'Polly').waitFor({ timeout: 60000 });
        await contextMenuOn(win, packageRow(manager, 'Polly'), ['Block Updates']);
        await answerIfAsked('Block Updates');
        check('Packages.Extra.props (imported): Version="[8.1.0]"', await until(win, async () => /Include="Polly" Version="\[8\.1\.0\]"/.test(cpm.read('Packages.Extra.props')), 90), cpm.read('Packages.Extra.props'));
        check('and Legacy (CPM off) its own [8.0.0]', await until(win, async () => /Include="Polly" Version="\[8\.0\.0\]"/.test(cpm.read('Legacy/Legacy.csproj')), 90), cpm.read('Legacy/Legacy.csproj'));
        check('Directory.Packages.props gets no Polly', !/Polly/.test(props()), props());
        check('the row gets a lock (every project blocked)', await until(win, async () => await packageRow(manager, 'Polly').locator('.codicon-lock').count() > 0, 120));

        const sourceLink = packageRow(manager, 'Microsoft.SourceLink.GitHub');
        await sourceLink.waitFor({ timeout: 30000 });
        await contextMenuOn(win, sourceLink, ['Block Updates']);
        const question = await modal(win, 30);
        check('the global package: the question names the projects it applies to', !!question && /Block updates of Microsoft\.SourceLink\.GitHub/.test(question.text) && /App/.test(question.text) && /GlobalOnly/.test(question.text), question?.text);
        await question?.press('Block Updates');
        check('Directory.Packages.props: GlobalPackageReference Version="[8.0.0]"', await until(win, async () => /<GlobalPackageReference Include="Microsoft\.SourceLink\.GitHub" Version="\[8\.0\.0\]"/.test(props()), 60), props());
        const built = await builds();
        check('the solution builds with the exact versions', built.ok, built.out);
        cpm.write('Packages.Extra.props', originalExtra);
        await clearToasts(win);
        await closeEditors(win);
    });

    await part('Update Selected skips the blocked, and keeps a range\'s package inside its range', async () => {
        cpm.write('Legacy/Legacy.csproj', originalLegacy.replace('Include="Polly" Version="8.0.0"', 'Include="Polly" Version="[8.0.0]"'));
        cpm.write('Directory.Packages.props', props()
            .replace('Include="Serilog" Version="3.1.1"', 'Include="Serilog" Version="[3.1.1]"')
            .replace('Include="Newtonsoft.Json" Version="13.0.1"', 'Include="Newtonsoft.Json" Version="[13.0.1,13.0.3)"'));
        const manager = await openNuGetManager(win);
        await openTab(win, manager, 'Updates');
        const listed = async () => { const ids = await updateIds(manager); return ids.includes('Newtonsoft.Json') && ids.includes('Polly') && !ids.includes('Serilog'); };
        check('Updates: Newtonsoft.Json and Polly, no Serilog', await until(win, listed, 120), JSON.stringify(await updateIds(manager)));
        const newtonsoft = await packageRow(manager, 'Newtonsoft.Json').innerText();
        check('Newtonsoft.Json is offered 13.0.2, the newest inside [13.0.1,13.0.3)', /v13\.0\.1 → v13\.0\.2/.test(newtonsoft), newtonsoft);
        await selectPackage(win, manager, 'Newtonsoft.Json');
        check('the details name the range', /Updates stay inside the version range \[13\.0\.1,13\.0\.3\)/.test(await text(manager)), (await text(manager)).slice(0, 800));
        const dropdown = manager.getByText('Version:', { exact: true }).locator('xpath=following-sibling::*[1]');
        await dropdown.locator('.vscrui-checkbox__trigger').click();
        await until(win, async () => await dropdown.locator('.vscrui-checkbox__listbox__item').count() > 0, 10);
        const offered = (await dropdown.locator('.vscrui-checkbox__listbox__item').allInnerTexts()).map(v => v.trim()).filter(Boolean);
        await win.keyboard.press('Escape');
        check('the version list offers only the versions inside the range', offered.some(v => /^13\.0\.2/.test(v)) && offered.some(v => /^13\.0\.1/.test(v)) && !offered.some(v => /13\.0\.3/.test(v)), JSON.stringify(offered));
        await manager.getByText('Select all', { exact: true }).click();
        await button(manager, 'Update Selected (2)').click();
        // A central change that reaches projects that were not selected asks first
        await answerIfAsked('Update All Projects');
        check('Newtonsoft.Json: 13.0.2 in Directory.Packages.props', await until(win, async () => /Include="Newtonsoft\.Json" Version="13\.0\.2"/.test(props()), 120), props());
        check('Polly: 8.2.0 in Packages.Extra.props', await until(win, async () => /Include="Polly" Version="8\.2\.0"/.test(cpm.read('Packages.Extra.props')), 60), cpm.read('Packages.Extra.props'));
        check('Serilog stays blocked at [3.1.1]', /Include="Serilog" Version="\[3\.1\.1\]"/.test(props()), props());
        check('the blocked Legacy keeps Polly [8.0.0]', /Include="Polly" Version="\[8\.0\.0\]"/.test(cpm.read('Legacy/Legacy.csproj')), cpm.read('Legacy/Legacy.csproj'));
        const built = await builds();
        check('the solution builds afterwards', built.ok, built.out);
        await clearToasts(win);
        await closeEditors(win);
    });
    await part('a multi-target project with a version per framework: each reference keeps its own version', async () => {
        // Polly 8.0.0 for net8.0, 8.1.0 for net10.0, each in an ItemGroup with a Condition (CPM off)
        cpm.write('Legacy/Legacy.csproj', `<Project Sdk="Microsoft.NET.Sdk">

  <PropertyGroup>
    <TargetFrameworks>net8.0;${tfm}</TargetFrameworks>
    <ManagePackageVersionsCentrally>false</ManagePackageVersionsCentrally>
  </PropertyGroup>

  <ItemGroup Condition="'$(TargetFramework)' == 'net8.0'">
    <PackageReference Include="Polly" Version="8.0.0" />
  </ItemGroup>

  <ItemGroup Condition="'$(TargetFramework)' == '${tfm}'">
    <PackageReference Include="Polly" Version="8.1.0" />
  </ItemGroup>

</Project>
`);
        const legacy = () => cpm.read('Legacy/Legacy.csproj');
        const manager = await openProjectManager(win, tree, 'Legacy');
        await openTab(win, manager, 'Installed');
        await packageRow(manager, 'Polly').waitFor({ timeout: 90000 });
        await win.waitForTimeout(3000);
        await contextMenuOn(win, packageRow(manager, 'Polly'), ['Block Updates']);
        await answerIfAsked('Block Updates');
        check(`Block Updates: net8.0's reference [8.0.0] and ${tfm}'s [8.1.0]`, await until(win, async () => /'net8\.0'">\s*<PackageReference Include="Polly" Version="\[8\.0\.0\]"/.test(legacy()) && new RegExp(String.raw`'${tfm.replace('.', '\\.')}'">\s*<PackageReference Include="Polly" Version="\[8\.1\.0\]"`).test(legacy()), 90), legacy());
        check('no error message', !(await toasts(win)).some(text => /Could not change/.test(text)), JSON.stringify(await toasts(win)));
        check('the row gets a lock', await until(win, async () => await packageRow(manager, 'Polly').locator('.codicon-lock').count() > 0, 120));
        await contextMenuOn(win, packageRow(manager, 'Polly'), ['Allow Updates']);
        await answerIfAsked('Allow Updates');
        check('Allow Updates: 8.0.0 and 8.1.0 again', await until(win, async () => /'net8\.0'">\s*<PackageReference Include="Polly" Version="8\.0\.0"/.test(legacy()) && new RegExp(String.raw`'${tfm.replace('.', '\\.')}'">\s*<PackageReference Include="Polly" Version="8\.1\.0"`).test(legacy()), 90), legacy());
        cpm.write('Legacy/Legacy.csproj', originalLegacy);
        await clearToasts(win);
        await closeEditors(win);
    });
} finally {
    await app.close();
    cpm.feed.close();
}
