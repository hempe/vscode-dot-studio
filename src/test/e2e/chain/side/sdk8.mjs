// Side tour S-sdk8: README "Requirements", "The .NET SDK 8.0 or later" (check-sdk8.mjs moved in nearly as it was). A folder Sdk8 whose
// global.json allows only an 8.0 SDK (`dotnet --version` there is 8.0.x; newer SDKs installed next to it are not used), a solution made by
// the 8.0 SDK's own templates (a .sln, console App, library Lib, xUnit v2 Lib.Tests on VSTest), VS Code without the C# extension:
// - the Solution Explorer shows the three projects and App's package under Dependencies > Packages (MSBuild's evaluation by the 8.0 SDK)
// - Ctrl+Shift+B builds App.dll and Lib.Tests.dll for net8.0
// - the Testing view lists Lib.Tests' test after the build and Run All Tests passes it
// - the NuGet manager lists Newtonsoft.Json on Installed and on Updates (13.0.1 is old)
// Needs an 8.0 SDK (the old check skipped without one: `needs: ['sdk:8']`) and nuget.org.
//
// Fixtures -> how they enter the chain: the old check wrote the folder (global.json) and ran the templates before VS Code started; here
// the side tour starts in a folder Sdk8 with only global.json (a copy of src/__fixtures__/dotnet-new without its file), step 1 runs the
// templates and reloads the window. A HOME of its own (ownHome): the restore reads no NuGet.Config of the user.
import { existsSync } from 'node:fs';
import { json, recorded, runIn } from '../steps-lib.mjs';
import { reloadWindow } from '../helpers/p1-paths.mjs';

const ID = 'S-sdk8';
const testing = async ctx => (await import('../../lib-testing.mjs')).testingView(ctx.win);

