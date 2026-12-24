// The NuGet manager behind an HTTP proxy that wants a user name and password (NuGet Gallery's issue #166 asked for this in another extension).
// A local feed (startFeed) is named `feed.test`, a name only the check's proxy knows: nothing reaches it without the proxy. The proxy (in this
// script) answers 407 without `Proxy-Authorization: Basic shinobi:pr0xy` and keeps every request. A throwaway HOME, nothing of the user's
// proxy settings or NuGet.Config is read. Parts:
// - dotnet: `dotnet restore` through the proxy with the credentials in HTTP_PROXY works, without them it fails (what the manager is held to)
// - setting: VS Code's `http.proxy` with the credentials in its address (no proxy in the environment), an http feed: Installed, Updates and
//   Browse list the feed's packages, the extension's own requests went through the proxy with the credentials; Update's restore (dotnet,
//   which sees no VS Code setting) gets the proxy from the extension and fetches 2.0.0 through it (#186)
// - environment: HTTP_PROXY / HTTPS_PROXY with the credentials (no setting), an https feed (the proxy's CONNECT; a certificate authority of
//   the run, Linux only, http elsewhere): the same, and Update's restore (dotnet, run by the manager) fetches 2.0.0 through the proxy
// - cleared (#188): the solution's NuGet.Config clears nuget.org and lists the feed: the lists, the search and a package's details ask the feed
//   only; with the config cleared to no source at all Browse says there is none to search; no request of the extension host (proxy log) or of
//   the window (a Playwright route) goes to nuget.org
// - asked (Linux): `http.proxy` without credentials, an https feed: VS Code asks for them (its proxy login), then the lists work
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, isolateHome, sh, startFeed, check, part, openSolutionExplorer, openNuGetManager, settle, modal, screenshotFailure, toasts, waitForFileContent, appFramework } from './lib.mjs';
import { launch, until, openTab, search, selectPackage, chooseVersion, packageRow, text, button } from './cpm-lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const USER = 'shinobi';
const PASSWORD = 'pr0xy';
const basic = (user, password) => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
const HOST = 'feed.test';
// The proxy variables of the environment the check was started in are not the run's: every launch and dotnet gets these instead. No MSBuild
// worker kept for later builds: a restore handed to one that an earlier part started (without the proxy) tried the feed directly
const NO_PROXY_ENV = { HTTP_PROXY: '', HTTPS_PROXY: '', http_proxy: '', https_proxy: '', NO_PROXY: '', no_proxy: '', ALL_PROXY: '', all_proxy: '',
    MSBUILDDISABLENODEREUSE: '1', DOTNET_CLI_USE_MSBUILD_SERVER: '0' };

/**
 * A forward proxy (absolute-form requests and CONNECT) that wants Basic credentials and knows the names in `hosts` (name -> address it connects
 * to); any other host gets 502 (no request leaves the machine). Every request is kept in `log` ({ method, host, ok: credentials right, agent }).
 */
