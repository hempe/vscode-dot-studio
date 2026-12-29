// Side tour S-odd-paths: a workspace whose path has the characters that broke commands, watchers and process lists, in one folder
// `R&D/John's Projects/Prüfung-测试 [v2] {copy}` (shell syntax, a quote, non-ASCII, glob syntax). Four old checks moved in nearly as they
// were, each check(...) a ctx.record of the step that does its part:
// - check-shell-quoting.mjs (S-odd-paths.1-.9): a solution Quoting with a project folder `Shop(2)` and one `Evil$(touch PWNED)`: Remove
//   from Solution runs no command and keeps the empty solution folder (#130); Build, Rebuild, Clean, Restore, Ctrl+Shift+B, Pack, Publish
//   end without an error; Add Project Reference... refuses a circle and the project itself; the NuGet manager installs and uninstalls a
//   package of a local feed in a project with a folder `error-pages`
// - check-linked-folder.mjs (S-odd-paths.10-.11, #190): Contoso opened through a link to the folder (`ln -s`, a junction on Windows): the
//   build's two warnings in the Error List under Shop.Core by the linked path, a double-click opens the linked file, the test glyphs show
// - check-attach-non-ascii.mjs (S-odd-paths.12): Shop.Web started twice from the folder; Attach to Process lists both, with the folder's
//   name intact
// - check-watchers-paths.mjs (S-odd-paths.13-.18): Contoso.sln edited outside shows in the tree; launch.json written outside moves the
//   startup mark; then the same with a solution file named `Contoso[old] {copy}.sln`; then both in a plain folder `Contoso` beside the
//   odd one (.17-.18; on Windows opened with a lower-case drive letter, as VS Code spells it, while node writes C:), and back
//
// Fixtures -> how they enter the chain: the side tour starts in that folder with nothing in it (a copy of src/__fixtures__/dotnet-new
// without its one file); step 1 writes the Quoting solution and the local feed, step 9 replaces them by a copy of Contoso. Each old check
// had its own folder: here one folder has all their characters (shell-quoting's `R&D/John's Projects`, attach's `Prüfung-测试`,
// watchers' `[v2] {copy}`). The old checks' new VS Code starts are Developer: Reload Window; the linked folder is opened in the window
// with File: Open Folder... and the window goes back to the real folder at the end of step 11. A HOME of its own (`ownHome`, as
// shell-quoting's isolateHome); the C# extension for Attach to Process (shell-quoting, linked-folder and watchers-paths ran without it).
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { csharpSettled, fresh, homeEnv, json, recorded } from '../steps-lib.mjs';
import { firstRow, openFolderInWindow, reloadWindow, removeWhenFree, runAt, treeWithRoot } from '../helpers/p1-paths.mjs';

const ID = 'S-odd-paths';
const FOLDER = "R&D/John's Projects/Prüfung-测试 [v2] {copy}";
const NON_ASCII = 'Prüfung-测试';
const EVIL = 'Evil$(touch PWNED)';
const LINK = 'odd-link';
const DOC = 'docs/solution-explorer.md';

const tfm = ctx => ctx.L.appFramework();
const cpm = () => import('../../cpm-lib.mjs');
const logText = async (ctx, name) => (await import('../../lib-refactor.mjs')).logText(ctx.ws, name);

// --- check-shell-quoting.mjs ----------------------------------------------------------------------------------------------------------

const write = (ctx, rel, content) => { mkdirSync(dirname(ctx.at(rel)), { recursive: true }); writeFileSync(ctx.at(rel), content); };
const lib = (ctx, extra = '') => `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>${tfm(ctx)}</TargetFramework>\n  </PropertyGroup>\n${extra}\n</Project>\n`;
/** The files of the Quoting solution (the top folders step 9 deletes again) */
const QUOTING = ['Shop(2)', 'App', 'Tool', EVIL, 'Quoting.slnx', 'nuget.config'];
const slnx = ctx => readFileSync(ctx.at('Quoting.slnx'), 'utf8');
const terminals = ctx => ctx.win.locator('.terminal-wrapper').count();
/** No PWNED file in the folder, the project folder or the folders above it up to R&D */
const pwned = ctx => [ctx.at('PWNED'), ctx.at(EVIL, 'PWNED'), join(ctx.ws.work, 'R&D', 'PWNED'), join(ctx.ws.work, 'R&D', "John's Projects", 'PWNED')].some(p => existsSync(p));
const appDll = ctx => ctx.at('App', 'bin', 'Debug', tfm(ctx), 'App.dll');
const libDll = ctx => ctx.at('Shop(2)', 'bin', 'Debug', tfm(ctx), 'Shop.Lib.dll');
const toastTexts = ctx => ctx.win.locator('.notification-toast').allInnerTexts().catch(() => []);

/** The task's terminal: waits until `done()` and the terminal says the task ended; records its two assertions (one per task, ANDed) */
async function task(ctx, name, start, done, seconds = 180) {
    await ctx.L.clearToasts(ctx.win);
    await start();
    const finished = await ctx.waitFor(async () => await done() && /Terminal will be reused|press any key to close/i.test(await ctx.L.terminalText(ctx.win)), seconds);
    const output = await ctx.L.terminalText(ctx.win);
    ctx.record('ends-with-its-result', finished, `${name}: ${output.slice(-600)}`);
    ctx.record('no-error-in-its-terminal', !/exit code: [1-9]|: error |syntax error|unexpected EOF|command not found/i.test(output), `${name}: ${output.slice(-600)}`);
}

/** The Quoting solution's tree, open */
async function quotingTree(ctx) {
    await fresh(ctx);
    const tree = await ctx.tree();
    await ctx.L.expandPath(ctx.win, tree, ['Quoting']);
    await ctx.L.settle(ctx.win, tree);
    return tree;
}

