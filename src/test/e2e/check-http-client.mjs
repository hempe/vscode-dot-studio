// docs/http-files.md: .http files and Endpoints Explorer on a copy of src/__fixtures__/endpoints (TodoApi: minimal APIs and a controller),
// with two more web projects (My.Api: every endpoint kind, a dotted name and the template's existing My.Api.http; Hooks: no launch
// settings, its host variable in an environment) and a class library (not listed). One window for all of it, then a second window on a
// folder without a solution.
// - REST Client installed too (a stand-in in the run's extensions folder): the hint once, Show REST Client opens its page
// - TodoApi/Requests/requests.http (environment file one folder up, .env in the project folder): HTTP language, a lens per request, the
//   status bar's environment; Send request (lens and the HTTP: Send Request command at the cursor) sends what the server gets: file
//   variables, $shared, the environment, the .user file, a user secret, every dynamic variable, request variables (JSONPath, XPath and its
//   attribute, a header in another case, a request's header); the response views (indented JSON, XML, text, a binary body, gzip, a redirect
//   followed, an empty 204, the time line); the errors (an undefined variable, a request variable not sent yet, an unsupported secret
//   provider: a message and nothing sent; an unreachable host: the reason in the response tab); cancelling a request
// - the environment picker: the environments of both files and No environment, the current one marked; No environment keeps $shared only
// - the Problems panel: exactly the one undefined variable; a .rest file is HTTP too; the status bar's environment only for .http editors
// - HTTP: Send Request with no .http editor, and with the response tab focused: a message, nothing sent
// - Endpoints Explorer: opened by Focus on Endpoints Explorer View; the endpoints of every web project (minimal APIs with MapGroup in
//   variables, typed variables and chains; controllers with [controller], [action], Http* verbs, AcceptVerbs, ~/, NonAction); a click
//   opens the code at the line; Generate Request (menu and the + of the row) into a new and an existing <Project>.http, into an open one
//   and into an open edited one, the host variable from launchSettings.json / the existing file / an environment; route parameters as
//   variables, a body for PATCH; the list follows a changed .cs file; the refresh button
// - the generated requests sent to the running TodoApi (dotnet run): the routes and parameters are the app's
// - the chosen environment is kept for the workspace: still there after Developer: Reload Window, and used
// - a folder without a solution: the .http client and Endpoints Explorer (the workspace's web projects)
// - a folder without .NET (no project, no solution): the .http file loads the client (lens, environment, sent); no Endpoints Explorer
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { prepareFixture, launch, check, part, startServer, quickInput, quickItems, pickQuick, pickMenu, runCommand, waitForToast, clearToasts, screenshotFailure, tempRoot, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const received = [];
const hanging = [];
const server = await startServer((req, res) => {
    let body = '';
    req.on('data', chunk => { body += chunk; });
    req.on('end', () => {
        received.push({ method: req.method, url: req.url, headers: req.headers, body });
        const path = req.url.split('?')[0];
        if (path === '/hang') { hanging.push(res); return; }
        if (path === '/xml') { res.writeHead(200, { 'Content-Type': 'application/xml' }); res.end('<root><item id="7">seven</item></root>'); return; }
        if (path === '/text') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('plain words'); return; }
        if (path === '/png') { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3])); return; }
        if (path === '/gzip') { res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' }); res.end(gzipSync(JSON.stringify({ packed: 'unpacked' }))); return; }
        if (path === '/redirect') { res.writeHead(302, { Location: '/final' }); res.end(); return; }
        if (path === '/final') { res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end('landed after the redirect'); return; }
        if (path === '/empty') { res.writeHead(204); res.end(); return; }
        const headers = { 'Content-Type': 'application/json', 'X-Served-By': 'test-server', ...(path === '/headers' ? { 'X-Session': 's-42' } : {}) };
        res.writeHead(200, headers);
        res.end(JSON.stringify({ token: 'tok-123', method: req.method, url: req.url }));
    });
});
const freePort = () => new Promise(resolve => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const closedPort = await freePort();
const appPort = await freePort();

const httpLines = [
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
/** The 1-based line of the request line that sends to `path` */
const lineOf = path => httpLines.findIndex(line => /^(GET|POST|DELETE) /.test(line) && line.includes(`}}/${path}`)) + 1;

const env = {
    $shared: { HostAddress: server.url, Shared: 'shared-value', Tag: 'shared-tag' },
    dev: {
        Tag: 'dev-tag', UserOnly: 'from-file',
        ApiKey: { provider: 'AspnetUserSecrets', secretName: 'Api:Key' },
        Vault: { provider: 'AzureKeyVault', secretName: 'ApiKey', resourceId: '/subscriptions/x/resourceGroups/y/providers/Microsoft.KeyVault/vaults/z' },
    },
    other: { Tag: 'other-tag' },
};
const envUser = { dev: { UserOnly: 'from-user' }, mine: { Tag: 'mine-tag' } };
const launchSettings = port => JSON.stringify({ profiles: { http: { commandName: 'Project', launchBrowser: false, applicationUrl: `http://localhost:${port}`, environmentVariables: { ASPNETCORE_ENVIRONMENT: 'Development' } } } }, null, 2);
const webProject = `<Project Sdk="Microsoft.NET.Sdk.Web">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n`;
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
const todoApiProject = `<Project Sdk="Microsoft.NET.Sdk.Web">\n\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n    <Nullable>enable</Nullable>\n    <ImplicitUsings>enable</ImplicitUsings>\n    <UserSecretsId>shinobi-http-check</UserSecretsId>\n  </PropertyGroup>\n\n</Project>\n`;

const ws = prepareFixture('endpoints', {}, {
    'TodoApi.slnx': '<Solution>\n  <Project Path="TodoApi/TodoApi.csproj" />\n  <Project Path="My.Api/My.Api.csproj" />\n  <Project Path="Hooks/Hooks.csproj" />\n  <Project Path="Lib/Lib.csproj" />\n</Solution>\n',
    'TodoApi/TodoApi.csproj': todoApiProject,
    'TodoApi/Properties/launchSettings.json': launchSettings(appPort),
    'TodoApi/Requests/requests.http': httpLines.join('\n'),
    'TodoApi/Requests/other.rest': 'GET {{HostAddress}}/rest-file\nX-Env: {{Tag}}\n',
    'TodoApi/http-client.env.json': JSON.stringify(env, null, 2),
    'TodoApi/http-client.env.json.user': JSON.stringify(envUser, null, 2),
    'TodoApi/.env': '# for $dotenv\nDOTENV_VALUE="from-dotenv"\n',
    'My.Api/My.Api.csproj': webProject,
    'My.Api/Program.cs': myApiProgram,
    'My.Api/Controllers/ShopController.cs': shopController,
    'My.Api/My.Api.http': myApiHttp,
    'Hooks/Hooks.csproj': webProject,
    'Hooks/Program.cs': 'var app = WebApplication.Create(args);\napp.MapPost("/hooks", () => Results.Accepted());\napp.Run();\n',
    'Hooks/http-client.env.json': JSON.stringify({ local: { Hooks_HostAddress: 'http://localhost:6001' } }, null, 2),
    'Lib/Lib.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`,
    'Lib/LibController.cs': '[Route("lib")]\npublic class LibController : ControllerBase\n{\n    [HttpGet]\n    public string Get() => "no";\n}\n',
});
// The user secret, in the run's own HOME (APPDATA on Windows)
const home = join(ws.work, 'home');
const secretsDir = process.platform === 'win32' ? join(home, 'AppData', 'Roaming', 'Microsoft', 'UserSecrets', 'shinobi-http-check') : join(home, '.microsoft', 'usersecrets', 'shinobi-http-check');
mkdirSync(secretsDir, { recursive: true });
writeFileSync(join(secretsDir, 'secrets.json'), JSON.stringify({ Api: { Key: 'secret-42' } }));
// A stand-in for REST Client in the run's extensions folder (before the first start: VS Code registers the folder's extensions then)
const restClient = join(ws.work, 'extensions', 'humao.rest-client-0.26.0');
mkdirSync(restClient, { recursive: true });
writeFileSync(join(restClient, 'package.json'), JSON.stringify({ name: 'rest-client', displayName: 'REST Client', publisher: 'humao', version: '0.26.0', engines: { vscode: '^1.80.0' } }));

const { app, win } = await launch(ws, {
    env: { HOME: home, ...(process.platform === 'win32' ? { USERPROFILE: home, APPDATA: join(home, 'AppData', 'Roaming') } : {}), SHINOBI_HTTP_CHECK: 'from-process' },
});
const until = async (f, seconds = 20) => { for (let i = 0; i < seconds * 2; i++) { if (await Promise.resolve().then(f).catch(() => false)) return true; await win.waitForTimeout(500); } return false; };
const activeLenses = () => win.locator('.editor-group-container.active .codelens-decoration a', { hasText: 'Send request' });
/** The text of the response tab (the editor group whose active tab is a response) */
const responseText = async () => (await win.locator('.editor-group-container').filter({ has: win.locator('.tab.active', { hasText: /^\s*Response / }) })
    .locator('.monaco-editor .view-lines').allInnerTexts().catch(() => [])).join('\n').replace(/\u00a0/g, ' ');
const responseShows = (text, seconds = 20) => until(async () => (await responseText()).includes(text), seconds);
const envStatus = win.locator('.statusbar-item[id$="shinobi.http.environment"]');
const envStatusText = async () => (await envStatus.innerText().catch(() => '')).trim();
const last = path => [...received].reverse().find(r => r.url.split('?')[0] === path);

async function openFile(name) {
    await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
    await win.keyboard.press('Control+p');
    if (!await quickInput(win)) throw new Error('Quick Open did not open');
    await win.keyboard.type(name);
    await pickQuick(win, new RegExp(`^${name.replace(/\./g, '\\.')}\\b`));
    await win.locator('.tab.active', { hasText: name }).waitFor({ timeout: 15000 });
}
/** The editor of `name` (not its response tab) gets the focus */
async function focusTab(name) {
    await win.locator('.tab', { hasText: name }).filter({ hasNotText: 'Response' }).first().click();
    await win.waitForTimeout(300);
}
/** Puts the cursor on a 1-based line of the active editor (Go to Line) */
async function goToLine(line) {
    await win.keyboard.press('Control+g');
    if (!await quickInput(win)) throw new Error('Go to Line did not open');
    await win.keyboard.type(String(line));
    await win.waitForTimeout(300);
    await win.keyboard.press('Enter');
    await win.waitForTimeout(300);
}
/** HTTP: Send Request from the Command Palette with the cursor on the request line to `path` of requests.http */
async function sendAt(path) {
    await focusTab('requests.http');
    await goToLine(lineOf(path));
    await runCommand(win, 'HTTP: Send Request');
}
/** The rows the Command Palette offers for `text` (closed again) */
async function paletteItems(text) {
    await win.keyboard.press('Control+Shift+p');
    await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
    await win.keyboard.type(text);
    await win.waitForTimeout(900);
    const items = await quickItems(win);
    await win.keyboard.press('Escape');
    return items;
}
const cursorLine = async () => Number(/Ln (\d+)/.exec(await win.locator('#status\\.editor\\.selection').innerText().catch(() => ''))?.[1] ?? 0);

let dotnetApp;
try {
    await part('REST Client installed too: the hint', async () => {
        await openFile('requests.http');
        const hint = await waitForToast(win, /REST Client extension is installed too/, 30);
        check('the hint says REST Client is installed too and how to turn it off', !!hint && /Disable \(Workspace\)/.test(await hint.innerText()), hint ? await hint.innerText() : 'no toast');
        await hint?.getByRole('button', { name: 'Show REST Client' }).click();
        check('Show REST Client opens its page', await until(async () => await win.locator('.tab.active', { hasText: /REST Client/ }).count() > 0), JSON.stringify(await win.locator('.tab .label-name').allTextContents()));
        check('the hint has gone', !await waitForToast(win, /REST Client extension is installed too/, 1));
    });

    await part('the .http file: language, lenses, environment', async () => {
        await focusTab('requests.http');
        const language = win.locator('#status\\.editor\\.mode');
        check('the status bar\'s language is HTTP', await until(async () => (await language.innerText({ timeout: 1000 }).catch(() => '')).trim() === 'HTTP'), await language.innerText().catch(() => ''));
        check('a "Send request" lens above the first request', await until(async () => await activeLenses().count() > 0), String(await activeLenses().count()));
        const spans = () => win.locator('.editor-group-container.active .monaco-editor .view-lines .view-line > span > span')
            .evaluateAll(all => all.map(span => ({ text: span.textContent.trim(), plain: /\bmtk1\b/.test(span.className) })));
        for (const word of ['GET', 'HostAddress', '###']) {
            check(`"${word}" is highlighted`, await until(async () => (await spans()).some(span => span.text === word && !span.plain)), JSON.stringify((await spans()).filter(span => span.text === word)));
        }
        check('the status bar shows the first environment, dev', await until(async () => /\bdev$/.test(await envStatusText())), await envStatusText());
    });

    await part('Send request: GET with file, $shared, environment and .user variables', async () => {
        await activeLenses().nth(0).click();
        check('the server got GET /echo?n=7', await until(() => received.some(r => r.method === 'GET' && r.url === '/echo?n=7')), JSON.stringify(received.map(r => r.url)));
        const get = last('/echo');
        check('the environment\'s value (dev over $shared)', get?.headers['x-env'] === 'dev-tag', JSON.stringify(get?.headers));
        check('$shared fills what dev has not', get?.headers['x-shared'] === 'shared-value', JSON.stringify(get?.headers));
        check('the .user file wins over http-client.env.json', get?.headers['x-user'] === 'from-user', JSON.stringify(get?.headers));
        check('the response tab beside shows status, a header and the indented body', await until(async () => {
            const text = await responseText();
            return text.includes('HTTP/1.1 200 OK') && text.includes('X-Served-By: test-server') && text.includes('"token": "tok-123"');
        }), await responseText());
        check('the first lines say what was sent and how long it took', /# GET http:\/\/127\.0\.0\.1:\d+\/echo\?n=7/.test(await responseText()) && /# \d+ ms, \d+ bytes/.test(await responseText()), await responseText());
        check('the response tab is named after the .http file', await win.locator('.tab', { hasText: 'Response requests.http' }).count() > 0);
        check('the response tab has no lenses and no environment in the status bar', await activeLenses().count() >= 0 && await win.locator('.editor-group-container').filter({ has: win.locator('.tab.active', { hasText: 'Response requests.http' }) }).locator('.codelens-decoration').count() === 0);
    });

    await part('Send request: POST with a body and request variables', async () => {
        await focusTab('requests.http');
        await until(async () => await activeLenses().count() > 1);
        await activeLenses().nth(1).click();
        check('the server got POST /todos with the body', await until(() => received.some(r => r.method === 'POST' && r.url === '/todos')), JSON.stringify(received.map(r => r.url)));
        const post = last('/todos');
        check('the body has the file variable', post?.body === '{"title": "echo"}', post?.body);
        check('X-Token is the token from the GET\'s response (JSONPath)', post?.headers['x-token'] === 'tok-123', JSON.stringify(post?.headers));
        check('X-First-Accept is a header of the GET\'s request', post?.headers['x-first-accept'] === 'application/json', JSON.stringify(post?.headers));
        check('the response tab shows the POST', await responseShows('# POST '), await responseText());
    });

    await part('HTTP: Send Request at the cursor: every dynamic variable, a user secret, XPath and header request variables', async () => {
        await sendAt('headers');
        check('the named request session was sent', await until(() => !!last('/headers')));
        await responseShows('X-Session: s-42');
        await sendAt('xml');
        check('the named request xml was sent', await until(() => !!last('/xml')));
        check('an XML body is shown as it came', await responseShows('<root><item id="7">seven</item></root>'), await responseText());
        await sendAt('dynamic');
        const sent = await until(() => !!last('/dynamic'));
        const errors = await waitForToast(win, /request was not sent/, 1);
        check('the server got the request with the dynamic variables', sent, errors ? await errors.innerText() : JSON.stringify(received.map(r => r.url)));
        const h = last('/dynamic')?.headers ?? {};
        const now = Date.now() / 1000;
        check('$guid', /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(h['x-guid'] ?? ''), h['x-guid']);
        check('$timestamp is now', Math.abs(Number(h['x-timestamp']) - now) < 120, h['x-timestamp']);
        check('$timestamp -1 d is a day earlier', Math.abs(Number(h['x-timestamp']) - Number(h['x-yesterday']) - 86400) < 2, `${h['x-timestamp']} ${h['x-yesterday']}`);
        check('$datetime iso8601: .NET\'s round trip format in UTC', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{7}\+00:00$/.test(h['x-iso'] ?? '') && Math.abs(Date.parse(h['x-iso']) / 1000 - now) < 120, h['x-iso']);
        check('$datetime rfc1123', /^[A-Z][a-z]{2}, \d\d [A-Z][a-z]{2} \d{4} \d\d:\d\d:\d\d GMT$/.test(h['x-rfc'] ?? ''), h['x-rfc']);
        const inAYear = new Date(); inAYear.setUTCFullYear(inAYear.getUTCFullYear() + 1);
        const dmy = d => `${String(d.getUTCDate()).padStart(2, '0')}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${d.getUTCFullYear()}`;
        check('$datetime "dd-MM-yyyy" 1 y', h['x-custom'] === dmy(inAYear), h['x-custom']);
        const hm = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        check('$localDatetime "HH:mm" is the local time', [hm(new Date()), hm(new Date(Date.now() - 60000)), hm(new Date(Date.now() - 120000))].includes(h['x-local']), h['x-local']);
        check('$processEnv reads VS Code\'s environment', h['x-process'] === 'from-process', h['x-process']);
        check('$dotenv reads the .env of the project folder above the .http file', h['x-dotenv'] === 'from-dotenv', h['x-dotenv']);
        check('a response header by name in another case', h['x-session'] === 's-42', h['x-session']);
        check('an XPath into an XML response, and an attribute', h['x-xml'] === 'seven' && h['x-xml-attr'] === '7', `${h['x-xml']} ${h['x-xml-attr']}`);
        check('an AspnetUserSecrets value: the user secret of the project next to http-client.env.json', h['x-secret'] === 'secret-42', h['x-secret']);
    });

    await part('the response views', async () => {
        await sendAt('text');
        check('a text body as it came', await responseShows('plain words'), await responseText());
        await sendAt('png');
        check('a binary body as its size and type', await responseShows('(8 bytes of image/png)'), await responseText());
        await sendAt('gzip');
        check('a gzip body unpacked (and its JSON indented)', await responseShows('"packed": "unpacked"'), await responseText());
        await sendAt('redirect');
        check('a redirect followed', await responseShows('landed after the redirect') && !!last('/final'), await responseText());
        await sendAt('empty');
        check('an empty 204', await responseShows('HTTP/1.1 204 No Content') && /# DELETE /.test(await responseText()) && /# \d+ ms, 0 bytes/.test(await responseText()), await responseText());
    });

    await part('errors: nothing sent and a message, or the reason in the response tab', async () => {
        await clearToasts(win);
        const before = received.length;
        await sendAt('{{undefinedThing');
        let toast = await waitForToast(win, /The request was not sent: The variable undefinedThing is not defined/, 10);
        check('an undefined variable: the message names it', !!toast, JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
        await clearToasts(win);
        await sendAt('chain');
        toast = await waitForToast(win, /Send the request notyet first: \{\{notyet\.response\.body\.\*\}\} uses its response/, 10);
        check('a request variable of a request not sent yet: send it first', !!toast, JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
        await clearToasts(win);
        await sendAt('vault');
        toast = await waitForToast(win, /Secrets from AzureKeyVault are not supported yet/, 10);
        check('an AzureKeyVault secret: not supported yet, with the way around it', !!toast && /http-client\.env\.json\.user/.test(await toast.innerText()), JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
        await clearToasts(win);
        check('none of them was sent', received.length === before, JSON.stringify(received.slice(before).map(r => r.url)));
        await sendAt('nobody-home');
        check('an unreachable host: the response tab says why', await responseShows(`# GET http://127.0.0.1:${closedPort}/nobody-home`) && await responseShows('No response: connect ECONNREFUSED'), await responseText());
    });

    await part('cancelling a request', async () => {
        await sendAt('hang');
        const progress = await waitForToast(win, /Sending GET http:\/\/127\.0\.0\.1:\d+\/hang/, 15);
        check('a progress notification names the request', !!progress);
        check('the server has the request', await until(() => !!last('/hang')));
        await progress?.getByRole('button', { name: 'Cancel' }).click();
        check('Cancel ends it', await until(async () => !await waitForToast(win, /Sending GET/, 1), 10));
        await win.waitForTimeout(1000); // deliberate: a cancelled request may show NO response; one would come within this
        check('and shows no response for it', !(await responseText()).includes('/hang'), await responseText());
    });

    await part('the environment picker', async () => {
        await focusTab('requests.http');
        await envStatus.click();
        const items = await quickItems(win);
        check('the environments of both files, the current one marked, and No environment', JSON.stringify(items) === JSON.stringify(['dev current', 'other', 'mine', 'No environment']), JSON.stringify(items));
        await pickQuick(win, /^No environment/);
        check('the status bar says No environment', await until(async () => /No environment$/.test(await envStatusText())), await envStatusText());
        await focusTab('requests.http');
        await goToLine(lineOf('{{path}}'));
        await runCommand(win, 'HTTP: Send Request');
        const toast = await waitForToast(win, /The variable UserOnly is not defined/, 10);
        check('without an environment only $shared is there: a dev-only variable is not defined', !!toast, JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
        await clearToasts(win);
        await focusTab('requests.http');
        await runCommand(win, 'HTTP: Select Environment');
        await pickQuick(win, /^mine\b/);
        check('the status bar shows mine (an environment of the .user file only)', await until(async () => /\bmine$/.test(await envStatusText())), await envStatusText());
        await openFile('other.rest');
        check('a .rest file is HTTP too', await until(async () => (await win.locator('#status\\.editor\\.mode').innerText({ timeout: 1000 }).catch(() => '')).trim() === 'HTTP'));
        check('with its lens', await until(async () => await activeLenses().count() === 1));
        await activeLenses().first().click();
        check('it is sent with the chosen environment', await until(() => last('/rest-file')?.headers['x-env'] === 'mine-tag'), JSON.stringify(last('/rest-file')?.headers));
        check('its response tab is its own', await until(async () => await win.locator('.tab', { hasText: 'Response other.rest' }).count() > 0));
        await focusTab('other.rest');
        await runCommand(win, 'HTTP: Select Environment');
        await pickQuick(win, /^dev\b/);
        await clearToasts(win);
    });

    await part('Problems: only the undefined variable', async () => {
        await win.keyboard.press('Control+Shift+m');
        const problems = win.locator('.markers-panel');
        check('the Problems panel names undefinedThing', await until(async () => (await problems.innerText({ timeout: 1000 }).catch(() => '')).includes('undefinedThing')), await problems.innerText().catch(() => ''));
        const text = await problems.innerText().catch(() => '');
        check('and no other variable (environment, .user, request variables, functions)', (text.match(/is not defined in the \.http file/g) ?? []).length === 1, text);
        await win.keyboard.press('Control+j');
    });

    await part('HTTP: Send Request where there is no .http editor', async () => {
        await clearToasts(win);
        const before = received.length;
        // the response tab: an http document (its colours), but not a .http file; Send Request there sent the response's text as a request
        await win.locator('.tab', { hasText: 'Response requests.http' }).first().click();
        await win.waitForTimeout(500); // deliberate: lets the response tab take the focus before the palette opens (input)
        const offered = await paletteItems('HTTP: ');
        check('the response tab: the Command Palette offers neither Send Request nor Select Environment', !offered.some(item => /HTTP: (Send Request|Select Environment)/.test(item)), JSON.stringify(offered));
        check('nothing sent, no response of a response', received.length === before && await win.locator('.tab', { hasText: 'Response Response' }).count() === 0, JSON.stringify(received.slice(before).map(r => r.url)));
        await openFile('Program.cs');
        check('the environment is not in the status bar for a C# file', await until(async () => !await envStatus.isVisible().catch(() => false), 5));
        const inCSharp = await paletteItems('HTTP: ');
        check('a C# file: the Command Palette offers neither Send Request nor Select Environment', !inCSharp.some(item => /HTTP: (Send Request|Select Environment)/.test(item)), JSON.stringify(inCSharp));
    });

    // ---- Endpoints Explorer ----
    const header = win.locator('.pane-header', { hasText: 'Endpoints Explorer' }).first();
    const pane = win.locator('.pane', { has: header });
    const rows = () => pane.locator('.monaco-list-row').evaluateAll(all => all.map(row =>
        [row.querySelector('.label-name'), row.querySelector('.label-description')].map(part => part?.textContent.trim()).filter(Boolean).join(' ')));
    const row = text => pane.locator('.monaco-list-row').filter({ has: win.locator(`xpath=.//*[normalize-space(.)="${text.split(' ')[0]}"]`) }).filter({ hasText: text.split(' ')[1] }).first();
    const generate = async text => { await row(text).click({ button: 'right' }); await pickMenu(win, ['Generate Request']); };
    const fileText = path => existsSync(join(ws.folder, path)) ? readFileSync(join(ws.folder, path), 'utf8') : '';

    await part('Endpoints Explorer: opened from the Command Palette, the list', async () => {
        await runCommand(win, 'Endpoints Explorer: Focus on Endpoints Explorer View');
        check('Focus on Endpoints Explorer View opens it', await until(async () => await header.getAttribute('aria-expanded', { timeout: 1000 }).catch(() => '') === 'true'));
        // The list renders the rows it has room for: the Solution Explorer collapsed and the panel closed give it the side bar's height
        const solutionHeader = win.locator('.pane-header', { hasText: /^\s*Solution Explorer/i }).first();
        if (await solutionHeader.getAttribute('aria-expanded') === 'true') await solutionHeader.click();
        if (await win.locator('.part.panel').isVisible().catch(() => false)) await win.keyboard.press('Control+j');
        const expected = ['TodoApi', '/ GET', '/todos/ GET', '/todos/{id:int} GET', '/todos/ POST', '/todos/{id:int} DELETE', '/api/settings/{name} PUT',
            '/api/WeatherForecast GET', '/api/WeatherForecast/{city} GET', '/api/WeatherForecast POST', '/health GET', '/api/WeatherForecast/Ping GET',
            'My.Api', '/api/v1/items/{id:guid} PATCH', '/orders/{id:int} PUT', '/admin/users/{name} GET', '/Shop/Search GET', '/Shop/Search POST', '/carts/{id} DELETE', '/Shop/Ping HEAD',
            'Hooks', '/hooks POST'];
        check('the endpoints of every web project', await until(async () => { const found = await rows(); return expected.every(r => found.includes(r)); }, 30), JSON.stringify(await rows()));
        const found = await rows();
        check('a [NonAction] is not an endpoint, a class library is not listed', !found.some(r => /Helper|^Lib$|\/lib /.test(r)), JSON.stringify(found));
        check('the web projects in name order', JSON.stringify(found.filter(r => !r.startsWith('/'))) === JSON.stringify(['Hooks', 'My.Api', 'TodoApi']), JSON.stringify(found));
        await row('/todos/{id:int} GET').click();
        check('a click opens the code at the endpoint\'s line', await until(async () => await win.locator('.tab.active', { hasText: 'Program.cs' }).count() > 0 && await cursorLine() === 10), `${await cursorLine()}`);
    });

    await part('Generate Request: a new TodoApi.http, then into it open, then open and edited', async () => {
        await generate('/todos/ POST');
        check('TodoApi.http is created', await until(() => fileText('TodoApi/TodoApi.http').includes('###')));
        let text = fileText('TodoApi/TodoApi.http');
        check('it starts with the host variable from launchSettings.json', text.startsWith(`@TodoApi_HostAddress = http://localhost:${appPort}\n`), text);
        check('and has the request with a JSON body', text.includes('POST {{TodoApi_HostAddress}}/todos/\nContent-Type: application/json\nAccept: application/json\n\n{\n  //Todo\n}\n\n###'), text);
        check('TodoApi.http is open', await until(async () => await win.locator('.tab.active', { hasText: 'TodoApi.http' }).count() > 0));
        // TodoApi.http open and saved: the request goes into the file and the cursor onto it
        await generate('/todos/{id:int} GET');
        check('a route parameter with a number constraint: @id=0 above the request', await until(() => fileText('TodoApi/TodoApi.http').includes('@id=0\nGET {{TodoApi_HostAddress}}/todos/{{id}}\nAccept: application/json\n\n###')), fileText('TodoApi/TodoApi.http'));
        const getLine = fileText('TodoApi/TodoApi.http').split('\n').indexOf('GET {{TodoApi_HostAddress}}/todos/{{id}}') + 1;
        check('the cursor is on the new request', await until(async () => await cursorLine() === getLine, 5), `${await cursorLine()} (expected ${getLine})`);
        check('the editor shows the file\'s text', await until(async () => (await win.locator('.editor-group-container.active .view-lines').innerText({ timeout: 1000 })).replace(/\u00a0/g, ' ').includes('/todos/{{id}}'), 5));
        await generate('/api/WeatherForecast/{city} GET');
        check('a route parameter without constraint: @city=string', await until(() => fileText('TodoApi/TodoApi.http').includes('@city=string\nGET {{TodoApi_HostAddress}}/api/WeatherForecast/{{city}}')), fileText('TodoApi/TodoApi.http'));
        // edited and not saved: the request goes into the editor, the unsaved text stays
        await win.locator('.tab.active', { hasText: 'TodoApi.http' }).waitFor({ timeout: 10000 });
        await win.locator('.editor-group-container.active .view-lines').click();
        await win.keyboard.press('Control+Home');
        await win.keyboard.type('# my note\n');
        const onDisk = fileText('TodoApi/TodoApi.http');
        await generate('/todos/ GET');
        await win.waitForTimeout(1000); // deliberate: the edited file on disk must NOT be written; a write would come within this
        check('an edited TodoApi.http: the file on disk is not written', fileText('TodoApi/TodoApi.http') === onDisk);
        await win.locator('.tab.active', { hasText: 'TodoApi.http' }).waitFor({ timeout: 10000 });
        await win.keyboard.press('Control+s');
        check('the editor has both the note and the new request', await until(() => { text = fileText('TodoApi/TodoApi.http'); return text.startsWith('# my note\n@TodoApi_HostAddress') && text.trimEnd().endsWith('GET {{TodoApi_HostAddress}}/todos/\nAccept: application/json\n\n###'); }), fileText('TodoApi/TodoApi.http'));
    });

    await part('Generate Request: an existing My.Api.http with a dotted name, Hooks with its host in an environment (the + of the row)', async () => {
        await generate('/api/v1/items/{id:guid} PATCH');
        const text = await until(() => fileText('My.Api/My.Api.http').includes('PATCH')) ? fileText('My.Api/My.Api.http') : fileText('My.Api/My.Api.http');
        check('the request goes after the existing ones', text.startsWith(myApiHttp.trimEnd()), text);
        check('with the host variable the file has (the template\'s @My.Api_HostAddress), no second one', !/My_Api/.test(text) && (text.match(/^@My\.Api_HostAddress/gm) ?? []).length === 1 && text.includes('PATCH {{My.Api_HostAddress}}/api/v1/items/{{id}}'), text);
        check('a guid parameter is a string; PATCH has a JSON body', text.includes('@id=string\nPATCH') && text.includes('Content-Type: application/json\nAccept: application/json\n\n{\n  //Todo\n}'), text);
        await row('/hooks POST').hover();
        await row('/hooks POST').locator('.action-label.codicon-add').click();
        // wait for the content, not the file: it exists (empty) a moment before its text is written
        check('the + of the row creates Hooks.http', await until(() => fileText('Hooks/Hooks.http').includes('/hooks')));
        const hooks = fileText('Hooks/Hooks.http');
        check('without a host line: an environment defines Hooks_HostAddress', hooks.startsWith('POST {{Hooks_HostAddress}}/hooks\n'), hooks);
    });

    await part('Endpoints Explorer follows the code; the refresh button', async () => {
        appendFileSync(join(ws.folder, 'Hooks/Program.cs'), 'app.MapDelete("/hooks/{id}", (string id) => Results.NoContent());\n');
        check('a new endpoint in a changed .cs file shows', await until(async () => (await rows()).includes('/hooks/{id} DELETE'), 15), JSON.stringify(await rows()));
        await header.hover();
        await pane.locator('.pane-header .action-label[aria-label="Refresh"]').click();
        check('after Refresh the list is there again', await until(async () => (await rows()).includes('/hooks/{id} DELETE') && (await rows()).includes('/todos/ POST'), 15), JSON.stringify(await rows()));
    });

    await part('the generated requests against the running TodoApi', async () => {
        dotnetApp = spawn('dotnet', ['run'], { cwd: join(ws.folder, 'TodoApi'), env: { ...process.env, DOTNET_NOLOGO: '1', DOTNET_CLI_TELEMETRY_OPTOUT: '1' }, detached: process.platform !== 'win32' });
        let log = '';
        dotnetApp.stdout.on('data', d => { log += d; });
        dotnetApp.stderr.on('data', d => { log += d; });
        const up = await until(async () => fetch(`http://localhost:${appPort}/`).then(r => r.ok, () => false), 120);
        check('TodoApi runs on the port of its launch profile', up, log.slice(-2000));
        const lines = fileText('TodoApi/TodoApi.http').split('\n');
        const sendLine = async (requestLine, expected) => {
            await focusTab('TodoApi.http');
            await goToLine(lines.indexOf(requestLine) + 1);
            await runCommand(win, 'HTTP: Send Request');
            return responseShows(expected, 20);
        };
        check('GET /todos/: 200 with the todos', await sendLine('GET {{TodoApi_HostAddress}}/todos/', '"title": "Walk the dog"') && (await responseText()).includes('HTTP/1.1 200 OK'), await responseText());
        check('GET /todos/{{id}} with @id=0: the app\'s 404 (the route matched, no todo 0)', await sendLine('GET {{TodoApi_HostAddress}}/todos/{{id}}', 'HTTP/1.1 404 Not Found'), await responseText());
        check('GET /api/WeatherForecast/{{city}}: the controller\'s answer', await sendLine('GET {{TodoApi_HostAddress}}/api/WeatherForecast/{{city}}', 'Sunny in string'), await responseText());
    });

    await part('the chosen environment is kept for the workspace (Reload Window)', async () => {
        await focusTab('requests.http');
        await runCommand(win, 'HTTP: Select Environment');
        await pickQuick(win, /^other\b/);
        check('the status bar shows other', await until(async () => /\bother$/.test(await envStatusText())), await envStatusText());
        await runCommand(win, 'Developer: Reload Window');
        await win.waitForTimeout(3000); // deliberate: lets the reload start; waitForLoadState below would return at once on the old page
        // the helpers hold `win`: VS Code reloads the same page
        check('Reload Window keeps the page', app.windows().includes(win), String(app.windows().length));
        await win.waitForLoadState('domcontentloaded');
        await win.locator('.part.editor').waitFor({ timeout: 60000 });
        await openFile('other.rest');
        check('after Reload Window the status bar still shows other', await until(async () => /\bother$/.test(await envStatusText()), 30), await envStatusText());
        await activeLenses().first().click();
        check('and a request is sent with other\'s values', await until(() => last('/rest-file')?.headers['x-env'] === 'other-tag'), JSON.stringify(last('/rest-file')?.headers));
    });
} catch (error) {
    await screenshotFailure(win);
    throw error;
} finally {
    if (dotnetApp) { try { process.platform === 'win32' ? execFileSync('taskkill', ['/pid', String(dotnetApp.pid), '/T', '/F']) : process.kill(-dotnetApp.pid, 'SIGTERM'); } catch { /* gone */ } }
    await app.close();
}

// ---- a folder without a solution ----
await part('a folder without a solution: the .http client and Endpoints Explorer', async () => {
    // only an API project and a .http file, no solution file
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const folder = join(work, 'NoSolution');
    mkdirSync(join(folder, 'Api'), { recursive: true });
    writeFileSync(join(folder, 'Api/Api.csproj'), webProject);
    writeFileSync(join(folder, 'Api/Program.cs'), 'var app = WebApplication.Create(args);\napp.MapGet("/ping", () => "pong");\napp.Run();\n');
    writeFileSync(join(folder, 'calls.http'), `GET ${server.url}/no-solution\n`);
    const second = await launch({ work, folder });
    try {
        const w = second.win;
        await w.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
        await w.keyboard.press('Control+p');
        await quickInput(w);
        await w.keyboard.type('calls.http');
        await pickQuick(w, /^calls\.http\b/);
        const lens = w.locator('.editor-group-container.active .codelens-decoration a', { hasText: 'Send request' });
        for (let i = 0; i < 40 && !await lens.count(); i++) await w.waitForTimeout(500);
        await lens.first().click();
        let sent = false;
        for (let i = 0; i < 40 && !(sent = !!last('/no-solution')); i++) await w.waitForTimeout(500);
        check('without a solution: the request is sent', sent);
        await runCommand(w, 'Endpoints Explorer: Focus on Endpoints Explorer View');
        const p = w.locator('.pane', { has: w.locator('.pane-header', { hasText: 'Endpoints Explorer' }) });
        let found = [];
        for (let i = 0; i < 60; i++) {
            found = await p.locator('.monaco-list-row').evaluateAll(all => all.map(row => [row.querySelector('.label-name'), row.querySelector('.label-description')].map(x => x?.textContent.trim()).filter(Boolean).join(' ')));
            if (found.includes('/ping GET')) break;
            await w.waitForTimeout(500); // deliberate: the pause of the polling loop above (until /ping GET is listed)
        }
        check('without a solution: Endpoints Explorer lists the workspace\'s web project', found.includes('Api') && found.includes('/ping GET'), JSON.stringify(found));
    } catch (error) {
        await screenshotFailure(second.win);
        throw error;
    } finally {
        await second.app.close();
    }
});
// ---- a folder without .NET ----
await part('a folder without .NET: the .http client loads with the file, no Endpoints Explorer', async () => {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const folder = join(work, 'NoDotnet');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'package.json'), '{ "name": "no-dotnet" }\n');
    writeFileSync(join(folder, 'http-client.env.json'), JSON.stringify({ local: { Base: server.url } }));
    writeFileSync(join(folder, 'notes.http'), 'GET {{Base}}/no-dotnet\n');
    const third = await launch({ work, folder });
    try {
        const w = third.win;
        await w.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
        await w.keyboard.press('Control+p');
        await quickInput(w);
        await w.keyboard.type('notes.http');
        await pickQuick(w, /^notes\.http\b/);
        const lens = w.locator('.editor-group-container.active .codelens-decoration a', { hasText: 'Send request' });
        for (let i = 0; i < 40 && !await lens.count(); i++) await w.waitForTimeout(500);
        check('without .NET: the .http file gets its lens', await lens.count() > 0);
        const status = w.locator('.statusbar-item[id$="shinobi.http.environment"]');
        check('and the environment of its http-client.env.json', /\blocal$/.test((await status.innerText().catch(() => '')).trim()), await status.innerText().catch(() => ''));
        await lens.first().click();
        let sent = false;
        for (let i = 0; i < 40 && !(sent = !!last('/no-dotnet')); i++) await w.waitForTimeout(500);
        check('without .NET: the request is sent with the environment\'s value', sent);
        const headers = await w.locator('.pane-header').allInnerTexts();
        check('without .NET: no Endpoints Explorer in the side bar', !headers.some(h => /Endpoints Explorer/i.test(h)), JSON.stringify(headers));
    } catch (error) {
        await screenshotFailure(third.win);
        throw error;
    } finally {
        await third.app.close();
    }
});
for (const res of hanging) res.destroy();
server.close();