async function startProxy(hosts) {
    const { createServer, request } = await import('node:http');
    const { connect } = await import('node:net');
    const log = [];
    const deny = 'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="shinobi-proxy"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n';
    const server = createServer((req, res) => {
        let url;
        try { url = new URL(req.url); } catch { res.statusCode = 400; res.end(); return; }
        const ok = req.headers['proxy-authorization'] === basic(USER, PASSWORD);
        log.push({ method: req.method, host: url.host, path: url.pathname, ok, agent: req.headers['user-agent'] ?? '' });
        if (!ok) { res.writeHead(407, { 'proxy-authenticate': 'Basic realm="shinobi-proxy"', connection: 'close' }); res.end(); return; }
        const address = hosts[url.hostname];
        if (!address) { res.statusCode = 502; res.end(); return; }
        const headers = { ...req.headers };
        delete headers['proxy-authorization'];
        delete headers['proxy-connection'];
        const upstream = request({ hostname: address, port: url.port || 80, path: url.pathname + url.search, method: req.method, headers }, answer => {
            res.writeHead(answer.statusCode ?? 502, answer.headers);
            answer.pipe(res);
        });
        upstream.on('error', () => { if (!res.headersSent) res.statusCode = 502; res.end(); });
        req.pipe(upstream);
    });
    server.on('connect', (req, socket, head) => {
        const ok = req.headers['proxy-authorization'] === basic(USER, PASSWORD);
        const [name, port] = req.url.split(':');
        log.push({ method: 'CONNECT', host: req.url, path: '', ok, agent: req.headers['user-agent'] ?? '' });
        socket.on('error', () => socket.destroy());
        if (!ok) { socket.end(deny); return; }
        if (!hosts[name]) { socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n'); return; }
        const upstream = connect(Number(port), hosts[name], () => {
            socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            upstream.write(head);
            upstream.pipe(socket);
            socket.pipe(upstream);
        });
        upstream.on('error', () => socket.destroy());
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    return { port, log, close: () => { server.closeAllConnections?.(); server.close(); } };
}

/**
 * A certificate authority of this run and a certificate for feed.test signed by it (openssl); `env` makes VS Code, its extension host and
 * dotnet trust it: SSL_CERT_FILE (OpenSSL's store, which .NET and Node's system store read on Linux) and NODE_EXTRA_CA_CERTS. Linux only:
 * elsewhere the authority would have to go into the system's certificate store, which a check must not change.
 */
function makeCertificates(dir) {
    mkdirSync(dir, { recursive: true });
    const run = args => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
    run(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '2', '-subj', '/CN=Shinobi check CA',
        '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign']);
    run(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'feed.key', '-out', 'feed.csr', '-subj', `/CN=${HOST}`]);
    writeFileSync(join(dir, 'feed.ext'), `subjectAltName=DNS:${HOST}\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n`);
    run(['x509', '-req', '-in', 'feed.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'feed.pem', '-days', '2', '-extfile', 'feed.ext']);
    const ca = join(dir, 'ca.pem');
    return { key: readFileSync(join(dir, 'feed.key')), cert: readFileSync(join(dir, 'feed.pem')), env: { SSL_CERT_FILE: ca, NODE_EXTRA_CA_CERTS: ca } };
}

/** A TLS front for a local http server: https://feed.test:<port> through the proxy's CONNECT ends up at `target()` (the feed's port) */
async function startTls({ key, cert }, target) {
    const { createServer } = await import('node:tls');
    const { connect } = await import('node:net');
    const server = createServer({ key, cert }, socket => {
        const upstream = connect(target(), '127.0.0.1');
        socket.pipe(upstream).pipe(socket);
        socket.on('error', () => upstream.destroy());
        upstream.on('error', () => socket.destroy());
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    return { port: server.address().port, close: () => server.close() };
}

/**
 * A solution of one net10.0 project App with Proxy.Lib 1.0.0, a feed (feed.test) with Proxy.Lib 1.0.0 and 2.0.0 and Proxy.Other, and the proxy.
 * `https`: the feed is https://feed.test (the proxy's CONNECT, as nuget.org and Azure DevOps are reached), `env` then has what trusts its certificate.
 */
async function prepare({ https = false } = {}) {
    const ws = prepareWorkspace({ 'shinobi.nuget.offerV3Migration': false });
    isolateHome(ws);
    const folder = join(ws.work, 'Proxied');
    mkdirSync(join(folder, 'App'), { recursive: true });
    mkdirSync(join(folder, '.vscode'), { recursive: true });
    writeFileSync(join(folder, '.vscode', 'settings.json'), '{}');
    writeFileSync(join(folder, 'Proxied.slnx'), '<Solution>\n  <Project Path="App/App.csproj" />\n</Solution>\n');
    writeFileSync(join(folder, 'App', 'App.csproj'), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include="Proxy.Lib" Version="1.0.0" />\n  </ItemGroup>\n</Project>\n`);
    writeFileSync(join(folder, 'App', 'Class1.cs'), 'namespace App; public class Class1 {}\n');
    const feedDir = join(ws.work, 'feed');
    const lib = join(ws.work, 'pkg');
    mkdirSync(feedDir, { recursive: true });
    mkdirSync(lib, { recursive: true });
    writeFileSync(join(lib, 'Pkg.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework><Authors>Feed Author</Authors><Description>A package behind the proxy</Description></PropertyGroup></Project>');
    writeFileSync(join(lib, 'C.cs'), 'public class C {}');
    await sh({ folder: lib }, 'dotnet build -c Release --disable-build-servers -nologo -v q');
    for (const [id, version] of [['Proxy.Lib', '1.0.0'], ['Proxy.Lib', '2.0.0'], ['Proxy.Other', '1.0.0']]) {
        await sh({ folder: lib }, `dotnet pack --no-build -c Release --disable-build-servers -nologo -v q -p:PackageId=${id} -p:Version=${version} -o "${feedDir}"`);
    }
    let feed;
    let tls;
    let env = {};
    if (https) {
        const certificates = makeCertificates(join(ws.work, 'certs'));
        env = certificates.env;
        tls = await startTls(certificates, () => feed.port);
        feed = await startFeed(feedDir, { origin: () => `https://${HOST}:${tls.port}`, description: id => `${id} behind the proxy` });
    } else {
        feed = await startFeed(feedDir, { origin: port => `http://${HOST}:${port}`, description: id => `${id} behind the proxy` });
    }
    writeFileSync(join(folder, 'nuget.config'), `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="Proxied" value="${feed.url}"${https ? '' : ' allowInsecureConnections="true"'} />\n  </packageSources>\n</configuration>\n`);
    const proxy = await startProxy({ [HOST]: '127.0.0.1' });
    const proxyUrl = (withCredentials = true) => `http://${withCredentials ? `${USER}:${PASSWORD}@` : ''}127.0.0.1:${proxy.port}`;
    const close = () => { proxy.close(); feed.close(); tls?.close(); };
    return { ws: { work: ws.work, folder }, feed, proxy, proxyUrl, env, close, csproj: join(folder, 'App', 'App.csproj') };
}

/** The proxy variables (all four spellings) for the address */
const proxyEnv = url => ({ HTTP_PROXY: url, http_proxy: url, HTTPS_PROXY: url, https_proxy: url });

/** Runs dotnet in the solution's folder with the given environment added (the proxy variables) */
async function dotnet(ws, command, env) {
    const saved = { ...process.env };
    Object.assign(process.env, NO_PROXY_ENV, env);
    try { return await sh(ws, command); } finally { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); }
}

/** The extension's requests the proxy let through to the feed (dotnet's carry NuGet's User-Agent) */
const ours = log => log.filter(r => r.ok && r.host.startsWith(`${HOST}:`) && !/NuGet/i.test(r.agent));

/** Installed, Updates and Browse list the feed's packages (each read through the proxy) */
async function listsWork(win, label) {
    const manager = await openNuGetManager(win);
    check(`${label}: the manager opens`, !!manager);
    if (!manager) return undefined;
    await openTab(win, manager, 'Installed');
    check(`${label}: Installed lists Proxy.Lib`, await until(win, async () => await packageRow(manager, 'Proxy.Lib').count() > 0, 60), (await text(manager)).slice(0, 400));
    await openTab(win, manager, 'Updates');
    check(`${label}: Updates offers Proxy.Lib 2.0.0`, await until(win, async () => /Proxy\.Lib[\s\S]{0,160}2\.0\.0/.test(await text(manager)), 60), (await text(manager)).slice(0, 400));
    await search(win, manager, 'Proxy');
    check(`${label}: Browse finds Proxy.Lib and Proxy.Other`, await until(win, async () => await packageRow(manager, 'Proxy.Lib').count() > 0 && await packageRow(manager, 'Proxy.Other').count() > 0, 60), (await text(manager)).slice(0, 400));
    return manager;
}

/** Update to 2.0.0 in the manager: the project file changes and the restore (dotnet, run by the manager) fetches the package through the proxy */
async function updateWorks(win, manager, { ws, proxy, csproj }, label) {
    await openTab(win, manager, 'Updates');
    await selectPackage(win, manager, 'Proxy.Lib');
    await chooseVersion(win, manager, '2.0.0');
    await button(manager, 'Update').click();
    const question = await modal(win, 5);
    if (question) await question.press(question.buttons[0]).catch(() => {});
    const written = await waitForFileContent(csproj, /Include="Proxy\.Lib" Version="2\.0\.0"/, { seconds: 90 });
    check(`${label}: Update writes Proxy.Lib 2.0.0 into App.csproj`, written.ok, written.text);
    const assets = await waitForFileContent(join(ws.folder, 'App', 'obj', 'project.assets.json'), /"Proxy\.Lib\/2\.0\.0"/, { seconds: 90 });
    const nuget = proxy.log.filter(r => /NuGet/i.test(r.agent)).map(r => `${r.ok ? '' : '407 '}${r.method} ${r.host}${r.path}`);
    check(`${label}: its restore fetched 2.0.0 through the proxy`, assets.ok && proxy.log.some(r => r.ok && (/proxy\.lib\.2\.0\.0\.nupkg/i.test(r.path) || r.method === 'CONNECT')),
        `${(await toasts(win)).join(' | ')} ${JSON.stringify(nuget.slice(-8))}`);
}

await part('dotnet', async () => {
    const setup = await prepare();
    const { ws, proxy, proxyUrl } = setup;
    try {
        const without = await dotnet(ws, 'dotnet restore Proxied.slnx --disable-build-servers --force-evaluate --no-cache', proxyEnv(proxyUrl(false)));
        check('dotnet restore without the proxy\'s credentials fails', /error/i.test(without) && !proxy.log.some(r => r.ok), without.slice(0, 600));
        const withCredentials = await dotnet(ws, 'dotnet restore Proxied.slnx --disable-build-servers --force-evaluate --no-cache', proxyEnv(proxyUrl()));
        check('dotnet restore with them in HTTP_PROXY works', /Restored/i.test(withCredentials) && !/error/i.test(withCredentials), withCredentials.slice(0, 600));
        check('and went through the proxy', proxy.log.some(r => r.ok && /NuGet/i.test(r.agent)), JSON.stringify(proxy.log.slice(-3)));
    } finally {
        setup.close();
    }
});

await part('setting', async () => {
    const setup = await prepare();
    const { ws, proxy, proxyUrl } = setup;
    // dotnet restores before VS Code starts (the manager's Installed reads the restored project); through the proxy, as the part before showed
    await dotnet(ws, 'dotnet restore Proxied.slnx --disable-build-servers', proxyEnv(proxyUrl()));
    const before = proxy.log.length;
    const { app, win } = await launch(ws, { userSettings: { 'http.proxy': proxyUrl() }, env: NO_PROXY_ENV });
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const manager = await listsWork(win, 'http.proxy with credentials');
        const after = proxy.log.slice(before);
        check('the extension\'s requests went through the proxy with the credentials', ours(after).length > 0, JSON.stringify(after.slice(0, 8)));
        check('none was sent without them', !after.some(r => !r.ok && r.host.startsWith(`${HOST}:`)), JSON.stringify(after.filter(r => !r.ok).slice(0, 5)));
        if (manager) await updateWorks(win, manager, setup, 'http.proxy only');
    } finally {
        await screenshotFailure(win);
        await app.close();
        setup.close();
    }
});

// https: the CA lives in SSL_CERT_FILE, which only Linux's OpenSSL reads (see makeCertificates)
const httpsHere = process.platform === 'linux';

await part('environment', async () => {
    const setup = await prepare({ https: httpsHere });
    const { ws, proxy, proxyUrl } = setup;
    const env = { ...NO_PROXY_ENV, ...setup.env, ...proxyEnv(proxyUrl()) };
    const restored = await dotnet(ws, 'dotnet restore Proxied.slnx --disable-build-servers', env);
    check(`the ${httpsHere ? 'https' : 'http'} feed restores through the proxy`, /Restored|up-to-date/i.test(restored) && !/error/i.test(restored), restored.slice(0, 600));
    const before = proxy.log.length;
    const { app, win } = await launch(ws, { env });
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const manager = await listsWork(win, 'HTTP(S)_PROXY with credentials');
        const after = proxy.log.slice(before);
        check('the extension\'s requests went through the proxy', ours(after).length > 0, JSON.stringify(after.slice(0, 8)));
        if (manager) await updateWorks(win, manager, setup, 'HTTP(S)_PROXY');
    } finally {
        await screenshotFailure(win);
        await app.close();
        setup.close();
    }
});

/** The requests (proxy log or the window's) that went to nuget.org */
const toNuGetOrg = entries => entries.filter(entry => /(^|\.)nuget\.org(:\d+)?$/i.test(entry.host ?? '') || /\/\/([^/]*\.)?nuget\.org[:/]/i.test(entry.url ?? ''));

// #188: a NuGet.Config that clears nuget.org and lists an internal feed: the manager asks that feed only, and with no source left it says so
// instead of searching nuget.org. The proxy (http.proxy) sees every request of the extension host and lets none out to nuget.org; the window's
// own requests (the webview's icons and READMEs) are recorded and refused by a Playwright route
await part('cleared', async () => {
    const setup = await prepare();
    const { ws, proxy, proxyUrl } = setup;
    await dotnet(ws, 'dotnet restore Proxied.slnx --disable-build-servers', proxyEnv(proxyUrl()));
    const before = proxy.log.length;
    const { app, win } = await launch(ws, { userSettings: { 'http.proxy': proxyUrl() }, env: NO_PROXY_ENV });
    const windowRequests = [];
    await win.context().route(url => /(^|\.)nuget\.org$/i.test(url.hostname), route => {
        windowRequests.push({ url: route.request().url() });
        return route.abort();
    });
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const manager = await listsWork(win, '<clear/> and an internal feed');
        if (manager) {
            // The details of a found package: its icon and README would come from nuget.org if it were a source
            await selectPackage(win, manager, 'Proxy.Lib');
            check('the details of the internal package show', /behind the proxy/.test(await text(manager)), (await text(manager)).slice(0, 400));
            // No source left: before #188 the manager searched nuget.org instead
            writeFileSync(join(ws.folder, 'nuget.config'), '<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n  </packageSources>\n</configuration>\n');
            const box = manager.getByPlaceholder('Search for packages...');
            let attempt = 0;
            // The sources are read again after a few seconds: search (and wait for that search's answer) until the new configuration is the one asked
            const noSource = async () => /No package source to search/.test(await text(manager));
            let said = false;
            for (const deadline = Date.now() + 60000; !said && Date.now() < deadline;) {
                await box.fill(`Newtonsoft${attempt++ % 2 ? '.Json' : ''}`);
                await box.press('Enter');
                said = await until(win, noSource, 8);
            }
            check('without a source Browse says there is none to search', said, (await text(manager)).slice(0, 400));
        }
        const leaked = [...toNuGetOrg(proxy.log.slice(before)), ...toNuGetOrg(windowRequests)];
        check('no request went to nuget.org (extension host or window)', leaked.length === 0, JSON.stringify(leaked.slice(0, 5)));
        check('the internal feed was asked through the proxy', ours(proxy.log.slice(before)).length > 0, JSON.stringify(proxy.log.slice(before, before + 5)));
    } finally {
        await screenshotFailure(win);
        await app.close();
        setup.close();
    }
});

// VS Code answers a proxy's 407 with its login for the tunnels of https addresses (CONNECT) only: an http:// feed behind a proxy without
// credentials in its address gets the 407 back (VS Code's proxy agent, not ours). Real feeds are https; Linux only, as above
if (httpsHere) await part('asked', async () => {
    const setup = await prepare({ https: true });
    const { ws, proxy, proxyUrl } = setup;
    await dotnet(ws, 'dotnet restore Proxied.slnx --disable-build-servers', { ...setup.env, ...proxyEnv(proxyUrl()) });
    const before = proxy.log.length;
    const { app, win } = await launch(ws, { userSettings: { 'http.proxy': proxyUrl(false) }, env: { ...NO_PROXY_ENV, ...setup.env } });
    try {
        // The first request through the proxy (VS Code's own or the extension's, whichever comes first) brings VS Code's login
        const login = await modal(win, 90);
        check('VS Code asks for the proxy\'s credentials', !!login && /Proxy Authentication Required/.test(login.text) && login.text.includes(`127.0.0.1:${proxy.port}`), login?.text);
        check('after the proxy refused a request without them', proxy.log.slice(before).some(r => !r.ok), JSON.stringify(proxy.log.slice(before, before + 5)));
        if (login) {
            const box = win.locator('.monaco-dialog-box');
            await box.getByPlaceholder('Username').fill(USER);
            await box.getByPlaceholder('Password').fill(PASSWORD);
            await login.press('Log In');
        }
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        await listsWork(win, 'credentials typed into VS Code\'s proxy login');
        const tunnels = proxy.log.slice(before).filter(r => r.ok && r.method === 'CONNECT' && r.host.startsWith(`${HOST}:`));
        check('the extension\'s tunnels to the feed carried them', tunnels.length > 0, JSON.stringify(proxy.log.slice(before).filter(r => r.host.startsWith(`${HOST}:`)).slice(0, 8)));
    } finally {
        await screenshotFailure(win);
        await app.close();
        setup.close();
    }
});
