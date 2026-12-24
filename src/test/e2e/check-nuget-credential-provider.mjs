// #194, #193: the NuGet manager's own requests (Browse, details, update checks) and credentials NuGet.Config does not hold in clear
// text, against a local feed (startFeed) that answers 401 without the right `Authorization: Basic`, with a throwaway HOME (nothing of the
// real NuGet.Config, plugins or credentials is read). The credential plugin is lib/fakeCredentialPlugin.mjs, copied as
// `nuget-plugin-fake` (`.bat` on Windows) and named in NUGET_PLUGIN_PATHS, which `dotnet restore` uses as well. Each part starts its own
// VS Code:
// - provider: no credentials in NuGet.Config, the plugin has a session token (as the Azure Artifacts Credential Provider after a
//   sign-in, or with VSS_NUGET_EXTERNAL_FEED_ENDPOINTS): Browse lists the feed's package after the first 401 without a message, the
//   feed gets the plugin's token; Installed and Updates work; `dotnet restore` gets the same token from the same plugin (so the fake
//   speaks NuGet's protocol); no log holds the token
// - sign in: the plugin signs in only when it may ask the user: the 401 message says to sign in and offers Sign In; Sign In shows the
//   plugin's device code message (Copy Code and Open Browser) and then Browse lists the package with the token
// - http feed: the feed at http://feed.test (another machine: only the check's proxy, VS Code's http.proxy, knows it) wants Basic credentials
//   and NuGet.Config has a ClearTextPassword and allowInsecureConnections: the extension's requests carry no Authorization header, the
//   message names the feed (credentials not sent over http://, also with allowInsecureConnections; use https) without Sign In or Enter
//   Token, and no credential plugin is asked
// - dpapi (Windows only): `dotnet nuget update source --username --password` writes an encrypted Password (DPAPI); Browse sends it
//   decrypted and lists the package, without a message
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, isolateHome, sh, startFeed, check, part, openSolutionExplorer, openNuGetManager, settle, waitForToast, clearToasts, repo, waitForFileContent, runCommand, appFramework } from './lib.mjs';
import { launch, until, openTab, search, packageRow, text, closeEditors } from './cpm-lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const basic = (user, password) => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
const listed = async (manager, id) => await packageRow(manager, id).count() > 0;

