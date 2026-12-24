// manual-testing.md, "Publish" (the sample's Shop.Web): Publish... starts with "Publish to a folder"; Finish creates Properties/PublishProfiles/FolderProfile.pubxml;
// Publish shows the output in the terminal and "Published. Open folder"; Show all settings: self-contained, linux-x64, single file, Save, publish again (one
// executable); rename and delete; a profile made in Visual Studio shows and publishes (an older one, with the folder as PublishUrl: found that dotnet publish
// ignored it and put the files into the default folder while the tab named PublishUrl's).
// Test audit 1.6: New profile twice names them FolderProfile and FolderProfile1; every setting of the second through the real form (Configuration
// Debug, Target location, ReadyToRun with a runtime, Trim only with self-contained, Delete existing files) is written into the .pubxml, the summary
// shows it, Publish puts the files into that folder in Debug and deletes a file that was there; Open .pubxml opens it; a profile of another
// target (FTP, made in Visual Studio) shows its note and no Publish button.
// 1.7, Azure App Service against a local stand-in for ARM and Kudu (SHINOBI_AZURE_ARM_URL, SHINOBI_AZURE_KUDU_URL) and a stand-in `az` first in
// PATH (the Azure CLI's sign-in): a Web Deploy profile made in Visual Studio (Windows app, ResourceId) publishes: dotnet publish, the zip with
// Shop.Web.dll goes to the app's Kudu with the CLI's token, "Published to <site>. Open site" and the site opens (LaunchSiteAfterPublish); New
// profile > Azure App Service lists the subscription's apps, Finish writes Visual Studio's Zip Deploy profile (no user name or password), which
// publishes too; a deployment Kudu refuses (403) says which role is missing.
// 1.9: a profile with DeleteExistingFiles and a folder outside the solution's folder is refused before publishing (the folder's file stays); the
// same profile with a folder inside the solution publishes and empties it first.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, contextMenu, findFrame, answerInput, modal, terminalText, part, settle, check, closeActiveEditor, readText, startServer, runCommand, appFramework } from './lib.mjs';
import { checkEventually } from './expect.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const ws = prepareWorkspace({});
const profiles = join(ws.folder, 'src/Shop.Web/Properties/PublishProfiles');