// --- check-linked-folder.mjs ----------------------------------------------------------------------------------------------------------

const linkPath = ctx => join(ctx.ws.work, LINK);
const sep = process.platform === 'win32' ? '\\' : '/';
/** A frame of the window with an element matching `selector` */
async function frameWithSelector(ctx, selector, seconds = 30) {
    let found;
    await ctx.waitFor(async () => {
        for (const f of ctx.win.frames()) if (await f.locator(selector).count().catch(() => 0) > 0) { found = f; return true; }
        return false;
    }, seconds);
    if (!found) throw new Error(`no frame with ${selector}`);
    return found;
}
/** The window back on the real folder (after the linked one) */
const backToRealFolder = ctx => openFolderInWindow(ctx, ctx.ws.folder, basename(ctx.ws.folder));

// --- check-watchers-paths.mjs ---------------------------------------------------------------------------------------------------------

const FOLDERS = {
    src: ['src/Shop.Core/Shop.Core.csproj', 'src/Shop.Generators/Shop.Generators.csproj', 'src/Shop.Web/Shop.Web.csproj', 'src/Shop.Worker/Shop.Worker.csproj'],
    tests: ['tests/Shop.Core.Tests/Shop.Core.Tests.csproj', 'tests/Shop.Core.NUnitTests/Shop.Core.NUnitTests.csproj', 'tests/Shop.Core.XUnit2Tests/Shop.Core.XUnit2Tests.csproj'],
};
const startupMarks = async tree => (await tree.locator('.node-name.startup-project').allTextContents().catch(() => [])).map(t => t.trim());

/** A .sln edited outside (a solution folder added, then removed) shows in the tree; `at` is the folder (default the workspace), `open` shows it */
const slnEdited = (id, label, solutionName, setup, { at = ctx => ctx.ws, open = (ctx, root) => reloadWindow(ctx, root) } = {}) => ({
    id, title: `${label}: ${solutionName}.sln edited outside: a solution folder added shows in the tree, removed it goes`, budget: 240,
    tour: {
        do: `${setup} Write a solution folder **tools** into ${solutionName}.sln from outside, then take it out again.`,
        expect: 'tools shows in the tree and src stays open; taken out, it goes.',
        doc: DOC,
    },
    run: async ctx => {
        const ws = await at(ctx);
        const slnFile = `${solutionName}.sln`;
        if (solutionName === 'Contoso') {
            if (existsSync(join(ws.folder, 'Contoso.slnx'))) await ctx.L.toSln(ws);
        } else {
            const from = readdirSync(ws.folder).find(f => f.endsWith('.sln'));
            if (from && from !== slnFile) {
                writeFileSync(join(ws.folder, slnFile), readFileSync(join(ws.folder, from), 'utf8'));
                rmSync(join(ws.folder, from));
            }
        }
        const tree = await open(ctx, solutionName);
        await ctx.L.settle(ctx.win, tree);
        const shows = name => ctx.L.rowByName(tree, name).count().then(n => n > 0);
        await ctx.L.expandPath(ctx.win, tree, [solutionName, 'src']);
        ctx.record('no-tools-folder-at-the-start', !await shows('tools'), label);
        ctx.L.writeSln(ws, slnFile, { ...FOLDERS, tools: [] });
        ctx.record('folder-written-shows', await ctx.waitFor(() => shows('tools'), 15, 250), label);
        ctx.record('src-stays-open', await shows('Shop.Core'), label);
        ctx.L.writeSln(ws, slnFile, FOLDERS);
        ctx.record('taken-out-again-it-goes', await ctx.waitFor(async () => !await shows('tools'), 15, 250), label);
    },
    expect: recorded(['no-tools-folder-at-the-start', 'folder-written-shows', 'src-stays-open', 'taken-out-again-it-goes']),
});

