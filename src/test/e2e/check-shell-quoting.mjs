// manual-testing.md, "Review fixes, shell quoting": a solution in a folder `R&D/John's Projects` with a project folder `Shop(2)` (these broke
// the commands that ran as shell command lines):
// - Build, Rebuild, Clean, Restore NuGet Packages on the solution, Pack and Publish on projects, and Ctrl+Shift+B: each ends without an
//   error in its terminal and leaves its output (the dll, a newer dll, no dll, project.assets.json, the .nupkg, the published dll)
// - Add Project Reference... (Dependencies) refuses a circle and a reference to the project itself with a message, and adds a valid one
//   without opening a terminal
// - Remove from Solution of a project whose folder is `Evil$(touch PWNED)` runs no command (no terminal, no PWNED file), and the
//   solution's empty solution folder stays (#130: `dotnet sln remove` dropped every empty one)
// - the NuGet manager installs and uninstalls a package (a local feed) in a project with a folder `error-pages`: success messages
// Runs with a throwaway HOME (the console and library need no packages; the package comes from the local feed).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    launch, openSolutionExplorer, expandPath, contextMenu, contextMenuOn, modal, findFrame, answerFileDialog, waitForToast,
    clearToasts, terminalText, isolateHome, sh, startFeed, settle, part, tempRoot, check, closeActiveEditor, appFramework } from './lib.mjs';
import { openTab, selectPackage, button, search, text, rowIndex } from './cpm-lib.mjs';
import { logText } from './lib-refactor.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
const folder = join(work, 'R&D', "John's Projects");
const ws = { work, folder };
const evil = 'Evil$(touch PWNED)';
const write = (rel, content) => { mkdirSync(join(folder, rel, '..'), { recursive: true }); writeFileSync(join(folder, rel), content); };
const lib = (extra = '') => `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n${extra}\n</Project>\n`;
write('.vscode/settings.json', '{}');
write('Shop(2)/Shop.Lib.csproj', lib());
write('Shop(2)/Greeter.cs', 'namespace Shop.Lib;\n\npublic static class Greeter { public static string Hello() => "Hello"; }\n');
write('App/App.csproj', `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n\n  <ItemGroup>\n    <ProjectReference Include="..\\Shop(2)\\Shop.Lib.csproj" />\n  </ItemGroup>\n\n</Project>\n`);
write('App/Program.cs', 'System.Console.WriteLine(Shop.Lib.Greeter.Hello());\n');
write('App/error-pages/404.html', '<h1>Not found</h1>\n');
write('Tool/Tool.csproj', lib());
write('Tool/ToolThing.cs', 'namespace Tool;\n\npublic class ToolThing { }\n');
write(`${evil}/Evil.csproj`, lib());
write('Quoting.slnx', `<Solution>\n  <Folder Name="/Empty/" />\n  <Project Path="App/App.csproj" />\n  <Project Path="${evil}/Evil.csproj" />\n  <Project Path="Shop(2)/Shop.Lib.csproj" />\n  <Project Path="Tool/Tool.csproj" />\n</Solution>\n`);

