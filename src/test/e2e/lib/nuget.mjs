// NuGet: a local V3 feed over a folder of .nupkg files, the NuGet Package Manager's page.
import { join } from 'node:path';
import { findFrame, runCommand } from './workbench.mjs';

/** Opens the NuGet manager for the solution (palette) and returns its frame once the tabs are there. */
export async function openNuGetManager(win) {
    // runCommand waits for the palette before typing and runs the row of this title: typed blind into a window that had just opened, the
    // text went in while the palette opened and Enter ran Configuration Manager (check-nuget-advisories.mjs, a new window, 2026-12-19)
    await runCommand(win, '.NET: Open NuGet Package Manager for Solution');
    return findFrame(win, /Browse\s+Installed\s+Updates/);
}

/**
 * A minimal NuGet V3 feed over a folder of Id.Version.nupkg files (search, registration, flat container); read per request, so a package packed later shows up.
 * A file's version may carry build metadata (`X.16.0.0+build.nupkg`, renamed after `dotnet pack`): the feed lists it with it and serves it without, as NuGet asks.
 * Options: `authorize(req)` false answers 401 (a feed that needs a token); `description(id)` the package's description; `nugetOrg: true` behaves as nuget.org does
 * for SemVer 2 versions (dotted prerelease labels, build metadata): search leaves them out without `semVerLevel=2.0.0`, the unversioned registration leaves them out,
 * the `RegistrationsBaseUrl/3.6.0` one has them and is gzipped. `packageTypes` (id -> type, e.g. `{ 'demo-tool': 'DotnetTool' }`; others are `Dependency`):
 * a search with `packageType=` lists only the packages of that type, as nuget.org does. `origin(port)`: the start of its addresses (default
 * `http://127.0.0.1:<port>`; a name only a proxy of the check knows makes every request go through that proxy, an https address one in front
 * of it; the server still listens on 127.0.0.1). Every request is kept in `requests` ({ path, authorization, agent: the User-Agent }).
 * A feed that misbehaves (company networks: a feed that is down, slow or behind a proxy): `fault` (the option, or `setFault(fault)` while it runs) is
 * `{ hang: true }` (accepts the connection, never answers), `{ delayMs }` (answers after that time), `{ status }` (answers only that status, e.g. 500,
 * 401, 403), with `times` (only so many requests, then the feed answers again), `match` (a RegExp of the paths it applies to; default every path) and
 * `agent` (a RegExp of the User-Agents it applies to: the extension's own requests are `DotNet-Extension-VSCode`, dotnet's are NuGet's);
 * `setFault(null)` makes the feed answer again. `httpsUrl` names the same feed by https on its port: the TLS handshake fails (a proxy or a server without TLS).
 * Returns { url, httpsUrl, port (where it listens), requests, setFault, close }.
 */
