// A solution shaped like the one where the NuGet manager's transitive and vulnerability marks were found (Acme): its packages come from
// a local feed with vulnerability data of its own (NuGet's VulnerabilityInfo resource), which can be made slow or go off while VS Code
// runs. Used by check-nuget-advisories.mjs.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isolateHome, sh, startFeed, startServer, tempRoot, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

/** The vulnerable package: two advisories, so the tooltip lists two severities */
export const PKCS = 'System.Security.Cryptography.Pkcs';
export const PKCS_VERSION = '9.0.11';
const ADVISORIES = [
    { severity: 2, url: 'https://github.com/advisories/GHSA-test-high-pkcs', versions: '(, 9.0.12)', affected: [PKCS_VERSION] },
    { severity: 1, url: 'https://github.com/advisories/GHSA-test-mode-pkcs', versions: '(, 9.0.12)', affected: [PKCS_VERSION] },
];

/**
 * A proxy in front of `startFeed` that adds the vulnerabilities: in the registration's catalog entries (what `dotnet list package
 * --vulnerable` reads) and as the VulnerabilityInfo resource (restore's audit). `delay(ms, which)` holds answers (a slow feed),
 * `offline(true)` drops every connection (the network is off), `requests` counts what was asked ({ vulnerability, registration, ... }).
 * `dependencyGroups(id, version)` (optional) gives a catalog entry its dependency groups.
 */
export async function startAdvisoryFeed(dir, advisories, { dependencyGroups } = {}) {
    const feed = await startFeed(dir);
    const feedBase = new URL(feed.url).origin;
    let delayMs = 0;
    let delayed = () => true;
    let waiting = 0;
    let off = false;
    const requests = { index: 0, vulnerability: 0, registration: 0, search: 0, flat: 0 };
    let base = '';
    const server = await startServer((req, res) => handle(req, res).catch(error => {
        // The feed's own failure: printed, answered with 502 instead of a dropped connection
        console.log(`NOTE  the advisories feed failed on ${req.url}: ${error?.stack ?? error}`);
        if (!res.headersSent) { res.statusCode = 502; res.end(); }
    }));
    async function handle(req, res) {
        // Offline: the connection is dropped before any answer, which the extension logs as "socket hang up" a few ms after the request
        // (#207 was that: the "network off" part's Refresh, read as the slow-feed part's)
        if (off) { req.socket.destroy(); return; }
        if (process.env.FEED_DEBUG) console.log(`feed: ${req.url} ${req.headers['user-agent']}`);
        const path = new URL(req.url, 'http://x').pathname;
        const json = body => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(body)); };
        if (path === '/v3/index.json') {
            requests.index++;
            const index = JSON.parse(await (await fetch(feed.url)).text().then(t => t.split(feedBase).join(base)));
            index.resources.push({ '@id': `${base}/vulnerabilities/index.json`, '@type': 'VulnerabilityInfo/6.7.0' });
            return json(index);
        }
        if (path === '/vulnerabilities/index.json') {
            requests.vulnerability++;
            return json([{ '@name': 'base', '@id': `${base}/vulnerabilities/base.json`, '@updated': '2026-12-01T00:00:00Z' },
                { '@name': 'update', '@id': `${base}/vulnerabilities/update.json`, '@updated': '2026-12-01T00:00:00Z' }]);
        }
        if (path === '/vulnerabilities/base.json') return json(Object.fromEntries(Object.entries(advisories).map(([id, list]) => [id, list.map(({ affected, ...rest }) => rest)])));
        if (path === '/vulnerabilities/update.json') return json({});
        if (path.startsWith('/reg/')) requests.registration++;
        else if (path.startsWith('/search')) requests.search++;
        else if (path.startsWith('/flat/')) requests.flat++;
        if (delayMs && delayed(req)) { waiting++; await new Promise(r => setTimeout(r, delayMs)); waiting--; }
        if (off) { req.socket.destroy(); return; }
        const answer = await fetch(feedBase + req.url).catch(() => undefined);
        if (!answer) { res.statusCode = 502; return res.end(); }
        res.statusCode = answer.status;
        const type = answer.headers.get('content-type') ?? '';
        res.setHeader('content-type', type);
        if (!type.includes('json')) return res.end(Buffer.from(await answer.arrayBuffer()));
        const body = (await answer.text()).split(feedBase).join(base);
        if (!path.startsWith('/reg/') || answer.status !== 200) return res.end(body);
        // `dotnet list package --vulnerable` reads the vulnerabilities of the registration's catalog entries (restore's audit the
        // VulnerabilityInfo resource): the same advisories in both
        const registration = JSON.parse(body);
        for (const page of registration.items ?? []) {
            for (const leaf of page.items ?? []) {
                const entry = leaf.catalogEntry;
                const listed = advisories[entry.id.toLowerCase()]?.filter(a => a.affected.includes(entry.version));
                if (listed?.length) entry.vulnerabilities = listed.map(a => ({ advisoryUrl: a.url, severity: String(a.severity) }));
                // `dependencyGroups(id, version)`: the dependencies a real feed lists per target framework (what the manager reads to fix a
                // vulnerable transitive package through its parent, #172)
                const groups = dependencyGroups?.(entry.id, entry.version);
                if (groups) entry.dependencyGroups = groups;
            }
        }
        res.end(JSON.stringify(registration));
    }
    base = server.url;
    return {
        url: `${base}/v3/index.json`,
        requests,
        /** Holds the answers for `ms` (0: no more); `which(req)` picks the requests held (default all) */
        delay: (ms, which = () => true) => { delayMs = ms; delayed = which; },
        /** How many answers are being held now */
        waiting: () => waiting,
        offline: on => { off = on; },
        close: () => { server.close(); feed.close(); },
    };
}