// Azure: ARM and Kudu on one local server; what Kudu received is kept
const SUB = '6f1c2d3e-0000-4000-8000-00000000aaaa';
const siteId = (group, name) => `/subscriptions/${SUB}/resourceGroups/${group}/providers/Microsoft.Web/sites/${name}`;
const sites = {
    shop: { id: siteId('shop-rg', 'shop'), name: 'shop', kind: 'app,linux', location: 'West Europe', properties: { resourceGroup: 'shop-rg', defaultHostName: 'shop.azurewebsites.net', hostNameSslStates: [{ name: 'shop.azurewebsites.net', hostType: 'Standard' }, { name: 'shop.scm.azurewebsites.net', hostType: 'Repository' }] } },
    shopwin: { id: siteId('legacy-rg', 'shopwin'), name: 'shopwin', kind: 'app', location: 'West Europe', properties: { resourceGroup: 'legacy-rg', defaultHostName: 'shopwin.azurewebsites.net', hostNameSslStates: [{ name: 'shopwin.scm.azurewebsites.net', hostType: 'Repository' }] } },
    func: { id: siteId('shop-rg', 'func'), name: 'func', kind: 'functionapp,linux', properties: { resourceGroup: 'shop-rg', defaultHostName: 'func.azurewebsites.net' } },
};
const kudu = { uploads: [], refuse: false, polls: 0 };
const fake = await startServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const json = (status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    if (url.pathname === '/arm/subscriptions') return json(200, { value: [{ subscriptionId: SUB, displayName: 'Contoso Production', state: 'Enabled', tenantId: 't' }] });
    if (url.pathname === `/arm/subscriptions/${SUB}/providers/Microsoft.Web/sites`) return json(200, { value: Object.values(sites) });
    const site = Object.values(sites).find(s => url.pathname === `/arm${s.id}`);
    if (site) return json(200, site);
    const deploy = /^\/kudu\/([^/]+)\/api\/zipdeploy$/.exec(url.pathname);
    if (deploy && req.method === 'POST') {
        const chunks = [];
        req.on('data', chunk => chunks.push(chunk));
        req.on('end', () => {
            kudu.uploads.push({ host: deploy[1], query: url.search, authorization: req.headers.authorization, type: req.headers['content-type'], body: Buffer.concat(chunks) });
            if (kudu.refuse) return json(403, { Message: 'Authorization failed for this request.' });
            kudu.polls = 0;
            json(202, {}, { Location: `${fake.url}/kudu/${deploy[1]}/api/deployments/latest` });
        });
        return;
    }
    if (/^\/kudu\/[^/]+\/api\/deployments\/latest$/.test(url.pathname)) {
        return ++kudu.polls < 2 ? json(202, { complete: false, status: 1, progress: 'Extracting the zip' }) : json(200, { complete: true, status: 4, status_text: '' });
    }
    json(404, { error: { code: 'NotFound', message: `no ${url.pathname}` } });
});
// The Azure CLI's stand-in (signed in, a token whose upn names the account) and a browser stand-in that writes down the URLs it gets
const fakeBin = mkdtempSync(join(tmpdir(), 'shinobi-fake-az-'));
const token = `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify({ upn: 'tester@contoso.com' })).toString('base64url')}.sig`;
const answer = JSON.stringify({ accessToken: token, subscription: SUB, tenant: 't', tokenType: 'Bearer' });
if (process.platform === 'win32') writeFileSync(join(fakeBin, 'az.cmd'), `@echo ${answer}\r\n`);
else writeFileSync(join(fakeBin, 'az'), `#!/bin/sh\necho '${answer}'\n`, { mode: 0o755 });
// Linux: the site the tab opens goes to this stand-in (the browser of the desktop must not open); elsewhere only VS Code's question is checked
const openedLog = join(fakeBin, 'opened-urls.log');
const recordsBrowser = process.platform === 'linux';
if (recordsBrowser) {
    writeFileSync(join(fakeBin, 'xdg-open'), `#!/bin/sh\necho "$@" >> '${openedLog}'\n`, { mode: 0o755 });
    process.env.BROWSER = join(fakeBin, 'xdg-open');
}
process.env.PATH = `${fakeBin}${delimiter}${process.env.PATH}`;
const opened = () => existsSync(openedLog) ? readFileSync(openedLog, 'utf8') : '';
/** The names in a zip, from its central directory */
const zipNames = body => {
    const end = body.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    if (end < 0) return [];
    const names = [];
    for (let i = 0, at = body.readUInt32LE(end + 16); i < body.readUInt16LE(end + 10); i++) {
        const length = body.readUInt16LE(at + 28);
        names.push(body.toString('utf8', at + 46, at + 46 + length));
        at += 46 + length + body.readUInt16LE(at + 30) + body.readUInt16LE(at + 32);
    }
    return names;
};

