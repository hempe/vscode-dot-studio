// OpenAPI references (1.7) through the real UI on a copy of src/__fixtures__/openapi: Client (net10.0, no references) and Legacy (an
// OpenAPI reference as Visual Studio writes it: <SourceUri> and <Options> children, Microsoft.Extensions.ApiDescription.Client, NSwag,
// Newtonsoft.Json), the documents served by a local HTTP server:
// - the tree: Legacy's Connected Services lists weather.json (OpenAPI); its menu (Open, Update, Configure, View Generated Code, Remove);
//   double-click opens the document; Update of Visual Studio's reference from its SourceUri says what changed
// - Add > Service Reference... offers WCF Web Service, gRPC and OpenAPI; OpenAPI opens the form; an HTML answer is refused in the form
//   (nothing written); from the URL: OpenAPIs/petstore.json, the item with <SourceUri>, NSwag.ApiDescription.Client (PrivateAssets) and
//   Newtonsoft.Json, not Microsoft.Extensions.ApiDescription.Client; the tree shows Connected Services > petstore.json (OpenAPI)
// - Configure: the form with the stored values, the source read-only; Finish changes the namespace in place
// - dotnet build generates the client (obj/petstoreClient.cs) and Program.cs using it compiles; View Generated Code opens it
// - Update after the server's document changed: the message names the added operation, Show Changes opens the diff; again: up to date
// - from a file outside the project (YAML): linked into OpenAPIs, in the first reference's namespace; the same name as another reference is refused; both clients build
// - Remove: the file reference (the file and packages stay), then the last one (the downloaded document and NSwag go, Newtonsoft.Json
//   stays, Connected Services leaves the tree)
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, rowsNamed, contextMenu, contextMenuOn, menuLabels, pickQuick, quickItems,
    modal, waitForToast, clearToasts, editorTabs, answerFileDialog, sh, part, settle, startServer, check, findFrame, samePath
} from './lib.mjs';

