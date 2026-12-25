// Side tour S-endpoints: .http files and Endpoints Explorer (docs/http-files.md) on a copy of src/__fixtures__/endpoints (TodoApi: minimal
// APIs and a controller) with two more web projects (My.Api: every endpoint kind, a dotted name and the template's My.Api.http; Hooks: no
// launch settings, its host variable in an environment) and a class library (not listed). Moved here from check-http-client.mjs (its
// first window; lift and shift: each part a step, each check() a ctx.record) and check-http-first-lens.mjs (its solution round, #182):
// - the first .http files opened, the focus taken to the Command Palette at once: their "Send request" lenses still show
// - TodoApi/Requests/requests.http: HTTP language, a lens per request, the status bar's environment; Send request (lens and HTTP: Send
//   Request at the cursor) sends what the server gets: file variables, $shared, the environment, the .user file, a user secret, every
//   dynamic variable, request variables; the response views; the errors; cancelling a request
// - the environment picker; the Problems panel; a .rest file; HTTP: Send Request where there is no .http editor
// - Endpoints Explorer: the endpoints of every web project, a click opens the code, Generate Request into new, existing, open and edited
//   files, the host variable from launchSettings.json / the existing file / an environment; it follows a changed .cs file; Refresh
// - the generated requests sent to the running TodoApi (dotnet run); the chosen environment kept across Developer: Reload Window
// The check's REST Client hint and its folders without a solution and without .NET are the side tours S-http-no-solution and
// S-http-no-dotnet (other windows).
//
// Fixtures -> how they enter the chain: `fixture:endpoints` with the check's files (`fixture.files`); the files that hold a port of this
// run (the test server's address in http-client.env.json, a port nothing listens on in requests.http, TodoApi's port in
// launchSettings.json) and the user secret (in the side tour's own HOME, `ownHome`) are written by the first step, before any .http file
// opens. The check's SHINOBI_HTTP_CHECK for $processEnv is `launch.env`.
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homeEnv, recorded } from '../steps-lib.mjs';
import { firstLensRound, freePort, httpTestServer } from '../helpers/p9.mjs';

/** check-http-client's requests.http; `closedPort`: a port nothing listens on */
const httpLines = closedPort => [
    `@Unreachable=http://127.0.0.1:${closedPort}`,
    '@path=echo',
    '# @name first',
    'GET {{HostAddress}}/{{path}}?n={{$randomInt 7 8}}',
    'Accept: application/json',
    'X-Env: {{Tag}}',
    'X-Shared: {{Shared}}',
    'X-User: {{UserOnly}}',
    '',
    '###',
    '',
    'POST {{HostAddress}}/todos',
    'Content-Type: application/json',
    'X-Token: {{first.response.body.$.token}}',
    'X-First-Accept: {{first.request.headers.Accept}}',
    '',
    '{"title": "{{path}}"}',
    '',
    '###',
    '',
    'GET {{HostAddress}}/{{undefinedThing}}',
    '',
    '###',
    '# @name session',
    'GET {{HostAddress}}/headers',
    '',
    '###',
    '# @name xml',
    'GET {{HostAddress}}/xml',
    '',
    '###',
    'GET {{HostAddress}}/dynamic',
    'X-Guid: {{$guid}}',
    'X-Timestamp: {{$timestamp}}',
    'X-Yesterday: {{$timestamp -1 d}}',
    'X-Iso: {{$datetime iso8601}}',
    'X-Rfc: {{$datetime rfc1123}}',
    'X-Custom: {{$datetime "dd-MM-yyyy" 1 y}}',
    'X-Local: {{$localDatetime "HH:mm"}}',
    'X-Process: {{$processEnv SHINOBI_HTTP_CHECK}}',
    'X-Dotenv: {{$dotenv DOTENV_VALUE}}',
    'X-Session: {{session.response.headers.x-session}}',
    'X-Xml: {{xml.response.body./root/item}}',
    'X-Xml-Attr: {{xml.response.body./root/item/@id}}',
    'X-Secret: {{ApiKey}}',
    '',
    '###',
    'GET {{HostAddress}}/vault',
    'X-Vault: {{Vault}}',
    '',
    '###',
    '# @name notyet',
    'GET {{HostAddress}}/never-sent',
    '',
    '###',
    'GET {{HostAddress}}/chain',
    'X-Chain: {{notyet.response.body.*}}',
    '',
    '###',
    'GET {{HostAddress}}/text',
    '###',
    'GET {{HostAddress}}/png',
    '###',
    'GET {{HostAddress}}/gzip',
    '###',
    'GET {{HostAddress}}/redirect',
    '###',
    'DELETE {{HostAddress}}/empty',
    '###',
    'GET {{Unreachable}}/nobody-home',
    '###',
    'GET {{HostAddress}}/hang',
    '',
];
/** The 1-based line of the request line that sends to `path` (the lines do not depend on the port) */
const lineOf = path => httpLines(0).findIndex(line => /^(GET|POST|DELETE) /.test(line) && line.includes(`}}/${path}`)) + 1;

