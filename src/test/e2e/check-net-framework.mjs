// docs/run-and-debug.md, ".NET Framework projects": SDK-style projects that target .NET Framework, on a copy of src/__fixtures__/net-framework
// (Legacy.App: net48 console app with Newtonsoft.Json; Multi.Lib: net48;net10.0), once as the .slnx and once as the .sln (the other solution
// file deleted in the copy). No Mono needed: the SDK builds them with Microsoft.NETFramework.ReferenceAssemblies.
// - the tree: Legacy.App's Program.cs and Dependencies > Packages > Newtonsoft.Json (13.0.3), Multi.Lib's Greeter.cs
// - Build on the solution: Legacy.App.exe (net48) and Multi.Lib.dll for net48 and net10.0
// - Select Framework lists net48 and net10.0 (net10.0 only Multi.Lib has; on the .slnx it once listed nothing)
// - the NuGet manager on Legacy.App installs a package (Fx.Pkg from a local feed) and removes it again
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareFixture, launch, openSolutionExplorer, settle, check, part, expandPath, rowByName, contextMenu, runCommand, quickItems,
    findFrame, startFeed, sh, waitForToast, clearToasts, modal, terminalText, tempRoot, appFramework } from './lib.mjs';
import { search, selectPackage, button, openTab, text, until, closeEditors } from './cpm-lib.mjs';
import { checkEventually } from './expect.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