const project = (framework, items = '') => `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <${framework.includes(';') ? 'TargetFrameworks' : 'TargetFramework'}>${framework}</${framework.includes(';') ? 'TargetFrameworks' : 'TargetFramework'}>\n  </PropertyGroup>\n${items ? `  <ItemGroup>\n${items}  </ItemGroup>\n` : ''}</Project>\n`;

/**
 * The solution Acme.slnx in /tmp, with a throwaway HOME and a nuget.config that has only the local feed, restored:
 * - Acme.Core (net10.0 and netstandard2.0) references Acme.Security, a package that depends on System.Security.Cryptography.Pkcs 9.0.11 (vulnerable)
 * - Acme.App (net10.0 and netstandard2.0) references Acme.Core only: it gets Pkcs through a project and a package, for each framework
 * - Acme.Direct (net10.0) references Pkcs 9.0.11 itself; Acme.Other has no packages
 * - Acme.Web (net10.0, the last row of a project list) references Acme.App: the longest way to Pkcs
 * Returns { ws, feed, offline, dropHttpCache, read }.
 */
export async function prepareAcme() {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const folder = join(work, 'Acme');
    const ws = { work, folder };
    isolateHome(ws);
    // NuGet's HTTP cache in a folder of its own (VS Code's children get it too): going "offline" empties it, or `dotnet list package`
    // would answer from it for half an hour as if the feed were there
    const httpCache = join(work, 'http-cache');
    process.env.NUGET_HTTP_CACHE_PATH = httpCache;
    const feedDir = join(work, 'feed');
    mkdirSync(feedDir, { recursive: true });
    // The packages: netstandard2.0 libraries packed into the feed's folder (Acme.Security depends on Pkcs through the folder as a source)
    const pkcs = join(work, 'pkcs');
    mkdirSync(pkcs, { recursive: true });
    writeFileSync(join(pkcs, 'Pkcs.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework><PackageId>${PKCS}</PackageId><Version>${PKCS_VERSION}</Version><AssemblyName>Fake.Pkcs</AssemblyName><Authors>Feed Author</Authors><Description>A fake ${PKCS} of the local feed</Description></PropertyGroup></Project>`);
    writeFileSync(join(pkcs, 'C.cs'), 'public class P {}');
    const sec = join(work, 'security');
    mkdirSync(sec, { recursive: true });
    writeFileSync(join(sec, 'Security.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework><PackageId>Acme.Security</PackageId><Version>1.0.0</Version><Authors>Feed Author</Authors><Description>A package that depends on ${PKCS}</Description><RestoreAdditionalProjectSources>${feedDir}</RestoreAdditionalProjectSources></PropertyGroup><ItemGroup><PackageReference Include="${PKCS}" Version="${PKCS_VERSION}" /></ItemGroup></Project>`);
    writeFileSync(join(sec, 'C.cs'), 'public class S {}');
    const flags = '-c Release --disable-build-servers -nologo -v q';
    let out = await sh({ folder: pkcs }, `dotnet pack ${flags} -o "${feedDir}"`);
    out += await sh({ folder: sec }, `dotnet pack ${flags} -o "${feedDir}"`);
    if (!existsSync(join(feedDir, 'acme.security.1.0.0.nupkg')) && !existsSync(join(feedDir, 'Acme.Security.1.0.0.nupkg'))) console.log(`packing said:\n${out}`);
    // netstandard2.0 (the second framework of Acme.Core and Acme.App) needs NETStandard.Library: its copies from the packing's cache go on the feed
    const cache = join(ws.work, 'home', '.nuget', 'packages');
    for (const [id, version] of [['netstandard.library', '2.0.3'], ['microsoft.netcore.platforms', '1.1.0']]) {
        const file = join(cache, id, version, `${id}.${version}.nupkg`);
        if (existsSync(file)) copyFileSync(file, join(feedDir, `${id}.${version}.nupkg`));
        else console.log(`no ${file}`);
    }
    const advisories = { [PKCS.toLowerCase()]: ADVISORIES };
    const feed = await startAdvisoryFeed(feedDir, advisories);

    const files = {
        'nuget.config': `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="Local" value="${feed.url}" allowInsecureConnections="true" />\n  </packageSources>\n</configuration>\n`,
        'Acme.slnx': '<Solution>\n  <Project Path="src/Acme.App/Acme.App.csproj" />\n  <Project Path="src/Acme.Core/Acme.Core.csproj" />\n  <Project Path="src/Acme.Direct/Acme.Direct.csproj" />\n  <Project Path="src/Acme.Other/Acme.Other.csproj" />\n  <Project Path="src/Acme.Web/Acme.Web.csproj" />\n</Solution>\n',
        'src/Acme.Core/Acme.Core.csproj': project(`${tfm};netstandard2.0`, '    <PackageReference Include="Acme.Security" Version="1.0.0" />\n'),
        'src/Acme.App/Acme.App.csproj': project(`${tfm};netstandard2.0`, '    <ProjectReference Include="../Acme.Core/Acme.Core.csproj" />\n'),
        'src/Acme.Direct/Acme.Direct.csproj': project(tfm, `    <PackageReference Include="${PKCS}" Version="${PKCS_VERSION}" />\n`),
        'src/Acme.Other/Acme.Other.csproj': project(tfm),
        'src/Acme.Web/Acme.Web.csproj': project(tfm, '    <ProjectReference Include="../Acme.App/Acme.App.csproj" />\n'),
        '.vscode/settings.json': '{}',
    };
    for (const [path, text] of Object.entries(files)) {
        mkdirSync(join(folder, path, '..'), { recursive: true });
        writeFileSync(join(folder, path), text);
    }
    const restored = await sh(ws, 'dotnet restore Acme.slnx --disable-build-servers');
    if (/error/i.test(restored) && !/0 Error/.test(restored)) console.log(`restore said:\n${restored}`);
    /** The network goes off (true: every connection to the feed dropped, NuGet's HTTP cache emptied) or comes back */
    const dropHttpCache = () => rmSync(httpCache, { recursive: true, force: true });
    const offline = on => { feed.offline(on); if (on) dropHttpCache(); };
    return { ws, feed, offline, dropHttpCache, read: rel => readFileSync(join(folder, rel), 'utf8') };
}
