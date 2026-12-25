// manual-testing.md, NuGet feeds and their configs, against local feeds (startFeed: packages packed with `dotnet pack` into a folder of the check's
// temp copy) with a throwaway HOME; nothing of the real NuGet.Config, package cache or credentials is read. Each part starts its own VS Code:
// - token: a feed that answers 401 without `Authorization: Basic me:a&b<c` (an expired token in the solution's NuGet.Config, an older one in an XML
//   comment): the rejection offers Enter New Token..., the token with `&` and `<` works (Browse, restore, Installed, Updates);
//   the commented token is never sent; a second visit is answered from the cache (no request reaches the feed); the cache files in the
//   extension's global storage are named by hashes only (mode 600 in a 700 folder on Linux), and neither they nor the log at debug level hold
//   the token; nuget.org by its V2 address (`https://www.nuget.org/api/v2/`) still finds packages (needs the network)
//   Enter New Token keeps the token in VS Code's Secret Storage (#160): NuGet.Config keeps the old password until Remove It from NuGet.Config,
//   Restore NuGet Packages (a task) gets the token, no file of the profile or workspace holds it in clear
// - secret-storage (#160): Move NuGet Feed Passwords to Secret Storage... takes a clear-text password out of the user NuGet.Config (only on
//   the command), the restore VS Code starts and Browse use it, also after a restart; Remove NuGet Feed Tokens from Secret Storage... forgets it
// - token-variables (#159): a ClearTextPassword of `%SHINOBI_TEST_PAT%` and `NuGetPackageSourceCredentials_EnvFeed` (which wins over the file's
//   credentials), given to VS Code and dotnet only: dotnet restore and Browse send the variables' values; once the feeds want another token
//   the messages name the variables, offer no Enter New Token... and the NuGet.Config keeps the reference
// - consolidate: Consolidate's Package source filter with two feeds: Select all and Consolidate act on the shown packages only
// - mapping: Package Source Mapping (nuget.org `*`, the local feed `Company.*` and `Newtonsoft.Json`): the details name the mapped source, a local
//   Serilog 99.0.0 is not offered, Browse shows the local Newtonsoft.Json 1.0.0 (nuget.org has 13.x), a package no pattern matches gets the NU1100
//   note and the Installed list marks it "no source" (#92); with shinobi.nuget.packageSources off the mapping still holds
// - semver: SemVer 2 versions from a feed that behaves as nuget.org (search hides them without semVerLevel=2.0.0, the unversioned registration
//   leaves them out): Updates offers 16.0.0+build over 15.2.0, nothing from 1.0.0-RC1 to 1.0.0-beta2, a four-part 4.6.0.1-ci0042 counts as a
//   prerelease; descriptions with umlauts and CJK (sent in small pieces) show whole; VS Code in German (LANG, DOTNET_CLI_UI_LANGUAGE) opened at
//   the repository root with the solution and its nuget.config in src/
// - folder: local folders as package sources, as Visual Studio lists them: a relative `packages` folder in the solution's nuget.config with
//   a package in the <id>/<version>/ layout, a flat folder and a disabled one: Browse (the folder
//   chosen, and All) lists them and not the disabled folder's, the details show description and authors, the icon and the README from the
//   package, Install writes the reference and the project builds from the folder, a newer version `dotnet nuget push`ed into it (in its
//   layout) shows in Updates after
//   Refresh; the Sources tab's Browse... picks a folder (the simple dialog) and Add saves it to the user's NuGet.Config
// - readme: a package README (served for api.nuget.org by a Playwright route) with a form, an input and a position: fixed overlay shows its
//   text without them and posts nothing; a normal README keeps its image, table and code; Unload Project and Build write the solution filter
//   into the private temp folder (mode 700)
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { userInfo } from 'node:os';
import { createHash } from 'node:crypto';
import { prepareWorkspace, isolateHome, sh, startFeed, startServer, check, part, openSolutionExplorer, openNuGetManager, settle, contextMenu,
    waitForToast, answerInput, waitForInputPrompt, modal, clearToasts, screenshotFailure, tempRoot, runCommand, expandPath, readText, waitForFileContent, waitForJsonFile,
    findFrame, answerFileDialog, userNuGetConfig, samePath, quickItems, pickQuick, appFramework } from './lib.mjs';
import { launch, until, openTab, search, selectPackage, packageRow, text, closeEditors, prepareCpm, FEED, button, projectVersions } from './cpm-lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const basic = (user, password) => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
const config = (sources, extra = '') => `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n${sources}  </packageSources>\n${extra}</configuration>\n`;

