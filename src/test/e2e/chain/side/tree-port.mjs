// Side tour S-tree-port: the Solution Explorer's project menus and the first features taken over from vscode-solution-explorer, on a
// fresh copy of Contoso without the C# extension (as the old checks ran). Lift and shift of check-project-menus.mjs (solution folder
// names, Unload/Reload Project on .slnx and on .sln, Pack, Open Launch Settings, Manage User Secrets) and check-port-tree-basics.mjs
// (project icons, Dependencies > Projects, an unavailable project, a missing file, rename by case, wwwroot, Preview Selected Items,
// paste into the same folder, Ctrl+Shift+A / Shift+Alt+A, Add Existing Item As Link, Refresh, Cut and Paste of a project, Open in
// Solution Explorer). Each check(...) of the old checks is a ctx.record of the step that does its part.
//
// Fixtures -> how they enter the chain: the old checks wrote their files before VS Code started; here setup steps write them while it
// runs (the tree follows the file watchers). The old checks' second launch() ("after a restart", the .sln run) is Developer: Reload
// Window (the unloaded projects are kept in the workspace state, which a reload keeps as a restart does). A HOME of its own (`ownHome`):
// the user secrets land below it and no restore reads the user's NuGet.Config.
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { git } from '../runner/checkpoints.mjs';
import { contosoOutputs, fresh, homeEnv, json, recorded, runIn, sampleText } from '../steps-lib.mjs';

const ID = 'S-tree-port';
const solutionFile = ctx => existsSync(ctx.at('Contoso.slnx')) ? 'Contoso.slnx' : 'Contoso.sln';
const solutionText = ctx => readFileSync(ctx.at(solutionFile(ctx)), 'utf8');
const read = (ctx, path) => existsSync(ctx.at(path)) ? readFileSync(ctx.at(path), 'utf8') : '';
const toasts = ctx => ctx.win.locator('.notification-toast').allInnerTexts().catch(() => []);
/** Waits (5 s at most) until the row is selected */
const isSelected = (ctx, tree, name) => ctx.waitFor(async () => /\bselected\b/.test(await ctx.L.rowByName(tree, name).getAttribute('class', { timeout: 1000 }).catch(() => '')), 5, 200);
const firstRow = tree => tree.locator('.tree-node').first().textContent().then(t => t.trim(), () => '');

/** Developer: Reload Window, then the Solution Explorer with the solution `root` at its top (what the old checks' second launch() did) */
async function reloadWindow(ctx, root = 'Contoso') {
    await ctx.L.runCommand(ctx.win, 'Developer: Reload Window');
    let tree;
    const ok = await ctx.waitFor(async () => {
        tree = await ctx.L.openSolutionExplorer(ctx.win).catch(() => undefined);
        return !!tree && await firstRow(tree) === root;
    }, 120, 1000);
    if (!ok) throw new Error(`after Reload Window the tree's first row is not ${root}`);
    return ctx.tree();
}

/** The rows of the expanded tree: the projects of the sample open below src and tests */
async function openSrcAndTests(ctx, tree) {
    await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
    await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'tests']);
    await ctx.L.settle(ctx.win, tree);
}

// --- check-project-menus.mjs, the loop over .slnx and .sln --------------------------------------------------------------------

/** Solution folder names (detour: the solution file as before afterwards) */
const solutionFolders = (id, kind) => ({
    id, title: `[${kind}] Add Solution Folder or Rename to a name the folder next to it has: an error, the file unchanged; under another parent it works`, budget: 180, detour: true,
    tour: {
        do: `(${kind}) Right-click **Contoso** > **Add** > **New Solution Folder** "src", then "SRC"; rename **tests** to "src"; right-click **tests** > **Add** > **New Solution Folder** "src".`,
        expect: 'The first three show an error and leave the solution file alone; tests/src is made.',
        doc: 'docs/solution-explorer.md',
    },
    run: async ctx => {
        await fresh(ctx);
        const tree = await ctx.tree();
        await ctx.L.expandPath(ctx.win, tree, ['Contoso']);
        const before = solutionText(ctx);
        for (const name of ['src', 'SRC']) {
            await ctx.L.contextMenu(ctx.win, tree, 'Contoso', ['Add', 'New Solution Folder']);
            await ctx.L.answerInput(ctx.win, name);
            const toast = await ctx.L.waitForToast(ctx.win, /already exists/, 10);
            ctx.record('add-folder-error', !!toast, `"${name}": ${json(await toasts(ctx))}`);
            ctx.record('add-folder-unchanged', solutionText(ctx) === before, solutionText(ctx).slice(0, 600));
            await ctx.L.clearToasts(ctx.win);
        }
        await ctx.L.renameRow(ctx.win, tree, 'tests', 'src');
        ctx.record('rename-error', !!await ctx.L.waitForToast(ctx.win, /already|exists|taken/i, 10), json(await toasts(ctx)));
        ctx.record('rename-unchanged', solutionText(ctx) === before, solutionText(ctx).slice(0, 600));
        await ctx.L.clearToasts(ctx.win);
        await ctx.L.contextMenu(ctx.win, tree, 'tests', ['Add', 'New Solution Folder']);
        await ctx.L.answerInput(ctx.win, 'src');
        const made = await ctx.waitFor(() => kind === 'slnx' ? /Name="\/tests\/src\/"/.test(solutionText(ctx)) : (solutionText(ctx).match(/= "src", "src"/g) ?? []).length === 2, 10, 300);
        ctx.record('same-name-other-parent', made, solutionText(ctx).slice(0, 600));
    },
    expect: recorded(['add-folder-error', 'add-folder-unchanged', 'rename-error', 'rename-unchanged', 'same-name-other-parent']),
});