// A package on a local feed, the only source
isolateHome(ws);
const feedDir = join(work, 'feed');
const pkg = join(work, 'pkg');
mkdirSync(feedDir, { recursive: true });
mkdirSync(pkg, { recursive: true });
writeFileSync(join(pkg, 'Pkg.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework><Authors>Feed Author</Authors><Description>A package of the local feed</Description></PropertyGroup></Project>');
writeFileSync(join(pkg, 'C.cs'), 'public class C {}');
await sh({ folder: pkg }, 'dotnet build -c Release --disable-build-servers -nologo -v q');
await sh({ folder: pkg }, `dotnet pack --no-build -c Release --disable-build-servers -nologo -v q -p:PackageId=Quoting.Pkg -p:Version=1.0.0 -o "${feedDir}"`);
const feed = await startFeed(feedDir);
write('nuget.config', `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="Local" value="${feed.url}" allowInsecureConnections="true" />\n  </packageSources>\n</configuration>\n`);

const pwned = () => existsSync(join(folder, 'PWNED')) || existsSync(join(folder, evil, 'PWNED')) || existsSync(join(work, 'R&D', 'PWNED'));
const { app, win } = await launch(ws, { args: ['--password-store=basic'] });
try {
    const tree = await openSolutionExplorer(win);
    const until = async (fn, seconds = 20) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    const terminals = () => win.locator('.terminal-wrapper').count();
    const slnx = () => readFileSync(join(folder, 'Quoting.slnx'), 'utf8');
    await expandPath(win, tree, ['Quoting']);
    await settle(win, tree);

    await part('Remove from Solution with $( in the path', async () => {
        const before = await terminals();
        await contextMenu(win, tree, 'Evil', ['Remove from Solution']);
        const ask = await modal(win, 3);
        if (ask) await ask.press('Remove');
        check('the project leaves the solution file', await until(() => !/Evil/.test(slnx())), slnx());
        await win.waitForTimeout(1500); // deliberate: no terminal may open within 1.5 s (nothing to wait for)
        check('no terminal opened', await terminals() === before, `${before} -> ${await terminals()}`);
        check('and nothing ran: no PWNED file', !pwned());
        check('the empty solution folder stays (#130)', slnx().includes('  <Folder Name="/Empty/" />\n'), slnx());
        rmSync(join(folder, evil), { recursive: true, force: true });
    });

    /** The task's terminal: waits until `done()` and the terminal says the task ended; no error in it */
    const task = async (name, start, done, seconds = 180) => {
        await clearToasts(win);
        await start();
        const finished = await until(async () => await done() && /Terminal will be reused|press any key to close/i.test(await terminalText(win)), seconds);
        const output = await terminalText(win);
        check(`${name}: it ends with its result`, finished, output.slice(-600));
        check(`${name}: no error in its terminal`, !/exit code: [1-9]|: error |syntax error|unexpected EOF|command not found/i.test(output), output.slice(-600));
    };
    const appDll = join(folder, `App/bin/Debug/${tfm}/App.dll`);
    const libDll = join(folder, `Shop(2)/bin/Debug/${tfm}/Shop.Lib.dll`);

    await part('Build, Rebuild, Clean and Restore on the solution', async () => {
        await task('Build', () => contextMenu(win, tree, 'Quoting', ['Build']), () => existsSync(appDll) && existsSync(libDll));
        const built = statSync(appDll).mtimeMs;
        await win.waitForTimeout(1500);
        await task('Rebuild', () => contextMenu(win, tree, 'Quoting', ['Rebuild']), () => existsSync(appDll) && statSync(appDll).mtimeMs > built);
        await task('Clean', () => contextMenu(win, tree, 'Quoting', ['Clean']), () => !existsSync(appDll) && !existsSync(libDll));
        const assets = join(folder, 'Shop(2)/obj/project.assets.json');
        rmSync(assets, { force: true });
        await task('Restore NuGet Packages', () => contextMenu(win, tree, 'Quoting', ['Restore NuGet Packages']), () => existsSync(assets));
        check('nothing ran from the names: no PWNED file', !pwned());
    });

    await part('Ctrl+Shift+B', async () => {
        rmSync(join(folder, 'App/bin'), { recursive: true, force: true });
        // The key with the focus in the editor area (a click on the solution row would toggle it)
        await task('Ctrl+Shift+B', async () => { await win.locator('.part.editor').click(); await win.waitForTimeout(500); await win.keyboard.press('Control+Shift+B'); }, () => existsSync(appDll));
    });

    await part('Pack', async () => {
        await expandPath(win, tree, ['Quoting']);
        await contextMenu(win, tree, 'Shop.Lib', ['Pack']);
        const packed = await waitForToast(win, /Packed .*\.nupkg/, 180);
        check('Pack on Shop.Lib in Shop(2): the message names the .nupkg', !!packed, JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
        const nupkgs = ['Debug', 'Release'].flatMap(c => { const d = join(folder, 'Shop(2)/bin', c); return existsSync(d) ? readdirSync(d).filter(f => f.endsWith('.nupkg')) : []; });
        check('and the .nupkg is there', nupkgs.length > 0, JSON.stringify(nupkgs));
        await clearToasts(win);
    });

    await part('Publish', async () => {
        await expandPath(win, tree, ['Quoting']);
        await contextMenu(win, tree, 'App', ['Publish...']);
        const panel = await findFrame(win, /Publish App/, 40);
        check('Publish... opens the tab', !!panel);
        const location = panel.locator('#new-location');
        if (!(await location.inputValue()).trim()) await location.fill('bin/Release/publish/');
        const dir = (await location.inputValue()).trim();
        await panel.getByRole('button', { name: 'Finish' }).click();
        await win.waitForTimeout(1500);
        await panel.getByRole('button', { name: 'Publish', exact: true }).click();
        const body = async () => (await panel.locator('body').innerText()).replace(/\s+/g, ' ');
        check('Publish ends with "Published."', await until(async () => /Published\. Open folder/.test(await body()), 240), (await body()).slice(0, 400));
        const out = join(folder, 'App', dir.replace(/\\/g, '/'));
        check('the published App.dll is there', existsSync(join(out, 'App.dll')), `${out}: ${existsSync(out) ? readdirSync(out).join(', ') : 'missing'}`);
        await closeActiveEditor(win);
        await win.waitForTimeout(800);
    });

    await part('Add Project Reference...', async () => {
        await expandPath(win, tree, ['Quoting']);
        const libProject = join(folder, 'Shop(2)/Shop.Lib.csproj');
        const before = readFileSync(libProject, 'utf8');
        // The Dependencies row right below a project's row
        const dependenciesOf = async project => {
            await expandPath(win, tree, [project]);
            await settle(win, tree);
            const at = await rowIndex(tree, project);
            return tree.locator('.tree-node').nth(await rowIndex(tree, 'Dependencies', at));
        };
        const libDependencies = () => dependenciesOf('Shop.Lib');
        await contextMenuOn(win, await libDependencies(), ['Add Project Reference...']);
        await answerFileDialog(win, join(folder, 'App/App.csproj'));
        check('App onto Shop.Lib (App references Shop.Lib): refused as a circle', !!await waitForToast(win, /circular/i, 15), JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
        await clearToasts(win);
        await contextMenuOn(win, await libDependencies(), ['Add Project Reference...']);
        await answerFileDialog(win, libProject);
        check('Shop.Lib onto itself: refused', !!await waitForToast(win, /itself/i, 15), JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
        check('Shop.Lib.csproj unchanged', readFileSync(libProject, 'utf8') === before);
        await clearToasts(win);
        const toolDependencies = await dependenciesOf('Tool');
        const terminalsBefore = await terminals();
        await contextMenuOn(win, toolDependencies, ['Add Project Reference...']);
        await answerFileDialog(win, libProject);
        const toolProject = join(folder, 'Tool/Tool.csproj');
        check('Shop.Lib onto Tool: the reference is added', await until(() => /<ProjectReference Include="\.\.[\\/]Shop\(2\)[\\/]Shop\.Lib\.csproj"/.test(readFileSync(toolProject, 'utf8')), 30), readFileSync(toolProject, 'utf8'));
        check('without opening a terminal', await terminals() === terminalsBefore, `${terminalsBefore} -> ${await terminals()}`);
    });

    await part('NuGet Install and Uninstall with an error-pages folder', async () => {
        await expandPath(win, tree, ['Quoting']);
        await contextMenu(win, tree, 'App', ['Manage NuGet Packages...']);
        const manager = await findFrame(win, /Browse\s+Installed\s+Updates/, 60);
        check('the NuGet manager opens for App under R&D', !!manager);
        await search(win, manager, 'Quoting.Pkg');
        await selectPackage(win, manager, 'Quoting.Pkg');
        await button(manager, 'Install').click();
        const installed = await waitForToast(win, /Successfully installed Quoting\.Pkg|Failed to install|with errors/, 120);
        check('Install: "Successfully installed"', !!installed && /Successfully installed Quoting\.Pkg/.test(await installed.innerText()), JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
        check('App.csproj has the PackageReference', /<PackageReference Include="Quoting\.Pkg"/.test(readFileSync(join(folder, 'App/App.csproj'), 'utf8')));
        await clearToasts(win);
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, 'Quoting.Pkg');
        await button(manager, 'Uninstall').click();
        const ask = await modal(win, 3);
        if (ask) await ask.press('Uninstall').catch(() => ask.press('Remove'));
        const removed = await waitForToast(win, /Successfully uninstalled Quoting\.Pkg|Failed to uninstall/, 120);
        const uninstalled = !!removed && /Successfully uninstalled/.test(await removed.innerText());
        // "Check logs for details": the extension's log says why (dotnet remove package's output)
        if (!uninstalled) await win.waitForTimeout(1500); // deliberate: only on a failure, lets the log be written before it is quoted in the failure's detail
        const log = uninstalled ? [] : logText(ws, 'Shinobi .NET Studio').split('\n');
        const why = log.slice(Math.max(0, log.findLastIndex(line => /Uninstalling package/.test(line)))).slice(0, 80).join('\n');
        check('Uninstall: "Successfully uninstalled"', uninstalled, `${JSON.stringify(await win.locator('.notification-toast').allInnerTexts())}\n${why}`);
        check('the PackageReference is gone', !/Quoting\.Pkg/.test(readFileSync(join(folder, 'App/App.csproj'), 'utf8')));
        check('the manager shows no error', !/Search failed|error/i.test((await text(manager)).replace(/error-pages/g, '')), (await text(manager)).slice(0, 400));
    });
    check('in the end: no PWNED file anywhere', !pwned());
} finally { await app.close(); feed.close(); }