// One local package for the manager (nuget.org stays a source: the fixture's Newtonsoft.Json and the reference assemblies come from it)
const feedDir = mkdtempSync(join(tempRoot, 'shinobi-pw-feed-'));
const pkg = join(feedDir, 'src');
mkdirSync(join(feedDir, 'packages'), { recursive: true });
mkdirSync(pkg, { recursive: true });
writeFileSync(join(pkg, 'Pkg.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework><PackageId>Fx.Pkg</PackageId><Version>1.0.0</Version><Authors>Feed Author</Authors><Description>A package of the local feed</Description></PropertyGroup></Project>');
writeFileSync(join(pkg, 'C.cs'), 'public class C {}');
console.log(await sh({ folder: pkg }, `dotnet pack -c Release --disable-build-servers -nologo -v q -o "${join(feedDir, 'packages')}"`));
const feed = await startFeed(join(feedDir, 'packages'));

try {
    for (const format of ['slnx', 'sln']) {
        const ws = prepareFixture('net-framework', {}, {
            'nuget.config': `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <add key="Local" value="${feed.url}" allowInsecureConnections="true" />\n  </packageSources>\n</configuration>\n`,
        });
        rmSync(join(ws.folder, format === 'slnx' ? 'NetFramework.sln' : 'NetFramework.slnx'));
        const solution = `NetFramework.${format}`;
        const restored = await sh(ws, `dotnet restore ${solution} --disable-build-servers`);
        if (/error/i.test(restored)) console.log(`restore said:\n${restored}`);
        const { app, win } = await launch(ws, { args: ['--password-store=basic'] });
        try {
            const tree = await openSolutionExplorer(win);
            await settle(win, tree);

            await part(`[${format}] the tree`, async () => {
                await expandPath(win, tree, ['NetFramework', 'Legacy.App']);
                check(`[${format}] Legacy.App shows Program.cs`, await rowByName(tree, 'Program.cs').count() > 0);
                await expandPath(win, tree, ['Dependencies', 'Packages']);
                const newtonsoft = rowByName(tree, 'Newtonsoft.Json*');
                await newtonsoft.waitFor({ timeout: 30000 }).catch(() => {});
                const label = (await newtonsoft.textContent().catch(() => '') ?? '').replace(/\s+/g, ' ').trim();
                check(`[${format}] Legacy.App > Dependencies > Packages shows Newtonsoft.Json (13.0.3)`, /Newtonsoft\.Json.*13\.0\.3/.test(label), label);
                await expandPath(win, tree, ['Multi.Lib']);
                check(`[${format}] Multi.Lib shows Greeter.cs`, await until(win, async () => await rowByName(tree, 'Greeter.cs').count() > 0, 30));
            });

            await part(`[${format}] Build`, async () => {
                const outputs = ['Legacy.App/bin/Debug/net48/Legacy.App.exe', 'Multi.Lib/bin/Debug/net48/Multi.Lib.dll', `Multi.Lib/bin/Debug/${tfm}/Multi.Lib.dll`];
                await contextMenu(win, tree, 'NetFramework', ['Build']);
                const built = await until(win, async () => outputs.every(file => existsSync(join(ws.folder, file))), 240);
                check(`[${format}] Build on the solution writes ${outputs.join(', ')}`, built,
                    `${JSON.stringify(outputs.filter(file => !existsSync(join(ws.folder, file))))} missing; ${(await terminalText(win)).slice(-800)}`);
                await checkEventually(`[${format}] the build reports no error`, () => terminalText(win), text => /Build succeeded|0 Error/.test(text), { timeout: 20000, detail: text => text.slice(-800) });
            });

            await part(`[${format}] Select Framework`, async () => {
                let items = [];
                // The frameworks come once the projects are loaded: asked again until both are there
                await until(win, async () => {
                    await runCommand(win, '.NET: Select Framework');
                    items = await quickItems(win);
                    await win.keyboard.press('Escape');
                    return items.some(item => /\bnet48\b/.test(item)) && items.some(item => new RegExp(String.raw`\b${tfm.replace('.', '\\.')}\b`).test(item));
                }, 60);
                check(`[${format}] Select Framework lists net48 and ${tfm} (Multi.Lib's)`, items.some(item => /\bnet48\b/.test(item)) && items.some(item => new RegExp(String.raw`\b${tfm.replace('.', '\\.')}\b`).test(item)), JSON.stringify(items));
            });

            await part(`[${format}] NuGet install and remove on Legacy.App`, async () => {
                const project = join(ws.folder, 'Legacy.App/Legacy.App.csproj');
                await contextMenu(win, tree, 'Legacy.App', ['Manage NuGet Packages...']);
                const manager = await findFrame(win, /Browse\s+Installed\s+Updates/, 60);
                check(`[${format}] the NuGet manager opens for Legacy.App`, !!manager);
                await search(win, manager, 'Fx.Pkg');
                await selectPackage(win, manager, 'Fx.Pkg');
                await button(manager, 'Install').click();
                const installed = await waitForToast(win, /Successfully installed Fx\.Pkg|Failed to install|with errors/, 120);
                check(`[${format}] Install: "Successfully installed Fx.Pkg"`, !!installed && /Successfully installed Fx\.Pkg/.test(await installed.innerText()), JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
                check(`[${format}] Legacy.App.csproj has the PackageReference`, /<PackageReference Include="Fx\.Pkg"/.test(readFileSync(project, 'utf8')), readFileSync(project, 'utf8'));
                await clearToasts(win);
                await openTab(win, manager, 'Installed');
                await selectPackage(win, manager, 'Fx.Pkg');
                await button(manager, 'Uninstall').click();
                const ask = await modal(win, 3);
                if (ask) await ask.press('Uninstall').catch(() => ask.press('Remove'));
                const removed = await waitForToast(win, /Successfully uninstalled Fx\.Pkg|Failed to uninstall/, 120);
                check(`[${format}] Uninstall: "Successfully uninstalled"`, !!removed && /Successfully uninstalled/.test(await removed.innerText()), JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
                check(`[${format}] the PackageReference is gone, Newtonsoft.Json stays`, !/Fx\.Pkg/.test(readFileSync(project, 'utf8')) && /Newtonsoft\.Json/.test(readFileSync(project, 'utf8')), readFileSync(project, 'utf8'));
                check(`[${format}] the manager shows no error`, !/Search failed|error/i.test(await text(manager)), (await text(manager)).slice(0, 400));
                await closeEditors(win);
            });
        } finally {
            await app.close();
        }
    }
} finally {
    feed.close();
}