export default {
    id: ID, title: 'A solution of the 8.0 SDK', from: 'fixture:dotnet-new',
    fixture: {
        folder: 'Sdk8',
        rename: { 'templatecache.json': null },
        // any 8.0 SDK (the newest 8.0 feature band installed), never 9 or later
        files: { 'global.json': JSON.stringify({ sdk: { version: '8.0.100', rollForward: 'latestFeature' } }) },
    },
    needs: ['sdk:8'],
    launch: { ownHome: true },
    leaves: 'Sdk8 built by the 8.0 SDK, its test passed',
    steps: [
        {
            id: `${ID}.1`, title: 'The 8.0 SDK\'s templates make a .sln with net8.0 projects; the window shows it', budget: 420,
            tour: {
                do: 'In a folder whose global.json allows only an 8.0 SDK, run `dotnet new sln`, `console`, `classlib`, `xunit`, add them and Newtonsoft.Json 13.0.1; reload the window.',
                expect: '`dotnet --version` is 8.0.x; Sdk8.sln with App, Lib and Lib.Tests; the Solution Explorer shows Sdk8.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                const version = (await runIn(ctx, 'dotnet', ['--version'])).out.trim();
                ctx.record('dotnet-is-8', /^8\.0\./.test(version), version);
                const setup = [
                    ['new', 'sln', '-n', 'Sdk8'],
                    ['new', 'console', '-n', 'App', '-o', 'App'],
                    ['new', 'classlib', '-n', 'Lib', '-o', 'Lib'],
                    ['new', 'xunit', '-n', 'Lib.Tests', '-o', 'Lib.Tests'],
                    ['sln', 'Sdk8.sln', 'add', 'App/App.csproj', 'Lib/Lib.csproj', 'Lib.Tests/Lib.Tests.csproj'],
                    ['add', 'Lib.Tests/Lib.Tests.csproj', 'reference', 'Lib/Lib.csproj'],
                    ['add', 'App/App.csproj', 'package', 'Newtonsoft.Json', '--version', '13.0.1'],
                ];
                for (const args of setup) {
                    const { code, out } = await runIn(ctx, 'dotnet', args);
                    if (code !== 0) ctx.note(`dotnet ${args.join(' ')} (exit ${code}):\n${out.slice(-600)}`);
                }
                ctx.record('templates-made-sln', existsSync(ctx.at('Sdk8.sln')) && existsSync(ctx.at('Lib.Tests', 'Lib.Tests.csproj')));
                await reloadWindow(ctx, 'Sdk8');
            },
            expect: recorded(['dotnet-is-8', 'templates-made-sln']),
        },
        {
            id: `${ID}.2`, title: 'The tree lists the three projects and App\'s package', budget: 150,
            tour: { do: 'Expand **Sdk8** and **App** > **Dependencies** > **Packages**.', expect: 'App, Lib, Lib.Tests; Newtonsoft.Json under Packages.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Sdk8']);
                for (const name of ['App', 'Lib', 'Lib.Tests']) ctx.record('solution-lists', await ctx.waitFor(async () => await ctx.L.rowByName(tree, name).count() > 0, 30), name);
                await ctx.L.expandPath(ctx.win, tree, ['Sdk8', 'App', 'Dependencies', 'Packages']);
                ctx.record('packages-lists-newtonsoft', await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Newtonsoft.Json*').count() > 0, 60, 1000));
            },
            expect: recorded(['solution-lists', 'packages-lists-newtonsoft']),
        },
        {
            id: `${ID}.3`, title: 'Ctrl+Shift+B builds App and Lib.Tests for net8.0', budget: 240,
            tour: { do: 'Press **Ctrl+Shift+B**.', expect: 'App.dll and Lib.Tests.dll in bin/Debug/net8.0.', doc: 'docs/error-list.md' },
            run: async ctx => {
                const dll = (project, name) => ctx.at(project, 'bin', 'Debug', 'net8.0', `${name}.dll`);
                await ctx.win.locator('.part.editor').click().catch(() => {});
                await ctx.win.keyboard.press('Control+Shift+b');
                ctx.record('builds-net8', await ctx.waitFor(() => existsSync(dll('App', 'App')) && existsSync(dll('Lib.Tests', 'Lib.Tests')), 180, 1000));
            },
            expect: recorded(['builds-net8']),
        },
        {
            id: `${ID}.4`, title: 'The Testing view lists Test1 after the build; Run All Tests passes it', budget: 480,
            tour: { do: 'Open the **Testing** view; **Test: Run All Tests**.', expect: 'Lib.Tests > ... > Test1 is listed and passes.', doc: 'docs/tests.md' },
            run: async ctx => {
                const view = await testing(ctx);
                let entries = [];
                await view.waitFor(async () => { entries = await view.walk(); return view.leaves(entries).some(e => e.name === 'Test1'); }, 120);
                ctx.record('testing-lists-test1', view.leaves(entries).some(e => e.name === 'Test1'), json(entries.map(e => e.key)));
                entries = await view.runAndRead(() => ctx.L.runCommand(ctx.win, 'Test: Run All Tests'), list => view.leaves(list).some(e => e.name === 'Test1' && e.state === 'passed'), 300);
                ctx.record('run-all-passes', view.leaves(entries).some(e => e.name === 'Test1' && e.state === 'passed'), json(entries.map(e => `${e.key} [${e.state}]`)));
            },
            expect: recorded(['testing-lists-test1', 'run-all-passes']),
        },
        {
            id: `${ID}.5`, title: 'The NuGet manager lists Newtonsoft.Json on Installed and on Updates', budget: 240,
            tour: { do: '**.NET: Open NuGet Package Manager for Solution**; look at **Installed** and **Updates**.', expect: 'Newtonsoft.Json on both (13.0.1 is old).', doc: 'docs/nuget.md' },
            run: async ctx => {
                const manager = await ctx.L.openNuGetManager(ctx.win);
                ctx.record('manager-opens', !!manager);
                if (!manager) return;
                const listed = async tab => {
                    await manager.getByRole('tab', { name: tab }).first().click();
                    return ctx.waitFor(async () => /Newtonsoft\.Json/.test(await manager.locator('body').innerText({ timeout: 1000 }).catch(() => '')), 90, 1000);
                };
                ctx.record('installed-lists', await listed('Installed'));
                ctx.record('updates-lists', await listed('Updates'));
            },
            expect: recorded(['manager-opens', 'installed-lists', 'updates-lists']),
        },
    ],
};
