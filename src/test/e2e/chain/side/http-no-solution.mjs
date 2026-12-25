// Side tour S-http-no-solution: the .http client and Endpoints Explorer in a folder without a solution (docs/http-files.md), and the hint
// when REST Client is installed too. Moved here from check-http-client.mjs: its second window (a folder with only an API project and a
// .http file) and its first part (REST Client installed too: the hint once, Show REST Client opens its page), both in this window.
//
// Fixtures -> how they enter the chain: `fixture:endpoints` without its solution and TodoApi (`rename` to null), with the check's Api
// project (`fixture.files`), in a folder NoSolution; calls.http holds the test server's address of this run, so the first step writes it.
// The check's REST Client was a stand-in written into the extensions folder before VS Code started (a package.json only); the chain
// installs the real one from the gallery (`launch.install`), so its own "Send Request" lenses are there too: the steps click the
// extension's "Send request" lens by its exact text (helpers/p9.mjs sendRequestLenses).
import { readFileSync, writeFileSync } from 'node:fs';
import { recorded } from '../steps-lib.mjs';
import { httpTestServer, sendRequestLenses, toastText } from '../helpers/p9.mjs';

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
    leaves: 'calls.http sent once',
    launch: { csharp: true, ownHome: true, install: ['humao.rest-client'] },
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
                await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
                await win.keyboard.press('Control+p');
                await L.quickInput(win);
                await win.keyboard.type('calls.http');
                await L.pickQuick(win, /^calls\.http\b/);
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
                await w.locator('.tab', { hasText: 'calls.http' }).first().click();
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
    ],
};
