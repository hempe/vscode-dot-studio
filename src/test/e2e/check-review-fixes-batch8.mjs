// manual-testing.md, "Review fixes, batch 8", on copies of the Contoso sample:
// (1) a launch.json with the user's own "Startup" compound: Set as Startup Project replaces the compound and keeps the user's configurations;
//     a launch.json with a missing comma: Set as Startup Project warns and changes neither launch.json nor tasks.json
// (2) a test project that prints thousands of build warnings (3000 #warning lines): the Test Explorer builds it and runs its tests; after 20
//     refreshes the extension host's memory stays flat (growth below a bound)
// (3) renaming a publish profile to a;b or a,b is refused (the input box says why, the file keeps its name)
// (4) Manage User Secrets with a global.json that pins a missing SDK (dotnet msbuild fails): an error, no UserSecretsId written; an id like
//     ../x is refused
// (5) tree refreshes requested while one runs (files written and deleted during a build): the tree shows the final state
// (6) the NuGet manager opens for projects under folders named R&D, C++Interop and 100%
// (7) Create New Project with an option the template refuses (--localhost-tld of the 10.0 SDK's web template, with a global.json pinning the
//     8.0 SDK written after the wizard read the templates): the error, the solution folder is removed, Create works again once global.json is gone
import { existsSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, expandPath, rowInfo, contextMenu, findFrame, answerInput, waitForToast, clearToasts, isolateHome, sh,
    settle, part, runCommand, check, closeActiveEditor, appFramework } from './lib.mjs';
import { expect, verify } from './expect.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const lib = `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n`;
const sdks = await sh({ folder: '.' }, 'dotnet --list-sdks');
const sdk8 = sdks.match(/^(8\.0\.\d+)/m)?.[1];

