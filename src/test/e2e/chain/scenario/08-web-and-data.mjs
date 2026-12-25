// Chapter 8, Web and data, on Contoso with the C# extension and nuget.org: Publish (a folder, a container registry), the .resx editor,
// .http files with Endpoints Explorer, New Scaffolded Item, a gRPC reference from a URL (add, update, remove) and Entity Framework Core's
// forms (Add Migration, Update Database). Each image of capture.sh's chapter 8 scenes is the `capture` of the step that reaches its state
// (1.9 plan, section 4; CM3): publish.png (8.2), publish-container.png (8.3), resx-editor.png (8.4), http-files.png (8.5),
// scaffolding.png (8.7), grpc.gif (8.8), entity-framework-add-migration.png (8.11), entity-framework.gif (8.12),
// entity-framework-update-database.png (8.13); CM5: publish-azure.png and publish-azure-published.png (8.17, 8.18), scaffolding-list.png
// and scaffolding-api-endpoints.png (8.20, 8.21), openapi-add.png and openapi-connected-services.png (8.23, 8.24),
// service-reference-config.png (8.26), ef-reverse-engineer-connection/-objects/-options.png (8.28-8.30), dev-cert.gif (8.33). EF6's form (entity-framework-6-enable-migrations.png) is the side tour S-ef6 (its own folder).
//
// A HOME of its own (`ownHome`, runner/fixtures.mjs): the user's NuGet.Config is never read; dotnet-ef comes from the sample's tool manifest.
//
// Fixtures -> how they enter the chain: chapter 2's checkpoint (Contoso as the sample). Shop.Api for the .http file runs outside VS Code on
// port 5280 (its http profile, as capture.sh), started and stopped by the steps. The gRPC reference of 8.8 and the model change and
// migration of 8.10-8.13 are taken out again by a clean-up step, so the chapters after this one see the plain sample.
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { buildContoso, collapseAll, CONTOSO_OUTPUTS, doNotDisturb, expandUnder, frameWith, fresh, homeEnv, json, quickOpen, rowNames, rowsUnder, runIn } from '../steps-lib.mjs';

const SAMPLE = 'scripts/screenshots/sample';
const sampleFile = (ctx, path) => readFileSync(`${ctx.L.repo}/${SAMPLE}/${path}`, 'utf8');
const read = (ctx, path) => existsSync(ctx.at(path)) ? readFileSync(ctx.at(path), 'utf8') : '';
const body = frame => frame.locator('body').innerText({ timeout: 2000 }).then(t => t.replace(/\s+/g, ' '), () => '');

/** The files of a project folder (paths below it), without bin and obj */
function filesOf(root) {
    const out = [];
    const walk = rel => {
        for (const name of existsSync(join(root, rel)) ? readdirSync(join(root, rel)) : []) {
            const path = rel ? `${rel}/${name}` : name;
            if (statSync(join(root, path)).isDirectory()) { if (!['bin', 'obj'].includes(name)) walk(path); } else out.push(path);
        }
    };
    walk('');
    return out;
}
/** A project folder as in the sample again: changed files written back in place, added ones deleted (bin and obj stay) */
function projectAsSample(ctx, project) {
    const sample = join(ctx.L.repo, SAMPLE, project);
    for (const path of filesOf(sample)) if (read(ctx, `${project}/${path}`) !== readFileSync(join(sample, path), 'utf8')) writeFileSync(ctx.at(project, path), readFileSync(join(sample, path)));
    for (const path of filesOf(ctx.at(project))) if (!existsSync(join(sample, path))) rmSync(ctx.at(project, path), { force: true });
    for (const dir of ['Protos', 'OpenAPIs', 'Views', 'Connected Services']) if (existsSync(ctx.at(project, dir)) && !existsSync(join(sample, dir))) rmSync(ctx.at(project, dir), { recursive: true, force: true });
}
const projectIsSample = (ctx, project) => {
    const sample = join(ctx.L.repo, SAMPLE, project);
    const mine = filesOf(ctx.at(project));
    return json(mine.sort()) === json(filesOf(sample).sort()) && mine.every(path => read(ctx, `${project}/${path}`) === readFileSync(join(sample, path), 'utf8'));
};

/** The Publish tab of Shop.Web */
const publishForm = (ctx, seconds = 60) => frameWith(ctx, /Publish Shop\.Web/, seconds);
/** A form's dropdown (its id) set to an option */
async function pick(form, id, option) {
    await form.locator(`#${id}`).click();
    await form.getByRole('option', { name: option, exact: true }).click();
}

/** Shop.Api outside VS Code on its http profile's port (as capture.sh); never on the desktop */
const API_URL = 'http://localhost:5280';
let api;
function stopApi() {
    if (!api) return;
    try { process.kill(-api.pid); } catch { try { api.kill(); } catch { /* gone */ } }
    api = undefined;
}
process.once('exit', stopApi);
const fetchText = url => fetch(url, { signal: AbortSignal.timeout(3000) }).then(r => r.text(), () => undefined);
const responseGroup = ctx => ctx.win.locator('.editor-group-container').filter({ has: ctx.win.locator('.tab.active', { hasText: /^\s*Response / }) });
const responseText = async ctx => (await responseGroup(ctx).locator('.monaco-editor .view-lines').allInnerTexts().catch(() => [])).join('\n').replace(/\u00a0/g, ' ');
const endpointsHeader = ctx => ctx.win.locator('.pane-header', { hasText: 'Endpoints Explorer' }).first();
const endpointRows = ctx => ctx.win.locator('.pane', { has: endpointsHeader(ctx) }).locator('.monaco-list-row').evaluateAll(all => all.map(row =>
    [row.querySelector('.label-name'), row.querySelector('.label-description')].map(part => part?.textContent.trim()).filter(Boolean).join(' '))).catch(() => []);

/**
 * Publish to Azure App Service against a stand-in (as check-publish.mjs and capture.sh): Azure Resource Manager and the apps' Kudu on one
 * local server with invented subscriptions and apps, the Azure CLI's sign-in by a stand-in `az` first in VS Code's PATH, a stand-in
 * xdg-open for the site (the desktop's browser must not open). VS Code gets the addresses at its start (the chapter's launch), so the port
 * and the folder are fixed for the run; the server and `az` are made by the step that needs them.
 */
const AZURE_PORT = 41000 + (process.pid % 2000);
const AZURE_URL = `http://127.0.0.1:${AZURE_PORT}`;
const FAKE_BIN = join(tmpdir(), `shinobi-chain-fake-az-${process.pid}`);
const AZURE_ENV = {
    SHINOBI_AZURE_ARM_URL: `${AZURE_URL}/arm`, SHINOBI_AZURE_KUDU_URL: `${AZURE_URL}/kudu/{host}`,
    PATH: `${FAKE_BIN}${delimiter}${process.env.PATH}`, ...(process.platform === 'linux' ? { BROWSER: join(FAKE_BIN, 'xdg-open') } : {}),
};
const PROD = 'b3f6a1c2-4d5e-4f60-9a7b-1c2d3e4f5a6b';
const DEV = 'e7c1d2b3-8a9f-4e10-b2c3-d4e5f6a7b8c9';
const azureSite = (sub, group, name, kind) => ({
    id: `/subscriptions/${sub}/resourceGroups/${group}/providers/Microsoft.Web/sites/${name}`, name, kind, location: 'West Europe',
    properties: { resourceGroup: group, defaultHostName: `${name}.azurewebsites.net`, hostNameSslStates: [
        { name: `${name}.azurewebsites.net`, hostType: 'Standard' }, { name: `${name}.scm.azurewebsites.net`, hostType: 'Repository' }] },
});
const AZURE_SITES = {
    [PROD]: [azureSite(PROD, 'contoso-shop-rg', 'contoso-shop', 'app,linux'), azureSite(PROD, 'contoso-shop-rg', 'contoso-shop-staging', 'app,linux'),
        azureSite(PROD, 'contoso-shop-rg', 'contoso-shop-jobs', 'functionapp,linux'), azureSite(PROD, 'contoso-tools-rg', 'contoso-status', 'app,linux'),
        azureSite(PROD, 'contoso-legacy-rg', 'contoso-intranet', 'app')],
    [DEV]: [azureSite(DEV, 'contoso-dev-rg', 'contoso-shop-dev', 'app,linux')],
};
let azure;
/** The stand-in for Azure (ARM and Kudu) and the stand-in `az` (signed in as alex.morgan@contoso.com); { deployed } counts the zip deploys */
async function startAzure() {
    if (azure) return azure;
    mkdirSync(FAKE_BIN, { recursive: true });
    const token = `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify({ upn: 'alex.morgan@contoso.com' })).toString('base64url')}.sig`;
    const answer = JSON.stringify({ accessToken: token, subscription: PROD, tenant: 't', tokenType: 'Bearer' });
    if (process.platform === 'win32') writeFileSync(join(FAKE_BIN, 'az.cmd'), `@echo ${answer}\r\n`);
    else {
        writeFileSync(join(FAKE_BIN, 'az'), `#!/bin/sh\necho '${answer}'\n`, { mode: 0o755 });
        writeFileSync(join(FAKE_BIN, 'xdg-open'), `#!/bin/sh\necho "$@" >> '${join(FAKE_BIN, 'opened-urls.log')}'\n`, { mode: 0o755 });
    }
    const state = { deployed: 0, polls: 0 };
    const server = createServer((req, res) => {
        const url = new URL(req.url, 'http://x');
        const send = (status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
        if (url.pathname === '/arm/subscriptions') return send(200, { value: [
            { subscriptionId: PROD, displayName: 'Contoso Production', state: 'Enabled', tenantId: 't' },
            { subscriptionId: DEV, displayName: 'Contoso Sandbox', state: 'Enabled', tenantId: 't' }] });
        const list = /^\/arm\/subscriptions\/([^/]+)\/providers\/Microsoft\.Web\/sites$/.exec(url.pathname);
        if (list) return send(200, { value: AZURE_SITES[list[1]] ?? [] });
        const found = Object.values(AZURE_SITES).flat().find(site => url.pathname === `/arm${site.id}`);
        if (found) return send(200, found);
        const deploy = /^\/kudu\/([^/]+)\/api\/zipdeploy$/.exec(url.pathname);
        if (deploy && req.method === 'POST') {
            req.resume();
            req.on('end', () => { state.polls = 0; send(202, {}, { Location: `${AZURE_URL}/kudu/${deploy[1]}/api/deployments/latest` }); });
            return undefined;
        }
        if (/^\/kudu\/[^/]+\/api\/deployments\/latest$/.test(url.pathname)) {
            if (++state.polls < 3) return send(202, { complete: false, status: 1, progress: 'Extracting the zip' });
            state.deployed++;
            return send(200, { complete: true, status: 4, status_text: '' });
        }
        return send(404, { error: { code: 'NotFound', message: `no ${url.pathname}` } });
    });
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(AZURE_PORT, '127.0.0.1', resolve); });
    azure = { state, close: () => { server.close(); azure = undefined; } };
    return azure;
}
process.once('exit', () => { azure?.close(); rmSync(FAKE_BIN, { recursive: true, force: true }); });
const PROFILES = 'src/Shop.Web/Properties/PublishProfiles';

