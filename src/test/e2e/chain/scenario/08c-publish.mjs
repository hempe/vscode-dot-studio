// Chapter 8, part c: Publish (docs/publish.md) on the sample's Shop.Web, the rest of check-publish.mjs (migration package P10, lift and
// shift: one step per part of the check, each check(...) a `rec` of its label, helpers/p10.mjs). A folder profile from Finish to a
// self-contained single file, rename and delete, a profile made in Visual Studio, every setting of a folder profile through the form, a
// profile of another target (FTP), Delete existing files only inside the solution's folder (1.9), Azure App Service against the stand-in
// of chapter 8 (helpers/p10.mjs: the Windows app contoso-intranet for Visual Studio's Web Deploy profile, the Linux app contoso-shop for a
// new Zip Deploy profile), and a deployment Kudu refuses.
//
// Fixtures -> how they enter the chain: chapter 8's workspace after its own steps (Contoso as the sample, built); chapter 8's launch gives
// VS Code the stand-in's addresses and the stand-in `az` first in PATH. The last step takes the profiles and publish folders out again, so
// the workspace is the sample.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collapseAll, fresh, json, tfm } from '../steps-lib.mjs';
import { AZURE_TOKEN, RECORDS_BROWSER, labels, na, openedUrls, read, rec, startAzure, stopAzure, tools } from '../helpers/p10.mjs';

const PROFILES = 'src/Shop.Web/Properties/PublishProfiles';
const profile = (ctx, name) => read(ctx.at(PROFILES, `${name}.pubxml`));
const profileNames = ctx => existsSync(ctx.at(PROFILES)) ? readdirSync(ctx.at(PROFILES)) : [];
const body = async ctx => (await ctx.state.panel.locator('body').innerText()).replace(/\s+/g, ' ');
/** Shop.Web's menu > Publish...: the tab's frame (ctx.state.panel) */
async function open(ctx) {
    const tree = await ctx.tree();
    await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Publish...']);
    ctx.state.panel = await ctx.L.findFrame(ctx.win, /Publish Shop\.Web/, 40);
    return ctx.state.panel;
}
/** The tab, or open it (a step after a failed one: the reset closed every editor) */
const panelOf = async ctx => (ctx.state.panel && await ctx.state.panel.locator('body').count().catch(() => 0)) ? ctx.state.panel : open(ctx);
const pick = async (ctx, id, option) => {
    const panel = ctx.state.panel;
    await panel.locator(`#${id}`).click();
    await panel.getByRole('option', { name: option, exact: true }).click();
    await ctx.win.waitForTimeout(400); // deliberate: lets the option list close after a pick (input); the checks after a pick wait for their state
};
const selectProfile = async (ctx, name) => { await ctx.state.panel.locator('[aria-label="Publish profile"]').first().click(); await ctx.state.panel.getByRole('option', { name, exact: true }).click(); };
const openSite = async (ctx, label, url) => {
    const ask = await ctx.L.modal(ctx.win, 20);
    rec(ctx, label, !!ask && ask.text.includes(url), ask?.text);
    if (ask) await ask.press('Open');
};
/** The names in a zip, from its central directory */
const zipNames = data => {
    const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (end < 0) return [];
    const names = [];
    for (let i = 0, at = data.readUInt32LE(end + 16); i < data.readUInt16LE(end + 10); i++) {
        const length = data.readUInt16LE(at + 28);
        names.push(data.toString('utf8', at + 46, at + 46 + length));
        at += 46 + length + data.readUInt16LE(at + 30) + data.readUInt16LE(at + 32);
    }
    return names;
};
const INTRANET_ID = '/subscriptions/b3f6a1c2-4d5e-4f60-9a7b-1c2d3e4f5a6b/resourceGroups/contoso-legacy-rg/providers/Microsoft.Web/sites/contoso-intranet';
const SHOP_ID = '/subscriptions/b3f6a1c2-4d5e-4f60-9a7b-1c2d3e4f5a6b/resourceGroups/contoso-shop-rg/providers/Microsoft.Web/sites/contoso-shop';

const step = (id, title, budget, tour, run, list) => ({ id, title, budget, tour: { doc: 'docs/publish.md', ...tour }, run, expect: labels(list) });

