// Side tour S-http-no-dotnet: a folder without .NET (no project, no solution): opening a .http file loads the .http client (onLanguage:http)
// with its lenses and environments; no Endpoints Explorer (docs/http-files.md). Moved here from check-http-client.mjs (its third window)
// and check-http-first-lens.mjs (its round in a folder without .NET, #182: the lenses show also when the focus goes to the Command Palette
// right after the file opened, for the first file, whose opening loads the client, and for another one).
//
// Fixtures -> how they enter the chain: `fixture:endpoints` without its solution and TodoApi (`rename` to null), in a folder NoDotnet,
// with the checks' files (`fixture.files`): package.json, first.http and more.http (check-http-first-lens's notes.http and more.http,
// renamed so that check-http-client's notes.http keeps its name), notes.http. http-client.env.json holds the test server's address of
// this run: the first step writes it, before any .http file opens.
import { readFileSync, writeFileSync } from 'node:fs';
import { recorded } from '../steps-lib.mjs';
import { firstLensRound, httpTestServer } from '../helpers/p9.mjs';

const lensRequests = 'GET http://localhost:5000/todos\n\n###\n\nPOST http://localhost:5000/todos\nContent-Type: application/json\n\n{"title": "a"}\n';
const lens = win => win.locator('.editor-group-container.active .codelens-decoration a', { hasText: 'Send request' });
let server;

export default {
    id: 'S-http-no-dotnet', title: 'A folder without .NET: a .http file loads the client (lenses, environment, sent), no Endpoints Explorer',
    from: 'fixture:endpoints',
    fixture: {
        folder: 'NoDotnet',
        rename: { 'TodoApi.slnx': null, TodoApi: null },
        files: {
            'package.json': '{ "name": "no-dotnet" }\n',
            'first.http': lensRequests,
            'more.http': lensRequests,
            'notes.http': 'GET {{Base}}/no-dotnet\n',
        },
    },
    leaves: 'notes.http sent once',
    launch: { ownHome: true },
    steps: [
        {
            id: 'S-http-no-dotnet.1', title: 'The test server; http-client.env.json with its address', budget: 60,
            tour: { do: 'Serve requests locally; write http-client.env.json with an environment local whose Base is that address.', expect: 'The file is next to notes.http.', doc: 'docs/http-files.md#environments' },
            run: async ctx => {
                server ??= await httpTestServer();
                writeFileSync(ctx.at('http-client.env.json'), JSON.stringify({ local: { Base: server.url } }));
            },
            expect: [{ id: 'S-http-no-dotnet.1/written', check: async ctx => ({ ok: readFileSync(ctx.at('http-client.env.json'), 'utf8').includes(server.url) }) }],
        },
        {
            id: 'S-http-no-dotnet.2', title: 'A .http file opened and left for the Command Palette at once still gets its lenses (#182): the first, whose opening loads the client, and another', budget: 120,
            tour: { do: 'Open first.http with Quick Open and press Ctrl+Shift+P at once; then the same with more.http.', expect: 'Each file shows its "Send request" lenses while the Command Palette is open.', doc: 'docs/http-files.md' },
            run: async ctx => { await firstLensRound(ctx, ['first.http', 'more.http'], lens); },
            expect: recorded(['focus-moved', 'lenses-shown']),
        },
        {
            id: 'S-http-no-dotnet.3', title: 'notes.http: its lens and the environment local; sent with the environment\'s value; no Endpoints Explorer', budget: 120,
            tour: { do: 'Open notes.http and click **Send request**.', expect: 'The status bar shows the environment local; the request reaches the server; the side bar has no Endpoints Explorer.', doc: 'docs/http-files.md' },
            run: async ctx => {
                const { win: w, L } = ctx;
                await w.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
                await w.keyboard.press('Control+p');
                await L.quickInput(w);
                await w.keyboard.type('notes.http');
                await L.pickQuick(w, /^notes\.http\b/);
                ctx.record('without-net-the-http-file-gets', await ctx.waitFor(async () => await lens(w).count() > 0, 20));
                const status = w.locator('.statusbar-item[id$="shinobi.http.environment"]');
                await ctx.waitFor(async () => /\blocal$/.test((await status.innerText({ timeout: 1000 }).catch(() => '')).trim()), 10);
                ctx.record('and-the-environment-of-its-http', /\blocal$/.test((await status.innerText().catch(() => '')).trim()), await status.innerText().catch(() => ''));
                await lens(w).first().click();
                ctx.record('without-net-the-request-is-sent', await ctx.waitFor(() => !!server.last('/no-dotnet'), 20), JSON.stringify(server.received.map(r => r.url)));
                const headers = await w.locator('.pane-header').allInnerTexts();
                ctx.record('without-net-no-endpoints-explorer-in', !headers.some(h => /Endpoints Explorer/i.test(h)), JSON.stringify(headers));
            },
            expect: recorded(['without-net-the-http-file-gets', 'and-the-environment-of-its-http', 'without-net-the-request-is-sent', 'without-net-no-endpoints-explorer-in']),
        },
        {
            id: 'S-http-no-dotnet.4', title: 'Clean-up: the test server stopped', budget: 30,
            tour: { do: 'Stop the local server.', expect: 'Nothing listens on its port any more.' },
            run: async () => { server?.close(); server = undefined; },
            expect: [{ id: 'S-http-no-dotnet.4/stopped', check: async () => ({ ok: server === undefined }) }],
        },
    ],
};