/** Packs a net10.0 library under each [id, version] into the folder (a version with +metadata: the file is renamed to carry it, as the feed reads it) */
async function packInto(work, feedDir, list) {
    const lib = join(work, 'pkg-src');
    mkdirSync(lib, { recursive: true });
    mkdirSync(feedDir, { recursive: true });
    writeFileSync(join(lib, 'Pkg.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>${tfm}</TargetFramework><Authors>Feed Author</Authors><Description>A package of the local feed</Description></PropertyGroup></Project>`);
    writeFileSync(join(lib, 'C.cs'), 'public class C {}');
    await sh({ folder: lib }, 'dotnet build -c Release --disable-build-servers -nologo -v q');
    for (const [id, version] of list) {
        const out = await sh({ folder: lib }, `dotnet pack --no-build -c Release --disable-build-servers -nologo -v q -p:PackageId=${id} -p:Version=${version} -o "${feedDir}"`);
        const plain = version.replace(/\+.*$/, '');
        if (plain !== version) renameSync(join(feedDir, `${id}.${plain}.nupkg`), join(feedDir, `${id}.${version}.nupkg`));
        if (!existsSync(join(feedDir, `${id}.${version}.nupkg`))) console.log(`pack ${id} ${version} said:\n${out}`);
    }
}

/** A solution of one net10.0 project App (in `dir`) with the given package references */
function writeApp(dir, packages = []) {
    mkdirSync(join(dir, 'App'), { recursive: true });
    writeFileSync(join(dir, 'Feeds.slnx'), '<Solution>\n  <Project Path="App/App.csproj" />\n</Solution>\n');
    writeFileSync(join(dir, 'App', 'App.csproj'), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n${packages.map(([id, v]) => `    <PackageReference Include="${id}" Version="${v}" />\n`).join('')}  </ItemGroup>\n</Project>\n`);
    writeFileSync(join(dir, 'App', 'Class1.cs'), 'namespace App; public class Class1 {}\n');
}

/** The workspace folder without the Contoso sample (its settings stay) */
function emptied(ws) {
    for (const entry of readdirSync(ws.folder)) if (entry !== '.vscode') rmSync(join(ws.folder, entry), { recursive: true, force: true });
    return ws.folder;
}

/** Chooses a source in Browse's Package source dropdown (it searches again) */
async function browseSource(win, manager, name) {
    await manager.getByLabel('Package source', { exact: true }).click();
    await manager.getByRole('option', { name, exact: true }).click();
    await win.waitForTimeout(500);
}

/** A notification: its toast, or (a warning's toast hides after some seconds) its row in the notification center */
async function notification(win, pattern, seconds = 40) {
    const toast = await waitForToast(win, pattern, 3);
    if (toast) return toast;
    await runCommand(win, 'Notifications: Show Notifications');
    const item = win.locator('.notifications-center .notification-list-item').filter({ hasText: pattern }).first();
    return await item.waitFor({ timeout: seconds * 1000 }).then(() => item, () => undefined);
}

const listed = async (manager, id) => await packageRow(manager, id).count() > 0;

await part('token', async () => {
    const ws = prepareWorkspace({ 'shinobi.nuget.offerV3Migration': false });
    isolateHome(ws);
    // Our own small solution instead of Contoso (its restore would ask nuget.org for a dozen packages)
    writeApp(emptied(ws), [['Secret.Lib', '1.0.0']]);
    const feedDir = join(ws.work, 'feed');
    await packInto(ws.work, feedDir, [['Secret.Lib', '1.0.0'], ['Secret.Lib', '2.0.0']]);
    const TOKEN = 'a&b<c';
    const feed = await startFeed(feedDir, { authorize: req => req.headers.authorization === basic('me', TOKEN) });
    const nugetConfig = join(ws.folder, 'NuGet.Config');
    writeFileSync(nugetConfig, config(
        `    <add key="NuGetV2" value="https://www.nuget.org/api/v2/" />\n    <add key="Secret" value="${feed.url}" allowInsecureConnections="true" />\n`,
        '  <packageSourceCredentials>\n    <Secret>\n      <add key="Username" value="me" />\n      <!-- <add key="ClearTextPassword" value="commented-token" /> -->\n      <add key="ClearTextPassword" value="expired" />\n    </Secret>\n  </packageSourceCredentials>\n'));
    const { app, win } = await launch(ws, { args: ['--log=shinobi.dotnet-studio:debug'] });
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const manager = await openNuGetManager(win);
        await openTab(win, manager, 'Browse');
        await browseSource(win, manager, 'Secret');
        await search(win, manager, 'Secret.Lib');
        const rejected = await notification(win, /Secret.*rejected its credentials/);
        check('an expired token: the feed\'s 401 is explained', !!rejected, (await text(manager)).slice(0, 300));
        check('the expired token was sent', feed.requests.some(r => r.authorization === basic('me', 'expired')), JSON.stringify(feed.requests.slice(0, 5)));
        check('the token in the XML comment was never sent', !feed.requests.some(r => r.authorization === basic('me', 'commented-token')));
        await rejected?.getByRole('button', { name: 'Enter New Token...' }).click();
        check('Enter New Token... asks for the user name', await waitForInputPrompt(win, /User name for 'Secret'/), '');
        await answerInput(win, 'me');
        check('then for the token', await waitForInputPrompt(win, /Token or password for 'Secret'/), '');
        await answerInput(win, TOKEN);
        // #160: the token goes to VS Code's Secret Storage; the old clear-text password leaves the file only when the user says so
        const savedToast = await notification(win, /Saved the token for 'Secret' in VS Code's Secret Storage\..*still has the old password in clear text/);
        check('saved in Secret Storage, and the old clear-text password named', !!savedToast);
        check('NuGet.Config untouched until asked', /value="expired"/.test(readFileSync(nugetConfig, 'utf8')) && !readFileSync(nugetConfig, 'utf8').includes('a&amp;b'));
        await savedToast?.getByRole('button', { name: 'Remove It from NuGet.Config' }).click();
        const removed = await waitForFileContent(nugetConfig, text => !/value="expired"/.test(text) && /<add key="Secret"/.test(text));
        check('Remove It from NuGet.Config: the source\'s credentials leave the file, the source stays', removed.ok && !/packageSourceCredentials/.test(removed.text), removed.text);
        check('the new token was never written to it', !removed.text.includes('a&amp;b') && !removed.text.includes(TOKEN));
        await clearToasts(win);
        await search(win, manager, 'Secret.Lib');
        check('Browse lists the feed\'s package with the new token', await until(win, () => listed(manager, 'Secret.Lib'), 30), (await text(manager)).slice(0, 400));
        check('the feed got the token with & and <', feed.requests.some(r => r.authorization === basic('me', TOKEN)));
        // A restore VS Code starts (a task, as Restore NuGet Packages) gets the token through NuGetPackageSourceCredentials_Secret
        const assets = join(ws.folder, 'App', 'obj', 'project.assets.json');
        await contextMenu(win, tree, 'Feeds', ['Restore NuGet Packages']);
        const restoredAssets = await waitForFileContent(assets, /"Secret\.Lib\/1\.0\.0"/, { seconds: 120 });
        check('Restore NuGet Packages (a task) restores from the feed with the stored token', restoredAssets.ok, restoredAssets.text?.slice(0, 300));
        check('dotnet itself sent the token', feed.requests.some(r => /NuGet/i.test(r.agent ?? '') && r.authorization === basic('me', TOKEN)), JSON.stringify(feed.requests.filter(r => /NuGet/i.test(r.agent ?? '')).slice(0, 3)));
        await openTab(win, manager, 'Installed');
        await manager.locator('span[title="Refresh"] button').click();
        check('Installed lists Secret.Lib', await until(win, () => listed(manager, 'Secret.Lib'), 60), (await text(manager)).slice(0, 400));
        await openTab(win, manager, 'Updates');
        check('Updates offers Secret.Lib 2.0.0', await until(win, async () => /Secret\.Lib[\s\S]{0,120}2\.0\.0/.test(await text(manager)), 60), (await text(manager)).slice(0, 400));

        // A second visit within minutes is answered from the cache: no request of the extension reaches the feed (Refresh above emptied the
        // cache, so the first visit's search is made again first; requests of dotnet itself, which the manager runs, are NuGet's, not the extension's)
        await openTab(win, manager, 'Browse');
        await search(win, manager, 'Secret.Lib');
        await until(win, () => listed(manager, 'Secret.Lib'), 30);
        await win.waitForTimeout(3000);
        const ours = () => feed.requests.filter(r => !/NuGet/i.test(r.agent ?? ''));
        const before = ours().length;
        await closeEditors(win);
        const again = await openNuGetManager(win);
        await openTab(win, again, 'Updates');
        await until(win, async () => /Secret\.Lib/.test(await text(again)), 30);
        await openTab(win, again, 'Browse');
        await browseSource(win, again, 'Secret');
        await search(win, again, 'Secret.Lib');
        check('the second visit shows Secret.Lib', await until(win, () => listed(again, 'Secret.Lib'), 30));
        check('and the extension asks the feed nothing', ours().length === before, JSON.stringify(ours().slice(before)));
        check('the commented token was still never sent', !feed.requests.some(r => r.authorization === basic('me', 'commented-token')));

        // The cache on disk: file names are hashes, private to the user; no token in names nor in the log
        const cacheDir = join(ws.work, 'profile', 'User', 'globalStorage', 'shinobi.dotnet-studio', 'nuget-requests');
        const names = existsSync(cacheDir) ? readdirSync(cacheDir) : [];
        const secrets = [TOKEN, 'expired', 'commented-token', Buffer.from(`me:${TOKEN}`).toString('base64'), Buffer.from('me:expired').toString('base64')];
        const host = new URL(feed.url).host;
        check('the cache files are named by hashes only', names.length > 0 && names.every(n => /^[0-9a-f]{16,}(\.json)?$/.test(n)), names.slice(0, 5).join(', '));
        check('no feed address or token in their names', names.every(n => !n.includes(host) && !n.includes('127.0.0.1') && secrets.every(s => !n.includes(s))));
        if (process.platform !== 'win32') {
            const mode = file => (statSync(file).mode & 0o777).toString(8);
            check('the cache folder is mode 700', mode(cacheDir) === '700', mode(cacheDir));
            check('its files are mode 600', names.every(n => mode(join(cacheDir, n)) === '600'), names.map(n => mode(join(cacheDir, n))).join(' '));
        }
        const logs = [];
        const walk = dir => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.log')) logs.push(p); } };
        // the profile is a copy of a template that has the logs of the run that made it: only this session's (the newest folder)
        const sessions = readdirSync(join(ws.work, 'profile', 'logs')).sort();
        walk(join(ws.work, 'profile', 'logs', sessions.at(-1)));
        const ourLogs = logs.filter(p => /Shinobi/.test(p));
        const ourText = ourLogs.map(p => readFileSync(p, 'utf8')).join('\n');
        check('the extension\'s log is at debug level', ourLogs.length > 0 && /\[debug\]/.test(ourText), ourLogs.join(', '));
        const leaked = logs.filter(p => secrets.some(s => readFileSync(p, 'utf8').includes(s)));
        check('no log holds the token (in clear or as the Basic value)', leaked.length === 0, leaked.join(', '));
        // nuget.org by its V2 address: still finds packages (asks nuget.org)
        await browseSource(win, again, 'NuGetV2');
        await search(win, again, 'Newtonsoft.Json');
        check('a source with nuget.org\'s V2 address finds Newtonsoft.Json', await until(win, () => listed(again, 'Newtonsoft.Json'), 60), (await text(again)).slice(0, 400));
    } finally {
        await screenshotFailure(win);
        await app.close();
        feed.close();
    }
    // #160: Secret Storage keeps it encrypted, the terminals' variables are not saved: no file of the profile or the workspace has it in clear.
    // Read after VS Code has closed: on Windows a file it still holds open can't be read (EBUSY); one still busy is waited for
    const files = [];
    const walkAll = dir => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) walkAll(p); else if (e.isFile() && statSync(p).size < 32 * 1024 * 1024) files.push(p); } };
    walkAll(join(ws.work, 'profile'));
    walkAll(ws.folder);
    const readWhenFree = async file => {
        for (const end = Date.now() + 30000; ;) {
            try { return readFileSync(file); } catch (error) {
                if (error.code === 'ENOENT') return Buffer.alloc(0);
                if (!['EBUSY', 'EPERM'].includes(error.code) || Date.now() > end) throw error;
                await new Promise(resolve => setTimeout(resolve, 250));
            }
        }
    };
    const inClear = [];
    for (const file of files) {
        const content = await readWhenFree(file);
        if (content.includes(TOKEN) || content.includes(Buffer.from(`me:${TOKEN}`).toString('base64')) || content.includes(`Password=${TOKEN}`)) inClear.push(file);
    }
    check('no file of the profile or the workspace holds the token in clear', inClear.length === 0, inClear.join(', '));
});

await part('token-variables', async () => {
    // #159: a ClearTextPassword of %VAR% and NuGetPackageSourceCredentials_<name> are used as NuGet uses them, and a rejected token kept in a
    // variable is not overwritten. Both variables are given to VS Code (and dotnet) only, never set in this process for good.
    const ws = prepareWorkspace({ 'shinobi.nuget.offerV3Migration': false });
    isolateHome(ws);
    writeApp(emptied(ws), [['Secret.Lib', '1.0.0'], ['Env.Lib', '1.0.0']]);
    const varDir = join(ws.work, 'feed-var');
    const envDir = join(ws.work, 'feed-env');
    await packInto(ws.work, varDir, [['Secret.Lib', '1.0.0']]);
    await packInto(ws.work, envDir, [['Env.Lib', '1.0.0']]);
    const accepted = { var: basic('me', 'pat-from-var'), env: basic('envuser', 'pat-from-env') };
    const varFeed = await startFeed(varDir, { authorize: req => req.headers.authorization === accepted.var });
    const envFeed = await startFeed(envDir, { authorize: req => req.headers.authorization === accepted.env });
    const nugetConfig = join(ws.folder, 'NuGet.Config');
    writeFileSync(nugetConfig, config(
        `    <add key="Secret" value="${varFeed.url}" allowInsecureConnections="true" />\n    <add key="EnvFeed" value="${envFeed.url}" allowInsecureConnections="true" />\n`,
        '  <packageSourceCredentials>\n    <Secret>\n      <add key="Username" value="me" />\n      <add key="ClearTextPassword" value="%SHINOBI_TEST_PAT%" />\n    </Secret>\n'
        + '    <EnvFeed>\n      <add key="Username" value="file" />\n      <add key="ClearTextPassword" value="from-the-file" />\n    </EnvFeed>\n  </packageSourceCredentials>\n'));
    const env = { SHINOBI_TEST_PAT: 'pat-from-var', NuGetPackageSourceCredentials_EnvFeed: 'Username=envuser;Password=pat-from-env' };

    // dotnet restore with the same variables: what NuGet itself does with this config
    Object.assign(process.env, env);
    const restored = await sh(ws, 'dotnet restore Feeds.slnx --disable-build-servers').finally(() => { for (const name of Object.keys(env)) delete process.env[name]; });
    check('dotnet restore uses %SHINOBI_TEST_PAT% and NuGetPackageSourceCredentials_EnvFeed', /Restored|up-to-date/i.test(restored) && !/error/i.test(restored), restored);

    const { app, win } = await launch(ws, { env });
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const manager = await openNuGetManager(win);
        await openTab(win, manager, 'Browse');
        await browseSource(win, manager, 'Secret');
        await search(win, manager, 'Secret.Lib');
        check('%VAR% in ClearTextPassword: Browse lists the feed\'s package', await until(win, () => listed(manager, 'Secret.Lib'), 30), (await text(manager)).slice(0, 400));
        check('the feed got the variable\'s value', varFeed.requests.some(r => r.authorization === accepted.var), JSON.stringify(varFeed.requests.slice(0, 5)));
        check('never the reference itself', !varFeed.requests.some(r => r.authorization === basic('me', '%SHINOBI_TEST_PAT%')));
        await browseSource(win, manager, 'EnvFeed');
        await search(win, manager, 'Env.Lib');
        check('NuGetPackageSourceCredentials_EnvFeed: Browse lists the feed\'s package', await until(win, () => listed(manager, 'Env.Lib'), 30), (await text(manager)).slice(0, 400));
        check('the variable wins over the NuGet.Config credentials', envFeed.requests.some(r => r.authorization === accepted.env)
            && !envFeed.requests.some(r => r.authorization === basic('file', 'from-the-file')), JSON.stringify(envFeed.requests.slice(0, 5)));

        // The tokens expire: the messages name the variables and offer no new token to write over them
        accepted.var = basic('me', 'rotated');
        accepted.env = basic('envuser', 'rotated');
        await clearToasts(win);
        await browseSource(win, manager, 'Secret');
        await manager.locator('span[title="Refresh"] button').click();
        const fromVar = await notification(win, /Secret.*comes from the environment variable SHINOBI_TEST_PAT/);
        check('a rejected %VAR% token: the message names the variable', !!fromVar, (await text(manager)).slice(0, 300));
        check('and offers no Enter New Token...', !!fromVar && await fromVar.getByRole('button', { name: 'Enter New Token...' }).count() === 0
            && await fromVar.getByRole('button', { name: 'Open NuGet.Config' }).count() > 0);
        await clearToasts(win);
        await browseSource(win, manager, 'EnvFeed');
        await manager.locator('span[title="Refresh"] button').click();
        const fromEnv = await notification(win, /EnvFeed.*environment variable NuGetPackageSourceCredentials_EnvFeed/);
        check('a rejected NuGetPackageSourceCredentials_EnvFeed: the message names it', !!fromEnv, (await text(manager)).slice(0, 300));
        check('and offers no Enter New Token...', !!fromEnv && await fromEnv.getByRole('button', { name: 'Enter New Token...' }).count() === 0);
        const kept = readText(nugetConfig);
        check('the NuGet.Config still has %SHINOBI_TEST_PAT% and the file\'s own password', /value="%SHINOBI_TEST_PAT%"/.test(kept) && /value="from-the-file"/.test(kept), kept);
    } finally {
        await screenshotFailure(win);
        await app.close();
        varFeed.close();
        envFeed.close();
    }
});

await part('secret-storage', async () => {
    // #160: a clear-text password moves to VS Code's Secret Storage only with the command; the restore VS Code starts and Browse use the
    // stored token, also after a restart; Remove NuGet Feed Tokens from Secret Storage forgets it. The password is in the user's NuGet.Config
    // (%AppData%\NuGet on Windows, ~/.nuget/NuGet elsewhere)
    const ws = prepareWorkspace({ 'shinobi.nuget.offerV3Migration': false });
    isolateHome(ws);
    writeApp(emptied(ws), [['Secret.Lib', '1.0.0']]);
    const feedDir = join(ws.work, 'feed');
    await packInto(ws.work, feedDir, [['Secret.Lib', '1.0.0']]);
    const TOKEN = 'pat-moved';
    const feed = await startFeed(feedDir, { authorize: req => req.headers.authorization === basic('me', TOKEN) });
    writeFileSync(join(ws.folder, 'NuGet.Config'), config(`    <add key="Secret" value="${feed.url}" allowInsecureConnections="true" />\n`));
    const userConfig = userNuGetConfig(join(ws.work, 'home'));
    mkdirSync(dirname(userConfig), { recursive: true });
    writeFileSync(userConfig, `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSourceCredentials>\n    <Secret>\n      <add key="Username" value="me" />\n      <add key="ClearTextPassword" value="${TOKEN}" />\n    </Secret>\n  </packageSourceCredentials>\n</configuration>\n`);
    let { app, win } = await launch(ws);
    try {
        let tree = await openSolutionExplorer(win);
        await settle(win, tree);
        check('nothing moves on its own: the user NuGet.Config keeps its password', readText(userConfig).includes(TOKEN));

        await runCommand(win, '.NET: Move NuGet Feed Passwords to Secret Storage...');
        const offered = await quickItems(win);
        check('Move NuGet Feed Passwords lists the clear-text password of the user NuGet.Config, with its line',
            offered.some(item => /^Secret\b/.test(item) && item.includes(feed.url) && /NuGet\.Config:6$/.test(item)), offered.join(' | '));
        await win.keyboard.press('Enter');
        const moved = await waitForFileContent(userConfig, text => !text.includes(TOKEN) && text.includes('</configuration>'));
        check('the password left the user NuGet.Config', moved.ok && !/packageSourceCredentials/.test(moved.text), moved.text);
        check('the message says what moved and where restore gets it', !!await notification(win, /Moved 1 password to VS Code's Secret Storage\. Restore and build started from VS Code get it/));

        // A restore VS Code starts (a task) gets the token as NuGetPackageSourceCredentials_Secret
        const assets = join(ws.folder, 'App', 'obj', 'project.assets.json');
        await contextMenu(win, tree, 'Feeds', ['Restore NuGet Packages']);
        const restored = await waitForFileContent(assets, /"Secret\.Lib\/1\.0\.0"/, { seconds: 120 });
        check('Restore NuGet Packages restores from the feed with the moved token', restored.ok, restored.text?.slice(0, 300));
        check('dotnet itself sent it', feed.requests.some(r => /NuGet/i.test(r.agent ?? '') && r.authorization === basic('me', TOKEN)));

        let manager = await openNuGetManager(win);
        await openTab(win, manager, 'Browse');
        await browseSource(win, manager, 'Secret');
        await search(win, manager, 'Secret.Lib');
        check('Browse lists the feed\'s package with the moved token', await until(win, () => listed(manager, 'Secret.Lib'), 30), (await text(manager)).slice(0, 400));

        // The token stays in Secret Storage across a restart
        await app.close();
        ({ app, win } = await launch(ws, { args: ['--log=shinobi.dotnet-studio:debug'] }));
        tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const before = feed.requests.length;
        manager = await openNuGetManager(win);
        await openTab(win, manager, 'Browse');
        await browseSource(win, manager, 'Secret');
        await search(win, manager, 'Secret.Lib');
        // Refresh: the answers kept on disk from before the restart are dropped, so the feed is asked again
        await manager.locator('span[title="Refresh"] button').click();
        check('after a restart Browse still lists the package', await until(win, async () => await listed(manager, 'Secret.Lib') && feed.requests.length > before, 30), (await text(manager)).slice(0, 400));
        check('with the stored token', feed.requests.slice(before).some(r => r.authorization === basic('me', TOKEN)), JSON.stringify(feed.requests.slice(before, before + 3)));

        // Forgotten: the feed asks for credentials again
        await runCommand(win, '.NET: Remove NuGet Feed Tokens from Secret Storage...');
        const stored = await quickItems(win);
        check('Remove NuGet Feed Tokens lists the stored token with its user name', stored.some(item => /^Secret\b/.test(item) && item.includes(feed.url) && /User name: me/.test(item)), stored.join(' | '));
        // This feed's entry (a profile copied from an earlier run's may hold others)
        await pickQuick(win, new RegExp(`^Secret\\b.*${feed.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
        await win.keyboard.press('Enter');
        check('the message says it was removed', !!await notification(win, /Removed 1 token from VS Code's Secret Storage/));
        await clearToasts(win);
        const forgotten = feed.requests.length;
        await search(win, manager, 'Secret');
        check('then the feed\'s 401 says no NuGet.Config has credentials for it', !!await notification(win, /NuGet feed 'Secret' needs credentials \(401 Unauthorized\), but no NuGet\.Config has any for it/),
            `${(await text(manager)).slice(0, 300)} | requests since: ${JSON.stringify(feed.requests.slice(forgotten).map(r => [r.path, r.authorization, r.agent]))}`);
    } finally {
        await screenshotFailure(win);
        await app.close();
        feed.close();
    }
});

await part('consolidate', async () => {
    // Newtonsoft.Json (App 13.0.1, Override 13.0.2) and Polly (App 8.1.0, Legacy 8.0.0) need consolidating; Polly is on a second feed too
    const cpm = await prepareCpm({ packages: { ...FEED, Polly: ['8.0.0', '8.1.0'] } });
    const second = join(cpm.ws.work, 'feed2');
    mkdirSync(second, { recursive: true });
    for (const version of ['8.0.0', '8.1.0']) await sh({ folder: join(cpm.ws.work, 'pkg') }, `dotnet pack --no-build -c Release --disable-build-servers -nologo -v q -p:PackageId=Polly -p:Version=${version} -o "${second}"`);
    const feed2 = await startFeed(second);
    cpm.write('nuget.config', config(`    <add key="Local" value="${cpm.feed.url}" allowInsecureConnections="true" />\n    <add key="Second" value="${feed2.url}" allowInsecureConnections="true" />\n`));
    const { app, win } = await launch(cpm.ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const manager = await openNuGetManager(win);
        await openTab(win, manager, 'Consolidate');
        const left = async () => (await text(manager)).split(/Select a package|Package Details/)[0];
        check('Consolidate lists Newtonsoft.Json and Polly', await until(win, async () => /Newtonsoft\.Json/.test(await left()) && /Polly/.test(await left()), 60), (await text(manager)).slice(0, 600));
        const filter = async name => { await manager.getByLabel('Package source filter').click(); await manager.getByRole('option', { name, exact: true }).click(); };
        await filter('Second');
        check('filtered to Second only Polly is shown', await until(win, async () => /Polly/.test(await left()) && !/Newtonsoft\.Json/.test(await left()), 10), await left());
        await manager.getByText('Select all', { exact: true }).click();
        check('Select all ticks the shown package only: Consolidate (1)', await until(win, async () => await button(manager, 'Consolidate (1)').count() > 0, 10), await left());
        await filter('All');
        await until(win, async () => /Newtonsoft\.Json/.test(await left()), 10);
        const ticked = async id => packageRow(manager, id).getByRole('checkbox').evaluate(e => e.checked);
        check('with All again Newtonsoft.Json is not ticked, Polly is', !(await ticked('Newtonsoft.Json')) && await ticked('Polly'));
        const props = cpm.read('Directory.Packages.props');
        const override = cpm.read('Override/Override.csproj');
        await button(manager, 'Consolidate (1)').click();
        const question = await modal(win, 10);
        if (question) await question.press('Consolidate');
        check('Consolidate changes Polly: Legacy gets 8.1.0', await until(win, async () => /<PackageReference Include="Polly" Version="8\.1\.0" \/>/.test(cpm.read('Legacy/Legacy.csproj')), 120), cpm.read('Legacy/Legacy.csproj'));
        check('and leaves Newtonsoft.Json as it was', cpm.read('Directory.Packages.props') === props && cpm.read('Override/Override.csproj') === override);
        check('Newtonsoft.Json still needs consolidating', await until(win, async () => /Newtonsoft\.Json/.test(await left()) && !/Polly/.test(await left()), 60), await left());
        await selectPackage(win, manager, 'Newtonsoft.Json');
        const versions = await projectVersions(manager, ['App', 'Override']);
        check('App v13.0.1, Override v13.0.2 (override) still', versions.App === 'v13.0.1' && versions.Override === 'v13.0.2 (override)', JSON.stringify(versions));
    } finally {
        await screenshotFailure(win);
        await app.close();
        cpm.feed.close(); feed2.close();
    }
});

/** A workspace of App with a local feed (Company.Core, a local Serilog 99.0.0 and Newtonsoft.Json 1.0.0) next to nuget.org, mapped */
async function mappedWorkspace(settings) {
    const ws = prepareWorkspace(settings);
    isolateHome(ws);
    writeApp(emptied(ws), [['Humanizer.Core', '2.14.1']]);
    const feedDir = join(ws.work, 'feed');
    await packInto(ws.work, feedDir, [['Company.Core', '1.0.0'], ['Company.Core', '1.1.0'], ['Serilog', '99.0.0'], ['Newtonsoft.Json', '1.0.0']]);
    const feed = await startFeed(feedDir);
    const mapping = nugetOrg => `  <packageSourceMapping>\n    <packageSource key="nuget.org">\n${nugetOrg.map(p => `      <package pattern="${p}" />\n`).join('')}    </packageSource>\n    <packageSource key="Local">\n      <package pattern="Company.*" />\n      <package pattern="Newtonsoft.Json" />\n    </packageSource>\n  </packageSourceMapping>\n`;
    const write = nugetOrg => writeFileSync(join(ws.folder, 'nuget.config'), config(`    <add key="nuget.org" value="https://api.nuget.org/v3/index.json" protocolVersion="3" />\n    <add key="Local" value="${feed.url}" allowInsecureConnections="true" />\n`, mapping(nugetOrg)));
    write(['*']);
    // Humanizer.Core from nuget.org while `*` maps it there (the Installed tab reads the restore's assets)
    const restored = await sh(ws, 'dotnet restore Feeds.slnx --disable-build-servers');
    if (/error/i.test(restored)) console.log(`restore said:\n${restored}`);
    return { ws, feed, write };
}

const detailsText = async manager => (await text(manager)).split(/Package Details/).slice(1).join(' ');

await part('mapping', async () => {
    const { ws, feed, write } = await mappedWorkspace({ 'shinobi.nuget.packageSources': true });
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        let manager = await openNuGetManager(win);
        await search(win, manager, 'Company.Core');
        await selectPackage(win, manager, 'Company.Core');
        check('Company.Core\'s details name the local feed', /Package source mapping: Local/.test(await detailsText(manager)), (await detailsText(manager)).slice(0, 400));
        await search(win, manager, 'Newtonsoft.Json');
        const newtonsoft = await packageRow(manager, 'Newtonsoft.Json').innerText().catch(() => '');
        check('Browse (All) shows Newtonsoft.Json from the local feed: 1.0.0, not nuget.org\'s 13.x', /1\.0\.0/.test(newtonsoft) && !/13\.\d/.test(newtonsoft), newtonsoft);
        await selectPackage(win, manager, 'Newtonsoft.Json');
        check('and its details name the local feed', /Package source mapping: Local/.test(await detailsText(manager)), (await detailsText(manager)).slice(0, 400));
        await search(win, manager, 'Serilog');
        await selectPackage(win, manager, 'Serilog');
        check('Serilog\'s details name nuget.org', /Package source mapping: nuget\.org/.test(await detailsText(manager)), (await detailsText(manager)).slice(0, 400));
        const dropdown = manager.getByText('Version:', { exact: true }).locator('xpath=following-sibling::*[1]');
        await dropdown.locator('.vscrui-checkbox__trigger').click();
        const versions = (await dropdown.locator('.vscrui-checkbox__listbox__item').allInnerTexts()).map(v => v.trim());
        await win.keyboard.press('Escape');
        check('the local Serilog 99.0.0 is not offered', versions.length > 0 && !versions.includes('99.0.0') && versions.some(v => /^4\./.test(v)), versions.slice(0, 8).join(', '));

        // nuget.org only for Serilog and Microsoft.*: the installed Humanizer.Core matches no pattern (Browse leaves such packages out): the NU1100 note
        write(['Serilog', 'Microsoft.*']);
        await closeEditors(win);
        manager = await openNuGetManager(win);
        await openTab(win, manager, 'Installed');
        // #92: the list marks it, without opening the details
        const label = packageRow(manager, 'Humanizer.Core').locator('[data-unmapped]');
        check('Installed marks Humanizer.Core (no pattern matches) "no source" (#92)', await until(win, async () => (await label.innerText({ timeout: 1000 })).trim() === 'no source', 30),
            await packageRow(manager, 'Humanizer.Core').innerText({ timeout: 1000 }).catch(() => ''));
        await selectPackage(win, manager, 'Humanizer.Core');
        check('Humanizer.Core (no pattern matches): the NU1100 note', /no source is mapped for this package[\s\S]*NU1100/.test(await text(manager)), (await detailsText(manager)).slice(0, 400));
    } finally {
        await screenshotFailure(win);
        await app.close();
        feed.close();
    }

    // With the setting off the mapping still holds (restore follows it; #201): the details name the mapped source as with it on
    const off = await mappedWorkspace({});
    const second = await launch(off.ws);
    try {
        const tree = await openSolutionExplorer(second.win);
        await settle(second.win, tree);
        const manager = await openNuGetManager(second.win);
        await openTab(second.win, manager, 'Browse');
        await browseSource(second.win, manager, 'Local');
        await search(second.win, manager, 'Company.Core');
        await selectPackage(second.win, manager, 'Company.Core');
        const details = await detailsText(manager);
        check('setting off: Company.Core\'s details still name its mapped source (Local)', /Company\.Core/.test(details) && /Package source mapping: Local/.test(details), details.slice(0, 400));
        // #92: `*` maps Humanizer.Core to nuget.org: no label
        await openTab(second.win, manager, 'Installed');
        const listed = await until(second.win, async () => await packageRow(manager, 'Humanizer.Core').count() > 0, 30);
        check('Installed: Humanizer.Core (mapped by *) has no "no source" label (#92)', listed && await packageRow(manager, 'Humanizer.Core').locator('[data-unmapped]').count() === 0);
    } finally {
        await screenshotFailure(second.win);
        await second.app.close();
        off.feed.close();
    }
});

await part('semver', async () => {
    // VS Code at the repository root, the solution and its nuget.config in src/, the system and the .NET CLI in German
    const ws = prepareWorkspace({});
    isolateHome(ws);
    const root = join(ws.work, 'repo');
    mkdirSync(join(root, '.vscode'), { recursive: true });
    writeFileSync(join(root, '.vscode', 'settings.json'), '{}');
    const src = join(root, 'src');
    writeApp(src, [['Feed.Metadata', '15.2.0'], ['Feed.Prerelease', '1.0.0-RC1'], ['Feed.FourPart', '4.5.0']]);
    const feedDir = join(ws.work, 'feed');
    await packInto(ws.work, feedDir, [['Feed.Metadata', '15.2.0'], ['Feed.Metadata', '16.0.0+build.7'], ['Feed.Prerelease', '1.0.0-RC1'], ['Feed.Prerelease', '1.0.0-beta2'],
        ['Feed.FourPart', '4.5.0'], ['Feed.FourPart', '4.6.0.1-ci0042']]);
    const umlauts = 'Größenänderung für Übersetzungen: äöü ÄÖÜ ß. 中文说明：用于测试的软件包。日本語の説明。 ';
    const description = id => id === 'Feed.Metadata' ? `${umlauts.repeat(60)}Ende.` : `${id}: ${umlauts}`;
    const feed = await startFeed(feedDir, { nugetOrg: true, description });
    writeFileSync(join(src, 'nuget.config'), config(`    <add key="Firmenfeed" value="${feed.url}" allowInsecureConnections="true" />\n`));
    const restored = await sh({ folder: src }, 'dotnet restore Feeds.slnx --disable-build-servers');
    check('the solution restores from the local feed', !/error/i.test(restored), restored);
    const saved = { LANG: process.env.LANG, LANGUAGE: process.env.LANGUAGE, LC_ALL: process.env.LC_ALL, DOTNET_CLI_UI_LANGUAGE: process.env.DOTNET_CLI_UI_LANGUAGE };
    Object.assign(process.env, { LANG: 'de_DE.UTF-8', LANGUAGE: 'de', LC_ALL: 'de_DE.UTF-8', DOTNET_CLI_UI_LANGUAGE: 'de' });
    const listSource = await sh({ folder: src }, 'dotnet nuget list source');
    console.log(`dotnet nuget list source (German): ${listSource.split('\n').slice(0, 3).join(' | ')}`);
    let app, win;
    try {
        ({ app, win } = await launch({ work: ws.work, folder: root }));
        const tree = await openSolutionExplorer(win);
        // A solution only in a subfolder is not opened by itself since #142: Open Solution... in the empty Solution Explorer, as a user does
        await tree.getByRole('button', { name: 'Open Solution...' }).click({ timeout: 60000 });
        await until(win, async () => (await quickItems(win)).some(item => /^Feeds\.slnx/.test(item)), 30);
        await pickQuick(win, /^Feeds\.slnx/);
        await until(win, async () => await tree.locator('[data-vscode-context*="solution"]').count() > 0, 60);
        await settle(win, tree);
        const manager = await openNuGetManager(win);
        await openTab(win, manager, 'Updates');
        const updates = await until(win, async () => /Feed\.Metadata/.test(await text(manager)), 60);
        const body = await text(manager);
        check('Updates offers Feed.Metadata 16.0.0 (SemVer 2, build metadata) over 15.2.0', updates && /Feed\.Metadata[\s\S]{0,160}16\.0\.0/.test(body), body.slice(0, 600));
        const left = body.split(/Select a package|Package Details/)[0];
        check('no update from 1.0.0-RC1 to 1.0.0-beta2', !/Feed\.Prerelease/.test(left), left.slice(0, 600));
        check('the four-part 4.6.0.1-ci0042 counts as a prerelease (prerelease off: no update)', !/Feed\.FourPart/.test(left), left.slice(0, 600));
        await openTab(win, manager, 'Installed');
        await until(win, () => listed(manager, 'Feed.Metadata'), 60);
        const installedRow = await packageRow(manager, 'Feed.Metadata').innerText().catch(() => '');
        check('Installed shows 16.0.0 as the newest for Feed.Metadata', /16\.0\.0/.test(installedRow), installedRow);
        await search(win, manager, 'Feed.');
        check('Browse lists the local feed\'s packages (German, solution in src/)', await until(win, async () => await listed(manager, 'Feed.Metadata') && await listed(manager, 'Feed.FourPart'), 30), (await text(manager)).slice(0, 400));
        await selectPackage(win, manager, 'Feed.Metadata');
        const details = await detailsText(manager);
        check('the details show the long description with umlauts and CJK whole, no �', details.includes(umlauts.trim()) && details.includes('Ende.') && !details.includes('�'), details.slice(0, 300));
        check('and the feed was asked with semVerLevel=2.0.0', feed.requests.some(r => /semVerLevel=2\.0\.0/.test(r.path)));
    } finally {
        if (win) await screenshotFailure(win);
        await app?.close();
        feed.close();
        for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    }
});

await part('readme', async () => {
    const ws = prepareWorkspace({});
    isolateHome(ws);
    const posts = [];
    const trap = await startServer((req, res) => { posts.push(`${req.method} ${req.url}`); res.end('got it'); });
    const evil = `# Evil package\n\nText before the form.\n\n<form action="${trap.url}/steal" method="post"><input name="q" value="secret"><button type="submit">Send</button></form>\n\n<div style="position: fixed; top: 0; left: 0; width: 100%; height: 100%; z-index: 9999; background: red">Overlay text</div>\n\nText after the overlay.\n`;
    const normal = '# Normal package\n\n![logo](https://example.org/shinobi-check/logo.png)\n\n| Name | Value |\n|------|-------|\n| alpha | 1 |\n\n```csharp\nvar x = 42;\n```\n';
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const readmes = [];
    const { app, win } = await launch(ws);
    try {
        // The manager fetches a README from api.nuget.org itself: answered here, with the CORS header the real one sends
        await win.context().route(url => /api\.nuget\.org\/v3-flatcontainer\/.+\/readme$/.test(url.href), route => {
            const url = route.request().url();
            readmes.push(url);
            return route.fulfill({ status: 200, headers: { 'content-type': 'text/plain', 'access-control-allow-origin': '*' }, body: /newtonsoft\.json/.test(url) ? evil : normal });
        });
        await win.context().route('https://example.org/shinobi-check/**', route => route.fulfill({ status: 200, headers: { 'content-type': 'image/png', 'access-control-allow-origin': '*' }, body: png }));
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const manager = await openNuGetManager(win);
        await search(win, manager, 'Newtonsoft.Json');
        await selectPackage(win, manager, 'Newtonsoft.Json');
        await manager.getByRole('button', { name: 'README', exact: true }).click();
        check('the README tab shows the text', await until(win, async () => /Text before the form[\s\S]*Text after the overlay/.test(await text(manager)), 30), `${readmes.join(', ')} ${(await detailsText(manager)).slice(0, 300)}`);
        const dom = await manager.evaluate(() => ({
            forms: document.querySelectorAll('form').length,
            input: document.querySelectorAll('input[name="q"]').length,
            send: [...document.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Send').length,
            fixed: [...document.querySelectorAll('body *')].filter(e => getComputedStyle(e).position === 'fixed' && /Overlay text/.test(e.textContent)).length,
        }));
        check('no form, input or Send button of the README in the page', dom.forms === 0 && dom.input === 0 && dom.send === 0, JSON.stringify(dom));
        check('the overlay is not fixed', dom.fixed === 0, JSON.stringify(dom));
        await manager.getByText('Overlay text').click().catch(() => {});
        await win.keyboard.press('Enter');
        await win.waitForTimeout(1500); // deliberate: nothing may be posted; there is no state to wait for
        check('nothing was posted', posts.length === 0, posts.join(', '));

        await search(win, manager, 'Serilog');
        await selectPackage(win, manager, 'Serilog');
        await manager.getByRole('button', { name: 'README', exact: true }).click();
        await until(win, async () => /Normal package/.test(await text(manager)), 30);
        const shown = await manager.evaluate(() => ({
            img: [...document.querySelectorAll('img')].filter(i => i.src.includes('shinobi-check/logo.png')).map(i => i.complete && i.naturalWidth > 0),
            table: document.querySelectorAll('table td').length,
            code: [...document.querySelectorAll('pre code, code')].some(c => c.textContent.includes('var x = 42;')),
        }));
        check('a normal README keeps its image (loaded), table and code', shown.img.length === 1 && shown.img[0] && shown.table >= 2 && shown.code, JSON.stringify(shown));

        // Unload a project and build: the solution filter goes into the private temp folder
        await closeEditors(win);
        await expandPath(win, tree, ['Contoso', 'src']);
        await contextMenu(win, tree, 'Shop.Worker', ['Unload Project']);
        await win.waitForTimeout(1500);
        await contextMenu(win, tree, 'Contoso', ['Build']);
        const privateRoot = join(tempRoot, `shinobi-dotnet-${userInfo().username}`);
        const slnfDir = join(privateRoot, 'slnf');
        // this copy's filter (the folder keeps the filters of earlier runs with the same TMPDIR); Windows (CI run 50925600110): the path can
        // have the drive letter in lower case (VS Code's fsPath) or forward slashes, and a filter can be read while it is still being written
        const norm = path => String(path ?? '').replace(/\\/g, '/').replace(/^[a-z]:/i, drive => drive.toUpperCase());
        const solutionOf = file => { try { return JSON.parse(readText(file)).solution?.path; } catch { return undefined; } };
        const filter = () => existsSync(slnfDir) ? readdirSync(slnfDir).map(id => join(slnfDir, id, 'Contoso.slnf'))
            .find(file => existsSync(file) && norm(solutionOf(file)).startsWith(norm(ws.folder))) : undefined;
        check('the build got a solution filter in the private temp folder', await until(win, async () => !!filter(), 60), `${privateRoot}: ${existsSync(slnfDir) ? readdirSync(slnfDir).map(id => solutionOf(join(slnfDir, id, 'Contoso.slnf'))).join(', ') : 'no slnf folder'} (copy ${ws.folder})`);
        if (filter()) {
            const written = await waitForJsonFile(filter(), json => (json.solution?.projects ?? []).length > 0);
            check('it leaves out Shop.Worker', written.ok && !/Shop\.Worker/.test(written.text) && /Shop\.Core/.test(written.text), written.text);
        }
        if (process.platform !== 'win32') check('the private temp folder is mode 700', (statSync(privateRoot).mode & 0o777) === 0o700, (statSync(privateRoot).mode & 0o777).toString(8));
    } finally {
        await screenshotFailure(win);
        await app.close();
        trap.close();
    }
});

/** Packs a net10.0 library with a class `FromFolder`, an icon and a README into `out` for each [id, version] */
async function packForFolder(work, out, list) {
    const lib = join(work, 'folder-src');
    mkdirSync(lib, { recursive: true });
    mkdirSync(out, { recursive: true });
    writeFileSync(join(lib, 'Pkg.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>${tfm}</TargetFramework><Authors>Folder Author</Authors>
<Description>A package of the local folder</Description><PackageIcon>icon.png</PackageIcon><PackageReadmeFile>README.md</PackageReadmeFile></PropertyGroup>
<ItemGroup><None Include="icon.png" Pack="true" PackagePath="\\" /><None Include="README.md" Pack="true" PackagePath="\\" /></ItemGroup></Project>`);
    writeFileSync(join(lib, 'C.cs'), 'public class FromFolder {}');
    writeFileSync(join(lib, 'README.md'), '# From the folder\n\nRead me from the package.\n');
    writeFileSync(join(lib, 'icon.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'));
    await sh({ folder: lib }, 'dotnet build -c Release --disable-build-servers -nologo -v q');
    for (const [id, version] of list) {
        const said = await sh({ folder: lib }, `dotnet pack --no-build -c Release --disable-build-servers -nologo -v q -p:PackageId=${id} -p:Version=${version} -o "${out}"`);
        if (!existsSync(join(out, `${id}.${version}.nupkg`))) console.log(`pack ${id} ${version} said:\n${said}`);
    }
}

await part('folder', async () => {
    const ws = prepareWorkspace({ 'shinobi.nuget.packageSources': true });
    const home = isolateHome(ws);
    const dir = emptied(ws);
    writeApp(dir);
    const built = join(ws.work, 'built');
    await packForFolder(ws.work, built, [['Contoso.Local', '1.0.0'], ['Contoso.Local', '1.1.0'], ['Contoso.Flat', '2.0.0'], ['Contoso.Archived', '1.0.0']]);
    // `packages` next to the nuget.config (relative, as NuGet resolves it): Contoso.Local in the <id>/<version>/ layout `nuget add` writes
    // (`dotnet nuget push` into an empty folder writes a flat file; into this one it follows the layout, below). A folder is one layout or the
    // other (NuGet reads a folder with .nupkg files at the top as flat and does not find the <id>/<version>/ ones): Contoso.Flat in its own
    const feedDir = join(dir, 'packages');
    // what `nuget add` writes: the package, its SHA-512 (NuGet counts a package of this layout only with it) and its nuspec
    const versionDir = join(feedDir, 'contoso.local', '1.0.0');
    mkdirSync(versionDir, { recursive: true });
    copyFileSync(join(built, 'Contoso.Local.1.0.0.nupkg'), join(versionDir, 'contoso.local.1.0.0.nupkg'));
    writeFileSync(join(versionDir, 'contoso.local.1.0.0.nupkg.sha512'), createHash('sha512').update(readFileSync(join(versionDir, 'contoso.local.1.0.0.nupkg'))).digest('base64'));
    writeFileSync(join(versionDir, 'contoso.local.nuspec'), '<?xml version="1.0" encoding="utf-8"?>\n<package xmlns="http://schemas.microsoft.com/packaging/2013/05/nuspec.xsd">\n  <metadata>\n    <id>Contoso.Local</id>\n    <version>1.0.0</version>\n    <authors>Folder Author</authors>\n    <description>A package of the local folder</description>\n  </metadata>\n</package>\n');
    const flatDir = join(ws.work, 'flat');
    mkdirSync(flatDir, { recursive: true });
    copyFileSync(join(built, 'Contoso.Flat.2.0.0.nupkg'), join(flatDir, 'Contoso.Flat.2.0.0.nupkg'));
    const archive = join(ws.work, 'archive');
    mkdirSync(archive, { recursive: true });
    copyFileSync(join(built, 'Contoso.Archived.1.0.0.nupkg'), join(archive, 'Contoso.Archived.1.0.0.nupkg'));
    writeFileSync(join(dir, 'nuget.config'), config(`    <add key="Local" value="packages" />\n    <add key="Flat" value="${flatDir}" />\n    <add key="Archive" value="${archive}" />\n`,
        '  <disabledPackageSources>\n    <add key="Archive" value="true" />\n  </disabledPackageSources>\n'));
    writeFileSync(join(dir, 'App', 'Use.cs'), 'namespace App; public class Use { public object Make() => new global::FromFolder(); }\n');
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        await expandPath(win, tree, ['Feeds']);
        await contextMenu(win, tree, 'App', ['Manage NuGet Packages...']);
        const manager = await findFrame(win, /Browse\s+Installed\s+Updates/, 60);
        await openTab(win, manager, 'Browse');
        await browseSource(win, manager, 'Local');
        await search(win, manager, 'Contoso');
        check('Browse with the folder chosen lists its package (<id>/<version>/ layout)', await until(win, () => listed(manager, 'Contoso.Local'), 30), (await text(manager)).slice(0, 400));
        check('and not those of the other folders', !(await listed(manager, 'Contoso.Flat')) && !(await listed(manager, 'Contoso.Archived')));
        await selectPackage(win, manager, 'Contoso.Local');
        const details = await detailsText(manager);
        check('the details show the description and authors from the package', /A package of the local folder/.test(details) && /Folder Author/.test(details), details.slice(0, 400));
        const icon = await manager.locator('img[alt="Contoso.Local icon"]').first().evaluate(img => ({ src: img.src.slice(0, 22), loaded: img.complete && img.naturalWidth > 0 })).catch(e => ({ error: e.message }));
        check('the list shows the icon from the package (a data: URL, loaded)', icon.src === 'data:image/png;base64,' && icon.loaded, JSON.stringify(icon));
        await manager.getByRole('button', { name: 'README', exact: true }).click();
        check('the README tab shows the README from the package', await until(win, async () => /Read me from the package/.test(await text(manager)), 30), (await detailsText(manager)).slice(0, 300));

        await button(manager, 'Install').click();
        const csproj = join(dir, 'App', 'App.csproj');
        check('Install writes the reference to the folder\'s package', await until(win, async () => /<PackageReference Include="Contoso\.Local" Version="1\.0\.0" \/>/.test(readText(csproj)), 120), readText(csproj));
        const assets = join(dir, 'App', 'obj', 'project.assets.json');
        check('and restores it from the folder', await until(win, async () => existsSync(assets) && /contoso\.local\/1\.0\.0/i.test(readText(assets)), 120));
        const build = await sh(ws, 'dotnet build Feeds.slnx --disable-build-servers -nologo');
        check('the project builds against the package (FromFolder)', /Build succeeded|0 Error\(s\)/i.test(build) && !/error CS/.test(build), build.split('\n').slice(-12).join('\n'));

        // A newer version pushed into the folder: Updates offers it after Refresh
        const pushed = await sh(ws, `dotnet nuget push "${join(built, 'Contoso.Local.1.1.0.nupkg')}" --source "${feedDir}"`);
        check('dotnet nuget push adds 1.1.0 in the folder\'s <id>/<version>/ layout', existsSync(join(feedDir, 'contoso.local', '1.1.0', 'contoso.local.1.1.0.nupkg')), pushed);
        await openTab(win, manager, 'Installed');
        check('Installed lists Contoso.Local', await until(win, () => listed(manager, 'Contoso.Local'), 60), (await text(manager)).slice(0, 400));
        await manager.locator('span[title="Refresh"] button').click();
        await openTab(win, manager, 'Updates');
        check('Updates offers Contoso.Local 1.1.0 from the folder after Refresh', await until(win, async () => /Contoso\.Local[\s\S]{0,160}1\.1\.0/.test(await text(manager)), 90), (await text(manager)).slice(0, 600));

        // All: the folder is searched next to the other sources
        await openTab(win, manager, 'Browse');
        await browseSource(win, manager, 'All');
        await search(win, manager, 'Contoso.Flat');
        check('Browse under All lists the flat folder\'s Contoso.Flat', await until(win, () => listed(manager, 'Contoso.Flat'), 30), (await text(manager)).slice(0, 400));
        await search(win, manager, 'Contoso');
        check('and not the disabled folder\'s Contoso.Archived', await until(win, () => listed(manager, 'Contoso.Local'), 30) && !(await listed(manager, 'Contoso.Archived')), (await text(manager)).slice(0, 400));

        // The Sources tab: Browse... picks a folder (the simple dialog), Add saves it to the user's NuGet.Config
        await manager.getByRole('tab', { name: 'Sources', exact: true }).click();
        await until(win, async () => /Add a package source/.test(await text(manager)) && /packages/.test(await text(manager)), 30);
        const picked = join(ws.work, 'picked');
        mkdirSync(picked, { recursive: true });
        await manager.getByRole('button', { name: 'Browse...', exact: true }).click();
        await answerFileDialog(win, picked);
        const address = manager.getByPlaceholder('https://.../index.json or a folder');
        const typed = async () => (await address.inputValue().catch(() => '')).replace(/[\\/]+$/, '');
        // VS Code's dialog gives the drive letter in lower case on Windows (Uri.fsPath: c:\...); NuGet reads either
        check('Browse... puts the picked folder into the address', await until(win, async () => samePath(await typed(), picked), 20), await typed());
        await manager.getByPlaceholder('Name', { exact: true }).fill('Picked');
        await button(manager, 'Add').click();
        const userConfig = userNuGetConfig(home);
        check('Add saves the folder to the user\'s NuGet.Config', await until(win, async () => existsSync(userConfig) && readText(userConfig).toLowerCase().includes(picked.toLowerCase()), 60), existsSync(userConfig) ? readText(userConfig) : 'no user NuGet.Config');
        // The solution's nuget.config clears the other configs' sources (<clear />): the user's source does not apply here, as in NuGet; before the
        // fix dotnet wrote it into that nuget.config instead
        check('and not into the solution\'s nuget.config', !readText(join(dir, 'nuget.config')).toLowerCase().includes(picked.toLowerCase()), readText(join(dir, 'nuget.config')));
        await manager.getByPlaceholder('Name', { exact: true }).fill('Picked Here');
        await manager.getByPlaceholder(/index\.json or a folder/).fill(picked);
        await manager.getByLabel('Where to save the source').click();
        await manager.getByRole('option', { name: "The solution's nuget.config" }).click();
        await button(manager, 'Add').click();
        check('Add to the solution\'s nuget.config: the Sources tab lists it', await until(win, async () => /Picked Here/.test(await text(manager)), 30), (await text(manager)).slice(0, 600));
    } finally {
        await screenshotFailure(win);
        await app.close();
    }
});