/** launch.json written outside moves the startup project's mark; deleted, no project is marked */
const launchJsonOutside = (id, label, solutionName, { at = ctx => ctx.ws, open = async () => {}, close = async () => {}, then = '' } = {}) => ({
    id, title: `${label}: launch.json written outside moves the startup mark; deleted, no project is marked`, budget: 180,
    tour: {
        do: `Right-click **Shop.Worker** > **Set as Startup Project**; write launch.json and tasks.json for Shop.Web from outside, then Shop.Worker's back; delete launch.json.${then}`,
        expect: 'The mark goes to Shop.Worker, Shop.Web, back to Shop.Worker; without launch.json no project is marked.',
        doc: 'docs/run-and-debug.md',
    },
    run: async ctx => {
        await fresh(ctx);
        const vscodeDir = join((await at(ctx)).folder, '.vscode');
        try {
            await open(ctx);
            const tree = await ctx.tree();
            await ctx.L.expandPath(ctx.win, tree, [solutionName, 'src']);
            const read = file => existsSync(join(vscodeDir, file)) ? readFileSync(join(vscodeDir, file), 'utf8') : undefined;
            const onlyMarked = name => async () => { const marked = await startupMarks(tree); return marked.length === 1 && marked[0] === name; };
            await ctx.L.contextMenu(ctx.win, tree, 'Shop.Worker', ['Set as Startup Project']);
            ctx.record('set-as-startup-marks-worker', await ctx.waitFor(async () => (await startupMarks(tree)).includes('Shop.Worker'), 20, 250), `${label}: ${json(await startupMarks(tree))}`);
            await ctx.waitFor(() => !!read('launch.json') && !!read('tasks.json'), 15, 250);
            // a refresh that read the old project would write Shop.Web's files back within 1.5 s; the records below are that none did
            await ctx.waitFor(() => /Shop\.Web\b/.test(read('tasks.json') ?? ''), 1.5, 250);
            const worker = { launch: read('launch.json'), tasks: read('tasks.json') };
            ctx.record('wrote-launch-and-tasks', !!worker.launch && !!worker.tasks, `${label}: ${json(Object.keys(worker).filter(k => worker[k]))}`);
            ctx.record('still-name-worker', /Shop\.Worker/.test(worker.tasks ?? '') && !/Shop\.Web\b/.test(worker.tasks ?? ''), `${label}: ${worker.tasks}`);
            // the same files pointing at Shop.Web, written from outside (a git checkout, another editor): tasks.json first, launch.json last
            const toWeb = text => (text ?? '').replace(/Shop\.Worker/g, 'Shop.Web');
            writeFileSync(join(vscodeDir, 'tasks.json'), toWeb(worker.tasks));
            writeFileSync(join(vscodeDir, 'launch.json'), toWeb(worker.launch));
            const toWebMoved = await ctx.waitFor(onlyMarked('Shop.Web'), 20, 250);
            if (!toWebMoved) ctx.note(`tasks.json now: ${read('tasks.json')?.slice(0, 200)}\n${(await logText(ctx, 'Shinobi')).split('\n').slice(-40).join('\n')}`);
            ctx.record('written-for-web-mark-moves', toWebMoved, `${label}: ${json(await startupMarks(tree))}`);
            // Shop.Worker's files written back from outside
            writeFileSync(join(vscodeDir, 'tasks.json'), worker.tasks ?? '');
            writeFileSync(join(vscodeDir, 'launch.json'), worker.launch ?? '');
            ctx.record('written-back-mark-moves-back', await ctx.waitFor(onlyMarked('Shop.Worker'), 20, 250), `${label}: ${json(await startupMarks(tree))}`);
            rmSync(join(vscodeDir, 'launch.json'));
            ctx.record('deleted-no-project-marked', await ctx.waitFor(async () => (await startupMarks(tree)).length === 0, 20, 250), `${label}: ${json(await startupMarks(tree))}`);
        } finally {
            await close(ctx);
        }
    },
    expect: recorded(['set-as-startup-marks-worker', 'wrote-launch-and-tasks', 'still-name-worker', 'written-for-web-mark-moves', 'written-back-mark-moves-back', 'deleted-no-project-marked']),
});

/** The old check's plain folder: a copy of the sample in `Contoso` beside R&D (made once) */
function plainWs(ctx) {
    const folder = join(ctx.ws.work, 'Contoso');
    if (!existsSync(folder)) {
        cpSync(join(ctx.L.repo, 'scripts/screenshots/sample'), folder, { recursive: true, filter: src => !/[\\/](bin|obj)$/.test(src) && !/[\\/]\.vscode([\\/]settings\.json)?$/.test(src) });
        ctx.L.retarget(folder);
    }
    return { work: ctx.ws.work, folder };
}
/** The plain folder opened in this window (File: Open Folder...); on Windows by a lower-case drive letter (c:\...), as VS Code spells it */
async function openPlain(ctx) {
    const { folder } = plainWs(ctx);
    const opened = process.platform === 'win32' ? folder.replace(/^[A-Z]:/, d => d.toLowerCase()) : folder;
    ctx.note(`plain folder: ${opened}`);
    await openFolderInWindow(ctx, opened, 'Contoso');
    return treeWithRoot(ctx, 'Contoso');
}
/** The window back on the odd folder, its solution at the top */
async function backFromPlain(ctx) {
    await backToRealFolder(ctx);
    await treeWithRoot(ctx, 'Contoso[old] {copy}');
}
const PLAIN = 'plain folder';