export default {
    id: 8, title: 'Web and data', from: 'checkpoint-2',
    leaves: 'Contoso built (Debug), as the sample: no gRPC reference, no model change or migration, no publish profile, nothing running; dotnet-ef restored',
    steps: [
        step('8.35', 'Publish to a folder: Finish writes FolderProfile.pubxml; Publish ends with "Published. Open folder"', 420,
            { do: 'Right-click **Shop.Web** > **Publish...**; **Finish**; **Publish**.', expect: 'FolderProfile.pubxml in Properties/PublishProfiles; the output in the terminal; "Published. Open folder".' },
            async ctx => {
                const t = tools(ctx);
                await fresh(ctx);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                await ctx.L.settle(ctx.win, tree);
                rec(ctx, 'Publish... opens the tab', !!await open(ctx));
                const panel = ctx.state.panel;
                await t.eventually('it starts with "Publish to a folder"', () => body(ctx), text => /Publish to a folder/.test(text), { detail: text => text.slice(0, 300) });
                const location = panel.locator('#new-location');
                if (!(await location.inputValue()).trim()) await location.fill('bin/Release/publish/');
                ctx.note(`the default folder is ${await location.inputValue()}`);
                await panel.getByRole('button', { name: 'Finish' }).click();
                rec(ctx, 'Finish creates Properties/PublishProfiles/FolderProfile.pubxml', await t.until(() => existsSync(ctx.at(PROFILES, 'FolderProfile.pubxml')), 20));
                await panel.getByRole('button', { name: 'Publish', exact: true }).click();
                rec(ctx, 'Publish ends with "Published. Open folder"', await t.until(async () => /Published\. Open folder/.test(await body(ctx)), 240), (await body(ctx)).slice(0, 400));
                const terminal = await t.terminalText();
                rec(ctx, 'the output is in the terminal', /dotnet publish|Shop\.Web ->|publish/i.test(terminal), terminal.slice(-300));
            }, ['Publish... opens the tab', 'it starts with "Publish to a folder"', 'Finish creates Properties/PublishProfiles/FolderProfile.pubxml', 'Publish ends with "Published. Open folder"', 'the output is in the terminal']),

        step('8.36', 'Show all settings: self-contained, linux-x64, single file, Save; Publish again writes one executable', 600,
            { do: '**Show all settings**; Self-contained, linux-x64, Produce single file, Delete existing files; **Save**; **Publish**.', expect: 'The profile has SelfContained, RuntimeIdentifier linux-x64 and PublishSingleFile; the folder holds one executable Shop.Web, no Shop.Web.dll.' },
            async ctx => {
                const t = tools(ctx);
                const panel = await panelOf(ctx);
                await panel.getByRole('button', { name: 'Show all settings' }).click();
                await ctx.win.waitForTimeout(800); // deliberate: lets the settings show before the picks (input)
                await pick(ctx, 'deployment', 'Self-contained');
                await pick(ctx, 'runtime', 'linux-x64');
                await panel.locator('#single-file').check();
                await panel.locator('#delete-existing').check();
                await panel.getByRole('button', { name: 'Save' }).click();
                const xml = () => profile(ctx, 'FolderProfile');
                rec(ctx, 'Save writes self-contained, linux-x64 and single file into the profile', await t.until(() => /<SelfContained>true<\/SelfContained>/.test(xml()) && /<RuntimeIdentifier>linux-x64<\/RuntimeIdentifier>/.test(xml()) && /<PublishSingleFile>true<\/PublishSingleFile>/.test(xml()), 20), xml());
                const dir = /<PublishDir>([^<]+)<\/PublishDir>/.exec(xml())?.[1] ?? /<PublishUrl>([^<]+)<\/PublishUrl>/.exec(xml())?.[1];
                await panel.getByRole('button', { name: 'Publish', exact: true }).click();
                // The status still says Published. from the first run: wait for this run to start and end
                rec(ctx, 'publishing again starts', await t.until(async () => /Publishing/.test(await body(ctx)), 30), (await body(ctx)).slice(0, 300));
                rec(ctx, 'and ends with "Published."', await t.until(async () => /Published\. Open folder/.test(await body(ctx)), 400), (await body(ctx)).slice(0, 400));
                const out = dir ? ctx.at('src/Shop.Web', dir.replace(/\\/g, '/')) : '';
                const files = out && existsSync(out) ? readdirSync(out) : [];
                const size = files.includes('Shop.Web') ? statSync(join(out, 'Shop.Web')).size : 0;
                rec(ctx, 'the folder holds one executable Shop.Web (self-contained, tens of MB) and no Shop.Web.dll', size > 20e6 && !files.includes('Shop.Web.dll'), JSON.stringify({ out, size, files }));
            }, ['Save writes self-contained, linux-x64 and single file into the profile', 'publishing again starts', 'and ends with "Published."',
                'the folder holds one executable Shop.Web (self-contained, tens of MB) and no Shop.Web.dll']),

        step('8.37', 'Rename and Delete of the profile', 120,
            { do: 'Click **Rename**, type Renamed; click **Delete**, answer **Delete**.', expect: 'Renamed.pubxml, then no .pubxml; Delete asks first.' },
            async ctx => {
                const t = tools(ctx);
                const panel = await panelOf(ctx);
                await panel.getByText('Rename', { exact: true }).click();
                await ctx.L.answerInput(ctx.win, 'Renamed');
                rec(ctx, 'Rename renames the .pubxml', await t.until(() => existsSync(ctx.at(PROFILES, 'Renamed.pubxml')) && !existsSync(ctx.at(PROFILES, 'FolderProfile.pubxml')), 20), JSON.stringify(profileNames(ctx)));
                await panel.getByText('Delete', { exact: true }).click();
                const ask = await ctx.L.modal(ctx.win);
                rec(ctx, 'Delete asks first', !!ask && /Delete the publish profile 'Renamed'\?/.test(ask.text), ask?.text);
                if (ask) await ask.press('Delete');
                rec(ctx, 'and deletes the .pubxml', await t.until(() => !existsSync(ctx.at(PROFILES, 'Renamed.pubxml')), 20), JSON.stringify(profileNames(ctx)));
            }, ['Rename renames the .pubxml', 'Delete asks first', 'and deletes the .pubxml']),

        step('8.38', 'A folder profile made in Visual Studio (PublishUrl) shows in the tab and publishes into its folder', 420,
            { do: 'Write Visual Studio\'s VSProfile.pubxml (PublishUrl bin\\Release\\<tfm>\\vs-publish\\); open **Publish...** again; **Publish**.', expect: 'VSProfile shows; Shop.Web.dll in vs-publish.' },
            async ctx => {
                const t = tools(ctx);
                mkdirSync(ctx.at(PROFILES), { recursive: true });
                writeFileSync(ctx.at(PROFILES, 'VSProfile.pubxml'), `<?xml version="1.0" encoding="utf-8"?>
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
    <PublishUrl>bin\\Release\\${tfm()}\\vs-publish\\</PublishUrl>
    <WebPublishMethod>FileSystem</WebPublishMethod>
    <_TargetId>Folder</_TargetId>
  </PropertyGroup>
</Project>
`);
                await fresh(ctx);
                await open(ctx);
                rec(ctx, 'the Visual Studio profile shows in the tab', await t.until(async () => /VSProfile/.test(await body(ctx)), 20), (await body(ctx)).slice(0, 300));
                await ctx.state.panel.getByRole('button', { name: 'Publish', exact: true }).click();
                rec(ctx, 'and publishes', await t.until(async () => /Published\. Open folder/.test(await body(ctx)), 240) && existsSync(ctx.at(`src/Shop.Web/bin/Release/${tfm()}/vs-publish/Shop.Web.dll`)), (await body(ctx)).slice(0, 300));
            }, ['the Visual Studio profile shows in the tab', 'and publishes']),

        step('8.39', 'Every setting of a folder profile through the form: New profile twice, Debug, linux-x64, ReadyToRun, Delete existing files; Publish; Open .pubxml', 600,
            { do: '**New profile** twice (bin/pub-a/, bin/pub-b/); **Show all settings**: Debug, linux-x64, ReadyToRun, Delete existing files, bin/pub-r2r/; **Save**; **Publish**; **Open .pubxml**.', expect: 'FolderProfile and FolderProfile1; ReadyToRun only with a runtime, Trim only self-contained; the summary; the files in bin/pub-r2r built in Debug for linux-x64, stale.txt deleted; FolderProfile1.pubxml opens.' },
            async ctx => {
                const t = tools(ctx);
                const panel = await panelOf(ctx);
                const xml = name => profile(ctx, name);
                for (const [name, location] of [['FolderProfile', 'bin/pub-a/'], ['FolderProfile1', 'bin/pub-b/']]) {
                    await panel.getByRole('button', { name: 'New profile' }).click();
                    await panel.locator('#new-location').fill(location);
                    await panel.getByRole('button', { name: 'Finish' }).click();
                    rec(ctx, 'New profile > Finish writes ${name}.pubxml with the folder ${location}', await t.until(() => xml(name).includes(`<PublishDir>${location}</PublishDir>`) && xml(name).includes('</Project>'), 20), `${name}: ${xml(name) || profileNames(ctx).join(', ')}`);
                }
                rec(ctx, 'the new profile is the selected one', await t.until(async () => /FolderProfile1/.test(await panel.locator('[aria-label="Publish profile"]').first().innerText({ timeout: 1000 }).catch(() => '')), 10));

                await panel.getByRole('button', { name: 'Show all settings' }).click();
                await panel.locator('#configuration').waitFor({ timeout: 10000 });
                await pick(ctx, 'configuration', 'Debug');
                rec(ctx, 'ReadyToRun is off without a runtime', await panel.locator('#ready-to-run').isDisabled());
                rec(ctx, 'Trim is off while framework-dependent', await panel.locator('#trim').isDisabled());
                await pick(ctx, 'runtime', 'linux-x64');
                rec(ctx, 'with a runtime ReadyToRun can be turned on', !await panel.locator('#ready-to-run').isDisabled());
                rec(ctx, 'Trim still is off (framework-dependent)', await panel.locator('#trim').isDisabled());
                await pick(ctx, 'deployment', 'Self-contained');
                rec(ctx, 'self-contained: Trim can be turned on', !await panel.locator('#trim').isDisabled());
                await pick(ctx, 'deployment', 'Framework-dependent');
                rec(ctx, 'back to framework-dependent: Trim is off again', await panel.locator('#trim').isDisabled());
                await panel.locator('#ready-to-run').check();
                await panel.locator('#delete-existing').check();
                await panel.locator('#location').fill('bin/pub-r2r/');
                await panel.getByRole('button', { name: 'Save' }).click();
                rec(ctx, 'Save writes Debug, linux-x64, ReadyToRun, the folder and Delete existing files into FolderProfile1.pubxml', await t.until(() => {
                    const text = xml('FolderProfile1');
                    return /<Configuration>Debug<\/Configuration>/.test(text) && /<RuntimeIdentifier>linux-x64<\/RuntimeIdentifier>/.test(text) && /<PublishReadyToRun>true<\/PublishReadyToRun>/.test(text)
                        && /<PublishDir>bin\/pub-r2r\/<\/PublishDir>/.test(text) && /<DeleteExistingFiles>true<\/DeleteExistingFiles>/.test(text) && !/<PublishTrimmed>true/.test(text);
                }, 20), xml('FolderProfile1'));
                rec(ctx, 'FolderProfile.pubxml is not changed', /<PublishDir>bin\/pub-a\/<\/PublishDir>/.test(xml('FolderProfile')) && !/linux-x64/.test(xml('FolderProfile')), xml('FolderProfile'));
                const summaryShows = text => /Configuration Debug/.test(text) && /Deployment mode Framework-dependent/.test(text) && /Target runtime linux-x64/.test(text)
                    && /File publish options Delete existing files, ReadyToRun/.test(text) && /Target location \S*pub-r2r/.test(text);
                rec(ctx, 'back on the summary: Debug, Framework-dependent, linux-x64, the folder and the file options', await t.until(async () => summaryShows(await body(ctx)), 15), (await body(ctx)).slice(0, 800));

                const out = ctx.at('src/Shop.Web/bin/pub-r2r');
                mkdirSync(out, { recursive: true });
                writeFileSync(join(out, 'stale.txt'), 'from an earlier publish');
                await panel.getByRole('button', { name: 'Publish', exact: true }).click();
                rec(ctx, 'publishing starts', await t.until(async () => /Publishing/.test(await body(ctx)), 30), (await body(ctx)).slice(0, 300));
                rec(ctx, 'and ends with "Published."#2', await t.until(async () => /Published\. Open folder/.test(await body(ctx)), 400), (await body(ctx)).slice(0, 400));
                rec(ctx, 'the files are in bin/pub-r2r (Shop.Web.dll, no apphost of another runtime)', await t.until(() => existsSync(join(out, 'Shop.Web.dll')) && existsSync(join(out, 'Shop.Web')), 30), existsSync(out) ? readdirSync(out).join(', ') : 'no folder');
                rec(ctx, 'Delete existing files removed stale.txt', !existsSync(join(out, 'stale.txt')), readdirSync(out).join(', '));
                rec(ctx, 'it was built in Debug for linux-x64', existsSync(ctx.at(`src/Shop.Web/bin/Debug/${tfm()}/linux-x64/Shop.Web.dll`)), existsSync(ctx.at('src/Shop.Web/bin')) ? readdirSync(ctx.at('src/Shop.Web/bin')).join(', ') : 'no bin');

                await panel.getByText('Open .pubxml', { exact: true }).click();
                rec(ctx, 'Open .pubxml opens FolderProfile1.pubxml in an editor', await t.until(async () => await ctx.win.locator('.tab[aria-label*="FolderProfile1.pubxml"]').count() > 0, 15),
                    JSON.stringify(await ctx.win.locator('.tab').allInnerTexts()));
            }, ['New profile > Finish writes ${name}.pubxml with the folder ${location}', 'the new profile is the selected one', 'ReadyToRun is off without a runtime', 'Trim is off while framework-dependent',
                'with a runtime ReadyToRun can be turned on', 'Trim still is off (framework-dependent)', 'self-contained: Trim can be turned on', 'back to framework-dependent: Trim is off again',
                'Save writes Debug, linux-x64, ReadyToRun, the folder and Delete existing files into FolderProfile1.pubxml', 'FolderProfile.pubxml is not changed',
                'back on the summary: Debug, Framework-dependent, linux-x64, the folder and the file options', 'publishing starts', 'and ends with "Published."#2',
                'the files are in bin/pub-r2r (Shop.Web.dll, no apphost of another runtime)', 'Delete existing files removed stale.txt', 'it was built in Debug for linux-x64',
                'Open .pubxml opens FolderProfile1.pubxml in an editor']),

        step('8.40', 'A profile of another target (FTP, made in Visual Studio): its note, no Publish', 120,
            { do: 'Write ShopFtp.pubxml; open **Publish...** again and pick **ShopFtp**.', expect: '"This profile publishes with FTP (FTP or IIS), which is not supported yet. Visual Studio can publish it."; Publish is off.' },
            async ctx => {
                const t = tools(ctx);
                mkdirSync(ctx.at(PROFILES), { recursive: true });
                writeFileSync(ctx.at(PROFILES, 'ShopFtp.pubxml'), `<?xml version="1.0" encoding="utf-8"?>
<Project>
  <PropertyGroup>
    <WebPublishMethod>FTP</WebPublishMethod>
    <LastUsedBuildConfiguration>Release</LastUsedBuildConfiguration>
    <PublishUrl>ftp://ftp.contoso.com/site/wwwroot</PublishUrl>
    <FtpPassiveMode>True</FtpPassiveMode>
    <FtpSitePath />
    <UserName>deploy</UserName>
    <_SavePWD>True</_SavePWD>
  </PropertyGroup>
</Project>
`);
                // the tab reads the profiles when it opens
                await fresh(ctx);
                await open(ctx);
                await selectProfile(ctx, 'ShopFtp');
                rec(ctx, 'the profile of another target says it is not supported yet and that Visual Studio can publish it', await t.until(async () => /This profile publishes with FTP \(FTP or IIS\), which is not supported yet\. Visual Studio can publish it\./.test(await body(ctx)), 15), (await body(ctx)).slice(0, 500));
                rec(ctx, 'and its Publish button is off', await ctx.state.panel.getByRole('button', { name: 'Publish', exact: true }).isDisabled());
            }, ['the profile of another target says it is not supported yet and that Visual Studio can publish it', 'and its Publish button is off']),

        // 1.9: a cloned repository's profile must not empty a folder outside the solution (another project, ~/Documents)
        step('8.41', 'Delete existing files only inside the solution\'s folder: a profile with a folder outside is refused, inside it publishes', 480,
            { do: 'Write Cloned.pubxml with DeleteExistingFiles and a folder outside the solution; **Publish**; then with bin/pub-cloned/, **Publish**.', expect: '"Publish deletes existing files only inside the solution\'s folder; ... is outside."; the outside folder keeps its file; inside, the files are published and stale.txt is deleted.' },
            async ctx => {
                const t = tools(ctx);
                const outside = mkdtempSync(join(tmpdir(), 'shinobi-publish-outside-'));
                try {
                    const mine = join(outside, 'notes.txt');
                    writeFileSync(mine, 'not from a publish');
                    const profileXml = folder => `<?xml version="1.0" encoding="utf-8"?>
<Project>
  <PropertyGroup>
    <DeleteExistingFiles>true</DeleteExistingFiles>
    <LastUsedBuildConfiguration>Release</LastUsedBuildConfiguration>
    <PublishProvider>FileSystem</PublishProvider>
    <PublishDir>${folder}</PublishDir>
    <WebPublishMethod>FileSystem</WebPublishMethod>
    <_TargetId>Folder</_TargetId>
  </PropertyGroup>
</Project>
`;
                    mkdirSync(ctx.at(PROFILES), { recursive: true });
                    writeFileSync(ctx.at(PROFILES, 'Cloned.pubxml'), profileXml(outside));
                    await fresh(ctx);
                    await open(ctx);
                    await selectProfile(ctx, 'Cloned');
                    await ctx.state.panel.getByRole('button', { name: 'Publish', exact: true }).click();
                    rec(ctx, 'Publish refuses a profile that would empty a folder outside the solution, naming it', await t.until(async () => {
                        const text = await body(ctx);
                        return /Publish deletes existing files only inside the solution's folder; .* is outside\./.test(text) && text.includes(outside.split(/[\\/]/).pop());
                    }, 30), (await body(ctx)).slice(0, 600));
                    rec(ctx, "the outside folder's file is still there", read(mine) === 'not from a publish', existsSync(outside) ? readdirSync(outside).join(', ') : 'folder gone');
                    rec(ctx, 'and nothing was published into it', !existsSync(join(outside, 'Shop.Web.dll')), readdirSync(outside).join(', '));

                    // The same profile with a folder inside the solution publishes and deletes as before (Publish reads the profile again)
                    const inside = ctx.at('src/Shop.Web/bin/pub-cloned');
                    mkdirSync(inside, { recursive: true });
                    writeFileSync(join(inside, 'stale.txt'), 'from an earlier publish');
                    writeFileSync(ctx.at(PROFILES, 'Cloned.pubxml'), profileXml('bin/pub-cloned/'));
                    await ctx.state.panel.getByRole('button', { name: 'Publish', exact: true }).click();
                    rec(ctx, "inside the solution's folder: publishing starts", await t.until(async () => /Publishing/.test(await body(ctx)), 30), (await body(ctx)).slice(0, 300));
                    rec(ctx, 'and ends with "Published."#3', await t.until(async () => /Published\. Open folder/.test(await body(ctx)), 400), (await body(ctx)).slice(0, 400));
                    rec(ctx, 'the files are in bin/pub-cloned and stale.txt is deleted', await t.until(() => existsSync(join(inside, 'Shop.Web.dll')) && !existsSync(join(inside, 'stale.txt')), 30), readdirSync(inside).join(', '));
                    rec(ctx, 'the outside folder still holds its file', read(mine) === 'not from a publish');
                } finally {
                    rmSync(outside, { recursive: true, force: true });
                }
            }, ['Publish refuses a profile that would empty a folder outside the solution, naming it', "the outside folder's file is still there", 'and nothing was published into it',
                "inside the solution's folder: publishing starts", 'and ends with "Published."#3', 'the files are in bin/pub-cloned and stale.txt is deleted', 'the outside folder still holds its file']),

        step('8.42', 'An Azure App Service profile made in Visual Studio (Web Deploy, the Windows app contoso-intranet) publishes as a zip deploy', 480,
            { do: 'Write Visual Studio\'s "contoso-intranet - Web Deploy.pubxml"; open **Publish...**, pick it; **Publish**; answer **Open**.', expect: 'The summary names the Windows app, its group and Zip deploy; Kudu of contoso-intranet gets the zip with the Azure CLI\'s token; "Published to https://contoso-intranet.azurewebsites.net. Open site"; VS Code asks before it opens the site.' },
            async ctx => {
                const t = tools(ctx);
                const stand = await startAzure();
                mkdirSync(ctx.at(PROFILES), { recursive: true });
                // Visual Studio 2022, Publish > Azure > Azure App Service (Windows): Web Deploy, which needs msdeploy.exe and the password in .pubxml.user
                writeFileSync(ctx.at(PROFILES, 'contoso-intranet - Web Deploy.pubxml'), `<?xml version="1.0" encoding="utf-8"?>
<!--
https://go.microsoft.com/fwlink/?LinkID=208121.
-->
<Project>
  <PropertyGroup>
    <WebPublishMethod>MSDeploy</WebPublishMethod>
    <ResourceId>${INTRANET_ID}</ResourceId>
    <ResourceGroup>contoso-legacy-rg</ResourceGroup>
    <PublishProvider>AzureWebSite</PublishProvider>
    <LastUsedBuildConfiguration>Release</LastUsedBuildConfiguration>
    <LastUsedPlatform>Any CPU</LastUsedPlatform>
    <SiteUrlToLaunchAfterPublish>https://contoso-intranet.azurewebsites.net</SiteUrlToLaunchAfterPublish>
    <LaunchSiteAfterPublish>true</LaunchSiteAfterPublish>
    <ExcludeApp_Data>false</ExcludeApp_Data>
    <ProjectGuid>6d4b1c8e-0000-4000-8000-000000000001</ProjectGuid>
    <MSDeployServiceURL>contoso-intranet.scm.azurewebsites.net:443</MSDeployServiceURL>
    <DeployIisAppPath>contoso-intranet</DeployIisAppPath>
    <RemoteSitePhysicalPath />
    <SkipExtraFilesOnServer>true</SkipExtraFilesOnServer>
    <MSDeployPublishMethod>WMSVC</MSDeployPublishMethod>
    <EnableMSDeployBackup>true</EnableMSDeployBackup>
    <EnableMsDeployAppOffline>true</EnableMsDeployAppOffline>
    <UserName>$contoso-intranet</UserName>
    <_SavePWD>true</_SavePWD>
    <_DestinationType>AzureWebSite</_DestinationType>
    <InstallAspNetCoreSiteExtension>false</InstallAspNetCoreSiteExtension>
  </PropertyGroup>
</Project>
`);
                await fresh(ctx);
                await open(ctx);
                await selectProfile(ctx, 'contoso-intranet - Web Deploy');
                await t.eventually('the summary names the Windows app, its group and Zip deploy', () => body(ctx),
                    text => /Target Azure App Service \(Windows\)/.test(text) && /App contoso-intranet/.test(text) && /Resource group contoso-legacy-rg/.test(text) && /Deploy with Zip deploy \(the profile names Web Deploy/.test(text),
                    { timeout: 15000, detail: text => text.slice(0, 600) });
                rec(ctx, 'its Publish button is on', !await ctx.state.panel.getByRole('button', { name: 'Publish', exact: true }).isDisabled());
                const before = stand.state.uploads.length;
                await ctx.state.panel.getByRole('button', { name: 'Publish', exact: true }).click();
                rec(ctx, 'Publish ends with "Published to https://shopwin.azurewebsites.net. Open site"', await t.until(async () => /Published to https:\/\/contoso-intranet\.azurewebsites\.net\. Open site/.test(await body(ctx)), 300), (await body(ctx)).slice(0, 500));
                const upload = stand.state.uploads[before];
                rec(ctx, 'Kudu of shopwin got one zip deploy (async)', stand.state.uploads.length === before + 1 && upload?.host === 'contoso-intranet.scm.azurewebsites.net' && upload.query === '?isAsync=true' && upload.type === 'application/zip',
                    JSON.stringify(stand.state.uploads.map(u => ({ host: u.host, query: u.query, type: u.type }))));
                rec(ctx, "with the Azure CLI's token", upload?.authorization === `Bearer ${AZURE_TOKEN}`, upload?.authorization);
                const names = upload ? zipNames(upload.body) : [];
                rec(ctx, 'the zip holds the published app at its root (Shop.Web.dll, web.config, wwwroot/)', names.includes('Shop.Web.dll') && names.includes('web.config') && names.some(n => n.startsWith('wwwroot/')), names.slice(0, 20).join(', '));
                // VS Code asks before it opens a site outside its trusted domains (link protection)
                await openSite(ctx, 'LaunchSiteAfterPublish: VS Code asks to open the site', 'https://contoso-intranet.azurewebsites.net');
                if (RECORDS_BROWSER) rec(ctx, 'and the site opened in the browser', await t.until(() => openedUrls(ctx).includes('https://contoso-intranet.azurewebsites.net'), 15), openedUrls(ctx));
                else na(ctx, 'and the site opened in the browser', 'the stand-in browser writes down the URLs on Linux only (the old check looked there only)');
                // The terminal draws only the rows in view, and the build's output scrolls the command line out of it (Windows CI): its whole
                // buffer through Select All and Copy, with what is on the screen as the fallback
                await ctx.L.runCommand(ctx.win, 'Terminal: Select All').catch(() => {});
                await ctx.L.runCommand(ctx.win, 'Terminal: Copy Selection').catch(() => {});
                const copied = await ctx.app.evaluate(({ clipboard }) => clipboard.readText()).catch(() => '');
                const terminal = /WebPublishMethod/.test(copied) ? copied : `${copied}\n${await t.terminalText()}`;
                rec(ctx, 'the build is in the terminal, as a folder publish (no msdeploy)', /WebPublishMethod=FileSystem/.test(terminal) && !/msdeploy/i.test(terminal), terminal.slice(-600));
                rec(ctx, 'no temporary publish folder is left', !readdirSync(tmpdir()).some(name => name.startsWith('shinobi-publish-')), readdirSync(tmpdir()).filter(name => name.startsWith('shinobi-')).join(', '));
            }, ['the summary names the Windows app, its group and Zip deploy', 'its Publish button is on', 'Publish ends with "Published to https://shopwin.azurewebsites.net. Open site"',
                'Kudu of shopwin got one zip deploy (async)', "with the Azure CLI's token", 'the zip holds the published app at its root (Shop.Web.dll, web.config, wwwroot/)',
                'LaunchSiteAfterPublish: VS Code asks to open the site', 'and the site opened in the browser', 'the build is in the terminal, as a folder publish (no msdeploy)', 'no temporary publish folder is left']),

        step('8.43', 'New profile > Azure App Service: signed in through the Azure CLI, the Linux app contoso-shop; Finish writes Visual Studio\'s Zip Deploy profile, which publishes; Open site', 480,
            { do: '**New profile**, Target **Azure App Service**; open the **App** list, pick **contoso-shop**; **Finish**; **Publish**; answer **Open**; **Open site**, **Open**.', expect: '"Signed in as alex.morgan@contoso.com (Azure CLI)."; the apps contoso-shop and contoso-shop-staging; "contoso-shop - Zip Deploy.pubxml" as Visual Studio writes it; "Published to https://contoso-shop.azurewebsites.net. Open site".' },
            async ctx => {
                const t = tools(ctx);
                const stand = await startAzure();
                const panel = await panelOf(ctx);
                await panel.getByRole('button', { name: 'New profile' }).click();
                await pick(ctx, 'new-target', 'Azure App Service');
                await t.eventually('it signs in with the Azure CLI by itself and names the account', () => body(ctx), text => /Signed in as alex\.morgan@contoso\.com \(Azure CLI\)\./.test(text), { timeout: 30000, detail: text => text.slice(0, 600) });
                await t.eventually('it lists the subscription and the first Linux app (Function apps left out)', () => body(ctx),
                    text => /Subscription Contoso Production/.test(text) && /Resource group contoso-shop-rg/.test(text) && /App contoso-shop\b/.test(text), { timeout: 30000, detail: text => text.slice(0, 800) });
                await panel.locator('#azure-app').click();
                const offered = (await panel.getByRole('option').allInnerTexts()).map(o => o.trim());
                // (the stand-in's resource group contoso-shop-rg has two Linux web apps, a Function app; the Windows app is in another group)
                rec(ctx, 'the app list has shop only (not func, not the Windows app)', JSON.stringify(offered) === JSON.stringify(['contoso-shop', 'contoso-shop-staging']), JSON.stringify(offered));
                await panel.getByRole('option', { name: 'contoso-shop', exact: true }).click();
                await panel.getByRole('button', { name: 'Finish' }).click();
                const file = ctx.at(PROFILES, 'contoso-shop - Zip Deploy.pubxml');
                rec(ctx, 'Finish writes "shop - Zip Deploy.pubxml"', await t.until(() => existsSync(file) && read(file).includes('</Project>'), 20), profileNames(ctx).join(', '));
                const xml = read(file);
                rec(ctx, 'as Visual Studio writes it: ZipDeploy, IsLinux, the ResourceId, the site URL, no user name or password',
                    xml.includes('<WebPublishMethod>ZipDeploy</WebPublishMethod>') && xml.includes('<IsLinux>true</IsLinux>') && xml.includes(`<ResourceId>${SHOP_ID}</ResourceId>`)
                    && xml.includes('<SiteUrlToLaunchAfterPublish>https://contoso-shop.azurewebsites.net</SiteUrlToLaunchAfterPublish>') && !/UserName|_SavePWD|Password/.test(xml), xml);
                await t.eventually('the new profile is selected, with its summary', () => body(ctx), text => /Target Azure App Service \(Linux\)/.test(text) && /Deploy with Zip deploy\b/.test(text), { timeout: 15000, detail: text => text.slice(0, 600) });
                const before = stand.state.uploads.length;
                await panel.getByRole('button', { name: 'Publish', exact: true }).click();
                rec(ctx, 'and it publishes to shop', await t.until(async () => /Published to https:\/\/contoso-shop\.azurewebsites\.net\. Open site/.test(await body(ctx)), 300), (await body(ctx)).slice(0, 500));
                rec(ctx, "to shop's Kudu", stand.state.uploads[before]?.host === 'contoso-shop.scm.azurewebsites.net', JSON.stringify(stand.state.uploads.map(u => u.host)));
                const openedBefore = openedUrls(ctx).split('\n').filter(line => line.includes('https://contoso-shop.azurewebsites.net')).length;
                await openSite(ctx, 'the site of the new profile opens after the publish', 'https://contoso-shop.azurewebsites.net');
                await panel.getByText('Open site', { exact: true }).click();
                await openSite(ctx, 'Open site asks to open it again', 'https://contoso-shop.azurewebsites.net');
                if (RECORDS_BROWSER) rec(ctx, 'Open site opens it', await t.until(() => openedUrls(ctx).split('\n').filter(line => line.includes('https://contoso-shop.azurewebsites.net')).length >= openedBefore + 2, 15), openedUrls(ctx));
                else na(ctx, 'Open site opens it', 'the stand-in browser writes down the URLs on Linux only (the old check looked there only)');
            }, ['it signs in with the Azure CLI by itself and names the account', 'it lists the subscription and the first Linux app (Function apps left out)', 'the app list has shop only (not func, not the Windows app)',
                'Finish writes "shop - Zip Deploy.pubxml"', 'as Visual Studio writes it: ZipDeploy, IsLinux, the ResourceId, the site URL, no user name or password', 'the new profile is selected, with its summary',
                'and it publishes to shop', "to shop's Kudu", 'the site of the new profile opens after the publish', 'Open site asks to open it again', 'Open site opens it']),

        step('8.44', 'A deployment Kudu refuses (403): the tab says which role deploying needs', 420,
            { do: 'Pick **contoso-shop - Zip Deploy**; **Publish** while the stand-in\'s Kudu refuses.', expect: '"Azure refused it: Authorization failed for this request. Deploying needs the Website Contributor or Contributor role on the app."' },
            async ctx => {
                const t = tools(ctx);
                const stand = await startAzure();
                await panelOf(ctx);
                await selectProfile(ctx, 'contoso-shop - Zip Deploy');
                stand.state.refuse = true;
                try {
                    await ctx.state.panel.getByRole('button', { name: 'Publish', exact: true }).click();
                    rec(ctx, 'the tab says Azure refused it and which role deploying needs', await t.until(async () => /Azure refused it: Authorization failed for this request\. Deploying needs the Website Contributor or Contributor role on the app\./.test(await body(ctx)), 300), (await body(ctx)).slice(0, 500));
                } finally {
                    stand.state.refuse = false;
                }
            }, ['the tab says Azure refused it and which role deploying needs']),

        {
            id: '8.45', title: 'Clean-up: no publish profile or publish folder in Shop.Web; the stand-in for Azure stopped', budget: 90,
            tour: { do: '(the sample as it was: the tab closed, PublishProfiles and the publish folders deleted)', expect: 'Shop.Web has no publish profile.' },
            run: async ctx => {
                await fresh(ctx);
                await ctx.L.runCommand(ctx.win, 'Terminal: Kill All Terminals').catch(() => {});
                rmSync(ctx.at(PROFILES), { recursive: true, force: true });
                for (const dir of ['pub-a', 'pub-b', 'pub-r2r', 'pub-cloned']) rmSync(ctx.at('src/Shop.Web/bin', dir), { recursive: true, force: true });
                stopAzure();
            },
            expect: [{ id: '8.45/no-profile', check: async ctx => ({ ok: !existsSync(ctx.at(PROFILES)), detail: json(profileNames(ctx)) }) }],
        },
    ],
};
