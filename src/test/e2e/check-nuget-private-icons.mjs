// #200: a package's icon and README come from the source it was found on; nuget.org is never asked for a private feed's package by its name.
// Two local feeds (startFeed): `nuget.org`, a stand-in reached at http://api.nuget.org:<port> (the extension knows nuget.org by that host
// name; only the check's forward proxy, VS Code's `http.proxy`, knows where it is, so no request leaves the machine), with Public.Lib; and
// `Company` (127.0.0.1) with Company.Icons and Company.Other, both with an embedded icon and README and no icon address in the feed's
// metadata. The window's own requests to nuget.org (the icons and READMEs the page loads) are recorded by a Playwright route, which answers
// Public.Lib's icon. A throwaway HOME and package folder. Checked:
// - Installed: Company.Icons (restored) shows its embedded icon (a data: URL, loaded, from the global packages folder) and its README;
//   Public.Lib shows nuget.org's icon address
// - Browse: Company.Other (not restored) shows its embedded icon, read from the package the Company feed serves
// - no icon, README or package request for a Company package reached the nuget.org stand-in or the window's nuget.org route
// Part mapping (#201): the same with a Package Source Mapping (nuget.org: Public.*, Company: Company.*) and the sources setting off: the
// details come from the mapped source only, no request at all for a Company package reaches the stand-in; the details pane names the source
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, isolateHome, sh, startFeed, check, part, openSolutionExplorer, openNuGetManager, settle, screenshotFailure, appFramework } from './lib.mjs';
import { launch, until, openTab, search, selectPackage, packageRow, text } from './cpm-lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const STAND_IN = 'api.nuget.org';
// The proxy variables of the check's own environment are not the run's; no MSBuild worker of another run (it would have no proxy)
const NO_PROXY_ENV = { HTTP_PROXY: '', HTTPS_PROXY: '', http_proxy: '', https_proxy: '', NO_PROXY: '', no_proxy: '', ALL_PROXY: '', all_proxy: '',
    MSBUILDDISABLENODEREUSE: '1', DOTNET_CLI_USE_MSBUILD_SERVER: '0' };

