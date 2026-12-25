// Side tour S-service-reference-config: Configure Service Reference... (docs/connected-services.md, "WCF: configure") through the real UI
// on a copy of src/__fixtures__/service-reference-config: a Client with a WCF reference Visual Studio made (Catalog: byte order mark, CRLF,
// GettingStartedDocument, an unknown key, a further input and a second namespace mapping), one made with the dotnet-svcutil command
// (CatalogCli, dotnet-svcutil.params.json), a gRPC reference and a project reference to Contracts. Each Finish runs the real
// dotnet-svcutil and the client is built. Moved here from check-service-reference-config.mjs (lift and shift: each part a step, each
// check() a ctx.record):
// - the menu: on both WCF reference folders, not on Connected Services or the gRPC reference
// - the tab with the stored values, one tab, Cancel writes nothing; the address and namespace checks
// - without dotnet-svcutil: the install question; declined, the tab stays usable; installed, Finish generates (packages, options, the
//   file's other entries, byte order mark and CRLF kept, the project's framework)
// - each flag on and off; type reuse All, Specified and none (with a build first, and a failing build that stops Finish); collection
//   types (and a stored one svcutil cannot load); Finish twice runs svcutil once; Browse... for a WSDL elsewhere; a URL; the
//   params.json format of a reference made with the command
//
// Fixtures -> how they enter the chain: `fixture:service-reference-config` (the folder service-reference-config, as the check's copy);
// the check's isolateHome is the side tour's own HOME (`ownHome`: dotnet-svcutil and the packages are restored without the user's
// NuGet.Config; the tool manifest is the workspace's, so the install question still comes); its server (the WSDL by URL) is started by
// the first step and stopped by the last.
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { recorded } from '../steps-lib.mjs';
import { dotnet, readIn, startServer, toastText as toasts, waitFile as waitIn } from '../helpers/p9.mjs';

const ref = 'Client/Connected Services/Catalog';
const cli = 'Client/Connected Services/CatalogCli';
let server;
/** The server answers every request with the reference's Catalog.wsdl as it is in the workspace then */
async function ensureServer(ctx) {
    const wsdl = ctx.at(ref, 'Catalog.wsdl');
    server ??= await startServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'text/xml' });
        res.end(readFileSync(wsdl));
    });
    return server;
}

/** What the check's parts used from its setup and lib.mjs, for one step */
async function scope(ctx) {
    const L = ctx.L;
    const win = ctx.win;
    const tree = await ctx.tree();
    await ensureServer(ctx);
    const read = p => readIn(ctx, p);
    const tabTitle = name => `Configure Service Reference: ${name}`;
    const finishButton = f => f.locator('.buttons button.primary');
    return {
        ...L, win, tree, ws: ctx.ws, tfm: L.appFramework(), read, tabTitle, finishButton,
        until: (fn, seconds = 30) => ctx.waitFor(fn, seconds),
        toastText: () => toasts(ctx),
        file: p => ctx.at(p),
        json: p => { try { return JSON.parse(read(p).replace(/^\uFEFF/, "")); } catch { return undefined; } },
        waitFile: (p, ok, seconds = 30) => waitIn(ctx, p, ok, seconds),
        build: async () => {
            const out = await dotnet(ctx, ['build', 'Client/Client.csproj']);
            return { ok: /Build succeeded/.test(out) && !/\b[1-9]\d* Error\(s\)/.test(out), out: out.slice(-1500) };
        },
        /** Opens the tab of a reference and waits for its form */
        openConfig: async name => {
            await L.contextMenu(win, tree, name, ['Configure Service Reference...']);
            const f = await L.findFrame(win, new RegExp(`Configure Service Reference: ${name}\\s+Service Endpoint[\\s\\S]*Client Options`), 60);
            if (!f) throw new Error(`the tab of ${name} did not show its form`);
            await f.locator('#address').waitFor({ timeout: 10000 });
            return f;
        },
        choose: async (f, id, option) => {
            await f.locator(`#${id}`).click();
            await f.getByRole('option', { name: option, exact: true }).click();
        },
        /** Finish, then the message (updated or failed) */
        finish: async (f, name = 'Catalog', seconds = 400) => {
            // a toast left over covers the buttons at the bottom of a small window (Windows CI, 1024x720)
            await L.clearToasts(win);
            await finishButton(f).click();
            return L.waitForToast(win, new RegExp(`Service reference ${name} updated|Updating service reference ${name} failed`), seconds);
        },
        tabOpen: async name => (await L.editorTabs(win)).some(t => t === tabTitle(name)),
    };
}