const envFile = url => ({
    $shared: { HostAddress: url, Shared: 'shared-value', Tag: 'shared-tag' },
    dev: {
        Tag: 'dev-tag', UserOnly: 'from-file',
        ApiKey: { provider: 'AspnetUserSecrets', secretName: 'Api:Key' },
        Vault: { provider: 'AzureKeyVault', secretName: 'ApiKey', resourceId: '/subscriptions/x/resourceGroups/y/providers/Microsoft.KeyVault/vaults/z' },
    },
    other: { Tag: 'other-tag' },
});
const envUser = { dev: { UserOnly: 'from-user' }, mine: { Tag: 'mine-tag' } };
const launchSettings = port => JSON.stringify({ profiles: { http: { commandName: 'Project', launchBrowser: false, applicationUrl: `http://localhost:${port}`, environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' } } } }, null, 2);
// written for net10.0: the copy is retargeted like every copy (prepareFixture: appFramework())
const webProject = '<Project Sdk="Microsoft.NET.Sdk.Web">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n';
const myApiProgram = [
    'var app = WebApplication.Create(args);',
    'var api = app.MapGroup("/api");',
    'var v1 = api.MapGroup("v1");',
    'v1.MapPatch("/items/{id:guid}", (Guid id) => Results.NoContent());',
    'RouteGroupBuilder orders = app.MapGroup("/orders");',
    'orders.MapPut("/{id:int}", (int id) => Results.NoContent());',
    'app.MapGroup("/admin")',
    '    .RequireAuthorization()',
    '    .MapGet("/users/{name}", (string name) => name);',
    'app.MapControllers();',
    'app.Run();',
    '',
].join('\n');
const shopController = [
    'using Microsoft.AspNetCore.Mvc;',
    '',
    'namespace My.Api.Controllers;',
    '',
    '[Route("[controller]/[action]")]',
    'public class ShopController : Controller',
    '{',
    '    [AcceptVerbs("GET", "POST")]',
    '    public IActionResult Search() => Ok();',
    '',
    '    [HttpDelete("~/carts/{id}")]',
    '    public IActionResult EmptyCart(string id) => Ok();',
    '',
    '    [HttpHead]',
    '    public IActionResult Ping() => Ok();',
    '',
    '    [NonAction]',
    '    [HttpGet]',
    '    public IActionResult Helper() => Ok();',
    '}',
    '',
].join('\n');
const myApiHttp = '@My.Api_HostAddress = http://localhost:5029\n\nGET {{My.Api_HostAddress}}/weatherforecast/\nAccept: application/json\n\n###\n';
const todoApiProject = '<Project Sdk="Microsoft.NET.Sdk.Web">\n\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n    <Nullable>enable</Nullable>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <UserSecretsId>shinobi-http-check</UserSecretsId>\n  </PropertyGroup>\n\n</Project>\n';
/** check-http-first-lens.mjs's two requests (sent nowhere: only the lenses count) */
const lensRequests = 'GET http://localhost:5000/todos\n\n###\n\nPOST http://localhost:5000/todos\nContent-Type: application/json\n\n{"title": "a"}\n';

let server;
let closedPort;
let appPort;
let dotnetApp;

/** What the check's parts used from its setup and lib.mjs, for one step */
async function scope(ctx) {
    const L = ctx.L;
    const win = ctx.win;
    const ws = ctx.ws;
    const until = async (f, seconds = 20) => ctx.waitFor(f, seconds);
    const activeLenses = () => win.locator('.editor-group-container.active .codelens-decoration a', { hasText: 'Send request' });
    /** The text of the response tab (the editor group whose active tab is a response) */
    const responseText = async () => (await win.locator('.editor-group-container').filter({ has: win.locator('.tab.active', { hasText: /^\s*Response / }) })
        .locator('.monaco-editor .view-lines').allInnerTexts().catch(() => [])).join('\n').replace(/\u00a0/g, ' ');
    const envStatus = win.locator('.statusbar-item[id$="shinobi.http.environment"]');
    const quickInput = L.quickInput;
    const pickQuick = L.pickQuick;
    const runCommand = L.runCommand;
    const openFile = async name => {
        await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
        await win.keyboard.press('Control+p');
        if (!await quickInput(win)) throw new Error('Quick Open did not open');
        await win.keyboard.type(name);
        await pickQuick(win, new RegExp(`^${name.replace(/\./g, '\\.')}\\b`));
        await win.locator('.tab.active', { hasText: name }).waitFor({ timeout: 15000 });
    };
    /** The editor of `name` (not its response tab) gets the focus */
    const focusTab = async name => {
        // opened again when it is not (a reset after a failed step closes every editor)
        if (!await win.locator('.tab', { hasText: name }).filter({ hasNotText: 'Response' }).count()) await openFile(name);
        await win.locator('.tab', { hasText: name }).filter({ hasNotText: 'Response' }).first().click();
        await win.waitForTimeout(300); // deliberate: lets the clicked tab take the focus (input)
    };
    /** Puts the cursor on a 1-based line of the active editor (Go to Line) */
    const goToLine = async line => {
        await win.keyboard.press('Control+g');
        if (!await quickInput(win)) throw new Error('Go to Line did not open');
        await win.keyboard.type(String(line));
        await win.waitForTimeout(300); // deliberate: Go to Line reads the typed number before Enter (input)
        await win.keyboard.press('Enter');
        await win.waitForTimeout(300); // deliberate: the cursor moves before the next command (input)
    };
    const header = win.locator('.pane-header', { hasText: 'Endpoints Explorer' }).first();
    const pane = win.locator('.pane', { has: header });
    const row = text => pane.locator('.monaco-list-row').filter({ has: win.locator(`xpath=.//*[normalize-space(.)="${text.split(' ')[0]}"]`) }).filter({ hasText: text.split(' ')[1] }).first();
    return {
        ...L, win, app: ctx.app, ws, until, activeLenses, responseText, envStatus, openFile, focusTab, goToLine, header, pane, row, lineOf,
        appPort, closedPort, myApiHttp, received: server.received, last: server.last,
        responseShows: (text, seconds = 20) => until(async () => (await responseText()).includes(text), seconds),
        envStatusText: async () => (await envStatus.innerText().catch(() => '')).trim(),
        /** HTTP: Send Request from the Command Palette with the cursor on the request line to `path` of requests.http */
        sendAt: async path => {
            await focusTab('requests.http');
            await goToLine(lineOf(path));
            await runCommand(win, 'HTTP: Send Request');
        },
        /** The rows the Command Palette offers for `text` (closed again) */
        paletteItems: async text => {
            await win.keyboard.press('Control+Shift+p');
            await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
            await win.keyboard.type(text);
            await win.waitForTimeout(900); // deliberate: the palette filters the typed text before its rows are read (input)
            const items = await L.quickItems(win);
            await win.keyboard.press('Escape');
            return items;
        },
        cursorLine: async () => Number(/Ln (\d+)/.exec(await win.locator('#status\\.editor\\.selection').innerText().catch(() => ''))?.[1] ?? 0),
        rows: () => pane.locator('.monaco-list-row').evaluateAll(all => all.map(r =>
            [r.querySelector('.label-name'), r.querySelector('.label-description')].map(part => part?.textContent.trim()).filter(Boolean).join(' '))),
        generate: async text => { await row(text).click({ button: 'right' }); await L.pickMenu(win, ['Generate Request']); },
        fileText: path => existsSync(join(ws.folder, path)) ? readFileSync(join(ws.folder, path), 'utf8') : '',
    };
}

export default {
    id: 'S-endpoints', title: '.http files and Endpoints Explorer on TodoApi, My.Api and Hooks',
    from: 'fixture:endpoints',
    fixture: {
        files: {
            'TodoApi.slnx': '<Solution>\n  <Project Path="TodoApi/TodoApi.csproj" />\n  <Project Path="My.Api/My.Api.csproj" />\n  <Project Path="Hooks/Hooks.csproj" />\n  <Project Path="Lib/Lib.csproj" />\n</Solution>\n',
            'TodoApi/TodoApi.csproj': todoApiProject,
            'TodoApi/Requests/other.rest': 'GET {{HostAddress}}/rest-file\nX-Env: {{Tag}}\n',
            'TodoApi/Requests/first.http': lensRequests,
            'TodoApi/Requests/second.http': lensRequests,
            'TodoApi/http-client.env.json.user': JSON.stringify(envUser, null, 2),
            'TodoApi/.env': '# for $dotenv\nDOTENV_VALUE="from-dotenv"\n',
            'My.Api/My.Api.csproj': webProject,
            'My.Api/Program.cs': myApiProgram,
            'My.Api/Controllers/ShopController.cs': shopController,
            'My.Api/My.Api.http': myApiHttp,
            'Hooks/Hooks.csproj': webProject,
            'Hooks/Program.cs': 'var app = WebApplication.Create(args);\napp.MapPost("/hooks", () => Results.Accepted());\napp.Run();\n',
            'Hooks/http-client.env.json': JSON.stringify({ local: { Hooks_HostAddress: 'http://localhost:6001' } }, null, 2),
            'Lib/Lib.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n</Project>\n',
            'Lib/LibController.cs': '[Route("lib")]\npublic class LibController : ControllerBase\n{\n    [HttpGet]\n    public string Get() => "no";\n}\n',
        },
    },
    leaves: 'TodoApi.http, Hooks.http and the requests in My.Api.http generated; the environment other chosen; TodoApi stopped',
    launch: { ownHome: true, env: { SHINOBI_HTTP_CHECK: 'from-process' } },
    steps: [
        {
            id: 'S-endpoints.1', title: 'The test server; requests.http, http-client.env.json, launchSettings.json and the user secret with this run\'s ports', budget: 90,
            tour: { do: 'Serve requests locally; write requests.http and its environments next to TodoApi, and TodoApi\'s user secret Api:Key.', expect: 'The files are there; the Solution Explorer shows TodoApi.', doc: 'docs/http-files.md' },
            run: async ctx => {
                server ??= await httpTestServer();
                closedPort ??= await freePort();
                appPort ??= await freePort();
                writeFileSync(ctx.at('TodoApi/Requests/requests.http'), httpLines(closedPort).join('\n'));
                writeFileSync(ctx.at('TodoApi/http-client.env.json'), JSON.stringify(envFile(server.url), null, 2));
                mkdirSync(ctx.at('TodoApi/Properties'), { recursive: true });
                writeFileSync(ctx.at('TodoApi/Properties/launchSettings.json'), launchSettings(appPort));
                // The user secret, in the side tour's own HOME (APPDATA on Windows)
                const home = join(ctx.ws.work, 'home');
                const secretsDir = process.platform === 'win32' ? join(home, 'AppData', 'Roaming', 'Microsoft', 'UserSecrets', 'shinobi-http-check') : join(home, '.microsoft', 'usersecrets', 'shinobi-http-check');
                mkdirSync(secretsDir, { recursive: true });
                writeFileSync(join(secretsDir, 'secrets.json'), JSON.stringify({ Api: { Key: 'secret-42' } }));
                await ctx.tree();
            },
            expect: [{ id: 'S-endpoints.1/written', check: async ctx => ({ ok: existsSync(ctx.at('TodoApi/Requests/requests.http')) && readFileSync(ctx.at('TodoApi/http-client.env.json'), 'utf8').includes(server.url) }) }],
        },
        {
            id: 'S-endpoints.2', title: 'A .http file opened and left for the Command Palette at once still gets its "Send request" lenses (#182), twice', budget: 120,
            tour: { do: 'Open first.http with Quick Open and press Ctrl+Shift+P at once; then the same with second.http.', expect: 'Each file shows its "Send request" lenses while the Command Palette is open.', doc: 'docs/http-files.md' },
            run: async ctx => {
                // the Solution Explorer's rows: the extension is active before the .http file opens (as in the chain)
                await ctx.tree();
                await firstLensRound(ctx, ['first.http', 'second.http'], win => win.locator('.editor-group-container.active .codelens-decoration a', { hasText: 'Send request' }));
            },
            expect: recorded(['focus-moved', 'lenses-shown']),
        },
        {
            id: 'S-endpoints.4', title: "requests.http: HTTP language, a lens per request, highlighting, the status bar's environment dev", budget: 90,
            tour: { do: "Open TodoApi/Requests/requests.http.", expect: "The status bar says HTTP and the environment dev; each request has a \"Send request\" lens; GET, HostAddress and ### are coloured.", doc: 'docs/http-files.md' },
            run: async ctx => {
                const { win, app, ws, until, activeLenses, responseText, responseShows, envStatus, envStatusText, openFile, focusTab, goToLine, sendAt, paletteItems, cursorLine, header, pane, rows, row, generate, fileText, lineOf, appPort, closedPort, myApiHttp, received, last, quickItems, pickQuick, runCommand, waitForToast, clearToasts } = await scope(ctx);
                // the check's first part (REST Client's hint, S-http-no-solution here) had opened it
                await openFile('requests.http');
                const language = win.locator('#status\\.editor\\.mode');
                ctx.record('the-status-bar-s-language-is', await until(async () => (await language.innerText({ timeout: 1000 }).catch(() => '')).trim() === 'HTTP'), await language.innerText().catch(() => ''));
                ctx.record('a-send-request-lens-above-the', await until(async () => await activeLenses().count() > 0), String(await activeLenses().count()));
                const spans = () => win.locator('.editor-group-container.active .monaco-editor .view-lines .view-line > span > span')
                    .evaluateAll(all => all.map(span => ({ text: span.textContent.trim(), plain: /\bmtk1\b/.test(span.className) })));
                for (const word of ['GET', 'HostAddress', '###']) {
                    ctx.record('is-highlighted', await until(async () => (await spans()).some(span => span.text === word && !span.plain)), JSON.stringify((await spans()).filter(span => span.text === word)));
                }
                ctx.record('the-status-bar-shows-the-first', await until(async () => /\bdev$/.test(await envStatusText())), await envStatusText());
            },
            expect: recorded(['the-status-bar-s-language-is', 'a-send-request-lens-above-the', 'is-highlighted', 'the-status-bar-shows-the-first']),
        },
        {
            id: 'S-endpoints.5', title: "Send request: the GET with file, $shared, environment and .user variables; the response tab beside it", budget: 90,
            tour: { do: "Click **Send request** above the first request.", expect: "The server gets GET /echo?n=7 with dev's Tag, $shared's Shared and the .user file's UserOnly; the response tab \"Response requests.http\" shows the status, a header, the indented body and what was sent.", doc: 'docs/http-files.md' },
            run: async ctx => {
                const { win, app, ws, until, activeLenses, responseText, responseShows, envStatus, envStatusText, openFile, focusTab, goToLine, sendAt, paletteItems, cursorLine, header, pane, rows, row, generate, fileText, lineOf, appPort, closedPort, myApiHttp, received, last, quickItems, pickQuick, runCommand, waitForToast, clearToasts } = await scope(ctx);
                await activeLenses().nth(0).click();
                ctx.record('the-server-got-get-echo-n', await until(() => received.some(r => r.method === 'GET' && r.url === '/echo?n=7')), JSON.stringify(received.map(r => r.url)));
                const get = last('/echo');
                ctx.record('the-environment-s-value-dev-over', get?.headers['x-env'] === 'dev-tag', JSON.stringify(get?.headers));
                ctx.record('shared-fills-what-dev-has-not', get?.headers['x-shared'] === 'shared-value', JSON.stringify(get?.headers));
                ctx.record('the-user-file-wins-over-http', get?.headers['x-user'] === 'from-user', JSON.stringify(get?.headers));
                ctx.record('the-response-tab-beside-shows-status', await until(async () => {
                    const text = await responseText();
                    return text.includes('HTTP/1.1 200 OK') && text.includes('X-Served-By: test-server') && text.includes('"token": "tok-123"');
                }), await responseText());
                ctx.record('the-first-lines-say-what-was', /# GET http:\/\/127\.0\.0\.1:\d+\/echo\?n=7/.test(await responseText()) && /# \d+ ms, \d+ bytes/.test(await responseText()), await responseText());
                ctx.record('the-response-tab-is-named-after', await win.locator('.tab', { hasText: 'Response requests.http' }).count() > 0);
                ctx.record('the-response-tab-has-no-lenses', await activeLenses().count() >= 0 && await win.locator('.editor-group-container').filter({ has: win.locator('.tab.active', { hasText: 'Response requests.http' }) }).locator('.codelens-decoration').count() === 0);
            },
            expect: recorded(['the-server-got-get-echo-n', 'the-environment-s-value-dev-over', 'shared-fills-what-dev-has-not', 'the-user-file-wins-over-http', 'the-response-tab-beside-shows-status', 'the-first-lines-say-what-was', 'the-response-tab-is-named-after', 'the-response-tab-has-no-lenses']),
        },
        {
            id: 'S-endpoints.6', title: "Send request: the POST with a body and request variables of the GET", budget: 90,
            tour: { do: "Click **Send request** above the POST.", expect: "The body has the file variable; X-Token is the GET's response token (JSONPath), X-First-Accept the GET's Accept header.", doc: 'docs/http-files.md' },
            run: async ctx => {
                const { win, app, ws, until, activeLenses, responseText, responseShows, envStatus, envStatusText, openFile, focusTab, goToLine, sendAt, paletteItems, cursorLine, header, pane, rows, row, generate, fileText, lineOf, appPort, closedPort, myApiHttp, received, last, quickItems, pickQuick, runCommand, waitForToast, clearToasts } = await scope(ctx);
                await focusTab('requests.http');
                await until(async () => await activeLenses().count() > 1);
                await activeLenses().nth(1).click();
                ctx.record('the-server-got-post-todos-with', await until(() => received.some(r => r.method === 'POST' && r.url === '/todos')), JSON.stringify(received.map(r => r.url)));
                const post = last('/todos');
                ctx.record('the-body-has-the-file-variable', post?.body === '{"title": "echo"}', post?.body);
                ctx.record('x-token-is-the-token-from', post?.headers['x-token'] === 'tok-123', JSON.stringify(post?.headers));
                ctx.record('x-first-accept-is-a-header', post?.headers['x-first-accept'] === 'application/json', JSON.stringify(post?.headers));
                ctx.record('the-response-tab-shows-the-post', await responseShows('# POST '), await responseText());
            },
            expect: recorded(['the-server-got-post-todos-with', 'the-body-has-the-file-variable', 'x-token-is-the-token-from', 'x-first-accept-is-a-header', 'the-response-tab-shows-the-post']),
        },
        {
            id: 'S-endpoints.7', title: "HTTP: Send Request at the cursor: every dynamic variable, a user secret, XPath and header request variables", budget: 150,
            tour: { do: "Put the cursor on the requests to /headers, /xml and /dynamic and run **HTTP: Send Request** for each.", expect: "The /dynamic request carries $guid, $timestamp, $datetime, $localDatetime, $processEnv, $dotenv, a response header, XPath values and the user secret Api:Key.", doc: 'docs/http-files.md' },
            run: async ctx => {
                const { win, app, ws, until, activeLenses, responseText, responseShows, envStatus, envStatusText, openFile, focusTab, goToLine, sendAt, paletteItems, cursorLine, header, pane, rows, row, generate, fileText, lineOf, appPort, closedPort, myApiHttp, received, last, quickItems, pickQuick, runCommand, waitForToast, clearToasts } = await scope(ctx);
                await sendAt('headers');
                ctx.record('the-named-request-session-was-sent', await until(() => !!last('/headers')));
                await responseShows('X-Session: s-42');
                await sendAt('xml');
                ctx.record('the-named-request-xml-was-sent', await until(() => !!last('/xml')));
                ctx.record('an-xml-body-is-shown-as', await responseShows('<root><item id="7">seven</item></root>'), await responseText());
                await sendAt('dynamic');
                const sent = await until(() => !!last('/dynamic'));
                const errors = await waitForToast(win, /request was not sent/, 1);
                ctx.record('the-server-got-the-request-with', sent, errors ? await errors.innerText() : JSON.stringify(received.map(r => r.url)));
                const h = last('/dynamic')?.headers ?? {};
                const now = Date.now() / 1000;
                ctx.record('guid', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(h['x-guid'] ?? ''), h['x-guid']);
                ctx.record('timestamp-is-now', Math.abs(Number(h['x-timestamp']) - now) < 120, h['x-timestamp']);
                ctx.record('timestamp-1-d-is-a-day', Math.abs(Number(h['x-timestamp']) - Number(h['x-yesterday']) - 86400) < 2, `${h['x-timestamp']} ${h['x-yesterday']}`);
                ctx.record('datetime-iso8601-net-s-round-trip', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{7}\+00:00$/.test(h['x-iso'] ?? '') && Math.abs(Date.parse(h['x-iso']) / 1000 - now) < 120, h['x-iso']);
                ctx.record('datetime-rfc1123', /^[A-Z][a-z]{2}, \d\d [A-Z][a-z]{2} \d{4} \d\d:\d\d:\d\d GMT$/.test(h['x-rfc'] ?? ''), h['x-rfc']);
                const inAYear = new Date(); inAYear.setUTCFullYear(inAYear.getUTCFullYear() + 1);
                const dmy = d => `${String(d.getUTCDate()).padStart(2, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${d.getUTCFullYear()}`;
                ctx.record('datetime-dd-mm-yyyy-1-y', h['x-custom'] === dmy(inAYear), h['x-custom']);
                const hm = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
                ctx.record('localdatetime-hh-mm-is-the-local', [hm(new Date()), hm(new Date(Date.now() - 60000)), hm(new Date(Date.now() - 120000))].includes(h['x-local']), h['x-local']);
                ctx.record('processenv-reads-vs-code-s-environment', h['x-process'] === 'from-process', h['x-process']);
                ctx.record('dotenv-reads-the-env-of-the', h['x-dotenv'] === 'from-dotenv', h['x-dotenv']);
                ctx.record('a-response-header-by-name-in', h['x-session'] === 's-42', h['x-session']);
                ctx.record('an-xpath-into-an-xml-response', h['x-xml'] === 'seven' && h['x-xml-attr'] === '7', `${h['x-xml']} ${h['x-xml-attr']}`);
                ctx.record('an-aspnetusersecrets-value-the-user-secret', h['x-secret'] === 'secret-42', h['x-secret']);
            },
            expect: recorded(['the-named-request-session-was-sent', 'the-named-request-xml-was-sent', 'an-xml-body-is-shown-as', 'the-server-got-the-request-with', 'guid', 'timestamp-is-now', 'timestamp-1-d-is-a-day', 'datetime-iso8601-net-s-round-trip', 'datetime-rfc1123', 'datetime-dd-mm-yyyy-1-y', 'localdatetime-hh-mm-is-the-local', 'processenv-reads-vs-code-s-environment', 'dotenv-reads-the-env-of-the', 'a-response-header-by-name-in', 'an-xpath-into-an-xml-response', 'an-aspnetusersecrets-value-the-user-secret']),
        },
        {
            id: 'S-endpoints.8', title: "The response views: text, binary, gzip, a redirect followed, an empty 204", budget: 120,
            tour: { do: "Send the requests to /text, /png, /gzip, /redirect and /empty.", expect: "Text as it came, a binary body as its size and type, gzip unpacked and indented, the redirect followed, 204 with 0 bytes.", doc: 'docs/http-files.md' },
            run: async ctx => {
                const { win, app, ws, until, activeLenses, responseText, responseShows, envStatus, envStatusText, openFile, focusTab, goToLine, sendAt, paletteItems, cursorLine, header, pane, rows, row, generate, fileText, lineOf, appPort, closedPort, myApiHttp, received, last, quickItems, pickQuick, runCommand, waitForToast, clearToasts } = await scope(ctx);
                await sendAt('text');
                ctx.record('a-text-body-as-it-came', await responseShows('plain words'), await responseText());
                await sendAt('png');
                ctx.record('a-binary-body-as-its-size', await responseShows('(8 bytes of image/png)'), await responseText());
                await sendAt('gzip');
                ctx.record('a-gzip-body-unpacked-and-its', await responseShows('"packed": "unpacked"'), await responseText());
                await sendAt('redirect');
                ctx.record('a-redirect-followed', await responseShows('landed after the redirect') && !!last('/final'), await responseText());
                await sendAt('empty');
                ctx.record('an-empty-204', await responseShows('HTTP/1.1 204 No Content') && /# DELETE /.test(await responseText()) && /# \d+ ms, 0 bytes/.test(await responseText()), await responseText());
            },
            expect: recorded(['a-text-body-as-it-came', 'a-binary-body-as-its-size', 'a-gzip-body-unpacked-and-its', 'a-redirect-followed', 'an-empty-204']),
        },
        {
            id: 'S-endpoints.9', title: "Errors: an undefined variable, a request variable not sent yet, an unsupported secret provider; an unreachable host", budget: 120,
            tour: { do: "Send the request with {{undefinedThing}}, the one that uses notyet's response, the one with the AzureKeyVault secret, and the one to a closed port.", expect: "The first three say why and send nothing; the unreachable host's reason (ECONNREFUSED) is in the response tab.", doc: 'docs/http-files.md' },
            run: async ctx => {
                const { win, app, ws, until, activeLenses, responseText, responseShows, envStatus, envStatusText, openFile, focusTab, goToLine, sendAt, paletteItems, cursorLine, header, pane, rows, row, generate, fileText, lineOf, appPort, closedPort, myApiHttp, received, last, quickItems, pickQuick, runCommand, waitForToast, clearToasts } = await scope(ctx);
                await clearToasts(win);
                const before = received.length;
                await sendAt('{{undefinedThing');
                let toast = await waitForToast(win, /The request was not sent: The variable undefinedThing is not defined/, 10);
                ctx.record('an-undefined-variable-the-message-names', !!toast, JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
                await clearToasts(win);
                await sendAt('chain');
                toast = await waitForToast(win, /Send the request notyet first: \{\{notyet\.response\.body\.\*\}\} uses its response/, 10);
                ctx.record('a-request-variable-of-a-request', !!toast, JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
                await clearToasts(win);
                await sendAt('vault');
                toast = await waitForToast(win, /Secrets from AzureKeyVault are not supported yet/, 10);
                ctx.record('an-azurekeyvault-secret-not-supported-yet', !!toast && /http-client\.env\.json\.user/.test(await toast.innerText()), JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
                await clearToasts(win);
                ctx.record('none-of-them-was-sent', received.length === before, JSON.stringify(received.slice(before).map(r => r.url)));
                await sendAt('nobody-home');
                ctx.record('an-unreachable-host-the-response-tab', await responseShows(`# GET http://127.0.0.1:${closedPort}/nobody-home`) && await responseShows('No response: connect ECONNREFUSED'), await responseText());
            },
            expect: recorded(['an-undefined-variable-the-message-names', 'a-request-variable-of-a-request', 'an-azurekeyvault-secret-not-supported-yet', 'none-of-them-was-sent', 'an-unreachable-host-the-response-tab']),
        },
        {
            id: 'S-endpoints.10', title: "Cancelling a request: the progress notification's Cancel", budget: 90,
            tour: { do: "Send the request to /hang and click **Cancel** on its notification.", expect: "The notification names the request; Cancel ends it and no response shows.", doc: 'docs/http-files.md' },
            run: async ctx => {
                const { win, app, ws, until, activeLenses, responseText, responseShows, envStatus, envStatusText, openFile, focusTab, goToLine, sendAt, paletteItems, cursorLine, header, pane, rows, row, generate, fileText, lineOf, appPort, closedPort, myApiHttp, received, last, quickItems, pickQuick, runCommand, waitForToast, clearToasts } = await scope(ctx);
                await sendAt('hang');
                const progress = await waitForToast(win, /Sending GET http:\/\/127\.0\.0\.1:\d+\/hang/, 15);
                ctx.record('a-progress-notification-names-the-request', !!progress);
                ctx.record('the-server-has-the-request', await until(() => !!last('/hang')));
                await progress?.getByRole('button', { name: 'Cancel' }).click();
                ctx.record('cancel-ends-it', await until(async () => !await waitForToast(win, /Sending GET/, 1), 10));
                await win.waitForTimeout(1000); // deliberate: a cancelled request may show NO response; one would come within this
                ctx.record('and-shows-no-response-for-it', !(await responseText()).includes('/hang'), await responseText());
            },
            expect: recorded(['a-progress-notification-names-the-request', 'the-server-has-the-request', 'cancel-ends-it', 'and-shows-no-response-for-it']),
        },
        {
            id: 'S-endpoints.11', title: "The environment picker: both files' environments and No environment; a .rest file sent with the chosen one", budget: 150,
            tour: { do: "Click the environment in the status bar, pick **No environment**, send; pick **mine**; open other.rest and send it.", expect: "dev (current), other, mine, No environment; without one only $shared is there; other.rest is HTTP with its lens and is sent with mine's values into its own response tab.", doc: 'docs/http-files.md' },
            run: async ctx => {
                const { win, app, ws, until, activeLenses, responseText, responseShows, envStatus, envStatusText, openFile, focusTab, goToLine, sendAt, paletteItems, cursorLine, header, pane, rows, row, generate, fileText, lineOf, appPort, closedPort, myApiHttp, received, last, quickItems, pickQuick, runCommand, waitForToast, clearToasts } = await scope(ctx);
                await focusTab('requests.http');
                await envStatus.click();
                const items = await quickItems(win);
                ctx.record('the-environments-of-both-files-the', JSON.stringify(items) === JSON.stringify(['dev current', 'other', 'mine', 'No environment']), JSON.stringify(items));
                await pickQuick(win, /^No environment/);
                ctx.record('the-status-bar-says-no-environment', await until(async () => /No environment$/.test(await envStatusText())), await envStatusText());
                await focusTab('requests.http');
                await goToLine(lineOf('{{path}}'));
                await runCommand(win, 'HTTP: Send Request');
                const toast = await waitForToast(win, /The variable UserOnly is not defined/, 10);
                ctx.record('without-an-environment-only-shared-is', !!toast, JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
                await clearToasts(win);
                await focusTab('requests.http');
                await runCommand(win, 'HTTP: Select Environment');
                await pickQuick(win, /^mine\b/);
                ctx.record('the-status-bar-shows-mine-an', await until(async () => /\bmine$/.test(await envStatusText())), await envStatusText());
                await openFile('other.rest');
                ctx.record('a-rest-file-is-http-too', await until(async () => (await win.locator('#status\\.editor\\.mode').innerText({ timeout: 1000 }).catch(() => '')).trim() === 'HTTP'));
                ctx.record('with-its-lens', await until(async () => await activeLenses().count() === 1));
                await activeLenses().first().click();
                ctx.record('it-is-sent-with-the-chosen', await until(() => last('/rest-file')?.headers['x-env'] === 'mine-tag'), JSON.stringify(last('/rest-file')?.headers));
                ctx.record('its-response-tab-is-its-own', await until(async () => await win.locator('.tab', { hasText: 'Response other.rest' }).count() > 0));
                await focusTab('other.rest');
                await runCommand(win, 'HTTP: Select Environment');
                await pickQuick(win, /^dev\b/);
                await clearToasts(win);
            },
            expect: recorded(['the-environments-of-both-files-the', 'the-status-bar-says-no-environment', 'without-an-environment-only-shared-is', 'the-status-bar-shows-mine-an', 'a-rest-file-is-http-too', 'with-its-lens', 'it-is-sent-with-the-chosen', 'its-response-tab-is-its-own']),
        },
        {
            id: 'S-endpoints.12', title: "The Problems panel names only the undefined variable", budget: 60,
            tour: { do: "Open the Problems panel.", expect: "One problem: undefinedThing is not defined in the .http file.", doc: 'docs/http-files.md' },
            run: async ctx => {
                const { win, app, ws, until, activeLenses, responseText, responseShows, envStatus, envStatusText, openFile, focusTab, goToLine, sendAt, paletteItems, cursorLine, header, pane, rows, row, generate, fileText, lineOf, appPort, closedPort, myApiHttp, received, last, quickItems, pickQuick, runCommand, waitForToast, clearToasts } = await scope(ctx);
                await focusTab('requests.http');
                await win.keyboard.press('Control+Shift+m');
                const problems = win.locator('.markers-panel');
                ctx.record('the-problems-panel-names-undefinedthing', await until(async () => (await problems.innerText({ timeout: 1000 }).catch(() => '')).includes('undefinedThing')), await problems.innerText().catch(() => ''));
                const text = await problems.innerText().catch(() => '');
                ctx.record('and-no-other-variable-environment-user', (text.match(/is not defined in the \.http file/g) ?? []).length === 1, text);
                await win.keyboard.press('Control+j');
            },
            expect: recorded(['the-problems-panel-names-undefinedthing', 'and-no-other-variable-environment-user']),
        },
        {
            id: 'S-endpoints.13', title: "HTTP: Send Request and Select Environment are not offered in the response tab or a C# file", budget: 90,
            tour: { do: "Focus the response tab, then Program.cs, and type HTTP: in the Command Palette.", expect: "Neither command is offered; nothing is sent; no environment in the status bar for C#.", doc: 'docs/http-files.md' },
            run: async ctx => {
                const { win, app, ws, until, activeLenses, responseText, responseShows, envStatus, envStatusText, openFile, focusTab, goToLine, sendAt, paletteItems, cursorLine, header, pane, rows, row, generate, fileText, lineOf, appPort, closedPort, myApiHttp, received, last, quickItems, pickQuick, runCommand, waitForToast, clearToasts } = await scope(ctx);
                await clearToasts(win);
                const before = received.length;
                // the response tab: an http document (its colours), but not a .http file; Send Request there sent the response's text as a request
                await win.locator('.tab', { hasText: 'Response requests.http' }).first().click();
                await win.waitForTimeout(500); // deliberate: lets the response tab take the focus before the palette opens (input)
                const offered = await paletteItems('HTTP: ');
                ctx.record('the-response-tab-the-command-palette', !offered.some(item => /HTTP: (Send Request|Select Environment)/.test(item)), JSON.stringify(offered));
                ctx.record('nothing-sent-no-response-of-a', received.length === before && await win.locator('.tab', { hasText: 'Response Response' }).count() === 0, JSON.stringify(received.slice(before).map(r => r.url)));
                await openFile('Program.cs');
                ctx.record('the-environment-is-not-in-the', await until(async () => !await envStatus.isVisible().catch(() => false), 5));
                const inCSharp = await paletteItems('HTTP: ');
                ctx.record('a-c-file-the-command-palette', !inCSharp.some(item => /HTTP: (Send Request|Select Environment)/.test(item)), JSON.stringify(inCSharp));
            },
            expect: recorded(['the-response-tab-the-command-palette', 'nothing-sent-no-response-of-a', 'the-environment-is-not-in-the', 'a-c-file-the-command-palette']),
        },
        {
            id: 'S-endpoints.14', title: "Endpoints Explorer: Focus on Endpoints Explorer View; the endpoints of every web project; a click opens the code", budget: 120,
            tour: { do: "Run **Endpoints Explorer: Focus on Endpoints Explorer View** and click /todos/{id:int} GET.", expect: "Hooks, My.Api and TodoApi in name order with every endpoint kind (MapGroup chains, controllers, AcceptVerbs, ~/, no [NonAction], no class library); the click opens Program.cs at line 10.", doc: 'docs/http-files.md#endpoints-explorer' },
            run: async ctx => {
                const { win, app, ws, until, activeLenses, responseText, responseShows, envStatus, envStatusText, openFile, focusTab, goToLine, sendAt, paletteItems, cursorLine, header, pane, rows, row, generate, fileText, lineOf, appPort, closedPort, myApiHttp, received, last, quickItems, pickQuick, runCommand, waitForToast, clearToasts } = await scope(ctx);
                await runCommand(win, 'Endpoints Explorer: Focus on Endpoints Explorer View');
                ctx.record('focus-on-endpoints-explorer-view-opens', await until(async () => await header.getAttribute('aria-expanded', { timeout: 1000 }).catch(() => '') === 'true'));
                // The list renders the rows it has room for: the Solution Explorer collapsed and the panel closed give it the side bar's height
                const solutionHeader = win.locator('.pane-header', { hasText: /^\s*Solution Explorer/i }).first();
                if (await solutionHeader.getAttribute('aria-expanded') === 'true') await solutionHeader.click();
                if (await win.locator('.part.panel').isVisible().catch(() => false)) await win.keyboard.press('Control+j');
                const expected = ['TodoApi', '/ GET', '/todos/ GET', '/todos/{id:int} GET', '/todos/ POST', '/todos/{id:int} DELETE', '/api/settings/{name} PUT',
                    '/api/WeatherForecast GET', '/api/WeatherForecast/{city} GET', '/api/WeatherForecast POST', '/health GET', '/api/WeatherForecast/Ping GET',
                    'My.Api', '/api/v1/items/{id:guid} PATCH', '/orders/{id:int} PUT', '/admin/users/{name} GET', '/Shop/Search GET', '/Shop/Search POST', '/carts/{id} DELETE', '/Shop/Ping HEAD',
                    'Hooks', '/hooks POST'];
                ctx.record('the-endpoints-of-every-web-project', await until(async () => { const found = await rows(); return expected.every(r => found.includes(r)); }, 30), JSON.stringify(await rows()));
                const found = await rows();
                ctx.record('a-nonaction-is-not-an-endpoint', !found.some(r => /Helper|^Lib$|\/lib /.test(r)), JSON.stringify(found));
                ctx.record('the-web-projects-in-name-order', JSON.stringify(found.filter(r => !r.startsWith('/'))) === JSON.stringify(['Hooks', 'My.Api', 'TodoApi']), JSON.stringify(found));
                await row('/todos/{id:int} GET').click();
                ctx.record('a-click-opens-the-code-at', await until(async () => await win.locator('.tab.active', { hasText: 'Program.cs' }).count() > 0 && await cursorLine() === 10), `${await cursorLine()}`);
            },
            expect: recorded(['focus-on-endpoints-explorer-view-opens', 'the-endpoints-of-every-web-project', 'a-nonaction-is-not-an-endpoint', 'the-web-projects-in-name-order', 'a-click-opens-the-code-at']),
        },
        {
            id: 'S-endpoints.15', title: "Generate Request: a new TodoApi.http, then into it open, then open and edited", budget: 150,
            tour: { do: "**Generate Request** on /todos/ POST, /todos/{id:int} GET, /api/WeatherForecast/{city} GET, then type a note in TodoApi.http and generate /todos/ GET.", expect: "TodoApi.http starts with the host from launchSettings.json; route parameters become variables (@id=0, @city=string); with unsaved edits the request goes into the editor, not the file.", doc: 'docs/http-files.md#endpoints-explorer' },
            run: async ctx => {
                const { win, app, ws, until, activeLenses, responseText, responseShows, envStatus, envStatusText, openFile, focusTab, goToLine, sendAt, paletteItems, cursorLine, header, pane, rows, row, generate, fileText, lineOf, appPort, closedPort, myApiHttp, received, last, quickItems, pickQuick, runCommand, waitForToast, clearToasts } = await scope(ctx);
                await generate('/todos/ POST');
                ctx.record('todoapi-http-is-created', await until(() => fileText('TodoApi/TodoApi.http').includes('###')));
                let text = fileText('TodoApi/TodoApi.http');
                ctx.record('it-starts-with-the-host-variable', text.startsWith(`@TodoApi_HostAddress = http://localhost:${appPort}\n`), text);
                ctx.record('and-has-the-request-with-a', text.includes('POST {{TodoApi_HostAddress}}/todos/\nContent-Type: application/json\nAccept: application/json\n\n{\n  //Todo\n}\n\n###'), text);
                ctx.record('todoapi-http-is-open', await until(async () => await win.locator('.tab.active', { hasText: 'TodoApi.http' }).count() > 0));
                // TodoApi.http open and saved: the request goes into the file and the cursor onto it
                await generate('/todos/{id:int} GET');
                ctx.record('a-route-parameter-with-a-number', await until(() => fileText('TodoApi/TodoApi.http').includes('@id=0\nGET {{TodoApi_HostAddress}}/todos/{{id}}\nAccept: application/json\n\n###')), fileText('TodoApi/TodoApi.http'));
                const getLine = fileText('TodoApi/TodoApi.http').split('\n').indexOf('GET {{TodoApi_HostAddress}}/todos/{{id}}') + 1;
                ctx.record('the-cursor-is-on-the-new', await until(async () => await cursorLine() === getLine, 5), `${await cursorLine()} (expected ${getLine})`);
                ctx.record('the-editor-shows-the-file-s', await until(async () => (await win.locator('.editor-group-container.active .view-lines').innerText({ timeout: 1000 })).replace(/\u00a0/g, ' ').includes('/todos/{{id}}'), 5));
                await generate('/api/WeatherForecast/{city} GET');
                ctx.record('a-route-parameter-without-constraint-city', await until(() => fileText('TodoApi/TodoApi.http').includes('@city=string\nGET {{TodoApi_HostAddress}}/api/WeatherForecast/{{city}}')), fileText('TodoApi/TodoApi.http'));
                // edited and not saved: the request goes into the editor, the unsaved text stays
                await win.locator('.tab.active', { hasText: 'TodoApi.http' }).waitFor({ timeout: 10000 });
                await win.locator('.editor-group-container.active .view-lines').click();
                await win.keyboard.press('Control+Home');
                await win.keyboard.type('# my note\n');
                const onDisk = fileText('TodoApi/TodoApi.http');
                await generate('/todos/ GET');
                await win.waitForTimeout(1000); // deliberate: the edited file on disk must NOT be written; a write would come within this
                ctx.record('an-edited-todoapi-http-the-file', fileText('TodoApi/TodoApi.http') === onDisk);
                await win.locator('.tab.active', { hasText: 'TodoApi.http' }).waitFor({ timeout: 10000 });
                await win.keyboard.press('Control+s');
                ctx.record('the-editor-has-both-the-note', await until(() => { text = fileText('TodoApi/TodoApi.http'); return text.startsWith('# my note\n@TodoApi_HostAddress') && text.trimEnd().endsWith('GET {{TodoApi_HostAddress}}/todos/\nAccept: application/json\n\n###'); }), fileText('TodoApi/TodoApi.http'));
            },
            expect: recorded(['todoapi-http-is-created', 'it-starts-with-the-host-variable', 'and-has-the-request-with-a', 'todoapi-http-is-open', 'a-route-parameter-with-a-number', 'the-cursor-is-on-the-new', 'the-editor-shows-the-file-s', 'a-route-parameter-without-constraint-city', 'an-edited-todoapi-http-the-file', 'the-editor-has-both-the-note']),
        },
        {
            id: 'S-endpoints.16', title: "Generate Request into the existing My.Api.http (dotted name), and with the + of Hooks' row (host from an environment)", budget: 90,
            tour: { do: "**Generate Request** on /api/v1/items/{id:guid} PATCH; then the **+** of /hooks POST.", expect: "The request goes after My.Api.http's own, with its @My.Api_HostAddress; Hooks.http has no host line (an environment defines Hooks_HostAddress).", doc: 'docs/http-files.md#endpoints-explorer' },
            run: async ctx => {
                const { win, app, ws, until, activeLenses, responseText, responseShows, envStatus, envStatusText, openFile, focusTab, goToLine, sendAt, paletteItems, cursorLine, header, pane, rows, row, generate, fileText, lineOf, appPort, closedPort, myApiHttp, received, last, quickItems, pickQuick, runCommand, waitForToast, clearToasts } = await scope(ctx);
                await generate('/api/v1/items/{id:guid} PATCH');
                const text = await until(() => fileText('My.Api/My.Api.http').includes('PATCH')) ? fileText('My.Api/My.Api.http') : fileText('My.Api/My.Api.http');
                ctx.record('the-request-goes-after-the-existing', text.startsWith(myApiHttp.trimEnd()), text);
                ctx.record('with-the-host-variable-the-file', !/My_Api/.test(text) && (text.match(/^@My\.Api_HostAddress/gm) ?? []).length === 1 && text.includes('PATCH {{My.Api_HostAddress}}/api/v1/items/{{id}}'), text);
                ctx.record('a-guid-parameter-is-a-string', text.includes('@id=string\nPATCH') && text.includes('Content-Type: application/json\nAccept: application/json\n\n{\n  //Todo\n}'), text);
                await row('/hooks POST').hover();
                await row('/hooks POST').locator('.action-label.codicon-add').click();
                // wait for the content, not the file: it exists (empty) a moment before its text is written
                ctx.record('the-of-the-row-creates-hooks', await until(() => fileText('Hooks/Hooks.http').includes('/hooks')));
                const hooks = fileText('Hooks/Hooks.http');
                ctx.record('without-a-host-line-an-environment', hooks.startsWith('POST {{Hooks_HostAddress}}/hooks\n'), hooks);
            },
            expect: recorded(['the-request-goes-after-the-existing', 'with-the-host-variable-the-file', 'a-guid-parameter-is-a-string', 'the-of-the-row-creates-hooks', 'without-a-host-line-an-environment']),
        },
        {
            id: 'S-endpoints.17', title: "Endpoints Explorer follows a changed .cs file; the refresh button", budget: 90,
            tour: { do: "Add a MapDelete to Hooks/Program.cs; click **Refresh**.", expect: "/hooks/{id} DELETE shows; after Refresh the list is there again.", doc: 'docs/http-files.md#endpoints-explorer' },
            run: async ctx => {
                const { win, app, ws, until, activeLenses, responseText, responseShows, envStatus, envStatusText, openFile, focusTab, goToLine, sendAt, paletteItems, cursorLine, header, pane, rows, row, generate, fileText, lineOf, appPort, closedPort, myApiHttp, received, last, quickItems, pickQuick, runCommand, waitForToast, clearToasts } = await scope(ctx);
                appendFileSync(join(ws.folder, 'Hooks/Program.cs'), 'app.MapDelete("/hooks/{id}", (string id) => Results.NoContent());\n');
                ctx.record('a-new-endpoint-in-a-changed', await until(async () => (await rows()).includes('/hooks/{id} DELETE'), 15), JSON.stringify(await rows()));
                await header.hover();
                await pane.locator('.pane-header .action-label[aria-label="Refresh"]').click();
                ctx.record('after-refresh-the-list-is-there', await until(async () => (await rows()).includes('/hooks/{id} DELETE') && (await rows()).includes('/todos/ POST'), 15), JSON.stringify(await rows()));
            },
            expect: recorded(['a-new-endpoint-in-a-changed', 'after-refresh-the-list-is-there']),
        },
        {
            id: 'S-endpoints.18', title: "The generated requests against the running TodoApi (dotnet run)", budget: 300,
            tour: { do: "Run TodoApi and send the generated GET requests from TodoApi.http.", expect: "The todos (200), the app's 404 for @id=0, and the controller's answer for {{city}}.", doc: 'docs/http-files.md#endpoints-explorer' },
            run: async ctx => {
                const { win, app, ws, until, activeLenses, responseText, responseShows, envStatus, envStatusText, openFile, focusTab, goToLine, sendAt, paletteItems, cursorLine, header, pane, rows, row, generate, fileText, lineOf, appPort, closedPort, myApiHttp, received, last, quickItems, pickQuick, runCommand, waitForToast, clearToasts } = await scope(ctx);
                // with the side tour's HOME, no display and no browser (homeEnv); stopped at the end of the step
                dotnetApp = spawn('dotnet', ['run'], { cwd: join(ws.folder, 'TodoApi'), env: homeEnv(ctx), detached: process.platform !== 'win32' });
                try {
                let log = '';
                dotnetApp.stdout.on('data', d => { log += d; });
                dotnetApp.stderr.on('data', d => { log += d; });
                const up = await until(async () => fetch(`http://localhost:${appPort}/`).then(r => r.ok, () => false), 120);
                ctx.record('todoapi-runs-on-the-port-of', up, log.slice(-2000));
                const lines = fileText('TodoApi/TodoApi.http').split('\n');
                const sendLine = async (requestLine, expected) => {
                    await focusTab('TodoApi.http');
                    await goToLine(lines.indexOf(requestLine) + 1);
                    await runCommand(win, 'HTTP: Send Request');
                    return responseShows(expected, 20);
                };
                ctx.record('get-todos-200-with-the-todos', await sendLine('GET {{TodoApi_HostAddress}}/todos/', '"title": "Walk the dog"') && (await responseText()).includes('HTTP/1.1 200 OK'), await responseText());
                ctx.record('get-todos-id-with-id-0', await sendLine('GET {{TodoApi_HostAddress}}/todos/{{id}}', 'HTTP/1.1 404 Not Found'), await responseText());
                ctx.record('get-api-weatherforecast-city-the-controller', await sendLine('GET {{TodoApi_HostAddress}}/api/WeatherForecast/{{city}}', 'Sunny in string'), await responseText());
                } finally { stopApp(); }
            },
            expect: recorded(['todoapi-runs-on-the-port-of', 'get-todos-200-with-the-todos', 'get-todos-id-with-id-0', 'get-api-weatherforecast-city-the-controller']),
        },
        {
            id: 'S-endpoints.19', title: "The chosen environment is kept for the workspace across Developer: Reload Window", budget: 150,
            tour: { do: "Pick **other**, run **Developer: Reload Window**, open other.rest and send it.", expect: "The status bar still shows other and the request carries other's Tag.", doc: 'docs/http-files.md' },
            run: async ctx => {
                const { win, app, ws, until, activeLenses, responseText, responseShows, envStatus, envStatusText, openFile, focusTab, goToLine, sendAt, paletteItems, cursorLine, header, pane, rows, row, generate, fileText, lineOf, appPort, closedPort, myApiHttp, received, last, quickItems, pickQuick, runCommand, waitForToast, clearToasts } = await scope(ctx);
                await focusTab('requests.http');
                await runCommand(win, 'HTTP: Select Environment');
                await pickQuick(win, /^other\b/);
                ctx.record('the-status-bar-shows-other', await until(async () => /\bother$/.test(await envStatusText())), await envStatusText());
                await runCommand(win, 'Developer: Reload Window');
                await win.waitForTimeout(3000); // deliberate: lets the reload start; waitForLoadState below would return at once on the old page
                // the helpers hold `win`: VS Code reloads the same page
                ctx.record('reload-window-keeps-the-page', app.windows().some(page => page.mainFrame() === win.mainFrame()), String(app.windows().length));
                await win.waitForLoadState('domcontentloaded');
                await win.locator('.part.editor').waitFor({ timeout: 60000 });
                await openFile('other.rest');
                ctx.record('after-reload-window-the-status-bar', await until(async () => /\bother$/.test(await envStatusText()), 30), await envStatusText());
                await activeLenses().first().click();
                ctx.record('and-a-request-is-sent-with', await until(() => last('/rest-file')?.headers['x-env'] === 'other-tag'), JSON.stringify(last('/rest-file')?.headers));
            },
            expect: recorded(['the-status-bar-shows-other', 'reload-window-keeps-the-page', 'after-reload-window-the-status-bar', 'and-a-request-is-sent-with']),
        },
        {
            id: 'S-endpoints.20', title: 'Clean-up: TodoApi and the test server stopped', budget: 60,
            tour: { do: 'Stop TodoApi and the local server.', expect: 'Nothing listens on their ports any more.' },
            run: async () => { stopApp(); server?.close(); server = undefined; },
            expect: [{ id: 'S-endpoints.20/stopped', check: async () => ({ ok: server === undefined && dotnetApp === undefined }) }],
        },
    ],
};

/** Stops `dotnet run` of TodoApi (its process tree) */
function stopApp() {
    if (!dotnetApp) return;
    try { process.platform === 'win32' ? execFileSync('taskkill', ['/pid', String(dotnetApp.pid), '/T', '/F']) : process.kill(-dotnetApp.pid, 'SIGTERM'); } catch { /* gone */ }
    dotnetApp = undefined;
}
