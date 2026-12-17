// manual-testing.md, "Test Phase 4 (service references)" on a copy of src/__fixtures__/service-references plus a modern SoapClient project (net10.0):
// - add from a WSDL file without dotnet-svcutil: the install question, Install for this Repository writes the tool manifest dotnet-tools.json (the .NET 10 SDK at the root, older ones in .config); the reference folder with
//   Reference.cs and ConnectedService.json, the WCFMetadata item, the System.ServiceModel packages; the tree shows it under Connected Services; dotnet build works
// - update: Reference.cs is written again and the message says so
// - the reference Visual Studio made (CardService, net471): with <Reference Include="System.ServiceModel" /> the update works or its failure explains it; without, Update works and
//   ConnectedService.json keeps messageContract (no dotnet-svcutil.params.json)
// - remove: asks, the folder goes, the last one takes Connected Services and WCFMetadata away, the packages stay
// Runs with a throwaway HOME (the tool and the packages are downloaded into it).
import { existsSync, mkdirSync, copyFileSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, expandPath, rowInfo, contextMenu, pickQuick, answerFileDialog, answerInputBox, waitForInputPrompt, modal, waitForToast, clearToasts, isolateHome, sh, part,
    settle, check,
} from './lib.mjs';

const ws = prepareFixture('service-references', {}, {
    'Services.slnx': '<Solution>\n  <Project Path="CardService/CardService.csproj" />\n  <Project Path="SoapClient/SoapClient.csproj" />\n</Solution>\n',
    'SoapClient/SoapClient.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n\n</Project>\n',
    'SoapClient/Client.cs': 'namespace SoapClient;\n\npublic class Client\n{\n}\n',
});
isolateHome(ws);
// The WSDL to browse for, outside the projects
const wsdlDir = join(ws.work, 'wsdl');
mkdirSync(wsdlDir);
copyFileSync(join(ws.folder, 'CardService/Connected Services/CardOperations/CardOperations.wsdl'), join(wsdlDir, 'CardOperations.wsdl'));
const read = p => readFileSync(join(ws.folder, p), 'utf8');
// While `dotnet new tool-manifest` and `dotnet tool install` write the manifest, Windows refuses to open it (EBUSY, CI run 49654664755):
// polled, a file that cannot be read yet counts as not written yet
const readWhileWritten = p => { try { return existsSync(join(ws.folder, p)) ? read(p) : ''; } catch { return ''; } };
const refDir = 'SoapClient/Connected Services/CardsApi';

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    const toastText = async () => JSON.stringify(await win.locator('.notification-toast').allInnerTexts());
    await expandPath(win, tree, ['Services']);
    await settle(win, tree);

    await part('add with install', async () => {
        await contextMenu(win, tree, 'SoapClient', ['Add Service Reference...']);
        await pickQuick(win, /^WCF Web Service/);
        await pickQuick(win, /Browse for WSDL File/);
        await answerFileDialog(win, join(wsdlDir, 'CardOperations.wsdl'));
        await waitForInputPrompt(win, /Service reference name/);
        await answerInputBox(win, 'CardsApi');
        // the namespace box comes in the same widget with the name as its value: typed before it came, the text went into the name box
        await waitForInputPrompt(win, /Namespace for the generated code/);
        await answerInputBox(win, 'SoapClient.CardsApi');
        const ask = await modal(win, 30);
        check('without dotnet-svcutil it asks to install it', !!ask && /need dotnet-svcutil/.test(ask.text), ask?.text);
        await ask?.press('Install for this Repository');
        const seen = new Set();
        const installed = await until(async () => { for (const text of await win.locator('.notification-toast').allInnerTexts().catch(() => [])) seen.add(text.replace(/\s+/g, ' ')); return ['dotnet-tools.json', '.config/dotnet-tools.json'].some(f => /dotnet-svcutil/i.test(readWhileWritten(f))); }, 180);
        const manifests = () => readdirSync(ws.folder, { recursive: true }).filter(f => /dotnet-tools\.json$/.test(f));
        check('Install for this Repository writes dotnet-tools.json with dotnet-svcutil', installed, `manifests ${JSON.stringify(manifests())}, toasts ${JSON.stringify([...seen])}`);
        // the message may have come (and gone) while the manifest was waited for
        check('the reference is added (message)', [...seen].some(text => /Service reference CardsApi added/.test(text)) || !!await waitForToast(win, /Service reference CardsApi added/, 400), await toastText());
        const referenceCs = existsSync(join(ws.folder, refDir, 'Reference.cs')) ? read(`${refDir}/Reference.cs`) : undefined;
        check('Reference.cs with the namespace', /namespace SoapClient\.CardsApi/.test(referenceCs ?? ''),
            referenceCs === undefined
                ? `no Reference.cs; ${refDir}: ${JSON.stringify(existsSync(join(ws.folder, refDir)) ? readdirSync(join(ws.folder, refDir)) : [])}`
                : `${referenceCs.length} characters; namespace lines ${JSON.stringify(referenceCs.split(/\r?\n/).filter(l => /namespace/.test(l)).slice(0, 5))}; starts ${JSON.stringify(referenceCs.slice(0, 600))}`);
        check('ConnectedService.json and the WSDL next to it', existsSync(join(ws.folder, refDir, 'ConnectedService.json')) && existsSync(join(ws.folder, refDir, 'CardOperations.wsdl')));
        const project = read('SoapClient/SoapClient.csproj');
        check('the project gets WCFMetadata and the System.ServiceModel packages (no old 4.10 ones)', /<WCFMetadata Include="Connected Services"/.test(project) && /System\.ServiceModel\.Http/.test(project) && /System\.ServiceModel\.Primitives/.test(project) && !/Version="4\.10/.test(project), project);
        await expandPath(win, tree, ['Services', 'SoapClient', 'Connected Services']);
        check('the tree shows Connected Services > CardsApi', await until(async () => !!await rowInfo(tree, 'CardsApi'), 20));
        const build = await sh(ws, 'dotnet build SoapClient/SoapClient.csproj 2>&1');
        // its summary says "0 Error(s)" when it succeeds
        check('dotnet build of SoapClient succeeds', /Build succeeded/.test(build) && !/\b[1-9]\d* Error\(s\)/.test(build), build.slice(-1500));
        await clearToasts(win);
    });

    await part('update', async () => {
        const before = statSync(join(ws.folder, refDir, 'Reference.cs')).mtimeMs;
        await contextMenu(win, tree, 'CardsApi', ['Update Service Reference']);
        check('Update Service Reference says it is updated', await waitForToast(win, /Service reference CardsApi updated/, 300), await toastText());
        check('and Reference.cs is written again', statSync(join(ws.folder, refDir, 'Reference.cs')).mtimeMs > before);
        await clearToasts(win);
    });

    await part('reference made by Visual Studio', async () => {
        const vsRef = 'CardService/Connected Services/CardOperations';
        await expandPath(win, tree, ['Services', 'CardService', 'Connected Services']);
        await contextMenu(win, tree, 'CardOperations', ['Update Service Reference']);
        // svcutil 8.0.0 with SDK 10.0.1xx (December 2026) resolves the .NET Framework <Reference> and updates; where it cannot (older SDKs),
        // the update fails and Show Output says to remove the <Reference>
        const outcome = await waitForToast(win, /Updating service reference CardOperations failed|Service reference CardOperations updated/, 300);
        check('with a .NET Framework <Reference> the update works, or fails and says why', !!outcome, await toastText());
        const failed = outcome && /failed/.test(await outcome.innerText()) ? outcome : undefined;
        if (failed) {
            await failed.getByRole('button', { name: 'Show Output' }).click();
            const explained = await until(async () => /Remove <Reference Include="System\.ServiceModel" \/>/.test(await win.locator('.part.panel .view-lines').allInnerTexts().then(t => t.join('\n').replace(/ /g, ' '))), 10);
            check('and Show Output explains to remove the <Reference>', explained, (await win.locator('.part.panel .view-lines').allInnerTexts()).join('\n').slice(-800));
        }
        await clearToasts(win);
        const project = read('CardService/CardService.csproj');
        writeFileSync(join(ws.folder, 'CardService/CardService.csproj'), project.replace(/\s*<Reference Include="System\.ServiceModel" \/>/, ''));
        await win.waitForTimeout(3000);
        await contextMenu(win, tree, 'CardOperations', ['Update Service Reference']);
        check('without it, Update works', await waitForToast(win, /Service reference CardOperations updated/, 300), await toastText());
        const json = existsSync(join(ws.folder, vsRef, 'ConnectedService.json')) ? read(`${vsRef}/ConnectedService.json`) : '';
        check('ConnectedService.json keeps Visual Studio\'s format and messageContract', /Microsoft\.VisualStudio\.ConnectedService\.Wcf/.test(json) && /"messageContract": true/.test(json), json);
        check('no dotnet-svcutil.params.json next to it', !existsSync(join(ws.folder, vsRef, 'dotnet-svcutil.params.json')));
        check('Reference.cs generated with the message contracts', existsSync(join(ws.folder, vsRef, 'Reference.cs')) && /MessageContractAttribute/.test(read(`${vsRef}/Reference.cs`)));
        await clearToasts(win);
    });

    await part('remove', async () => {
        await contextMenu(win, tree, 'CardsApi', ['Remove Service Reference']);
        const ask = await modal(win);
        check('Remove asks', !!ask && /Remove the service reference 'CardsApi'/.test(ask.text), ask?.text);
        await ask?.press('Remove');
        const connectedServices = join(ws.folder, 'SoapClient/Connected Services');
        check('the folder and the empty Connected Services go', await until(() => !existsSync(connectedServices)),
            `Connected Services holds ${JSON.stringify(existsSync(connectedServices) ? readdirSync(connectedServices) : [])}, toasts ${await toastText()}`);
        const project = read('SoapClient/SoapClient.csproj');
        check('WCFMetadata leaves the project, the packages stay', !/WCFMetadata/.test(project) && /System\.ServiceModel\.Http/.test(project), project);
        check('the tree drops CardsApi', await until(async () => !await rowInfo(tree, 'CardsApi'), 20));
    });
} finally { await app.close(); }