/** Packs a net10.0 library under each [id, version] into the folder */
async function packInto(work, feedDir, list) {
    const lib = join(work, 'pkg-src');
    mkdirSync(lib, { recursive: true });
    mkdirSync(feedDir, { recursive: true });
    writeFileSync(join(lib, 'Pkg.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>${tfm}</TargetFramework><Authors>Feed Author</Authors><Description>A package of the private feed</Description></PropertyGroup></Project>`);
    writeFileSync(join(lib, 'C.cs'), 'public class C {}');
    await sh({ folder: lib }, 'dotnet build -c Release --disable-build-servers -nologo -v q');
    for (const [id, version] of list) {
        const out = await sh({ folder: lib }, `dotnet pack --no-build -c Release --disable-build-servers -nologo -v q -p:PackageId=${id} -p:Version=${version} -o "${feedDir}"`);
        if (!existsSync(join(feedDir, `${id}.${version}.nupkg`))) console.log(`pack ${id} ${version} said:\n${out}`);
    }
}

/** The work folder of a part: an app referencing Secret.Lib 1.0.0, a feed with 1.0.0 and 2.0.0 that wants `user:password`, the plugin */
async function prepare(user, password, pluginEnv, feedOptions = {}) {
    const ws = prepareWorkspace({ 'shinobi.nuget.offerV3Migration': false });
    isolateHome(ws);
    for (const entry of readdirSync(ws.folder)) if (entry !== '.vscode') renameSync(join(ws.folder, entry), join(ws.work, `contoso-${entry}`));
    mkdirSync(join(ws.folder, 'App'), { recursive: true });
    writeFileSync(join(ws.folder, 'Feeds.slnx'), '<Solution>\n  <Project Path="App/App.csproj" />\n</Solution>\n');
    writeFileSync(join(ws.folder, 'App', 'App.csproj'), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include="Secret.Lib" Version="1.0.0" />\n  </ItemGroup>\n</Project>\n`);
    writeFileSync(join(ws.folder, 'App', 'Class1.cs'), 'namespace App; public class Class1 {}\n');
    const feedDir = join(ws.work, 'feed');
    await packInto(ws.work, feedDir, [['Secret.Lib', '1.0.0'], ['Secret.Lib', '2.0.0']]);
    const feed = await startFeed(feedDir, { authorize: req => req.headers.authorization === basic(user, password), ...feedOptions });
    const nugetConfig = join(ws.folder, 'NuGet.Config');
    writeFileSync(nugetConfig, `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="Secret" value="${feed.url}" allowInsecureConnections="true" />\n  </packageSources>\n</configuration>\n`);

    // The plugin, as NuGet finds it in NUGET_PLUGIN_PATHS: nuget-plugin-* and executable (a .bat on Windows)
    const plugins = join(ws.work, 'plugins');
    mkdirSync(plugins, { recursive: true });
    const script = join(repo, 'src', 'test', 'e2e', 'lib', 'fakeCredentialPlugin.mjs');
    let plugin;
    if (process.platform === 'win32') {
        plugin = join(plugins, 'nuget-plugin-fake.bat');
        writeFileSync(plugin, `@"${process.execPath}" "${script}" %*\r\n`);
    } else {
        plugin = join(plugins, 'nuget-plugin-fake');
        copyFileSync(script, plugin);
        chmodSync(plugin, 0o755);
    }
    const pluginLog = join(ws.work, 'plugin.log');
    // Set here too: `dotnet restore` (sh) runs with the check's environment
    Object.assign(process.env, { NUGET_PLUGIN_PATHS: plugin, FAKE_PLUGIN_LOG: pluginLog, FAKE_PLUGIN_USER: 'fake', FAKE_PLUGIN_TOKEN: 'provider-token', ...pluginEnv });
    return { ws, feed, nugetConfig, pluginLog };
}

/** The GetAuthenticationCredentials requests the plugin got */
const authRequests = pluginLog => existsSync(pluginLog)
    ? readFileSync(pluginLog, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line)).filter(m => m.Type === 'Request' && m.Method === 'GetAuthenticationCredentials').map(m => m.Payload)
    : [];

/** The text of this session's logs (the profile is a copy of a template with older sessions) */
function sessionLogs(ws) {
    const logs = [];
    const walk = dir => { for (const e of readdirSync(dir, { withFileTypes: true })) { const p = join(dir, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith('.log')) logs.push(p); } };
    const sessions = readdirSync(join(ws.work, 'profile', 'logs')).sort();
    walk(join(ws.work, 'profile', 'logs', sessions.at(-1)));
    return logs;
}

/** A notification: its toast, or (a warning's toast hides after some seconds) its row in the notification center */
async function notification(win, pattern, seconds = 40) {
    const toast = await waitForToast(win, pattern, 3);
    if (toast) return toast;
    await runCommand(win, 'Notifications: Show Notifications');
    const item = win.locator('.notifications-center .notification-list-item').filter({ hasText: pattern }).first();
    return await item.waitFor({ timeout: seconds * 1000 }).then(() => item, () => undefined);
}

async function browse(win, manager) {
    await openTab(win, manager, 'Browse');
    await search(win, manager, 'Secret.Lib');
}

await part('provider', async () => {
    const { ws, feed, pluginLog } = await prepare('fake', 'provider-token', { FAKE_PLUGIN_MODE: 'token' });
    const { app, win } = await launch(ws, { args: ['--log=shinobi.dotnet-studio:debug'] });
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const manager = await openNuGetManager(win);
        await browse(win, manager);
        check('Browse lists the feed\'s package with the credential plugin\'s token', await until(win, () => listed(manager, 'Secret.Lib'), 60), (await text(manager)).slice(0, 400));
        check('the feed got the plugin\'s token', feed.requests.some(r => r.authorization === basic('fake', 'provider-token') && !/NuGet/i.test(r.agent ?? '')), JSON.stringify(feed.requests.slice(0, 6)));
        const asked = authRequests(pluginLog);
        check('the plugin was asked without prompting', asked.length > 0 && asked.every(p => p.IsNonInteractive === true && p.CanShowDialog === false && p.Uri === feed.url), JSON.stringify(asked));
        check('no message about credentials', !(await waitForToast(win, /Secret/, 3)));
        await openTab(win, manager, 'Installed');
        check('Installed lists Secret.Lib', await until(win, () => listed(manager, 'Secret.Lib'), 60), (await text(manager)).slice(0, 400));
        await openTab(win, manager, 'Updates');
        check('Updates offers Secret.Lib 2.0.0', await until(win, async () => /Secret\.Lib[\s\S]{0,120}2\.0\.0/.test(await text(manager)), 60), (await text(manager)).slice(0, 400));
        const restored = await sh(ws, 'dotnet restore Feeds.slnx --disable-build-servers --force');
        check('dotnet restore signs in through the same plugin', /Restored|up-to-date/i.test(restored) && !/error/i.test(restored) && feed.requests.some(r => r.authorization === basic('fake', 'provider-token') && /NuGet/i.test(r.agent ?? '')), restored);
        await closeEditors(win);
        const secrets = ['provider-token', Buffer.from('fake:provider-token').toString('base64')];
        const leaked = sessionLogs(ws).filter(p => secrets.some(s => readFileSync(p, 'utf8').includes(s)));
        check('no log holds the token (in clear or as the Basic value)', leaked.length === 0, leaked.join(', '));
    } finally {
        await app.close();
        feed.close();
    }
});

await part('sign in', async () => {
    const { ws, feed, pluginLog } = await prepare('fake', 'provider-token', { FAKE_PLUGIN_MODE: 'signin' });
    process.env.FAKE_PLUGIN_SIGNED_IN = join(ws.work, 'signed-in');
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const manager = await openNuGetManager(win);
        await browse(win, manager);
        const rejected = await notification(win, /Secret.*needs you to sign in/, 60);
        check('no saved sign-in: the 401 message says to sign in', !!rejected, (await text(manager)).slice(0, 300));
        check('and offers Sign In', !!rejected && await rejected.getByRole('button', { name: 'Sign In' }).count() > 0);
        check('nothing was asked of the user before (only requests without prompting)', authRequests(pluginLog).every(p => p.IsNonInteractive === true), JSON.stringify(authRequests(pluginLog)));
        await rejected?.getByRole('button', { name: 'Sign In' }).click();
        const code = await notification(win, /FAKE1234/, 30);
        check('Sign In shows the plugin\'s device code message', !!code);
        check('with Copy Code and Open Browser', !!code && await code.getByRole('button', { name: 'Copy Code and Open Browser' }).count() > 0);
        check('the plugin was asked, allowed to prompt', authRequests(pluginLog).some(p => p.IsNonInteractive === false && p.CanShowDialog === true));
        check('then: signed in', !!(await notification(win, /Signed in to 'Secret'/, 30)));
        await clearToasts(win);
        await search(win, manager, 'Secret.Lib');
        check('Browse lists the package with the token', await until(win, () => listed(manager, 'Secret.Lib'), 60), (await text(manager)).slice(0, 400));
        check('the feed got the token', feed.requests.some(r => r.authorization === basic('fake', 'provider-token')));
    } finally {
        await app.close();
        feed.close();
        delete process.env.FAKE_PLUGIN_SIGNED_IN;
    }
});

// The proxy variables of the check's own environment are not the run's
const NO_PROXY_ENV = { HTTP_PROXY: '', HTTPS_PROXY: '', http_proxy: '', https_proxy: '', NO_PROXY: '', no_proxy: '', ALL_PROXY: '', all_proxy: '' };
const FEED_HOST = 'feed.test';

/** A forward proxy for http requests (absolute form): FEED_HOST goes to 127.0.0.1, every other host gets 502, https (CONNECT) is refused */
async function startProxy() {
    const { createServer, request } = await import('node:http');
    const server = createServer((req, res) => {
        let url;
        try { url = new URL(req.url); } catch { res.statusCode = 400; res.end(); return; }
        if (url.hostname !== FEED_HOST) { res.statusCode = 502; res.end(); return; }
        const headers = { ...req.headers };
        delete headers['proxy-connection'];
        const upstream = request({ hostname: '127.0.0.1', port: url.port || 80, path: url.pathname + url.search, method: req.method, headers }, answer => {
            res.writeHead(answer.statusCode ?? 502, answer.headers);
            answer.pipe(res);
        });
        upstream.on('error', () => { if (!res.headersSent) res.statusCode = 502; res.end(); });
        req.on('error', () => upstream.destroy());
        res.on('error', () => undefined);
        req.pipe(upstream);
    });
    server.on('connect', (_req, socket) => {
        socket.on('error', () => undefined);
        socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n');
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections?.(); server.close(); } };
}

await part('http feed', async () => {
    // An http:// feed on another machine (feed.test, reached through VS Code's http.proxy) that wants Basic credentials, with a ClearTextPassword
    // and allowInsecureConnections: the credentials are not sent (security review D2), the message names the feed, no plugin is asked
    const { ws, feed, nugetConfig, pluginLog } = await prepare('me', 'http-pat', { FAKE_PLUGIN_MODE: 'token' }, { origin: port => `http://${FEED_HOST}:${port}` });
    writeFileSync(nugetConfig, `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="Secret" value="${feed.url}" allowInsecureConnections="true" />\n  </packageSources>\n  <packageSourceCredentials>\n    <Secret>\n      <add key="Username" value="me" />\n      <add key="ClearTextPassword" value="http-pat" />\n    </Secret>\n  </packageSourceCredentials>\n</configuration>\n`);
    const proxy = await startProxy();
    const { app, win } = await launch(ws, { userSettings: { 'http.proxy': proxy.url }, env: NO_PROXY_ENV });
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const manager = await openNuGetManager(win);
        await browse(win, manager);
        const told = await notification(win, /'Secret' has credentials, but its URL is http:\/\/: they are not sent/, 60);
        check('the message names the feed: its credentials are not sent over http://', !!told, (await text(manager)).slice(0, 300));
        check('it mentions allowInsecureConnections and https', !!told && /allowInsecureConnections[\s\S]*https:\/\//.test(await told.innerText()));
        check('and offers Open NuGet.Config, no Sign In or Enter Token', !!told && await told.getByRole('button', { name: 'Open NuGet.Config' }).count() > 0
            && await told.getByRole('button', { name: 'Sign In' }).count() === 0 && await told.getByRole('button', { name: /Enter (New )?Token/ }).count() === 0);
        const extension = feed.requests.filter(r => !/NuGet/i.test(r.agent ?? ''));
        check('the extension asked the feed (through the proxy)', extension.length > 0, JSON.stringify(feed.requests.slice(0, 6)));
        // dotnet's own requests (NuGet's User-Agent: a restore with allowInsecureConnections sends them, NuGet's choice) are not the extension's
        check('the feed got no Authorization header from the extension', extension.every(r => r.authorization === undefined), JSON.stringify(extension.filter(r => r.authorization).slice(0, 4)));
        check('no credential plugin was asked for the http:// feed', authRequests(pluginLog).length === 0, JSON.stringify(authRequests(pluginLog)));
        check('Browse does not list the package (the feed wants credentials)', !(await listed(manager, 'Secret.Lib')));
    } finally {
        await app.close();
        feed.close();
        proxy.close();
    }
});

if (process.platform === 'win32') {
    await part('dpapi', async () => {
        // No plugin here: the encrypted password alone has to do
        const { ws, feed, nugetConfig } = await prepare('me', 'pat-from-dpapi', { FAKE_PLUGIN_MODE: 'none' });
        const updated = await sh(ws, `dotnet nuget update source Secret --username me --password pat-from-dpapi --configfile "${nugetConfig}"`);
        const config = (await waitForFileContent(nugetConfig, /key="Password"/)).text;
        check('dotnet nuget update source wrote an encrypted Password', /key="Password"/.test(config ?? '') && !/pat-from-dpapi/.test(config ?? ''), `${updated}\n${config}`);
        const { app, win } = await launch(ws, { args: ['--log=shinobi.dotnet-studio:debug'] });
        try {
            const tree = await openSolutionExplorer(win);
            await settle(win, tree);
            const manager = await openNuGetManager(win);
            await browse(win, manager);
            check('Browse lists the package with the decrypted password', await until(win, () => listed(manager, 'Secret.Lib'), 60), (await text(manager)).slice(0, 400));
            check('the feed got Basic me:<the decrypted password>', feed.requests.some(r => r.authorization === basic('me', 'pat-from-dpapi')));
            check('no message about credentials', !(await waitForToast(win, /Secret/, 3)));
            const leaked = sessionLogs(ws).filter(p => ['pat-from-dpapi', Buffer.from('me:pat-from-dpapi').toString('base64')].some(s => readFileSync(p, 'utf8').includes(s)));
            check('no log holds the password', leaked.length === 0, leaked.join(', '));
        } finally {
            await app.close();
            feed.close();
        }
    });
} else {
    console.log('dpapi: Windows only (DPAPI), skipped here');
}
