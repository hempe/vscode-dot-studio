// manual-testing.md, "Publish" (the sample's Shop.Web): Publish... starts with "Publish to a folder"; Finish creates Properties/PublishProfiles/FolderProfile.pubxml;
// Publish shows the output in the terminal and "Published. Open folder"; Show all settings: self-contained, linux-x64, single file, Save, publish again (one
// executable); rename and delete; a profile made in Visual Studio shows and publishes (an older one, with the folder as PublishUrl: found that dotnet publish
// ignored it and put the files into the default folder while the tab named PublishUrl's).
// Test audit 1.6: New profile twice names them FolderProfile and FolderProfile1; every setting of the second through the real form (Configuration
// Debug, Target location, ReadyToRun with a runtime, Trim only with self-contained, Delete existing files) is written into the .pubxml, the summary
// shows it, Publish puts the files into that folder in Debug and deletes a file that was there; Open .pubxml opens it; a profile of another
// target (Azure App Service, made in Visual Studio) shows its note and no Publish button.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, contextMenu, findFrame, answerInput, modal, terminalText, part, settle, check, closeActiveEditor, readText } from './lib.mjs';
import { checkEventually } from './expect.mjs';

const ws = prepareWorkspace({});
const profiles = join(ws.folder, 'src/Shop.Web/Properties/PublishProfiles');
const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 20) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    await expandPath(win, tree, ['Contoso', 'src']);
    await settle(win, tree);
    let panel;
    const open = async () => {
        await contextMenu(win, tree, 'Shop.Web', ['Publish...']);
        panel = await findFrame(win, /Publish Shop\.Web/, 40);
        return panel;
    };
    const body = async () => (await panel.locator('body').innerText()).replace(/\s+/g, ' ');
    const pick = async (id, option) => { await panel.locator(`#${id}`).click(); await panel.getByRole('option', { name: option, exact: true }).click(); await win.waitForTimeout(400); }; // deliberate: lets the option list close after a pick (input); the checks after a pick wait for their state

    await part('folder profile', async () => {
        check('Publish... opens the tab', !!await open());
        await checkEventually('it starts with "Publish to a folder"', body, text => /Publish to a folder/.test(text), { detail: text => text.slice(0, 300) });
        const location = panel.locator('#new-location');
        if (!(await location.inputValue()).trim()) await location.fill('bin/Release/publish/');
        console.log(`note: the default folder is ${await location.inputValue()}`);
        await panel.getByRole('button', { name: 'Finish' }).click();
        check('Finish creates Properties/PublishProfiles/FolderProfile.pubxml', await until(() => existsSync(join(profiles, 'FolderProfile.pubxml'))));
        await panel.getByRole('button', { name: 'Publish', exact: true }).click();
        check('Publish ends with "Published. Open folder"', await until(async () => /Published\. Open folder/.test(await body()), 240), (await body()).slice(0, 400));
        const terminal = await terminalText(win);
        check('the output is in the terminal', /dotnet publish|Shop\.Web ->|publish/i.test(terminal), terminal.slice(-300));
    });

    await part('all settings', async () => {
        await panel.getByRole('button', { name: 'Show all settings' }).click();
        await win.waitForTimeout(800); // deliberate: lets the settings show before the picks (input)
        await pick('deployment', 'Self-contained');
        await pick('runtime', 'linux-x64');
        await panel.locator('#single-file').check();
        await panel.locator('#delete-existing').check();
        await panel.getByRole('button', { name: 'Save' }).click();
        const xml = () => readFileSync(join(profiles, 'FolderProfile.pubxml'), 'utf8');
        check('Save writes self-contained, linux-x64 and single file into the profile', await until(() => /<SelfContained>true<\/SelfContained>/.test(xml()) && /<RuntimeIdentifier>linux-x64<\/RuntimeIdentifier>/.test(xml()) && /<PublishSingleFile>true<\/PublishSingleFile>/.test(xml())), xml());
        const dir = /<PublishDir>([^<]+)<\/PublishDir>/.exec(xml())?.[1] ?? /<PublishUrl>([^<]+)<\/PublishUrl>/.exec(xml())?.[1];
        await panel.getByRole('button', { name: 'Publish', exact: true }).click();
        // The status still says Published. from the first run: wait for this run to start and end
        check('publishing again starts', await until(async () => /Publishing/.test(await body()), 30), (await body()).slice(0, 300));
        check('and ends with "Published."', await until(async () => /Published\. Open folder/.test(await body()), 400), (await body()).slice(0, 400));
        const out = dir ? join(ws.folder, 'src/Shop.Web', dir.replace(/\\/g, '/')) : '';
        const files = out && existsSync(out) ? readdirSync(out) : [];
        const size = files.includes('Shop.Web') ? statSync(join(out, 'Shop.Web')).size : 0;
        check('the folder holds one executable Shop.Web (self-contained, tens of MB) and no Shop.Web.dll', size > 20e6 && !files.includes('Shop.Web.dll'), JSON.stringify({ out, size, files }));
    });

    await part('rename and delete', async () => {
        await panel.getByText('Rename', { exact: true }).click();
        await answerInput(win, 'Renamed');
        check('Rename renames the .pubxml', await until(() => existsSync(join(profiles, 'Renamed.pubxml')) && !existsSync(join(profiles, 'FolderProfile.pubxml'))), JSON.stringify(readdirSync(profiles)));
        await panel.getByText('Delete', { exact: true }).click();
        const ask = await modal(win);
        check('Delete asks first', !!ask && /Delete the publish profile 'Renamed'\?/.test(ask.text), ask?.text);
        if (ask) await ask.press('Delete');
        check('and deletes the .pubxml', await until(() => !existsSync(join(profiles, 'Renamed.pubxml'))), JSON.stringify(readdirSync(profiles)));
    });

    await part('a profile made in Visual Studio', async () => {
        mkdirSync(profiles, { recursive: true });
        writeFileSync(join(profiles, 'VSProfile.pubxml'), `<?xml version="1.0" encoding="utf-8"?>
<!--
https://go.microsoft.com/fwlink/?LinkID=208121.
-->
<Project>
  <PropertyGroup>
    <DeleteExistingFiles>false</DeleteExistingFiles>
    <ExcludeApp_Data>false</ExcludeApp_Data>
    <LaunchSiteAfterPublish>true</LaunchSiteAfterPublish>
    <LastUsedBuildConfiguration>Release</LastUsedBuildConfiguration>
    <LastUsedPlatform>Any CPU</LastUsedPlatform>
    <PublishProvider>FileSystem</PublishProvider>
    <PublishUrl>bin\\Release\\net10.0\\vs-publish\\</PublishUrl>
    <WebPublishMethod>FileSystem</WebPublishMethod>
    <_TargetId>Folder</_TargetId>
  </PropertyGroup>
</Project>
`);
        await closeActiveEditor(win);
        await win.waitForTimeout(800);
        await open();
        check('the Visual Studio profile shows in the tab', await until(async () => /VSProfile/.test(await body()), 20), (await body()).slice(0, 300));
        await panel.getByRole('button', { name: 'Publish', exact: true }).click();
        check('and publishes', await until(async () => /Published\. Open folder/.test(await body()), 240) && existsSync(join(ws.folder, 'src/Shop.Web/bin/Release/net10.0/vs-publish/Shop.Web.dll')), (await body()).slice(0, 300));
    });

    await part('every setting of a folder profile', async () => {
        const xml = name => readText(join(profiles, `${name}.pubxml`));
        for (const [name, location] of [['FolderProfile', 'bin/pub-a/'], ['FolderProfile1', 'bin/pub-b/']]) {
            await panel.getByRole('button', { name: 'New profile' }).click();
            await panel.locator('#new-location').fill(location);
            await panel.getByRole('button', { name: 'Finish' }).click();
            check(`New profile > Finish writes ${name}.pubxml with the folder ${location}`, await until(() => xml(name).includes(`<PublishDir>${location}</PublishDir>`) && xml(name).includes('</Project>')), xml(name) || readdirSync(profiles).join(', '));
        }
        check('the new profile is the selected one', await until(async () => /FolderProfile1/.test(await panel.locator('[aria-label="Publish profile"]').first().innerText({ timeout: 1000 }).catch(() => '')), 10));

        await panel.getByRole('button', { name: 'Show all settings' }).click();
        await panel.locator('#configuration').waitFor({ timeout: 10000 });
        await pick('configuration', 'Debug');
        check('ReadyToRun is off without a runtime', await panel.locator('#ready-to-run').isDisabled());
        check('Trim is off while framework-dependent', await panel.locator('#trim').isDisabled());
        await pick('runtime', 'linux-x64');
        check('with a runtime ReadyToRun can be turned on', !await panel.locator('#ready-to-run').isDisabled());
        check('Trim still is off (framework-dependent)', await panel.locator('#trim').isDisabled());
        await pick('deployment', 'Self-contained');
        check('self-contained: Trim can be turned on', !await panel.locator('#trim').isDisabled());
        await pick('deployment', 'Framework-dependent');
        check('back to framework-dependent: Trim is off again', await panel.locator('#trim').isDisabled());
        await panel.locator('#ready-to-run').check();
        await panel.locator('#delete-existing').check();
        await panel.locator('#location').fill('bin/pub-r2r/');
        await panel.getByRole('button', { name: 'Save' }).click();
        check('Save writes Debug, linux-x64, ReadyToRun, the folder and Delete existing files into FolderProfile1.pubxml', await until(() => {
            const text = xml('FolderProfile1');
            return /<Configuration>Debug<\/Configuration>/.test(text) && /<RuntimeIdentifier>linux-x64<\/RuntimeIdentifier>/.test(text) && /<PublishReadyToRun>true<\/PublishReadyToRun>/.test(text)
                && /<PublishDir>bin\/pub-r2r\/<\/PublishDir>/.test(text) && /<DeleteExistingFiles>true<\/DeleteExistingFiles>/.test(text) && !/<PublishTrimmed>true/.test(text);
        }), xml('FolderProfile1'));
        check('FolderProfile.pubxml is not changed', /<PublishDir>bin\/pub-a\/<\/PublishDir>/.test(xml('FolderProfile')) && !/linux-x64/.test(xml('FolderProfile')), xml('FolderProfile'));
        const summaryShows = text => /Configuration Debug/.test(text) && /Deployment mode Framework-dependent/.test(text) && /Target runtime linux-x64/.test(text)
            && /File publish options Delete existing files, ReadyToRun/.test(text) && /Target location \S*pub-r2r/.test(text);
        check('back on the summary: Debug, Framework-dependent, linux-x64, the folder and the file options', await until(async () => summaryShows(await body()), 15), (await body()).slice(0, 800));

        const out = join(ws.folder, 'src/Shop.Web/bin/pub-r2r');
        mkdirSync(out, { recursive: true });
        writeFileSync(join(out, 'stale.txt'), 'from an earlier publish');
        await panel.getByRole('button', { name: 'Publish', exact: true }).click();
        check('publishing starts', await until(async () => /Publishing/.test(await body()), 30), (await body()).slice(0, 300));
        check('and ends with "Published."', await until(async () => /Published\. Open folder/.test(await body()), 400), (await body()).slice(0, 400));
        check('the files are in bin/pub-r2r (Shop.Web.dll, no apphost of another runtime)', await until(() => existsSync(join(out, 'Shop.Web.dll')) && existsSync(join(out, 'Shop.Web')), 30), existsSync(out) ? readdirSync(out).join(', ') : 'no folder');
        check('Delete existing files removed stale.txt', !existsSync(join(out, 'stale.txt')), readdirSync(out).join(', '));
        check('it was built in Debug for linux-x64', existsSync(join(ws.folder, 'src/Shop.Web/bin/Debug/net10.0/linux-x64/Shop.Web.dll')), existsSync(join(ws.folder, 'src/Shop.Web/bin')) ? readdirSync(join(ws.folder, 'src/Shop.Web/bin')).join(', ') : 'no bin');

        await panel.getByText('Open .pubxml', { exact: true }).click();
        check('Open .pubxml opens FolderProfile1.pubxml in an editor', await until(async () => await win.locator('.tab[aria-label*="FolderProfile1.pubxml"]').count() > 0, 15),
            JSON.stringify(await win.locator('.tab').allInnerTexts()));
    });

    await part('a profile of another target', async () => {
        writeFileSync(join(profiles, 'ShopAzure.pubxml'), `<?xml version="1.0" encoding="utf-8"?>
<Project>
  <PropertyGroup>
    <WebPublishMethod>MSDeploy</WebPublishMethod>
    <PublishProvider>AzureWebSite</PublishProvider>
    <LastUsedBuildConfiguration>Release</LastUsedBuildConfiguration>
    <SiteUrlToLaunchAfterPublish>https://shop.azurewebsites.net</SiteUrlToLaunchAfterPublish>
    <MSDeployServiceURL>shop.scm.azurewebsites.net:443</MSDeployServiceURL>
    <DeployIisAppPath>shop</DeployIisAppPath>
    <_TargetId>AzureWebApp</_TargetId>
  </PropertyGroup>
</Project>
`);
        // the tab reads the profiles when it opens
        await closeActiveEditor(win);
        await closeActiveEditor(win);
        await open();
        await panel.locator('[aria-label="Publish profile"]').first().click();
        await panel.getByRole('option', { name: 'ShopAzure', exact: true }).click();
        check('the profile of another target says it is not supported yet and that Visual Studio can publish it', await until(async () => /This profile publishes with .*which is not supported yet\. Visual Studio can publish it\./.test(await body()), 15), (await body()).slice(0, 500));
        check('and its Publish button is off', await panel.getByRole('button', { name: 'Publish', exact: true }).isDisabled());
    });
} finally { await app.close(); }
