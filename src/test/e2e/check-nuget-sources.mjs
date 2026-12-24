// manual-testing.md, NuGet manager: the Sources tab (setting shinobi.nuget.packageSources) lists the feeds with their files, the checkbox disables and enables a source
// (`dotnet nuget list source` agrees, Browse's dropdown follows), Add writes the user's config or the solution's nuget.config, a duplicate name and a bad address show the
// problem, Remove asks first and edits the file that defined it; with the setting off there is no tab. The Package source dropdown of Browse searches one feed; on Installed
// every package stays listed with the chosen feed's versions (PrivLib: 2.0.0 from Priv, only its installed 1.0.0 from nuget.org), and the choice holds on Updates, where it
// filters the list to one feed's packages and offers that feed's newest version (Mirror: 2.0.0, Priv: 3.0.0); Refresh shows a package published meanwhile.
// The details' Version list on Installed is the chosen feed's (Mirror 2.0.0/1.0.0, Priv 3.0.0/2.0.0/1.0.0, nuget.org only the installed 1.0.0); Update Selected
// with Mirror chosen writes Mirror's 2.0.0 into the project; Consolidate (PrivLib in two versions) lists it under All and Priv, not under nuget.org. The private feed is a folder with packed .nupkg files; HOME is a throwaway one.
// Remove on a source of the solution's nuget.config edits that file only; a source of the machine-wide config (NUGET_COMMON_APPLICATION_DATA points
// NuGet at a folder of the check instead of /etc/opt) is listed with its file, Remove edits it, and a read-only one is refused with the reason (#41).
import { chmodSync, cpSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, openNuGetManager, isolateHome, userNuGetConfig, sh, startFeed, check, modal, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const ws = prepareWorkspace({ 'shinobi.nuget.packageSources': true });
const home = isolateHome(ws);
const userConfig = userNuGetConfig(home);
const solutionConfig = join(ws.folder, 'nuget.config');
const feed = join(ws.work, 'feed');
const lib = join(ws.work, 'privlib');
const localFeed = join(ws.work, 'local-feed');
mkdirSync(localFeed, { recursive: true });
const other = join(ws.work, 'other-feed');
mkdirSync(other, { recursive: true });
mkdirSync(feed, { recursive: true }); mkdirSync(lib, { recursive: true });
writeFileSync(join(lib, 'PrivLib.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>${tfm}</TargetFramework><Authors>Me</Authors></PropertyGroup></Project>`);
writeFileSync(join(lib, 'C.cs'), 'public class C {}');
const pack = version => sh({ folder: lib }, `dotnet pack -c Release -p:Version=${version} -o "${feed}"`);
await pack('1.0.0'); await pack('2.0.0');
const server = await startFeed(feed);
// The same packages on a second feed (#11): a package on two sources shows under each. A copy of the folder: the 3.0.0 packed later is on Priv only
const mirrorDir = join(ws.work, 'mirror-feed');
cpSync(feed, mirrorDir, { recursive: true });
const mirror = await startFeed(mirrorDir);
// The private feed over HTTP, declared before the manager opens (restore needs allowInsecureConnections for http)
writeFileSync(solutionConfig, `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <add key="Priv" value="${server.url}" allowInsecureConnections="true" />\n    <add key="Mirror" value="${mirror.url}" allowInsecureConnections="true" />\n  </packageSources>\n</configuration>\n`);
// The machine-wide config: NuGet reads <NUGET_COMMON_APPLICATION_DATA or /etc/opt>/NuGet/Config/*.config, on Windows %ProgramFiles(x86)%\\NuGet\\Config
// (no variable there: the check writes into it on CI only, where the runner is an administrator, and removes its file afterwards)
// macOS: NuGet reads only /Library/Application Support (no variable; src/services/nuget/nugetCredentials.ts), root's: the part is left out
const machineWide = process.platform === 'darwin' ? undefined
    : process.platform !== 'win32' ? join(ws.work, 'machine-wide') : process.env.CI ? process.env['ProgramFiles(x86)'] : undefined;
if (process.platform === 'darwin') console.log('SKIP  the machine-wide source on macOS: NuGet reads only /Library/Application Support/NuGet/Config there, which the check does not write');
const machineDir = machineWide && join(machineWide, 'NuGet', 'Config');
const machineConfig = machineDir && join(machineDir, 'ShinobiCheck.config');
const machineSource = join(ws.work, 'mwsrc');
mkdirSync(machineSource, { recursive: true });
if (machineConfig) {
    mkdirSync(machineDir, { recursive: true });
    writeFileSync(machineConfig, `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <add key="Machine" value="${machineSource}" />\n  </packageSources>\n</configuration>\n`);
    if (process.platform !== 'win32') process.env.NUGET_COMMON_APPLICATION_DATA = machineWide;
}
// A machine-wide file that cannot be written (Linux, not root: a read-only file, as /etc/opt is root's)
const lockedConfig = machineDir && process.platform !== 'win32' && process.getuid?.() !== 0 ? join(machineDir, 'Locked.config') : undefined;
if (lockedConfig) {
    writeFileSync(lockedConfig, `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <add key="Locked" value="${machineSource}" />\n  </packageSources>\n</configuration>\n`);
    chmodSync(lockedConfig, 0o444);
}
await sh(ws, 'dotnet nuget list source'); // creates the user's config in the throwaway HOME
check('the user config exists', existsSync(userConfig));
const sources = () => sh(ws, 'dotnet nuget list source');

const { app, win } = await launch(ws);
try {
    await openSolutionExplorer(win);
    const manager = await openNuGetManager(win);
    const tab = name => manager.getByRole('tab', { name, exact: true });
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await Promise.resolve().then(fn).catch(() => false)) return true; await win.waitForTimeout(500); } return false; };
    const body = () => manager.locator('body').innerText();
    const options = async label => { await manager.getByLabel(label, { exact: true }).click(); const l = await manager.locator('[role=option]').allTextContents(); await win.keyboard.press('Escape'); return l.map(x => x.trim()); };
    await tab('Sources').click();
    check('the Sources tab lists nuget.org with its file', await until(async () => /nuget\.org[\s\S]*NuGet[\\/]NuGet\.Config/.test(await body())), (await body()).slice(0, 500));
    const row = name => manager.locator('tr').filter({ hasText: name });

    // Disable and enable
    await row('nuget.org').getByRole('checkbox').evaluate(e => e.click());
    check('disabling nuget.org shows in dotnet nuget list source', await until(async () => /\[Disabled\]/.test(await sources())), await sources());
    await tab('Browse').click();
    check('Browse\'s dropdown loses it', await until(async () => !(await options('Package source')).includes('nuget.org'), 10), JSON.stringify(await options('Package source')));
    await tab('Sources').click();
    await row('nuget.org').getByRole('checkbox').evaluate(e => e.click());
    check('enabling it again shows too', await until(async () => !/\[Disabled\]/.test(await sources())), await sources());

    // Add: the user's config, the solution's nuget.config
    const add = async (name, url, where) => {
        await manager.getByPlaceholder('Name', { exact: true }).fill(name);
        await manager.getByPlaceholder(/index\.json or a folder/).fill(url);
        await manager.getByLabel('Where to save the source').click();
        await manager.getByRole('option', { name: where }).click();
        await manager.getByRole('button', { name: 'Add', exact: true }).click();
        await win.waitForTimeout(2500); // deliberate: a refused Add (the bad address below) writes nothing, so there is no state to wait for; the others wait for theirs
    };
    await add('Feed', localFeed, "The solution's nuget.config");
    check('Add with the solution\'s nuget.config writes that file, next to Priv', await until(async () => /Feed/.test(readFileSync(solutionConfig, 'utf8')) && /Priv/.test(readFileSync(solutionConfig, 'utf8')), 10), `${readFileSync(solutionConfig, 'utf8')}\n${(await body()).slice(-1500)}`);
    check('and the row says where it is defined', await until(async () => /Feed[\s\S]*nuget\.config/.test(await body()), 10), (await body()).slice(0, 500));
    await add('Mine', other, 'Your NuGet.Config');
    check('Add with the user config writes the user\'s file', await until(() => /Mine/.test(readFileSync(userConfig, 'utf8')), 10), readFileSync(userConfig, 'utf8'));
    await add('Mine', other, 'Your NuGet.Config');
    check('a duplicate name shows the problem', await until(async () => await manager.getByRole('alert').count() > 0, 8), (await body()).slice(0, 400));
    await add('Bad', 'not a source', 'Your NuGet.Config');
    check('a bad address shows the problem and is not written', await manager.getByRole('alert').count() > 0 && !/Bad/.test(readFileSync(userConfig, 'utf8')), (await body()).slice(0, 400));

    // Remove asks first and edits the file that defined the source
    await row('Mine').getByRole('button', { name: 'Remove' }).click();
    const confirm = win.getByRole('button', { name: /^Remove$/ }).last();
    check('Remove asks first', await until(async () => await win.locator('.monaco-dialog-box').count() > 0, 10) && /Mine/.test(readFileSync(userConfig, 'utf8')));
    await confirm.click();
    check('and then edits the user\'s file', await until(() => !/Mine/.test(readFileSync(userConfig, 'utf8')), 10), readFileSync(userConfig, 'utf8'));
    check('the solution\'s nuget.config keeps Feed', /Feed/.test(readFileSync(solutionConfig, 'utf8')));

    // The Package source dropdown on Browse
    await tab('Browse').click();
    // A machine with Visual Studio (the Windows runners) adds its offline packages through a machine-wide NuGet.Config
    const ours = async () => (await options('Package source')).filter(name => !/^(Microsoft Visual Studio Offline Packages|Machine|Locked)$/.test(name)).sort();
    check('Browse lists All and the enabled sources', await until(async () => JSON.stringify(await ours()) === JSON.stringify(['All', 'Feed', 'Mirror', 'Priv', 'nuget.org'].sort()), 10), JSON.stringify(await options('Package source')));
    await manager.getByPlaceholder('Search for packages...').fill('PrivLib');
    await manager.getByLabel('Package source', { exact: true }).click();
    await manager.getByRole('option', { name: 'Priv', exact: true }).click();
    check('searching one feed finds the package only it has', await until(async () => /PrivLib/.test(await body()), 30), (await body()).slice(0, 400));
    await manager.getByLabel('Package source', { exact: true }).click();
    await manager.getByRole('option', { name: 'nuget.org', exact: true }).click();
    await win.waitForTimeout(4000); // deliberate: the search of nuget.org must have answered before "not there" means anything (the list shows Priv's result until then)
    check('nuget.org does not have it', await until(async () => !/PrivLib from the private feed/.test(await body()), 20), (await body()).slice(0, 300));
    await manager.getByLabel('Package source', { exact: true }).click();
    await manager.getByRole('option', { name: 'All', exact: true }).click();
    check('All searches every source', await until(async () => /PrivLib/.test(await body()), 30));

    // Updates: filtered by feed; Refresh shows a new version
    await sh(ws, 'dotnet add src/Shop.Core/Shop.Core.csproj package PrivLib --version 1.0.0');
    check('PrivLib 1.0.0 is installed from the private feed', /PrivLib/.test(readFileSync(join(ws.folder, 'src/Shop.Core/Shop.Core.csproj'), 'utf8')));
    await tab('Updates').click();
    await manager.locator('span[title="Refresh"] button').click();
    check('Updates offers PrivLib 2.0.0', await until(async () => /PrivLib[\s\S]{0,80}2\.0\.0/.test(await body()), 40), (await body()).slice(0, 500));
    await manager.getByLabel('Package source filter').click();
    await manager.getByRole('option', { name: 'nuget.org', exact: true }).click();
    const updatesCount = async () => Number(/Updates \((\d+)\)/.exec(await body())?.[1] ?? -1);
    // The sample's packages with a newer version on nuget.org (a package added to the sample at an older version counts here)
    const nugetOrgUpdates = 13;
    check(`filtered to nuget.org the list loses PrivLib (${nugetOrgUpdates} of ${nugetOrgUpdates + 1} left)`, await until(async () => await updatesCount() === nugetOrgUpdates, 10), String(await updatesCount()));
    await manager.getByLabel('Package source filter').click();
    await manager.getByRole('option', { name: 'Priv', exact: true }).click();
    check('filtered to Priv only PrivLib is left', await until(async () => await updatesCount() === 1 && /PrivLib/.test(await body()), 10), String(await updatesCount()));
    await manager.getByLabel('Package source filter').click();
    await manager.getByRole('option', { name: 'Mirror', exact: true }).click();
    check('PrivLib is on two feeds: the Mirror filter shows it too (#11)', await until(async () => await updatesCount() === 1 && /PrivLib/.test(await body()), 10), String(await updatesCount()));
    await manager.getByLabel('Package source filter').click();
    await manager.getByRole('option', { name: 'All', exact: true }).click();
    check('All shows PrivLib once', await until(async () => await updatesCount() === nugetOrgUpdates + 1, 10), String(await updatesCount()));
    // Installed has the dropdown too (one choice with Updates and Consolidate), as Visual Studio: every package stays listed, the versions are the chosen feed's
    await tab('Installed').click();
    const installedCount = async () => Number(/Top-level packages \((\d+)\)/.exec(await body())?.[1] ?? -1);
    const privRow = () => manager.locator('[role="option"]').filter({ has: manager.getByText('PrivLib', { exact: true }) }).first();
    await privRow().waitFor({ timeout: 30000 });
    const allInstalled = await installedCount();
    check('Installed has the Package source dropdown', await manager.getByLabel('Package source filter').isVisible(), (await body()).slice(0, 300));
    check('under All, PrivLib shows its newest version, 2.0.0', /v2\.0\.0/.test(await privRow().innerText()), await privRow().innerText());
    await manager.getByLabel('Package source filter').click();
    await manager.getByRole('option', { name: 'nuget.org', exact: true }).click();
    // the row turns from 2.0.0 to 1.0.0 once nuget.org has answered: wait for that, then the count must not have changed
    check('nuget.org does not have PrivLib: only its installed 1.0.0', await until(async () => /v1\.0\.0/.test(await privRow().innerText({ timeout: 1000 })) && !/v2\.0\.0/.test(await privRow().innerText({ timeout: 1000 })), 10), await privRow().innerText());
    check('nuget.org: every package stays listed, PrivLib too', await installedCount() === allInstalled && await privRow().count() === 1, `${allInstalled} -> ${await installedCount()}`);
    await manager.getByLabel('Package source filter').click();
    await manager.getByRole('option', { name: 'Priv', exact: true }).click();
    check('Priv: PrivLib shows 2.0.0 again', await until(async () => /v2\.0\.0/.test(await privRow().innerText({ timeout: 1000 })), 10), await privRow().innerText());
    await tab('Updates').click();
    check('the choice holds on Updates: filtered to Priv, only PrivLib', await until(async () => await updatesCount() === 1, 10), String(await updatesCount()));
    await manager.getByLabel('Package source filter').click();
    await manager.getByRole('option', { name: 'All', exact: true }).click();
    await until(async () => await updatesCount() === nugetOrgUpdates + 1, 10);
    // #10: selected is selected, a filter does not change what was ticked (nothing is updated here, only the button is read)
    const updateButton = () => manager.getByRole('button', { name: /^Update Selected/ });
    await manager.getByText('PrivLib').first().locator('xpath=ancestor::div[contains(@style,"cursor: pointer")][1]').getByRole('checkbox').evaluate(e => e.click());
    check('ticking PrivLib counts it on the button', await until(async () => /Update Selected \(1\)/.test(await updateButton().innerText({ timeout: 1000 })), 10), await updateButton().innerText());
    await manager.getByLabel('Package source filter').click();
    await manager.getByRole('option', { name: 'nuget.org', exact: true }).click();
    check('PrivLib is hidden by the source filter', await until(async () => await updatesCount() === nugetOrgUpdates, 10), String(await updatesCount()));
    check('the hidden tick still counts and enables Update Selected (1)', /Update Selected \(1\)/.test(await updateButton().innerText()) && await updateButton().isEnabled(), await updateButton().innerText());
    await manager.getByText('Select all', { exact: true }).click();
    check(`Select all ticks only what is shown: ${nugetOrgUpdates} + the hidden one`, await until(async () => updateButton().innerText({ timeout: 1000 }).then(t => t.includes(`Update Selected (${nugetOrgUpdates + 1})`)), 10), await updateButton().innerText());
    await manager.getByText('Select all', { exact: true }).click();
    check('Select all again unticks what is shown, the hidden tick stays', await until(async () => /Update Selected \(1\)/.test(await updateButton().innerText({ timeout: 1000 })), 10), await updateButton().innerText());
    await manager.getByLabel('Package source filter').click();
    await manager.getByRole('option', { name: 'All', exact: true }).click();
    await until(async () => await updatesCount() === nugetOrgUpdates + 1, 10);
    await manager.getByText('PrivLib').first().locator('xpath=ancestor::div[contains(@style,"cursor: pointer")][1]').getByRole('checkbox').evaluate(e => e.click());
    check('unticking PrivLib by hand ends the selection', await until(async () => (await updateButton().innerText({ timeout: 1000 })).trim() === 'Update Selected' && !(await updateButton().isEnabled({ timeout: 1000 })), 10), await updateButton().innerText());
    await pack('3.0.0');
    await manager.locator('span[title="Refresh"] button').click();
    check('after Refresh the new version shows', await until(async () => /3\.0\.0/.test(await body()), 40), (await body()).slice(0, 400));
    // With a source chosen, Updates offers that feed's newest version, as Visual Studio: Mirror has 2.0.0, Priv 3.0.0
    const privUpdate = () => manager.locator('[role="option"]').filter({ has: manager.getByText('PrivLib', { exact: true }) }).first().innerText();
    await manager.getByLabel('Package source filter').click();
    await manager.getByRole('option', { name: 'Mirror', exact: true }).click();
    check('Mirror: PrivLib is offered 2.0.0, its newest there', await until(async () => /v1\.0\.0 → v2\.0\.0/.test(await privUpdate()), 10), await privUpdate().catch(() => ''));
    await manager.getByLabel('Package source filter').click();
    await manager.getByRole('option', { name: 'Priv', exact: true }).click();
    check('Priv: PrivLib is offered 3.0.0', await until(async () => /v1\.0\.0 → v3\.0\.0/.test(await privUpdate()), 10), await privUpdate().catch(() => ''));
    const chooseSource = async name => {
        await manager.getByLabel('Package source filter').click();
        await manager.getByRole('option', { name, exact: true }).click();
        await win.waitForTimeout(1000);
    };
    // Installed: the details' Version list is the chosen feed's (nuget.org has no PrivLib: only the installed version)
    await tab('Installed').click();
    await privRow().click();
    await manager.getByText('Version:', { exact: true }).waitFor({ timeout: 30000 });
    const detailVersions = async () => {
        const dropdown = manager.getByText('Version:', { exact: true }).locator('xpath=following-sibling::*[1]');
        await dropdown.locator('.vscrui-checkbox__trigger').click();
        await win.waitForTimeout(300);
        const list = (await dropdown.locator('.vscrui-checkbox__listbox__item').allInnerTexts()).map(v => v.trim()).filter(Boolean);
        await win.keyboard.press('Escape');
        await win.waitForTimeout(300);
        return list.map(v => v.replace(/\s.*$/, ''));
    };
    // A feed that answers after the half second the details wait for joins the open manager when it answers (found in the audit:
    // Mirror, answering after Priv, was never counted until a Refresh, which could lose the race again): no Refresh here
    const offers = expected => until(async () => JSON.stringify(await detailVersions()) === JSON.stringify(expected), 20);
    await chooseSource('Mirror');
    check('Installed > Mirror: the details offer Mirror\'s versions, 2.0.0 and 1.0.0', await offers(['2.0.0', '1.0.0']), JSON.stringify(await detailVersions()));
    await chooseSource('Priv');
    check('Installed > Priv: the details offer 3.0.0, 2.0.0 and 1.0.0', await offers(['3.0.0', '2.0.0', '1.0.0']), JSON.stringify(await detailVersions()));
    await chooseSource('nuget.org');
    check('Installed > nuget.org: only the installed 1.0.0', await offers(['1.0.0']), JSON.stringify(await detailVersions()));
    // Update Selected with Mirror chosen updates to Mirror's newest, 2.0.0 (not Priv's 3.0.0)
    await tab('Updates').click();
    await chooseSource('Mirror');
    await manager.getByText('PrivLib').first().locator('xpath=ancestor::div[contains(@style,"cursor: pointer")][1]').getByRole('checkbox').evaluate(e => e.click());
    await until(async () => /Update Selected \(1\)/.test(await updateButton().innerText({ timeout: 1000 })), 10);
    await updateButton().click();
    const coreProject = () => readFileSync(join(ws.folder, 'src/Shop.Core/Shop.Core.csproj'), 'utf8');
    check('Update Selected with Mirror chosen writes Mirror\'s newest, PrivLib 2.0.0', await until(async () => /Include="PrivLib" Version="2\.0\.0"/.test(coreProject()), 120), coreProject());
    // Consolidate: PrivLib in two versions (Shop.Core 2.0.0, Shop.Worker 1.0.0); the filter shows the packages the chosen feed has
    await sh(ws, 'dotnet add src/Shop.Worker/Shop.Worker.csproj package PrivLib --version 1.0.0');
    await tab('Consolidate').click();
    const consolidateHas = async () => await manager.locator('[role="option"]').filter({ has: manager.getByText('PrivLib', { exact: true }) }).count() > 0;
    await chooseSource('All');
    check('Consolidate lists PrivLib (2.0.0 and 1.0.0)', await until(consolidateHas, 90), (await body()).slice(0, 600));
    await chooseSource('Priv');
    check('Consolidate > Priv: PrivLib is listed', await until(consolidateHas, 10), (await body()).slice(0, 600));
    await chooseSource('nuget.org');
    check('Consolidate > nuget.org: PrivLib is not', await until(async () => !await consolidateHas(), 10), (await body()).slice(0, 600));
    await chooseSource('All');

    // Remove on a source of the solution's nuget.config: asks, then only its line leaves that file
    await tab('Sources').click();
    const named = name => manager.locator('tr').filter({ has: manager.getByText(name, { exact: true }) });
    await named('Feed').waitFor({ timeout: 15000 });
    const solutionBefore = readFileSync(solutionConfig, 'utf8');
    const userBefore = readFileSync(userConfig, 'utf8');
    await named('Feed').getByRole('button', { name: 'Remove' }).click();
    const asked = await modal(win);
    check('Remove on the solution\'s source asks first', !!asked && /Feed/.test(asked.text) && /Feed/.test(readFileSync(solutionConfig, 'utf8')), asked?.text);
    await asked?.press('Remove');
    check('and then the solution\'s nuget.config loses Feed', await until(() => !/key="Feed"/.test(readFileSync(solutionConfig, 'utf8')), 15), readFileSync(solutionConfig, 'utf8'));
    const lineOf = (text, key) => text.split(/\r?\n/).find(l => l.includes(`key="${key}"`))?.trim();
    const after = readFileSync(solutionConfig, 'utf8');
    check('Priv and Mirror stay as they were in it', lineOf(after, 'Priv') === lineOf(solutionBefore, 'Priv') && lineOf(after, 'Mirror') === lineOf(solutionBefore, 'Mirror'), after);
    check('the user\'s NuGet.Config is not touched', readFileSync(userConfig, 'utf8') === userBefore, readFileSync(userConfig, 'utf8'));
    check('the row is gone', await until(async () => await named('Feed').count() === 0, 15), (await body()).slice(0, 600));

    // A source of the machine-wide config (#41): listed with its file; Remove edits that file, or says why it cannot
    if (machineConfig) {
        check('the machine-wide source is listed', await until(async () => await named('Machine').count() > 0, 15), (await body()).slice(0, 600));
        const machineRow = await named('Machine').innerText().catch(() => '');
        check('and its row names the machine-wide file', /Config[\\/]ShinobiCheck\.config/.test(machineRow), machineRow);
        await named('Machine').getByRole('button', { name: 'Remove' }).click();
        const askedMachine = await modal(win);
        check('Remove on it asks first', !!askedMachine && /Machine/.test(askedMachine.text), askedMachine?.text);
        await askedMachine?.press('Remove');
        check('and then removes it from that file', await until(() => !/key="Machine"/.test(readFileSync(machineConfig, 'utf8')), 15), readFileSync(machineConfig, 'utf8'));
        check('its row is gone, no error', await until(async () => await named('Machine').count() === 0, 15) && await manager.getByRole('alert').count() === 0, (await body()).slice(0, 600));
        check('the solution\'s and the user\'s files are not touched by it', readFileSync(solutionConfig, 'utf8') === after && readFileSync(userConfig, 'utf8') === userBefore, `${readFileSync(solutionConfig, 'utf8')}\n${readFileSync(userConfig, 'utf8')}`);
        if (lockedConfig) {
            const locked = readFileSync(lockedConfig, 'utf8');
            check('a source of a read-only machine-wide file is listed with it', /Config[\\/]Locked\.config/.test(await named('Locked').innerText().catch(() => '')), (await body()).slice(0, 600));
            await named('Locked').getByRole('button', { name: 'Remove' }).click();
            await (await modal(win))?.press('Remove');
            check('Remove says that it needs administrator rights', await until(async () => /Locked[\s\S]*Locked\.config[\s\S]*administrator/.test(await manager.getByRole('alert').innerText({ timeout: 1000 }).catch(() => '')), 15), (await body()).slice(0, 600));
            check('the read-only file is unchanged and the source still listed', readFileSync(lockedConfig, 'utf8') === locked && await named('Locked').count() > 0);
            chmodSync(lockedConfig, 0o644);
        }
    } else {
        console.log('NOTE  the machine-wide part runs on Linux, and on Windows in CI only (it writes into Program Files)');
    }
} finally {
    await app.close(); server.close(); mirror.close();
    if (machineConfig && process.platform === 'win32') rmSync(machineConfig, { force: true });
}

// With the setting off there is no Sources tab
delete process.env.NUGET_COMMON_APPLICATION_DATA;
const off = prepareWorkspace({});
isolateHome(off);
const second = await launch(off);
try {
    await openSolutionExplorer(second.win);
    const manager = await openNuGetManager(second.win);
    check('with the setting off there is no Sources tab', !!manager && await manager.getByRole('tab', { name: 'Sources' }).count() === 0);
} finally { await second.app.close(); }
