// Side tour S-http-no-solution: the .http client and Endpoints Explorer in a folder without a solution (docs/http-files.md), and the hint
// when REST Client is installed too. Moved here from check-http-client.mjs: its second window (a folder with only an API project and a
// .http file) and its first part (REST Client installed too: the hint once, Show REST Client opens its page), both in this window.
//
// Fixtures -> how they enter the chain: `fixture:endpoints` without its solution and TodoApi (`rename` to null), with the check's Api
// project (`fixture.files`), in a folder NoSolution; calls.http holds the test server's address of this run, so the first step writes it.
// The check's REST Client was a stand-in written into the extensions folder before VS Code started (a package.json only); the chain
// installs the real one from the gallery (`launch.install`), so its own "Send Request" lenses are there too: the steps click the
// extension's "Send request" lens by its exact text (helpers/p9.mjs sendRequestLenses).
//
// Steps 5 and 6 come from no old check (the 1.9 limits of send.ts had unit tests only): a body over 64 MB is cut (a local server streams
// 80 MB), and the certificate exception holds for localhost only (a local HTTPS server with a self-signed certificate, reached once as
// localhost and once by an address send.ts does not treat as localhost).
import { readFileSync, writeFileSync } from 'node:fs';
import { recorded } from '../steps-lib.mjs';
import { bigResponseServer, httpTestServer, openAndSend, openFile, responseTabText, selfSignedHttpsServer, sendRequestLenses, toastText } from '../helpers/p9.mjs';

let server;

