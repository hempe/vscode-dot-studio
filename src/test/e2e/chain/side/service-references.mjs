// Side tour S-service-references: WCF service references (docs/connected-services.md) through the real UI on a copy of
// src/__fixtures__/service-references (CardService, net471, with the reference Visual Studio made) plus a modern SoapClient project. Moved
// here from check-service-references.mjs (lift and shift: each part a step, each check() a ctx.record):
// - add from a WSDL file without dotnet-svcutil: the install question, Install for this Repository writes the tool manifest; the
//   reference folder with Reference.cs and ConnectedService.json, the WCFMetadata item, the System.ServiceModel packages; the tree shows
//   it under Connected Services; dotnet build works
// - update: Reference.cs is written again and the message says so
// - a WSDL that imports an .xsd next to it, which imports one in a subfolder: generated, the schemas copied in their layout, builds, updates
// - the reference Visual Studio made (CardService): with the .NET Framework <Reference> the update works or says why; without, Update
//   works and ConnectedService.json keeps messageContract (no dotnet-svcutil.params.json)
// - remove: asks, the folder goes, the last one takes Connected Services and WCFMetadata away, the packages stay
//
// Fixtures -> how they enter the chain: `fixture:service-references` with the check's extra files (Services.slnx with both projects,
// SoapClient); the WSDL files to browse for (outside the projects) are written into the run's work folder by the first step; the
// check's isolateHome is the side tour's own HOME (`ownHome`: dotnet-svcutil and the packages are restored without the user's
// NuGet.Config; the package folder is the chain's shared one, the tool manifest the workspace's, so the install question still comes).
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { recorded } from '../steps-lib.mjs';
import { dotnet, menuQuickPick, readIn, toastText as toasts } from '../helpers/p9.mjs';

const refDir = 'SoapClient/Connected Services/CardsApi';
/** SoapClient's project: written for net10.0, retargeted like every copy (prepareFixture: appFramework()) */
const SOAP_CLIENT = `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n\n</Project>\n`;

/** The WSDL to browse for (outside the projects) and the same service with its types in schemas (Messages.xsd imports types/Codes.xsd) */
function writeWsdls(ctx) {
    const wsdlDir = join(ctx.ws.work, 'wsdl');
    const xsdDir = join(ctx.ws.work, 'wsdl-xsd');
    mkdirSync(wsdlDir, { recursive: true });
    copyFileSync(ctx.at('CardService/Connected Services/CardOperations/CardOperations.wsdl'), join(wsdlDir, 'CardOperations.wsdl'));
    mkdirSync(join(xsdDir, 'types'), { recursive: true });
    const wsdl = readFileSync(join(wsdlDir, 'CardOperations.wsdl'), 'utf8');
    const schema = /<s:schema elementFormDefault="qualified" targetNamespace="http:\/\/example\.com\/cards">([\s\S]*?)<\/s:schema>/.exec(wsdl);
    if (!schema) throw new Error('CardOperations.wsdl has no inline schema to move into Messages.xsd');
    writeFileSync(join(xsdDir, 'CardOperationsXsd.wsdl'), wsdl.replace(schema[0],
        '<s:schema elementFormDefault="qualified" targetNamespace="http://example.com/cards/wsdl">\n      <s:import namespace="http://example.com/cards" schemaLocation="Messages.xsd" />\n    </s:schema>'));
    writeFileSync(join(xsdDir, 'Messages.xsd'), [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<s:schema xmlns:s="http://www.w3.org/2001/XMLSchema" xmlns:t="http://example.com/cards/types" elementFormDefault="qualified" targetNamespace="http://example.com/cards">',
        '  <s:import namespace="http://example.com/cards/types" schemaLocation="types/Codes.xsd" />',
        schema[1].replace('name="reference" type="s:string"', 'name="reference" type="t:Reference"'),
        '</s:schema>', ''].join('\n'));
    writeFileSync(join(xsdDir, 'types/Codes.xsd'), [
        '<?xml version="1.0" encoding="utf-8"?>',
        '<s:schema xmlns:s="http://www.w3.org/2001/XMLSchema" elementFormDefault="qualified" targetNamespace="http://example.com/cards/types">',
        '  <s:simpleType name="Reference">', '    <s:restriction base="s:string">', '      <s:maxLength value="40" />', '    </s:restriction>', '  </s:simpleType>',
        '</s:schema>', ''].join('\n'));
}