/** Unload Project on Shop.Worker; Build on the solution skips it */
const unloadProject = (id, kind) => ({
    id, title: `[${kind}] Unload Project greys Shop.Worker out; Build on the solution skips it`, budget: 600,
    tour: {
        do: `(${kind}) Right-click **Shop.Worker** > **Unload Project**; right-click **Contoso** > **Build**.`,
        expect: 'Shop.Worker (unloaded), greyed out, without children; its menu offers Reload Project and no Build; the build makes every output but Shop.Worker\'s.',
        doc: 'docs/solution-explorer.md',
    },
    run: async ctx => {
        await fresh(ctx);
        const tree = await ctx.tree();
        await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
        await ctx.L.contextMenu(ctx.win, tree, 'Shop.Worker', ['Unload Project']);
        let info;
        const unloaded = await ctx.waitFor(async () => { info = await ctx.L.rowInfo(tree, 'Shop.Worker (unloaded)'); return !!info && !info.expandable; }, 10, 300);
        ctx.record('unloaded-row', unloaded, json(info));
        ctx.record('greyed-out', await tree.locator('.tree-node.unloaded').count() === 1, `${await tree.locator('.tree-node.unloaded').count()} unloaded rows`);
        const menu = await ctx.L.menuLabels(ctx.win, tree, 'Shop.Worker (unloaded)');
        ctx.record('menu-reload-no-build', menu.includes('Reload Project') && !menu.includes('Build'), json(menu));
        // every project's bin deleted (the old check: Shop.Worker's and Shop.Core's): the outputs that come back are this build's
        for (const dir of ['src', 'tests']) for (const p of readdirSync(ctx.at(dir))) rmSync(ctx.at(dir, p, 'bin'), { recursive: true, force: true });
        await ctx.L.contextMenu(ctx.win, tree, 'Contoso', ['Build']);
        // every other project's output written: the build is through, and Shop.Worker's would have come with them
        const others = contosoOutputs().filter(p => !p.includes('Shop.Worker'));
        const built = await ctx.waitFor(() => others.every(p => existsSync(ctx.at(p))), 480, 1000);
        const worker = existsSync(ctx.at('src/Shop.Worker/bin'));
        ctx.record('build-skips-unloaded', built && !worker, `missing ${json(others.filter(p => !existsSync(ctx.at(p))))}; Shop.Worker/bin ${worker}; ${(await ctx.L.terminalText(ctx.win).catch(() => '')).slice(-300)}`);
    },
    expect: recorded(['unloaded-row', 'greyed-out', 'menu-reload-no-build', 'build-skips-unloaded']),
});

/** After a reload Shop.Worker is still unloaded; Reload Project brings it back */
const reloadProject = (id, kind) => ({
    id, title: `[${kind}] After Reload Window Shop.Worker is still unloaded; Reload Project brings it back`, budget: 240,
    tour: {
        do: `(${kind}) **Developer: Reload Window**; right-click **Shop.Worker (unloaded)** > **Reload Project**.`,
        expect: 'Still unloaded after the reload; Reload Project brings it back with its children.',
        doc: 'docs/solution-explorer.md',
    },
    run: async ctx => {
        await fresh(ctx);
        const tree = await reloadWindow(ctx);
        await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
        const still = await ctx.waitFor(async () => !!await ctx.L.rowInfo(tree, 'Shop.Worker (unloaded)'), 20, 300);
        ctx.record('unloaded-after-restart', still, json(await ctx.L.rows(tree).then(r => r.map(x => x.name)).catch(() => [])));
        await ctx.L.contextMenu(ctx.win, tree, 'Shop.Worker (unloaded)', ['Reload Project']);
        let back, count;
        const ok = await ctx.waitFor(async () => { back = await ctx.L.rowInfo(tree, 'Shop.Worker'); count = await tree.locator('.tree-node.unloaded').count(); return !!back && back.expandable && count === 0; }, 10, 300);
        ctx.record('reload-project', ok, json({ back, unloaded: count }));
    },
    expect: recorded(['unloaded-after-restart', 'reload-project']),
});

// --- check-port-tree-basics.mjs's workspace ----------------------------------------------------------------------------------

const CORE = 'src/Shop.Core/Shop.Core.csproj';

