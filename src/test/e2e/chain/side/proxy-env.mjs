// Side tour S-proxy-env (P5 of the chain migration): check-nuget-proxy.mjs's part environment, a VS Code started with HTTP_PROXY and
// HTTPS_PROXY carrying the proxy's credentials (no http.proxy setting): the other parts are S-proxy, whose VS Code has no proxy in its
// environment. The feed is https://feed.test on Linux (the proxy's CONNECT; a certificate authority of the run in SSL_CERT_FILE and
// NODE_EXTRA_CA_CERTS, which the launch names before S-proxy-env.1 writes it: the window is reloaded afterwards), http elsewhere.
// Installed, Updates and Browse list the feed's packages through the proxy, and Update's restore (dotnet, run by the manager) fetches
// 2.0.0 through it.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fresh, recorded } from '../steps-lib.mjs';
import {
    caFile, FEED_HOST, LISTS_WORK, listsWork, makeCertificates, NO_PROXY_ENV, nugetConfig, ours, PROXIED_FILES, proxiedFeed, proxyEnv, proxyUrl,
    removeWhenFree, runWith, startProxy, UPDATE_WORKS, updateWorks, writeWhenFree,
} from '../helpers/p5.mjs';

const PORT = 45000 + (process.pid % 2000);
const CA = caFile('proxy-env');
// https: the authority lives in SSL_CERT_FILE, which only Linux's OpenSSL reads
const httpsHere = process.platform === 'linux';
const workDir = ctx => ctx.at('..', 's-proxy-env');
const ENV = { ...NO_PROXY_ENV, ...(httpsHere ? { SSL_CERT_FILE: CA, NODE_EXTRA_CA_CERTS: CA } : {}), ...proxyEnv(proxyUrl(PORT)) };

export default {
    id: 'S-proxy-env', title: 'The NuGet manager behind a proxy named in HTTP(S)_PROXY', from: 'fixture:dotnet-new',
    fixture: {
        folder: 'Proxied',
        settings: { 'shinobi.nuget.offerV3Migration': false },
        files: PROXIED_FILES,
        rename: { 'templatecache.json': null },
    },
    leaves: 'Proxied (App with Proxy.Lib 1.0.0); the proxy and the feed stopped',
    launch: { ownHome: true, args: ['--password-store=basic'], env: ENV },
    steps: [
        {
            id: 'S-proxy-env.1', title: 'The feed (https://feed.test on Linux, http elsewhere) through the proxy only; Proxied restored through HTTP(S)_PROXY; the window reloaded', budget: 420,
            tour: {
                do: 'Pack Proxy.Lib 1.0.0/2.0.0 and Proxy.Other 1.0.0 onto a feed named feed.test (https with a certificate authority of the run on Linux); start the proxy; name the feed in **nuget.config**; `dotnet restore` with HTTP(S)_PROXY; **Developer: Reload Window**.',
                expect: 'The feed restores through the proxy.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                await ctx.tree();
                const work = workDir(ctx);
                const certificates = httpsHere ? await makeCertificates(join(work, 'certs'), CA) : undefined;
                ctx.state.feed?.close();
                ctx.state.proxy?.close();
                ctx.state.feed = await proxiedFeed(ctx, work, L.startFeed, certificates);
                ctx.state.proxy = await startProxy({ [FEED_HOST]: '127.0.0.1' }, PORT);
                await writeWhenFree(ctx, 'nuget.config', nugetConfig([['Proxied', (httpsHere ? ctx.state.feed.https : ctx.state.feed.http).url]]));
                ctx.state.restored = await runWith(ctx, 'dotnet', ['restore', 'Proxied.slnx', '--disable-build-servers'], { env: ENV, seconds: 300 });
                // the extension host again: it reads NODE_EXTRA_CA_CERTS (written just now) when it starts
                await fresh(ctx);
                await L.runCommand(win, 'Developer: Reload Window');
                await ctx.waitFor(async () => await win.locator('.monaco-workbench').count() > 0, 60);
                await L.settle(win, await ctx.tree());
            },
            expect: [{
                id: 'S-proxy-env.1/the-feed-restores-through-the-proxy',
                check: async ctx => {
                    const out = ctx.state.restored?.out ?? '';
                    return { ok: ctx.state.restored?.code === 0 && /Restored|up-to-date/i.test(out) && !/error/i.test(out) && existsSync(ctx.at('App', 'obj', 'project.assets.json')), detail: `${httpsHere ? 'https' : 'http'} | ${ctx.state.feed?.packed} | ${out.slice(0, 600)}` };
                },
            }],
        },
        {
            id: 'S-proxy-env.2', title: 'HTTP(S)_PROXY with the credentials: Installed, Updates and Browse list the feed\'s packages through the proxy; Update\'s restore fetches 2.0.0 through it', budget: 360, detour: true,
            tour: {
                do: 'Open the solution\'s NuGet manager: **Installed**, **Updates**, **Browse** "Proxy"; **Updates** > **Proxy.Lib** > **2.0.0** > **Update**.',
                expect: 'The lists show the feed\'s packages; the extension\'s requests went through the proxy; App.csproj gets 2.0.0 and its restore fetches it through the proxy.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { proxy } = ctx.state;
                await fresh(ctx);
                const before = proxy.log.length;
                const manager = await listsWork(ctx, 'HTTP(S)_PROXY with credentials');
                const after = proxy.log.slice(before);
                ctx.record('the-extension-s-requests-went-through', ours(after).length > 0, JSON.stringify(after.slice(0, 8)));
                if (manager) await updateWorks(ctx, manager, proxy, 'HTTP(S)_PROXY');
            },
            expect: recorded([...LISTS_WORK, 'the-extension-s-requests-went-through', ...UPDATE_WORKS]),
        },
        {
            id: 'S-proxy-env.3', title: 'Clean-up: the proxy and the feed stopped, their folders gone', budget: 60,
            tour: { do: '(the proxy and the feed stopped)', expect: 'Nothing is left beside the workspace.' },
            run: async ctx => {
                await fresh(ctx);
                ctx.state.proxy?.close();
                ctx.state.feed?.close();
                await removeWhenFree(ctx, workDir(ctx));
                await removeWhenFree(ctx, join(CA, '..'));
            },
            expect: [{ id: 'S-proxy-env.3/gone', check: async ctx => ({ ok: !existsSync(workDir(ctx)) && !existsSync(CA), detail: workDir(ctx) }) }],
        },
    ],
};
