// Side tour S-openapi: OpenAPI references (docs/connected-services.md) through the real UI on a copy of src/__fixtures__/openapi: Client
// (no references) and Legacy (an OpenAPI reference as Visual Studio writes it: <SourceUri> and <Options> children,
// Microsoft.Extensions.ApiDescription.Client, NSwag, Newtonsoft.Json), the documents served by a local HTTP server. Moved here from
// check-openapi.mjs (lift and shift: each of its parts is a step, each check() a ctx.record):
// - the tree: Legacy's Connected Services lists weather.json (OpenAPI); its menu; double-click opens the document; Update of Visual
//   Studio's reference from its SourceUri says what changed
// - Add > Service Reference... offers WCF Web Service, gRPC and OpenAPI; an HTML answer is refused in the form; from the URL: OpenAPIs/
//   petstore.json, the item with <SourceUri>, NSwag.ApiDescription.Client (PrivateAssets) and Newtonsoft.Json; the tree shows it
// - Configure: the stored values, the source read-only; Finish changes the namespace in place; dotnet build generates the client; View
//   Generated Code opens it
// - Update after the server's document changed: the message names the added operation, Show Changes opens the diff; again: up to date
// - from a file outside the project (YAML): linked into OpenAPIs, in the first reference's namespace; the same name is refused
// - Remove: the file reference (the file and packages stay), then the last one (the document and NSwag go, Newtonsoft.Json stays)
//
// Fixtures -> how they enter the chain: `fixture:openapi` (the folder openapi, as the check's copy); the check's server and its rewrite of
// Legacy's SourceUri before the start are the first step's (the extension reads the project file again); a HOME of the side tour's own
// (`ownHome`: the restore never reads the user's NuGet.Config).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { recorded } from '../steps-lib.mjs';
import { dotnet, menuQuickPick, readIn, startServer, toastText as toasts, waitFile as waitIn } from '../helpers/p9.mjs';

const FIXTURE = join(import.meta.dirname, '../../../../__fixtures__/openapi');
/** The documents the server answers with: petstore.json as in the fixture until step 4 changes it */
const petsV1 = readFileSync(join(FIXTURE, 'api/petstore.json'), 'utf8');
const v2 = JSON.parse(petsV1);
v2.paths['/pets'].post = { operationId: 'AddPet', responses: { 201: { description: 'Created' } } };
let pets = petsV1;
const weatherV2 = JSON.parse(readFileSync(join(FIXTURE, 'Legacy/OpenAPIs/weather.json'), 'utf8'));
weatherV2.components.schemas.Forecast.properties.summary = { type: 'string' };
let server;

async function ensureServer() {
    server ??= await startServer((req, res) => {
        if (req.url.startsWith('/page')) {
            res.setHeader('content-type', 'text/html');
            res.end('<!DOCTYPE html><html><body><form>Sign in</form></body></html>');
            return;
        }
        res.setHeader('content-type', 'application/json');
        res.end(req.url.startsWith('/weather') ? JSON.stringify(weatherV2, null, 2) : pets);
    });
    return server;
}

/** What the check's parts used from its setup and lib.mjs, for one step */
async function scope(ctx) {
    const L = ctx.L;
    const win = ctx.win;
    const tree = await ctx.tree();
    await ensureServer();
    const form = async title => {
        const f = await L.findFrame(win, new RegExp(`${title}[\\s\\S]*Code generation language`), 60);
        if (!f) throw new Error(`the form "${title}" did not show`);
        await f.locator('#namespace').waitFor({ timeout: 10000 });
        return f;
    };
    return {
        ...L, win, tree, form,
        until: (fn, seconds = 30) => ctx.waitFor(fn, seconds),
        toastText: () => toasts(ctx),
        read: p => readIn(ctx, p),
        file: p => ctx.at(p),
        waitFile: (p, ok, seconds = 30) => waitIn(ctx, p, ok, seconds),
        rowNames: () => tree.locator('.tree-node').allTextContents().then(names => names.map(name => name.trim())),
        openAddForm: async () => {
            await L.clearToasts(win);
            await menuQuickPick(L, win, L.rowByName(tree, 'Client'), ['Add', 'Service Reference...'], /^OpenAPI/);
            await L.pickQuick(win, /^OpenAPI/);
            return form('Add OpenAPI Reference: Client');
        },
        finish: f => f.locator('.buttons button.primary').click(),
        build: () => dotnet(ctx, ['build', 'Client/Client.csproj', '-nologo']),
    };
}

