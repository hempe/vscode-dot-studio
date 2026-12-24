// manual-testing.md, "The C# language server follows the Solution Explorer": a folder with two solutions (the sample's Contoso.slnx and
// Other.slnx next to it with Other/App and Other/Lib, App using Lib's Greeter), dotnet.defaultSolution naming Contoso.slnx, the C# extension in the profile.
// .NET: Open Solution... > Other.slnx: the question "Load Other.slnx in the C# language server too?"; Load writes dotnet.defaultSolution
// into .vscode/settings.json and the server loads Other.slnx (its log); go to definition (F12) on Greeter in App lands in Lib's
// Greeter.cs. Open Solution... > Contoso.slnx asks again, Not Now writes nothing; Other.slnx again (the one in the setting) asks nothing.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import {
    prepareWorkspace, launch, openSolutionExplorer, rowByName, settle, check, part, runCommand, pickQuick, waitForToast, clearToasts, toasts,
    editorTabs, screenshotFailure, quickInput, appFramework } from './lib.mjs';
import { logText, cursorOnName } from './lib-refactor.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const project = references => `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n${references}</Project>\n`;
const ws = prepareWorkspace({ 'dotnet.defaultSolution': 'Contoso.slnx' }, {
    'Other.slnx': '<Solution>\n  <Project Path="Other/App/App.csproj" />\n  <Project Path="Other/Lib/Lib.csproj" />\n</Solution>\n',
    'Other/Lib/Lib.csproj': project(''),
    'Other/Lib/Greeter.cs': 'namespace Lib;\n\npublic class Greeter\n{\n    public string Hello() => "Hello";\n}\n',
    'Other/App/App.csproj': project('  <ItemGroup>\n    <ProjectReference Include="..\\Lib\\Lib.csproj" />\n  </ItemGroup>\n'),
    'Other/App/Use.cs': 'using Lib;\n\nnamespace App;\n\npublic class Use\n{\n    public Greeter Greeter { get; } = new();\n}\n',
});
for (const solution of ['Contoso.slnx', 'Other.slnx']) execFileSync('dotnet', ['restore', solution, '-nologo', '-v', 'q'], { cwd: ws.folder, stdio: 'ignore' });
const settings = () => JSON.parse(readFileSync(join(ws.folder, '.vscode/settings.json'), 'utf8') || '{}');
const csharpLog = () => logText(ws, 'C#');
const loads = () => [...csharpLog().matchAll(/\[LanguageServerProjectSystem\] Loading (.*\.sln[xf]?)\.\.\./g)].map(m => m[1].replace(/\\/g, '/'))
    // the profile template's copy brings the logs of the run that made it: only this run's folder counts
    .filter(p => p.startsWith(ws.folder.replace(/\\/g, '/')));
const question = /in the C# language server too\?/;

const { app, win } = await launch(ws, { csharp: true });
try {
    // Two solutions in the folder: the Solution Explorer asks which one first
    if (await quickInput(win, 30)) await pickQuick(win, /^Contoso\.slnx/);
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    const until = async (fn, seconds) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    check('the server loads Contoso.slnx (the setting)', await until(() => /Completed \(re\)load/.test(csharpLog()) && loads().some(p => p.endsWith('/Contoso.slnx')), 180), loads().join(', '));
    const open = async name => {
        await clearToasts(win);
        await runCommand(win, '.NET: Open Solution...');
        await pickQuick(win, new RegExp(`^${name.replace('.', '\\.')}`));
        await until(async () => (await rowByName(tree, name.replace(/\.slnx$/, '')).count()) > 0, 30);
    };

    await part('Open Solution > Other, Load', async () => {
        await open('Other.slnx');
        const toast = await waitForToast(win, question, 30);
        const text = toast ? (await toast.innerText()).replace(/\s+/g, ' ') : '';
        check('the question "Load Other.slnx in the C# language server too?"', /Load Other\.slnx in the C# language server too\?/.test(text), text || JSON.stringify(await toasts(win)));
        const loadsBefore = loads().length;
        await toast?.getByRole('button', { name: 'Load', exact: true }).click();
        check('Load writes dotnet.defaultSolution into .vscode/settings.json', await until(() => settings()['dotnet.defaultSolution'] === 'Other.slnx', 15), JSON.stringify(settings()));
        const loaded = await until(() => loads().slice(loadsBefore).some(p => p.endsWith('/Other.slnx')), 120);
        check('the C# language server loads Other.slnx', loaded, `loads: ${loads().join(', ')}\n${csharpLog().split('\n').slice(-8).join('\n')}`);
        await until(() => /Completed \(re\)load/.test(csharpLog().split(/Loading .*\/Other\.slnx/).slice(1).join('')), 120);

        // Go to definition from a file of the second solution into another of its projects
        let landed = false;
        for (let attempt = 1; attempt <= 6 && !landed; attempt++) {
            await cursorOnName(win, ws, 'Other/App/Use.cs', 'public Greeter Greeter', 'Greeter');
            await win.keyboard.press('F12');
            landed = await until(async () => (await win.locator('.tabs-container .tab.active .label-name').first().textContent({ timeout: 1000 }).catch(() => ''))?.trim() === 'Greeter.cs', 10);
            if (!landed) await win.waitForTimeout(5000); // deliberate: the pause of the retry loop above (the server may still be loading)
        }
        check('F12 on Greeter in App/Use.cs opens Lib/Greeter.cs', landed, JSON.stringify(await editorTabs(win)));
    });

    await part('Open Solution > Contoso, Not Now', async () => {
        const before = readFileSync(join(ws.folder, '.vscode/settings.json'), 'utf8');
        await open('Contoso.slnx');
        const toast = await waitForToast(win, question, 30);
        const text = toast ? (await toast.innerText()).replace(/\s+/g, ' ') : '';
        check('opening the first again asks (Load Contoso.slnx ...)', /Load Contoso\.slnx in the C# language server too\?/.test(text), text || JSON.stringify(await toasts(win)));
        await toast?.getByRole('button', { name: 'Not Now', exact: true }).click();
        await win.waitForTimeout(3000); // deliberate: Not Now writes nothing, so there is no state to wait for
        check('Not Now writes nothing', readFileSync(join(ws.folder, '.vscode/settings.json'), 'utf8') === before, readFileSync(join(ws.folder, '.vscode/settings.json'), 'utf8'));
    });

    await part('Open Solution > Other again', async () => {
        await open('Other.slnx');
        const asked = await waitForToast(win, question, 10);
        check('the solution the server has (the setting) asks nothing', !asked, JSON.stringify(await toasts(win)));
    });
} finally {
    await screenshotFailure(win);
    await app.close();
}