// --- (1), (3), (4), (5), (6) on one copy ---
{
    const sample = join(import.meta.dirname, '../../../scripts/screenshots/sample');
    const slnx = readFileSync(join(sample, 'Contoso.slnx'), 'utf8').replace('  <Folder Name="/tests/">',
        '  <Folder Name="/odd/">\n    <Project Path="R&amp;D/Amp/Amp.csproj" />\n    <Project Path="C++Interop/Plus/Plus.csproj" />\n    <Project Path="100%/Pct/Pct.csproj" />\n  </Folder>\n  <Folder Name="/tests/">');
    const ws = prepareWorkspace({}, {
        'Contoso.slnx': slnx, 'R&D/Amp/Amp.csproj': lib, 'C++Interop/Plus/Plus.csproj': lib, '100%/Pct/Pct.csproj': lib,
    });
    const home = isolateHome(ws);
    const launchJson = join(ws.folder, '.vscode/launch.json');
    const tasksJson = join(ws.folder, '.vscode/tasks.json');
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        const until = async (fn, seconds = 20) => { for (let i = 0; i < seconds * 2; i++) { if (await Promise.resolve().then(fn).catch(() => false)) return true; await win.waitForTimeout(500); } return false; };
        await expandPath(win, tree, ['Contoso', 'src']);
        await settle(win, tree);

        await part('(1) the user\'s Startup compound', async () => {
            writeFileSync(launchJson, `{
    "version": "0.2.0",
    "configurations": [
        // mine
        { "name": "Mine A", "type": "node", "request": "launch", "program": "\${workspaceFolder}/a.js" },
        { "name": "Mine B", "type": "node", "request": "launch", "program": "\${workspaceFolder}/b.js" }
    ],
    "compounds": [
        { "name": "Startup", "configurations": ["Mine A", "Mine B"] }
    ]
}
`);
            await win.waitForTimeout(1000);
            await contextMenu(win, tree, 'Shop.Worker', ['Set as Startup Project']);
            const written = () => { const text = readFileSync(launchJson, 'utf8'); return /Shop\.Worker/.test(text) ? text : ''; };
            check('Set as Startup Project writes the Startup configuration for Shop.Worker', await until(() => !!written()), readFileSync(launchJson, 'utf8'));
            const text = readFileSync(launchJson, 'utf8');
            check('the user\'s configurations Mine A and Mine B stay (with the comment)', /"name": "Mine A"/.test(text) && /"name": "Mine B"/.test(text) && /\/\/ mine/.test(text), text);
            check('the user\'s compound is replaced (no compound lists Mine A and Mine B any more)', !/"configurations": \["Mine A", "Mine B"\]/.test(text), text);
        });

        await part('(1) a launch.json with a missing comma', async () => {
            const broken = '{\n    "version": "0.2.0"\n    "configurations": []\n}\n';
            writeFileSync(launchJson, broken);
            const tasks = readFileSync(tasksJson, 'utf8');
            await win.waitForTimeout(1000);
            await clearToasts(win);
            await contextMenu(win, tree, 'Shop.Web', ['Set as Startup Project']);
            // Shop.Web has two launch profiles: the pick comes first
            const pick = win.locator('.quick-input-widget');
            if (await pick.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)) await win.keyboard.press('Enter');
            const warning = await waitForToast(win, /launch\.json has syntax errors and was not updated/, 20);
            check('Set as Startup Project warns about the syntax errors', !!warning, JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
            await win.waitForTimeout(2000); // deliberate: launch.json must NOT change, nothing to wait for
            check('launch.json is byte-identical', readFileSync(launchJson, 'utf8') === broken, readFileSync(launchJson, 'utf8'));
            check('tasks.json is byte-identical', readFileSync(tasksJson, 'utf8') === tasks, readFileSync(tasksJson, 'utf8'));
            await clearToasts(win);
        });

        await part('(3) publish profile names with ; and ,', async () => {
            await contextMenu(win, tree, 'Shop.Worker', ['Publish...']);
            const panel = await findFrame(win, /Publish Shop\.Worker/, 40);
            check('Publish... opens the tab', !!panel);
            const location = panel.locator('#new-location');
            if (!(await location.inputValue()).trim()) await location.fill('bin/Release/publish/');
            await panel.getByRole('button', { name: 'Finish' }).click();
            const profiles = join(ws.folder, 'src/Shop.Worker/Properties/PublishProfiles');
            check('Finish writes FolderProfile.pubxml', await until(() => existsSync(join(profiles, 'FolderProfile.pubxml'))));
            for (const name of ['a;b', 'a,b']) {
                await panel.getByText('Rename', { exact: true }).click();
                await answerInput(win, name);
                const message = (await win.locator('.quick-input-widget .quick-input-message').innerText().catch(() => '')).trim();
                check(`Rename to "${name}": refused, the input says why`, /can't contain .*; ,/.test(message), message);
                await win.keyboard.press('Escape');
                await win.waitForTimeout(500); // deliberate: the profile must NOT be renamed, nothing to wait for
                check(`and the profile keeps its name (${name})`, JSON.stringify(readdirSync(profiles)) === JSON.stringify(['FolderProfile.pubxml']), JSON.stringify(readdirSync(profiles)));
            }
            await closeActiveEditor(win);
            await win.waitForTimeout(800);
        });

        await part('(4) Manage User Secrets', async () => {
            const web = join(ws.folder, 'src/Shop.Web/Shop.Web.csproj');
            const before = readFileSync(web, 'utf8');
            // Shop.Web's evaluation fails: the SDK this pins is not installed
            const globalJson = join(ws.folder, 'src/Shop.Web/global.json');
            writeFileSync(globalJson, JSON.stringify({ sdk: { version: '99.0.100', rollForward: 'disable' } }));
            await clearToasts(win);
            await contextMenu(win, tree, 'Shop.Web', ['Manage User Secrets']);
            const error = await waitForToast(win, /Could not read the UserSecretsId of the project/, 90);
            check('MSBuild fails (global.json pins a missing SDK): an error', !!error, JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
            check('and no UserSecretsId is written', readFileSync(web, 'utf8') === before);
            rmSync(globalJson);
            await clearToasts(win);

            const worker = join(ws.folder, 'src/Shop.Worker/Shop.Worker.csproj');
            writeFileSync(worker, readFileSync(worker, 'utf8').replace(/<UserSecretsId>[^<]*<\/UserSecretsId>/, '<UserSecretsId>../x</UserSecretsId>'));
            await win.waitForTimeout(1000);
            await contextMenu(win, tree, 'Shop.Worker', ['Manage User Secrets']);
            const refused = await waitForToast(win, /The UserSecretsId "\.\.\/x" is not a valid folder name/, 30);
            check('an id ../x is refused', !!refused, JSON.stringify(await win.locator('.notification-toast').allInnerTexts()));
            check('no secrets.json outside the secrets folder', !existsSync(join(home, '.microsoft', 'x')) && !existsSync(join(home, '.microsoft', 'usersecrets', '..', 'x')));
            await clearToasts(win);
        });

        await part('(5) refreshes while a build runs', async () => {
            await expandPath(win, tree, ['Shop.Core', 'Orders']);
            await settle(win, tree);
            const orders = join(ws.folder, 'src/Shop.Core/Orders');
            await contextMenu(win, tree, 'Shop.Core', ['Build']);
            for (let i = 1; i <= 10; i++) {
                writeFileSync(join(orders, `Note${i}.cs`), `namespace Shop.Core.Orders;\n\ninternal static class Note${i} { }\n`);
                if (i === 4 || i === 8) rmSync(join(orders, `Note${i - 2}.cs`));
                await win.waitForTimeout(250);
            }
            await until(() => existsSync(join(ws.folder, 'src/Shop.Core/bin')), 120);
            await win.waitForTimeout(3000);
            await settle(win, tree, 3000, 60000);
            const disk = readdirSync(orders).sort();
            const shown = [];
            for (const name of disk) if (await rowInfo(tree, name)) shown.push(name);
            const extra = [2, 6].filter(n => !existsSync(join(orders, `Note${n}.cs`)));
            const ghosts = [];
            for (const n of extra) if (await rowInfo(tree, `Note${n}.cs`)) ghosts.push(`Note${n}.cs`);
            check('after the build the tree shows every file of Orders on disk', shown.length === disk.length, JSON.stringify({ disk, shown }));
            check('and none of the deleted ones', ghosts.length === 0, JSON.stringify(ghosts));
        });

        await part('(6) the NuGet manager under R&D, C++Interop and 100%', async () => {
            await expandPath(win, tree, ['odd']);
            await settle(win, tree);
            for (const project of ['Amp', 'Plus', 'Pct']) {
                await runCommand(win, 'View: Close All Editors');
                await expect(win.locator('.editor-group-container .tab')).toHaveCount(0);
                await contextMenu(win, tree, project, ['Manage NuGet Packages...']);
                const manager = await findFrame(win, /Browse\s+Installed\s+Updates/, 60);
                check(`the NuGet manager opens for ${project}`, !!manager);
                if (!manager) continue;
                await manager.getByRole('tab', { name: 'Installed', exact: true }).click();
                const loaded = await until(async () => /Top-level packages \(\d+\)|No packages/i.test(await manager.locator('body').innerText({ timeout: 1000 })), 60);
                check(`and lists ${project}'s installed packages (none)`, loaded, (await manager.locator('body').innerText()).slice(0, 300));
                const tabs = (await win.locator('.tabs-container .tab .label-name').allTextContents()).join(' | ');
                check(`its tab names ${project}`, tabs.includes(project), tabs);
            }
        });
    } finally { await app.close(); }
}

// --- (2) a test project with thousands of build warnings, and the extension host's memory over 20 refreshes ---
{
    const noise = ['namespace Shop.Core.XUnit2Tests;', '', 'internal static class Noise', '{', ...Array.from({ length: 3000 }, (_, i) => `#warning noise ${i}`), '}', ''].join('\n');
    const ws = prepareWorkspace({}, { 'tests/Shop.Core.XUnit2Tests/Noise.cs': noise });
    const { app, win } = await launch(ws, { args: ['--password-store=basic'] });
    try {
        await openSolutionExplorer(win);
        await win.locator('.activitybar [role=tab]:has(a[aria-label="Testing"])').click();
        const rows = win.locator('.pane-body .monaco-list-row');
        const texts = () => rows.allInnerTexts();
        const refresh = async () => {
            await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
            // Discovery ended: no "not built yet", the XUnit2 project listed
            for (let i = 0; i < 180; i++) {
                const now = await texts();
                if (now.some(t => t.includes('Shop.Core.XUnit2Tests')) && !now.some(t => /not built yet|building|discovering/i.test(t))) return true;
                await win.waitForTimeout(1000);
            }
            return false;
        };
        await part('(2) thousands of build warnings', async () => {
            for (let i = 0; i < 40 && (await texts()).length < 3; i++) await win.waitForTimeout(500);
            check('the refresh builds the project with 3000 warnings and discovers its tests', await refresh(), JSON.stringify(await texts()));
            await runCommand(win, 'Test: Run All Tests');
            await rows.first().click();
            const read = () => rows.evaluateAll(l => l.map(e => ({ text: e.innerText.replace(/\s+/g, ' '), state: [...e.querySelectorAll('.codicon')].map(c => c.className).join(' ').match(/testing-(passed|failed|error|queued|running|unset)-icon/)?.[1] ?? '' })));
            let states = [];
            for (let i = 0; i < 240; i++) {
                states = await read();
                const project = states.find(r => r.text.startsWith('Shop.Core.XUnit2Tests'));
                if (project && ['passed', 'failed', 'error'].includes(project.state) && !states.some(r => r.state === 'queued' || r.state === 'running')) break;
                await win.waitForTimeout(1000); // deliberate: the pause of this polling loop (until the run ends, up to 240 s)
            }
            const project = states.find(r => r.text.startsWith('Shop.Core.XUnit2Tests'));
            // The sample's FailsOnPurpose fails on purpose: failed means the tests ran (an unbuilt project would be an error)
            check('Run All Tests runs its tests (the project is passed or failed, not errored)', !!project && ['passed', 'failed'].includes(project.state), JSON.stringify(states));
        });

        await part('(2) memory after 20 refreshes', async () => {
            // The extension host: the Node service process of VS Code that holds the extension logs (window1/exthost/...) open
            const pid = app.process().pid;
            const descendants = root => {
                const all = readdirSync('/proc').filter(p => /^\d+$/.test(p)).map(p => { try { return { pid: Number(p), ppid: Number(readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' ')[1]) }; } catch { return undefined; } }).filter(Boolean);
                const out = [];
                const walk = parent => { for (const p of all.filter(x => x.ppid === parent)) { out.push(p.pid); walk(p.pid); } };
                walk(root);
                return out;
            };
            if (process.platform !== 'linux') { console.log('SKIP  memory: reads /proc (Linux only)'); return; }
            const holdsExthostLog = p => { try { return readdirSync(`/proc/${p}/fd`).some(fd => { try { return /[\\/]exthost[\\/]/.test(readlinkSync(`/proc/${p}/fd/${fd}`)); } catch { return false; } }); } catch { return false; } };
            const host = descendants(pid).find(p => { try { return /node\.mojom\.NodeService/.test(readFileSync(`/proc/${p}/cmdline`, 'utf8')) && holdsExthostLog(p); } catch { return false; } });
            if (!host) for (const p of descendants(pid)) { try { console.log(`  ${p}: ${readFileSync(`/proc/${p}/cmdline`, 'utf8').replace(/\0/g, ' ').slice(0, 160)} | fds: ${readdirSync(`/proc/${p}/fd`).map(fd => { try { return readlinkSync(`/proc/${p}/fd/${fd}`); } catch { return ''; } }).filter(l => l.startsWith('/')).join(' ').slice(0, 300)}`); } catch { /* gone */ } }
            check('the extension host process is found', !!host);
            if (!host) return;
            const rss = () => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${host}/status`, 'utf8'))?.[1] ?? 0) / 1024;
            await refresh();
            const start = rss();
            for (let i = 0; i < 20; i++) await refresh();
            await win.waitForTimeout(5000); // deliberate: lets the memory of the refreshes settle before it is measured; no state to wait for
            const end = rss();
            console.log(`note: extension host RSS ${start.toFixed(0)} MB -> ${end.toFixed(0)} MB after 20 refreshes`);
            check('the extension host grows by less than 150 MB over 20 refreshes', end - start < 150, `${start.toFixed(0)} -> ${end.toFixed(0)} MB`);
            check('the Testing view still lists the projects', (await texts()).some(t => t.includes('Shop.Core.XUnit2Tests')));
        });
    } finally { await app.close(); }
}

// --- (7) Create New Project with an option the template refuses: ASP.NET Core Empty's --localhost-tld, which the 10.0 SDK's template has and
// the 8.0 SDK's does not (a global.json pinning the 8.0 SDK written after the wizard read the 10.0 SDK's templates) ---
await part('(7) a failed New Project cleans up', async () => {
    if (!sdk8) { console.log('SKIP  (7): no 8.0 SDK installed to pin'); return; }
    const ws = prepareWorkspace({});
    const { app, win } = await launch(ws);
    try {
        await openSolutionExplorer(win);
        const until = async (fn, seconds = 20) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
        await runCommand(win, '.NET: Create New Project...');
        const wiz = await findFrame(win, /Create a New Project/, 60);
        check('the wizard opens', !!wiz);
        await win.waitForTimeout(3000);
        await wiz.getByPlaceholder('Search templates').fill('ASP.NET Core Empty');
        await win.waitForTimeout(800);
        await wiz.locator('[role=listbox] [role=option]').filter({ hasText: /ASP\.NET Core Empty/ }).first().click();
        await wiz.getByRole('button', { name: 'Next' }).click();
        await wiz.getByLabel('Project name', { exact: true }).waitFor({ timeout: 20000 });
        await win.waitForTimeout(2000);
        await wiz.getByLabel('Project name', { exact: true }).fill('Tld');
        const tld = wiz.locator('input[type=checkbox][id*="localhost" i]').first();
        await verify('the 10.0 SDK\'s template offers --localhost-tld', async () => { await expect(tld).toHaveCount(1); });
        await tld.check();
        const before = readdirSync(ws.folder).sort().join(',');
        // Now dotnet new runs under the 8.0 SDK, whose web template has no --localhost-tld
        writeFileSync(join(ws.folder, 'global.json'), JSON.stringify({ sdk: { version: sdk8, rollForward: 'disable' } }));
        const body = async () => (await wiz.locator('body').innerText()).replace(/\s+/g, ' ');
        await wiz.getByRole('button', { name: 'Create', exact: true }).click();
        check('Create fails at the project (the solution was made first) with the error in the wizard', await until(async () => /Creating Tld failed/.test(await body()), 120), (await body()).slice(-600));
        const after = readdirSync(ws.folder).filter(f => f !== 'global.json').sort().join(',');
        check('the solution folder is removed (nothing new in the folder)', after === before, `${before} -> ${after}`);
        rmSync(join(ws.folder, 'global.json'));
        await wiz.getByRole('button', { name: 'Create', exact: true }).click();
        const created = join(ws.folder, 'Tld', 'Tld', 'Tld.csproj');
        check('without the global.json Create works again', await until(() => existsSync(created), 120), existsSync(join(ws.folder, 'Tld')) ? readdirSync(join(ws.folder, 'Tld')).join(', ') : 'no folder');
    } finally { await app.close(); }
});
