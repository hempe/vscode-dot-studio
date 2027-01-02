// Side tour S-proxy (P5 of the chain migration): the NuGet manager behind an HTTP proxy that wants a user name and password, VS Code
// started without a proxy in its environment (check-nuget-proxy.mjs's parts dotnet, setting, cleared and asked; its part environment,
// a VS Code started with HTTP(S)_PROXY, is the side tour S-proxy-env). A local feed is named `feed.test`, a name only the tour's proxy
// knows: nothing reaches it without the proxy. The proxy (helpers/p5.mjs) answers 407 without `Proxy-Authorization: Basic shinobi:pr0xy`
// and keeps every request. A HOME of the tour's own: nothing of the user's proxy settings or NuGet.Config is read.
// The proxy listens on a port fixed per run (VS Code's http.proxy is a user setting of the launch); on Linux the feed is also served as
// https://feed.test through a TLS front signed by a certificate authority of the run, whose file the launch names in SSL_CERT_FILE and
// NODE_EXTRA_CA_CERTS (written in S-proxy.1, read by the extension host after the window's reload and by every dotnet).
// - S-proxy.2 (dotnet): `dotnet restore` through the proxy with the credentials in HTTP_PROXY works, without them it fails;
// - S-proxy.3 (setting): http.proxy with the credentials in its address, an http feed: Installed, Updates and Browse list the feed's
//   packages through the proxy with the credentials; Update's restore (dotnet, which sees no VS Code setting) gets the proxy from the
//   extension (#186);
// - S-proxy.4 (cleared, #188): the NuGet.Config clears nuget.org and lists the feed: nothing goes to nuget.org (the proxy's log, a
//   Playwright route on the window); with no source left Browse says there is none to search;
// - S-proxy.5 (asked, Linux): http.proxy without credentials, the https feed: VS Code asks for them (its proxy login), then the lists work.
import { cpSync, existsSync, readdirSync } from 'node:fs';
import { chainNuGetPackages } from '../runner/fixtures.mjs';
import { join } from 'node:path';
import { fresh, recorded } from '../steps-lib.mjs';
import {
    caFile, cpmLib, FEED_HOST, LISTS_WORK, listsWork, makeCertificates, NO_PROXY_ENV, nugetConfig, ours, PROXIED_FILES, PROXY_PASSWORD, PROXY_USER,
    proxiedFeed, proxyEnv, proxyUrl, removeWhenFree, runWith, startProxy, UPDATE_WORKS, updateWorks, writeWhenFree,
} from '../helpers/p5.mjs';

const PORT = 43000 + (process.pid % 2000);
const CA = caFile('proxy');
const httpsHere = process.platform === 'linux';
const workDir = ctx => ctx.at('..', 's-proxy');
const restore = (ctx, env = {}, extra = []) => runWith(ctx, 'dotnet', ['restore', 'Proxied.slnx', '--disable-build-servers', ...extra], { env: { ...NO_PROXY_ENV, ...env }, seconds: 300 });
/** Developer: Reload Window: the extension host starts again (with the settings and the certificate authority as they are now) */
async function reload(ctx) {
    const { win, L } = ctx;
    await fresh(ctx);
    await L.runCommand(win, 'Developer: Reload Window');
    await ctx.waitFor(async () => await win.locator('.monaco-workbench').count() > 0, 60);
    const tree = await ctx.tree();
    await L.settle(win, tree);
    return tree;
}
/** The requests (proxy log or the window's) that went to nuget.org */
const toNuGetOrg = entries => entries.filter(entry => /(^|\.)nuget\.org(:\d+)?$/i.test(entry.host ?? '') || /\/\/([^/]*\.)?nuget\.org[:/]/i.test(entry.url ?? ''));

