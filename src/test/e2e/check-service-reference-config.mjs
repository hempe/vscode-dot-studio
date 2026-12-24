// Configure Service Reference... (1.7) through the real UI on a copy of src/__fixtures__/service-reference-config: a net10.0 Client with a
// WCF reference Visual Studio made (Catalog: byte order mark, CRLF, GettingStartedDocument, an unknown key, a further input and a second
// namespace mapping), one made with the dotnet-svcutil command (CatalogCli, dotnet-svcutil.params.json), a gRPC reference and a project
// reference to Contracts (a data contract Product the service also has). Each Finish runs the real dotnet-svcutil and the client is built:
// - the menu: on both WCF reference folders, not on Connected Services or the gRPC reference
// - the tab opens with the stored values, opening it twice shows one tab, Cancel writes nothing; the address and namespace checks
// - without dotnet-svcutil: the install question; declined, the tab stays usable; installed, Finish generates: the tab closes, the
//   message, the WCF packages added, the options and the file's other entries, byte order mark and CRLF kept, the project's framework
// - each flag on and off (internal classes, synchronous methods, message contracts) in the file and in Reference.cs
// - collection types (List<T>, an array); the lists offer only what svcutil can load; a stored ObservableCollection<T> stays as an extra
//   choice and makes svcutil fail: the tab stays open, nothing changes
// - type reuse All, Specified (the Contracts assembly) and none, with Product reused or generated; with reuse on, Finish builds the project
//   first when its build output is older than a source (a build that fails stops Finish, nothing generated)
// - Finish twice runs dotnet-svcutil once; Browse... for a WSDL elsewhere (copied in with its schema); a URL; the params.json format
// Runs with a throwaway HOME (dotnet-svcutil and the packages are downloaded into it).
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, rowInfo, contextMenu, menuLabels, answerFileDialog, modal, waitForToast, clearToasts,
    isolateHome, sh, part, settle, check, findFrame, editorTabs, startServer, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const ws = prepareFixture('service-reference-config');
isolateHome(ws);
const ref = 'Client/Connected Services/Catalog';
const cli = 'Client/Connected Services/CatalogCli';
const file = p => join(ws.folder, p);
const read = p => { try { return readFileSync(file(p), 'utf8'); } catch { return ''; } };
const json = p => { try { return JSON.parse(read(p).replace(/^﻿/, '')); } catch { return undefined; } };
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** WINDOWS FILE RULE: a written file is read until it has what is expected (it can be empty or busy for a moment), 30 s at most */
async function waitFile(p, ok, seconds = 30) {
    for (let i = 0; i < seconds * 2; i++) {
        const text = read(p);
        if (text && ok(text)) return text;
        await sleep(500);
    }
    return read(p);
}
const build = async () => {
    const out = await sh(ws, 'dotnet build Client/Client.csproj 2>&1');
    return { ok: /Build succeeded/.test(out) && !/\b[1-9]\d* Error\(s\)/.test(out), out: out.slice(-1500) };
};

