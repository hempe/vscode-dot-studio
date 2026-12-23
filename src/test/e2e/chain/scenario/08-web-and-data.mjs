// Chapter 8, Web and data, on Contoso with the C# extension and nuget.org: Publish (a folder, a container registry), the .resx editor,
// .http files with Endpoints Explorer, New Scaffolded Item, a gRPC reference from a URL (add, update, remove) and Entity Framework Core's
// forms (Add Migration, Update Database). Each image of capture.sh's chapter 8 scenes is the `capture` of the step that reaches its state
// (1.9 plan, section 4; CM3): publish.png (8.2), publish-container.png (8.3), resx-editor.png (8.4), http-files.png (8.5),
// scaffolding.png (8.7), grpc.gif (8.8), entity-framework-add-migration.png (8.11), entity-framework.gif (8.12),
// entity-framework-update-database.png (8.13). EF6's form (entity-framework-6-enable-migrations.png) is the side tour S-ef6 (its own folder).
//
// A HOME of its own (`ownHome`, runner/fixtures.mjs): the user's NuGet.Config is never read; dotnet-ef comes from the sample's tool manifest.
//
// Fixtures -> how they enter the chain: chapter 2's checkpoint (Contoso as the sample). Shop.Api for the .http file runs outside VS Code on
// port 5280 (its http profile, as capture.sh), started and stopped by the steps. The gRPC reference of 8.8 and the model change and
// migration of 8.10-8.13 are taken out again by a clean-up step, so the chapters after this one see the plain sample.
import { spawn } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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
    for (const dir of ['Protos']) if (existsSync(ctx.at(project, dir)) && !existsSync(join(sample, dir))) rmSync(ctx.at(project, dir), { recursive: true, force: true });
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
    launch: { csharp: true, ownHome: true, userSettings: { 'dotnet.server.suppressMiscellaneousFilesToasts': true } },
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
                do: 'Right-click **Shop.Web** > **Add** > **New Scaffolded Item...**; double-click **Razor Pages using Entity Framework (CRUD)**; pick **Customer** as the model class.',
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
                await wiz.getByRole('option', { name: 'Razor Pages using Entity Framework (CRUD)', exact: true }).dblclick();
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
    ],
};