/** What the check's parts used from its setup and lib.mjs, for one step */
async function scope(ctx) {
    const L = ctx.L;
    return {
        ...L, win: ctx.win, tree: await ctx.tree(), ws: ctx.ws,
        until: (fn, seconds = 30) => ctx.waitFor(fn, seconds),
        toastText: () => toasts(ctx),
        read: p => readIn(ctx, p),
        // While `dotnet new tool-manifest` and `dotnet tool install` write the manifest, Windows refuses to open it (EBUSY): polled, a file
        // that cannot be read yet counts as not written yet
        readWhileWritten: p => L.readText(ctx.at(p)),
        build: () => dotnet(ctx, ['build', 'SoapClient/SoapClient.csproj']),
        wsdlDir: join(ctx.ws.work, 'wsdl'),
        xsdDir: join(ctx.ws.work, 'wsdl-xsd'),
    };
}

export default {
    id: 'S-service-references', title: 'WCF service references: added with the dotnet-svcutil install, updated, a WSDL with schemas, Visual Studio\'s reference, removed',
    from: 'fixture:service-references',
    fixture: {
        files: {
            'Services.slnx': '<Solution>\n  <Project Path="CardService/CardService.csproj" />\n  <Project Path="SoapClient/SoapClient.csproj" />\n</Solution>\n',
            'SoapClient/SoapClient.csproj': SOAP_CLIENT,
            'SoapClient/Client.cs': 'namespace SoapClient;\n\npublic class Client\n{\n}\n',
        },
    },
    leaves: 'SoapClient without references again (its packages stay), CardService\'s reference updated without the .NET Framework <Reference>',
    launch: { ownHome: true },
    steps: [
        {
            id: 'S-service-references.1', title: 'The WSDL files to browse for, outside the projects; Services in the Solution Explorer', budget: 60,
            tour: { do: 'Keep CardOperations.wsdl and a copy whose types are in imported schemas in a folder outside the solution.', expect: 'The Solution Explorer shows Services with CardService and SoapClient.' },
            run: async ctx => {
                const L = ctx.L;
                writeWsdls(ctx);
                const tree = await ctx.tree();
                await L.expandPath(ctx.win, tree, ['Services']);
                await L.settle(ctx.win, tree);
            },
            expect: [{ id: 'S-service-references.1/ready', check: async ctx => ({ ok: existsSync(join(ctx.ws.work, 'wsdl-xsd', 'types', 'Codes.xsd')) && !!await ctx.L.rowInfo(await ctx.tree(), 'SoapClient') }) }],
        },
        {
            id: 'S-service-references.2', title: "Add > Service Reference... > WCF Web Service on SoapClient from a WSDL file: the dotnet-svcutil install question, the reference generated, the project builds", budget: 900,
            tour: { do: "On **SoapClient**: **Add > Service Reference...**, **WCF Web Service**, **Browse for WSDL File** (CardOperations.wsdl), name CardsApi, namespace SoapClient.CardsApi; answer **Install for this Repository**.", expect: "dotnet-tools.json gets dotnet-svcutil; Connected Services/CardsApi has Reference.cs and ConnectedService.json; the project gets WCFMetadata and the System.ServiceModel packages; it builds.", doc: 'docs/connected-services.md#wcf-add' },
            run: async ctx => {
                const { win, tree, ws, until, toastText, read, readWhileWritten, build: dotnetBuild, wsdlDir, xsdDir, expandPath, rowInfo, contextMenu, pickQuick, answerFileDialog, answerInputBox, waitForInputPrompt, modal, waitForToast, clearToasts } = await scope(ctx);
                await menuQuickPick(ctx.L, win, ctx.L.rowByName(tree, 'SoapClient'), ['Add', 'Service Reference...'], /^WCF Web Service/);
                await pickQuick(win, /^WCF Web Service/);
                await pickQuick(win, /Browse for WSDL File/);
                await answerFileDialog(win, join(wsdlDir, 'CardOperations.wsdl'));
                await waitForInputPrompt(win, /Service reference name/);
                await answerInputBox(win, 'CardsApi');
                // the namespace box comes in the same widget with the name as its value: typed before it came, the text went into the name box
                await waitForInputPrompt(win, /Namespace for the generated code/);
                await answerInputBox(win, 'SoapClient.CardsApi');
                const ask = await modal(win, 30);
                ctx.record('without-dotnet-svcutil-it-asks-to', !!ask && /need dotnet-svcutil/.test(ask.text), ask?.text);
                await ask?.press('Install for this Repository');
                const seen = new Set();
                const installed = await until(async () => { for (const text of await win.locator('.notification-toast').allInnerTexts().catch(() => [])) seen.add(text.replace(/\s+/g, ' ')); return ['dotnet-tools.json', '.config/dotnet-tools.json'].some(f => /dotnet-svcutil/i.test(readWhileWritten(f))); }, 180);
                const manifests = () => readdirSync(ws.folder, { recursive: true }).filter(f => /dotnet-tools\.json$/.test(f));
                ctx.record('install-for-this-repository-writes-dotnet', installed, `manifests ${JSON.stringify(manifests())}, toasts ${JSON.stringify([...seen])}`);
                // the message may have come (and gone) while the manifest was waited for
                ctx.record('the-reference-is-added-message', [...seen].some(text => /Service reference CardsApi added/.test(text)) || !!await waitForToast(win, /Service reference CardsApi added/, 400), await toastText());
                const referenceCs = existsSync(join(ws.folder, refDir, 'Reference.cs')) ? read(`${refDir}/Reference.cs`) : undefined;
                ctx.record('reference-cs-with-the-namespace', /namespace SoapClient\.CardsApi/.test(referenceCs ?? ''),
                    referenceCs === undefined
                        ? `no Reference.cs; ${refDir}: ${JSON.stringify(existsSync(join(ws.folder, refDir)) ? readdirSync(join(ws.folder, refDir)) : [])}`
                        : `${referenceCs.length} characters; namespace lines ${JSON.stringify(referenceCs.split(/\r?\n/).filter(l => /namespace/.test(l)).slice(0, 5))}; starts ${JSON.stringify(referenceCs.slice(0, 600))}`);
                ctx.record('connectedservice-json-and-the-wsdl-next', existsSync(join(ws.folder, refDir, 'ConnectedService.json')) && existsSync(join(ws.folder, refDir, 'CardOperations.wsdl')));
                const project = read('SoapClient/SoapClient.csproj');
                ctx.record('the-project-gets-wcfmetadata-and-the', /<WCFMetadata Include="Connected Services"/.test(project) && /System\.ServiceModel\.Http/.test(project) && /System\.ServiceModel\.Primitives/.test(project) && !/Version="4\.10/.test(project), project);
                await expandPath(win, tree, ['Services', 'SoapClient', 'Connected Services']);
                ctx.record('the-tree-shows-connected-services-cardsapi', await until(async () => !!await rowInfo(tree, 'CardsApi'), 20));
                const build = await dotnetBuild();
                // its summary says "0 Error(s)" when it succeeds
                ctx.record('dotnet-build-of-soapclient-succeeds', /Build succeeded/.test(build) && !/\b[1-9]\d* Error\(s\)/.test(build), build.slice(-1500));
                await clearToasts(win);
            },
            expect: recorded(['without-dotnet-svcutil-it-asks-to', 'install-for-this-repository-writes-dotnet', 'the-reference-is-added-message', 'reference-cs-with-the-namespace', 'connectedservice-json-and-the-wsdl-next', 'the-project-gets-wcfmetadata-and-the', 'the-tree-shows-connected-services-cardsapi', 'dotnet-build-of-soapclient-succeeds']),
        },
        {
            id: 'S-service-references.3', title: "Update Service Reference on CardsApi: Reference.cs written again, the message says so", budget: 420,
            tour: { do: "**Update Service Reference** on CardsApi.", expect: "\"Service reference CardsApi updated\"; Reference.cs is newer.", doc: 'docs/connected-services.md#wcf-update-and-remove' },
            run: async ctx => {
                const { win, tree, ws, until, toastText, read, readWhileWritten, build: dotnetBuild, wsdlDir, xsdDir, expandPath, rowInfo, contextMenu, pickQuick, answerFileDialog, answerInputBox, waitForInputPrompt, modal, waitForToast, clearToasts } = await scope(ctx);
                const before = statSync(join(ws.folder, refDir, 'Reference.cs')).mtimeMs;
                await contextMenu(win, tree, 'CardsApi', ['Update Service Reference']);
                ctx.record('update-service-reference-says-it-is', await waitForToast(win, /Service reference CardsApi updated/, 300), await toastText());
                ctx.record('and-reference-cs-is-written-again', statSync(join(ws.folder, refDir, 'Reference.cs')).mtimeMs > before);
                await clearToasts(win);
            },
            expect: recorded(['update-service-reference-says-it-is', 'and-reference-cs-is-written-again']),
        },
        {
            id: 'S-service-references.4', title: "A WSDL that imports .xsd files (next to it and in a subfolder): added, the schemas copied in their layout, builds, updates", budget: 900,
            tour: { do: "Add CardOperationsXsd.wsdl (its types in Messages.xsd, which imports types/Codes.xsd) as CardsXsd, then **Update Service Reference** on it.", expect: "The client has the operations and the Reference type; the schemas are in the reference folder as laid out; the project builds; the update works.", doc: 'docs/connected-services.md#wcf-add' },
            run: async ctx => {
                const { win, tree, ws, until, toastText, read, readWhileWritten, build: dotnetBuild, wsdlDir, xsdDir, expandPath, rowInfo, contextMenu, pickQuick, answerFileDialog, answerInputBox, waitForInputPrompt, modal, waitForToast, clearToasts } = await scope(ctx);
                const xsdRef = 'SoapClient/Connected Services/CardsXsd';
                await menuQuickPick(ctx.L, win, ctx.L.rowByName(tree, 'SoapClient'), ['Add', 'Service Reference...'], /^WCF Web Service/);
                await pickQuick(win, /^WCF Web Service/);
                await pickQuick(win, /Browse for WSDL File/);
                await answerFileDialog(win, join(xsdDir, 'CardOperationsXsd.wsdl'));
                await waitForInputPrompt(win, /Service reference name/);
                await answerInputBox(win, 'CardsXsd');
                await waitForInputPrompt(win, /Namespace for the generated code/);
                await answerInputBox(win, 'SoapClient.CardsXsd');
                const added = await waitForToast(win, /Service reference CardsXsd added|Adding service reference CardsXsd failed/, 400);
                ctx.record('a-wsdl-that-imports-xsd-files', !!added && /added/.test(await added.innerText()), await toastText());
                const referenceCs = existsSync(join(ws.folder, xsdRef, 'Reference.cs')) ? read(`${xsdRef}/Reference.cs`) : '';
                ctx.record('the-client-is-generated-with-the',
                    /namespace SoapClient\.CardsXsd/.test(referenceCs) && /CheckBalance/.test(referenceCs) && /RedeemAsync/.test(referenceCs), referenceCs.slice(0, 600));
                ctx.record('the-schemas-are-copied-into-the',
                    ['CardOperationsXsd.wsdl', 'Messages.xsd', 'types/Codes.xsd'].every(f => existsSync(join(ws.folder, xsdRef, f))),
                    JSON.stringify(existsSync(join(ws.folder, xsdRef)) ? readdirSync(join(ws.folder, xsdRef), { recursive: true }) : []));
                await clearToasts(win);
                const build = await dotnetBuild();
                ctx.record('dotnet-build-of-soapclient-succeeds-with', /Build succeeded/.test(build) && !/\b[1-9]\d* Error\(s\)/.test(build), build.slice(-1500));

                // Update reads the copies in the reference folder: the WSDL there imports the schemas next to it
                const before = statSync(join(ws.folder, xsdRef, 'Reference.cs')).mtimeMs;
                await expandPath(win, tree, ['Services', 'SoapClient', 'Connected Services']);
                ctx.record('the-tree-shows-cardsxsd', await until(async () => !!await rowInfo(tree, 'CardsXsd'), 20));
                await contextMenu(win, tree, 'CardsXsd', ['Update Service Reference']);
                ctx.record('update-works', await waitForToast(win, /Service reference CardsXsd updated/, 300), await toastText());
                ctx.record('and-writes-reference-cs-again', statSync(join(ws.folder, xsdRef, 'Reference.cs')).mtimeMs > before);
                await clearToasts(win);
            },
            expect: recorded(['a-wsdl-that-imports-xsd-files', 'the-client-is-generated-with-the', 'the-schemas-are-copied-into-the', 'dotnet-build-of-soapclient-succeeds-with', 'the-tree-shows-cardsxsd', 'update-works', 'and-writes-reference-cs-again']),
        },
        {
            id: 'S-service-references.5', title: "The reference Visual Studio made (CardService, net471): Update with and without the .NET Framework <Reference>", budget: 800,
            tour: { do: "**Update Service Reference** on CardService's CardOperations; then remove `<Reference Include=\"System.ServiceModel\" />` from CardService.csproj and update again.", expect: "The first update works or says why in the Output; without the <Reference> it works, ConnectedService.json keeps Visual Studio's format and messageContract.", doc: 'docs/connected-services.md#wcf-update-and-remove' },
            run: async ctx => {
                const { win, tree, ws, until, toastText, read, readWhileWritten, build: dotnetBuild, wsdlDir, xsdDir, expandPath, rowInfo, contextMenu, pickQuick, answerFileDialog, answerInputBox, waitForInputPrompt, modal, waitForToast, clearToasts } = await scope(ctx);
                const vsRef = 'CardService/Connected Services/CardOperations';
                await expandPath(win, tree, ['Services', 'CardService', 'Connected Services']);
                await contextMenu(win, tree, 'CardOperations', ['Update Service Reference']);
                // svcutil 8.0.0 with SDK 10.0.1xx (December 2026) resolves the .NET Framework <Reference> and updates; where it cannot (older SDKs),
                // the update fails and Show Output says to remove the <Reference>
                const outcome = await waitForToast(win, /Updating service reference CardOperations failed|Service reference CardOperations updated/, 300);
                ctx.record('with-a-net-framework-reference-the', !!outcome, await toastText());
                const failed = outcome && /failed/.test(await outcome.innerText()) ? outcome : undefined;
                if (!failed) ctx.notApplicable('and-show-output-explains-to-remove', 'the update of the reference with a .NET Framework <Reference> worked (svcutil resolved it), so there was no failure to explain');
                if (failed) {
                    await failed.getByRole('button', { name: 'Show Output' }).click();
                    const explained = await until(async () => /Remove <Reference Include="System\.ServiceModel" \/>/.test(await win.locator('.part.panel .view-lines').allInnerTexts().then(t => t.join('\n').replace(/ /g, ' '))), 10);
                    ctx.record('and-show-output-explains-to-remove', explained, (await win.locator('.part.panel .view-lines').allInnerTexts()).join('\n').slice(-800));
                }
                await clearToasts(win);
                const project = read('CardService/CardService.csproj');
                writeFileSync(join(ws.folder, 'CardService/CardService.csproj'), project.replace(/\s*<Reference Include="System\.ServiceModel" \/>/, ''));
                await win.waitForTimeout(3000); // deliberate: the old check's pause for the extension to read the changed project before the update (no state to wait for)
                await contextMenu(win, tree, 'CardOperations', ['Update Service Reference']);
                ctx.record('without-it-update-works', await waitForToast(win, /Service reference CardOperations updated/, 300), await toastText());
                const json = existsSync(join(ws.folder, vsRef, 'ConnectedService.json')) ? read(`${vsRef}/ConnectedService.json`) : '';
                ctx.record('connectedservice-json-keeps-visual-studio-s', /Microsoft\.VisualStudio\.ConnectedService\.Wcf/.test(json) && /"messageContract": true/.test(json), json);
                ctx.record('no-dotnet-svcutil-params-json-next', !existsSync(join(ws.folder, vsRef, 'dotnet-svcutil.params.json')));
                ctx.record('reference-cs-generated-with-the-message', existsSync(join(ws.folder, vsRef, 'Reference.cs')) && /MessageContractAttribute/.test(read(`${vsRef}/Reference.cs`)));
                await clearToasts(win);
            },
            expect: recorded(['with-a-net-framework-reference-the', 'and-show-output-explains-to-remove', 'without-it-update-works', 'connectedservice-json-keeps-visual-studio-s', 'no-dotnet-svcutil-params-json-next', 'reference-cs-generated-with-the-message']),
        },
        {
            id: 'S-service-references.6', title: "Remove Service Reference: CardsXsd (not the last one), then CardsApi (Connected Services and WCFMetadata go, the packages stay)", budget: 240,
            tour: { do: "**Remove Service Reference** on CardsXsd, then on CardsApi.", expect: "Each folder goes; after the last one Connected Services and WCFMetadata go, the System.ServiceModel packages stay.", doc: 'docs/connected-services.md#wcf-update-and-remove' },
            run: async ctx => {
                const { win, tree, ws, until, toastText, read, readWhileWritten, build: dotnetBuild, wsdlDir, xsdDir, expandPath, rowInfo, contextMenu, pickQuick, answerFileDialog, answerInputBox, waitForInputPrompt, modal, waitForToast, clearToasts } = await scope(ctx);
                // CardsXsd first (when its part ran): not the last one, Connected Services and WCFMetadata stay
                if (!existsSync(join(ws.folder, 'SoapClient/Connected Services/CardsXsd'))) for (const slug of ['removing-a-reference-that-is-not', 'connected-services-and-wcfmetadata-stay-for']) ctx.notApplicable(slug, 'CardsXsd was not added (its step failed)');
                if (existsSync(join(ws.folder, 'SoapClient/Connected Services/CardsXsd'))) {
                    await contextMenu(win, tree, 'CardsXsd', ['Remove Service Reference']);
                    await (await modal(win))?.press('Remove');
                    ctx.record('removing-a-reference-that-is-not', await until(() => !existsSync(join(ws.folder, 'SoapClient/Connected Services/CardsXsd'))));
                    ctx.record('connected-services-and-wcfmetadata-stay-for', existsSync(join(ws.folder, refDir)) && /WCFMetadata/.test(read('SoapClient/SoapClient.csproj')));
                    await clearToasts(win);
                }
                await contextMenu(win, tree, 'CardsApi', ['Remove Service Reference']);
                const ask = await modal(win);
                ctx.record('remove-asks', !!ask && /Remove the service reference 'CardsApi'/.test(ask.text), ask?.text);
                await ask?.press('Remove');
                const connectedServices = join(ws.folder, 'SoapClient/Connected Services');
                ctx.record('the-folder-and-the-empty-connected', await until(() => !existsSync(connectedServices)),
                    `Connected Services holds ${JSON.stringify(existsSync(connectedServices) ? readdirSync(connectedServices) : [])}, toasts ${await toastText()}`);
                const project = read('SoapClient/SoapClient.csproj');
                ctx.record('wcfmetadata-leaves-the-project-the-packages', !/WCFMetadata/.test(project) && /System\.ServiceModel\.Http/.test(project), project);
                ctx.record('the-tree-drops-cardsapi', await until(async () => !await rowInfo(tree, 'CardsApi'), 20));
            },
            expect: recorded(['removing-a-reference-that-is-not', 'connected-services-and-wcfmetadata-stay-for', 'remove-asks', 'the-folder-and-the-empty-connected', 'wcfmetadata-leaves-the-project-the-packages', 'the-tree-drops-cardsapi']),
        },
    ],
};