/** A forward proxy for http requests (absolute form): `api.nuget.org` goes to 127.0.0.1, 127.0.0.1 stays; every other host gets 502. Keeps each request in `log` */
async function startProxy() {
    const { createServer, request } = await import('node:http');
    const log = [];
    const server = createServer((req, res) => {
        let url;
        try { url = new URL(req.url); } catch { res.statusCode = 400; res.end(); return; }
        log.push({ host: url.hostname, path: url.pathname + url.search, agent: req.headers['user-agent'] ?? '' });
        const address = url.hostname === STAND_IN ? '127.0.0.1' : url.hostname === '127.0.0.1' ? '127.0.0.1' : undefined;
        if (!address) { res.statusCode = 502; res.end(); return; }
        const headers = { ...req.headers };
        delete headers['proxy-connection'];
        const upstream = request({ hostname: address, port: url.port || 80, path: url.pathname + url.search, method: req.method, headers }, answer => {
            res.writeHead(answer.statusCode ?? 502, answer.headers);
            answer.pipe(res);
        });
        upstream.on('error', () => { if (!res.headersSent) res.statusCode = 502; res.end(); });
        req.on('error', () => upstream.destroy());
        res.on('error', () => undefined);
        req.pipe(upstream);
    });
    // https (CONNECT) is refused: nothing goes out
    // A client that resets the refused tunnel (Windows does) is no failure of the check: the socket's error is handled (run 51666685091)
    server.on('connect', (req, socket) => {
        socket.on('error', () => undefined);
        log.push({ host: req.url, path: 'CONNECT', agent: req.headers['user-agent'] ?? '' });
        socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n');
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    return { url: `http://127.0.0.1:${server.address().port}`, log, close: () => { server.closeAllConnections?.(); server.close(); } };
}

/** Packs a netstandard2.0 library for each id into `out`; `embedded`: with an icon and a README in the package */
async function pack(work, name, out, ids, embedded) {
    const lib = join(work, name);
    mkdirSync(lib, { recursive: true });
    mkdirSync(out, { recursive: true });
    writeFileSync(join(lib, 'Pkg.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework><Authors>Author</Authors><Description>A package</Description>${embedded
        ? '<PackageIcon>icon.png</PackageIcon><PackageReadmeFile>README.md</PackageReadmeFile></PropertyGroup><ItemGroup><None Include="icon.png" Pack="true" PackagePath="\\" /><None Include="README.md" Pack="true" PackagePath="\\" /></ItemGroup>'
        : '</PropertyGroup>'}</Project>`);
    writeFileSync(join(lib, 'C.cs'), 'public class C {}');
    writeFileSync(join(lib, 'icon.png'), PNG);
    writeFileSync(join(lib, 'README.md'), '# Company package\n\nRead me from the private package.\n');
    await sh({ folder: lib }, 'dotnet build -c Release --disable-build-servers -nologo -v q');
    for (const id of ids) {
        const said = await sh({ folder: lib }, `dotnet pack --no-build -c Release --disable-build-servers -nologo -v q -p:PackageId=${id} -p:Version=1.0.0 -o "${out}"`);
        if (!existsSync(join(out, `${id}.1.0.0.nupkg`))) console.log(`pack ${id} said:\n${said}`);
    }
}

/** The icon the list shows for the package: its address (data: URLs cut) and whether it loaded */
const iconOf = (manager, id) => manager.locator(`img[alt="${id} icon"]`).first()
    .evaluate(img => ({ src: img.src.startsWith('data:') ? img.src.slice(0, 22) : img.src, loaded: img.complete && img.naturalWidth > 0 }), undefined, { timeout: 1000 })
    .catch(() => ({ src: '', loaded: false }));

/**
 * The solution (App with Company.Icons and Public.Lib), the company feed, the nuget.org stand-in and the proxy, restored through it.
 * `mapping`: the nuget.config has a Package Source Mapping (nuget.org: Public.*, Company: Company.*)
 */
async function prepare(mapping) {
    const ws = prepareWorkspace({ 'shinobi.nuget.offerV3Migration': false });
    isolateHome(ws);
    const folder = join(ws.work, 'Icons');
    mkdirSync(join(folder, 'App'), { recursive: true });
    mkdirSync(join(folder, '.vscode'), { recursive: true });
    writeFileSync(join(folder, '.vscode', 'settings.json'), '{}');
    writeFileSync(join(folder, 'Icons.slnx'), '<Solution>\n  <Project Path="App/App.csproj" />\n</Solution>\n');
    writeFileSync(join(folder, 'App', 'App.csproj'), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include="Company.Icons" Version="1.0.0" />\n    <PackageReference Include="Public.Lib" Version="1.0.0" />\n  </ItemGroup>\n</Project>\n`);
    writeFileSync(join(folder, 'App', 'Class1.cs'), 'namespace App; public class Class1 {}\n');
    const privateDir = join(ws.work, 'company-feed');
    const publicDir = join(ws.work, 'nuget-org-feed');
    await pack(ws.work, 'company-src', privateDir, ['Company.Icons', 'Company.Other'], true);
    await pack(ws.work, 'public-src', publicDir, ['Public.Lib'], false);
    const company = await startFeed(privateDir, { description: id => `${id} of the company` });
    const nugetOrg = await startFeed(publicDir, { nugetOrg: true, origin: port => `http://${STAND_IN}:${port}`, description: id => `${id} of nuget.org` });
    const proxy = await startProxy();
    // nuget.org first, as NuGet's default config lists it
    writeFileSync(join(folder, 'nuget.config'), `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="nuget.org" value="${nugetOrg.url}" allowInsecureConnections="true" />\n    <add key="Company" value="${company.url}" allowInsecureConnections="true" />\n  </packageSources>\n${mapping
        ? '  <packageSourceMapping>\n    <packageSource key="nuget.org">\n      <package pattern="Public.*" />\n    </packageSource>\n    <packageSource key="Company">\n      <package pattern="Company.*" />\n    </packageSource>\n  </packageSourceMapping>\n'
        : ''}</configuration>\n`);
    const saved = { ...process.env };
    Object.assign(process.env, NO_PROXY_ENV, { HTTP_PROXY: proxy.url, http_proxy: proxy.url });
    let restored;
    try { restored = await sh({ folder }, 'dotnet restore Icons.slnx --disable-build-servers'); } finally {
        for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
        Object.assign(process.env, saved);
    }
    check('dotnet restore gets Company.Icons from the company feed and Public.Lib from the nuget.org stand-in', /Restored|up-to-date/i.test(restored) && !/error/i.test(restored), restored.slice(0, 600));
    return { ws, folder, company, nugetOrg, proxy };
}

await part('icons', async () => {
    const { ws, folder, company, nugetOrg, proxy } = await prepare(false);

    const windowRequests = [];
    const { app, win } = await launch({ work: ws.work, folder }, { userSettings: { 'http.proxy': proxy.url }, env: NO_PROXY_ENV });
    await win.context().route(url => /(^|\.)nuget\.org$/i.test(url.hostname), route => {
        const url = route.request().url();
        windowRequests.push(url);
        return /\/public\.lib\/1\.0\.0\/icon$/.test(url)
            ? route.fulfill({ status: 200, headers: { 'content-type': 'image/png', 'access-control-allow-origin': '*' }, body: PNG })
            : route.fulfill({ status: 404, body: '' });
    });
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const manager = await openNuGetManager(win);
        check('the manager opens', !!manager);
        if (!manager) return;
        await openTab(win, manager, 'Installed');
        check('Installed lists Company.Icons and Public.Lib', await until(win, async () => await packageRow(manager, 'Company.Icons').count() > 0 && await packageRow(manager, 'Public.Lib').count() > 0, 60), (await text(manager)).slice(0, 400));
        let icon = {};
        check('Company.Icons shows the icon in its package (a data: URL, loaded)', await until(win, async () => { icon = await iconOf(manager, 'Company.Icons'); return icon.src === 'data:image/png;base64,' && icon.loaded; }, 60), JSON.stringify(icon));
        let publicIcon = {};
        check('Public.Lib shows nuget.org\'s icon', await until(win, async () => { publicIcon = await iconOf(manager, 'Public.Lib'); return publicIcon.src === 'https://api.nuget.org/v3-flatcontainer/public.lib/1.0.0/icon' && publicIcon.loaded; }, 60), JSON.stringify(publicIcon));
        await selectPackage(win, manager, 'Company.Icons');
        await manager.getByRole('button', { name: 'README', exact: true }).click();
        check('the README tab shows the README in the private package', await until(win, async () => /Read me from the private package/.test(await text(manager)), 30), (await text(manager)).slice(0, 400));

        await search(win, manager, 'Company');
        check('Browse finds Company.Other on the company feed', await until(win, async () => await packageRow(manager, 'Company.Other').count() > 0, 60), (await text(manager)).slice(0, 400));
        let other = {};
        check('Company.Other shows the icon in the package the feed serves (a data: URL, loaded)', await until(win, async () => { other = await iconOf(manager, 'Company.Other'); return other.src === 'data:image/png;base64,' && other.loaded; }, 60), JSON.stringify(other));
        check('read from the company feed\'s package', company.requests.some(r => /\/flat\/company\.other\/1\.0\.0\/company\.other\.1\.0\.0\.nupkg$/.test(r.path)), JSON.stringify(company.requests.map(r => r.path).slice(-10)));

        // The extension's (dotnet restore, NuGet's agent, asks every source for every id, as it does without Package Source Mapping)
        const ours = nugetOrg.requests.filter(r => !/NuGet/i.test(r.agent ?? ''));
        const leaked = ours.filter(r => /company\./i.test(r.path) && !/^\/(reg1?)\/|^\/search/.test(r.path));
        check('no icon, README or package request for a Company package reached the nuget.org stand-in', leaked.length === 0, JSON.stringify(leaked));
        check('nor the window\'s requests to nuget.org', !windowRequests.some(url => /company\./i.test(url)), JSON.stringify(windowRequests));
        // The details are asked from every source (as Visual Studio does without Package Source Mapping): shown, not checked
        console.log(`nuget.org stand-in, the extension's: ${ours.filter(r => /company\./i.test(r.path)).map(r => r.path).join(', ') || 'no request naming a Company package'}`);
        check('the window loaded nuget.org\'s icon for Public.Lib only', windowRequests.some(url => /public\.lib\/1\.0\.0\/icon$/.test(url)), JSON.stringify(windowRequests));
    } finally {
        await screenshotFailure(win);
        await app.close();
        proxy.close();
        company.close();
        nugetOrg.close();
    }
});

// #201: with Package Source Mapping the details (Installed, Updates, the details pane) are asked only from the sources the mapping names, as
// restore does: no request for a Company package reaches the nuget.org stand-in at all, not even its registration. The setting
// `shinobi.nuget.packageSources` stays off (the default): the mapping is NuGet's rule, followed either way; the details pane names the source
await part('mapping', async () => {
    const { ws, folder, company, nugetOrg, proxy } = await prepare(true);
    const windowRequests = [];
    const { app, win } = await launch({ work: ws.work, folder }, { userSettings: { 'http.proxy': proxy.url }, env: NO_PROXY_ENV });
    await win.context().route(url => /(^|\.)nuget\.org$/i.test(url.hostname), route => {
        windowRequests.push(route.request().url());
        return route.fulfill({ status: 404, body: '' });
    });
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const manager = await openNuGetManager(win);
        check('the manager opens', !!manager);
        if (!manager) return;
        await openTab(win, manager, 'Installed');
        check('Installed lists Company.Icons and Public.Lib', await until(win, async () => await packageRow(manager, 'Company.Icons').count() > 0 && await packageRow(manager, 'Public.Lib').count() > 0, 60), (await text(manager)).slice(0, 400));
        const extensionAsked = (feed, id) => feed.requests.some(r => !/NuGet/i.test(r.agent ?? '') && new RegExp(`^/reg1?/${id}/index\\.json$`).test(r.path));
        check('the extension asked the company feed for Company.Icons\'s details', await until(win, async () => extensionAsked(company, 'company\\.icons'), 60), JSON.stringify(company.requests.map(r => r.path).slice(-10)));
        check('and the nuget.org stand-in for Public.Lib\'s', await until(win, async () => extensionAsked(nugetOrg, 'public\\.lib'), 60), JSON.stringify(nugetOrg.requests.map(r => r.path).slice(-10)));
        await openTab(win, manager, 'Updates');
        check('Updates has checked the sources', await until(win, async () => !/checking \d+ sources?/i.test(await text(manager)), 60), (await text(manager)).slice(0, 400));
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, 'Company.Icons');
        check('the details name the mapped source (the setting off)', await until(win, async () => /Package source mapping: Company\b/.test(await text(manager)), 30), (await text(manager)).slice(0, 600));

        const leaked = nugetOrg.requests.filter(r => /company\./i.test(r.path));
        check('no request for a Company package reached the nuget.org stand-in (not its registration either)', leaked.length === 0, JSON.stringify(leaked));
        check('nor the window\'s requests to nuget.org', !windowRequests.some(url => /company\./i.test(url)), JSON.stringify(windowRequests));
    } finally {
        await screenshotFailure(win);
        await app.close();
        proxy.close();
        company.close();
        nugetOrg.close();
    }
});