export default {
    id: 'S-http-no-solution', title: 'A folder without a solution: the .http client and Endpoints Explorer; REST Client installed too',
    from: 'fixture:endpoints',
    fixture: {
        folder: 'NoSolution',
        rename: { 'TodoApi.slnx': null, TodoApi: null },
        files: {
            // written for net10.0: the copy is retargeted like every copy (prepareFixture: appFramework())
            'Api/Api.csproj': '<Project Sdk="Microsoft.NET.Sdk.Web">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n',
            'Api/Program.cs': 'var app = WebApplication.Create(args);\napp.MapGet("/ping", () => "pong");\napp.Run();\n',
        },
    },
    leaves: 'calls.http sent once; big.http, cert-localhost.http and cert-other.http sent once each (their servers stopped)',
    launch: { ownHome: true, install: ['humao.rest-client'] },
    steps: [
        {
            id: 'S-http-no-solution.1', title: 'The test server; calls.http with its address', budget: 60,
            tour: { do: 'Serve requests locally; write calls.http with one request to it.', expect: 'calls.http is next to the Api folder.', doc: 'docs/http-files.md' },
            run: async ctx => {
                server ??= await httpTestServer();
                writeFileSync(ctx.at('calls.http'), `GET ${server.url}/no-solution\n`);
            },
            expect: [{ id: 'S-http-no-solution.1/written', check: async ctx => ({ ok: readFileSync(ctx.at('calls.http'), 'utf8').includes(server.url) }) }],
        },
        {
            id: 'S-http-no-solution.2', title: 'REST Client installed too: a hint once, Show REST Client opens its page', budget: 120,
            tour: { do: 'With REST Client installed, open calls.http; click **Show REST Client**.', expect: 'A hint says REST Client is installed too and how to turn it off (Disable (Workspace)); its page opens; the hint is gone.', doc: 'docs/http-files.md#differences-from-visual-studio' },
            run: async ctx => {
                const { win, L } = ctx;
                if (!await openFile(ctx, 'calls.http')) throw new Error('calls.http did not open from Quick Open');
                const hint = await L.waitForToast(win, /REST Client extension is installed too/, 30);
                ctx.record('the-hint-says-rest-client-is', !!hint && /Disable \(Workspace\)/.test(await hint.innerText()), hint ? await hint.innerText() : await toastText(ctx));
                await hint?.getByRole('button', { name: 'Show REST Client' }).click();
                ctx.record('show-rest-client-opens-its-page', await ctx.waitFor(async () => await win.locator('.tab.active', { hasText: /REST Client/ }).count() > 0, 20), JSON.stringify(await win.locator('.tab .label-name').allTextContents()));
                ctx.record('the-hint-has-gone', !await L.waitForToast(win, /REST Client extension is installed too/, 1));
            },
            expect: recorded(['the-hint-says-rest-client-is', 'show-rest-client-opens-its-page', 'the-hint-has-gone']),
        },
        {
            id: 'S-http-no-solution.3', title: 'Without a solution: calls.http is sent; Endpoints Explorer lists the workspace\'s web project', budget: 150,
            tour: { do: 'In calls.http click **Send request**; run **Endpoints Explorer: Focus on Endpoints Explorer View**.', expect: 'The request reaches the server; Endpoints Explorer lists Api with /ping GET.', doc: 'docs/http-files.md#endpoints-explorer' },
            run: async ctx => {
                const { win: w, L } = ctx;
                // calls.http is open after step 2; after a reset (step 2 failed) it is opened here
                const tab = w.locator('.tab', { hasText: 'calls.http' }).first();
                if (await tab.count() > 0) await tab.click({ timeout: 10000 });
                else if (!await openFile(ctx, 'calls.http')) throw new Error('calls.http did not open from Quick Open');
                const lens = sendRequestLenses(w);
                await ctx.waitFor(async () => await lens.count() > 0, 20);
                await lens.first().click();
                ctx.record('without-a-solution-the-request-is', await ctx.waitFor(() => !!server.last('/no-solution'), 20), JSON.stringify(server.received.map(r => r.url)));
                await L.runCommand(w, 'Endpoints Explorer: Focus on Endpoints Explorer View');
                const p = w.locator('.pane', { has: w.locator('.pane-header', { hasText: 'Endpoints Explorer' }) });
                let found = [];
                await ctx.waitFor(async () => {
                    found = await p.locator('.monaco-list-row').evaluateAll(all => all.map(row => [row.querySelector('.label-name'), row.querySelector('.label-description')].map(x => x?.textContent.trim()).filter(Boolean).join(' ')));
                    return found.includes('/ping GET');
                }, 30);
                ctx.record('without-a-solution-endpoints-explorer-lists', found.includes('Api') && found.includes('/ping GET'), JSON.stringify(found));
            },
            expect: recorded(['without-a-solution-the-request-is', 'without-a-solution-endpoints-explorer-lists']),
        },
        {
            id: 'S-http-no-solution.4', title: 'Clean-up: the test server stopped', budget: 30,
            tour: { do: 'Stop the local server.', expect: 'Nothing listens on its port any more.' },
            run: async () => { server?.close(); server = undefined; },
            expect: [{ id: 'S-http-no-solution.4/stopped', check: async () => ({ ok: server === undefined }) }],
        },
        {
            id: 'S-http-no-solution.5', title: 'A response larger than 64 MB is cut there, and the response tab says so', budget: 120,
            tour: { do: 'Send big.http: a GET to a local server that streams 80 MB.', expect: 'The response tab shows 64 MB of it (67108864 bytes) and "Response larger than 64 MB, cut"; the rest is not read (the connection is closed).', doc: 'docs/http-files.md#sending-a-request' },
            run: async ctx => {
                const big = await bigResponseServer(80);
                try {
                    writeFileSync(ctx.at('big.http'), `GET ${big.url}/big\n`);
                    await openAndSend(ctx, 'big.http');
                    let text = '';
                    const shown = await ctx.waitFor(async () => (text = await responseTabText(ctx.win, 'big.http')).includes('/big'), 60);
                    const limit = 64 * 1024 * 1024;
                    ctx.note(`server: ${JSON.stringify(big.stats())} of ${big.total} bytes; tab: ${text.split('\n').slice(0, 4).join(' | ')}`);
                    ctx.record('a-body-over-64-mb-is-cut-and-the-tab-says-so', shown && text.includes('# Response larger than 64 MB, cut')
                        && text.includes(`, ${limit} bytes`) && text.includes(`(${limit} bytes of application/octet-stream)`), text);
                    // the client closes the connection at the limit instead of reading the rest
                    ctx.record('the-rest-is-not-read', await ctx.waitFor(() => big.stats().closedEarly && !big.stats().finished, 20), JSON.stringify(big.stats()));
                } finally {
                    big.close();
                }
            },
            expect: recorded(['a-body-over-64-mb-is-cut-and-the-tab-says-so', 'the-rest-is-not-read']),
        },
        {
            id: 'S-http-no-solution.6', title: 'A self-signed certificate: accepted for localhost only; another HTTPS host with it fails', budget: 120,
            tour: { do: 'Send cert-localhost.http (https://localhost with a self-signed certificate), then cert-other.http (the same server as https://[::ffff:127.0.0.1], an address the client does not treat as localhost).', expect: 'The localhost request is answered ("secure hello"); the other gets no answer: "No response: self-signed certificate".', doc: 'docs/http-files.md#sending-a-request' },
            run: async ctx => {
                const tls = await selfSignedHttpsServer();
                try {
                    // send.ts isLocalhost: localhost, 127.x.x.x and ::1 accept any certificate. An IPv4-mapped IPv6 loopback address
                    // ([::ffff:127.0.0.1], which the URL writes [::ffff:7f00:1]) reaches the same server without a hosts entry but is
                    // no such name: the request takes the strict path, as one to another host would.
                    writeFileSync(ctx.at('cert-localhost.http'), `GET https://localhost:${tls.port}/local\n`);
                    writeFileSync(ctx.at('cert-other.http'), `GET https://[::ffff:127.0.0.1]:${tls.port}/other\n`);
                    await openAndSend(ctx, 'cert-localhost.http');
                    let local = '';
                    const answered = await ctx.waitFor(async () => (local = await responseTabText(ctx.win, 'cert-localhost.http')).includes('secure hello'), 30);
                    ctx.record('localhost-accepts-a-self-signed-certificate', answered && /HTTP\/1\.1 200 OK/.test(local) && tls.received.includes('/local'), `${local}\nserver got: ${JSON.stringify(tls.received)}`);
                    await openAndSend(ctx, 'cert-other.http');
                    let other = '';
                    const refused = await ctx.waitFor(async () => /# No response: /.test(other = await responseTabText(ctx.win, 'cert-other.http')), 30);
                    ctx.note(`localhost tab: ${local.split('\n').slice(0, 3).join(' | ')}; other tab: ${other.split('\n').slice(0, 2).join(' | ')}`);
                    ctx.record('another-host-refuses-the-self-signed-certificate', refused && /# GET https:\/\/\[::ffff:(127\.0\.0\.1|7f00:1)\]:\d+\/other/.test(other)
                        && /No response: self[- ]signed certificate/.test(other) && !tls.received.includes('/other'),
                    `${other}\nserver got: ${JSON.stringify(tls.received)}, TLS errors: ${JSON.stringify(tls.tlsErrors)}`);
                } finally {
                    tls.close();
                }
            },
            expect: recorded(['localhost-accepts-a-self-signed-certificate', 'another-host-refuses-the-self-signed-certificate']),
        },
    ],
};