export async function startFeed(dir, { authorize, description = id => `${id} from the private feed`, authors = () => 'Me', nugetOrg = false, packageTypes = {}, origin = port => `http://127.0.0.1:${port}`, fault: firstFault = null } = {}) {
    const { createServer } = await import('node:http');
    const { gzipSync } = await import('node:zlib');
    const { readdirSync: ls, readFileSync: read } = await import('node:fs');
    const normal = version => version.replace(/\+.*$/, '').toLowerCase();
    const semVer2 = version => /\+/.test(version) || /-[^+]*\./.test(version);
    const packages = () => ls(dir).map(f => /^(.+?)\.(\d+(?:\.\d+){2,3}(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?)\.nupkg$/.exec(f)).filter(Boolean).map(m => ({ id: m[1], version: m[2], file: join(dir, m[0]) }));
    const versions = (id, all = true) => packages().filter(p => p.id.toLowerCase() === id.toLowerCase() && (all || !semVer2(p.version))).map(p => p.version).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const requests = [];
    let fault = firstFault;
    let faultsLeft = fault?.times ?? Infinity;
    const hanging = new Set();
    const server = createServer((req, res) => {
        const url = new URL(req.url, 'http://x');
        requests.push({ path: url.pathname + url.search, authorization: req.headers.authorization, agent: req.headers['user-agent'] });
        if (fault && faultsLeft > 0 && (!fault.match || fault.match.test(url.pathname)) && (!fault.agent || fault.agent.test(req.headers['user-agent'] ?? ''))) {
            faultsLeft--;
            if (fault.hang) { hanging.add(res); res.on('close', () => hanging.delete(res)); return; }
            if (fault.status) { res.statusCode = fault.status; if (fault.status === 401) res.setHeader('www-authenticate', 'Basic realm="feed"'); return res.end(); }
            if (fault.delayMs) { const timer = setTimeout(() => answer(req, res, url), fault.delayMs); res.on('close', () => clearTimeout(timer)); return; }
        }
        answer(req, res, url);
    });
    const answer = (req, res, url) => {
        if (res.destroyed) return;
        if (authorize && !authorize(req)) { res.statusCode = 401; res.setHeader('www-authenticate', 'Basic realm="feed"'); return res.end(); }
        const base = origin(server.address().port);
        const json = (body, gzip = false) => {
            res.setHeader('content-type', 'application/json; charset=utf-8');
            if (!gzip) return res.end(JSON.stringify(body));
            res.setHeader('content-encoding', 'gzip');
            res.end(gzipSync(Buffer.from(JSON.stringify(body))));
        };
        let m;
        if (url.pathname === '/v3/index.json') {
            return json({ version: '3.0.0', resources: [
                { '@id': `${base}/search`, '@type': 'SearchQueryService' },
                ...(nugetOrg ? [{ '@id': `${base}/reg1/`, '@type': 'RegistrationsBaseUrl' }] : []),
                { '@id': `${base}/reg/`, '@type': 'RegistrationsBaseUrl/3.6.0' },
                { '@id': `${base}/flat/`, '@type': 'PackageBaseAddress/3.0.0' },
            ] });
        }
        if (url.pathname === '/search') {
            const q = (url.searchParams.get('q') ?? '').toLowerCase();
            const all = !nugetOrg || url.searchParams.get('semVerLevel') === '2.0.0';
            // `packageType=DotnetTool` as nuget.org: only the packages of that type (packageTypes: id -> type, else Dependency)
            const type = url.searchParams.get('packageType')?.toLowerCase();
            const typeOf = id => (Object.entries(packageTypes).find(([key]) => key.toLowerCase() === id.toLowerCase())?.[1] ?? 'Dependency').toLowerCase();
            const ids = [...new Set(packages().map(p => p.id))].filter(id => id.toLowerCase().includes(q) && versions(id, all).length && (!type || typeOf(id) === type));
            return json({ totalHits: ids.length, data: ids.map(id => { const v = versions(id, all); return { id, version: v.at(-1), description: description(id), authors: [authors(id)], versions: v.map(version => ({ version })), totalDownloads: 1, verified: false }; }) });
        }
        if ((m = /^\/(reg1?)\/([^/]+)\/index\.json$/.exec(url.pathname))) {
            const v = versions(m[2], m[1] === 'reg');
            if (!v.length) { res.statusCode = 404; return res.end(); }
            const id = packages().find(p => p.id.toLowerCase() === m[2].toLowerCase()).id;
            return json({ count: 1, items: [{ '@id': `${base}/${m[1]}/${m[2]}/page`, count: v.length, lower: v[0], upper: v.at(-1), items: v.map(version => ({
                '@type': 'Package', catalogEntry: { '@type': ['PackageDetails'], id, version, authors: authors(id), description: description(id), listed: true }, packageContent: `${base}/flat/${m[2]}/${normal(version)}/${m[2]}.${normal(version)}.nupkg` })) }] }, nugetOrg && m[1] === 'reg');
        }
        if ((m = /^\/flat\/([^/]+)\/index\.json$/.exec(url.pathname))) return json({ versions: versions(m[1]).map(normal) });
        if ((m = /^\/flat\/([^/]+)\/([^/]+)\/.+\.nupkg$/.exec(url.pathname))) {
            const p = packages().find(x => x.id.toLowerCase() === m[1].toLowerCase() && normal(x.version) === m[2].toLowerCase());
            if (p) { res.setHeader('content-type', 'application/octet-stream'); return res.end(read(p.file)); }
        }
        res.statusCode = 404; res.end();
    };
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const port = server.address().port;
    return {
        url: `${origin(port)}/v3/index.json`, httpsUrl: `https://127.0.0.1:${port}/v3/index.json`, port, requests,
        // A request that hangs keeps hanging after the fault is gone (as one would on a real network): only new requests are answered
        setFault: next => { fault = next; faultsLeft = next?.times ?? Infinity; },
        close: () => { for (const res of hanging) res.destroy(); server.closeAllConnections?.(); server.close(); },
    };
}