/** OpenAPI: the catalog of Shop.Api as a document, served on Shop.Api's port by the run (as capture.sh's stand-in) */
const CATALOG_OPENAPI = {
    openapi: '3.0.1',
    info: { title: 'Shop.Api | catalog', version: '1.0.0' },
    paths: {
        '/api/products': { get: { tags: ['Products'], operationId: 'GetProducts', responses: { 200: { description: 'OK', content: { 'application/json': { schema: { type: 'array', items: { $ref: '#/components/schemas/Product' } } } } } } } },
        '/api/prices/{product}': {
            get: {
                tags: ['Prices'], operationId: 'GetPrice',
                parameters: [
                    { name: 'product', in: 'path', required: true, schema: { type: 'string' } },
                    { name: 'quantity', in: 'query', schema: { type: 'integer', format: 'int32', default: 1 } },
                ],
                responses: { 200: { description: 'OK', content: { 'application/json': { schema: { $ref: '#/components/schemas/Quote' } } } } },
            },
        },
    },
    components: {
        schemas: {
            Product: { type: 'object', properties: { name: { type: 'string' }, price: { type: 'number', format: 'double' } } },
            Quote: { type: 'object', properties: { net: { type: 'number', format: 'double' }, discount: { type: 'number', format: 'double' }, total: { type: 'number', format: 'double' } } },
        },
    },
};
const CATALOG_URL = `${API_URL}/openapi/catalog.json`;
let openapi;
async function startOpenApi() {
    if (openapi) return;
    const server = createServer((req, res) => {
        if (req.url === '/openapi/catalog.json') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(CATALOG_OPENAPI, null, 2)); return; }
        res.writeHead(404); res.end();
    });
    // (localhost: IPv4 and IPv6, whichever the extension's download takes)
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(5280, resolve); });
    openapi = server;
}
function stopOpenApi() { openapi?.close(); openapi = undefined; }
process.once('exit', stopOpenApi);

/** A WCF reference as Visual Studio makes it (check-service-reference-config's WSDL): Connected Services/CatalogService of Shop.Web */
const SERVICE_REFERENCE = 'src/Shop.Web/Connected Services/CatalogService';
const CONNECTED_SERVICE_JSON = `{
  "ProviderId": "Microsoft.VisualStudio.ConnectedService.Wcf",
  "Version": "15.0.40203.910",
  "GettingStartedDocument": {
    "Uri": "https://go.microsoft.com/fwlink/?linkid=858517"
  },
  "ExtendedData": {
    "inputs": [
      "https://catalog.contoso.com/CatalogService.svc?wsdl"
    ],
    "collectionTypes": [
      "System.Collections.Generic.List\`1",
      "System.Collections.Generic.Dictionary\`2"
    ],
    "namespaceMappings": [
      "*, Shop.Web.CatalogService"
    ],
    "outputFile": "Reference.cs",
    "targetFramework": "net10.0",
    "typeReuseMode": "All"
  }
}
`;

/** Entity Framework > Reverse Engineer...: a SQLite database of the workspace (as check-ef-reverse-engineer and capture.sh) */
const SHOP_DB = 'shop.db';
const SHOP_DB_SQL = `CREATE TABLE Customers (Id INTEGER PRIMARY KEY, Name TEXT NOT NULL, Email TEXT);
CREATE TABLE Orders (Id INTEGER PRIMARY KEY, CustomerId INTEGER NOT NULL REFERENCES Customers(Id), Total REAL NOT NULL);
CREATE TABLE Products (Id INTEGER PRIMARY KEY, Name TEXT NOT NULL, Price REAL NOT NULL);
CREATE TABLE AuditLog (Id INTEGER PRIMARY KEY, Text TEXT);
CREATE VIEW BigOrders AS SELECT Id, Total FROM Orders WHERE Total > 100;`;
const TOOLS = '.config/dotnet-tools.json';
/** The Reverse Engineer wizard (its first page has the provider) */
const reverseEngineer = (ctx, seconds = 60) => frameWith(ctx, /Database provider/, seconds);

/** The HTTPS development certificate notification (docs/run-and-debug.md): Shop.Web's launch configuration on its https profile */
const LAUNCH = '.vscode/launch.json';
const CERT_TOAST = /HTTPS development certificate/;

/** gRPC: the proto file of grpc-dotnet's Greeter example */
const GITHUB_PROTO = 'https://raw.githubusercontent.com/grpc/grpc-dotnet/master/examples/Greeter/Proto/greet.proto';
const WEB_PROJECT = 'src/Shop.Web/Shop.Web.csproj';
const toastText = async ctx => (await ctx.win.locator('.notification-toast').allInnerTexts().catch(() => [])).join(' | ').replace(/\s+/g, ' ');

/** Entity Framework: Shop.Web's model gets an Orders table (as capture.sh's ef_model_change) */
const DB_CONTEXT = 'src/Shop.Web/Data/ShopDbContext.cs';
const withOrders = text => `${text.replace('    public DbSet<Customer> Customers => Set<Customer>();', '    public DbSet<Customer> Customers => Set<Customer>();\n    public DbSet<OrderRecord> Orders => Set<OrderRecord>();')}
public class OrderRecord
{
    public int Id { get; set; }
    public int CustomerId { get; set; }
    public decimal Total { get; set; }
}
`;
/** An Entity Framework form of Shop.Web (Add Migration, Update Database) opened from its menu */
async function efForm(ctx, item, title) {
    const tree = await ctx.tree();
    await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Entity Framework', item]);
    return frameWith(ctx, new RegExp(`${title}: Shop\\.Web`), 60);
}
const commandLine = form => form.locator('#command-line').innerText({ timeout: 2000 }).catch(() => '');
const migrations = ctx => existsSync(ctx.at('src/Shop.Web/Migrations')) ? readdirSync(ctx.at('src/Shop.Web/Migrations')) : [];