const server = await startServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/xml' });
    res.end(readFileSync(join(ws.folder, ref, 'Catalog.wsdl')));
});

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await Promise.resolve().then(fn).catch(() => false)) return true; await win.waitForTimeout(500); } return false; };
    const toastText = async () => JSON.stringify(await win.locator('.notification-toast').allInnerTexts());
    await expandPath(win, tree, ['Shop', 'Client', 'Connected Services']);
    await settle(win, tree);

    const tabTitle = name => `Configure Service Reference: ${name}`;
    /** Opens the tab of a reference and waits for its form */
    const openConfig = async name => {
        await contextMenu(win, tree, name, ['Configure Service Reference...']);
        const f = await findFrame(win, new RegExp(`Configure Service Reference: ${name}\\s+Service Endpoint[\\s\\S]*Client Options`), 60);
        if (!f) throw new Error(`the tab of ${name} did not show its form`);
        await f.locator('#address').waitFor({ timeout: 10000 });
        return f;
    };
    const choose = async (f, id, option) => {
        await f.locator(`#${id}`).click();
        await f.getByRole('option', { name: option, exact: true }).click();
    };
    const finishButton = f => f.locator('.buttons button.primary');
    /** Finish, then the message (updated or failed) */
    const finish = async (f, name = 'Catalog', seconds = 400) => {
        // a toast left over covers the buttons at the bottom of a small window (Windows CI, 1024x720)
        await clearToasts(win);
        await finishButton(f).click();
        return waitForToast(win, new RegExp(`Service reference ${name} updated|Updating service reference ${name} failed`), seconds);
    };
    const tabOpen = async name => (await editorTabs(win)).some(t => t === tabTitle(name));

    await part('menu', async () => {
        for (const name of ['Catalog', 'CatalogCli']) {
            const labels = await menuLabels(win, tree, name);
            check(`${name}: Update, Configure Service Reference..., Remove`,
                labels.indexOf('Configure Service Reference...') === labels.indexOf('Update Service Reference') + 1
                && labels.indexOf('Remove Service Reference') === labels.indexOf('Configure Service Reference...') + 1, JSON.stringify(labels));
        }
        for (const name of ['Connected Services', 'greet.proto (Client)']) {
            const labels = await menuLabels(win, tree, name);
            check(`not on ${name}`, labels.length > 0 && !labels.includes('Configure Service Reference...'), JSON.stringify(labels));
        }
    });

    await part('opens with the stored values; one tab; Cancel writes nothing', async () => {
        const before = read(`${ref}/ConnectedService.json`);
        const f = await openConfig('Catalog');
        check('the address and the namespace (`*, X`)', await f.locator('#address').inputValue() === 'Catalog.wsdl' && await f.locator('#namespace').inputValue() === 'Client.Catalog');
        check('Internal (internalTypeAccess), no message contracts, no synchronous operations',
            /Internal/.test(await f.locator('#access').innerText()) && !await f.locator('#message-contract').isChecked() && !await f.locator('#sync').isChecked());
        check('the collection types', /List`1/.test(await f.locator('#collection-type').innerText()) && /Dictionary`2/.test(await f.locator('#dictionary-type').innerText()));
        check('reuse without a stored mode and without references: All', await f.locator('#reuse').isChecked() && await f.locator('#reuse-all').isChecked());
        check('the reuse list shows the project reference Contracts', await f.getByLabel('Contracts', { exact: true }).count() === 1, await f.locator('ul.names').innerText().catch(() => ''));
        await contextMenu(win, tree, 'Catalog', ['Configure Service Reference...']);
        await win.waitForTimeout(1500); // deliberate: opening it again must NOT add a second tab; one would appear within this
        check('opening it again shows the same tab', (await editorTabs(win)).filter(t => t === tabTitle('Catalog')).length === 1, JSON.stringify(await editorTabs(win)));
        await f.locator('#namespace').fill('Changed.Ns');
        await f.getByRole('button', { name: 'Cancel' }).click();
        check('Cancel closes the tab', await until(async () => !await tabOpen('Catalog'), 10), JSON.stringify(await editorTabs(win)));
        check('and writes nothing', read(`${ref}/ConnectedService.json`) === before);
    });

    await part('address and namespace checks', async () => {
        const before = read(`${ref}/ConnectedService.json`);
        const f = await openConfig('Catalog');
        const problem = async () => (await f.locator('.problem').allInnerTexts()).join(' | ');
        await f.locator('#address').fill('');
        check('an empty address: says so, Finish disabled', /Enter the address/.test(await problem()) && await finishButton(f).isDisabled(), await problem());
        await f.locator('#address').fill('ftp://example.com/Catalog.wsdl');
        check('a URL that is not http(s): says so, Finish disabled', /http\(s\) URL/.test(await problem()) && await finishButton(f).isDisabled(), await problem());
        await f.locator('#address').fill('Missing.wsdl');
        await finishButton(f).click();
        const alert = f.locator('.error[role=alert]');
        check('a file that does not exist in the reference\'s folder: Finish says so', await until(async () => /Missing\.wsdl does not exist/.test(await alert.innerText({ timeout: 1000 }).catch(() => '')), 10),
            await alert.innerText().catch(() => ''));
        await f.locator('#address').fill('Catalog.wsdl');
        await f.locator('#namespace').fill('Client.1Catalog');
        check('an invalid namespace: says so, Finish disabled', /Not a valid namespace/.test(await problem()) && await finishButton(f).isDisabled(), await problem());
        await f.getByRole('button', { name: 'Cancel' }).click();
        await until(async () => !await tabOpen('Catalog'), 10);
        check('nothing written', read(`${ref}/ConnectedService.json`) === before);
    });

    await part('without dotnet-svcutil: declined, then installed; Finish generates', async () => {
        const f = await openConfig('Catalog');
        await finishButton(f).click();
        // reuse is on (All): Finish builds the client first, then asks
        let ask = await modal(win, 240);
        check('Finish asks to install dotnet-svcutil', !!ask && /need dotnet-svcutil/.test(ask.text), ask?.text);
        await ask?.press('Cancel');
        check('declined: the tab stays, without an error, and Finish works again',
            await until(async () => await finishButton(f).isEnabled({ timeout: 1000 }) && /Finish/.test(await finishButton(f).innerText({ timeout: 1000 })), 20)
            && await f.locator('.error[role=alert]').count() === 0 && await tabOpen('Catalog'), await f.locator('body').innerText());
        await finishButton(f).click();
        ask = await modal(win, 60);
        await ask?.press('Install for this Repository');
        const done = await waitForToast(win, /Service reference Catalog updated|Updating service reference Catalog failed/, 500);
        check('installed, the reference is updated (message)', !!done && /updated/.test(await done.innerText()), await toastText());
        check('the tab closes', await until(async () => !await tabOpen('Catalog'), 20), JSON.stringify(await editorTabs(win)));
        const project = await waitFile('Client/Client.csproj', t => /System\.ServiceModel\.Primitives/.test(t), 120);
        check('the WCF packages are added', /System\.ServiceModel\.Http/.test(project) && /System\.ServiceModel\.Primitives/.test(project), project);
        const text = await waitFile(`${ref}/ConnectedService.json`, t => new RegExp(String.raw`"targetFramework": "${tfm.replace('.', '\\.')}"`).test(t));
        const data = json(`${ref}/ConnectedService.json`)?.ExtendedData ?? {};
        check('the project\'s target framework (net8.0 before)', data.targetFramework === tfm, text);
        check('byte order mark, CRLF, GettingStartedDocument and the unknown key are kept', text.startsWith('﻿{\r\n') && /"GettingStartedDocument"/.test(text) && data.futureKey === 'kept', JSON.stringify(text.slice(0, 200)));
        check('the further input and the second namespace mapping stay', JSON.stringify(data.inputs) === '["Catalog.wsdl","Extra.xsd"]'
            && data.namespaceMappings?.[1] === 'http://schemas.datacontract.org/2004/07/Catalog.Contracts, Client.Catalog.Contracts', JSON.stringify(data));
        const code = await waitFile(`${ref}/Reference.cs`, t => /namespace Client\.Catalog/.test(t));
        check('Reference.cs: internal classes and List<T>', /internal partial class CatalogClient/.test(code) && /List<string>/.test(code), code.slice(0, 800));
        const b = await build();
        check('dotnet build of Client succeeds', b.ok, b.out);
        await clearToasts(win);
    });

    await part('flags on and off', async () => {
        let f = await openConfig('Catalog');
        await choose(f, 'access', 'Public');
        await f.locator('#sync').check();
        await f.locator('#message-contract').check();
        let done = await finish(f);
        check('flags on: updated', !!done && /updated/.test(await done.innerText()), await toastText());
        await waitFile(`${ref}/ConnectedService.json`, t => /"sync": true/.test(t));
        let data = json(`${ref}/ConnectedService.json`)?.ExtendedData ?? {};
        check('sync and messageContract written, internalTypeAccess removed', data.sync === true && data.messageContract === true && !('internalTypeAccess' in data), JSON.stringify(data));
        let code = await waitFile(`${ref}/Reference.cs`, t => /MessageContractAttribute/.test(t));
        check('Reference.cs: public classes, synchronous methods, message contracts',
            /public partial class CatalogClient/.test(code) && / GetProducts\(/.test(code) && /MessageContractAttribute/.test(code), code.slice(0, 1500));
        let b = await build();
        check('it builds', b.ok, b.out);
        await clearToasts(win);

        f = await openConfig('Catalog');
        check('the tab shows them', /Public/.test(await f.locator('#access').innerText()) && await f.locator('#sync').isChecked() && await f.locator('#message-contract').isChecked());
        await f.locator('#sync').uncheck();
        await f.locator('#message-contract').uncheck();
        done = await finish(f);
        check('flags off: updated', !!done && /updated/.test(await done.innerText()), await toastText());
        await waitFile(`${ref}/ConnectedService.json`, t => !/"sync"/.test(t));
        data = json(`${ref}/ConnectedService.json`)?.ExtendedData ?? {};
        check('sync and messageContract removed', !('sync' in data) && !('messageContract' in data), JSON.stringify(data));
        code = await waitFile(`${ref}/Reference.cs`, t => !/MessageContractAttribute/.test(t));
        check('Reference.cs: no synchronous methods, no message contracts', !/MessageContractAttribute/.test(code) && !/ GetProducts\(/.test(code), code.slice(0, 1500));
        b = await build();
        check('it builds', b.ok, b.out);
        await clearToasts(win);
    });

    await part('type reuse', async () => {
        // dotnet-svcutil reuses types from the project's build output: with reuse on, Finish builds first when it is missing or old
        const productGenerated = code => /class Product\b/.test(code);
        const productCs = file('Contracts/Product.cs');
        // the Contracts assembly the client's build copies next to its own (what svcutil reuses from)
        const dll = file(`Client/bin/Debug/${tfm}/Contracts.dll`);
        const good = readFileSync(productCs, 'utf8');
        const dllTime = () => { try { return statSync(dll).mtimeMs; } catch { return 0; } };

        // a source of the referenced project that does not compile: the build fails, nothing is generated
        writeFileSync(productCs, good.replace('public class Product', 'public class Product oops'));
        const beforeFailed = { meta: read(`${ref}/ConnectedService.json`), code: read(`${ref}/Reference.cs`) };
        let f = await openConfig('Catalog');
        await clearToasts(win);
        await finishButton(f).click();
        const alert = f.locator('.error[role=alert]');
        check('reuse on, a source changed and does not compile: Finish builds, fails and says so', await until(async () => /Building Client failed; nothing was generated/.test(await alert.innerText({ timeout: 1000 }).catch(() => '')), 240),
            await alert.innerText().catch(() => ''));
        check('nothing generated, the tab stays usable', read(`${ref}/ConnectedService.json`) === beforeFailed.meta && read(`${ref}/Reference.cs`) === beforeFailed.code
            && await tabOpen('Catalog') && await until(async () => await finishButton(f).isEnabled({ timeout: 1000 }), 10));
        await clearToasts(win);
        await f.getByRole('button', { name: 'Cancel' }).click();
        await until(async () => !await tabOpen('Catalog'), 10);

        // fixed again (newer than the build): Finish builds the project, then reuses Product from it
        writeFileSync(productCs, good);
        const before = dllTime();
        f = await openConfig('Catalog');
        check('reuse All', await f.locator('#reuse-all').isChecked());
        let done = await finish(f);
        check('All: updated', !!done && /updated/.test(await done.innerText()), await toastText());
        let code = await waitFile(`${ref}/Reference.cs`, t => /Acme\.Contracts\.Product/.test(t), 30);
        check('Finish built the project first (the Contracts assembly in its output is newer)', dllTime() > before, `${before} -> ${dllTime()}`);
        check('All: Product is the Contracts project\'s (not generated)', /List<Acme\.Contracts\.Product>/.test(code) && !productGenerated(code), code.slice(0, 1200));
        let data = json(`${ref}/ConnectedService.json`)?.ExtendedData ?? {};
        check('All: typeReuseMode All, no references', data.typeReuseMode === 'All' && !('references' in data), JSON.stringify(data));
        await clearToasts(win);

        f = await openConfig('Catalog');
        await f.locator('#reuse-specified').check();
        await f.getByLabel('Contracts', { exact: true }).check();
        done = await finish(f);
        check('Specified Contracts: updated', !!done && /updated/.test(await done.innerText()), await toastText());
        await waitFile(`${ref}/ConnectedService.json`, t => /"Specified"/.test(t));
        data = json(`${ref}/ConnectedService.json`)?.ExtendedData ?? {};
        check('Specified: the Contracts assembly in the build output', data.typeReuseMode === 'Specified' && data.references?.length === 1 && new RegExp(String.raw`[\\/]Client[\\/]bin[\\/]Debug[\\/]${tfm.replace('.', '\\.')}[\\/]Contracts\.dll$`).test(data.references[0]), JSON.stringify(data));
        code = read(`${ref}/Reference.cs`);
        check('Specified: Product reused', /List<Acme\.Contracts\.Product>/.test(code) && !productGenerated(code), code.slice(0, 1200));
        await clearToasts(win);

        f = await openConfig('Catalog');
        check('the stored assembly is checked', await f.getByLabel('Contracts', { exact: true }).isChecked());
        await f.getByLabel('Contracts', { exact: true }).uncheck();
        done = await finish(f);
        check('Specified with nothing checked: updated', !!done && /updated/.test(await done.innerText()), await toastText());
        await waitFile(`${ref}/ConnectedService.json`, t => /"typeReuseMode": "None"/.test(t));
        data = json(`${ref}/ConnectedService.json`)?.ExtendedData ?? {};
        check('nothing checked: None, no references', data.typeReuseMode === 'None' && !('references' in data), JSON.stringify(data));
        code = await waitFile(`${ref}/Reference.cs`, productGenerated);
        check('None: Product generated, in the mapped namespace', productGenerated(code) && /namespace Client\.Catalog\.Contracts/.test(code), code.slice(0, 1200));
        f = await openConfig('Catalog');
        check('reopened: reuse off', !await f.locator('#reuse').isChecked());
        await f.getByRole('button', { name: 'Cancel' }).click();
        const b = await build();
        check('it builds', b.ok, b.out);
        await clearToasts(win);
    });

    await part('collection types', async () => {
        let f = await openConfig('Catalog');
        await choose(f, 'collection-type', 'System.Array');
        let done = await finish(f);
        check('System.Array: updated', !!done && /updated/.test(await done.innerText()), await toastText());
        const code = await waitFile(`${ref}/Reference.cs`, t => /string\[\] Tags/.test(t));
        check('System.Array: arrays instead of List<T>', /string\[\] Tags/.test(code) && !/List<string>/.test(code), code.slice(0, 1200));
        check('collectionTypes [list, dictionary]', JSON.stringify(json(`${ref}/ConnectedService.json`)?.ExtendedData?.collectionTypes) === '["System.Array","System.Collections.Generic.Dictionary`2"]');
        await clearToasts(win);

        const before = { meta: read(`${ref}/ConnectedService.json`), code: read(`${ref}/Reference.cs`), project: read('Client/Client.csproj'), files: readdirSync(file(ref)).sort().join() };
        // the lists offer only what dotnet-svcutil can load; a type the file names (written by hand here) stays as an extra choice
        writeFileSync(file(`${ref}/ConnectedService.json`), before.meta.replace('"System.Array"', '"System.Collections.ObjectModel.ObservableCollection`1"'));
        before.meta = await waitFile(`${ref}/ConnectedService.json`, t => /ObservableCollection/.test(t));
        f = await openConfig('Catalog');
        await f.locator('#collection-type').click();
        const offered = (await f.getByRole('option').allInnerTexts()).map(t => t.trim());
        await f.locator('#collection-type').click();
        await f.locator('#dictionary-type').click();
        const offeredDictionaries = (await f.getByRole('option').allInnerTexts()).map(t => t.trim());
        await f.locator('#dictionary-type').click();
        check('the lists: the stored ObservableCollection`1 first, then the four lists dotnet-svcutil can load; two dictionaries',
            JSON.stringify(offered) === JSON.stringify(['System.Collections.ObjectModel.ObservableCollection`1', 'System.Array', 'System.Collections.Generic.List`1', 'System.Collections.ObjectModel.Collection`1', 'System.Collections.ArrayList'])
            && JSON.stringify(offeredDictionaries) === JSON.stringify(['System.Collections.Generic.Dictionary`2', 'System.Collections.Hashtable']), `${JSON.stringify(offered)} ${JSON.stringify(offeredDictionaries)}`);
        done = await finish(f);
        check('the stored ObservableCollection<T> (outside the core library): svcutil fails', !!done && /failed/.test(await done.innerText()), await toastText());
        const alert = f.locator('.error[role=alert]');
        check('the tab stays open and says so', await until(async () => /failed/.test(await alert.innerText({ timeout: 1000 }).catch(() => '')), 20) && await tabOpen('Catalog'), await alert.innerText().catch(() => ''));
        check('Finish works again', await until(async () => await finishButton(f).isEnabled({ timeout: 1000 }), 10));
        check('the files and the project are unchanged', read(`${ref}/ConnectedService.json`) === before.meta && read(`${ref}/Reference.cs`) === before.code
            && read('Client/Client.csproj') === before.project && readdirSync(file(ref)).sort().join() === before.files);
        // the failure's message stays until closed and covers Cancel in a small window (Windows CI)
        await clearToasts(win);
        await f.getByRole('button', { name: 'Cancel' }).click();
        await clearToasts(win);
        // the hand-written type out again, for the parts after this one
        writeFileSync(file(`${ref}/ConnectedService.json`), before.meta.replace('"System.Collections.ObjectModel.ObservableCollection`1"', '"System.Array"'));
        await waitFile(`${ref}/ConnectedService.json`, t => !/ObservableCollection/.test(t));
    });

    await part('Finish twice runs svcutil once', async () => {
        const f = await openConfig('Catalog');
        await f.locator('#sync').check();
        await clearToasts(win);
        await finishButton(f).click();
        await f.locator('#namespace').press('Enter').catch(() => {});
        await finishButton(f).click({ timeout: 1000 }).catch(() => {});
        const first = await waitForToast(win, /Service reference Catalog updated|Updating service reference Catalog failed/, 400);
        check('updated', !!first && /updated/.test(await first.innerText()), await toastText());
        await win.waitForTimeout(8000); // deliberate: the second Finish must NOT run svcutil again; its message would come within this
        const count = (await win.locator('.notification-toast').filter({ hasText: /Service reference Catalog updated/ }).count());
        check('one message, one run', count === 1, await toastText());
        await clearToasts(win);
    });

    await part('Browse... for a WSDL elsewhere', async () => {
        const f = await openConfig('Catalog');
        await f.getByRole('button', { name: 'Browse...' }).click();
        await answerFileDialog(win, join(ws.folder, 'wsdl', 'Catalog2.wsdl'));
        check('the picked file fills the address', await until(async () => /Catalog2\.wsdl$/.test(await f.locator('#address').inputValue({ timeout: 1000 })), 10), await f.locator('#address').inputValue());
        const done = await finish(f);
        check('updated from it', !!done && /updated/.test(await done.innerText()), await toastText());
        await waitFile(`${ref}/ConnectedService.json`, t => /"Catalog2\.wsdl"/.test(t));
        const data = json(`${ref}/ConnectedService.json`)?.ExtendedData ?? {};
        check('stored by its name, the further input kept', JSON.stringify(data.inputs) === '["Catalog2.wsdl","Extra.xsd"]', JSON.stringify(data.inputs));
        check('copied in with the schema it imports; the old WSDL stays', ['Catalog2.wsdl', 'Arrays.xsd', 'Catalog.wsdl'].every(n => existsSync(join(ws.folder, ref, n))), readdirSync(file(ref)).join());
        const code = await waitFile(`${ref}/Reference.cs`, t => /Sku/.test(t));
        check('Reference.cs from the new WSDL (Product has Sku)', /Sku/.test(code));
        await clearToasts(win);
    });

    await part('a URL', async () => {
        const url = `${server.url}/Catalog.svc?wsdl`;
        const f = await openConfig('Catalog');
        await f.locator('#address').fill(url);
        const done = await finish(f);
        check('updated from the URL', !!done && /updated/.test(await done.innerText()), await toastText());
        await waitFile(`${ref}/ConnectedService.json`, t => t.includes(url));
        const data = json(`${ref}/ConnectedService.json`)?.ExtendedData ?? {};
        check('inputs: the URL only (the further input dropped)', JSON.stringify(data.inputs) === JSON.stringify([url]), JSON.stringify(data.inputs));
        const code = await waitFile(`${ref}/Reference.cs`, t => !/Sku/.test(t));
        check('Reference.cs from it (no Sku)', !/Sku/.test(code) && /class CatalogClient/.test(code));
        const b = await build();
        check('it builds', b.ok, b.out);
        await clearToasts(win);
    });

    await part('a reference made with the dotnet-svcutil command', async () => {
        const f = await openConfig('CatalogCli');
        check('its values', await f.locator('#namespace').inputValue() === 'Client.CatalogCli' && !await f.locator('#reuse').isChecked());
        await f.locator('#sync').check();
        const done = await finish(f, 'CatalogCli');
        check('updated', !!done && /updated/.test(await done.innerText()), await toastText());
        const text = await waitFile(`${cli}/dotnet-svcutil.params.json`, t => /"sync": true/.test(t));
        const params = json(`${cli}/dotnet-svcutil.params.json`) ?? {};
        check('dotnet-svcutil.params.json in its own format (providerId, version, options), no ConnectedService.json',
            JSON.stringify(Object.keys(params)) === '["providerId","version","options"]' && params.options?.sync === true && !existsSync(join(ws.folder, cli, 'ConnectedService.json')), text);
        const code = await waitFile(`${cli}/Reference.cs`, t => / GetProducts\(/.test(t));
        check('Reference.cs with synchronous methods', / GetProducts\(/.test(code));
        const b = await build();
        check('it builds', b.ok, b.out);
        check('the tree still lists both references', !!await rowInfo(tree, 'Catalog') && !!await rowInfo(tree, 'CatalogCli'));
        await clearToasts(win);
    });
} finally {
    await app.close();
    server.close();
}