export default {
    id: ID, title: 'Project menus and tree basics', from: 'contoso',
    leaves: 'Contoso with the port-tree-basics files, the tree on Core.slnx',
    launch: { ownHome: true },
    steps: [
        solutionFolders(`${ID}.1`, 'slnx'),
        unloadProject(`${ID}.2`, 'slnx'),
        reloadProject(`${ID}.3`, 'slnx'),
        {
            id: `${ID}.4`, title: 'The workspace as a .sln (Contoso.sln instead of Contoso.slnx)', budget: 180,
            tour: { do: 'Replace Contoso.slnx with a Contoso.sln of the same projects; **Developer: Reload Window**.', expect: 'The tree shows Contoso from the .sln.' },
            run: async ctx => {
                await fresh(ctx);
                await ctx.L.toSln(ctx.ws);
                await reloadWindow(ctx);
            },
            expect: [{
                id: `${ID}.4/sln-open`,
                check: async ctx => {
                    const tree = await ctx.tree();
                    return { ok: existsSync(ctx.at('Contoso.sln')) && !existsSync(ctx.at('Contoso.slnx')) && await firstRow(tree) === 'Contoso', detail: await firstRow(tree) };
                },
            }],
        },
        solutionFolders(`${ID}.5`, 'sln'),
        unloadProject(`${ID}.6`, 'sln'),
        reloadProject(`${ID}.7`, 'sln'),
        {
            id: `${ID}.8`, title: 'Back to Contoso.slnx', budget: 180,
            tour: { do: 'Delete Contoso.sln, put Contoso.slnx back; **Developer: Reload Window**.', expect: 'The tree shows Contoso from the .slnx.' },
            run: async ctx => {
                await fresh(ctx);
                rmSync(ctx.at('Contoso.sln'), { force: true });
                writeFileSync(ctx.at('Contoso.slnx'), sampleText(ctx, 'Contoso.slnx'));
                await reloadWindow(ctx);
            },
            expect: [{
                id: `${ID}.8/slnx-again`,
                check: async ctx => ({ ok: !existsSync(ctx.at('Contoso.sln')) && read(ctx, 'Contoso.slnx') === sampleText(ctx, 'Contoso.slnx') && await firstRow(await ctx.tree()) === 'Contoso', detail: read(ctx, 'Contoso.slnx').slice(0, 300) }),
            }],
        },

        // --- check-project-menus.mjs: Pack, launch settings and user secrets on the .slnx ---
        {
            id: `${ID}.9`, title: 'Two new projects (NewConsole, NewWeb without launch settings) in src; Shop.Web answers /greeting from its configuration', budget: 420,
            tour: {
                do: '`dotnet new console -n NewConsole`, `dotnet new web -n NewWeb` (its Properties folder deleted), both added to src in Contoso.slnx; Shop.Web maps /greeting to the configuration value Greeting.',
                expect: 'NewConsole and NewWeb show in src.',
            },
            run: async ctx => {
                await fresh(ctx);
                const framework = ctx.L.templateFramework().trim().split(/\s+/).filter(Boolean);
                for (const [template, name] of [['console', 'NewConsole'], ['web', 'NewWeb']]) {
                    const made = await runIn(ctx, 'dotnet', ['new', template, '-n', name, '-o', join('src', name), ...framework], { seconds: 180 });
                    if (made.code !== 0) throw new Error(`dotnet new ${template}: ${made.out.slice(-600)}`);
                }
                rmSync(ctx.at('src/NewWeb/Properties'), { recursive: true, force: true });
                const added = await runIn(ctx, 'dotnet', ['sln', 'Contoso.slnx', 'add', '--solution-folder', 'src', join('src', 'NewConsole', 'NewConsole.csproj'), join('src', 'NewWeb', 'NewWeb.csproj')], { seconds: 120 });
                if (added.code !== 0) throw new Error(`dotnet sln add: ${added.out.slice(-600)}`);
                const program = 'src/Shop.Web/Program.cs';
                writeFileSync(ctx.at(program), read(ctx, program).replace('app.Run();', 'app.MapGet("/greeting", (IConfiguration c) => c["Greeting"] ?? "none");\napp.Run();'));
                const tree = await ctx.tree();
                await openSrcAndTests(ctx, tree);
            },
            expect: [{
                id: `${ID}.9/projects-shown`,
                check: async ctx => {
                    const tree = await ctx.tree();
                    const ok = await ctx.waitFor(async () => !!await ctx.L.rowInfo(tree, 'NewConsole') && !!await ctx.L.rowInfo(tree, 'NewWeb'), 30, 500);
                    return { ok, detail: json((await ctx.L.rows(tree)).map(r => r.name)) };
                },
            }],
        },
        {
            id: `${ID}.10`, title: 'Pack only on the library: the message names the .nupkg; IsPackable false warns', budget: 360,
            tour: {
                do: 'Right-click the projects and look for **Pack**; right-click **Shop.Core** > **Pack**; set `<IsPackable>false</IsPackable>`, **Pack** again.',
                expect: 'Pack is only on Shop.Core; the message names the .nupkg with Reveal in Explorer and Copy Path; with IsPackable false it warns.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await openSrcAndTests(ctx, tree);
                const packs = {};
                for (const name of ['Shop.Core', 'Shop.Web', 'Shop.Worker', 'Shop.Core.Tests', 'NewConsole']) packs[name] = (await ctx.L.menuLabels(ctx.win, tree, name)).includes('Pack');
                ctx.record('pack-on-library-only', json(packs) === json({ 'Shop.Core': true, 'Shop.Web': false, 'Shop.Worker': false, 'Shop.Core.Tests': false, NewConsole: false }), json(packs));
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Core', ['Pack']);
                const packed = await ctx.L.waitForToast(ctx.win, /Packed .*\.nupkg/, 180);
                ctx.record('pack-names-nupkg', !!packed, json(await toasts(ctx)));
                const text = packed ? await packed.innerText() : '';
                ctx.record('pack-reveal-copy', /Reveal in Explorer/.test(text) && /Copy Path/.test(text), text);
                await ctx.L.clearToasts(ctx.win);
                writeFileSync(ctx.at(CORE), read(ctx, CORE).replace('</Project>', '  <PropertyGroup>\n    <IsPackable>false</IsPackable>\n  </PropertyGroup>\n</Project>'));
                rmSync(ctx.at('src/Shop.Core/bin'), { recursive: true, force: true });
                // the extension reads the project again before the menu entry runs (the old check waited 2 s here)
                await ctx.waitFor(async () => /IsPackable/.test(read(ctx, CORE)), 5, 200);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Core', ['Pack']);
                ctx.record('not-packable-warns', !!await ctx.L.waitForToast(ctx.win, /wrote no package|IsPackable/, 180), json(await toasts(ctx)));
                await ctx.L.clearToasts(ctx.win);
            },
            expect: recorded(['pack-on-library-only', 'pack-names-nupkg', 'pack-reveal-copy', 'not-packable-warns']),
        },
        {
            id: `${ID}.11`, title: 'Open Launch Settings: Shop.Web\'s file; new ones for NewConsole and NewWeb; Set as Startup Project offers them', budget: 180,
            tour: {
                do: 'Right-click **Shop.Web** > **Open Launch Settings**, then **NewConsole** and **NewWeb**; right-click **NewWeb** > **Set as Startup Project**.',
                expect: 'Not offered on Shop.Core and the tests; Shop.Web\'s launchSettings.json opens; NewConsole gets a profile named after it, NewWeb http and https, which Set as Startup Project offers.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await openSrcAndTests(ctx, tree);
                const has = async name => (await ctx.L.menuLabels(ctx.win, tree, name)).includes('Open Launch Settings');
                ctx.record('not-on-library-and-tests', !await has('Shop.Core') && !await has('Shop.Core.Tests'), '');
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Open Launch Settings']);
                ctx.record('opens-shop-web', await ctx.waitFor(async () => (await ctx.L.editorTabs(ctx.win)).includes('launchSettings.json'), 10, 300), json(await ctx.L.editorTabs(ctx.win)));
                await ctx.L.contextMenu(ctx.win, tree, 'NewConsole', ['Open Launch Settings']);
                const console = await ctx.file('src/NewConsole/Properties/launchSettings.json', /"NewConsole"\s*:/, 15);
                ctx.record('console-profile', console.ok, console.text || 'no file');
                await ctx.L.contextMenu(ctx.win, tree, 'NewWeb', ['Open Launch Settings']);
                const web = await ctx.file('src/NewWeb/Properties/launchSettings.json', text => /"http"\s*:/.test(text) && /"https"\s*:/.test(text), 15);
                ctx.record('web-profiles', web.ok, web.text || 'no file');
                await ctx.L.contextMenu(ctx.win, tree, 'NewWeb', ['Set as Startup Project']);
                let offered = [];
                await ctx.waitFor(async () => { offered = await ctx.L.quickItems(ctx.win); return offered.some(i => /^http /.test(i)) && offered.some(i => /^https /.test(i)); }, 10, 300);
                ctx.record('startup-offers-profiles', offered.some(i => /^http /.test(i)) && offered.some(i => /^https /.test(i)), json(offered));
                if (await ctx.L.quickInput(ctx.win, 1)) await ctx.win.keyboard.press('Escape');
            },
            expect: recorded(['not-on-library-and-tests', 'opens-shop-web', 'console-profile', 'web-profiles', 'startup-offers-profiles']),
        },
        {
            id: `${ID}.12`, title: 'Manage User Secrets: <UserSecretsId>, an empty secrets.json in HOME; a value reaches the app; the second time the same', budget: 300,
            tour: {
                do: 'Right-click **Shop.Web** > **Manage User Secrets**; write `{ "Greeting": "hi" }`, run Shop.Web in Development and ask /greeting; **Manage User Secrets** again.',
                expect: 'The project gets a UserSecretsId, secrets.json opens empty; the app answers hi; the second time keeps the id and the file.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await openSrcAndTests(ctx, tree);
                const csproj = 'src/Shop.Web/Shop.Web.csproj';
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Manage User Secrets']);
                const { text } = await ctx.file(csproj, /<UserSecretsId>([^<]+)<\/UserSecretsId>/, 30);
                const id = /<UserSecretsId>([^<]+)<\/UserSecretsId>/.exec(text ?? '')?.[1];
                ctx.record('adds-user-secrets-id', !!id, (text ?? '').slice(-400));
                ctx.record('opens-secrets-json', await ctx.waitFor(async () => (await ctx.L.editorTabs(ctx.win)).includes('secrets.json'), 10, 300), json(await ctx.L.editorTabs(ctx.win)));
                // where .NET keeps them: %APPDATA%\Microsoft\UserSecrets on Windows, ~/.microsoft/usersecrets elsewhere (the run's own HOME)
                const env = homeEnv(ctx);
                const secrets = process.platform === 'win32'
                    ? join(env.APPDATA, 'Microsoft', 'UserSecrets', id ?? 'none', 'secrets.json')
                    : join(env.HOME, '.microsoft', 'usersecrets', id ?? 'none', 'secrets.json');
                const empty = await ctx.L.waitForFileContent(secrets, t => /^\s*(\{\s*\})?\s*$/.test(t), { seconds: 15 }).catch(() => ({ ok: false }));
                ctx.record('secrets-empty-in-home', existsSync(secrets) && empty.ok, existsSync(secrets) ? readFileSync(secrets, 'utf8') : `no file ${secrets}`);
                writeFileSync(secrets, '{ "Greeting": "hi" }');
                const { answer, log } = await ctx.L.runAndFetch(ctx.ws.folder, ['run', '--project', join('src', 'Shop.Web'), '--no-launch-profile', '--urls', 'http://127.0.0.1:5197'], 'http://127.0.0.1:5197/greeting', { ...env, ASPNETCORE_ENVIRONMENT: 'Development' });
                ctx.record('value-reaches-app', answer === 'hi', `answer:${answer}\n${log.slice(-300)}`);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Manage User Secrets']);
                // the second time must add no second id and keep the file: watched for a while (nothing to wait for)
                const second = await ctx.waitFor(() => (read(ctx, csproj).match(/<UserSecretsId>/g) ?? []).length !== 1 || !readFileSync(secrets, 'utf8').includes('hi'), 3, 300);
                ctx.record('second-time-same', !second && (read(ctx, csproj).match(/<UserSecretsId>/g) ?? []).length === 1 && readFileSync(secrets, 'utf8').includes('hi'), read(ctx, csproj).slice(-300));
            },
            expect: recorded(['adds-user-secrets-id', 'opens-secrets-json', 'secrets-empty-in-home', 'value-reaches-app', 'second-time-same']),
        },
        {
            id: `${ID}.13`, title: 'Clean-up: the workspace as after the .slnx came back (NewConsole, NewWeb and the edits gone)', budget: 120, cleanup: `${ID}.9`,
            tour: { do: '(the workspace as before the Pack steps)', expect: 'No NewConsole or NewWeb; Contoso.slnx, Shop.Core and Shop.Web as in the sample.' },
            run: async ctx => {
                await fresh(ctx);
                git(ctx.ws.folder, ['reset', '-q', '--hard', `after-${ID}.8`]);
                git(ctx.ws.folder, ['clean', '-fdq']);
                // the new projects' build outputs (bin and obj are never part of a mark, so clean keeps them)
                for (const name of ['NewConsole', 'NewWeb']) rmSync(ctx.at('src', name), { recursive: true, force: true });
            },
            expect: [{
                id: `${ID}.13/sample-again`,
                check: async ctx => {
                    const tree = await ctx.tree();
                    const gone = await ctx.waitFor(async () => !await ctx.L.rowInfo(tree, 'NewConsole') && !await ctx.L.rowInfo(tree, 'NewWeb'), 30, 500);
                    const same = [CORE, 'Contoso.slnx', 'src/Shop.Web/Shop.Web.csproj', 'src/Shop.Web/Program.cs'].filter(p => read(ctx, p) !== sampleText(ctx, p));
                    return { ok: gone && same.length === 0 && !existsSync(ctx.at('src/NewWeb')), detail: `changed ${json(same)}` };
                },
            }],
        },

        // --- check-port-tree-basics.mjs ---
        {
            id: `${ID}.14`, title: 'The tree-basics workspace: a missing project (Gone), a missing file (Deleted.cs), Shop.Shared referenced by Shop.Core, notes.txt', budget: 420,
            tour: {
                do: 'Add `src/Gone/Gone.csproj` (no such file) to Contoso.slnx; `<Compile Include="Deleted.cs" />`, a package and a reference to a new Shop.Shared in Shop.Core.csproj; `notes.txt` in Shop.Core; restore Shop.Web; expand **src** and **tests**.',
                expect: 'The tree shows Gone (unavailable).',
            },
            run: async ctx => {
                await fresh(ctx);
                const tfm = ctx.L.appFramework();
                // the solution lists a project whose file is missing (a branch without it): Visual Studio's "unavailable"
                writeFileSync(ctx.at('Contoso.slnx'), read(ctx, 'Contoso.slnx').replace('<Folder Name="/src/">', '<Folder Name="/src/">\n    <Project Path="src/Gone/Gone.csproj" />'));
                // Shop.Core lists a file that is not on disk; brings a package and a project to Shop.Web
                mkdirSync(ctx.at('src/Shop.Shared'), { recursive: true });
                writeFileSync(ctx.at('src/Shop.Shared/Shop.Shared.csproj'), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`);
                writeFileSync(ctx.at(CORE), read(ctx, CORE).replace('</Project>', '  <ItemGroup>\n    <Compile Include="Deleted.cs" />\n  </ItemGroup>\n  <ItemGroup>\n    <PackageReference Include="SQLitePCLRaw.core" Version="2.1.13" />\n    <ProjectReference Include="..\\Shop.Shared\\Shop.Shared.csproj" />\n  </ItemGroup>\n</Project>'));
                // a file to rename by case only (Windows and macOS file systems ignore case: the "new" name exists already)
                writeFileSync(ctx.at('src/Shop.Core/notes.txt'), 'notes\n');
                // project.assets.json, where the tree reads what a referenced project brings (the project: the missing Gone.csproj makes a
                // restore of the solution fail)
                const restored = await runIn(ctx, 'dotnet', ['restore', join('src', 'Shop.Web', 'Shop.Web.csproj')], { seconds: 300 });
                if (restored.code !== 0) throw new Error(`dotnet restore: ${restored.out.slice(-600)}`);
                const tree = await ctx.tree();
                await openSrcAndTests(ctx, tree);
            },
            expect: [{
                id: `${ID}.14/gone-shown`,
                check: async ctx => {
                    const tree = await ctx.tree();
                    const ok = await ctx.waitFor(async () => !!await ctx.L.rowInfo(tree, 'Gone (unavailable)'), 30, 500);
                    return { ok, detail: json((await ctx.L.rows(tree)).map(r => r.name)) };
                },
            }],
        },
        {
            id: `${ID}.15`, title: 'Project icons by kind: web a globe, test a beaker, a library the code icon', budget: 60,
            tour: { do: 'Look at the project rows.', expect: 'Shop.Web: a globe; Shop.Core.Tests: a beaker; Shop.Core: the code icon.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                const iconOf = async name => ctx.L.rowByName(tree, name).locator('.node-icon .codicon').first().getAttribute('class', { timeout: 5000 }).catch(() => '');
                ctx.record('web-globe', /codicon-globe/.test(await iconOf('Shop.Web')), await iconOf('Shop.Web'));
                ctx.record('test-beaker', /codicon-beaker/.test(await iconOf('Shop.Core.Tests')), await iconOf('Shop.Core.Tests'));
                ctx.record('library-code', /codicon-file-code/.test(await iconOf('Shop.Core')), await iconOf('Shop.Core'));
            },
            expect: recorded(['web-globe', 'test-beaker', 'library-code']),
        },
        {
            id: `${ID}.16`, title: 'Dependencies > Projects > Shop.Core of Shop.Web shows the package and the project Shop.Core brings', budget: 120,
            tour: { do: 'Expand **Shop.Web** > **Dependencies** > **Projects** > **Shop.Core**.', expect: 'SQLitePCLRaw.core (with its version) and Shop.Shared.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                // before the steps that open Shop.Core: rows are found by name, and Shop.Core has a Dependencies row of its own
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Web', 'Dependencies', 'Projects']);
                await ctx.L.settle(ctx.win, tree);
                const all = await ctx.L.rows(tree);
                const projects = all.find(r => r.name === 'Projects');
                const at = all.findIndex(row => row.name === 'Shop.Core' && projects && row.depth > projects.depth);
                ctx.record('projects-shop-core-expandable', at >= 0 && (await ctx.L.rowInfo(tree, 'Shop.Core'))?.expandable !== false, json(all.map(r => r.name)));
                // the Shop.Core row under Projects (the second one in the tree)
                const coreRows = tree.locator('.tree-node').filter({ has: tree.locator('xpath=.//*[normalize-space(.)="Shop.Core"]') });
                await coreRows.nth(1).locator('.expand-icon').first().click();
                let names = [];
                await ctx.waitFor(async () => { names = (await ctx.L.rows(tree)).map(row => row.name); return names.some(n => /^SQLitePCLRaw\.core \(\d/.test(n)) && names.includes('Shop.Shared'); }, 10, 250);
                ctx.record('package-shop-core-brings', names.some(n => /^SQLitePCLRaw\.core \(\d/.test(n)), json(names.slice(at, at + 8)));
                ctx.record('project-shop-core-references', names.includes('Shop.Shared'), json(names.slice(at, at + 8)));
            },
            expect: recorded(['projects-shop-core-expandable', 'package-shop-core-brings', 'project-shop-core-references']),
        },
        {
            id: `${ID}.17`, title: 'A project whose file is missing: "Gone (unavailable)" with only Remove from Solution and Copy Full Path', budget: 60,
            tour: { do: 'Right-click **Gone (unavailable)**.', expect: 'Its menu: Remove from Solution, Copy Full Path.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                ctx.record('unavailable-row', await ctx.L.rowByName(tree, 'Gone (unavailable)').count() > 0, '');
                const labels = await ctx.L.menuLabels(ctx.win, tree, 'Gone (unavailable)');
                ctx.record('unavailable-menu', labels.join(',') === 'Remove from Solution,Copy Full Path', json(labels));
            },
            expect: recorded(['unavailable-row', 'unavailable-menu']),
        },
        {
            id: `${ID}.18`, title: 'A Compile item whose file is missing: Deleted.cs with a warning badge; Remove from Project takes it out', budget: 120,
            tour: { do: 'Expand **Shop.Core**; right-click **Deleted.cs** > **Remove from Project**.', expect: 'Deleted.cs with a warning badge, its menu Remove from Project and Copy Full Path; afterwards it is out of the project file and the tree.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Core']);
                const shown = await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Deleted.cs').count() > 0, 30, 500);
                ctx.record('missing-file-shown', shown, '');
                ctx.record('missing-file-badge', await ctx.L.rowByName(tree, 'Deleted.cs').locator('.missing-overlay .codicon-warning').count() > 0, '');
                const labels = await ctx.L.menuLabels(ctx.win, tree, 'Deleted.cs');
                ctx.record('missing-file-menu', labels.join(',') === 'Remove from Project,Copy Full Path', json(labels));
                await ctx.L.contextMenu(ctx.win, tree, 'Deleted.cs', ['Remove from Project']);
                const removed = await ctx.file(CORE, text => !/Deleted\.cs/.test(text), 10);
                ctx.record('remove-from-project', removed.ok, removed.text);
                ctx.record('missing-file-row-gone', await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Deleted.cs').count() === 0, 10, 250), '');
            },
            expect: recorded(['missing-file-shown', 'missing-file-badge', 'missing-file-menu', 'remove-from-project', 'missing-file-row-gone']),
        },
        {
            id: `${ID}.19`, title: 'Rename by case only: notes.txt to NOTES.txt', budget: 60,
            tour: { do: 'Rename **notes.txt** to "NOTES.txt".', expect: 'Renamed, without an "already exists" or other error.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Core']);
                await ctx.L.settle(ctx.win, tree);
                await ctx.L.renameRow(ctx.win, tree, 'notes.txt', 'NOTES.txt');
                const names = () => readdirSync(ctx.at('src/Shop.Core'));
                const renamed = await ctx.waitFor(() => names().includes('NOTES.txt') && !names().includes('notes.txt'), 5, 250);
                ctx.record('renamed-by-case', renamed, json(names()));
                const errors = (await toasts(ctx)).filter(text => /exist|error|fail/i.test(text));
                ctx.record('rename-no-error', errors.length === 0, json(errors));
            },
            expect: recorded(['renamed-by-case', 'rename-no-error']),
        },
        {
            id: `${ID}.20`, title: 'Shop.Web starts with Dependencies, Properties, wwwroot (a globe), then its folders A-Z', budget: 60,
            tour: { do: 'Expand **Shop.Web**.', expect: 'Dependencies, Properties, wwwroot (a globe), Data, Migrations, Models, Pages.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Web']);
                await ctx.L.settle(ctx.win, tree);
                const all = await ctx.L.rows(tree);
                const at = all.findIndex(row => row.name === 'Shop.Web');
                const children = [];
                for (const row of all.slice(at + 1)) {
                    if (row.depth <= all[at].depth) break;
                    if (row.depth === all.slice(at + 1)[0].depth) children.push(row.name);
                }
                ctx.record('shop-web-order', children.slice(0, 7).join(',') === 'Dependencies,Properties,wwwroot,Data,Migrations,Models,Pages', json(children));
                const icon = await ctx.L.rowByName(tree, 'wwwroot').locator('.node-icon .codicon').first().getAttribute('class', { timeout: 5000 }).catch(() => '');
                ctx.record('wwwroot-globe', /codicon-globe/.test(icon), icon);
            },
            expect: recorded(['shop-web-order', 'wwwroot-globe']),
        },
        {
            id: `${ID}.21`, title: 'Preview Selected Items: a click shows the file in a preview tab, the focus stays in the tree; turned off, a click opens nothing', budget: 90,
            tour: {
                do: 'Click **Privacy.cshtml**; click **Preview Selected Items** in the toolbar, click **Error.cshtml**; the button again.',
                expect: 'Privacy.cshtml in an italic preview tab, the keyboard focus in the tree; turned off, Error.cshtml does not open.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Web', 'Pages']);
                await ctx.L.settle(ctx.win, tree);
                await ctx.L.rowByName(tree, 'Privacy.cshtml').click();
                const shown = await ctx.waitFor(async () => (await ctx.L.editorTabs(ctx.win)).includes('Privacy.cshtml'), 5, 250);
                ctx.record('click-shows-in-tab', shown, json(await ctx.L.editorTabs(ctx.win)));
                // a preview tab's label is italic (VS Code marks the label, not the tab)
                const tab = ctx.win.locator('.tabs-container .tab', { hasText: 'Privacy.cshtml' });
                ctx.record('preview-tab-italic', await tab.locator('.italic').count() > 0, await tab.evaluate(e => e.outerHTML.slice(0, 600)).catch(() => ''));
                const inTree = await tree.evaluate(() => document.hasFocus() && !!document.activeElement?.closest('.solution-tree, [data-vscode-context]')).catch(() => false);
                ctx.record('focus-stays-in-tree', inTree, '');
                await ctx.L.solutionToolbar(ctx.win, tree).click('Preview Selected Items');
                // the switch shows off once the extension has the setting (it answers with the state); a click before that still
                // previewed on Windows (CI 51712176142: Error.cshtml opened). The old check waited 0.5 s here
                await ctx.waitFor(async () => await ctx.L.solutionToolbar(ctx.win, tree).pressed('Preview Selected Items') === 'false', 10, 200);
                await ctx.L.rowByName(tree, 'Error.cshtml').click();
                // the click must open NOTHING: watched for a while
                const opened = await ctx.waitFor(async () => (await ctx.L.editorTabs(ctx.win)).includes('Error.cshtml'), 2, 250);
                ctx.record('off-opens-nothing', !opened, json(await ctx.L.editorTabs(ctx.win)));
                await ctx.L.solutionToolbar(ctx.win, tree).click('Preview Selected Items');
                // the tab's close button (VS Code draws it as codicon-close-small now: '.codicon-close' found nothing and the click waited
                // its 30 s, here and in S-tree-port.23, 2026-12-30)
                await tab.locator('.tab-actions .action-label').first().click({ timeout: 5000 }).catch(() => undefined);
            },
            expect: recorded(['click-shows-in-tab', 'preview-tab-italic', 'focus-stays-in-tree', 'off-opens-nothing']),
        },
        {
            id: `${ID}.22`, title: 'Ctrl+C, Ctrl+V on Index.cshtml makes "Index - Copy.cshtml" next to it, without a question', budget: 60, detour: true,
            tour: { do: 'Select **Index.cshtml**, **Ctrl+C**, **Ctrl+V**.', expect: '"Index - Copy.cshtml" next to it; no question about replacing.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Web', 'Pages']);
                await ctx.L.settle(ctx.win, tree);
                await ctx.L.rowByName(tree, 'Index.cshtml').click();
                await isSelected(ctx, tree, 'Index.cshtml');
                await ctx.win.keyboard.press(ctx.L.key('Control+c'));
                // the copy is taken when the webview has handed it to the extension: pasted until the file is there
                const copy = ctx.at('src/Shop.Web/Pages/Index - Copy.cshtml');
                await ctx.win.keyboard.press(ctx.L.key('Control+v'));
                ctx.record('paste-makes-copy', await ctx.waitFor(() => existsSync(copy), 10, 250), json(readdirSync(ctx.at('src/Shop.Web/Pages'))));
                const question = await ctx.L.modal(ctx.win, 2);
                ctx.record('paste-no-question', !question, question?.text ?? '');
                if (question) await question.press('Cancel');
            },
            expect: recorded(['paste-makes-copy', 'paste-no-question']),
        },
        {
            id: `${ID}.23`, title: 'Ctrl+Shift+A on a project opens Add New Item', budget: 60,
            tour: { do: 'Select **Shop.Core**, press **Ctrl+Shift+A**.', expect: 'The Add New Item wizard opens.', doc: 'docs/keyboard-shortcuts.md' },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await ctx.L.rowByName(tree, 'Shop.Core').click();
                await isSelected(ctx, tree, 'Shop.Core');
                await ctx.win.keyboard.press(ctx.L.key('Control+Shift+A'));
                const opened = await ctx.waitFor(async () => (await ctx.L.editorTabs(ctx.win)).some(tab => /Add New Item/.test(tab)), 10, 250);
                ctx.record('ctrl-shift-a', opened, json(await ctx.L.editorTabs(ctx.win)));
                // the tab's close button (the wizard has the keyboard focus: a palette command would land in its search box)
                await ctx.win.locator('.tabs-container .tab', { hasText: 'Add New Item' }).locator('.tab-actions .action-label').first().click({ timeout: 5000 }).catch(() => undefined);
            },
            expect: recorded(['ctrl-shift-a']),
        },
        {
            id: `${ID}.24`, title: 'Shift+Alt+A on a project opens the file picker of Add Existing Item', budget: 60,
            tour: { do: 'Select **Shop.Core**, press **Shift+Alt+A**.', expect: 'The file picker of Add Existing Item.', doc: 'docs/keyboard-shortcuts.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.rowByName(tree, 'Shop.Core').click();
                await isSelected(ctx, tree, 'Shop.Core');
                await ctx.win.keyboard.press('Shift+Alt+A');
                ctx.record('shift-alt-a', !!await ctx.L.quickInput(ctx.win, 8), '');
                await ctx.win.keyboard.press('Escape');
            },
            expect: recorded(['shift-alt-a']),
        },
        {
            id: `${ID}.25`, title: 'Add Existing Item As Link: a Compile item with a Link, the file stays, the tree shows it with the link badge', budget: 120,
            tour: { do: 'Right-click **Shop.Core** > **Add** > **Existing Item As Link...**, pick `shared/Version.cs`.', expect: 'Shop.Core.csproj gets `<Compile Include="..\\..\\shared\\Version.cs" Link="Version.cs" />`; no copy; Version.cs in Shop.Core with the link badge.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                // a file shared by several projects, outside Shop.Core's folder
                const shared = ctx.at('shared', 'Version.cs');
                mkdirSync(ctx.at('shared'), { recursive: true });
                writeFileSync(shared, 'namespace Shop;\npublic static class Version { public const string Value = "1.0"; }\n');
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Core', ['Add', 'Existing Item As Link...']);
                await ctx.L.answerFileDialog(ctx.win, shared);
                const { ok, text } = await ctx.file(CORE, /<Compile Include="\.\.\\\.\.\\shared\\Version\.cs" Link="Version\.cs" \/>/, 15);
                ctx.record('compile-with-link', ok, text?.match(/<Compile[^>]*>/g)?.join(' ') ?? (text ?? '').slice(-300));
                ctx.record('file-stays', !existsSync(ctx.at('src/Shop.Core/Version.cs')), '');
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Core']);
                await ctx.L.settle(ctx.win, tree);
                const shown = await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Version.cs').count() > 0, 10, 250);
                ctx.record('tree-shows-link', shown, '');
                const badge = await ctx.L.rowByName(tree, 'Version.cs').locator('.link-badge, [title*="link" i], .codicon-link').count();
                ctx.record('link-badge', badge > 0, await ctx.L.rowByName(tree, 'Version.cs').evaluate(e => e.outerHTML.slice(0, 500)).catch(() => ''));
            },
            expect: recorded(['compile-with-link', 'file-stays', 'tree-shows-link', 'link-badge']),
        },
        {
            id: `${ID}.26`, title: 'Refresh runs; the tree still shows the project with a file added outside VS Code', budget: 90,
            tour: { do: 'Add `Catalog/Refreshed.cs` to Shop.Core outside VS Code; click **Refresh**; expand **Catalog**.', expect: 'Refreshed.cs shows; no error message.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                // the button runs end to end (what it reads again is in the unit tests; a file in a closed folder would show without it too)
                writeFileSync(ctx.at('src/Shop.Core/Catalog/Refreshed.cs'), 'namespace Shop.Core.Catalog;\npublic class Refreshed { }\n');
                await ctx.L.solutionToolbar(ctx.win, tree).click('Refresh');
                await ctx.L.settle(ctx.win, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Core', 'Catalog']);
                ctx.record('refresh-shows-file', await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Refreshed.cs').count() > 0, 10, 250), '');
                const errors = (await ctx.win.locator('.notifications-toasts .notification-toast').allInnerTexts().catch(() => [])).filter(text => /error/i.test(text));
                ctx.record('refresh-no-error', errors.length === 0, json(errors));
            },
            expect: recorded(['refresh-shows-file', 'refresh-no-error']),
        },
        {
            id: `${ID}.27`, title: 'Cut and Paste of a project: Ctrl+X / Ctrl+V into tests, the context menu back into src', budget: 90,
            tour: { do: 'Select **Shop.Worker**, **Ctrl+X**, select **tests**, **Ctrl+V**; right-click **Shop.Worker** > **Cut**, right-click **src** > **Paste**.', expect: 'Contoso.slnx has Shop.Worker in /tests/, then in /src/ again.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                const folderOf = name => (read(ctx, 'Contoso.slnx').match(new RegExp(`<Folder Name="([^"]+)">(?:(?!</Folder>)[\\s\\S])*${name}\\.csproj`)) ?? [])[1];
                const select = async name => {
                    await ctx.L.rowByName(tree, name).click();
                    await isSelected(ctx, tree, name);
                };
                await select('Shop.Worker');
                await ctx.win.keyboard.press(ctx.L.key('Control+x'));
                await select('tests');
                await ctx.win.keyboard.press(ctx.L.key('Control+v'));
                ctx.record('ctrl-x-ctrl-v-moves', await ctx.waitFor(() => folderOf('Shop.Worker') === '/tests/', 10, 250), String(folderOf('Shop.Worker')));
                await ctx.L.settle(ctx.win, tree);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Worker', ['Cut']);
                await ctx.L.contextMenu(ctx.win, tree, 'src', ['Paste']);
                ctx.record('menu-cut-paste-back', await ctx.waitFor(() => folderOf('Shop.Worker') === '/src/', 10, 250), String(folderOf('Shop.Worker')));
            },
            expect: recorded(['ctrl-x-ctrl-v-moves', 'menu-cut-paste-back']),
        },
        {
            id: `${ID}.28`, title: 'Open in Solution Explorer on Core.slnx in VS Code\'s Explorer switches the tree to it', budget: 120,
            tour: { do: 'Add `Core.slnx` with Shop.Core; in the Explorer right-click **Core.slnx** > **Open in Solution Explorer**.', expect: 'The tree shows Core with its one project, closed (the rows open in Contoso stay Contoso\'s).', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const { win } = ctx;
                // a second solution with one project (written now: with two at the start, the Solution Explorer would ask which to open)
                writeFileSync(ctx.at('Core.slnx'), '<Solution>\n  <Project Path="src/Shop.Core/Shop.Core.csproj" />\n</Solution>\n');
                // the Explorer by its activity bar item, not Ctrl+Shift+E: the paste before left the keyboard focus in the Solution
                // Explorer's webview, and a key press there that moves the view away hung Playwright (runs 49634886387, 50170131712)
                await win.locator('.activitybar [role=tab] a[aria-label^="Explorer"]').first().click();
                const file = win.locator('.explorer-folders-view .monaco-list-row', { hasText: /^Core\.slnx$/ }).first();
                await file.waitFor({ timeout: 10000 });
                await ctx.L.contextMenuOn(win, file, ['Open in Solution Explorer']);
                // the Solution Explorer comes back to the front with a new webview: the frame whose rows start with Core
                const treeFrame = async () => {
                    for (const frame of win.frames().filter(f => f.url().includes('fake.html'))) {
                        // the first row (not the tree's element, whose text is every row's: Core opens expanded, shown here the first time)
                        const first = await frame.locator('.tree-node[data-vscode-context] .node-name').first().innerText({ timeout: 500 }).catch(() => '');
                        if (first.trim() === 'Core') return frame;
                    }
                    return undefined;
                };
                let view;
                await ctx.waitFor(async () => !!(view = await treeFrame()), 30, 500);
                // Core is open already (a solution shown the first time opens expanded); expandPath leaves an open row alone
                if (view) await ctx.L.expandPath(win, view, ['Core']);
                const rows = view ? await ctx.L.treeRows(view) : [];
                const names = rows.map(row => row.name);
                ctx.record('switches-to-core', !!view && names.includes('Core') && !names.includes('Contoso'), json(names.slice(0, 3)));
                ctx.record('core-one-project', names.includes('Shop.Core') && !names.includes('Shop.Web'), json(names));
                // The open rows are per solution (Visual Studio's .suo): Shop.Core, open in Contoso earlier, is closed in Core, shown
                // here the first time (its row open, its project listed and closed)
                ctx.record('core-project-closed', rows.length === 2 && rows[0].expanded && !rows[1].expanded, json(rows));
            },
            expect: recorded(['switches-to-core', 'core-one-project', 'core-project-closed']),
        },
    ],
};

