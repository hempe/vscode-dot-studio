// P5's helpers (the side tours S-cpm, S-proxy, S-offline and the part 04b): what the steps need beside steps-lib.mjs (frozen since P0).
// No Playwright and no lib.mjs at the top level (list-ids.mjs imports the chapters under Vitest): reach them through ctx, and cpm-lib.mjs
// (the old CPM checks' helpers, which import lib.mjs) through cpmLib().
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawn } from 'node:child_process';
import { homeEnv, tfm } from '../steps-lib.mjs';

/** cpm-lib.mjs (the manager's controls: openTab, selectPackage, chooseVersion, button, projectVersions, the tree's expandAfter...) */
export const cpmLib = () => import('../../cpm-lib.mjs');

/** A file of the workspace (or '' when it is not there) */
export const read = (ctx, rel) => existsSync(ctx.at(rel)) ? readFileSync(ctx.at(rel), 'utf8') : '';

/**
 * Writes a file of the workspace (or a path given whole), again while Windows says it is busy: EBUSY/EPERM while another process has it
 * open (the extension's `dotnet msbuild` reading a project). Waits up to `seconds`.
 */
export async function writeWhenFree(ctx, path, text, seconds = 30) {
    const full = /^([A-Za-z]:)?[\\/]/.test(path) ? path : ctx.at(path);
    let error;
    const ok = await ctx.waitFor(() => {
        try { mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, text); return true; } catch (e) { error = e; return false; }
    }, seconds, 250);
    if (!ok) throw new Error(`${path} could not be written in ${seconds} s: ${error?.message}`);
}

/** Deletes a file or folder (a path given whole), again while Windows says it is busy */
export async function removeWhenFree(ctx, path, seconds = 30) {
    let error;
    const ok = await ctx.waitFor(() => {
        try { rmSync(path, { recursive: true, force: true, maxRetries: 2, retryDelay: 200 }); return !existsSync(path); } catch (e) { error = e; return false; }
    }, seconds, 500);
    if (!ok) throw new Error(`${path} could not be deleted in ${seconds} s: ${error?.message}`);
}

/**
 * A command with the chapter's environment (steps-lib.mjs homeEnv: its own HOME, no display) and `env` added: { code, out } once it
 * ended (at most `seconds`, then killed). `cwd`: a path given whole (default the workspace).
 */