export default {
    id: 'S-openapi', title: 'OpenAPI references: Visual Studio\'s, added from a URL and a file, configured, updated, removed',
    from: 'fixture:openapi',
    leaves: 'Client without references again, Legacy\'s weather.json updated',
    launch: { ownHome: true },
    steps: [
        {
            id: 'S-openapi.1', title: 'The documents served locally; Legacy\'s SourceUri points at the server', budget: 60,
            tour: { do: 'Serve the OpenAPI documents locally and point Legacy\'s reference at them.', expect: 'Legacy.csproj names the local address.' },
            run: async ctx => {
                await ensureServer();
                const csproj = ctx.at('Legacy/Legacy.csproj');
                writeFileSync(csproj, readFileSync(csproj, 'utf8').replace('http://127.0.0.1:9/weather.json', `${server.url}/weather.json`));
                await ctx.tree();
            },
            expect: [{ id: 'S-openapi.1/source-uri', check: async ctx => ({ ok: readIn(ctx, 'Legacy/Legacy.csproj').includes(`${server.url}/weather.json`), detail: readIn(ctx, 'Legacy/Legacy.csproj') }) }],
        },
        {
            id: 'S-openapi.2', title: "Legacy's Connected Services: weather.json (OpenAPI), its menu, double-click opens it, Update from Visual Studio's SourceUri", budget: 180,
            tour: { do: "Expand **Legacy > Connected Services**, open **weather.json (OpenAPI)**, then **Update OpenAPI Reference** on it.", expect: "The menu has Open, Update, Configure, View Generated Code and Remove; the update says \"1 schema changed (Forecast)\" and Visual Studio's item stays as it was.", doc: 'docs/connected-services.md' },
            run: async ctx => {
                const { win, tree, until, toastText, read, file, waitFile, rowNames, form, openAddForm, finish, build, expandPath, settle, rowsNamed, contextMenu, contextMenuOn, menuLabels, pickQuick, quickItems, modal, waitForToast, clearToasts, editorTabs, answerFileDialog, samePath } = await scope(ctx);
                await expandPath(win, tree, ['Shop', 'Legacy']);
                await settle(win, tree);
                await expandPath(win, tree, ['Connected Services']);
                ctx.record('legacy-s-connected-services-lists-weather', await until(async () => (await rowsNamed(tree, 'weather.json (OpenAPI)')).length === 1), JSON.stringify(await rowNames()));
                const labels = await menuLabels(win, tree, 'weather.json (OpenAPI)');
                await win.keyboard.press('Escape');
                ctx.record('its-menu-open-update-configure-view',
                    ['Open', 'Update OpenAPI Reference', 'Configure OpenAPI Reference...', 'View Generated Code', 'Remove OpenAPI Reference'].every(label => labels.includes(label)), JSON.stringify(labels));
                await (await rowsNamed(tree, 'weather.json (OpenAPI)'))[0].locator.dblclick();
                ctx.record('double-click-opens-weather-json', await until(async () => (await editorTabs(win)).includes('weather.json'), 10), JSON.stringify(await editorTabs(win)));
                await contextMenu(win, tree, 'weather.json (OpenAPI)', ['Update OpenAPI Reference']);
                const toast = await waitForToast(win, /weather\.json updated from/, 60);
                ctx.record('update-downloads-from-visual-studio-s', !!toast && /1 schema changed \(Forecast\)/.test(await toast.innerText()), await toastText());
                ctx.record('the-document-has-the-new-property', /summary/.test(await waitFile('Legacy/OpenAPIs/weather.json', text => /summary/.test(text))));
                const xml = read('Legacy/Legacy.csproj');
                ctx.record('visual-studio-s-item-is-unchanged', xml.includes(`<SourceUri>${server.url}/weather.json</SourceUri>`) && xml.includes('<Options>/GenerateClientInterfaces:true</Options>'), xml);
            },
            expect: recorded(['legacy-s-connected-services-lists-weather', 'its-menu-open-update-configure-view', 'double-click-opens-weather-json', 'update-downloads-from-visual-studio-s', 'the-document-has-the-new-property', 'visual-studio-s-item-is-unchanged']),
        },
        {
            id: 'S-openapi.3', title: "Add > Service Reference... > OpenAPI on Client: a web page refused in the form, then petstore.json from the URL", budget: 480,
            tour: { do: "On **Client**: **Add > Service Reference...**, **OpenAPI**; first an address that answers with a web page, then the petstore document's URL, class name PetsClient, **Finish**.", expect: "The web page is refused in the form; then OpenAPIs/petstore.json, the item with SourceUri, NSwag.ApiDescription.Client and Newtonsoft.Json, and Connected Services > petstore.json (OpenAPI) in the tree.", doc: 'docs/connected-services.md' },
            run: async ctx => {
                const { win, tree, until, toastText, read, file, waitFile, rowNames, form, openAddForm, finish, build, expandPath, settle, rowsNamed, contextMenu, contextMenuOn, menuLabels, pickQuick, quickItems, modal, waitForToast, clearToasts, editorTabs, answerFileDialog, samePath } = await scope(ctx);
                await expandPath(win, tree, ['Client']);
                await settle(win, tree);
                const kinds = await menuQuickPick(ctx.L, win, ctx.L.rowByName(tree, 'Client'), ['Add', 'Service Reference...'], /^OpenAPI/);
                ctx.record('add-service-reference-offers-wcf-web', ['WCF Web Service', 'gRPC', 'OpenAPI'].every(kind => kinds.some(item => item.startsWith(kind))), JSON.stringify(kinds));
                await pickQuick(win, /^OpenAPI/);
                let f = await form('Add OpenAPI Reference: Client');
                ctx.record('the-namespace-starts-as-the-project', await f.locator('#namespace').inputValue() === 'Client');
                await f.locator('#source').fill(`${server.url}/page`);
                await finish(f);
                await f.locator('[role=alert]').waitFor({ timeout: 30000 }).catch(() => {});
                const refusal = await f.locator('[role=alert]').innerText().catch(() => '');
                ctx.record('a-web-page-is-refused-in', /web page/.test(refusal) && !/OpenApiReference/.test(read('Client/Client.csproj')), refusal);
                await f.locator('#source').fill(`${server.url}/swagger/v1/petstore.json`);
                await f.locator('#class-name').fill('PetsClient');
                await finish(f);
                ctx.record('the-reference-is-added', !!await waitForToast(win, /OpenAPI reference petstore\.json added/, 300), await toastText());
                const xml = await waitFile('Client/Client.csproj', text => /Newtonsoft\.Json/.test(text));
                ctx.record('client-csproj-gets-visual-studio-s', xml.includes('<OpenApiReference Include="OpenAPIs\\petstore.json" CodeGenerator="NSwagCSharp" Namespace="Client" ClassName="PetsClient">')
                    && xml.includes(`<SourceUri>${server.url}/swagger/v1/petstore.json</SourceUri>`), xml);
                ctx.record('nswag-apidescription-client-private-and-newtonsoft', /Include="NSwag\.ApiDescription\.Client"[\s\S]{0,300}PrivateAssets/.test(xml)
                    && /Include="Newtonsoft\.Json"/.test(xml) && !/Microsoft\.Extensions\.ApiDescription\.Client/.test(xml), xml);
                ctx.record('the-document-is-in-openapis', read('Client/OpenAPIs/petstore.json') === petsV1);
                ctx.record('the-tab-closed', !(await editorTabs(win)).some(tab => /Add OpenAPI Reference/.test(tab)), JSON.stringify(await editorTabs(win)));
                ctx.record('the-tree-shows-client-connected-services', await until(async () => (await rowsNamed(tree, 'Connected Services')).length === 2, 40));
                await expandPath(win, tree, ['Connected Services']);
                ctx.record('with-petstore-json-openapi', await until(async () => (await rowsNamed(tree, 'petstore.json (OpenAPI)')).length === 1, 20), JSON.stringify(await rowNames()));
            },
            expect: recorded(['add-service-reference-offers-wcf-web', 'the-namespace-starts-as-the-project', 'a-web-page-is-refused-in', 'the-reference-is-added', 'client-csproj-gets-visual-studio-s', 'nswag-apidescription-client-private-and-newtonsoft', 'the-document-is-in-openapis', 'the-tab-closed', 'the-tree-shows-client-connected-services', 'with-petstore-json-openapi']),
        },
        {
            id: 'S-openapi.4', title: "Configure OpenAPI Reference...: the stored values, the namespace changed in place; dotnet build generates the client; View Generated Code", budget: 420,
            tour: { do: "**Configure OpenAPI Reference...** on petstore.json, namespace Client.Pets, **Finish**; build Client; **View Generated Code**.", expect: "The form shows the stored values with the source read-only; the namespace changes in place; the client builds; obj/petstoreClient.cs opens.", doc: 'docs/connected-services.md' },
            run: async ctx => {
                const { win, tree, until, toastText, read, file, waitFile, rowNames, form, openAddForm, finish, build, expandPath, settle, rowsNamed, contextMenu, contextMenuOn, menuLabels, pickQuick, quickItems, modal, waitForToast, clearToasts, editorTabs, answerFileDialog, samePath } = await scope(ctx);
                await clearToasts(win);
                await contextMenu(win, tree, 'petstore.json (OpenAPI)', ['Configure OpenAPI Reference...']);
                const f = await form('Configure OpenAPI Reference: petstore.json');
                ctx.record('the-form-shows-the-stored-values', await f.locator('#class-name').inputValue() === 'PetsClient'
                    && await f.locator('#source').inputValue() === `${server.url}/swagger/v1/petstore.json` && await f.locator('#source').getAttribute('readonly') !== null);
                await f.locator('#namespace').fill('Client.Pets');
                await finish(f);
                ctx.record('configured', !!await waitForToast(win, /OpenAPI reference petstore\.json configured/, 120), await toastText());
                const xml = await waitFile('Client/Client.csproj', text => /Namespace="Client\.Pets"/.test(text));
                ctx.record('the-namespace-is-changed-in-place', xml.includes('CodeGenerator="NSwagCSharp" Namespace="Client.Pets" ClassName="PetsClient">') && xml.includes('<SourceUri>'), xml);

                writeFileSync(file('Client/Program.cs'), 'var client = new Client.Pets.PetsClient("http://localhost:5000", new HttpClient());\nConsole.WriteLine(client.GetType().Name);\n');
                const out = await build();
                ctx.record('dotnet-build-generates-the-client-and', /Build succeeded/.test(out) && /\b0 Warning\(s\)/.test(out) && existsSync(file('Client/obj/petstoreClient.cs')), out.slice(-1500));
                await contextMenu(win, tree, 'petstore.json (OpenAPI)', ['View Generated Code']);
                ctx.record('view-generated-code-opens-obj-petstoreclient', await until(async () => (await editorTabs(win)).includes('petstoreClient.cs'), 15), JSON.stringify(await editorTabs(win)));
            },
            expect: recorded(['the-form-shows-the-stored-values', 'configured', 'the-namespace-is-changed-in-place', 'dotnet-build-generates-the-client-and', 'view-generated-code-opens-obj-petstoreclient']),
        },
        {
            id: 'S-openapi.5', title: "Update OpenAPI Reference after the document changed: the added operation named, Show Changes, then up to date", budget: 360,
            tour: { do: "Change the served document (a POST /pets), **Update OpenAPI Reference**, **Show Changes**, update again.", expect: "\"1 operation added (POST /pets)\", the diff opens, the second update says it is up to date, the client has AddPet.", doc: 'docs/connected-services.md' },
            run: async ctx => {
                const { win, tree, until, toastText, read, file, waitFile, rowNames, form, openAddForm, finish, build, expandPath, settle, rowsNamed, contextMenu, contextMenuOn, menuLabels, pickQuick, quickItems, modal, waitForToast, clearToasts, editorTabs, answerFileDialog, samePath } = await scope(ctx);
                await clearToasts(win);
                pets = JSON.stringify(v2, null, 2);
                await contextMenu(win, tree, 'petstore.json (OpenAPI)', ['Update OpenAPI Reference']);
                const toast = await waitForToast(win, /petstore\.json updated from/, 60);
                ctx.record('update-says-which-operation-was-added', !!toast && /1 operation added \(POST \/pets\)/.test(await toast.innerText()), await toastText());
                ctx.record('the-document-is-the-new-one', /AddPet/.test(await waitFile('Client/OpenAPIs/petstore.json', text => /AddPet/.test(text))));
                if (toast) {
                    await toast.getByRole('button', { name: 'Show Changes' }).click();
                    ctx.record('show-changes-opens-the-diff', await until(async () => (await editorTabs(win)).some(tab => /petstore\.json \(before the update\)/.test(tab)), 15), JSON.stringify(await editorTabs(win)));
                }
                await clearToasts(win);
                await contextMenu(win, tree, 'petstore.json (OpenAPI)', ['Update OpenAPI Reference']);
                ctx.record('again-up-to-date', !!await waitForToast(win, /petstore\.json is up to date/, 60), await toastText());
                const out = await build();
                ctx.record('the-client-is-generated-again-with', /Build succeeded/.test(out) && /AddPet/.test(read('Client/obj/petstoreClient.cs')), out.slice(-800));
            },
            expect: recorded(['update-says-which-operation-was-added', 'the-document-is-the-new-one', 'show-changes-opens-the-diff', 'again-up-to-date', 'the-client-is-generated-again-with']),
        },
        {
            id: 'S-openapi.6', title: "Add an OpenAPI reference from a YAML file outside the project: the same name refused, linked into OpenAPIs, both clients build", budget: 420,
            tour: { do: "**Add > Service Reference... > OpenAPI**, **File**, **Browse...** api/petstore.json (refused: the name is taken), then api/inventory.yaml as InventoryClient.", expect: "The same name is refused; inventory.yaml is linked into OpenAPIs in the namespace Client.Pets, has no Update, and both clients build.", doc: 'docs/connected-services.md' },
            run: async ctx => {
                const { win, tree, until, toastText, read, file, waitFile, rowNames, form, openAddForm, finish, build, expandPath, settle, rowsNamed, contextMenu, contextMenuOn, menuLabels, pickQuick, quickItems, modal, waitForToast, clearToasts, editorTabs, answerFileDialog, samePath } = await scope(ctx);
                let f = await openAddForm();
                await f.locator('#kind-file').check();
                await f.getByRole('button', { name: 'Browse...' }).click();
                await answerFileDialog(win, file('api/petstore.json'));
                await f.locator('#source').waitFor();
                ctx.record('browse-puts-the-chosen-file-in', await until(async () => samePath(await f.locator('#source').inputValue({ timeout: 5000 }), file('api/petstore.json')), 10),
                    `${await f.locator('#source').inputValue({ timeout: 5000 }).catch(e => e.message)} (expected ${file('api/petstore.json')})`);
                await finish(f);
                await f.locator('[role=alert]').waitFor({ timeout: 30000 }).catch(() => {});
                ctx.record('a-file-of-the-same-name', /already taken/.test(await f.locator('[role=alert]').innerText().catch(() => '')));
                ctx.record('the-namespace-starts-as-the-first', await f.locator('#namespace').inputValue() === 'Client.Pets');
                await f.locator('#source').fill(file('api/inventory.yaml'));
                await f.locator('#class-name').fill('InventoryClient');
                await finish(f);
                ctx.record('the-yaml-file-is-added', !!await waitForToast(win, /OpenAPI reference inventory\.yaml added/, 120), await toastText());
                const xml = await waitFile('Client/Client.csproj', text => /inventory\.yaml/.test(text));
                ctx.record('linked-into-openapis-no-sourceuri', xml.includes('<OpenApiReference Include="..\\api\\inventory.yaml" CodeGenerator="NSwagCSharp" Namespace="Client.Pets" ClassName="InventoryClient" Link="OpenAPIs\\inventory.yaml" />'), xml);
                ctx.record('the-tree-lists-it', await until(async () => (await rowsNamed(tree, 'inventory.yaml (OpenAPI)')).length === 1, 30), JSON.stringify(await rowNames()));
                const labels = await menuLabels(win, tree, 'inventory.yaml (OpenAPI)');
                await win.keyboard.press('Escape');
                ctx.record('a-reference-from-a-file-has', !labels.includes('Update OpenAPI Reference') && labels.includes('Remove OpenAPI Reference'), JSON.stringify(labels));
                const out = await build();
                ctx.record('both-clients-build', /Build succeeded/.test(out) && existsSync(file('Client/obj/inventoryClient.cs')), out.slice(-800));
            },
            expect: recorded(['browse-puts-the-chosen-file-in', 'a-file-of-the-same-name', 'the-namespace-starts-as-the-first', 'the-yaml-file-is-added', 'linked-into-openapis-no-sourceuri', 'the-tree-lists-it', 'a-reference-from-a-file-has', 'both-clients-build']),
        },
        {
            id: 'S-openapi.7', title: "Remove OpenAPI Reference: the file reference, then the last one (document and NSwag go, Newtonsoft.Json stays)", budget: 300,
            tour: { do: "**Remove OpenAPI Reference** on inventory.yaml, then on petstore.json.", expect: "Each asks first; the last removal deletes the downloaded document and NSwag, keeps Newtonsoft.Json, and Connected Services leaves Client.", doc: 'docs/connected-services.md' },
            run: async ctx => {
                const { win, tree, until, toastText, read, file, waitFile, rowNames, form, openAddForm, finish, build, expandPath, settle, rowsNamed, contextMenu, contextMenuOn, menuLabels, pickQuick, quickItems, modal, waitForToast, clearToasts, editorTabs, answerFileDialog, samePath } = await scope(ctx);
                await clearToasts(win);
                await contextMenuOn(win, (await rowsNamed(tree, 'inventory.yaml (OpenAPI)'))[0].locator, ['Remove OpenAPI Reference']);
                let ask = await modal(win);
                ctx.record('remove-asks-the-file-and-the', !!ask && /Remove the OpenAPI reference 'inventory\.yaml'/.test(ask.text) && /inventory\.yaml and the packages stay/.test(ask.text), ask?.text);
                if (ask) await ask.press('Remove');
                let xml = await waitFile('Client/Client.csproj', text => !/inventory\.yaml/.test(text));
                ctx.record('the-item-leaves-the-file-and', !/inventory\.yaml/.test(xml) && existsSync(file('api/inventory.yaml')) && /NSwag\.ApiDescription\.Client/.test(xml), xml);

                await contextMenuOn(win, (await rowsNamed(tree, 'petstore.json (OpenAPI)'))[0].locator, ['Remove OpenAPI Reference']);
                ask = await modal(win);
                ctx.record('the-last-one-the-question-names', !!ask && /downloaded OpenAPIs.petstore\.json is deleted/.test(ask.text) && /NSwag\.ApiDescription\.Client is removed/.test(ask.text) && /Newtonsoft\.Json stays/.test(ask.text), ask?.text);
                if (ask) await ask.press('Remove');
                xml = await waitFile('Client/Client.csproj', text => !/OpenApiReference|NSwag/.test(text), 120);
                ctx.record('the-item-and-nswag-leave-newtonsoft', !/OpenApiReference/.test(xml) && !/NSwag/.test(xml) && /Newtonsoft\.Json/.test(xml) && !existsSync(file('Client/OpenAPIs/petstore.json')), xml);
                ctx.record('client-s-connected-services-leaves-the', await until(async () => (await rowsNamed(tree, 'Connected Services')).length === 1, 40), JSON.stringify(await rowNames()));
            },
            expect: recorded(['remove-asks-the-file-and-the', 'the-item-leaves-the-file-and', 'the-last-one-the-question-names', 'the-item-and-nswag-leave-newtonsoft', 'client-s-connected-services-leaves-the']),
        },
        {
            id: 'S-openapi.8', title: 'Clean-up: the local server stopped', budget: 30,
            tour: { do: 'Stop serving the documents.', expect: 'Nothing listens on the address any more.' },
            run: async () => { server?.close(); server = undefined; },
            expect: [{ id: 'S-openapi.8/stopped', check: async () => ({ ok: server === undefined }) }],
        },
    ],
};