export default {
    id: 8, title: 'Web and data', from: 'checkpoint-2',
    leaves: 'Contoso built (Debug), as the sample: no gRPC reference, no model change or migration, nothing running; dotnet-ef restored',
    // (the C# extension's "not part of the open workspace" notification came now and then over the NuGet manager's custom editor)
    launch: { csharp: true, ownHome: true, env: AZURE_ENV, userSettings: { 'dotnet.server.suppressMiscellaneousFilesToasts': true } },
    steps: [
        {
            id: '8.1', title: 'Build Solution builds every project; dotnet-ef restored from the tool manifest', budget: 900,
            tour: { do: 'Press **Ctrl+Shift+B**; run `dotnet tool restore`.', expect: 'Every project has its output; dotnet-ef is restored.', doc: 'docs/entity-framework.md' },
            run: async ctx => {
                await fresh(ctx);
                await ctx.tree();
                // (an earlier chapter of the run that failed while Do Not Disturb was on leaves it on: the window keeps it)
                if (await doNotDisturb(ctx)) await ctx.L.runCommand(ctx.win, 'Notifications: Toggle Do Not Disturb Mode');
                await buildContoso(ctx);
                ctx.state.tools = await runIn(ctx, 'dotnet', ['tool', 'restore'], { seconds: 300 });
            },
            expect: [
                {
                    id: '8.1/outputs',
                    check: async ctx => {
                        const ok = await ctx.waitFor(() => CONTOSO_OUTPUTS.every(p => existsSync(ctx.at(p))), 120, 1000);
                        return { ok, detail: `missing: ${CONTOSO_OUTPUTS.filter(p => !existsSync(ctx.at(p))).join(', ')}` };
                    },
                },
                { id: '8.1/tools-restored', check: async ctx => ({ ok: ctx.state.tools?.code === 0 && /dotnet-ef/.test(ctx.state.tools.out), detail: ctx.state.tools?.out }) },
            ],
        },
        {
            id: '8.2', title: "Shop.Web's menu > Publish... opens the tab on Publish to a folder", budget: 120,
            tour: { do: 'Expand **Contoso** > **src**; right-click **Shop.Web** > **Publish...**.', expect: 'The tab Publish: Shop.Web, Target Folder, "Publish to a folder", the folder bin/Release/net10.0/publish/.', doc: 'docs/publish.md' },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Publish...']);
                ctx.state.publish = await publishForm(ctx);
                if (!ctx.state.publish) throw new Error('the Publish tab did not open');
                await ctx.waitFor(async () => /Publish to a folder/.test(await body(ctx.state.publish)), 30);
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await ctx.win.mouse.move(1000, 960);
            },
            expect: [{
                id: '8.2/folder-target',
                check: async ctx => {
                    const location = await ctx.state.publish.locator('#new-location').inputValue().catch(() => '');
                    return { ok: /Publish to a folder/.test(await body(ctx.state.publish)) && /^bin[\\/]Release[\\/]net10\.0[\\/]publish[\\/]?$/.test(location), detail: `${location} | ${(await body(ctx.state.publish)).slice(0, 300)}` };
                },
            }],
            capture: {
                file: 'docs/images/publish.png', panel: 'closed',
                shows: async ctx => [{ name: 'the folder target', locator: ctx.state.publish.getByText('Publish to a folder') }],
            },
        },
        {
            id: '8.3', title: 'Target > Container registry shows the container settings (nothing written)', budget: 90,
            tour: { do: 'Pick **Container registry** as the **Target**.', expect: '"Publish to a container registry" with the image name shop-web as its default; no profile is written.', doc: 'docs/publish.md' },
            run: async ctx => {
                const form = ctx.state.publish ?? await publishForm(ctx);
                await pick(form, 'new-target', 'Container registry');
                await ctx.waitFor(async () => /Publish to a container registry/.test(await body(form)), 30);
                await ctx.win.mouse.move(1000, 960);
            },
            expect: [{
                id: '8.3/container-settings',
                check: async ctx => {
                    const placeholder = await ctx.state.publish.locator('#container-repository').getAttribute('placeholder').catch(() => '');
                    return { ok: /Publish to a container registry/.test(await body(ctx.state.publish)) && placeholder === 'shop-web' && !existsSync(ctx.at('src/Shop.Web/Properties/PublishProfiles')), detail: `${placeholder} | ${(await body(ctx.state.publish)).slice(0, 400)}` };
                },
            }],
            capture: {
                file: 'docs/images/publish-container.png', panel: 'closed',
                shows: async ctx => [{ name: 'the container settings', locator: ctx.state.publish.getByText('Publish to a container registry') }],
            },
        },
        {
            id: '8.17', title: 'Target > Azure App Service: signed in through the Azure CLI, the subscription\'s Linux apps by resource group, the App list open', budget: 150,
            tour: {
                do: 'Pick **Azure App Service** as the **Target**; open the **App** list.',
                expect: 'Signed in as alex.morgan@contoso.com (Azure CLI), Subscription Contoso Production, Operating system Linux, Resource group contoso-shop-rg; the App list: contoso-shop and contoso-shop-staging.',
                doc: 'docs/publish.md',
            },
            run: async ctx => {
                await startAzure();
                const form = ctx.state.publish ?? await publishForm(ctx);
                ctx.state.publish = form;
                await pick(form, 'new-target', 'Azure App Service');
                await ctx.waitFor(async () => /Signed in as alex\.morgan@contoso\.com \(Azure CLI\)/.test(await body(form)), 60);
                // a notification of the machine (VS Code's keyring message under Xvfb) is not part of the image: closed before the list opens
                for (const close of await ctx.win.locator('.notification-toast .codicon-notifications-clear, .notification-toast .codicon-close').all()) await close.click().catch(() => {});
                await form.locator('#azure-app').click();
                await form.getByRole('option', { name: 'contoso-shop', exact: true }).waitFor({ timeout: 30000 });
                ctx.state.apps = (await form.getByRole('option').allInnerTexts()).map(t => t.trim());
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [
                { id: '8.17/signed-in', check: async ctx => { const text = await body(ctx.state.publish); return { ok: /Signed in as alex\.morgan@contoso\.com \(Azure CLI\)/.test(text) && /Contoso Production/.test(text), detail: text.slice(0, 600) }; } },
                { id: '8.17/apps', check: async ctx => ({ ok: json(ctx.state.apps) === json(['contoso-shop', 'contoso-shop-staging']), detail: json(ctx.state.apps) }) },
            ],
            capture: {
                file: 'docs/images/publish-azure.png', box: { x: 0, y: 0, width: 1600, height: 600 }, panel: 'closed',
                shows: async ctx => [{ name: 'the App list', locator: ctx.state.publish.getByRole('option', { name: 'contoso-shop', exact: true }) }],
            },
        },
        {
            id: '8.18', title: 'contoso-shop, Finish, Publish: zip deployed to the stand-in; "Published to https://contoso-shop.azurewebsites.net."', budget: 420,
            tour: {
                do: 'Pick **contoso-shop**; click **Finish**, then **Publish**; answer VS Code\'s question to open the site with **Cancel**.',
                expect: 'The profile contoso-shop - Zip Deploy is written and selected; the tab says "Published to https://contoso-shop.azurewebsites.net." with Open site and the profile\'s summary.',
                doc: 'docs/publish.md',
            },
            run: async ctx => {
                const form = ctx.state.publish ?? await publishForm(ctx);
                const stand = await startAzure();
                await form.getByRole('option', { name: 'contoso-shop', exact: true }).click();
                await form.getByRole('button', { name: 'Finish' }).click();
                await ctx.waitFor(async () => /Target Azure App Service \(Linux\)/.test(await body(form)), 30);
                const before = stand.state.deployed;
                await form.getByRole('button', { name: 'Publish', exact: true }).click();
                await ctx.waitFor(async () => /Published to https:\/\/contoso-shop\.azurewebsites\.net\./.test(await body(form)), 360, 1000);
                ctx.state.deployed = stand.state.deployed - before;
                // VS Code's question before it opens the site (LaunchSiteAfterPublish): Cancel
                const ask = await ctx.L.modal(ctx.win, 20);
                ctx.state.ask = ask?.text ?? '';
                if (ask) await ask.press(ask.buttons.find(b => /Cancel/.test(b)) ?? ask.buttons.at(-1));
                // the publish's terminal (dotnet publish) is done: closed, it no longer covers the summary
                await ctx.L.runCommand(ctx.win, 'Terminal: Kill All Terminals');
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [
                { id: '8.18/published', check: async ctx => { const text = await body(ctx.state.publish); return { ok: /Published to https:\/\/contoso-shop\.azurewebsites\.net\./.test(text) && ctx.state.deployed === 1, detail: `${ctx.state.deployed} deploy(s); ${text.slice(0, 600)}` }; } },
                {
                    id: '8.18/profile',
                    check: async ctx => {
                        const files = existsSync(ctx.at(PROFILES)) ? readdirSync(ctx.at(PROFILES)) : [];
                        return { ok: files.some(f => /Zip Deploy\.pubxml$/.test(f)) && /contoso-shop\.azurewebsites\.net/.test(ctx.state.ask), detail: `${json(files)} | ${ctx.state.ask}` };
                    },
                },
            ],
            capture: {
                file: 'docs/images/publish-azure-published.png', box: { x: 0, y: 0, width: 1600, height: 520 }, panel: 'closed',
                shows: async ctx => [{ name: 'Published to', locator: ctx.state.publish.getByText(/Published to https:\/\/contoso-shop/).first() }],
            },
        },
        {
            id: '8.19', title: 'Clean-up: the Zip Deploy profile deleted, the stand-in for Azure stopped', budget: 60,
            tour: { do: '(the sample as it was: the tab closed, PublishProfiles deleted)', expect: 'Shop.Web has no publish profile.' },
            run: async ctx => {
                await fresh(ctx);
                rmSync(ctx.at(PROFILES), { recursive: true, force: true });
                azure?.close();
            },
            expect: [{ id: '8.19/no-profile', check: async ctx => ({ ok: !existsSync(ctx.at(PROFILES)), detail: PROFILES }) }],
        },
        {
            id: '8.4', title: 'Labels.resx opens in the resource editor: a column per culture, the missing German value marked', budget: 120,
            tour: {
                do: 'Expand **Shop.Web** > **Resources**; open **Labels.resx**.',
                expect: 'Name, Neutral value, de (German), Comment; SoldOut has no German value and is marked; "6 resources · 1 resource with missing translations".',
                doc: 'docs/resx-editor.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Web', 'Resources']);
                await quickOpen(ctx, 'src/Shop.Web/Resources/Labels.resx');
                ctx.state.resx = await frameWith(ctx, /Labels\.resx[\s\S]*Neutral value/, 60);
                if (!ctx.state.resx) throw new Error('the resource editor did not open');
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await ctx.win.mouse.move(1000, 960);
            },
            expect: [
                {
                    id: '8.4/columns',
                    check: async ctx => {
                        const headers = (await ctx.state.resx.locator('thead th').allInnerTexts()).map(t => t.split('\n')[0].trim()).filter(Boolean);
                        return { ok: json(headers) === json(['Name', 'Neutral value', 'de', 'Comment']), detail: json(headers) };
                    },
                },
                {
                    id: '8.4/missing-marked',
                    check: async ctx => {
                        const cls = await ctx.state.resx.getByTestId('value-SoldOut-de').getAttribute('class').catch(() => '');
                        const text = await body(ctx.state.resx);
                        return { ok: /rx-missing/.test(cls ?? '') && /6 resources · 1 resource with missing translations/.test(text), detail: `${cls} | ${text.slice(0, 300)}` };
                    },
                },
            ],
            capture: {
                file: 'docs/images/resx-editor.png', panel: 'closed',
                shows: async ctx => [{ name: 'the SoldOut row', locator: ctx.state.resx.getByTestId('value-SoldOut-de') }],
            },
        },
        {
            id: '8.5', title: 'Shop.Api.http: Send request above the second request shows the response beside it; Endpoints Explorer lists Shop.Api', budget: 240,
            tour: {
                do: 'Start Shop.Api (port 5280); open **Shop.Api.http**; run **Endpoints Explorer: Focus on Endpoints Explorer View**; click **Send request** above `GET .../api/products/{{product}}`.',
                expect: 'The response opens beside the editor: 200 OK with Apples; Endpoints Explorer lists Shop.Api\'s four endpoints.',
                doc: 'docs/http-files.md',
            },
            run: async ctx => {
                await fresh(ctx);
                await collapseAll(ctx, await ctx.tree());
                api = spawn('dotnet', ['run', '--no-build', '--project', ctx.at('src/Shop.Api'), '--urls', API_URL], { cwd: ctx.at(''), env: homeEnv(ctx), detached: true, stdio: 'ignore' });
                if (!await ctx.waitFor(async () => (await fetchText(`${API_URL}/api/products/`)) !== undefined, 90, 1000)) throw new Error('Shop.Api did not answer on 5280');
                await quickOpen(ctx, 'src/Shop.Api/Shop.Api.http');
                await ctx.L.runCommand(ctx.win, 'Endpoints Explorer: Focus on Endpoints Explorer View');
                await ctx.waitFor(async () => (await endpointRows(ctx)).some(r => /\/api\/products\/\{name\} GET/.test(r)), 60);
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                const lenses = ctx.win.locator('.editor-group-container.active .codelens-decoration a', { hasText: 'Send request' });
                // (the .http client loads with the first .http file; once its lenses did not come to the editor that opened it: then the
                // file is opened again)
                for (let attempt = 0; attempt < 3 && !await ctx.waitFor(async () => await lenses.count() > 1, 20); attempt++) {
                    ctx.note(`no Send request lenses in Shop.Api.http (attempt ${attempt + 1}): the file opened again`);
                    await ctx.L.closeActiveEditor(ctx.win);
                    await quickOpen(ctx, 'src/Shop.Api/Shop.Api.http');
                }
                await lenses.nth(1).click();
                await ctx.waitFor(async () => /"name": "Apples"/.test(await responseText(ctx)), 30);
                // the request's progress notification ("Sending GET ...") stays a moment after the response
                await ctx.waitFor(async () => !/Sending /.test(await toastText(ctx)), 20, 250);
                await ctx.pose({ toasts: 'clear' });
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [
                { id: '8.5/response', check: async ctx => { const text = await responseText(ctx); return { ok: /HTTP\/1\.1 200 OK/.test(text) && /"name": "Apples"/.test(text), detail: text.slice(0, 400) }; } },
                {
                    id: '8.5/endpoints',
                    check: async ctx => {
                        const rows = await endpointRows(ctx);
                        return { ok: ['Shop.Api', '/api/products/ GET', '/api/products/{name} GET', '/api/products/ POST', '/api/prices/{name} GET'].every(r => rows.includes(r)), detail: json(rows) };
                    },
                },
            ],
            capture: {
                file: 'docs/images/http-files.png', panel: 'closed',
                shows: async ctx => [{ name: 'the response', locator: responseGroup(ctx).locator('.tab.active') }],
                // the response's time, size and date
                volatile: async ctx => [responseGroup(ctx).locator('.view-line', { hasText: /\d+ ms, \d+ bytes|^Date:/ })],
            },
        },
        {
            id: '8.6', title: 'Clean-up: Shop.Api stopped, Endpoints Explorer folded', budget: 60,
            tour: { do: '(Shop.Api stopped; Endpoints Explorer folded again, so the tree has its height)', expect: 'Nothing answers on 5280.' },
            run: async ctx => {
                stopApi();
                await fresh(ctx);
                if (await endpointsHeader(ctx).getAttribute('aria-expanded').catch(() => '') === 'true') await endpointsHeader(ctx).click();
            },
            expect: [{
                id: '8.6/stopped',
                check: async ctx => {
                    const gone = await ctx.waitFor(async () => (await fetchText(`${API_URL}/api/products/`)) === undefined, 20);
                    return { ok: gone && await endpointsHeader(ctx).getAttribute('aria-expanded').catch(() => '') !== 'true', detail: `stopped ${gone}` };
                },
            }],
        },
        {
            id: '8.7', title: 'Add > New Scaffolded Item...: Razor Pages using Entity Framework (CRUD) on Customer and the sample\'s DbContext', budget: 150,
            tour: {
                do: 'Right-click **Shop.Web** > **Add** > **New Scaffolded Item...**; select **Razor Pages using Entity Framework (CRUD)** and click **Add**; pick **Customer** as the model class.',
                expect: 'The page offers the classes of Shop.Web; Customer is the model, ShopDbContext the DbContext, SQLite the provider (fixed by the project).',
                doc: 'docs/scaffolding.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Add', 'New Scaffolded Item...']);
                const wiz = ctx.state.wiz = await frameWith(ctx, /Add New Scaffolded Item/, 60);
                if (!wiz) throw new Error('the scaffolding tab did not open');
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await wiz.getByRole('option', { name: 'Razor Pages using Entity Framework (CRUD)', exact: true }).click();
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();
                await wiz.getByRole('heading', { name: 'Add Razor Pages using Entity Framework (CRUD)' }).waitFor({ timeout: 30000 });
                await wiz.locator('#model').click();
                ctx.state.models = await wiz.getByRole('option').allInnerTexts();
                await wiz.getByRole('option', { name: /^Customer \(/ }).first().click();
                await ctx.win.mouse.move(1000, 960);
            },
            expect: [
                {
                    id: '8.7/model-and-context',
                    check: async ctx => {
                        const wiz = ctx.state.wiz;
                        const model = (await wiz.locator('#model').innerText().catch(() => '')).trim();
                        const context = (await wiz.locator('#context, #dbContext').first().innerText().catch(() => '')).trim();
                        return { ok: /^Customer \(Shop\.Web\.Models\)/.test(model) && /ShopDbContext \(Shop\.Web\.Data\)/.test(context || await body(wiz)), detail: `${model} | ${context} | ${json(ctx.state.models)}` };
                    },
                },
                {
                    id: '8.7/provider-fixed',
                    check: async ctx => ({ ok: /SQLite/.test(await ctx.state.wiz.locator('#provider').innerText().catch(() => '')) && await ctx.state.wiz.locator('#provider').isDisabled(), detail: await ctx.state.wiz.locator('#provider').innerText().catch(() => '') }),
                },
            ],
            capture: {
                file: 'docs/images/scaffolding.png', panel: 'closed',
                shows: async ctx => [{ name: 'the Razor Pages page', locator: ctx.state.wiz.getByRole('heading', { name: 'Add Razor Pages using Entity Framework (CRUD)' }) }],
            },
        },
        {
            id: '8.20', title: 'Shop.Web with MVC views and Razor components: the scaffolders\' list has every category; Razor Component selected', budget: 150,
            tour: {
                do: 'Add **Views/Home/Index.cshtml** and `builder.Services.AddRazorComponents();` to **Program.cs** of Shop.Web; right-click **Shop.Web** > **Add** > **New Scaffolded Item...**; select **Razor Component**.',
                expect: 'The list as Visual Studio\'s for such a project: the MVC controllers, Razor View - Empty and Razor View, the API controllers, API with read/write endpoints (with and without Entity Framework), the Razor Pages, Razor Component and Razor Components using Entity Framework (CRUD), and Identity; Razor Component\'s description at the right.',
                doc: 'docs/scaffolding.md',
            },
            run: async ctx => {
                await fresh(ctx);
                mkdirSync(ctx.at('src/Shop.Web/Views/Home'), { recursive: true });
                writeFileSync(ctx.at('src/Shop.Web/Views/Home/Index.cshtml'), '<h1>Home</h1>\n');
                const program = read(ctx, 'src/Shop.Web/Program.cs');
                writeFileSync(ctx.at('src/Shop.Web/Program.cs'), program.replace(/^var app = builder\.Build\(\);/m, 'builder.Services.AddRazorComponents();\nvar app = builder.Build();'));
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Add', 'New Scaffolded Item...']);
                const wiz = ctx.state.wiz = await frameWith(ctx, /Add New Scaffolded Item/, 60);
                if (!wiz) throw new Error('the scaffolding tab did not open');
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await wiz.getByRole('option', { name: 'Razor View', exact: true }).waitFor({ timeout: 30000 });
                await wiz.getByRole('option', { name: 'Razor Component', exact: true }).click();
                ctx.state.scaffolders = (await wiz.getByRole('listbox', { name: 'Scaffolders' }).getByRole('option').allInnerTexts()).map(t => t.split('\n')[0].trim());
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [{
                id: '8.20/every-category',
                check: async ctx => {
                    const list = ctx.state.scaffolders ?? [];
                    const wanted = ['Razor View - Empty', 'Razor View', 'API with read/write endpoints', 'Razor Component', 'Razor Components using Entity Framework (CRUD)'];
                    return { ok: wanted.every(name => list.includes(name)), detail: json(list) };
                },
            }],
            capture: {
                file: 'docs/images/scaffolding-list.png', box: { x: 0, y: 0, width: 1600, height: 720 }, panel: 'closed',
                shows: async ctx => [{ name: 'Razor Component', locator: ctx.state.wiz.getByRole('option', { name: 'Razor Component', exact: true }) }],
            },
        },
        {
            id: '8.21', title: 'API with read/write endpoints, Add: its page with Customer as the model class, CustomerEndpoints, Enable OpenAPI', budget: 120,
            tour: {
                do: 'Select **API with read/write endpoints**, click **Add**; pick **Customer** as the model class.',
                expect: 'Model class Customer (Shop.Web.Models), Endpoint class CustomerEndpoints, Enable OpenAPI ticked, with Back, Cancel and Add.',
                doc: 'docs/scaffolding.md',
            },
            run: async ctx => {
                const wiz = ctx.state.wiz ?? await frameWith(ctx, /Add New Scaffolded Item/, 60);
                await wiz.getByRole('option', { name: 'API with read/write endpoints', exact: true }).click();
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();
                await wiz.getByRole('heading', { name: 'Add API with read/write endpoints' }).waitFor({ timeout: 30000 });
                await wiz.locator('#model').click();
                await wiz.getByRole('option', { name: /^Customer \(/ }).first().click();
                await ctx.waitFor(async () => await wiz.locator('#name').inputValue().catch(() => '') === 'CustomerEndpoints', 15, 250);
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [{
                id: '8.21/customer-endpoints',
                check: async ctx => {
                    const wiz = ctx.state.wiz;
                    const model = (await wiz.locator('#model').innerText().catch(() => '')).trim();
                    const name = await wiz.locator('#name').inputValue().catch(() => '');
                    const openApi = await wiz.locator('#openapi').isChecked().catch(() => false);
                    return { ok: /^Customer \(Shop\.Web\.Models\)/.test(model) && name === 'CustomerEndpoints' && openApi, detail: `${model} | ${name} | ${openApi}` };
                },
            }],
            capture: {
                file: 'docs/images/scaffolding-api-endpoints.png', box: { x: 0, y: 0, width: 1600, height: 560 }, panel: 'closed',
                shows: async ctx => [{ name: 'the endpoint class', locator: ctx.state.wiz.locator('#name') }],
            },
        },
        {
            id: '8.22', title: 'Clean-up: Shop.Web as in the sample (no Views, Program.cs back)', budget: 60,
            tour: { do: '(the sample as it was: the tab closed, Views deleted, Program.cs put back)', expect: 'Shop.Web is as in the sample.' },
            run: async ctx => {
                await fresh(ctx);
                projectAsSample(ctx, 'src/Shop.Web');
            },
            expect: [{ id: '8.22/sample-again', check: async ctx => ({ ok: projectIsSample(ctx, 'src/Shop.Web'), detail: json(filesOf(ctx.at('src/Shop.Web')).filter(f => !existsSync(join(ctx.L.repo, SAMPLE, 'src/Shop.Web', f)))) }) }],
        },
        {
            // (a GIF is recorded from its step's start: the step before it sets its first frame)
            id: '8.15', title: 'Contoso and src expanded, no editor (before the gRPC reference)', budget: 90,
            tour: { do: 'Close the editors; expand **Contoso** > **src**.', expect: 'The projects of src.', doc: 'docs/connected-services.md' },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [{ id: '8.15/src-open', check: async ctx => ({ ok: (await rowNames(await ctx.tree())).includes('Shop.Web') && await ctx.win.locator('.tabs-container .tab').count() === 0, detail: json(await rowNames(await ctx.tree())) }) }],
        },
        {
            id: '8.8', title: 'Add > Service Reference...: gRPC from a URL (Both); Update gRPC Reference replaces the local copy; Remove gRPC Reference', budget: 600,
            tour: {
                do: 'Right-click **Shop.Web** > **Add** > **Service Reference...**, pick **gRPC**, **Enter URL**, paste grpc-dotnet\'s greet.proto URL, **Both**; then on **Connected Services** > **greet.proto (Both)**: **Update gRPC Reference**, then **Remove gRPC Reference** and confirm.',
                expect: 'Protos/greet.proto is downloaded, Shop.Web.csproj gets the Protobuf item with its SourceUrl and Grpc.AspNetCore; Update replaces the changed local copy; Remove asks, then takes the item out of the project.',
                doc: 'docs/connected-services.md',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.hold(1);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Add', 'Service Reference...']);
                await ctx.win.mouse.move(1000, 600);
                await ctx.L.pickQuick(ctx.win, /^gRPC/);
                await ctx.L.pickQuick(ctx.win, /Enter URL/);
                await ctx.L.answerInputBox(ctx.win, GITHUB_PROTO);
                await ctx.L.quickItems(ctx.win);
                ctx.state.services = await ctx.L.quickItems(ctx.win);
                await ctx.win.keyboard.press('Enter');
                // the download, Grpc.AspNetCore with its restore and the evaluation (cut out of the GIF)
                await ctx.file(WEB_PROJECT, /Grpc\.AspNetCore/, 240);
                await ctx.waitFor(async () => /gRPC reference greet\.proto added/.test(await toastText(ctx)), 120);
                ctx.state.added = await toastText(ctx);
                ctx.state.addedXml = read(ctx, WEB_PROJECT);
                await ctx.L.clearToasts(ctx.win);
                // the local copy made older, so Update has something to replace
                const proto = ctx.at('src/Shop.Web/Protos/greet.proto');
                writeFileSync(proto, `${readFileSync(proto, 'utf8')}// An older copy\n`);
                await expandUnder(ctx, tree, ['Shop.Web', 'Connected Services']);
                const reference = ctx.L.rowByName(tree, 'greet.proto (Both)');
                await reference.locator('.node-name').click();
                await ctx.L.contextMenu(ctx.win, tree, 'greet.proto (Both)', ['Update gRPC Reference']);
                await ctx.waitFor(async () => /greet\.proto updated from/.test(await toastText(ctx)), 120);
                ctx.state.updated = await toastText(ctx);
                await ctx.hold(2);
                await ctx.L.clearToasts(ctx.win);
                await ctx.L.contextMenu(ctx.win, tree, 'greet.proto (Both)', ['Remove gRPC Reference']);
                const ask = await ctx.L.modal(ctx.win, 30);
                ctx.state.ask = ask?.text ?? '';
                await ctx.hold(2.5);
                await ask.press('Remove');
                await ctx.waitFor(() => !/<Protobuf /.test(read(ctx, WEB_PROJECT)), 60);
                await ctx.L.mouseOffTree(ctx.win, tree);
                await ctx.win.mouse.move(1000, 400);
                await ctx.hold(1.5);
            },
            expect: [
                {
                    id: '8.8/added-from-the-url',
                    check: async ctx => {
                        const xml = ctx.state.addedXml ?? '';
                        const item = /<Protobuf Include="Protos[\\/]greet\.proto"(?![^>]*GrpcServices="(?:Client|Server)")/.test(xml) && /<SourceUrl>https:\/\/raw\.githubusercontent\.com\/grpc\/grpc-dotnet/.test(xml) && /Include="Grpc\.AspNetCore"/.test(xml);
                        return { ok: /gRPC reference greet\.proto added/.test(ctx.state.added ?? '') && /^Both/.test((ctx.state.services ?? [])[0] ?? '') && item, detail: `${ctx.state.added} ${json(ctx.state.services)} ${xml}` };
                    },
                },
                {
                    id: '8.8/updated',
                    check: async ctx => ({ ok: /greet\.proto updated from/.test(ctx.state.updated ?? '') && !read(ctx, 'src/Shop.Web/Protos/greet.proto').includes('// An older copy'), detail: ctx.state.updated }),
                },
                {
                    id: '8.8/removed',
                    check: async ctx => {
                        const xml = read(ctx, WEB_PROJECT);
                        return { ok: /greet\.proto/.test(ctx.state.ask ?? '') && !/<Protobuf |<SourceUrl>/.test(xml) && existsSync(ctx.at('src/Shop.Web/Protos/greet.proto')), detail: `${ctx.state.ask} | ${xml}` };
                    },
                },
            ],
            capture: {
                file: 'docs/images/grpc.gif', panel: 'closed', allow: ['toast'],
                shows: async ctx => [{ name: 'Shop.Web', locator: ctx.L.rowByName(await ctx.tree(), 'Shop.Web') }],
            },
        },
        {
            id: '8.9', title: 'Clean-up: Shop.Web as in the sample (no gRPC reference, no Protos), restored', budget: 420,
            tour: { do: '(the sample as it was: Shop.Web.csproj put back, Protos deleted, `dotnet restore`)', expect: 'Shop.Web is as in the sample.' },
            run: async ctx => {
                await fresh(ctx);
                await ctx.L.clearToasts(ctx.win);
                projectAsSample(ctx, 'src/Shop.Web');
                ctx.state.restore = await runIn(ctx, 'dotnet', ['restore', 'Contoso.slnx', '-v', 'q', '-nologo'], { seconds: 600 });
            },
            expect: [{ id: '8.9/sample-again', check: async ctx => ({ ok: projectIsSample(ctx, 'src/Shop.Web') && ctx.state.restore?.code === 0, detail: ctx.state.restore?.out?.slice(-600) }) }],
        },
        {
            id: '8.23', title: 'Add > Service Reference... > OpenAPI: the form filled with the catalog of Shop.Api (a URL), its namespace and class name', budget: 150,
            tour: {
                do: 'Serve Shop.Api\'s catalog document on port 5280; right-click **Shop.Web** > **Add** > **Service Reference...**, pick **OpenAPI**; type the URL, namespace **Shop.Web.Catalog** and class name **CatalogClient**.',
                expect: 'Add OpenAPI Reference: Shop.Web: From a URL, http://localhost:5280/openapi/catalog.json, Shop.Web.Catalog, CatalogClient, language C#, Cancel and Finish.',
                doc: 'docs/connected-services.md',
            },
            run: async ctx => {
                await fresh(ctx);
                await startOpenApi();
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Add', 'Service Reference...']);
                await ctx.L.pickQuick(ctx.win, /^OpenAPI/);
                const form = ctx.state.openapi = await frameWith(ctx, /Add OpenAPI Reference[\s\S]*Code generation language/, 60);
                if (!form) throw new Error('the OpenAPI form did not open');
                await form.locator('#namespace').waitFor({ timeout: 15000 });
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await form.locator('#source').fill(CATALOG_URL);
                await form.locator('#namespace').fill('Shop.Web.Catalog');
                await form.locator('#class-name').fill('CatalogClient');
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [{
                id: '8.23/filled',
                check: async ctx => {
                    const form = ctx.state.openapi;
                    const values = [await form.locator('#source').inputValue(), await form.locator('#namespace').inputValue(), await form.locator('#class-name').inputValue()];
                    const served = /Shop\.Api \| catalog/.test(await fetchText(CATALOG_URL) ?? '');
                    return { ok: json(values) === json([CATALOG_URL, 'Shop.Web.Catalog', 'CatalogClient']) && served, detail: `${json(values)} served ${served}` };
                },
            }],
            capture: {
                file: 'docs/images/openapi-add.png', box: { x: 0, y: 0, width: 1600, height: 540 }, panel: 'closed',
                shows: async ctx => [{ name: 'the class name', locator: ctx.state.openapi.locator('#class-name') }],
            },
        },
        {
            id: '8.24', title: 'Finish: catalog.json under Connected Services with its menu (Update, Configure, View Generated Code, Remove)', budget: 420,
            tour: {
                do: 'Click **Finish**; expand **Shop.Web** > **Connected Services**; right-click **catalog.json (OpenAPI)**.',
                expect: 'The document is in OpenAPIs, NSwag\'s packages and the OpenApiReference item in Shop.Web.csproj; the menu: Open, Update OpenAPI Reference, Configure OpenAPI Reference..., View Generated Code, Remove OpenAPI Reference.',
                doc: 'docs/connected-services.md',
            },
            run: async ctx => {
                const form = ctx.state.openapi ?? await frameWith(ctx, /Add OpenAPI Reference/, 30);
                await form.getByRole('button', { name: 'Finish', exact: true }).click();
                // the download, NSwag's packages and their restore
                await ctx.file(WEB_PROJECT, /NSwag\.ApiDescription\.Client/, 240);
                await ctx.waitFor(async () => !(await ctx.L.editorTabs(ctx.win)).some(t => /OpenAPI/.test(t)), 60);
                await fresh(ctx);
                const tree = await ctx.tree();
                await expandUnder(ctx, tree, ['Shop.Web', 'Connected Services']);
                await ctx.waitFor(async () => (await rowNames(tree)).includes('catalog.json (OpenAPI)'), 60);
                await ctx.L.rowByName(tree, 'catalog.json (OpenAPI)').locator('.node-name').first().click();
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear', menu: { row: 'catalog.json (OpenAPI)', x: 400 } });
                ctx.state.menu = (await ctx.win.locator('.context-view .monaco-menu:visible .action-label').allTextContents()).map(t => t.trim()).filter(Boolean);
            },
            expect: [
                {
                    id: '8.24/project-item',
                    check: async ctx => {
                        const xml = read(ctx, WEB_PROJECT);
                        return { ok: /<OpenApiReference Include="OpenAPIs[\\/]catalog\.json"/.test(xml) && existsSync(ctx.at('src/Shop.Web/OpenAPIs/catalog.json')), detail: xml };
                    },
                },
                {
                    id: '8.24/menu',
                    check: async ctx => ({ ok: ['Update OpenAPI Reference', 'Configure OpenAPI Reference...', 'View Generated Code', 'Remove OpenAPI Reference'].every(l => (ctx.state.menu ?? []).includes(l)), detail: json(ctx.state.menu) }),
                },
            ],
            capture: {
                file: 'docs/images/openapi-connected-services.png', box: { x: 0, y: 0, width: 1600, height: 600 }, allow: ['menu'], panel: 'closed',
                shows: async ctx => [{ name: 'the reference\'s menu', locator: ctx.win.locator('.context-view .monaco-menu .action-label', { hasText: /^Update OpenAPI Reference$/ }) }],
            },
        },
        {
            id: '8.25', title: 'Clean-up: Shop.Web as in the sample (no OpenAPI reference), restored; the document no longer served', budget: 420,
            tour: { do: '(the sample as it was: Shop.Web.csproj put back, OpenAPIs deleted, `dotnet restore`)', expect: 'Shop.Web is as in the sample.' },
            run: async ctx => {
                await ctx.win.keyboard.press('Escape');
                stopOpenApi();
                await fresh(ctx);
                projectAsSample(ctx, 'src/Shop.Web');
                ctx.state.restore = await runIn(ctx, 'dotnet', ['restore', 'Contoso.slnx', '-v', 'q', '-nologo'], { seconds: 600 });
            },
            expect: [{ id: '8.25/sample-again', check: async ctx => ({ ok: projectIsSample(ctx, 'src/Shop.Web') && ctx.state.restore?.code === 0, detail: ctx.state.restore?.out?.slice(-600) }) }],
        },
        {
            id: '8.26', title: "A WCF reference made in Visual Studio; its menu > Configure Service Reference... shows what it stores", budget: 150,
            tour: {
                do: 'Add Visual Studio\'s Connected Services/CatalogService (ConnectedService.json and the WSDL) to Shop.Web; expand **Shop.Web** > **Connected Services**; right-click **CatalogService** > **Configure Service Reference...**.',
                expect: 'Configure Service Reference: CatalogService: the address https://catalog.contoso.com/CatalogService.svc?wsdl, the namespace Shop.Web.CatalogService, List`1 and Dictionary`2 as collection types, types reused from all referenced assemblies, Public, no synchronous operations.',
                doc: 'docs/connected-services.md',
            },
            run: async ctx => {
                await fresh(ctx);
                mkdirSync(ctx.at(SERVICE_REFERENCE), { recursive: true });
                copyFileSync(join(ctx.L.repo, 'src/__fixtures__/service-reference-config/Client/Connected Services/Catalog/Catalog.wsdl'), ctx.at(SERVICE_REFERENCE, 'Catalog.wsdl'));
                writeFileSync(ctx.at(SERVICE_REFERENCE, 'ConnectedService.json'), CONNECTED_SERVICE_JSON);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await expandUnder(ctx, tree, ['Contoso', 'src', 'Shop.Web', 'Connected Services']);
                await ctx.waitFor(async () => (await rowNames(tree)).includes('CatalogService'), 60);
                await ctx.L.contextMenu(ctx.win, tree, 'CatalogService', ['Configure Service Reference...']);
                const form = ctx.state.wcf = await frameWith(ctx, /Configure Service Reference: CatalogService[\s\S]*Client Options/, 60);
                if (!form) throw new Error('Configure Service Reference did not open');
                await form.locator('#address').waitFor({ timeout: 15000 });
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [{
                id: '8.26/stored-values',
                check: async ctx => {
                    const form = ctx.state.wcf;
                    const address = await form.locator('#address').inputValue();
                    const namespace = await form.locator('#namespace').inputValue();
                    const collection = await form.locator('#collection-type').innerText().catch(() => '');
                    return { ok: address === 'https://catalog.contoso.com/CatalogService.svc?wsdl' && namespace === 'Shop.Web.CatalogService' && /List`1/.test(collection), detail: `${address} | ${namespace} | ${collection}` };
                },
            }],
            capture: {
                file: 'docs/images/service-reference-config.png', box: { x: 0, y: 0, width: 1600, height: 700 }, panel: 'closed',
                shows: async ctx => [{ name: 'the address', locator: ctx.state.wcf.locator('#address') }],
            },
        },
        {
            id: '8.27', title: 'Clean-up: no Connected Services folder in Shop.Web', budget: 60,
            tour: { do: '(the sample as it was: the tab closed, Connected Services deleted)', expect: 'Shop.Web is as in the sample.' },
            run: async ctx => {
                await fresh(ctx);
                projectAsSample(ctx, 'src/Shop.Web');
            },
            expect: [{ id: '8.27/sample-again', check: async ctx => ({ ok: projectIsSample(ctx, 'src/Shop.Web') && !existsSync(ctx.at('src/Shop.Web/Connected Services')), detail: SERVICE_REFERENCE }) }],
        },
        {
            id: '8.10', title: "Shop.Web's model gets an Orders table; Shop.Web builds", budget: 300,
            tour: { do: 'Add `OrderRecord` and `DbSet<OrderRecord> Orders` to **ShopDbContext.cs**; build Shop.Web.', expect: 'Shop.Web builds.', doc: 'docs/entity-framework.md' },
            run: async ctx => {
                await fresh(ctx);
                writeFileSync(ctx.at(DB_CONTEXT), withOrders(sampleFile(ctx, DB_CONTEXT)));
                ctx.state.build = await runIn(ctx, 'dotnet', ['build', '-v', 'q', '-nologo'], { cwd: 'src/Shop.Web', seconds: 280 });
            },
            expect: [{ id: '8.10/builds', check: async ctx => ({ ok: ctx.state.build?.code === 0, detail: ctx.state.build?.out?.slice(-800) }) }],
        },
        {
            id: '8.11', title: 'Entity Framework > Add Migration...: the form finds the DbContext; the command line follows the name', budget: 180,
            tour: {
                do: 'Right-click **Shop.Web** > **Entity Framework** > **Add Migration...**; type **AddOrders**.',
                expect: 'The form: DbContext Shop.Web.Data.ShopDbContext; the command line `dotnet ef migrations add AddOrders ...`.',
                doc: 'docs/entity-framework.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                const form = ctx.state.form = await efForm(ctx, 'Add Migration...', 'Add Migration');
                if (!form) throw new Error('the Add Migration form did not open');
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await ctx.waitFor(async () => /Shop\.Web\.Data\.ShopDbContext/.test(await body(form)), 120);
                await form.locator('#name').fill('AddOrders');
                await ctx.waitFor(async () => /migrations add AddOrders/.test(await commandLine(form)), 30);
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [{
                id: '8.11/command-line',
                check: async ctx => {
                    const line = await commandLine(ctx.state.form);
                    return { ok: /^dotnet ef migrations add AddOrders/.test(line) && /Shop\.Web\.Data\.ShopDbContext/.test(await body(ctx.state.form)), detail: line };
                },
            }],
            capture: {
                file: 'docs/images/entity-framework-add-migration.png', box: { x: 0, y: 0, width: 1600, height: 530 }, panel: 'closed',
                shows: async ctx => [{ name: 'the command line', locator: ctx.state.form.locator('#command-line') }],
                // the work folder's random name is in the project's path
                volatile: async ctx => [ctx.state.form.locator('#command-line')],
            },
        },
        {
            id: '8.16', title: 'Shop.Web > Migrations expanded, no editor (before the migration)', budget: 90,
            tour: { do: 'Close the editors; expand **Shop.Web** > **Migrations**.', expect: 'InitialCreate under Migrations.', doc: 'docs/entity-framework.md' },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await expandUnder(ctx, tree, ['Contoso', 'src', 'Shop.Web', 'Migrations']);
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [{ id: '8.16/migrations-open', check: async ctx => ({ ok: (await rowNames(await ctx.tree())).some(r => /_InitialCreate\.cs$/.test(r)), detail: json(await rowsUnder(await ctx.tree(), 'Migrations')) }) }],
        },
        {
            id: '8.12', title: 'Add Migration... typed and Run: the build and dotnet ef in the terminal, AddOrders under Migrations', budget: 420,
            tour: {
                do: 'Right-click **Shop.Web** > **Entity Framework** > **Add Migration...** again, type **AddOrders**, click **Run**.',
                expect: 'The form closes; the terminal builds and scaffolds the migration; AddOrders\'s files appear under Migrations.',
                doc: 'docs/entity-framework.md',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.hold(1);
                const form = await efForm(ctx, 'Add Migration...', 'Add Migration');
                if (!form) throw new Error('the Add Migration form did not open');
                await ctx.waitFor(async () => /Shop\.Web\.Data\.ShopDbContext/.test(await body(form)), 120);
                await form.locator('#name').click();
                await form.locator('#name').pressSequentially('AddOrders', { delay: 30 });
                await ctx.waitFor(async () => /migrations add AddOrders/.test(await commandLine(form)), 30);
                await ctx.hold(2.5);
                await form.getByRole('button', { name: 'Run', exact: true }).click();
                await ctx.waitFor(() => migrations(ctx).some(f => /_AddOrders\.cs$/.test(f)), 300, 1000);
                await ctx.waitFor(async () => (await rowNames(tree)).some(r => /_AddOrders\.cs$/.test(r)), 30);
                await ctx.win.mouse.move(1000, 600);
                await ctx.hold(4);
            },
            expect: [
                {
                    id: '8.12/migration-added',
                    check: async ctx => {
                        const files = migrations(ctx);
                        return { ok: files.some(f => /^\d{14}_AddOrders\.cs$/.test(f)) && files.some(f => /_AddOrders\.Designer\.cs$/.test(f)) && /Orders/.test(read(ctx, 'src/Shop.Web/Migrations/ShopDbContextModelSnapshot.cs')), detail: json(files) };
                    },
                },
                { id: '8.12/in-the-tree', check: async ctx => ({ ok: (await rowNames(await ctx.tree())).some(r => /_AddOrders\.cs$/.test(r)), detail: json(await rowsUnder(await ctx.tree(), 'Migrations')) }) },
            ],
            capture: {
                file: 'docs/images/entity-framework.gif',
                shows: async ctx => [{ name: 'the new migration', locator: ctx.L.rowByName(await ctx.tree(), migrations(ctx).find(f => /_AddOrders\.cs$/.test(f)) ?? 'AddOrders') }],
            },
        },
        {
            id: '8.13', title: 'Update Database...: the target list says which migrations are applied', budget: 300,
            tour: {
                do: 'Run `dotnet ef database update InitialCreate` in Shop.Web; right-click **Shop.Web** > **Entity Framework** > **Update Database...**; open **Target migration**.',
                expect: 'The list: (last migration), InitialCreate (applied), AddOrders (not applied), (initial: revert all migrations).',
                doc: 'docs/entity-framework.md',
            },
            run: async ctx => {
                await fresh(ctx);
                ctx.state.update = await runIn(ctx, 'dotnet', ['ef', 'database', 'update', 'InitialCreate'], { cwd: 'src/Shop.Web', seconds: 240 });
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                const form = ctx.state.form = await efForm(ctx, 'Update Database...', 'Update Database');
                if (!form) throw new Error('the Update Database form did not open');
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await ctx.waitFor(async () => /Shop\.Web\.Data\.ShopDbContext/.test(await body(form)), 120);
                await form.locator('#target').click();
                await ctx.waitFor(async () => (await form.getByRole('option').allInnerTexts()).some(o => /applied/.test(o)), 120);
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [{
                id: '8.13/applied-or-not',
                check: async ctx => {
                    const options = (await ctx.state.form.getByRole('option').allInnerTexts()).map(o => o.trim());
                    return { ok: ctx.state.update?.code === 0 && options[0] === '(last migration)' && options.includes('InitialCreate (applied)') && options.includes('AddOrders (not applied)') && options.some(o => /^\(initial/.test(o)), detail: `${json(options)} ${ctx.state.update?.out?.slice(-300)}` };
                },
            }],
            capture: {
                file: 'docs/images/entity-framework-update-database.png', box: { x: 0, y: 0, width: 1600, height: 530 }, panel: 'closed',
                shows: async ctx => [{ name: 'the target list', locator: ctx.state.form.getByRole('option', { name: 'AddOrders (not applied)' }) }],
                volatile: async ctx => [ctx.state.form.locator('#command-line')],
            },
        },
        {
            id: '8.14', title: 'Clean-up: Shop.Web as in the sample (no Orders, no AddOrders, no shop.db), restored', budget: 420,
            tour: { do: '(the sample as it was: the model change and the migration taken out, shop.db deleted, `dotnet restore`)', expect: 'Shop.Web is as in the sample.' },
            run: async ctx => {
                await ctx.win.keyboard.press('Escape');
                await fresh(ctx);
                await ctx.L.runCommand(ctx.win, 'Terminal: Kill All Terminals').catch(() => {});
                projectAsSample(ctx, 'src/Shop.Web');
                ctx.state.restore = await runIn(ctx, 'dotnet', ['restore', 'Contoso.slnx', '-v', 'q', '-nologo'], { seconds: 600 });
            },
            expect: [{ id: '8.14/sample-again', check: async ctx => ({ ok: projectIsSample(ctx, 'src/Shop.Web') && ctx.state.restore?.code === 0, detail: ctx.state.restore?.out?.slice(-600) }) }],
        },
        {
            id: '8.28', title: 'Entity Framework > Reverse Engineer... on Shop.Core: SQLite and the connection string of a database of the workspace', budget: 180,
            tour: {
                do: 'Make **shop.db** (Customers, Orders, Products, AuditLog and the view BigOrders); right-click **Shop.Core** > **Entity Framework** > **Reverse Engineer...**; pick **SQLite**; type `Data Source=` and the path of shop.db.',
                expect: 'Reverse Engineer: Shop.Core, the first page: Database provider SQLite, the connection string with Browse..., Cancel and Next.',
                doc: 'docs/entity-framework.md',
            },
            run: async ctx => {
                await fresh(ctx);
                ctx.state.tools = read(ctx, TOOLS);
                rmSync(ctx.at(SHOP_DB), { force: true });
                // (node:sqlite in a node of its own: the run's node need not have it)
                ctx.state.db = spawnSync(process.execPath, ['-e', `const { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(process.argv[1]); db.exec(${JSON.stringify(SHOP_DB_SQL)}); db.close();`, ctx.at(SHOP_DB)], { encoding: 'utf8' });
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Core', ['Entity Framework', 'Reverse Engineer...']);
                const wiz = ctx.state.re = await reverseEngineer(ctx);
                if (!wiz) throw new Error('Reverse Engineer did not open');
                await wiz.getByRole('heading', { name: 'Reverse Engineer' }).waitFor({ timeout: 30000 });
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await wiz.locator('#provider').click();
                await wiz.getByRole('option', { name: 'SQLite', exact: true }).click();
                await wiz.locator('#connection').fill(`Data Source=${ctx.at(SHOP_DB)}`);
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [{
                id: '8.28/sqlite-connection',
                check: async ctx => {
                    const wiz = ctx.state.re;
                    const provider = await wiz.locator('#provider').innerText().catch(() => '');
                    const next = await wiz.getByRole('button', { name: 'Next', exact: true }).isEnabled().catch(() => false);
                    return { ok: ctx.state.db?.status === 0 && /SQLite/.test(provider) && await wiz.getByRole('button', { name: 'Browse...' }).isVisible() && next, detail: `${provider} next ${next} ${ctx.state.db?.stderr ?? ''}` };
                },
            }],
            capture: {
                file: 'docs/images/ef-reverse-engineer-connection.png', box: { x: 0, y: 0, width: 1600, height: 520 }, panel: 'closed',
                shows: async ctx => [{ name: 'the connection string', locator: ctx.state.re.locator('#connection') }],
                // the work folder's random name is in the path
                volatile: async ctx => [ctx.state.re.locator('#connection')],
            },
        },
        {
            id: '8.29', title: 'Next: efcpt installed for the repository (the question), then Choose Database Objects with AuditLog unticked', budget: 600,
            tour: {
                do: 'Click **Next**; answer **Install for this Repository**; untick **AuditLog**.',
                expect: 'efcpt is added to the tool manifest; the tables AuditLog (unticked), Customers, Orders and Products and the view BigOrders, the filter, Select all and "4 of 5 selected".',
                doc: 'docs/entity-framework.md',
            },
            run: async ctx => {
                const wiz = ctx.state.re ?? await reverseEngineer(ctx);
                await wiz.getByRole('button', { name: 'Next', exact: true }).click();
                const tool = await ctx.L.modal(ctx.win, 120);
                ctx.state.question = tool?.text ?? '';
                if (tool) await tool.press('Install for this Repository');
                await wiz.getByRole('heading', { name: 'Choose Database Objects' }).waitFor({ timeout: 420000 });
                await wiz.getByLabel('AuditLog', { exact: true }).uncheck();
                await ctx.waitFor(async () => /4 of 5 selected/.test(await wiz.locator('.status').innerText().catch(() => '')), 15, 250);
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [
                { id: '8.29/efcpt-for-the-repository', check: async ctx => ({ ok: /efcpt/.test(ctx.state.question) && /efcorepowertools/i.test(read(ctx, TOOLS)), detail: `${ctx.state.question} | ${read(ctx, TOOLS)}` }) },
                {
                    id: '8.29/objects',
                    check: async ctx => {
                        const wiz = ctx.state.re;
                        const status = await wiz.locator('.status').innerText().catch(() => '');
                        const items = await wiz.locator('ul.checklist li').allInnerTexts().catch(() => []);
                        return { ok: /4 of 5 selected/.test(status) && ['Customers', 'Orders', 'Products', 'BigOrders'].every(n => items.some(i => i.includes(n))), detail: `${status} ${json(items)}` };
                    },
                },
            ],
            capture: {
                file: 'docs/images/ef-reverse-engineer-objects.png', box: { x: 0, y: 0, width: 1600, height: 700 }, panel: 'closed',
                shows: async ctx => [{ name: 'AuditLog', locator: ctx.state.re.getByLabel('AuditLog', { exact: true }) }],
            },
        },
        {
            id: '8.30', title: 'Next: the Options page (ShopContext, Shop.Core, Models, what to generate, the naming options)', budget: 90,
            tour: {
                do: 'Click **Next**.',
                expect: 'DbContext name ShopContext (from shop.db), namespace Shop.Core, entity types folder Models, What to generate DbContext and entity types, pluralize and nullable reference types ticked, Back, Cancel and Generate.',
                doc: 'docs/entity-framework.md',
            },
            run: async ctx => {
                const wiz = ctx.state.re ?? await reverseEngineer(ctx);
                await wiz.getByRole('button', { name: 'Next', exact: true }).click();
                await wiz.getByRole('heading', { name: 'Options' }).waitFor({ timeout: 30000 });
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [{
                id: '8.30/options',
                check: async ctx => {
                    const wiz = ctx.state.re;
                    const values = [await wiz.locator('#contextName').inputValue().catch(() => ''), await wiz.locator('#rootNamespace').inputValue().catch(() => '')];
                    return { ok: json(values) === json(['ShopContext', 'Shop.Core']) && await wiz.getByRole('button', { name: 'Generate', exact: true }).isEnabled(), detail: json(values) };
                },
            }],
            capture: {
                file: 'docs/images/ef-reverse-engineer-options.png', box: { x: 0, y: 0, width: 1600, height: 700 }, panel: 'closed',
                shows: async ctx => [{ name: 'the DbContext name', locator: ctx.state.re.locator('#contextName') }],
            },
        },
        {
            id: '8.31', title: 'Clean-up: the wizard cancelled; no shop.db or efpt.config.json, the tool manifest as in the sample', budget: 60,
            tour: { do: '(the sample as it was: **Cancel**, shop.db and efpt.config.json deleted, the tool manifest put back)', expect: 'Shop.Core and the tool manifest are as in the sample.' },
            run: async ctx => {
                await ctx.win.keyboard.press('Escape');
                await fresh(ctx);
                rmSync(ctx.at(SHOP_DB), { force: true });
                rmSync(ctx.at('src/Shop.Core/efpt.config.json'), { force: true });
                if (read(ctx, TOOLS) !== sampleFile(ctx, TOOLS)) writeFileSync(ctx.at(TOOLS), sampleFile(ctx, TOOLS));
            },
            expect: [{ id: '8.31/sample-again', check: async ctx => ({ ok: !existsSync(ctx.at(SHOP_DB)) && !existsSync(ctx.at('src/Shop.Core/efpt.config.json')) && read(ctx, TOOLS) === sampleFile(ctx, TOOLS), detail: read(ctx, TOOLS) }) }],
        },
        {
            id: '8.32', title: "Shop.Web's launch configuration on its https profile; no editor, the panel closed (before the certificate)", budget: 90,
            tour: { do: 'Set `"launchSettingsProfile": "https"` in **.vscode/launch.json**; close the editors and the panel.', expect: 'Shop.Web starts with its https profile.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                await fresh(ctx);
                writeFileSync(ctx.at(LAUNCH), sampleFile(ctx, LAUNCH).replace('"launchSettingsProfile": "http"', '"launchSettingsProfile": "https"'));
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [{ id: '8.32/https', check: async ctx => ({ ok: /"launchSettingsProfile": "https"/.test(read(ctx, LAUNCH)), detail: read(ctx, LAUNCH) }) }],
        },
        {
            id: '8.33', title: 'Start Without Debugging on https: the notification offers to trust the HTTPS development certificate', budget: 240,
            tour: {
                do: 'Run **Debug: Start Without Debugging**.',
                expect: 'Shop.Web starts; a notification says the HTTPS development certificate is missing or not trusted, with Trust Certificate, Not Now and Don\'t Ask Again.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                await ctx.hold(1);
                await ctx.L.runCommand(ctx.win, 'Debug: Start Without Debugging');
                ctx.state.cert = await ctx.waitFor(async () => await ctx.win.locator('.notification-toast').filter({ hasText: CERT_TOAST }).count() > 0, 120);
                ctx.state.certText = (await ctx.win.locator('.notification-toast').filter({ hasText: CERT_TOAST }).first().innerText().catch(() => '')).replace(/\s+/g, ' ');
                await ctx.win.mouse.move(1000, 600);
                await ctx.hold(4);
            },
            expect: [{ id: '8.33/notification', check: async ctx => ({ ok: !!ctx.state.cert && /Trust Certificate/.test(ctx.state.certText), detail: ctx.state.certText }) }],
            capture: {
                file: 'docs/images/dev-cert.gif', allow: ['toast', 'debug'],
                shows: async ctx => [{ name: 'the notification', locator: ctx.win.locator('.notification-toast').filter({ hasText: CERT_TOAST }).first() }],
            },
        },
        {
            id: '8.34', title: 'Clean-up: Shop.Web stopped, launch.json as in the sample', budget: 90,
            tour: { do: '(**Shift+F5**; launch.json put back)', expect: 'Nothing runs; launch.json is as in the sample.' },
            run: async ctx => {
                await ctx.L.runCommand(ctx.win, 'Debug: Stop').catch(() => {});
                await ctx.win.locator('.debug-toolbar').waitFor({ state: 'hidden', timeout: 20000 }).catch(() => {});
                await fresh(ctx);
                await ctx.L.runCommand(ctx.win, 'Terminal: Kill All Terminals').catch(() => {});
                writeFileSync(ctx.at(LAUNCH), sampleFile(ctx, LAUNCH));
            },
            expect: [{ id: '8.34/sample-again', check: async ctx => ({ ok: read(ctx, LAUNCH) === sampleFile(ctx, LAUNCH) && !await ctx.win.locator('.debug-toolbar').isVisible().catch(() => false), detail: read(ctx, LAUNCH) }) }],
        },
    ],
};