export function runWith(ctx, command, args, { env = {}, cwd = ctx.at(''), seconds = 300 } = {}) {
    return new Promise(resolve => {
        const child = spawn(command, args, { cwd, env: { ...homeEnv(ctx), ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        child.stdout.on('data', d => { out += d; });
        child.stderr.on('data', d => { out += d; });
        const timer = setTimeout(() => { child.kill('SIGKILL'); out += `\n(killed after ${seconds} s)`; }, seconds * 1000);
        child.on('error', error => { clearTimeout(timer); resolve({ code: -1, out: `${out}${error.message}` }); });
        child.on('close', code => { clearTimeout(timer); resolve({ code, out }); });
    });
}

/** A nuget.config with only these sources ([name, url]; http ones allowed) */
export const nugetConfig = sources => `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n${sources.map(([name, url]) => `    <add key="${name}" value="${url}"${url.startsWith('http:') ? ' allowInsecureConnections="true"' : ''} />\n`).join('')}  </packageSources>\n</configuration>\n`;

/**
 * The real packages (id -> versions) restored from nuget.org into the packages folder the chain's runs share, with what they depend on,
 * for net8.0 (the cpm fixture's projects) and the app's framework: one throwaway project per column of versions. The tours' feeds serve
 * fakes of real ids (one library packed under each id and version); a restore from such a feed must never extract a fake into the shared
 * folder (a later restore of the real package would get it), so the real ones are there first and NuGet takes them from the folder.
 * Returns the exit codes ([0, 0, ...] or the failures).
 */
export async function prefetch(ctx, dir, packages) {
    const width = Math.max(...Object.values(packages).map(versions => versions.length));
    const codes = [];
    for (let i = 0; i < width; i++) {
        const column = Object.entries(packages).filter(([, versions]) => versions[i]).map(([id, versions]) => [id, versions[i]]);
        const folder = join(dir, `p${i}`);
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(folder, 'nuget.config'), nugetConfig([['nuget.org', 'https://api.nuget.org/v3/index.json']]));
        writeFileSync(join(folder, `P${i}.csproj`), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFrameworks>net8.0;${tfm()}</TargetFrameworks>\n  </PropertyGroup>\n  <ItemGroup>\n${column.map(([id, v]) => `    <PackageReference Include="${id}" Version="[${v}]" />\n`).join('')}  </ItemGroup>\n</Project>\n`);
        const r = await runWith(ctx, 'dotnet', ['restore', '--disable-build-servers', '-nologo', '-v', 'q'], { cwd: folder, seconds: 400 });
        codes.push(r.code === 0 ? 0 : `${r.code} ${r.out.slice(-400)}`);
    }
    return codes;
}

/** A library (netstandard2.0, or `framework`) built once in `dir`/pkg: `pack(id, version)` packs it under that id and version into `feedDir` */
export async function packer(ctx, dir, feedDir, { description = 'A package of the local feed', framework = 'netstandard2.0' } = {}) {
    const lib = join(dir, 'pkg');
    mkdirSync(lib, { recursive: true });
    mkdirSync(feedDir, { recursive: true });
    writeFileSync(join(lib, 'Pkg.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>${framework}</TargetFramework><Authors>Feed Author</Authors><Description>${description}</Description></PropertyGroup></Project>`);
    writeFileSync(join(lib, 'C.cs'), 'public class C {}');
    const built = await runWith(ctx, 'dotnet', ['build', '-c', 'Release', '--disable-build-servers', '-nologo', '-v', 'q'], { cwd: lib, seconds: 300 });
    const pack = (id, version) => runWith(ctx, 'dotnet', ['pack', '--no-build', '-c', 'Release', '--disable-build-servers', '-nologo', '-v', 'q', `-p:PackageId=${id}`, `-p:Version=${version}`, '-o', feedDir], { cwd: lib, seconds: 120 });
    return { built, pack };
}

// ---- check-nuget-proxy.mjs: a forward proxy that wants a password, a certificate authority of the run, a TLS front for a feed ----

export const PROXY_USER = 'shinobi';
export const PROXY_PASSWORD = 'pr0xy';
export const basic = (user, password) => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
/** The feed's host name: only the proxy knows it, so nothing reaches the feed without the proxy */
export const FEED_HOST = 'feed.test';
/**
 * The proxy variables of the environment the run was started in are not the tour's: VS Code and every dotnet get these instead. No MSBuild
 * worker kept for later builds (a restore handed to one an earlier step started without the proxy tried the feed directly).
 */
export const NO_PROXY_ENV = {
    HTTP_PROXY: '', HTTPS_PROXY: '', http_proxy: '', https_proxy: '', NO_PROXY: '', no_proxy: '', ALL_PROXY: '', all_proxy: '',
    MSBUILDDISABLENODEREUSE: '1', DOTNET_CLI_USE_MSBUILD_SERVER: '0',
};
/** The proxy variables (all four spellings) for the address */
export const proxyEnv = url => ({ HTTP_PROXY: url, http_proxy: url, HTTPS_PROXY: url, https_proxy: url });
/** The proxy's address on `port`, with the credentials or without */
export const proxyUrl = (port, withCredentials = true) => `http://${withCredentials ? `${PROXY_USER}:${PROXY_PASSWORD}@` : ''}127.0.0.1:${port}`;

/**
 * A forward proxy (absolute-form requests and CONNECT) on `port` (0: any) that wants Basic credentials and knows the names in `hosts`
 * (name -> address it connects to); any other host gets 502 (no request leaves the machine). Every request is kept in `log`
 * ({ method, host, path, ok: credentials right, agent }).
 */
export async function startProxy(hosts, port = 0) {
    const { createServer, request } = await import('node:http');
    const { connect } = await import('node:net');
    const log = [];
    const deny = 'HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="shinobi-proxy"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n';
    const server = createServer((req, res) => {
        let url;
        try { url = new URL(req.url); } catch { res.statusCode = 400; res.end(); return; }
        const ok = req.headers['proxy-authorization'] === basic(PROXY_USER, PROXY_PASSWORD);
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
        const ok = req.headers['proxy-authorization'] === basic(PROXY_USER, PROXY_PASSWORD);
        const [name, to] = req.url.split(':');
        log.push({ method: 'CONNECT', host: req.url, path: '', ok, agent: req.headers['user-agent'] ?? '' });
        socket.on('error', () => socket.destroy());
        if (!ok) { socket.end(deny); return; }
        if (!hosts[name]) { socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n'); return; }
        const upstream = connect(Number(to), hosts[name], () => {
            socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
            upstream.write(head);
            upstream.pipe(socket);
            socket.pipe(upstream);
        });
        upstream.on('error', () => socket.destroy());
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
    return { port: server.address().port, log, close: () => { server.closeAllConnections?.(); server.close(); } };
}

/**
 * A certificate authority of the run and a certificate for feed.test signed by it (openssl), the authority written to `caFile` (a path
 * the tour's launch.env names as SSL_CERT_FILE and NODE_EXTRA_CA_CERTS: OpenSSL's store, which .NET and Node read on Linux). Linux only:
 * elsewhere the authority would have to go into the system's certificate store, which a run must not change.
 */
export async function makeCertificates(dir, caFile) {
    const { execFileSync } = await import('node:child_process');
    mkdirSync(dir, { recursive: true });
    const run = args => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
    run(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '2', '-subj', '/CN=Shinobi check CA',
        '-addext', 'basicConstraints=critical,CA:TRUE', '-addext', 'keyUsage=critical,keyCertSign,cRLSign']);
    run(['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'feed.key', '-out', 'feed.csr', '-subj', `/CN=${FEED_HOST}`]);
    writeFileSync(join(dir, 'feed.ext'), `subjectAltName=DNS:${FEED_HOST}\nbasicConstraints=CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n`);
    run(['x509', '-req', '-in', 'feed.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', 'feed.pem', '-days', '2', '-extfile', 'feed.ext']);
    mkdirSync(dirname(caFile), { recursive: true });
    writeFileSync(caFile, readFileSync(join(dir, 'ca.pem')));
    return { key: readFileSync(join(dir, 'feed.key')), cert: readFileSync(join(dir, 'feed.pem')), env: { SSL_CERT_FILE: caFile, NODE_EXTRA_CA_CERTS: caFile } };
}

/** A TLS front for a local http server: https://feed.test:<port> through the proxy's CONNECT ends up at `target()` (the feed's port) */
export async function startTls({ key, cert }, target) {
    const { createServer } = await import('node:tls');
    const { connect } = await import('node:net');
    const server = createServer({ key, cert }, socket => {
        const upstream = connect(target(), '127.0.0.1');
        socket.pipe(upstream).pipe(socket);
        socket.on('error', () => upstream.destroy());
        upstream.on('error', () => socket.destroy());
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return { port: server.address().port, close: () => server.close() };
}

/** The extension's requests the proxy let through to the feed (dotnet's carry NuGet's User-Agent) */
export const ours = log => log.filter(r => r.ok && r.host.startsWith(`${FEED_HOST}:`) && !/NuGet/i.test(r.agent));

/** The Proxied solution: one project App (the app's framework) with Proxy.Lib 1.0.0 (fixture files of a side tour) */
export const PROXIED_FILES = {
    'Proxied.slnx': '<Solution>\n  <Project Path="App/App.csproj" />\n</Solution>\n',
    // net10.0: the copy is retargeted to the app's framework (fixtures.mjs)
    'App/App.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include="Proxy.Lib" Version="1.0.0" />\n  </ItemGroup>\n</Project>\n',
    'App/Class1.cs': 'namespace App; public class Class1 {}\n',
    // no source yet (a folder that is not there): nothing is asked before the feed and the proxy run
    'nuget.config': nugetConfig([['Proxied', 'feed-not-started-yet']]),
};

/**
 * The feed of the proxy tours in `dir`/feed: Proxy.Lib 1.0.0 and 2.0.0 and Proxy.Other 1.0.0 (made-up ids: nothing real to keep out of the
 * shared packages folder), served as http://feed.test:<port> and, with `certificates` (Linux), also as https://feed.test:<port> through a
 * TLS front. Returns { http, https, tls, close, packed }.
 */
export async function proxiedFeed(ctx, dir, startFeed, certificates) {
    const feedDir = join(dir, 'feed');
    const { built, pack } = await packer(ctx, dir, feedDir, { description: 'A package behind the proxy' });
    const packed = [];
    for (const [id, version] of [['Proxy.Lib', '1.0.0'], ['Proxy.Lib', '2.0.0'], ['Proxy.Other', '1.0.0']]) packed.push((await pack(id, version)).code);
    const description = id => `${id} behind the proxy`;
    const http = await startFeed(feedDir, { origin: port => `http://${FEED_HOST}:${port}`, description });
    let https;
    let tls;
    if (certificates) {
        tls = await startTls(certificates, () => https.port);
        https = await startFeed(feedDir, { origin: () => `https://${FEED_HOST}:${tls.port}`, description });
    }
    return { http, https, tls, packed: `build ${built.code}, pack ${packed.join(' ')}`, close: () => { http.close(); https?.close(); tls?.close(); } };
}

/** The certificate authority's file of a proxy tour (launch.env names it before the run's work folder exists): one per run */
export const caFile = name => join(tmpdir(), `shinobi-chain-p5-${name}-${process.pid}`, 'ca.pem');

/** The proxy tours' slugs of check-nuget-proxy.mjs's listsWork and updateWorks */
export const LISTS_WORK = ['the-manager-opens', 'installed-lists-proxy-lib', 'updates-offers-proxy-lib-2-0', 'browse-finds-proxy-lib-and-proxy'];
export const UPDATE_WORKS = ['update-writes-proxy-lib-2-0', 'its-restore-fetched-2-0-0'];

/** check-nuget-proxy.mjs's listsWork: Installed, Updates and Browse list the feed's packages (each read through the proxy); the manager */
export async function listsWork(ctx, label) {
    const { win, L } = ctx;
    const { openTab, until, packageRow, text, search } = await cpmLib();
    const manager = await L.openNuGetManager(win);
    ctx.record('the-manager-opens', !!manager, label);
    if (!manager) return undefined;
    await openTab(win, manager, 'Installed');
    ctx.record('installed-lists-proxy-lib', await until(win, async () => await packageRow(manager, 'Proxy.Lib').count() > 0, 60), `${label}: ${(await text(manager)).slice(0, 400)}`);
    await openTab(win, manager, 'Updates');
    ctx.record('updates-offers-proxy-lib-2-0', await until(win, async () => /Proxy\.Lib[\s\S]{0,160}2\.0\.0/.test(await text(manager)), 60), `${label}: ${(await text(manager)).slice(0, 400)}`);
    await search(win, manager, 'Proxy');
    ctx.record('browse-finds-proxy-lib-and-proxy', await until(win, async () => await packageRow(manager, 'Proxy.Lib').count() > 0 && await packageRow(manager, 'Proxy.Other').count() > 0, 60), `${label}: ${(await text(manager)).slice(0, 400)}`);
    return manager;
}

/** check-nuget-proxy.mjs's updateWorks: Update to 2.0.0 writes App.csproj, and the restore (dotnet, run by the manager) fetches it through the proxy */
export async function updateWorks(ctx, manager, proxy, label) {
    const { win, L } = ctx;
    const { openTab, selectPackage, chooseVersion, button } = await cpmLib();
    await openTab(win, manager, 'Updates');
    await selectPackage(win, manager, 'Proxy.Lib');
    await chooseVersion(win, manager, '2.0.0');
    await button(manager, 'Update').click();
    const question = await L.modal(win, 5);
    if (question) await question.press(question.buttons[0]).catch(() => {});
    const written = await ctx.file('App/App.csproj', /Include="Proxy\.Lib" Version="2\.0\.0"/, 90);
    ctx.record('update-writes-proxy-lib-2-0', written.ok, `${label}: ${written.text}`);
    const assets = await ctx.file('App/obj/project.assets.json', /"Proxy\.Lib\/2\.0\.0"/, 90);
    const nuget = proxy.log.filter(r => /NuGet/i.test(r.agent)).map(r => `${r.ok ? '' : '407 '}${r.method} ${r.host}${r.path}`);
    ctx.record('its-restore-fetched-2-0-0', assets.ok && proxy.log.some(r => r.ok && (/proxy\.lib\.2\.0\.0\.nupkg/i.test(r.path) || r.method === 'CONNECT')),
        `${label}: ${(await L.toasts(win)).join(' | ')} ${JSON.stringify(nuget.slice(-8))}`);
}