const { app, win } = await launch(ws, { env: { SHINOBI_AZURE_ARM_URL: `${fake.url}/arm`, SHINOBI_AZURE_KUDU_URL: `${fake.url}/kudu/{host}` } });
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
    const openSite = async (name, url) => {
        const ask = await modal(win, 20);
        check(name, !!ask && ask.text.includes(url), ask?.text);
        if (ask) await ask.press('Open');
    };
    const selectProfile = async name => { await panel.locator('[aria-label="Publish profile"]').first().click(); await panel.getByRole('option', { name, exact: true }).click(); };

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
    <PublishUrl>bin\\Release\\${tfm}\\vs-publish\\</PublishUrl>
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
        check('and publishes', await until(async () => /Published\. Open folder/.test(await body()), 240) && existsSync(join(ws.folder, `src/Shop.Web/bin/Release/${tfm}/vs-publish/Shop.Web.dll`)), (await body()).slice(0, 300));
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
        check('it was built in Debug for linux-x64', existsSync(join(ws.folder, `src/Shop.Web/bin/Debug/${tfm}/linux-x64/Shop.Web.dll`)), existsSync(join(ws.folder, 'src/Shop.Web/bin')) ? readdirSync(join(ws.folder, 'src/Shop.Web/bin')).join(', ') : 'no bin');

        await panel.getByText('Open .pubxml', { exact: true }).click();
        check('Open .pubxml opens FolderProfile1.pubxml in an editor', await until(async () => await win.locator('.tab[aria-label*="FolderProfile1.pubxml"]').count() > 0, 15),
            JSON.stringify(await win.locator('.tab').allInnerTexts()));
    });

    await part('a profile of another target', async () => {
        mkdirSync(profiles, { recursive: true });
        writeFileSync(join(profiles, 'ShopFtp.pubxml'), `<?xml version="1.0" encoding="utf-8"?>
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
        await closeActiveEditor(win);
        await closeActiveEditor(win);
        await open();
        await selectProfile('ShopFtp');
        check('the profile of another target says it is not supported yet and that Visual Studio can publish it', await until(async () => /This profile publishes with FTP \(FTP or IIS\), which is not supported yet\. Visual Studio can publish it\./.test(await body()), 15), (await body()).slice(0, 500));
        check('and its Publish button is off', await panel.getByRole('button', { name: 'Publish', exact: true }).isDisabled());
    });

    // 1.9: a cloned repository's profile must not empty a folder outside the solution (another project, ~/Documents)
    await part('Delete existing files only inside the solution\'s folder', async () => {
        const outside = mkdtempSync(join(tmpdir(), 'shinobi-publish-outside-'));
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
        writeFileSync(join(profiles, 'Cloned.pubxml'), profileXml(outside));
        await closeActiveEditor(win);
        await open();
        await selectProfile('Cloned');
        await panel.getByRole('button', { name: 'Publish', exact: true }).click();
        check('Publish refuses a profile that would empty a folder outside the solution, naming it', await until(async () => {
            const text = await body();
            return /Publish deletes existing files only inside the solution's folder; .* is outside\./.test(text) && text.includes(outside.split(/[\\/]/).pop());
        }, 30), (await body()).slice(0, 600));
        check('the outside folder\'s file is still there', readText(mine) === 'not from a publish', existsSync(outside) ? readdirSync(outside).join(', ') : 'folder gone');
        check('and nothing was published into it', !existsSync(join(outside, 'Shop.Web.dll')), readdirSync(outside).join(', '));

        // The same profile with a folder inside the solution publishes and deletes as before (Publish reads the profile again)
        const inside = join(ws.folder, 'src/Shop.Web/bin/pub-cloned');
        mkdirSync(inside, { recursive: true });
        writeFileSync(join(inside, 'stale.txt'), 'from an earlier publish');
        writeFileSync(join(profiles, 'Cloned.pubxml'), profileXml('bin/pub-cloned/'));
        await panel.getByRole('button', { name: 'Publish', exact: true }).click();
        check('inside the solution\'s folder: publishing starts', await until(async () => /Publishing/.test(await body()), 30), (await body()).slice(0, 300));
        check('and ends with "Published."', await until(async () => /Published\. Open folder/.test(await body()), 400), (await body()).slice(0, 400));
        check('the files are in bin/pub-cloned and stale.txt is deleted', await until(() => existsSync(join(inside, 'Shop.Web.dll')) && !existsSync(join(inside, 'stale.txt')), 30), readdirSync(inside).join(', '));
        check('the outside folder still holds its file', readText(mine) === 'not from a publish');
        rmSync(outside, { recursive: true, force: true });
    });

    await part('an Azure App Service profile made in Visual Studio', async () => {
        mkdirSync(profiles, { recursive: true });
        // Visual Studio 2022, Publish > Azure > Azure App Service (Windows): Web Deploy, which needs msdeploy.exe and the password in .pubxml.user
        writeFileSync(join(profiles, 'shopwin - Web Deploy.pubxml'), `<?xml version="1.0" encoding="utf-8"?>
<!--
https://go.microsoft.com/fwlink/?LinkID=208121.
-->
<Project>
  <PropertyGroup>
    <WebPublishMethod>MSDeploy</WebPublishMethod>
    <ResourceId>${sites.shopwin.id}</ResourceId>
    <ResourceGroup>legacy-rg</ResourceGroup>
    <PublishProvider>AzureWebSite</PublishProvider>
    <LastUsedBuildConfiguration>Release</LastUsedBuildConfiguration>
    <LastUsedPlatform>Any CPU</LastUsedPlatform>
    <SiteUrlToLaunchAfterPublish>https://shopwin.azurewebsites.net</SiteUrlToLaunchAfterPublish>
    <LaunchSiteAfterPublish>true</LaunchSiteAfterPublish>
    <ExcludeApp_Data>false</ExcludeApp_Data>
    <ProjectGuid>6d4b1c8e-0000-4000-8000-000000000001</ProjectGuid>
    <MSDeployServiceURL>shopwin.scm.azurewebsites.net:443</MSDeployServiceURL>
    <DeployIisAppPath>shopwin</DeployIisAppPath>
    <RemoteSitePhysicalPath />
    <SkipExtraFilesOnServer>true</SkipExtraFilesOnServer>
    <MSDeployPublishMethod>WMSVC</MSDeployPublishMethod>
    <EnableMSDeployBackup>true</EnableMSDeployBackup>
    <EnableMsDeployAppOffline>true</EnableMsDeployAppOffline>
    <UserName>$shopwin</UserName>
    <_SavePWD>true</_SavePWD>
    <_DestinationType>AzureWebSite</_DestinationType>
    <InstallAspNetCoreSiteExtension>false</InstallAspNetCoreSiteExtension>
  </PropertyGroup>
</Project>
`);
        await closeActiveEditor(win);
        await open();
        await selectProfile('shopwin - Web Deploy');
        await checkEventually('the summary names the Windows app, its group and Zip deploy', body,
            text => /Target Azure App Service \(Windows\)/.test(text) && /App shopwin/.test(text) && /Resource group legacy-rg/.test(text) && /Deploy with Zip deploy \(the profile names Web Deploy/.test(text),
            { timeout: 15000, detail: text => text.slice(0, 600) });
        check('its Publish button is on', !await panel.getByRole('button', { name: 'Publish', exact: true }).isDisabled());
        const before = kudu.uploads.length;
        await panel.getByRole('button', { name: 'Publish', exact: true }).click();
        check('Publish ends with "Published to https://shopwin.azurewebsites.net. Open site"', await until(async () => /Published to https:\/\/shopwin\.azurewebsites\.net\. Open site/.test(await body()), 300), (await body()).slice(0, 500));
        const upload = kudu.uploads[before];
        check('Kudu of shopwin got one zip deploy (async)', kudu.uploads.length === before + 1 && upload?.host === 'shopwin.scm.azurewebsites.net' && upload.query === '?isAsync=true' && upload.type === 'application/zip',
            JSON.stringify(kudu.uploads.map(u => ({ host: u.host, query: u.query, type: u.type }))));
        check('with the Azure CLI\'s token', upload?.authorization === `Bearer ${token}`, upload?.authorization);
        const names = upload ? zipNames(upload.body) : [];
        check('the zip holds the published app at its root (Shop.Web.dll, web.config, wwwroot/)', names.includes('Shop.Web.dll') && names.includes('web.config') && names.some(n => n.startsWith('wwwroot/')), names.slice(0, 20).join(', '));
        // VS Code asks before it opens a site outside its trusted domains (link protection)
        await openSite('LaunchSiteAfterPublish: VS Code asks to open the site', 'https://shopwin.azurewebsites.net');
        if (recordsBrowser) check('and the site opened in the browser', await until(() => opened().includes('https://shopwin.azurewebsites.net'), 15), opened());
        // The terminal draws only the rows in view, and the build's output scrolls the command line out of it (Windows CI): its whole
        // buffer through Select All and Copy, with what is on the screen as the fallback
        await runCommand(win, 'Terminal: Select All').catch(() => {});
        await runCommand(win, 'Terminal: Copy Selection').catch(() => {});
        const copied = await app.evaluate(({ clipboard }) => clipboard.readText()).catch(() => '');
        const terminal = /WebPublishMethod/.test(copied) ? copied : `${copied}\n${await terminalText(win)}`;
        check('the build is in the terminal, as a folder publish (no msdeploy)', /WebPublishMethod=FileSystem/.test(terminal) && !/msdeploy/i.test(terminal), terminal.slice(-600));
        check('no temporary publish folder is left', !readdirSync(tmpdir()).some(name => name.startsWith('shinobi-publish-')), readdirSync(tmpdir()).filter(name => name.startsWith('shinobi-')).join(', '));
    });

    await part('a new Azure App Service profile', async () => {
        if (!panel) await open();
        await panel.getByRole('button', { name: 'New profile' }).click();
        await pick('new-target', 'Azure App Service');
        await checkEventually('it signs in with the Azure CLI by itself and names the account', body, text => /Signed in as tester@contoso\.com \(Azure CLI\)\./.test(text), { timeout: 30000, detail: text => text.slice(0, 600) });
        await checkEventually('it lists the subscription and the first Linux app (Function apps left out)', body,
            text => /Subscription Contoso Production/.test(text) && /Resource group shop-rg/.test(text) && /App shop\b/.test(text), { timeout: 30000, detail: text => text.slice(0, 800) });
        await panel.locator('#azure-app').click();
        const offered = await panel.getByRole('option').allInnerTexts();
        check('the app list has shop only (not func, not the Windows app)', JSON.stringify(offered) === JSON.stringify(['shop']), JSON.stringify(offered));
        await panel.getByRole('option', { name: 'shop', exact: true }).click();
        await panel.getByRole('button', { name: 'Finish' }).click();
        const file = join(profiles, 'shop - Zip Deploy.pubxml');
        check('Finish writes "shop - Zip Deploy.pubxml"', await until(() => existsSync(file) && readText(file).includes('</Project>'), 20), readdirSync(profiles).join(', '));
        const xml = readText(file);
        check('as Visual Studio writes it: ZipDeploy, IsLinux, the ResourceId, the site URL, no user name or password',
            xml.includes('<WebPublishMethod>ZipDeploy</WebPublishMethod>') && xml.includes('<IsLinux>true</IsLinux>') && xml.includes(`<ResourceId>${sites.shop.id}</ResourceId>`)
            && xml.includes('<SiteUrlToLaunchAfterPublish>https://shop.azurewebsites.net</SiteUrlToLaunchAfterPublish>') && !/UserName|_SavePWD|Password/.test(xml), xml);
        await checkEventually('the new profile is selected, with its summary', body, text => /Target Azure App Service \(Linux\)/.test(text) && /Deploy with Zip deploy\b/.test(text), { timeout: 15000, detail: text => text.slice(0, 600) });
        const before = kudu.uploads.length;
        await panel.getByRole('button', { name: 'Publish', exact: true }).click();
        check('and it publishes to shop', await until(async () => /Published to https:\/\/shop\.azurewebsites\.net\. Open site/.test(await body()), 300), (await body()).slice(0, 500));
        check('to shop\'s Kudu', kudu.uploads[before]?.host === 'shop.scm.azurewebsites.net', JSON.stringify(kudu.uploads.map(u => u.host)));
        await openSite('the site of the new profile opens after the publish', 'https://shop.azurewebsites.net');
        await panel.getByText('Open site', { exact: true }).click();
        await openSite('Open site asks to open it again', 'https://shop.azurewebsites.net');
        if (recordsBrowser) check('Open site opens it', await until(() => opened().split('\n').filter(line => line.includes('https://shop.azurewebsites.net')).length >= 2, 15), opened());
    });

    await part('a deployment Kudu refuses', async () => {
        if (!panel) await open();
        await selectProfile('shop - Zip Deploy');
        kudu.refuse = true;
        await panel.getByRole('button', { name: 'Publish', exact: true }).click();
        check('the tab says Azure refused it and which role deploying needs', await until(async () => /Azure refused it: Authorization failed for this request\. Deploying needs the Website Contributor or Contributor role on the app\./.test(await body()), 300), (await body()).slice(0, 500));
        kudu.refuse = false;
    });
} finally { await app.close(); fake.close(); }
