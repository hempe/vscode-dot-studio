// docs/roadmap.md A1-12, the watchers of the open solution on Windows paths (drive letter, backslashes) and on folder names that are glob
// syntax: the Solution watches its .sln and the workspace's .vscode/launch.json itself (the tree is built from what it parsed), so
// - an outside edit of Contoso.sln (a solution folder added, then removed) shows in the tree
// - an outside write of .vscode/launch.json and tasks.json (as a git checkout or another editor makes it) moves the startup project's mark
//   in the tree; launch.json deleted takes the mark away
// Each in two folders: a plain one (on Windows opened with a lower-case drive letter, as VS Code spells it; node writes C:) and one whose
// name has glob characters ("Contoso [v2] {copy}"), which an absolute path used as a glob pattern does not match; and a solution file whose
// own name has them ("Contoso[old] {copy}.sln"), which its name used as the watcher's pattern did not match (review of PR #30).
import { cpSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, launch, openSolutionExplorer, expandPath, rowByName, settle, check, part, contextMenu, toSln, writeSln } from './lib.mjs';
import { logText } from './lib-refactor.mjs';

const folders = {
    src: ['src/Shop.Core/Shop.Core.csproj', 'src/Shop.Generators/Shop.Generators.csproj', 'src/Shop.Web/Shop.Web.csproj', 'src/Shop.Worker/Shop.Worker.csproj'],
    tests: ['tests/Shop.Core.Tests/Shop.Core.Tests.csproj', 'tests/Shop.Core.NUnitTests/Shop.Core.NUnitTests.csproj', 'tests/Shop.Core.XUnit2Tests/Shop.Core.XUnit2Tests.csproj'],
};

async function run(label, folderName, lowerDrive, solutionName = 'Contoso') {
    const base = prepareWorkspace({});
    let ws = base;
    if (folderName !== 'Contoso') {
        const folder = join(base.work, folderName);
        cpSync(base.folder, folder, { recursive: true });
        rmSync(base.folder, { recursive: true, force: true });
        ws = { work: base.work, folder };
    }
    await toSln(ws);
    const slnFile = `${solutionName}.sln`;
    if (solutionName !== 'Contoso') {
        renameSync(join(ws.folder, 'Contoso.sln'), join(ws.folder, slnFile));
    }
    const vscodeDir = join(ws.folder, '.vscode');
    // VS Code spells a drive letter in lower case (Uri.fsPath); node and the shell write C:
    const opened = lowerDrive && process.platform === 'win32' ? { ...ws, folder: ws.folder.replace(/^[A-Z]:/, d => d.toLowerCase()) } : ws;
    console.log(`${label}: ${opened.folder}`);

    const { app, win } = await launch(opened, { args: ['--password-store=basic'] });
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const until = async (fn, seconds = 15) => { for (let i = 0; i < seconds * 4; i++) { if (await fn()) return true; await win.waitForTimeout(250); } return false; };
        const shows = name => rowByName(tree, name).count().then(n => n > 0);
        const startup = async () => (await tree.locator('.node-name.startup-project').allTextContents().catch(() => [])).map(t => t.trim());
        await expandPath(win, tree, [solutionName, 'src']);

        await part(`${label}: .sln edited outside`, async () => {
            check(`${label}: no tools folder at the start`, !await shows('tools'));
            writeSln(ws, slnFile, { ...folders, tools: [] });
            check(`${label}: a solution folder written into ${slnFile} shows in the tree`, await until(() => shows('tools')));
            check(`${label}: src stays open`, await shows('Shop.Core'));
            writeSln(ws, slnFile, folders);
            check(`${label}: taken out again, it goes`, await until(async () => !await shows('tools')));
        });

        await part(`${label}: launch.json changed outside`, async () => {
            const read = file => existsSync(join(vscodeDir, file)) ? readFileSync(join(vscodeDir, file), 'utf8') : undefined;
            await contextMenu(win, tree, 'Shop.Worker', ['Set as Startup Project']);
            check(`${label}: Set as Startup Project marks Shop.Worker`, await until(async () => (await startup()).includes('Shop.Worker'), 20), JSON.stringify(await startup()));
            await until(() => !!read('launch.json') && !!read('tasks.json'), 15);
            await win.waitForTimeout(1500); // deliberate: a refresh that read the old project would write Shop.Web's files back within it; the checks below are that none did
            const worker = { launch: read('launch.json'), tasks: read('tasks.json') };
            check(`${label}: it wrote launch.json and tasks.json`, !!worker.launch && !!worker.tasks, JSON.stringify(Object.keys(worker)));
            // Still Shop.Worker's: a refresh of the startup configuration that read the old project while this was written put Shop.Web
            // back (run 49669473479), and the steps below then wrote Shop.Web's files back
            check(`${label}: they still name Shop.Worker`, /Shop\.Worker/.test(worker.tasks ?? '') && !/Shop\.Web\b/.test(worker.tasks ?? ''), worker.tasks);
            // The same files pointing at Shop.Web, written from outside (as a git checkout or another editor makes them): tasks.json first,
            // launch.json (the watched file) last
            const toWeb = text => (text ?? '').replace(/Shop\.Worker/g, 'Shop.Web');
            writeFileSync(join(vscodeDir, 'tasks.json'), toWeb(worker.tasks));
            writeFileSync(join(vscodeDir, 'launch.json'), toWeb(worker.launch));
            const toWebMoved = await until(async () => { const marked = await startup(); return marked.length === 1 && marked[0] === 'Shop.Web'; }, 20);
            check(`${label}: launch.json written outside for Shop.Web: the mark moves there`, toWebMoved, JSON.stringify(await startup()));
            if (!toWebMoved) {
                // What the files say now, and what the extension did (who wrote them back, or whether the change was seen)
                console.log(`      tasks.json now names ${/Shop\.Web\b/.test(read('tasks.json') ?? '') ? 'Shop.Web' : /Shop\.Worker/.test(read('tasks.json') ?? '') ? 'Shop.Worker' : 'neither'}`);
                console.log(logText(ws, 'Shinobi').split('\n').slice(-60).join('\n'));
            }
            await win.waitForTimeout(1500);

            // Shop.Worker's files written back from outside
            writeFileSync(join(vscodeDir, 'tasks.json'), worker.tasks ?? '');
            writeFileSync(join(vscodeDir, 'launch.json'), worker.launch ?? '');
            const moved = await until(async () => { const marked = await startup(); return marked.length === 1 && marked[0] === 'Shop.Worker'; }, 20);
            check(`${label}: written back for Shop.Worker: the mark moves back`, moved, JSON.stringify(await startup()));

            rmSync(join(vscodeDir, 'launch.json'));
            check(`${label}: launch.json deleted: no project is marked`, await until(async () => (await startup()).length === 0, 20), JSON.stringify(await startup()));
        });
    } finally {
        await app.close();
    }
}

await run('plain folder', 'Contoso', true);
await run('glob characters in the folder', 'Contoso [v2] {copy}', false);
await run('glob characters in the solution file name', 'Contoso', false, 'Contoso[old] {copy}');