export default {
    id: 'S-proxy', title: 'The NuGet manager behind a proxy that wants a password', from: 'fixture:dotnet-new',
    fixture: {
        folder: 'Proxied',
        settings: { 'shinobi.nuget.offerV3Migration': false },
        files: PROXIED_FILES,
        rename: { 'templatecache.json': null },
    },
    leaves: 'Proxied (App with Proxy.Lib 1.0.0); the proxy and the feed stopped',
    launch: {
        ownHome: true,
        args: ['--password-store=basic'],
        userSettings: { 'http.proxy': proxyUrl(PORT) },
        env: { ...NO_PROXY_ENV, ...(httpsHere ? { SSL_CERT_FILE: CA, NODE_EXTRA_CA_CERTS: CA } : {}) },
    },
    steps: [
        {
            id: 'S-proxy.1', title: 'The feed (feed.test, through the proxy only), the proxy on its port, the certificate authority (Linux); Proxied restored through the proxy; the window reloaded', budget: 420,
            tour: {
                do: 'Pack Proxy.Lib 1.0.0/2.0.0 and Proxy.Other 1.0.0 onto a feed named feed.test; start the proxy (user shinobi, password pr0xy); name the feed in **nuget.config**; `dotnet restore` with HTTP_PROXY; **Developer: Reload Window**.',
                expect: 'The solution restores through the proxy.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                await ctx.tree();
                const work = workDir(ctx);
                const certificates = httpsHere ? await makeCertificates(join(work, 'certs'), CA) : undefined;
                ctx.state.feed?.close();
                ctx.state.proxy?.close();
                ctx.state.feed = await proxiedFeed(ctx, work, ctx.L.startFeed, certificates);
                ctx.state.proxy = await startProxy({ [FEED_HOST]: '127.0.0.1' }, PORT);
                ctx.state.sslEnv = certificates?.env ?? {};
                await writeWhenFree(ctx, 'nuget.config', nugetConfig([['Proxied', ctx.state.feed.http.url]]));
                // dotnet restores before the extension reads the project again (the manager's Installed reads the restored project)
                ctx.state.restored = await restore(ctx, proxyEnv(proxyUrl(PORT)));
                await reload(ctx);
            },
            expect: [{
                id: 'S-proxy.1/restored',
                check: async ctx => ({ ok: ctx.state.restored?.code === 0 && existsSync(ctx.at('App', 'obj', 'project.assets.json')), detail: `${ctx.state.feed?.packed} | ${ctx.state.restored?.out?.slice(-600)}` }),
            }],
        },
        {
            id: 'S-proxy.2', title: 'dotnet: `dotnet restore` without the proxy\'s credentials fails, with them in HTTP_PROXY it works, through the proxy', budget: 240,
            tour: { do: '`dotnet restore --no-cache` with HTTP_PROXY=http://127.0.0.1:<port>, then with http://shinobi:pr0xy@127.0.0.1:<port>.', expect: 'Without the credentials the restore fails (407); with them it restores through the proxy.', doc: 'docs/nuget.md' },
            run: async ctx => {
                const { proxy } = ctx.state;
                const before = proxy.log.length;
                // a packages folder of its own (the check's HOME had an empty one): Proxy.Lib is in the shared folder since S-proxy.1, and a
                // restore that finds it there asks no feed
                const packages = { NUGET_PACKAGES: join(workDir(ctx), `packages-${Date.now()}`) };
                // with the framework packs the SDK lacks (an isolated HOME gets them seeded too: lib/home.mjs), from the shared folder
                for (const name of readdirSync(chainNuGetPackages()).filter(n => /^microsoft\.[a-z]+\.app\.(ref|host\.)/.test(n))) {
                    cpSync(join(chainNuGetPackages(), name), join(packages.NUGET_PACKAGES, name), { recursive: true });
                }
                const without = await restore(ctx, { ...packages, ...proxyEnv(proxyUrl(PORT, false)) }, ['--force-evaluate', '--no-cache']);
                // dotnet's requests only (NuGet's user agent): VS Code's own (the gallery, its CDN: code-oss/Electron) go through the
                // proxy with the credentials of http.proxy too, at any time after the reload of S-proxy.1 (Linux CI 53159071402: one fell
                // into this restore)
                const byDotnet = proxy.log.slice(before).filter(r => r.ok && /NuGet/i.test(r.agent));
                ctx.record('dotnet-restore-without-the-proxy-s', without.code !== 0 && /error/i.test(without.out) && !byDotnet.length, `exit ${without.code}; dotnet's requests with the credentials: ${JSON.stringify(byDotnet.slice(0, 5))} | ${without.out.slice(0, 600)}`);
                const withCredentials = await restore(ctx, { ...packages, ...proxyEnv(proxyUrl(PORT)) }, ['--force-evaluate', '--no-cache']);
                ctx.record('dotnet-restore-with-them-in-http', withCredentials.code === 0 && /Restored/i.test(withCredentials.out) && !/error/i.test(withCredentials.out), withCredentials.out.slice(0, 600));
                ctx.record('and-went-through-the-proxy', proxy.log.slice(before).some(r => r.ok && /NuGet/i.test(r.agent)), JSON.stringify(proxy.log.slice(-3)));
            },
            expect: recorded(['dotnet-restore-without-the-proxy-s', 'dotnet-restore-with-them-in-http', 'and-went-through-the-proxy']),
        },
        {
            id: 'S-proxy.3', title: 'http.proxy with the credentials, no proxy in the environment: Installed, Updates and Browse list the feed\'s packages through the proxy; Update\'s restore gets the proxy from the extension (#186)', budget: 360, detour: true,
            tour: {
                do: 'With `http.proxy` = http://shinobi:pr0xy@127.0.0.1:<port>: open the solution\'s NuGet manager: **Installed**, **Updates**, **Browse** "Proxy"; **Updates** > **Proxy.Lib** > **2.0.0** > **Update**.',
                expect: 'Proxy.Lib on Installed, 2.0.0 on Updates, Proxy.Lib and Proxy.Other on Browse; every request of the extension went through the proxy with the credentials; App.csproj gets 2.0.0 and its restore fetches it through the proxy.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { proxy } = ctx.state;
                await fresh(ctx);
                const before = proxy.log.length;
                const manager = await listsWork(ctx, 'http.proxy with credentials');
                const after = proxy.log.slice(before);
                ctx.record('the-extension-s-requests-went-through', ours(after).length > 0, JSON.stringify(after.slice(0, 8)));
                ctx.record('none-was-sent-without-them', !after.some(r => !r.ok && r.host.startsWith(`${FEED_HOST}:`)), JSON.stringify(after.filter(r => !r.ok).slice(0, 5)));
                if (manager) await updateWorks(ctx, manager, proxy, 'http.proxy only');
            },
            expect: recorded([...LISTS_WORK, 'the-extension-s-requests-went-through', 'none-was-sent-without-them', ...UPDATE_WORKS]),
        },
        {
            id: 'S-proxy.4', title: '#188: the NuGet.Config clears nuget.org and lists the feed: the lists, the search and the details ask the feed only; no source left: Browse says so; nothing goes to nuget.org', budget: 360, detour: true,
            tour: {
                do: 'Open the solution\'s NuGet manager (Installed, Updates, Browse "Proxy"), select **Proxy.Lib**; write a nuget.config with `<clear />` and no source; search again.',
                expect: 'The details of the internal package show; "No package source to search"; no request of the extension host or the window went to nuget.org.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win } = ctx;
                const { proxy } = ctx.state;
                const { selectPackage, text, until } = await cpmLib();
                await fresh(ctx);
                // the detour of S-proxy.3 left obj with Proxy.Lib 2.0.0: restored as the project says again
                await restore(ctx, proxyEnv(proxyUrl(PORT)));
                const before = proxy.log.length;
                const windowRequests = [];
                const refuse = url => /(^|\.)nuget\.org$/i.test(url.hostname);
                const handler = route => { windowRequests.push({ url: route.request().url() }); return route.abort(); };
                await win.context().route(refuse, handler);
                try {
                    const manager = await listsWork(ctx, '<clear/> and an internal feed');
                    if (manager) {
                        // The details of a found package: its icon and README would come from nuget.org if it were a source
                        await selectPackage(win, manager, 'Proxy.Lib');
                        ctx.record('the-details-of-the-internal-package', /behind the proxy/.test(await text(manager)), (await text(manager)).slice(0, 400));
                        // No source left: before #188 the manager searched nuget.org instead
                        await writeWhenFree(ctx, 'nuget.config', nugetConfig([]));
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
                        ctx.record('without-a-source-browse-says-there', said, (await text(manager)).slice(0, 400));
                    }
                    const leaked = [...toNuGetOrg(proxy.log.slice(before)), ...toNuGetOrg(windowRequests)];
                    ctx.record('no-request-went-to-nuget-org', leaked.length === 0, JSON.stringify(leaked.slice(0, 5)));
                    ctx.record('the-internal-feed-was-asked-through', ours(proxy.log.slice(before)).length > 0, JSON.stringify(proxy.log.slice(before, before + 5)));
                } finally {
                    await win.context().unroute(refuse, handler).catch(() => {});
                }
            },
            expect: recorded([...LISTS_WORK, 'the-details-of-the-internal-package', 'without-a-source-browse-says-there', 'no-request-went-to-nuget-org', 'the-internal-feed-was-asked-through']),
        },
        {
            // VS Code answers a proxy's 407 with its login for the tunnels of https addresses (CONNECT) only: an http:// feed behind a proxy
            // without credentials in its address gets the 407 back (VS Code's proxy agent, not ours). Real feeds are https; Linux only (the
            // certificate authority, as the check)
            id: 'S-proxy.5', title: 'http.proxy without credentials, the https feed: VS Code asks for the proxy\'s credentials after the proxy refused a request; typed in, the lists work and the tunnels carry them', budget: 360, detour: true, only: ['linux'],
            tour: {
                do: 'Set `http.proxy` to http://127.0.0.1:<port> (no credentials), name https://feed.test in nuget.config; **Developer: Reload Window**; type **shinobi** / **pr0xy** into VS Code\'s proxy login; open the NuGet manager.',
                expect: '"Proxy Authentication Required" names the proxy; then Installed, Updates and Browse list the feed\'s packages, the tunnels to the feed carry the credentials.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const { proxy, feed } = ctx.state;
                await fresh(ctx);
                await writeWhenFree(ctx, 'nuget.config', nugetConfig([['Proxied', feed.https.url]]));
                await restore(ctx, { ...ctx.state.sslEnv, ...proxyEnv(proxyUrl(PORT)) });
                const before = proxy.log.length;
                // http.proxy without credentials in the user settings, then the window again: the first request through the proxy (VS Code's
                // own or the extension's, whichever comes first) brings VS Code's login
                const { readFileSync, writeFileSync } = await import('node:fs');
                const settingsFile = join(ctx.ws.work, 'profile', 'User', 'settings.json');
                const settings = JSON.parse(readFileSync(settingsFile, 'utf8'));
                writeFileSync(settingsFile, JSON.stringify({ ...settings, 'http.proxy': proxyUrl(PORT, false) }, null, 2));
                await L.runCommand(win, 'Developer: Reload Window');
                await ctx.waitFor(async () => await win.locator('.monaco-workbench').count() > 0, 60);
                // the first request through the proxy brings the login (the check's VS Code made one at its start); when none came by
                // itself, the solution's NuGet manager makes one. "By itself" is over once the solution is open (the extension started and
                // read it): a short look then, not 20 s (it ran its 20 s, 2026-12-30: nothing went through the proxy at the start)
                let login = await L.modal(win, 1);
                if (!login) {
                    await L.settle(win, await ctx.tree());
                    login = await L.modal(win, 3);
                }
                if (!login) {
                    await L.runCommand(win, '.NET: Open NuGet Package Manager for Solution').catch(() => {});
                    login = await L.modal(win, 70);
                }
                ctx.record('vs-code-asks-for-the-proxy', !!login && /Proxy Authentication Required/.test(login.text) && login.text.includes(`127.0.0.1:${proxy.port}`), login?.text);
                ctx.record('after-the-proxy-refused-a-request', proxy.log.slice(before).some(r => !r.ok), JSON.stringify(proxy.log.slice(before, before + 5)));
                if (login) {
                    const box = win.locator('.monaco-dialog-box');
                    await box.getByPlaceholder('Username').fill(PROXY_USER);
                    await box.getByPlaceholder('Password').fill(PROXY_PASSWORD);
                    await login.press('Log In');
                }
                const tree = await ctx.tree();
                await L.settle(win, tree);
                await listsWork(ctx, 'credentials typed into VS Code\'s proxy login');
                const tunnels = proxy.log.slice(before).filter(r => r.ok && r.method === 'CONNECT' && r.host.startsWith(`${FEED_HOST}:`));
                ctx.record('the-extension-s-tunnels-to-the', tunnels.length > 0, JSON.stringify(proxy.log.slice(before).filter(r => r.host.startsWith(`${FEED_HOST}:`)).slice(0, 8)));
            },
            expect: recorded(['vs-code-asks-for-the-proxy', 'after-the-proxy-refused-a-request', ...LISTS_WORK, 'the-extension-s-tunnels-to-the']),
        },
        {
            id: 'S-proxy.6', title: 'Clean-up: the proxy and the feed stopped, their folders gone', budget: 60,
            tour: { do: '(the proxy and the feed stopped)', expect: 'Nothing is left beside the workspace.' },
            run: async ctx => {
                await fresh(ctx);
                ctx.state.proxy?.close();
                ctx.state.feed?.close();
                await removeWhenFree(ctx, workDir(ctx));
                await removeWhenFree(ctx, join(CA, '..'));
            },
            expect: [{ id: 'S-proxy.6/gone', check: async ctx => ({ ok: !existsSync(workDir(ctx)) && !existsSync(CA), detail: workDir(ctx) }) }],
        },
    ],
};
