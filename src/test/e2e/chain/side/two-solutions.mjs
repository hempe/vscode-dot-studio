// Side tour S-two-solutions: manual-testing.md, "The C# language server follows the Solution Explorer" (check-language-server-follows.mjs
// moved in nearly as it was). A folder with two solutions (the sample's Contoso.slnx and Other.slnx next to it with Other/App and Other/Lib,
// App using Lib's Greeter), dotnet.defaultSolution naming Contoso.slnx, the C# extension in the profile. .NET: Open Solution... > Other.slnx:
// the question "Load Other.slnx in the C# language server too?"; Load writes dotnet.defaultSolution into .vscode/settings.json and the
// server loads Other.slnx (its log); go to definition (F12) on Greeter in App lands in Lib's Greeter.cs. Open Solution... > Contoso.slnx
// asks again, Not Now writes nothing; Other.slnx again (the one in the setting) asks nothing.
//
// Fixtures -> how they enter the chain: the old check wrote Other.slnx, its projects and the setting into its Contoso copy and restored
// both solutions before VS Code started; here step 1 writes and restores them and reloads the window (the C# server then starts on two
// solutions with the setting, as the old check's start did).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fresh, json, recorded, runIn } from '../steps-lib.mjs';
import { reloadWindow, treeWithRoot } from '../helpers/p1-paths.mjs';

const ID = 'S-two-solutions';
const DOC = 'docs/solution-explorer.md';
const question = /in the C# language server too\?/;

const project = (tfm, references) => `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n${references}</Project>\n`;
const files = tfm => ({
    'Other.slnx': '<Solution>\n  <Project Path="Other/App/App.csproj" />\n  <Project Path="Other/Lib/Lib.csproj" />\n</Solution>\n',
    'Other/Lib/Lib.csproj': project(tfm, ''),
    'Other/Lib/Greeter.cs': 'namespace Lib;\n\npublic class Greeter\n{\n    public string Hello() => "Hello";\n}\n',
    'Other/App/App.csproj': project(tfm, '  <ItemGroup>\n    <ProjectReference Include="..\\Lib\\Lib.csproj" />\n  </ItemGroup>\n'),
    'Other/App/Use.cs': 'using Lib;\n\nnamespace App;\n\npublic class Use\n{\n    public Greeter Greeter { get; } = new();\n}\n',
});

const settingsText = ctx => readFileSync(ctx.at('.vscode/settings.json'), 'utf8');
const settings = ctx => { try { return JSON.parse(settingsText(ctx) || '{}'); } catch { return {}; } };
const logText = async (ctx, name) => (await import('../../lib-refactor.mjs')).logText(ctx.ws, name);
const csharpLog = ctx => logText(ctx, 'C#');
/** The solutions the C# server loaded, in order (this run's workspace only: the profile template's copy brings older logs) */
const loads = async ctx => [...(await csharpLog(ctx)).matchAll(/\[LanguageServerProjectSystem\] Loading (.*\.sln[xf]?)\.\.\./g)]
    .map(m => m[1].replace(/\\/g, '/')).filter(p => p.startsWith(ctx.ws.folder.replace(/\\/g, '/')));

/** .NET: Open Solution... > `name` (the notifications cleared first); waits until the tree shows it */
async function openSolution(ctx, name) {
    await ctx.L.clearToasts(ctx.win);
    await ctx.L.runCommand(ctx.win, '.NET: Open Solution...');
    await ctx.L.pickQuick(ctx.win, new RegExp(`^${name.replace('.', '\\.')}`));
    const tree = await ctx.tree();
    await ctx.waitFor(async () => (await ctx.L.rowByName(tree, name.replace(/\.slnx$/, '')).count()) > 0, 30);
}