export default {
    id: ID, title: 'Odd characters in the workspace\'s path', from: 'fixture:dotnet-new',
    fixture: { folder: FOLDER, rename: { 'templatecache.json': null } },
    launch: { csharp: true, ownHome: true },
    leaves: `Contoso as "Contoso[old] {copy}.sln" in ${FOLDER} (the window on it), a plain copy of Contoso in Contoso beside R&D`,
    steps: [
        {
            id: `${ID}.1`, title: 'A solution Quoting with the project folders Shop(2) and Evil$(touch PWNED), a package on a local feed', budget: 300,
            tour: {
                do: `In \`${FOLDER}\` write Quoting.slnx (App, Shop(2)/Shop.Lib, Tool, ${EVIL}/Evil, an empty solution folder Empty) and a nuget.config with only a local feed; reload the window.`,
                expect: 'The Solution Explorer shows Quoting.',
                doc: DOC,
            },
            run: async ctx => {
                write(ctx, 'Shop(2)/Shop.Lib.csproj', lib(ctx));
                write(ctx, 'Shop(2)/Greeter.cs', 'namespace Shop.Lib;\n\npublic static class Greeter { public static string Hello() => "Hello"; }\n');
                write(ctx, 'App/App.csproj', `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${tfm(ctx)}</TargetFramework>\n  </PropertyGroup>\n\n  <ItemGroup>\n    <ProjectReference Include="..\\Shop(2)\\Shop.Lib.csproj" />\n  </ItemGroup>\n\n</Project>\n`);
                write(ctx, 'App/Program.cs', 'System.Console.WriteLine(Shop.Lib.Greeter.Hello());\n');
                write(ctx, 'App/error-pages/404.html', '<h1>Not found</h1>\n');
                write(ctx, 'Tool/Tool.csproj', lib(ctx));
                write(ctx, 'Tool/ToolThing.cs', 'namespace Tool;\n\npublic class ToolThing { }\n');
                write(ctx, `${EVIL}/Evil.csproj`, lib(ctx));
                write(ctx, 'Quoting.slnx', `<Solution>\n  <Folder Name="/Empty/" />\n  <Project Path="App/App.csproj" />\n  <Project Path="${EVIL}/Evil.csproj" />\n  <Project Path="Shop(2)/Shop.Lib.csproj" />\n  <Project Path="Tool/Tool.csproj" />\n</Solution>\n`);
                // a package on a local feed, the only source (outside the workspace: the run's work folder)
                const feedDir = join(ctx.ws.work, 'feed');
                const pkg = join(ctx.ws.work, 'pkg');
                mkdirSync(feedDir, { recursive: true });
                mkdirSync(pkg, { recursive: true });
                writeFileSync(join(pkg, 'Pkg.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework><Authors>Feed Author</Authors><Description>A package of the local feed</Description></PropertyGroup></Project>');
                writeFileSync(join(pkg, 'C.cs'), 'public class C {}');
                if (!readdirSync(feedDir).some(f => f.endsWith('.nupkg'))) {
                    const built = await runAt(ctx, pkg, 'dotnet', ['build', '-c', 'Release', '--disable-build-servers', '-nologo', '-v', 'q']);
                    const packed = await runAt(ctx, pkg, 'dotnet', ['pack', '--no-build', '-c', 'Release', '--disable-build-servers', '-nologo', '-v', 'q', '-p:PackageId=Quoting.Pkg', '-p:Version=1.0.0', '-o', feedDir]);
                    if (built.code !== 0 || packed.code !== 0) throw new Error(`the local package was not made: ${built.out.slice(-400)}\n${packed.out.slice(-400)}`);
                }
                ctx.state.feed?.close();
                ctx.state.feed = await ctx.L.startFeed(feedDir);
                write(ctx, 'nuget.config', `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="Local" value="${ctx.state.feed.url}" allowInsecureConnections="true" />\n  </packageSources>\n</configuration>\n`);
                await reloadWindow(ctx, 'Quoting');
            },
        },
        {
            id: `${ID}.2`, title: 'Remove from Solution of the project in Evil$(touch PWNED): no command runs, the empty solution folder stays (#130)', budget: 120,
            tour: {
                do: 'Right-click **Evil** > **Remove from Solution** > **Remove**.',
                expect: 'Evil leaves Quoting.slnx; no terminal opens, no PWNED file; the solution folder Empty stays.',
                doc: DOC,
            },
            run: async ctx => {
                if (!ctx.state.feed) throw new Error('no local feed: step 1 did not run in this run');
                const tree = await quotingTree(ctx);
                const before = await terminals(ctx);
                await ctx.L.contextMenu(ctx.win, tree, 'Evil', ['Remove from Solution']);
                const ask = await ctx.L.modal(ctx.win, 3);
                if (ask) await ask.press('Remove');
                ctx.record('project-leaves-the-solution-file', await ctx.waitFor(() => !/Evil/.test(slnx(ctx)), 20), slnx(ctx));
                // no terminal may open within 1.5 s (nothing to wait for: waited for the opposite)
                const opened = await ctx.waitFor(async () => await terminals(ctx) !== before, 1.5, 250);
                ctx.record('no-terminal-opened', !opened, `${before} -> ${await terminals(ctx)}`);
                ctx.record('nothing-ran-no-pwned-file', !pwned(ctx));
                ctx.record('empty-solution-folder-stays-130', slnx(ctx).includes('  <Folder Name="/Empty/" />\n'), slnx(ctx));
                // Windows: the C# server or a watcher can hold the folder (EBUSY) for a while after the project left the solution
                const removed = await ctx.waitFor(() => { try { rmSync(ctx.at(EVIL), { recursive: true, force: true }); return true; } catch { return false; } }, 30, 500);
                if (!removed) rmSync(ctx.at(EVIL), { recursive: true, force: true });
            },
            expect: recorded(['project-leaves-the-solution-file', 'no-terminal-opened', 'nothing-ran-no-pwned-file', 'empty-solution-folder-stays-130']),
        },
        {
            id: `${ID}.3`, title: 'Build, Rebuild, Clean and Restore NuGet Packages on the solution end without an error', budget: 600,
            tour: {
                do: 'Right-click **Quoting** > **Build**, **Rebuild**, **Clean**, **Restore NuGet Packages**.',
                expect: 'Each ends in its terminal without an error and leaves its output (the dlls, newer dlls, none, project.assets.json); no PWNED file.',
                doc: 'docs/error-list.md',
            },
            run: async ctx => {
                const tree = await quotingTree(ctx);
                await task(ctx, 'Build', () => ctx.L.contextMenu(ctx.win, tree, 'Quoting', ['Build']), () => existsSync(appDll(ctx)) && existsSync(libDll(ctx)));
                const built = existsSync(appDll(ctx)) ? statSync(appDll(ctx)).mtimeMs : 0;
                await ctx.win.waitForTimeout(1500); // deliberate: a later modification time than the build's (file systems with coarse times), before Rebuild starts
                await task(ctx, 'Rebuild', () => ctx.L.contextMenu(ctx.win, tree, 'Quoting', ['Rebuild']), () => existsSync(appDll(ctx)) && statSync(appDll(ctx)).mtimeMs > built);
                await task(ctx, 'Clean', () => ctx.L.contextMenu(ctx.win, tree, 'Quoting', ['Clean']), () => !existsSync(appDll(ctx)) && !existsSync(libDll(ctx)));
                const assets = ctx.at('Shop(2)', 'obj', 'project.assets.json');
                rmSync(assets, { force: true });
                await task(ctx, 'Restore NuGet Packages', () => ctx.L.contextMenu(ctx.win, tree, 'Quoting', ['Restore NuGet Packages']), () => existsSync(assets));
                ctx.record('nothing-ran-from-the-names', !pwned(ctx));
            },
            expect: recorded(['ends-with-its-result', 'no-error-in-its-terminal', 'nothing-ran-from-the-names']),
        },
        {
            id: `${ID}.4`, title: 'Ctrl+Shift+B builds without an error', budget: 240,
            tour: { do: 'Click into the editor area, press **Ctrl+Shift+B**.', expect: 'The build ends in its terminal without an error; App.dll is there.', doc: 'docs/error-list.md' },
            run: async ctx => {
                await quotingTree(ctx);
                rmSync(ctx.at('App', 'bin'), { recursive: true, force: true });
                // the key with the focus in the editor area (a click on the solution row would toggle it)
                await task(ctx, 'Ctrl+Shift+B', async () => {
                    await ctx.win.locator('.part.editor').click();
                    await ctx.win.waitForTimeout(500); // deliberate: the focus moves to the editor area before the key (input, not a check)
                    await ctx.win.keyboard.press('Control+Shift+B');
                }, () => existsSync(appDll(ctx)));
            },
            expect: recorded(['ends-with-its-result', 'no-error-in-its-terminal']),
        },
        {
            id: `${ID}.5`, title: 'Pack on Shop.Lib in Shop(2) makes the .nupkg', budget: 240,
            tour: { do: 'Right-click **Shop.Lib** > **Pack**.', expect: 'The message names the .nupkg; it is in Shop(2)/bin.', doc: DOC },
            run: async ctx => {
                const tree = await quotingTree(ctx);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Lib', ['Pack']);
                const packed = await ctx.L.waitForToast(ctx.win, /Packed .*\.nupkg/, 180);
                ctx.record('pack-message-names-nupkg', !!packed, json(await toastTexts(ctx)));
                const nupkgs = ['Debug', 'Release'].flatMap(c => { const d = ctx.at('Shop(2)', 'bin', c); return existsSync(d) ? readdirSync(d).filter(f => f.endsWith('.nupkg')) : []; });
                ctx.record('nupkg-is-there', nupkgs.length > 0, json(nupkgs));
                await ctx.L.clearToasts(ctx.win);
            },
            expect: recorded(['pack-message-names-nupkg', 'nupkg-is-there']),
        },
        {
            id: `${ID}.6`, title: 'Publish... of App ends with "Published." and the published App.dll', budget: 360,
            tour: { do: 'Right-click **App** > **Publish...**; **Finish** with a folder profile, **Publish**.', expect: '"Published. Open folder"; App.dll in the folder.', doc: 'docs/publish.md' },
            run: async ctx => {
                const tree = await quotingTree(ctx);
                await ctx.L.contextMenu(ctx.win, tree, 'App', ['Publish...']);
                const panel = await ctx.L.findFrame(ctx.win, /Publish App/, 40);
                ctx.record('publish-opens-the-tab', !!panel);
                if (!panel) return;
                const location = panel.locator('#new-location');
                if (!(await location.inputValue()).trim()) await location.fill('bin/Release/publish/');
                const dir = (await location.inputValue()).trim();
                await panel.getByRole('button', { name: 'Finish' }).click();
                const publish = panel.getByRole('button', { name: 'Publish', exact: true });
                await publish.waitFor({ timeout: 15000 });
                await ctx.waitFor(() => publish.isEnabled({ timeout: 1000 }), 15, 250);
                await publish.click();
                const body = async () => (await panel.locator('body').innerText()).replace(/\s+/g, ' ');
                ctx.record('publish-ends-published', await ctx.waitFor(async () => /Published\. Open folder/.test(await body()), 240), (await body()).slice(0, 400));
                const out = ctx.at('App', ...dir.replace(/\\/g, '/').split('/').filter(Boolean));
                ctx.record('published-app-dll-there', existsSync(join(out, 'App.dll')), `${out}: ${existsSync(out) ? readdirSync(out).join(', ') : 'missing'}`);
                await ctx.L.closeActiveEditor(ctx.win);
            },
            expect: recorded(['publish-opens-the-tab', 'publish-ends-published', 'published-app-dll-there']),
        },
        {
            id: `${ID}.7`, title: 'Add Project Reference... refuses a circle and the project itself; adds a valid one without a terminal', budget: 240,
            tour: {
                do: 'Shop.Lib\'s **Dependencies** > **Add Project Reference...**: App, then Shop.Lib itself; Tool\'s **Dependencies** > **Add Project Reference...**: Shop.Lib.',
                expect: 'A circle and the project itself are refused with a message, Shop.Lib.csproj unchanged; Tool gets the reference, no terminal opens.',
                doc: DOC,
            },
            run: async ctx => {
                const { rowIndex } = await cpm();
                const tree = await quotingTree(ctx);
                const libProject = ctx.at('Shop(2)', 'Shop.Lib.csproj');
                const before = readFileSync(libProject, 'utf8');
                // the Dependencies row right below a project's row
                const dependenciesOf = async project => {
                    await ctx.L.expandPath(ctx.win, tree, [project]);
                    await ctx.L.settle(ctx.win, tree);
                    const at = await rowIndex(tree, project);
                    return tree.locator('.tree-node').nth(await rowIndex(tree, 'Dependencies', at));
                };
                await ctx.L.contextMenuOn(ctx.win, await dependenciesOf('Shop.Lib'), ['Add Project Reference...']);
                await ctx.L.answerFileDialog(ctx.win, ctx.at('App', 'App.csproj'));
                ctx.record('circle-refused', !!await ctx.L.waitForToast(ctx.win, /circular/i, 15), json(await toastTexts(ctx)));
                await ctx.L.clearToasts(ctx.win);
                await ctx.L.contextMenuOn(ctx.win, await dependenciesOf('Shop.Lib'), ['Add Project Reference...']);
                await ctx.L.answerFileDialog(ctx.win, libProject);
                ctx.record('itself-refused', !!await ctx.L.waitForToast(ctx.win, /itself/i, 15), json(await toastTexts(ctx)));
                ctx.record('shop-lib-csproj-unchanged', readFileSync(libProject, 'utf8') === before);
                await ctx.L.clearToasts(ctx.win);
                const toolDependencies = await dependenciesOf('Tool');
                const terminalsBefore = await terminals(ctx);
                await ctx.L.contextMenuOn(ctx.win, toolDependencies, ['Add Project Reference...']);
                await ctx.L.answerFileDialog(ctx.win, libProject);
                const toolProject = ctx.at('Tool', 'Tool.csproj');
                ctx.record('reference-added-to-tool', await ctx.waitFor(() => /<ProjectReference Include="\.\.[\\/]Shop\(2\)[\\/]Shop\.Lib\.csproj"/.test(readFileSync(toolProject, 'utf8')), 30), readFileSync(toolProject, 'utf8'));
                ctx.record('without-opening-a-terminal', await terminals(ctx) === terminalsBefore, `${terminalsBefore} -> ${await terminals(ctx)}`);
            },
            expect: recorded(['circle-refused', 'itself-refused', 'shop-lib-csproj-unchanged', 'reference-added-to-tool', 'without-opening-a-terminal']),
        },
        {
            id: `${ID}.8`, title: 'The NuGet manager installs and uninstalls a package in App (a folder error-pages); no PWNED file anywhere', budget: 420,
            tour: {
                do: 'Right-click **App** > **Manage NuGet Packages...**; search **Quoting.Pkg**, **Install**; on **Installed** **Uninstall** it.',
                expect: '"Successfully installed", the PackageReference in App.csproj; "Successfully uninstalled", it is gone; no error in the manager.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { openTab, selectPackage, button, search, text } = await cpm();
                const tree = await quotingTree(ctx);
                await ctx.L.contextMenu(ctx.win, tree, 'App', ['Manage NuGet Packages...']);
                const manager = await ctx.L.findFrame(ctx.win, /Browse\s+Installed\s+Updates/, 60);
                ctx.record('manager-opens-for-app', !!manager);
                if (!manager) return;
                await search(ctx.win, manager, 'Quoting.Pkg');
                await selectPackage(ctx.win, manager, 'Quoting.Pkg');
                await button(manager, 'Install').click();
                const installed = await ctx.L.waitForToast(ctx.win, /Successfully installed Quoting\.Pkg|Failed to install|with errors/, 120);
                ctx.record('install-successfully-installed', !!installed && /Successfully installed Quoting\.Pkg/.test(await installed.innerText()), json(await toastTexts(ctx)));
                ctx.record('app-csproj-has-packagereference', /<PackageReference Include="Quoting\.Pkg"/.test(readFileSync(ctx.at('App', 'App.csproj'), 'utf8')));
                await ctx.L.clearToasts(ctx.win);
                await openTab(ctx.win, manager, 'Installed');
                await selectPackage(ctx.win, manager, 'Quoting.Pkg');
                await button(manager, 'Uninstall').click();
                const ask = await ctx.L.modal(ctx.win, 3);
                if (ask) await ask.press('Uninstall').catch(() => ask.press('Remove'));
                const removed = await ctx.L.waitForToast(ctx.win, /Successfully uninstalled Quoting\.Pkg|Failed to uninstall/, 120);
                const uninstalled = !!removed && /Successfully uninstalled/.test(await removed.innerText());
                // "Check logs for details": the extension's log says why (dotnet remove package's output)
                const log = uninstalled ? [] : (await logText(ctx, 'Shinobi .NET Studio')).split('\n');
                const why = log.slice(Math.max(0, log.findLastIndex(line => /Uninstalling package/.test(line)))).slice(0, 80).join('\n');
                ctx.record('uninstall-successfully-uninstalled', uninstalled, `${json(await toastTexts(ctx))}\n${why}`);
                ctx.record('packagereference-is-gone', !/Quoting\.Pkg/.test(readFileSync(ctx.at('App', 'App.csproj'), 'utf8')));
                ctx.record('manager-shows-no-error', !/Search failed|error/i.test((await text(manager)).replace(/error-pages/g, '')), (await text(manager)).slice(0, 400));
                ctx.record('in-the-end-no-pwned-file', !pwned(ctx));
                await fresh(ctx);
            },
            expect: recorded(['manager-opens-for-app', 'install-successfully-installed', 'app-csproj-has-packagereference', 'uninstall-successfully-uninstalled', 'packagereference-is-gone', 'manager-shows-no-error', 'in-the-end-no-pwned-file']),
        },
        {
            id: `${ID}.9`, title: 'Contoso in place of Quoting in the same folder', budget: 240,
            tour: {
                do: 'Delete the Quoting solution and its nuget.config; copy the Contoso sample into the folder; reload the window.',
                expect: 'The Solution Explorer shows Contoso.',
                doc: DOC,
            },
            run: async ctx => {
                await fresh(ctx);
                ctx.state.feed?.close();
                ctx.state.feed = undefined;
                // the solution file first (nothing to refresh then); a folder the extension's `dotnet list` still has open is busy on Windows
                for (const name of [...QUOTING].reverse()) await removeWhenFree(ctx, ctx.at(name));
                cpSync(join(ctx.L.repo, 'scripts/screenshots/sample'), ctx.ws.folder, { recursive: true, filter: src => !/[\\/](bin|obj)$/.test(src) && !/[\\/]\.vscode([\\/]settings\.json)?$/.test(src) });
                ctx.L.retarget(ctx.ws.folder);
                const tree = await reloadWindow(ctx, 'Contoso');
                if (await firstRow(tree) !== 'Contoso') throw new Error('Contoso does not show');
            },
        },
        {
            id: `${ID}.10`, title: 'Contoso opened through a link: the build\'s two warnings in the Error List by the linked path (#190)', budget: 900,
            tour: {
                do: `Make a link \`${LINK}\` to the folder (a junction on Windows) and open it (**File: Open Folder...**); **Ctrl+Shift+B**; **Show Error List**; double-click CS0168; Quick Open Orders/Order.cs.`,
                expect: 'CS0168 and CS8602 only, both in Shop.Core with paths relative to it and full paths through the link; the tree marks the nodes; the double-click opens Order.cs at line 15, Quick Open shows the same editor.',
                doc: 'docs/error-list.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const link = linkPath(ctx);
                if (!existsSync(link)) symlinkSync(ctx.ws.folder, link, process.platform === 'win32' ? 'junction' : 'dir');
                await fresh(ctx);
                await openFolderInWindow(ctx, link, LINK);
                const tree = await ctx.tree();
                // not during the C# server's own restore of the copy (a build then failed without project.assets.json)
                if (!await csharpSettled(ctx, 480)) ctx.note('the C# server did not finish loading and restoring the solution');
                await win.locator('.part.editor').first().click({ position: { x: 600, y: 300 } }).catch(() => {});
                await win.keyboard.press('Control+Shift+b');
                const dll = join(link, `src/Shop.Web/bin/Debug/${tfm(ctx)}/Shop.Web.dll`);
                await ctx.waitFor(() => existsSync(dll), 600, 2000);
                await L.runCommand(win, 'Show Error List');
                const el = await frameWithSelector(ctx, 'table tbody tr.row', 120);
                // the build's two warnings; through the link the Razor compiler added CS0234 and a restore once failed (the build ran by both paths)
                const rows = el.locator('tbody tr.row').filter({ hasText: /CS0168|CS8602/ });
                const cells = column => rows.locator(`td:nth-child(${column})`).allInnerTexts().then(texts => texts.map(t => t.trim()));
                const two = await ctx.waitFor(async () => JSON.stringify([...await cells(2)].sort()) === '["CS0168","CS8602"]', 30, 250);
                ctx.record('builds-two-warnings-listed', two, json(await cells(2)));
                ctx.note(`Error List: ${json((await el.locator('tbody tr.row').allInnerTexts()).map(t => t.replace(/\s+/g, ' ').slice(0, 300)))}`);
                ctx.record('both-in-shop-core', JSON.stringify(await cells(4)) === '["Shop.Core","Shop.Core"]', json(await cells(4)));
                const files = await cells(5);
                ctx.record('files-relative-to-the-project', JSON.stringify([...files].sort()) === JSON.stringify([`Orders${sep}Order.cs`, `Pricing${sep}PriceCalculator.cs`]), json(files));
                // VS Code writes a Windows drive letter in lower case (c:\...): Windows paths compare without case
                const sameStart = (path, start) => process.platform === 'win32' ? path.toLowerCase().startsWith(start.toLowerCase()) : path.startsWith(start);
                const paths = await rows.locator('td[title]').evaluateAll(list => list.map(c => c.title).filter(t => /\.cs$/.test(t)));
                ctx.record('full-paths-are-the-linked-ones', paths.length === 2 && paths.every(p => sameStart(p, link)), json({ paths, link }));
                const all = await el.locator('tbody tr.row').allInnerTexts();
                ctx.record('nothing-else', all.length === 2, json(all));
                ctx.record('tree-marks-nodes-with-problems', await ctx.waitFor(async () => await tree.locator('.node-name.diagnostic-warning, .node-name.diagnostic-error').count() > 0, 15, 250));
                await el.locator('tbody tr.row', { hasText: 'CS0168' }).dblclick();
                ctx.record('double-click-opens-order-cs', await ctx.waitFor(async () => await win.locator('.tab[aria-label*="Order.cs"]').count() === 1, 15, 250));
                ctx.record('at-line-15', await ctx.waitFor(async () => await win.locator('.statusbar').getByText(/Ln 15,/).count() > 0, 15, 250));
                // by the path the folder is open as: Quick Open (which knows the linked path) finds the same editor, no second tab of Order.cs
                await win.keyboard.press('Control+p');
                await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
                await win.keyboard.type(`Orders${sep}Order.cs`);
                await win.locator('.quick-input-list .monaco-list-row', { hasText: 'Order.cs' }).first().click({ timeout: 15000 });
                const orderTabs = () => win.locator('.tab .label-name').filter({ hasText: /^Order\.cs$/ }).count();
                // one tab, and still one after a while: a second one for the real path would come at once
                const second = await ctx.waitFor(async () => await orderTabs() !== 1, 10, 250);
                ctx.record('quick-open-shows-same-editor', !second && await orderTabs() === 1, String(await orderTabs()));
            },
            expect: recorded(['builds-two-warnings-listed', 'both-in-shop-core', 'files-relative-to-the-project', 'full-paths-are-the-linked-ones', 'nothing-else', 'tree-marks-nodes-with-problems', 'double-click-opens-order-cs', 'at-line-15', 'quick-open-shows-same-editor']),
        },
        {
            id: `${ID}.11`, title: 'Through the link: the tests are discovered and get their gutter glyphs; then back to the real folder', budget: 420,
            tour: {
                do: 'Open the **Testing** view, **Refresh Tests**; Quick Open **OrderTests.cs**; then open the real folder again.',
                expect: 'Shop.Core.Tests > OrderTests is listed; OrderTests.cs shows the run glyphs in its gutter.',
                doc: 'docs/tests.md',
            },
            run: async ctx => {
                const { win } = ctx;
                try {
                    await openFolderInWindow(ctx, linkPath(ctx), LINK);
                    const t = (await import('../../lib-testing.mjs')).testingView(win);
                    await win.locator('.activitybar [role=tab]:has(a[aria-label^="Testing"])').click();
                    await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
                    let entries = [];
                    await t.waitFor(async () => { entries = await t.walk(); return entries.some(e => e.key.startsWith('Shop.Core.Tests >') && e.name === 'OrderTests'); }, 240);
                    ctx.record('tests-discovered', entries.some(e => e.key.startsWith('Shop.Core.Tests >') && e.name === 'OrderTests'), json(entries.map(e => e.key).slice(0, 20)));
                    await win.keyboard.press('Control+p');
                    await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
                    await win.keyboard.type('OrderTests.cs');
                    await win.locator('.quick-input-list .monaco-list-row', { hasText: 'OrderTests.cs' }).first().click({ timeout: 15000 });
                    ctx.record('ordertests-cs-open', await ctx.waitFor(async () => await win.locator('.tab[aria-label*="OrderTests.cs"]').count() > 0, 15, 250));
                    const glyphs = () => win.locator('.editor-instance .margin-view-overlays [class*="testing-run-glyph"], .editor-instance .glyph-margin-widgets [class*="testing-run-glyph"]').count();
                    ctx.record('tests-have-gutter-glyphs', await ctx.waitFor(async () => await glyphs() > 0, 30, 250));
                } finally {
                    await fresh(ctx).catch(() => {});
                    await backToRealFolder(ctx);
                }
            },
            expect: recorded(['tests-discovered', 'ordertests-cs-open', 'tests-have-gutter-glyphs']),
        },
        {
            id: `${ID}.12`, title: `Attach to Process lists Shop.Web started twice from the folder, with "${NON_ASCII}" intact`, budget: 420,
            tour: {
                do: 'Build Shop.Web; start it as its apphost and as `dotnet Shop.Web.dll`; **.NET: Attach to Process...**.',
                expect: `Both are listed with their pid, as Shop.Web of the solution, their command line with "${NON_ASCII}" intact.`,
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                // a link left open by the step before (it failed before going back): the real folder
                await backToRealFolder(ctx);
                await fresh(ctx);
                const project = ctx.at('src', 'Shop.Web');
                // no working directory in the folder: on the Windows runner a spawn with a cwd of non-ASCII characters failed with ENOENT
                const build = await runAt(ctx, ctx.ws.work, 'dotnet', ['build', join(project, 'Shop.Web.csproj')], { seconds: 600 });
                ctx.record('builds-under-non-ascii-folder', build.code === 0, build.out.slice(-1500));
                const out = join(project, 'bin', 'Debug', tfm(ctx));
                const apphost = join(out, process.platform === 'win32' ? 'Shop.Web.exe' : 'Shop.Web');
                ctx.record('apphost-is-there', existsSync(apphost), apphost);
                const started = [];
                const start = (file, args) => {
                    const child = spawn(file, args, { cwd: ctx.ws.work, env: { ...homeEnv(ctx), DOTNET_ENVIRONMENT: 'Development', ASPNETCORE_URLS: 'http://127.0.0.1:0' }, stdio: 'ignore', detached: process.platform !== 'win32' });
                    child.on('error', () => {});
                    started.push(child);
                    return child;
                };
                try {
                    const viaApphost = start(apphost, []);
                    const viaDotnet = start('dotnet', [join(out, 'Shop.Web.dll')]);
                    await L.runCommand(win, '.NET: Attach to Process...');
                    // up to 90 s for the picker (PowerShell's process list takes a few seconds on Windows), noting the notifications meanwhile
                    let items = [];
                    const messages = new Set();
                    await ctx.waitFor(async () => {
                        for (const text of await L.toasts(win)) messages.add(text);
                        if (await win.locator('.quick-input-widget').isVisible().catch(() => false)) items = (await L.quickItems(win)).filter(item => / \(pid \d+\)/.test(item));
                        return items.length > 0;
                    }, 90, 500);
                    if (items.length === 0) ctx.note(`no picker; notifications: ${json([...messages])}; still running: ${json(started.map(c => ({ pid: c.pid, exit: c.exitCode })))}`);
                    for (const [how, child] of [['the apphost', viaApphost], ['dotnet Shop.Web.dll', viaDotnet]]) {
                        const item = items.find(entry => entry.includes(`(pid ${child.pid})`));
                        ctx.record('is-listed', !!item, `${how} (pid ${child.pid}): ${json(items)}`);
                        ctx.record('as-shop-web-of-the-solution', !!item && /^Shop\.Web \(pid \d+\).* Shop\.Web /.test(item), `${how}: ${item ?? ''}`);
                        ctx.record('command-line-shows-folder-intact', !!item && item.includes(NON_ASCII), `${how}: ${item ?? ''}`);
                    }
                    await win.keyboard.press('Escape');
                } finally {
                    for (const child of started) {
                        if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F']).on('error', () => {});
                        else try { process.kill(-child.pid); } catch { child.kill(); }
                    }
                }
            },
            expect: recorded(['builds-under-non-ascii-folder', 'apphost-is-there', 'is-listed', 'as-shop-web-of-the-solution', 'command-line-shows-folder-intact']),
        },
        slnEdited(`${ID}.13`, 'glob characters in the folder', 'Contoso', 'Make the sample a Contoso.sln (src and tests folders) and reload the window.'),
        launchJsonOutside(`${ID}.14`, 'glob characters in the folder', 'Contoso'),
        slnEdited(`${ID}.15`, 'glob characters in the solution file name', 'Contoso[old] {copy}', 'Rename Contoso.sln to **Contoso[old] {copy}.sln** and reload the window.'),
        launchJsonOutside(`${ID}.16`, 'glob characters in the solution file name', 'Contoso[old] {copy}'),
        slnEdited(`${ID}.17`, PLAIN, 'Contoso', 'Copy the sample to a plain folder **Contoso** beside R&D, make it a Contoso.sln and open that folder (**File: Open Folder...**; on Windows typed with a lower-case drive letter, `c:\\...`).', { at: plainWs, open: openPlain }),
        launchJsonOutside(`${ID}.18`, PLAIN, 'Contoso', { at: plainWs, open: openPlain, close: backFromPlain, then: ' Then open the odd folder again.' }),
    ],
};