const ws = prepareFixture('openapi');
const file = p => join(ws.folder, p);
const read = p => { try { return readFileSync(file(p), 'utf8'); } catch { return ''; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** WINDOWS FILE RULE: a written file is read until it has what is expected, 30 s at most */
async function waitFile(p, ok, seconds = 30) {
    for (let i = 0; i < seconds * 2; i++) {
        const text = read(p);
        if (text && ok(text)) return text;
        await sleep(500);
    }
    return read(p);
}

const petsV1 = readFileSync(file('api/petstore.json'), 'utf8');
const v2 = JSON.parse(petsV1);
v2.paths['/pets'].post = { operationId: 'AddPet', responses: { 201: { description: 'Created' } } };
let pets = petsV1;
const weatherV2 = JSON.parse(read('Legacy/OpenAPIs/weather.json'));
weatherV2.components.schemas.Forecast.properties.summary = { type: 'string' };
const server = await startServer((req, res) => {
    if (req.url.startsWith('/page')) {
        res.setHeader('content-type', 'text/html');
        res.end('<!DOCTYPE html><html><body><form>Sign in</form></body></html>');
        return;
    }
    res.setHeader('content-type', 'application/json');
    res.end(req.url.startsWith('/weather') ? JSON.stringify(weatherV2, null, 2) : pets);
});
writeFileSync(file('Legacy/Legacy.csproj'), read('Legacy/Legacy.csproj').replace('http://127.0.0.1:9/weather.json', `${server.url}/weather.json`));

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    const toastText = async () => JSON.stringify(await win.locator('.notification-toast').allInnerTexts());
    const rowNames = () => tree.locator('.tree-node').allTextContents().then(names => names.map(name => name.trim()));
    const form = async title => {
        const f = await findFrame(win, new RegExp(`${title}[\\s\\S]*Code generation language`), 60);
        if (!f) throw new Error(`the form "${title}" did not show`);
        await f.locator('#namespace').waitFor({ timeout: 10000 });
        return f;
    };
    const openAddForm = async () => {
        await clearToasts(win);
        await contextMenu(win, tree, 'Client', ['Add', 'Service Reference...']);
        await pickQuick(win, /^OpenAPI/);
        return form('Add OpenAPI Reference: Client');
    };
    const finish = f => f.locator('.buttons button.primary').click();

    await part('tree and Visual Studio\'s reference', async () => {
        await expandPath(win, tree, ['Shop', 'Legacy']);
        await settle(win, tree);
        await expandPath(win, tree, ['Connected Services']);
        check('Legacy\'s Connected Services lists weather.json (OpenAPI)', await until(async () => (await rowsNamed(tree, 'weather.json (OpenAPI)')).length === 1), JSON.stringify(await rowNames()));
        const labels = await menuLabels(win, tree, 'weather.json (OpenAPI)');
        await win.keyboard.press('Escape');
        check('its menu: Open, Update, Configure, View Generated Code, Remove',
            ['Open', 'Update OpenAPI Reference', 'Configure OpenAPI Reference...', 'View Generated Code', 'Remove OpenAPI Reference'].every(label => labels.includes(label)), JSON.stringify(labels));
        await (await rowsNamed(tree, 'weather.json (OpenAPI)'))[0].locator.dblclick();
        check('double-click opens weather.json', await until(async () => (await editorTabs(win)).includes('weather.json'), 10), JSON.stringify(await editorTabs(win)));
        await contextMenu(win, tree, 'weather.json (OpenAPI)', ['Update OpenAPI Reference']);
        const toast = await waitForToast(win, /weather\.json updated from/, 60);
        check('Update downloads from Visual Studio\'s SourceUri and says what changed', !!toast && /1 schema changed \(Forecast\)/.test(await toast.innerText()), await toastText());
        check('the document has the new property', /summary/.test(await waitFile('Legacy/OpenAPIs/weather.json', text => /summary/.test(text))));
        const xml = read('Legacy/Legacy.csproj');
        check('Visual Studio\'s item is unchanged', xml.includes(`<SourceUri>${server.url}/weather.json</SourceUri>`) && xml.includes('<Options>/GenerateClientInterfaces:true</Options>'), xml);
    });

    await part('add from a URL', async () => {
        await expandPath(win, tree, ['Client']);
        await settle(win, tree);
        await contextMenu(win, tree, 'Client', ['Add', 'Service Reference...']);
        const kinds = await quickItems(win);
        check('Add Service Reference... offers WCF Web Service, gRPC and OpenAPI', ['WCF Web Service', 'gRPC', 'OpenAPI'].every(kind => kinds.some(item => item.startsWith(kind))), JSON.stringify(kinds));
        await pickQuick(win, /^OpenAPI/);
        let f = await form('Add OpenAPI Reference: Client');
        check('the namespace starts as the project\'s', await f.locator('#namespace').inputValue() === 'Client');
        await f.locator('#source').fill(`${server.url}/page`);
        await finish(f);
        await f.locator('[role=alert]').waitFor({ timeout: 30000 }).catch(() => {});
        const refusal = await f.locator('[role=alert]').innerText().catch(() => '');
        check('a web page is refused in the form, nothing written', /web page/.test(refusal) && !/OpenApiReference/.test(read('Client/Client.csproj')), refusal);
        await f.locator('#source').fill(`${server.url}/swagger/v1/petstore.json`);
        await f.locator('#class-name').fill('PetsClient');
        await finish(f);
        check('the reference is added', !!await waitForToast(win, /OpenAPI reference petstore\.json added/, 300), await toastText());
        const xml = await waitFile('Client/Client.csproj', text => /Newtonsoft\.Json/.test(text));
        check('Client.csproj gets Visual Studio\'s item with SourceUri', xml.includes('<OpenApiReference Include="OpenAPIs\\petstore.json" CodeGenerator="NSwagCSharp" Namespace="Client" ClassName="PetsClient">')
            && xml.includes(`<SourceUri>${server.url}/swagger/v1/petstore.json</SourceUri>`), xml);
        check('NSwag.ApiDescription.Client (private) and Newtonsoft.Json, not the deprecated package', /Include="NSwag\.ApiDescription\.Client"[\s\S]{0,300}PrivateAssets/.test(xml)
            && /Include="Newtonsoft\.Json"/.test(xml) && !/Microsoft\.Extensions\.ApiDescription\.Client/.test(xml), xml);
        check('the document is in OpenAPIs', read('Client/OpenAPIs/petstore.json') === petsV1);
        check('the tab closed', !(await editorTabs(win)).some(tab => /Add OpenAPI Reference/.test(tab)), JSON.stringify(await editorTabs(win)));
        check('the tree shows Client > Connected Services > petstore.json (OpenAPI)', await until(async () => (await rowsNamed(tree, 'Connected Services')).length === 2, 40));
        await expandPath(win, tree, ['Connected Services']);
        check('with petstore.json (OpenAPI)', await until(async () => (await rowsNamed(tree, 'petstore.json (OpenAPI)')).length === 1, 20), JSON.stringify(await rowNames()));
    });

    await part('configure, build, view generated code', async () => {
        await clearToasts(win);
        await contextMenu(win, tree, 'petstore.json (OpenAPI)', ['Configure OpenAPI Reference...']);
        const f = await form('Configure OpenAPI Reference: petstore.json');
        check('the form shows the stored values, the source read-only', await f.locator('#class-name').inputValue() === 'PetsClient'
            && await f.locator('#source').inputValue() === `${server.url}/swagger/v1/petstore.json` && await f.locator('#source').getAttribute('readonly') !== null);
        await f.locator('#namespace').fill('Client.Pets');
        await finish(f);
        check('configured', !!await waitForToast(win, /OpenAPI reference petstore\.json configured/, 120), await toastText());
        const xml = await waitFile('Client/Client.csproj', text => /Namespace="Client\.Pets"/.test(text));
        check('the namespace is changed in place, SourceUri kept', xml.includes('CodeGenerator="NSwagCSharp" Namespace="Client.Pets" ClassName="PetsClient">') && xml.includes('<SourceUri>'), xml);

        writeFileSync(file('Client/Program.cs'), 'var client = new Client.Pets.PetsClient("http://localhost:5000", new HttpClient());\nConsole.WriteLine(client.GetType().Name);\n');
        const out = await sh(ws, 'dotnet build Client/Client.csproj -nologo 2>&1');
        check('dotnet build generates the client and Program.cs using it compiles, without warnings', /Build succeeded/.test(out) && /\b0 Warning\(s\)/.test(out) && existsSync(file('Client/obj/petstoreClient.cs')), out.slice(-1500));
        await contextMenu(win, tree, 'petstore.json (OpenAPI)', ['View Generated Code']);
        check('View Generated Code opens obj/petstoreClient.cs', await until(async () => (await editorTabs(win)).includes('petstoreClient.cs'), 15), JSON.stringify(await editorTabs(win)));
    });

    await part('update', async () => {
        await clearToasts(win);
        pets = JSON.stringify(v2, null, 2);
        await contextMenu(win, tree, 'petstore.json (OpenAPI)', ['Update OpenAPI Reference']);
        const toast = await waitForToast(win, /petstore\.json updated from/, 60);
        check('Update says which operation was added', !!toast && /1 operation added \(POST \/pets\)/.test(await toast.innerText()), await toastText());
        check('the document is the new one', /AddPet/.test(await waitFile('Client/OpenAPIs/petstore.json', text => /AddPet/.test(text))));
        if (toast) {
            await toast.getByRole('button', { name: 'Show Changes' }).click();
            check('Show Changes opens the diff', await until(async () => (await editorTabs(win)).some(tab => /petstore\.json \(before the update\)/.test(tab)), 15), JSON.stringify(await editorTabs(win)));
        }
        await clearToasts(win);
        await contextMenu(win, tree, 'petstore.json (OpenAPI)', ['Update OpenAPI Reference']);
        check('again: up to date', !!await waitForToast(win, /petstore\.json is up to date/, 60), await toastText());
        const out = await sh(ws, 'dotnet build Client/Client.csproj -nologo 2>&1');
        check('the client is generated again with AddPet', /Build succeeded/.test(out) && /AddPet/.test(read('Client/obj/petstoreClient.cs')), out.slice(-800));
    });

    await part('add from a file', async () => {
        let f = await openAddForm();
        await f.locator('#kind-file').check();
        await f.getByRole('button', { name: 'Browse...' }).click();
        await answerFileDialog(win, file('api/petstore.json'));
        await f.locator('#source').waitFor();
        check('Browse... puts the chosen file in the form', await until(async () => samePath(await f.locator('#source').inputValue({ timeout: 5000 }), file('api/petstore.json')), 10),
            `${await f.locator('#source').inputValue({ timeout: 5000 }).catch(e => e.message)} (expected ${file('api/petstore.json')})`);
        await finish(f);
        await f.locator('[role=alert]').waitFor({ timeout: 30000 }).catch(() => {});
        check('a file of the same name as the downloaded one is refused', /already taken/.test(await f.locator('[role=alert]').innerText().catch(() => '')));
        check("the namespace starts as the first reference's (NSwag's ApiException is only in its client)", await f.locator('#namespace').inputValue() === 'Client.Pets');
        await f.locator('#source').fill(file('api/inventory.yaml'));
        await f.locator('#class-name').fill('InventoryClient');
        await finish(f);
        check('the YAML file is added', !!await waitForToast(win, /OpenAPI reference inventory\.yaml added/, 120), await toastText());
        const xml = await waitFile('Client/Client.csproj', text => /inventory\.yaml/.test(text));
        check('linked into OpenAPIs, no SourceUri', xml.includes('<OpenApiReference Include="..\\api\\inventory.yaml" CodeGenerator="NSwagCSharp" Namespace="Client.Pets" ClassName="InventoryClient" Link="OpenAPIs\\inventory.yaml" />'), xml);
        check('the tree lists it', await until(async () => (await rowsNamed(tree, 'inventory.yaml (OpenAPI)')).length === 1, 30), JSON.stringify(await rowNames()));
        const labels = await menuLabels(win, tree, 'inventory.yaml (OpenAPI)');
        await win.keyboard.press('Escape');
        check('a reference from a file has no Update', !labels.includes('Update OpenAPI Reference') && labels.includes('Remove OpenAPI Reference'), JSON.stringify(labels));
        const out = await sh(ws, 'dotnet build Client/Client.csproj -nologo 2>&1');
        check('both clients build', /Build succeeded/.test(out) && existsSync(file('Client/obj/inventoryClient.cs')), out.slice(-800));
    });

    await part('remove', async () => {
        await clearToasts(win);
        await contextMenuOn(win, (await rowsNamed(tree, 'inventory.yaml (OpenAPI)'))[0].locator, ['Remove OpenAPI Reference']);
        let ask = await modal(win);
        check('Remove asks; the file and the packages stay', !!ask && /Remove the OpenAPI reference 'inventory\.yaml'/.test(ask.text) && /inventory\.yaml and the packages stay/.test(ask.text), ask?.text);
        if (ask) await ask.press('Remove');
        let xml = await waitFile('Client/Client.csproj', text => !/inventory\.yaml/.test(text));
        check('the item leaves, the file and NSwag stay', !/inventory\.yaml/.test(xml) && existsSync(file('api/inventory.yaml')) && /NSwag\.ApiDescription\.Client/.test(xml), xml);

        await contextMenuOn(win, (await rowsNamed(tree, 'petstore.json (OpenAPI)'))[0].locator, ['Remove OpenAPI Reference']);
        ask = await modal(win);
        check('the last one: the question names the document and NSwag', !!ask && /downloaded OpenAPIs.petstore\.json is deleted/.test(ask.text) && /NSwag\.ApiDescription\.Client is removed/.test(ask.text) && /Newtonsoft\.Json stays/.test(ask.text), ask?.text);
        if (ask) await ask.press('Remove');
        xml = await waitFile('Client/Client.csproj', text => !/OpenApiReference|NSwag/.test(text), 120);
        check('the item and NSwag leave, Newtonsoft.Json stays, the document is deleted', !/OpenApiReference/.test(xml) && !/NSwag/.test(xml) && /Newtonsoft\.Json/.test(xml) && !existsSync(file('Client/OpenAPIs/petstore.json')), xml);
        check('Client\'s Connected Services leaves the tree', await until(async () => (await rowsNamed(tree, 'Connected Services')).length === 1, 40), JSON.stringify(await rowNames()));
    });
} finally {
    await app.close();
    server.close();
}
