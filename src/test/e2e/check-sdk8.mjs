// README "Requirements": "The .NET SDK 8.0 or later" (docs claims audit, 2026-12-24). A solution made by the 8.0 SDK's own templates in a folder
// whose global.json allows only an 8.0 SDK (`dotnet --version` there is 8.0.x; the newer SDKs installed next to it are not used), in the real VS
// Code without a C# extension:
// - the Solution Explorer shows the .sln with its three projects (console App, library Lib, xUnit v2 test project Lib.Tests on VSTest) and
//   App's package under Dependencies > Packages, from MSBuild's evaluation by the 8.0 SDK
// - Ctrl+Shift+B builds the solution (App.dll and Lib.Tests.dll for net8.0)
// - the Testing view lists Lib.Tests' test after the build and Run All Tests passes it
// - the NuGet manager of the solution lists App's Newtonsoft.Json on Installed, and on Updates (an old version: nuget.org has newer ones)
// Needs an 8.0 SDK and nuget.org.
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempRoot, launch, openSolutionExplorer, expandPath, settle, rowByName, openNuGetManager, runCommand, sh, check, part } from './lib.mjs';
import { testingView } from './lib-testing.mjs';

const sdks = await sh({ folder: '.' }, 'dotnet --list-sdks');
if (!/^8\.0\./m.test(sdks)) {
    console.log(`SKIP  no 8.0 SDK installed:\n${sdks}`);
    process.exit(0);
}

const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
const folder = join(work, 'Sdk8');
mkdirSync(join(folder, '.vscode'), { recursive: true });
writeFileSync(join(folder, '.vscode/settings.json'), '{}');
// Any 8.0 SDK (the newest 8.0 feature band installed), never 9 or later
writeFileSync(join(folder, 'global.json'), JSON.stringify({ sdk: { version: '8.0.100', rollForward: 'latestFeature' } }));
const ws = { work, folder };

const version = (await sh(ws, 'dotnet --version')).trim();
check('dotnet in the folder is an 8.0 SDK', /^8\.0\./.test(version), version);
// The 8.0 templates: a .sln (the 8.0 SDK has no .slnx), net8.0 projects, xUnit v2 with Microsoft.NET.Test.Sdk
const setup = [
    'dotnet new sln -n Sdk8',
    'dotnet new console -n App -o App',
    'dotnet new classlib -n Lib -o Lib',
    'dotnet new xunit -n Lib.Tests -o Lib.Tests',
    'dotnet sln Sdk8.sln add App/App.csproj Lib/Lib.csproj Lib.Tests/Lib.Tests.csproj',
    'dotnet add Lib.Tests/Lib.Tests.csproj reference Lib/Lib.csproj',
    'dotnet add App/App.csproj package Newtonsoft.Json --version 13.0.1',
];
for (const command of setup) {
    const out = await sh(ws, command);
    if (/error/i.test(out) && !/0 Error/.test(out)) console.log(`NOTE  ${command}:\n${out.slice(-600)}`);
}
check('the 8.0 templates made a .sln with net8.0 projects', existsSync(join(folder, 'Sdk8.sln')) && existsSync(join(folder, 'Lib.Tests', 'Lib.Tests.csproj')));

const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);

    await part('the tree', async () => {
        await expandPath(win, tree, ['Sdk8']);
        for (const name of ['App', 'Lib', 'Lib.Tests']) {
            check(`the solution lists ${name}`, await rowByName(tree, name).count() > 0);
        }
        await expandPath(win, tree, ['Sdk8', 'App', 'Dependencies', 'Packages']);
        let found = false;
        for (let i = 0; i < 60 && !found; i++) {
            if (i > 0) await win.waitForTimeout(1000);
            found = await rowByName(tree, 'Newtonsoft.Json*').count() > 0;
        }
        check('App > Dependencies > Packages lists Newtonsoft.Json', found);
    });

    await part('build', async () => {
        const dll = (project, name) => join(folder, project, 'bin', 'Debug', 'net8.0', `${name}.dll`);
        await win.keyboard.press('Control+Shift+b');
        for (let i = 0; i < 120 && !(existsSync(dll('App', 'App')) && existsSync(dll('Lib.Tests', 'Lib.Tests'))); i++) await win.waitForTimeout(1000);
        check('Ctrl+Shift+B builds App and Lib.Tests for net8.0', existsSync(dll('App', 'App')) && existsSync(dll('Lib.Tests', 'Lib.Tests')));
    });

    await part('tests', async () => {
        const view = testingView(win);
        let entries = [];
        await view.waitFor(async () => { entries = await view.walk(); return view.leaves(entries).some(e => e.name === 'Test1'); }, 120);
        check('the Testing view lists Lib.Tests > ... > Test1 after the build', view.leaves(entries).some(e => e.name === 'Test1'), JSON.stringify(entries.map(e => e.key)));
        entries = await view.runAndRead(() => runCommand(win, 'Test: Run All Tests'), list => view.leaves(list).some(e => e.name === 'Test1' && e.state === 'passed'), 300);
        check('Run All Tests passes Test1', view.leaves(entries).some(e => e.name === 'Test1' && e.state === 'passed'), JSON.stringify(entries.map(e => `${e.key} [${e.state}]`)));
    });

    await part('NuGet manager', async () => {
        const manager = await openNuGetManager(win);
        check('the NuGet manager opens', !!manager);
        if (!manager) return;
        const listed = async tab => {
            await manager.getByRole('tab', { name: tab }).first().click();
            for (let i = 0; i < 90; i++) {
                if (i > 0) await win.waitForTimeout(1000);
                const text = await manager.locator('body').innerText({ timeout: 1000 }).catch(() => '');
                if (/Newtonsoft\.Json/.test(text)) return true;
            }
            return false;
        };
        check('Installed lists Newtonsoft.Json', await listed('Installed'));
        check('Updates lists Newtonsoft.Json (13.0.1 is old)', await listed('Updates'));
    });
} finally {
    await app.close();
}