export default {
    id: ID, title: 'The C# language server follows the Solution Explorer', from: 'contoso',
    launch: { csharp: true, ownHome: true },
    leaves: 'Contoso with Other.slnx next to it; dotnet.defaultSolution is Other.slnx',
    steps: [
        {
            id: `${ID}.1`, title: 'Two solutions, dotnet.defaultSolution Contoso.slnx: the C# server loads Contoso.slnx', budget: 420,
            tour: {
                do: 'Add Other.slnx (Other/App using Other/Lib) next to Contoso.slnx, set `dotnet.defaultSolution` to Contoso.slnx, reload the window and pick Contoso.slnx.',
                expect: 'The C# language server loads Contoso.slnx (its log).',
                doc: DOC,
            },
            run: async ctx => {
                const tfm = ctx.L.appFramework();
                // the Solution Explorer has found Contoso.slnx (its first look at the folder) before Other.slnx comes: written earlier,
                // the folder has two solutions at its first look, the Solution Explorer asks which one and the tree stays empty
                await treeWithRoot(ctx, 'Contoso');
                for (const [path, text] of Object.entries(files(tfm))) {
                    mkdirSync(dirname(ctx.at(path)), { recursive: true });
                    writeFileSync(ctx.at(path), text);
                }
                writeFileSync(ctx.at('.vscode/settings.json'), JSON.stringify({ ...settings(ctx), 'dotnet.defaultSolution': 'Contoso.slnx' }, null, 2));
                for (const solution of ['Contoso.slnx', 'Other.slnx']) {
                    const { code, out } = await runIn(ctx, 'dotnet', ['restore', solution, '-nologo', '-v', 'q'], { seconds: 600 });
                    if (code !== 0) ctx.note(`dotnet restore ${solution} (exit ${code}): ${out.slice(-600)}`);
                }
                const before = (await loads(ctx)).length;
                // two solutions in the folder now: the Solution Explorer keeps the one it had (Contoso), it does not ask
                await reloadWindow(ctx, 'Contoso');
                // the log names the solution with the system's separators (Windows: C:\...\Contoso\Contoso.slnx)
                const loaded = await ctx.waitFor(async () => /Completed \(re\)load/.test((await csharpLog(ctx)).split(/Loading .*[\\/]Contoso\.slnx/).slice(1).join(''))
                    && (await loads(ctx)).slice(before).some(p => p.endsWith('/Contoso.slnx')), 240, 1000);
                ctx.record('server-loads-contoso', loaded, (await loads(ctx)).join(', '));
            },
            expect: recorded(['server-loads-contoso']),
        },
        {
            id: `${ID}.2`, title: 'Open Solution... > Other.slnx asks to load it in the C# server; Load writes the setting, the server loads it, F12 crosses its projects', budget: 420,
            tour: {
                do: '**.NET: Open Solution...** > **Other.slnx**; click **Load** on the question; F12 on `Greeter` in Other/App/Use.cs.',
                expect: '"Load Other.slnx in the C# language server too?"; dotnet.defaultSolution is Other.slnx; the server loads it; F12 opens Lib/Greeter.cs.',
                doc: DOC,
            },
            run: async ctx => {
                await fresh(ctx);
                await openSolution(ctx, 'Other.slnx');
                const toast = await ctx.L.waitForToast(ctx.win, question, 30);
                const text = toast ? (await toast.innerText()).replace(/\s+/g, ' ') : '';
                ctx.record('question-load-other', /Load Other\.slnx in the C# language server too\?/.test(text), text || json(await ctx.L.toasts(ctx.win)));
                const loadsBefore = (await loads(ctx)).length;
                await toast?.getByRole('button', { name: 'Load', exact: true }).click();
                ctx.record('load-writes-default-solution', await ctx.waitFor(() => settings(ctx)['dotnet.defaultSolution'] === 'Other.slnx', 15), json(settings(ctx)));
                const loaded = await ctx.waitFor(async () => (await loads(ctx)).slice(loadsBefore).some(p => p.endsWith('/Other.slnx')), 120, 1000);
                ctx.record('server-loads-other', loaded, `loads: ${(await loads(ctx)).join(', ')}\n${(await csharpLog(ctx)).split('\n').slice(-8).join('\n')}`);
                await ctx.waitFor(async () => /Completed \(re\)load/.test((await csharpLog(ctx)).split(/Loading .*[\\/]Other\.slnx/).slice(1).join('')), 120, 1000);

                // go to definition from a file of the second solution into another of its projects (the server may still be loading: tried again)
                const { cursorOnName } = await import('../../lib-refactor.mjs');
                const activeTab = () => ctx.win.locator('.tabs-container .tab.active .label-name').first().textContent({ timeout: 1000 }).then(t => t.trim(), () => '');
                let landed = false;
                for (let attempt = 1; attempt <= 6 && !landed; attempt++) {
                    await cursorOnName(ctx.win, ctx.ws, 'Other/App/Use.cs', 'public Greeter Greeter', 'Greeter');
                    await ctx.win.keyboard.press('F12');
                    landed = await ctx.waitFor(async () => await activeTab() === 'Greeter.cs', attempt === 6 ? 10 : 15);
                }
                ctx.record('f12-opens-lib-greeter', landed, json(await ctx.L.editorTabs(ctx.win)));
            },
            expect: recorded(['question-load-other', 'load-writes-default-solution', 'server-loads-other', 'f12-opens-lib-greeter']),
        },
        {
            id: `${ID}.3`, title: 'Open Solution... > Contoso.slnx asks again; Not Now writes nothing', budget: 120,
            tour: { do: '**.NET: Open Solution...** > **Contoso.slnx**; click **Not Now**.', expect: '"Load Contoso.slnx in the C# language server too?"; .vscode/settings.json unchanged.', doc: DOC },
            run: async ctx => {
                await fresh(ctx);
                const before = settingsText(ctx);
                await openSolution(ctx, 'Contoso.slnx');
                const toast = await ctx.L.waitForToast(ctx.win, question, 30);
                const text = toast ? (await toast.innerText()).replace(/\s+/g, ' ') : '';
                ctx.record('asks-again-contoso', /Load Contoso\.slnx in the C# language server too\?/.test(text), text || json(await ctx.L.toasts(ctx.win)));
                await toast?.getByRole('button', { name: 'Not Now', exact: true }).click();
                // Not Now writes nothing: there is no state to wait for; the file is watched for 3 s and must stay as it was
                const changed = await ctx.waitFor(() => settingsText(ctx) !== before, 3, 250);
                ctx.record('not-now-writes-nothing', !changed, settingsText(ctx));
            },
            expect: recorded(['asks-again-contoso', 'not-now-writes-nothing']),
        },
        {
            id: `${ID}.4`, title: 'Open Solution... > Other.slnx again (the solution in the setting): no question', budget: 90,
            tour: { do: '**.NET: Open Solution...** > **Other.slnx**.', expect: 'No question about the C# language server.', doc: DOC },
            run: async ctx => {
                await fresh(ctx);
                await openSolution(ctx, 'Other.slnx');
                const asked = await ctx.L.waitForToast(ctx.win, question, 10);
                ctx.record('setting-solution-asks-nothing', !asked, json(await ctx.L.toasts(ctx.win)));
            },
            expect: recorded(['setting-solution-asks-nothing']),
        },
    ],
};