export default {
    id: 'S-service-reference-config', title: 'Configure Service Reference...: every option of the tab through the real dotnet-svcutil',
    from: 'fixture:service-reference-config',
    leaves: 'Catalog updated from the URL, CatalogCli with synchronous methods; Client builds',
    launch: { csharp: true, ownHome: true },
    steps: [
        {
            id: 'S-service-reference-config.1', title: 'Client > Connected Services open; the WSDL served locally', budget: 90,
            tour: { do: 'Expand **Shop > Client > Connected Services**.', expect: 'Catalog, CatalogCli and greet.proto (Client) are listed.' },
            run: async ctx => {
                await ensureServer(ctx);
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Shop', 'Client', 'Connected Services']);
                await ctx.L.settle(ctx.win, tree);
            },
            expect: [{ id: 'S-service-reference-config.1/listed', check: async ctx => { const tree = await ctx.tree(); return { ok: !!await ctx.L.rowInfo(tree, 'Catalog') && !!await ctx.L.rowInfo(tree, 'CatalogCli') }; } }],
        },
        {
            id: 'S-service-reference-config.2', title: "Configure Service Reference... is on both WCF reference folders, after Update and before Remove; not on Connected Services or the gRPC reference", budget: 120,
            tour: { do: "Right-click Catalog, CatalogCli, Connected Services and greet.proto (Client).", expect: "The two WCF references have Update, Configure Service Reference..., Remove in that order; the other two have no Configure.", doc: 'docs/connected-services.md#wcf-configure' },
            run: async ctx => {
                const { win, tree, ws, tfm, until, toastText, read, json, file, waitFile, build, openConfig, choose, finishButton, finish, tabOpen, tabTitle, rowInfo, contextMenu, menuLabels, answerFileDialog, modal, waitForToast, clearToasts, editorTabs } = await scope(ctx);
                for (const name of ['Catalog', 'CatalogCli']) {
                    const labels = await menuLabels(win, tree, name);
                    ctx.record('update-configure-service-reference-remove',
                        labels.indexOf('Configure Service Reference...') === labels.indexOf('Update Service Reference') + 1
                        && labels.indexOf('Remove Service Reference') === labels.indexOf('Configure Service Reference...') + 1, JSON.stringify(labels));
                }
                for (const name of ['Connected Services', 'greet.proto (Client)']) {
                    const labels = await menuLabels(win, tree, name);
                    ctx.record('not-on', labels.length > 0 && !labels.includes('Configure Service Reference...'), JSON.stringify(labels));
                }
            },
            expect: recorded(['update-configure-service-reference-remove', 'not-on']),
        },
        {
            id: 'S-service-reference-config.3', title: "The tab opens with the stored values; opened again it is the same tab; Cancel writes nothing", budget: 120,
            tour: { do: "**Configure Service Reference...** on Catalog, again from the menu, change the namespace, **Cancel**.", expect: "Address Catalog.wsdl, namespace Client.Catalog, Internal, List`1 and Dictionary`2, reuse All with Contracts listed; one tab; Cancel closes it and writes nothing.", doc: 'docs/connected-services.md#wcf-configure' },
            run: async ctx => {
                const { win, tree, ws, tfm, until, toastText, read, json, file, waitFile, build, openConfig, choose, finishButton, finish, tabOpen, tabTitle, rowInfo, contextMenu, menuLabels, answerFileDialog, modal, waitForToast, clearToasts, editorTabs } = await scope(ctx);
                const before = read(`${ref}/ConnectedService.json`);
                const f = await openConfig('Catalog');
                ctx.record('the-address-and-the-namespace-x', await f.locator('#address').inputValue() === 'Catalog.wsdl' && await f.locator('#namespace').inputValue() === 'Client.Catalog');
                ctx.record('internal-internaltypeaccess-no-message-contracts-no',
                    /Internal/.test(await f.locator('#access').innerText()) && !await f.locator('#message-contract').isChecked() && !await f.locator('#sync').isChecked());
                ctx.record('the-collection-types', /List`1/.test(await f.locator('#collection-type').innerText()) && /Dictionary`2/.test(await f.locator('#dictionary-type').innerText()));
                ctx.record('reuse-without-a-stored-mode-and', await f.locator('#reuse').isChecked() && await f.locator('#reuse-all').isChecked());
                ctx.record('the-reuse-list-shows-the-project', await f.getByLabel('Contracts', { exact: true }).count() === 1, await f.locator('ul.names').innerText().catch(() => ''));
                await contextMenu(win, tree, 'Catalog', ['Configure Service Reference...']);
                await win.waitForTimeout(1500); // deliberate: opening it again must NOT add a second tab; one would appear within this
                ctx.record('opening-it-again-shows-the-same', (await editorTabs(win)).filter(t => t === tabTitle('Catalog')).length === 1, JSON.stringify(await editorTabs(win)));
                await f.locator('#namespace').fill('Changed.Ns');
                await f.getByRole('button', { name: 'Cancel' }).click();
                ctx.record('cancel-closes-the-tab', await until(async () => !await tabOpen('Catalog'), 10), JSON.stringify(await editorTabs(win)));
                ctx.record('and-writes-nothing', read(`${ref}/ConnectedService.json`) === before);
            },
            expect: recorded(['the-address-and-the-namespace-x', 'internal-internaltypeaccess-no-message-contracts-no', 'the-collection-types', 'reuse-without-a-stored-mode-and', 'the-reuse-list-shows-the-project', 'opening-it-again-shows-the-same', 'cancel-closes-the-tab', 'and-writes-nothing']),
        },
        {
            id: 'S-service-reference-config.4', title: "The address and namespace checks: empty, not http(s), a missing file, an invalid namespace", budget: 120,
            tour: { do: "Clear the address, then ftp://..., then Missing.wsdl and **Finish**; then the namespace Client.1Catalog; **Cancel**.", expect: "Each says what is wrong and Finish is disabled (the missing file: Finish says so); nothing is written.", doc: 'docs/connected-services.md#wcf-configure' },
            run: async ctx => {
                const { win, tree, ws, tfm, until, toastText, read, json, file, waitFile, build, openConfig, choose, finishButton, finish, tabOpen, tabTitle, rowInfo, contextMenu, menuLabels, answerFileDialog, modal, waitForToast, clearToasts, editorTabs } = await scope(ctx);
                const before = read(`${ref}/ConnectedService.json`);
                const f = await openConfig('Catalog');
                const problem = async () => (await f.locator('.problem').allInnerTexts()).join(' | ');
                await f.locator('#address').fill('');
                ctx.record('an-empty-address-says-so-finish', /Enter the address/.test(await problem()) && await finishButton(f).isDisabled(), await problem());
                await f.locator('#address').fill('ftp://example.com/Catalog.wsdl');
                ctx.record('a-url-that-is-not-http', /http\(s\) URL/.test(await problem()) && await finishButton(f).isDisabled(), await problem());
                await f.locator('#address').fill('Missing.wsdl');
                await finishButton(f).click();
                const alert = f.locator('.error[role=alert]');
                ctx.record('a-file-that-does-not-exist', await until(async () => /Missing\.wsdl does not exist/.test(await alert.innerText({ timeout: 1000 }).catch(() => '')), 10),
                    await alert.innerText().catch(() => ''));
                await f.locator('#address').fill('Catalog.wsdl');
                await f.locator('#namespace').fill('Client.1Catalog');
                ctx.record('an-invalid-namespace-says-so-finish', /Not a valid namespace/.test(await problem()) && await finishButton(f).isDisabled(), await problem());
                await f.getByRole('button', { name: 'Cancel' }).click();
                await until(async () => !await tabOpen('Catalog'), 10);
                ctx.record('nothing-written', read(`${ref}/ConnectedService.json`) === before);
            },
            expect: recorded(['an-empty-address-says-so-finish', 'a-url-that-is-not-http', 'a-file-that-does-not-exist', 'an-invalid-namespace-says-so-finish', 'nothing-written']),
        },
        {
            id: 'S-service-reference-config.5', title: "Finish without dotnet-svcutil: declined, the tab stays; installed, the reference is generated and the client builds", budget: 1200,
            tour: { do: "**Finish**, **Cancel** the install question, **Finish** again and **Install for this Repository**.", expect: "Declined: the tab stays usable. Installed: \"Service reference Catalog updated\", the tab closes, the WCF packages are added, the file keeps its byte order mark, CRLF and other entries, Reference.cs is internal with List<T>, Client builds.", doc: 'docs/connected-services.md#wcf-configure' },
            run: async ctx => {
                const { win, tree, ws, tfm, until, toastText, read, json, file, waitFile, build, openConfig, choose, finishButton, finish, tabOpen, tabTitle, rowInfo, contextMenu, menuLabels, answerFileDialog, modal, waitForToast, clearToasts, editorTabs } = await scope(ctx);
                const f = await openConfig('Catalog');
                await finishButton(f).click();
                // reuse is on (All): Finish builds the client first, then asks
                let ask = await modal(win, 240);
                ctx.record('finish-asks-to-install-dotnet-svcutil', !!ask && /need dotnet-svcutil/.test(ask.text), ask?.text);
                await ask?.press('Cancel');
                ctx.record('declined-the-tab-stays-without-an',
                    await until(async () => await finishButton(f).isEnabled({ timeout: 1000 }) && /Finish/.test(await finishButton(f).innerText({ timeout: 1000 })), 20)
                    && await f.locator('.error[role=alert]').count() === 0 && await tabOpen('Catalog'), await f.locator('body').innerText());
                await finishButton(f).click();
                ask = await modal(win, 60);
                await ask?.press('Install for this Repository');
                const done = await waitForToast(win, /Service reference Catalog updated|Updating service reference Catalog failed/, 500);
                ctx.record('installed-the-reference-is-updated-message', !!done && /updated/.test(await done.innerText()), await toastText());
                ctx.record('the-tab-closes', await until(async () => !await tabOpen('Catalog'), 20), JSON.stringify(await editorTabs(win)));
                const project = await waitFile('Client/Client.csproj', t => /System\.ServiceModel\.Primitives/.test(t), 120);
                ctx.record('the-wcf-packages-are-added', /System\.ServiceModel\.Http/.test(project) && /System\.ServiceModel\.Primitives/.test(project), project);
                const text = await waitFile(`${ref}/ConnectedService.json`, t => new RegExp(String.raw`"targetFramework": "${tfm.replace('.', '\\.')}"`).test(t));
                const data = json(`${ref}/ConnectedService.json`)?.ExtendedData ?? {};
                ctx.record('the-project-s-target-framework-net8', data.targetFramework === tfm, text);
                ctx.record('byte-order-mark-crlf-gettingstarteddocument-and', text.startsWith('﻿{\r\n') && /"GettingStartedDocument"/.test(text) && data.futureKey === 'kept', JSON.stringify(text.slice(0, 200)));
                ctx.record('the-further-input-and-the-second', JSON.stringify(data.inputs) === '["Catalog.wsdl","Extra.xsd"]'
                    && data.namespaceMappings?.[1] === 'http://schemas.datacontract.org/2004/07/Catalog.Contracts, Client.Catalog.Contracts', JSON.stringify(data));
                const code = await waitFile(`${ref}/Reference.cs`, t => /namespace Client\.Catalog/.test(t));
                ctx.record('reference-cs-internal-classes-and-list', /internal partial class CatalogClient/.test(code) && /List<string>/.test(code), code.slice(0, 800));
                const b = await build();
                ctx.record('dotnet-build-of-client-succeeds', b.ok, b.out);
                await clearToasts(win);
            },
            expect: recorded(['finish-asks-to-install-dotnet-svcutil', 'declined-the-tab-stays-without-an', 'installed-the-reference-is-updated-message', 'the-tab-closes', 'the-wcf-packages-are-added', 'the-project-s-target-framework-net8', 'byte-order-mark-crlf-gettingstarteddocument-and', 'the-further-input-and-the-second', 'reference-cs-internal-classes-and-list', 'dotnet-build-of-client-succeeds']),
        },
        {
            id: 'S-service-reference-config.6', title: "The flags on and off: public classes, synchronous methods, message contracts", budget: 900,
            tour: { do: "Set Public, synchronous operations and message contracts, **Finish**; reopen and clear both, **Finish**.", expect: "ConnectedService.json and Reference.cs follow each change; the client builds both times.", doc: 'docs/connected-services.md#wcf-configure' },
            run: async ctx => {
                const { win, tree, ws, tfm, until, toastText, read, json, file, waitFile, build, openConfig, choose, finishButton, finish, tabOpen, tabTitle, rowInfo, contextMenu, menuLabels, answerFileDialog, modal, waitForToast, clearToasts, editorTabs } = await scope(ctx);
                let f = await openConfig('Catalog');
                await choose(f, 'access', 'Public');
                await f.locator('#sync').check();
                await f.locator('#message-contract').check();
                let done = await finish(f);
                ctx.record('flags-on-updated', !!done && /updated/.test(await done.innerText()), await toastText());
                await waitFile(`${ref}/ConnectedService.json`, t => /"sync": true/.test(t));
                let data = json(`${ref}/ConnectedService.json`)?.ExtendedData ?? {};
                ctx.record('sync-and-messagecontract-written-internaltypeaccess-removed', data.sync === true && data.messageContract === true && !('internalTypeAccess' in data), JSON.stringify(data));
                let code = await waitFile(`${ref}/Reference.cs`, t => /MessageContractAttribute/.test(t));
                ctx.record('reference-cs-public-classes-synchronous-methods',
                    /public partial class CatalogClient/.test(code) && / GetProducts\(/.test(code) && /MessageContractAttribute/.test(code), code.slice(0, 1500));
                let b = await build();
                ctx.record('it-builds', b.ok, b.out);
                await clearToasts(win);

                f = await openConfig('Catalog');
                ctx.record('the-tab-shows-them', /Public/.test(await f.locator('#access').innerText()) && await f.locator('#sync').isChecked() && await f.locator('#message-contract').isChecked());
                await f.locator('#sync').uncheck();
                await f.locator('#message-contract').uncheck();
                done = await finish(f);
                ctx.record('flags-off-updated', !!done && /updated/.test(await done.innerText()), await toastText());
                await waitFile(`${ref}/ConnectedService.json`, t => !/"sync"/.test(t));
                data = json(`${ref}/ConnectedService.json`)?.ExtendedData ?? {};
                ctx.record('sync-and-messagecontract-removed', !('sync' in data) && !('messageContract' in data), JSON.stringify(data));
                code = await waitFile(`${ref}/Reference.cs`, t => !/MessageContractAttribute/.test(t));
                ctx.record('reference-cs-no-synchronous-methods-no', !/MessageContractAttribute/.test(code) && !/ GetProducts\(/.test(code), code.slice(0, 1500));
                b = await build();
                ctx.record('it-builds-2', b.ok, b.out);
                await clearToasts(win);
            },
            expect: recorded(['flags-on-updated', 'sync-and-messagecontract-written-internaltypeaccess-removed', 'reference-cs-public-classes-synchronous-methods', 'it-builds', 'the-tab-shows-them', 'flags-off-updated', 'sync-and-messagecontract-removed', 'reference-cs-no-synchronous-methods-no', 'it-builds-2']),
        },
        {
            id: 'S-service-reference-config.7', title: "Type reuse: a build that fails stops Finish; All builds first and reuses Product; Specified Contracts; nothing checked is None", budget: 1500,
            tour: { do: "Break Contracts/Product.cs and **Finish** (reuse All); fix it, **Finish**; then Specified with Contracts; then Specified with nothing checked.", expect: "The failed build stops Finish (nothing generated); All builds first and reuses Acme.Contracts.Product; Specified stores the Contracts assembly; nothing checked is None and Product is generated.", doc: 'docs/connected-services.md#wcf-configure' },
            run: async ctx => {
                const { win, tree, ws, tfm, until, toastText, read, json, file, waitFile, build, openConfig, choose, finishButton, finish, tabOpen, tabTitle, rowInfo, contextMenu, menuLabels, answerFileDialog, modal, waitForToast, clearToasts, editorTabs } = await scope(ctx);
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
                ctx.record('reuse-on-a-source-changed-and', await until(async () => /Building Client failed; nothing was generated/.test(await alert.innerText({ timeout: 1000 }).catch(() => '')), 240),
                    await alert.innerText().catch(() => ''));
                ctx.record('nothing-generated-the-tab-stays-usable', read(`${ref}/ConnectedService.json`) === beforeFailed.meta && read(`${ref}/Reference.cs`) === beforeFailed.code
                    && await tabOpen('Catalog') && await until(async () => await finishButton(f).isEnabled({ timeout: 1000 }), 10));
                await clearToasts(win);
                await f.getByRole('button', { name: 'Cancel' }).click();
                await until(async () => !await tabOpen('Catalog'), 10);

                // fixed again (newer than the build): Finish builds the project, then reuses Product from it
                writeFileSync(productCs, good);
                const before = dllTime();
                f = await openConfig('Catalog');
                ctx.record('reuse-all', await f.locator('#reuse-all').isChecked());
                let done = await finish(f);
                ctx.record('all-updated', !!done && /updated/.test(await done.innerText()), await toastText());
                let code = await waitFile(`${ref}/Reference.cs`, t => /Acme\.Contracts\.Product/.test(t), 30);
                ctx.record('finish-built-the-project-first-the', dllTime() > before, `${before} -> ${dllTime()}`);
                ctx.record('all-product-is-the-contracts-project', /List<Acme\.Contracts\.Product>/.test(code) && !productGenerated(code), code.slice(0, 1200));
                let data = json(`${ref}/ConnectedService.json`)?.ExtendedData ?? {};
                ctx.record('all-typereusemode-all-no-references', data.typeReuseMode === 'All' && !('references' in data), JSON.stringify(data));
                await clearToasts(win);

                f = await openConfig('Catalog');
                await f.locator('#reuse-specified').check();
                await f.getByLabel('Contracts', { exact: true }).check();
                done = await finish(f);
                ctx.record('specified-contracts-updated', !!done && /updated/.test(await done.innerText()), await toastText());
                await waitFile(`${ref}/ConnectedService.json`, t => /"Specified"/.test(t));
                data = json(`${ref}/ConnectedService.json`)?.ExtendedData ?? {};
                ctx.record('specified-the-contracts-assembly-in-the', data.typeReuseMode === 'Specified' && data.references?.length === 1 && new RegExp(String.raw`[\\/]Client[\\/]bin[\\/]Debug[\\/]${tfm.replace('.', '\\.')}[\\/]Contracts\.dll$`).test(data.references[0]), JSON.stringify(data));
                code = read(`${ref}/Reference.cs`);
                ctx.record('specified-product-reused', /List<Acme\.Contracts\.Product>/.test(code) && !productGenerated(code), code.slice(0, 1200));
                await clearToasts(win);

                f = await openConfig('Catalog');
                ctx.record('the-stored-assembly-is-checked', await f.getByLabel('Contracts', { exact: true }).isChecked());
                await f.getByLabel('Contracts', { exact: true }).uncheck();
                done = await finish(f);
                ctx.record('specified-with-nothing-checked-updated', !!done && /updated/.test(await done.innerText()), await toastText());
                await waitFile(`${ref}/ConnectedService.json`, t => /"typeReuseMode": "None"/.test(t));
                data = json(`${ref}/ConnectedService.json`)?.ExtendedData ?? {};
                ctx.record('nothing-checked-none-no-references', data.typeReuseMode === 'None' && !('references' in data), JSON.stringify(data));
                code = await waitFile(`${ref}/Reference.cs`, productGenerated);
                ctx.record('none-product-generated-in-the-mapped', productGenerated(code) && /namespace Client\.Catalog\.Contracts/.test(code), code.slice(0, 1200));
                f = await openConfig('Catalog');
                ctx.record('reopened-reuse-off', !await f.locator('#reuse').isChecked());
                await f.getByRole('button', { name: 'Cancel' }).click();
                const b = await build();
                ctx.record('it-builds', b.ok, b.out);
                await clearToasts(win);
            },
            expect: recorded(['reuse-on-a-source-changed-and', 'nothing-generated-the-tab-stays-usable', 'reuse-all', 'all-updated', 'finish-built-the-project-first-the', 'all-product-is-the-contracts-project', 'all-typereusemode-all-no-references', 'specified-contracts-updated', 'specified-the-contracts-assembly-in-the', 'specified-product-reused', 'the-stored-assembly-is-checked', 'specified-with-nothing-checked-updated', 'nothing-checked-none-no-references', 'none-product-generated-in-the-mapped', 'reopened-reuse-off', 'it-builds']),
        },
        {
            id: 'S-service-reference-config.8', title: "Collection types: System.Array; the lists offer only what svcutil can load, a stored ObservableCollection`1 stays as a choice and fails", budget: 700,
            tour: { do: "Choose System.Array, **Finish**; then store ObservableCollection`1 by hand, open the lists, **Finish**.", expect: "Arrays instead of List<T>; the lists show the stored type first and the four loadable ones; svcutil fails, the tab stays and says so, nothing changes.", doc: 'docs/connected-services.md#wcf-configure' },
            run: async ctx => {
                const { win, tree, ws, tfm, until, toastText, read, json, file, waitFile, build, openConfig, choose, finishButton, finish, tabOpen, tabTitle, rowInfo, contextMenu, menuLabels, answerFileDialog, modal, waitForToast, clearToasts, editorTabs } = await scope(ctx);
                let f = await openConfig('Catalog');
                await choose(f, 'collection-type', 'System.Array');
                let done = await finish(f);
                ctx.record('system-array-updated', !!done && /updated/.test(await done.innerText()), await toastText());
                const code = await waitFile(`${ref}/Reference.cs`, t => /string\[\] Tags/.test(t));
                ctx.record('system-array-arrays-instead-of-list', /string\[\] Tags/.test(code) && !/List<string>/.test(code), code.slice(0, 1200));
                ctx.record('collectiontypes-list-dictionary', JSON.stringify(json(`${ref}/ConnectedService.json`)?.ExtendedData?.collectionTypes) === '["System.Array","System.Collections.Generic.Dictionary`2"]');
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
                ctx.record('the-lists-the-stored-observablecollection-1',
                    JSON.stringify(offered) === JSON.stringify(['System.Collections.ObjectModel.ObservableCollection`1', 'System.Array', 'System.Collections.Generic.List`1', 'System.Collections.ObjectModel.Collection`1', 'System.Collections.ArrayList'])
                    && JSON.stringify(offeredDictionaries) === JSON.stringify(['System.Collections.Generic.Dictionary`2', 'System.Collections.Hashtable']), `${JSON.stringify(offered)} ${JSON.stringify(offeredDictionaries)}`);
                done = await finish(f);
                ctx.record('the-stored-observablecollection-t-outside-the', !!done && /failed/.test(await done.innerText()), await toastText());
                const alert = f.locator('.error[role=alert]');
                ctx.record('the-tab-stays-open-and-says', await until(async () => /failed/.test(await alert.innerText({ timeout: 1000 }).catch(() => '')), 20) && await tabOpen('Catalog'), await alert.innerText().catch(() => ''));
                ctx.record('finish-works-again', await until(async () => await finishButton(f).isEnabled({ timeout: 1000 }), 10));
                ctx.record('the-files-and-the-project-are', read(`${ref}/ConnectedService.json`) === before.meta && read(`${ref}/Reference.cs`) === before.code
                    && read('Client/Client.csproj') === before.project && readdirSync(file(ref)).sort().join() === before.files);
                // the failure's message stays until closed and covers Cancel in a small window (Windows CI)
                await clearToasts(win);
                await f.getByRole('button', { name: 'Cancel' }).click();
                await clearToasts(win);
                // the hand-written type out again, for the parts after this one
                writeFileSync(file(`${ref}/ConnectedService.json`), before.meta.replace('"System.Collections.ObjectModel.ObservableCollection`1"', '"System.Array"'));
                await waitFile(`${ref}/ConnectedService.json`, t => !/ObservableCollection/.test(t));
            },
            expect: recorded(['system-array-updated', 'system-array-arrays-instead-of-list', 'collectiontypes-list-dictionary', 'the-lists-the-stored-observablecollection-1', 'the-stored-observablecollection-t-outside-the', 'the-tab-stays-open-and-says', 'finish-works-again', 'the-files-and-the-project-are']),
        },
        {
            id: 'S-service-reference-config.9', title: "Finish twice runs dotnet-svcutil once", budget: 420,
            tour: { do: "Click **Finish**, press Enter and click **Finish** again at once.", expect: "One \"updated\" message.", doc: 'docs/connected-services.md#wcf-configure' },
            run: async ctx => {
                const { win, tree, ws, tfm, until, toastText, read, json, file, waitFile, build, openConfig, choose, finishButton, finish, tabOpen, tabTitle, rowInfo, contextMenu, menuLabels, answerFileDialog, modal, waitForToast, clearToasts, editorTabs } = await scope(ctx);
                const f = await openConfig('Catalog');
                await f.locator('#sync').check();
                await clearToasts(win);
                await finishButton(f).click();
                await f.locator('#namespace').press('Enter').catch(() => {});
                await finishButton(f).click({ timeout: 1000 }).catch(() => {});
                const first = await waitForToast(win, /Service reference Catalog updated|Updating service reference Catalog failed/, 400);
                ctx.record('updated', !!first && /updated/.test(await first.innerText()), await toastText());
                await win.waitForTimeout(8000); // deliberate: the second Finish must NOT run svcutil again; its message would come within this
                const count = (await win.locator('.notification-toast').filter({ hasText: /Service reference Catalog updated/ }).count());
                ctx.record('one-message-one-run', count === 1, await toastText());
                await clearToasts(win);
            },
            expect: recorded(['updated', 'one-message-one-run']),
        },
        {
            id: 'S-service-reference-config.10', title: "Browse... for a WSDL elsewhere: copied in with the schema it imports", budget: 420,
            tour: { do: "**Browse...** wsdl/Catalog2.wsdl, **Finish**.", expect: "The address is the picked file; stored by its name with the further input; Catalog2.wsdl and Arrays.xsd copied in; Product has Sku.", doc: 'docs/connected-services.md#wcf-configure' },
            run: async ctx => {
                const { win, tree, ws, tfm, until, toastText, read, json, file, waitFile, build, openConfig, choose, finishButton, finish, tabOpen, tabTitle, rowInfo, contextMenu, menuLabels, answerFileDialog, modal, waitForToast, clearToasts, editorTabs } = await scope(ctx);
                const f = await openConfig('Catalog');
                await f.getByRole('button', { name: 'Browse...' }).click();
                await answerFileDialog(win, join(ws.folder, 'wsdl', 'Catalog2.wsdl'));
                ctx.record('the-picked-file-fills-the-address', await until(async () => /Catalog2\.wsdl$/.test(await f.locator('#address').inputValue({ timeout: 1000 })), 10), await f.locator('#address').inputValue());
                const done = await finish(f);
                ctx.record('updated-from-it', !!done && /updated/.test(await done.innerText()), await toastText());
                await waitFile(`${ref}/ConnectedService.json`, t => /"Catalog2\.wsdl"/.test(t));
                const data = json(`${ref}/ConnectedService.json`)?.ExtendedData ?? {};
                ctx.record('stored-by-its-name-the-further', JSON.stringify(data.inputs) === '["Catalog2.wsdl","Extra.xsd"]', JSON.stringify(data.inputs));
                ctx.record('copied-in-with-the-schema-it', ['Catalog2.wsdl', 'Arrays.xsd', 'Catalog.wsdl'].every(n => existsSync(join(ws.folder, ref, n))), readdirSync(file(ref)).join());
                const code = await waitFile(`${ref}/Reference.cs`, t => /Sku/.test(t));
                ctx.record('reference-cs-from-the-new-wsdl', /Sku/.test(code));
                await clearToasts(win);
            },
            expect: recorded(['the-picked-file-fills-the-address', 'updated-from-it', 'stored-by-its-name-the-further', 'copied-in-with-the-schema-it', 'reference-cs-from-the-new-wsdl']),
        },
        {
            id: 'S-service-reference-config.11', title: "A URL as the address: the further input dropped, the client from the served WSDL builds", budget: 500,
            tour: { do: "Enter the local server's Catalog.svc?wsdl address, **Finish**.", expect: "inputs holds only the URL; Reference.cs has no Sku; Client builds.", doc: 'docs/connected-services.md#wcf-configure' },
            run: async ctx => {
                const { win, tree, ws, tfm, until, toastText, read, json, file, waitFile, build, openConfig, choose, finishButton, finish, tabOpen, tabTitle, rowInfo, contextMenu, menuLabels, answerFileDialog, modal, waitForToast, clearToasts, editorTabs } = await scope(ctx);
                const url = `${server.url}/Catalog.svc?wsdl`;
                const f = await openConfig('Catalog');
                await f.locator('#address').fill(url);
                const done = await finish(f);
                ctx.record('updated-from-the-url', !!done && /updated/.test(await done.innerText()), await toastText());
                await waitFile(`${ref}/ConnectedService.json`, t => t.includes(url));
                const data = json(`${ref}/ConnectedService.json`)?.ExtendedData ?? {};
                ctx.record('inputs-the-url-only-the-further', JSON.stringify(data.inputs) === JSON.stringify([url]), JSON.stringify(data.inputs));
                const code = await waitFile(`${ref}/Reference.cs`, t => !/Sku/.test(t));
                ctx.record('reference-cs-from-it-no-sku', !/Sku/.test(code) && /class CatalogClient/.test(code));
                const b = await build();
                ctx.record('it-builds', b.ok, b.out);
                await clearToasts(win);
            },
            expect: recorded(['updated-from-the-url', 'inputs-the-url-only-the-further', 'reference-cs-from-it-no-sku', 'it-builds']),
        },
        {
            id: 'S-service-reference-config.12', title: "A reference made with the dotnet-svcutil command: its values; Finish keeps dotnet-svcutil.params.json's format", budget: 500,
            tour: { do: "**Configure Service Reference...** on CatalogCli, synchronous operations, **Finish**.", expect: "Namespace Client.CatalogCli without reuse; params.json keeps providerId, version, options; Reference.cs has synchronous methods; Client builds; both references stay in the tree.", doc: 'docs/connected-services.md#wcf-configure' },
            run: async ctx => {
                const { win, tree, ws, tfm, until, toastText, read, json, file, waitFile, build, openConfig, choose, finishButton, finish, tabOpen, tabTitle, rowInfo, contextMenu, menuLabels, answerFileDialog, modal, waitForToast, clearToasts, editorTabs } = await scope(ctx);
                const f = await openConfig('CatalogCli');
                ctx.record('its-values', await f.locator('#namespace').inputValue() === 'Client.CatalogCli' && !await f.locator('#reuse').isChecked());
                await f.locator('#sync').check();
                const done = await finish(f, 'CatalogCli');
                ctx.record('updated', !!done && /updated/.test(await done.innerText()), await toastText());
                const text = await waitFile(`${cli}/dotnet-svcutil.params.json`, t => /"sync": true/.test(t));
                const params = json(`${cli}/dotnet-svcutil.params.json`) ?? {};
                ctx.record('dotnet-svcutil-params-json-in-its',
                    JSON.stringify(Object.keys(params)) === '["providerId","version","options"]' && params.options?.sync === true && !existsSync(join(ws.folder, cli, 'ConnectedService.json')), text);
                const code = await waitFile(`${cli}/Reference.cs`, t => / GetProducts\(/.test(t));
                ctx.record('reference-cs-with-synchronous-methods', / GetProducts\(/.test(code));
                const b = await build();
                ctx.record('it-builds', b.ok, b.out);
                ctx.record('the-tree-still-lists-both-references', !!await rowInfo(tree, 'Catalog') && !!await rowInfo(tree, 'CatalogCli'));
                await clearToasts(win);
            },
            expect: recorded(['its-values', 'updated', 'dotnet-svcutil-params-json-in-its', 'reference-cs-with-synchronous-methods', 'it-builds', 'the-tree-still-lists-both-references']),
        },
        {
            id: 'S-service-reference-config.13', title: 'Clean-up: the local server stopped', budget: 30,
            tour: { do: 'Stop serving the WSDL.', expect: 'Nothing listens on the address any more.' },
            run: async () => { server?.close(); server = undefined; },
            expect: [{ id: 'S-service-reference-config.13/stopped', check: async () => ({ ok: server === undefined }) }],
        },
    ],
};
