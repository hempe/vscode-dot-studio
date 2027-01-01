// Chapter 11, part b (P12): the review fixes of check-review-fixes-webviews.mjs and check-review-fixes-batch8.mjs, moved in nearly as they
// were (ctx.record), on chapter 11's Contoso (HOME of its own, the C# extension). The old checks started a Contoso copy of their own for
// each group; here each group is a detour step that writes what it needs (launch.json variants, a global.json, the projects under R&D,
// C++Interop and 100%, a nuget.config, a broken Contoso.slnx, 3000 #warning lines) and the reset puts the workspace back, so the chapter
// ends as 11-ui-sweep.mjs left it. Folders a step makes that hold build outputs (git clean leaves ignored bin/obj) are removed by the step.
// - webviews (2) Alt alone in the Solution Explorer (11.100), (5) one dotnet new per Create (11.101, Linux: the starts are read from /proc),
//   (3) NuGet Browse keys/README/install (11.102) and an unreachable feed (11.103), (4) a solution that fails to load (11.104: the old
//   check started VS Code on a broken .slnx; here it is broken while open, and the extension reloads it);
// - batch8 (1) launch.json (11.105), (3) publish profile names (11.106), (4) Manage User Secrets (11.107), (5) refreshes while a build
//   runs (11.108), (6) the NuGet manager under odd folder names (11.109), (2) 3000 build warnings (11.110) and the extension host's memory
//   (11.111, Linux: /proc), (7) a failed New Project cleans up (11.112, needs the 8.0 SDK to pin).
import { existsSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { debugOutput, fresh, homeEnv, json, recorded, tfm } from '../steps-lib.mjs';

/** cpm-lib.mjs (the NuGet manager's search, rows, projects), loaded when a step runs */
const C = () => import('../../cpm-lib.mjs');

/** expect.mjs's checkEventually, recorded: polls probe() until ok(value), at most `timeout` ms; { ok, value } */
async function eventually(ctx, slug, probe, ok = Boolean, { timeout = 5000, detail = value => JSON.stringify(value) ?? String(value) } = {}) {
    let value;
    let thrown;
    let passed = false;
    const end = Date.now() + timeout;
    for (;;) {
        try { value = await probe(); thrown = undefined; if (await ok(value)) { passed = true; break; } } catch (error) { thrown = error; }
        if (Date.now() >= end) break;
        await ctx.win.waitForTimeout(100); // deliberate: the pause of this polling loop
    }
    ctx.record(slug, passed, passed ? '' : `${thrown ? `threw ${String(thrown?.message ?? thrown).split('\n')[0]}` : detail(value)} (not so within ${timeout / 1000} s)`);
    return { ok: passed, value };
}

const write = (ctx, path, text) => { mkdirSync(dirname(ctx.at(path)), { recursive: true }); writeFileSync(ctx.at(path), text); };
const remove = (ctx, path) => rmSync(ctx.at(path), { recursive: true, force: true });
/**
 * remove, again until it goes (at most `seconds`): on Windows a folder whose project the C# server or an MSBuild node had open is busy a
 * while after (EBUSY, EPERM, ENOTEMPTY); the last error is thrown when it is still there
 */
async function removeWhenFree(ctx, path, seconds = 60) {
    let last;
    const gone = await ctx.waitFor(() => {
        try {
            remove(ctx, path);
            return true;
        } catch (error) {
            last = error;
            return false;
        }
    }, seconds);
    if (!gone) throw last;
}
const toastTexts = ctx => ctx.win.locator('.notification-toast').allInnerTexts();

const libProject = () => `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>${tfm()}</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n`;

/** Linux: the `dotnet ... new ...` processes started while `fn` runs whose arguments name `name` (their pids), read from /proc every 50 ms */
async function dotnetNewStarts(name, fn) {
    const seen = new Set();
    const look = () => {
        for (const pid of readdirSync('/proc').filter(p => /^\d+$/.test(p))) {
            if (seen.has(pid)) continue;
            let args;
            try { args = readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0'); } catch { continue; }
            if (/dotnet/.test(args[0] ?? '') && args.includes('new') && args.some(a => a.includes(name))) seen.add(pid);
        }
    };
    const timer = setInterval(look, 50);
    try { await fn(); } finally { clearInterval(timer); look(); }
    return [...seen];
}

/** Developer: Reload Window, until the workbench is back (the same window: Playwright's page stays) */
async function reloadWindow(ctx) {
    const { win, L } = ctx;
    await L.runCommand(win, 'Developer: Reload Window');
    // the old workbench goes away first; then the new one shows its activity bar
    await ctx.waitFor(async () => await win.locator('.monaco-workbench .part.activitybar').count().catch(() => 0) > 0
        && await win.evaluate(() => performance.now() < 120000).catch(() => false), 90, 500);
}

export default {
    id: 11, title: 'The UI sweep', from: 'checkpoint-2',
    steps: [
        {
            id: '11.100', title: 'Alt alone in the Solution Explorer does not open the menu bar; Alt in the workbench does', budget: 90, detour: true,
            only: ['linux', 'windows'],
            tour: { do: 'Press **Alt** in the empty editor area, then Escape; click a row of the Solution Explorer and press **Alt**.', expect: 'The first Alt focuses the menu bar; in the Solution Explorer Alt does nothing and the focus stays in the tree.', doc: 'docs/keyboard-shortcuts.md' },
            run: async ctx => {
                const { win } = ctx;
                const tree = await ctx.tree();
                await fresh(ctx);
                const inMenuBar = () => win.evaluate(() => !!document.activeElement?.closest('.menubar') || !!document.querySelector('.menubar .menubar-menu-button.open'));
                if (await win.locator('.part.titlebar .menubar').count() === 0) ctx.note('no menu bar in the title bar (window.titleBarStyle is not custom?)');
                await win.locator('.part.editor').click();
                await win.keyboard.press('Alt');
                await eventually(ctx, 'alt-in-workbench-focuses-menu-bar', inMenuBar);
                await win.keyboard.press('Escape');
                await win.waitForTimeout(300);
                await tree.locator('[data-vscode-context]').first().click();
                await win.waitForTimeout(300);
                await win.keyboard.press('Alt');
                await win.waitForTimeout(800); // deliberate: the menu bar must NOT open, nothing to wait for (the control above opens within this)
                ctx.record('alt-in-tree-no-menu-bar', !await inMenuBar());
                ctx.record('focus-stays-in-tree', await win.evaluate(() => document.activeElement?.tagName === 'IFRAME'), await win.evaluate(() => document.activeElement?.className));
                await win.keyboard.press('Escape');
            },
            expect: recorded(['alt-in-workbench-focuses-menu-bar', 'alt-in-tree-no-menu-bar', 'focus-stays-in-tree']),
        },
        {
            id: '11.101', title: 'New Project wizard: Enter twice, and Enter plus Create, run one dotnet new each', budget: 600, detour: true,
            // the starts are read from /proc (the old check put a logging `dotnet` script first on PATH, Linux only too)
            only: ['linux'],
            tour: { do: 'Right-click **Contoso** > Add > New Project...; Class Library, Next, a name, then Enter twice. Again with Enter and Create at once.', expect: 'Each time one project is created by one `dotnet new`.', doc: 'docs/templates.md' },
            run: async ctx => {
                const { win, L } = ctx;
                let tree = await ctx.tree();
                await fresh(ctx);
                const created = name => existsSync(ctx.at(`${name}/${name}.csproj`)) || existsSync(ctx.at(`src/${name}/${name}.csproj`));
                const wizard = async name => {
                    await L.contextMenu(win, tree, 'Contoso', ['Add', 'New Project...']);
                    const wiz = await L.findFrame(win, /Add New Project/, 60);
                    if (!wiz) throw new Error('the Add New Project wizard did not open');
                    await win.waitForTimeout(1000);
                    await wiz.getByPlaceholder('Search templates').fill('Class Library');
                    await win.waitForTimeout(800);
                    await wiz.locator('[role=listbox] [role=option]').filter({ hasText: /^Class Library/ }).first().click();
                    await wiz.getByRole('button', { name: 'Next' }).click();
                    await wiz.locator('#name').waitFor({ timeout: 20000 });
                    await wiz.locator('#name').fill(name);
                    await wiz.locator('#name').focus();
                    return wiz;
                };
                try {
                    await wizard('LibEnter');
                    const enter = await dotnetNewStarts('LibEnter', async () => {
                        await win.keyboard.press('Enter');
                        await win.keyboard.press('Enter');
                        ctx.record('enter-twice-creates', await ctx.waitFor(() => created('LibEnter'), 120));
                        await win.waitForTimeout(3000); // deliberate: a second dotnet new must NOT start, nothing to wait for
                    });
                    ctx.record('enter-twice-one-dotnet-new', enter.length === 1, json(enter));
                    tree = await ctx.tree();
                    const wiz = await wizard('LibCreate');
                    const both = await dotnetNewStarts('LibCreate', async () => {
                        // Enter in the name box and a click on Create in the same moment (in the page: Playwright's click came after the wizard closed)
                        await wiz.evaluate(() => {
                            document.querySelector('#name').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
                            [...document.querySelectorAll('button')].find(button => button.textContent.trim() === 'Create').click();
                        });
                        ctx.record('enter-plus-create-creates', await ctx.waitFor(() => created('LibCreate'), 120));
                        await win.waitForTimeout(3000); // deliberate: a second dotnet new must NOT start, nothing to wait for
                    });
                    ctx.record('enter-plus-create-one-dotnet-new', both.length === 1, json(both));
                } finally {
                    await fresh(ctx).catch(() => {});
                    // a project just made by dotnet new and loaded by the C# server is busy a while on Windows (EBUSY)
                    for (const name of ['LibEnter', 'LibCreate']) { await removeWhenFree(ctx, name); await removeWhenFree(ctx, `src/${name}`); }
                }
            },
            expect: recorded(['enter-twice-creates', 'enter-twice-one-dotnet-new', 'enter-plus-create-creates', 'enter-plus-create-one-dotnet-new']),
        },
        {
            id: '11.102', title: 'NuGet Browse: Down/Up move the selection with the details, the README follows the last of five fast clicks, Install keeps the list', budget: 600, detour: true,
            tour: { do: 'Open the NuGet manager for the solution; search Serilog.Sinks; Down and Up; README; click five rows fast; install the first in Shop.Core.', expect: 'The details follow the selected row; the README is the last clicked package\'s and stays; after the install Browse lists the same results.', doc: 'docs/nuget.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const { search, tickProject, text } = await C();
                await ctx.tree();
                await fresh(ctx);
                const manager = await L.openNuGetManager(win);
                if (!manager) throw new Error('the NuGet manager did not open');
                await search(win, manager, 'Serilog.Sinks');
                const rows = manager.locator('[role="option"]');
                await ctx.waitFor(async () => await rows.count() >= 6, 60);
                // the package ids of the list (a row says "<id>by <authors><description>v<version>", an installed one its installed version too)
                const ids = async () => (await rows.allInnerTexts()).map(row => /^(.*?)\s*by /s.exec(row.trim())?.[1] ?? row.trim());
                const header = () => manager.locator('h2').first().innerText({ timeout: 2000 }).catch(() => '');
                ctx.note(`Browse lists: ${json((await ids()).slice(0, 6))}`);

                // Down/Up: the selected row moves and the details follow it
                await rows.nth(0).click();
                await ctx.waitFor(async () => (await header()).length > 0, 20);
                const first = (await header()).trim();
                await win.keyboard.press('ArrowDown');
                await eventually(ctx, 'down-selects-next-row', () => rows.nth(1).getAttribute('aria-selected', { timeout: 1000 }), selectedNow => selectedNow === 'true',
                    { detail: () => 'the selected row is another one' });
                await eventually(ctx, 'details-show-its-package', async () => ({ second: (await header()).trim(), row: await rows.nth(1).innerText({ timeout: 1000 }) }),
                    ({ second, row }) => second !== first && row.includes(second), { detail: ({ second }) => `${first} -> ${second}` });
                await win.keyboard.press('ArrowUp');
                await eventually(ctx, 'up-selects-row-before',
                    async () => ({ selectedNow: await rows.nth(0).getAttribute('aria-selected', { timeout: 1000 }), shown: (await header()).trim() }),
                    ({ selectedNow, shown }) => selectedNow === 'true' && shown === first);

                // README: five packages clicked fast, the README tab shows the last one's
                await manager.getByRole('button', { name: 'README', exact: true }).click();
                const clicked = [];
                for (let i = 1; i <= 5; i++) { await rows.nth(i).click(); clicked.push((await header()).trim()); }
                const last = (await header()).trim();
                const version = [...(await rows.nth(5).innerText()).matchAll(/\bv(\d+\.\d+\.\d+(?:\.\d+)?(?:-[\w.]+)?)/g)].at(-1)?.[1];
                const readme = async (id, v) => {
                    const res = await fetch(`https://api.nuget.org/v3-flatcontainer/${id.toLowerCase()}/${v}/readme`).catch(() => undefined);
                    return res?.ok ? res.text() : undefined;
                };
                // A line of the README that is plain text (no picture, link, badge or HTML)
                const lineOf = markdown => markdown?.split('\n').map(line => line.replace(/^[#>*\-\s`]+/, '').replace(/[*_`]/g, '').trim())
                    .find(line => line.length > 15 && !/[<[\]()!|]/.test(line));
                const expected = lineOf(await readme(last, version));
                const showsExpected = shown => !!expected && shown.includes(expected.replace(/\s+/g, ' '));
                const readmeText = async () => (await text(manager)).replace(/\s+/g, ' ');
                ctx.note(`README of ${last} ${version}: "${expected}"`);
                ctx.record('five-fast-clicks-details-last', clicked.at(-1) === last && (await rows.nth(5).innerText()).includes(last), json(clicked));
                await eventually(ctx, 'readme-of-last-clicked', readmeText, showsExpected,
                    { timeout: 20000, detail: shown => `${last}: ${expected} | ${shown.slice(0, 400)}` });
                await win.waitForTimeout(2000); // deliberate: a late answer for an earlier click must NOT replace it, nothing to wait for
                const shown = await readmeText();
                ctx.record('readme-stays', showsExpected(shown), `${last}: ${expected} | ${shown.slice(0, 400)}`);

                // Install from Browse: the result list stays
                await rows.nth(0).click();
                // the details tab back from README: the button is "Package Details" (a click on "Details" found no button and ran its 30 s,
                // 2026-12-30)
                await manager.getByRole('button', { name: 'Package Details', exact: true }).click();
                const before = await ids();
                const id = (await header()).trim();
                await tickProject(manager, 'Shop.Core');
                await manager.getByRole('button', { name: 'Install', exact: true }).click();
                const csproj = ctx.at('src/Shop.Core/Shop.Core.csproj');
                ctx.record('install-adds-to-shop-core', await ctx.waitFor(() => readFileSync(csproj, 'utf8').includes(`Include="${id}"`), 180), `${id}: ${readFileSync(csproj, 'utf8')}`);
                await eventually(ctx, 'browse-keeps-results',
                    async () => ({ after: await ids(), browse: await manager.getByRole('tab', { name: 'Browse', exact: true }).getAttribute('aria-selected', { timeout: 1000 }) }),
                    ({ after, browse }) => JSON.stringify(after) === JSON.stringify(before) && browse === 'true',
                    { timeout: 10000, detail: ({ after }) => json({ before: before.slice(0, 6), after: after.slice(0, 6) }) });
                await win.locator('.tab.active .tab-actions .action-label').first().click().catch(() => {});
            },
            expect: recorded(['down-selects-next-row', 'details-show-its-package', 'up-selects-row-before', 'five-fast-clicks-details-last',
                'readme-of-last-clicked', 'readme-stays', 'install-adds-to-shop-core', 'browse-keeps-results']),
        },
        {
            id: '11.103', title: 'NuGet Browse on an unreachable feed: "Search failed: ..." above the tabs, the loading bar stops, Dismiss closes it', budget: 300, detour: true,
            tour: { do: 'Write a nuget.config with a source on 127.0.0.1:9; open the NuGet manager, Browse, pick that source and search Serilog.', expect: '"Search failed: ..." above the tabs, no loading bar; Dismiss closes the message.', doc: 'docs/nuget.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const { text } = await C();
                await ctx.tree();
                await fresh(ctx);
                // A source nobody answers on (the solution's nuget.config); the manager opened after it reads it
                write(ctx, 'nuget.config', '<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <add key="Unreachable" value="http://127.0.0.1:9/v3/index.json" />\n  </packageSources>\n</configuration>\n');
                const manager = await L.openNuGetManager(win);
                if (!manager) throw new Error('the NuGet manager did not open');
                await manager.getByRole('tab', { name: 'Browse', exact: true }).click();
                const source = manager.getByRole('combobox', { name: 'Package source', exact: true });
                await ctx.waitFor(async () => await source.isEnabled({ timeout: 1000 }), 60);
                await source.click();
                await manager.getByRole('option', { name: 'Unreachable', exact: true }).click();
                // A source picked with an empty search box lists nothing yet: a search on it
                const box = manager.getByPlaceholder('Search for packages...');
                await box.fill('Serilog');
                await box.press('Enter');
                // Since 1.9 the note naming a feed that could not be read is an alert too: this one is the search's
                const alert = manager.getByRole('alert').filter({ hasText: /Search failed: / });
                ctx.record('search-failed-shows', await ctx.waitFor(async () => /Search failed: /.test(await alert.innerText({ timeout: 1000 }).catch(() => '')), 90), (await text(manager)).slice(0, 300));
                const shown = await alert.boundingBox({ timeout: 5000 }).catch(() => null);
                const tabs = await manager.getByRole('tab', { name: 'Browse', exact: true }).boundingBox();
                ctx.record('above-the-tabs', !!shown && !!tabs && shown.y < tabs.y, json({ shown, tabs }));
                const loading = () => manager.locator('[style*="loading-progress"]').count();
                ctx.record('loading-bar-stops', await ctx.waitFor(async () => await loading() === 0, 30), String(await loading()));
                await alert.getByRole('button', { name: 'Dismiss', exact: true }).click();
                ctx.record('dismiss-closes', await ctx.waitFor(async () => await alert.count() === 0, 10));
                await win.locator('.tab.active .tab-actions .action-label').first().click().catch(() => {});
            },
            expect: recorded(['search-failed-shows', 'above-the-tabs', 'loading-bar-stops', 'dismiss-closes']),
        },
        {
            id: '11.105', title: 'Set as Startup Project replaces the user\'s Startup compound and keeps their configurations; a launch.json with a missing comma is left alone with a warning', budget: 180, detour: true,
            tour: { do: 'Write a launch.json with configurations Mine A, Mine B and a compound Startup; Set as Startup Project on Shop.Worker. Then a launch.json with a missing comma; Set as Startup Project on Shop.Web.', expect: 'Startup runs Shop.Worker, Mine A and B and the comment stay; with the missing comma a warning, launch.json and tasks.json unchanged.', doc: 'docs/run-and-debug.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await fresh(ctx);
                await L.expandPath(win, tree, ['Contoso', 'src']);
                await L.settle(win, tree);
                const launchJson = ctx.at('.vscode/launch.json');
                const tasksJson = ctx.at('.vscode/tasks.json');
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
                await L.contextMenu(win, tree, 'Shop.Worker', ['Set as Startup Project']);
                const written = () => { const text = readFileSync(launchJson, 'utf8'); return /Shop\.Worker/.test(text) ? text : ''; };
                ctx.record('startup-writes-shop-worker', await ctx.waitFor(() => !!written(), 20), readFileSync(launchJson, 'utf8'));
                let text = readFileSync(launchJson, 'utf8');
                ctx.record('user-configurations-stay', /"name": "Mine A"/.test(text) && /"name": "Mine B"/.test(text) && /\/\/ mine/.test(text), text);
                ctx.record('user-compound-replaced', !/"configurations": \["Mine A", "Mine B"\]/.test(text), text);

                const broken = '{\n    "version": "0.2.0"\n    "configurations": []\n}\n';
                writeFileSync(launchJson, broken);
                const tasks = existsSync(tasksJson) ? readFileSync(tasksJson, 'utf8') : undefined;
                await win.waitForTimeout(1000);
                await L.clearToasts(win);
                await L.contextMenu(win, tree, 'Shop.Web', ['Set as Startup Project']);
                // Shop.Web has two launch profiles: the pick comes first
                const pick = win.locator('.quick-input-widget');
                if (await pick.waitFor({ state: 'visible', timeout: 5000 }).then(() => true, () => false)) await win.keyboard.press('Enter');
                const warning = await L.waitForToast(win, /launch\.json has syntax errors and was not updated/, 20);
                ctx.record('warns-syntax-errors', !!warning, json(await toastTexts(ctx)));
                await win.waitForTimeout(2000); // deliberate: launch.json must NOT change, nothing to wait for
                text = readFileSync(launchJson, 'utf8');
                ctx.record('launch-json-unchanged', text === broken, text);
                const tasksNow = existsSync(tasksJson) ? readFileSync(tasksJson, 'utf8') : undefined;
                ctx.record('tasks-json-unchanged', tasks !== undefined && tasksNow === tasks, String(tasksNow));
                await L.clearToasts(win);
            },
            expect: recorded(['startup-writes-shop-worker', 'user-configurations-stay', 'user-compound-replaced', 'warns-syntax-errors', 'launch-json-unchanged', 'tasks-json-unchanged']),
        },
        {
            id: '11.106', title: 'A publish profile cannot be renamed to a;b or a,b', budget: 180, detour: true,
            tour: { do: 'Right-click **Shop.Worker** > Publish..., Finish; Rename the profile to `a;b`, then to `a,b`.', expect: 'The input says the name can\'t contain ; or ,; FolderProfile.pubxml keeps its name.', doc: 'docs/publish.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await fresh(ctx);
                await L.expandPath(win, tree, ['Contoso', 'src']);
                await L.contextMenu(win, tree, 'Shop.Worker', ['Publish...']);
                const panel = await L.findFrame(win, /Publish Shop\.Worker/, 40);
                ctx.record('publish-opens', !!panel);
                if (!panel) return;
                const location = panel.locator('#new-location');
                if (!(await location.inputValue()).trim()) await location.fill('bin/Release/publish/');
                await panel.getByRole('button', { name: 'Finish' }).click();
                const profiles = ctx.at('src/Shop.Worker/Properties/PublishProfiles');
                ctx.record('finish-writes-pubxml', await ctx.waitFor(() => existsSync(join(profiles, 'FolderProfile.pubxml')), 20));
                for (const name of ['a;b', 'a,b']) {
                    await panel.getByText('Rename', { exact: true }).click();
                    await L.answerInput(win, name);
                    const message = (await win.locator('.quick-input-widget .quick-input-message').innerText().catch(() => '')).trim();
                    ctx.record('rename-refused-says-why', /can't contain .*; ,/.test(message), `${name}: ${message}`);
                    await win.keyboard.press('Escape');
                    await win.waitForTimeout(500); // deliberate: the profile must NOT be renamed, nothing to wait for
                    ctx.record('profile-keeps-name', JSON.stringify(readdirSync(profiles)) === JSON.stringify(['FolderProfile.pubxml']), `${name}: ${json(readdirSync(profiles))}`);
                }
                await fresh(ctx);
            },
            expect: recorded(['publish-opens', 'finish-writes-pubxml', 'rename-refused-says-why', 'profile-keeps-name']),
        },
        {
            id: '11.107', title: 'Manage User Secrets: an error when MSBuild fails (global.json pins a missing SDK), an id like ../x refused', budget: 240, detour: true,
            tour: { do: 'Write src/Shop.Web/global.json pinning SDK 99.0.100; Manage User Secrets on Shop.Web. Then set Shop.Worker\'s UserSecretsId to ../x and Manage User Secrets on it.', expect: 'An error, no UserSecretsId written; then "The UserSecretsId "../x" is not a valid folder name", no secrets.json outside the secrets folder.', doc: 'docs/project-properties.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await fresh(ctx);
                await L.expandPath(win, tree, ['Contoso', 'src']);
                const home = homeEnv(ctx).HOME;
                const web = ctx.at('src/Shop.Web/Shop.Web.csproj');
                const before = readFileSync(web, 'utf8');
                // Shop.Web's evaluation fails: the SDK this pins is not installed
                const globalJson = ctx.at('src/Shop.Web/global.json');
                writeFileSync(globalJson, JSON.stringify({ sdk: { version: '99.0.100', rollForward: 'disable' } }));
                await L.clearToasts(win);
                await L.contextMenu(win, tree, 'Shop.Web', ['Manage User Secrets']);
                const error = await L.waitForToast(win, /Could not read the UserSecretsId of the project/, 90);
                ctx.record('msbuild-fails-error', !!error, json(await toastTexts(ctx)));
                ctx.record('no-usersecretsid-written', readFileSync(web, 'utf8') === before);
                rmSync(globalJson);
                await L.clearToasts(win);

                const worker = ctx.at('src/Shop.Worker/Shop.Worker.csproj');
                writeFileSync(worker, readFileSync(worker, 'utf8').replace(/<UserSecretsId>[^<]*<\/UserSecretsId>/, '<UserSecretsId>../x</UserSecretsId>'));
                await win.waitForTimeout(1000);
                await L.contextMenu(win, tree, 'Shop.Worker', ['Manage User Secrets']);
                const refused = await L.waitForToast(win, /The UserSecretsId "\.\.\/x" is not a valid folder name/, 30);
                ctx.record('id-dotdot-refused', !!refused, json(await toastTexts(ctx)));
                ctx.record('no-secrets-outside', !existsSync(join(home, '.microsoft', 'x')) && !existsSync(join(home, '.microsoft', 'usersecrets', '..', 'x')));
                await L.clearToasts(win);
                await fresh(ctx);
            },
            expect: recorded(['msbuild-fails-error', 'no-usersecretsid-written', 'id-dotdot-refused', 'no-secrets-outside']),
        },
        {
            id: '11.108', title: 'Files written and deleted during a build: afterwards the tree shows the files on disk and none of the deleted', budget: 300, detour: true,
            tour: { do: 'Expand Shop.Core > Orders; write Note1.cs; Build Shop.Core and meanwhile write Note2.cs to Note10.cs, deleting Note2.cs and Note6.cs.', expect: 'After the build Orders shows exactly the files on disk.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await fresh(ctx);
                await L.expandPath(win, tree, ['Contoso', 'src', 'Shop.Core', 'Orders']);
                await L.settle(win, tree);
                const orders = ctx.at('src/Shop.Core/Orders');
                const dll = ctx.at(debugOutput('src/Shop.Core', 'Shop.Core'));
                const built = () => existsSync(dll) ? statSync(dll).mtimeMs : 0;
                const builtBefore = built();
                const note = i => writeFileSync(join(orders, `Note${i}.cs`), `namespace Shop.Core.Orders;\n\ninternal static class Note${i} { }\n`);
                // Note1.cs before Build: the chapter's Contoso is built already, and with no input changed the fast up-to-date check skips
                // the build (no build ran during the writes, and the wait for Shop.Core.dll below ran its 180 s each run, 2026-12-30)
                note(1);
                await L.contextMenu(win, tree, 'Shop.Core', ['Build']);
                for (let i = 2; i <= 10; i++) {
                    note(i);
                    if (i === 4 || i === 8) rmSync(join(orders, `Note${i - 2}.cs`));
                    await win.waitForTimeout(250);
                }
                // until this build wrote Shop.Core.dll again
                if (!await ctx.waitFor(() => built() > builtBefore, 180, 1000)) ctx.note('Shop.Core.dll was not written again within 180 s');
                await win.waitForTimeout(3000);
                await L.settle(win, tree, 3000, 60000);
                const disk = readdirSync(orders).sort();
                const shown = [];
                for (const name of disk) if (await L.rowInfo(tree, name)) shown.push(name);
                const ghosts = [];
                for (const n of [2, 6].filter(n => !existsSync(join(orders, `Note${n}.cs`)))) if (await L.rowInfo(tree, `Note${n}.cs`)) ghosts.push(`Note${n}.cs`);
                ctx.record('tree-shows-files-on-disk', shown.length === disk.length, json({ disk, shown }));
                ctx.record('none-of-the-deleted', ghosts.length === 0, json(ghosts));
            },
            expect: recorded(['tree-shows-files-on-disk', 'none-of-the-deleted']),
        },
        {
            id: '11.109', title: 'The NuGet manager opens for projects under folders named R&D, C++Interop and 100%', budget: 420, detour: true,
            tour: { do: 'Add the projects R&D/Amp, C++Interop/Plus and 100%/Pct in a solution folder odd; Manage NuGet Packages... on each.', expect: 'The manager opens for each, its Installed tab lists no packages, its tab names the project.', doc: 'docs/nuget.md' },
            run: async ctx => {
                const { win, L } = ctx;
                let tree = await ctx.tree();
                await fresh(ctx);
                for (const path of ['R&D/Amp/Amp.csproj', 'C++Interop/Plus/Plus.csproj', '100%/Pct/Pct.csproj']) write(ctx, path, libProject());
                const slnx = readFileSync(ctx.at('Contoso.slnx'), 'utf8');
                writeFileSync(ctx.at('Contoso.slnx'), slnx.replace('  <Folder Name="/tests/">',
                    '  <Folder Name="/odd/">\n    <Project Path="R&amp;D/Amp/Amp.csproj" />\n    <Project Path="C++Interop/Plus/Plus.csproj" />\n    <Project Path="100%/Pct/Pct.csproj" />\n  </Folder>\n  <Folder Name="/tests/">'));
                try {
                    tree = await ctx.tree();
                    await ctx.waitFor(async () => !!await L.rowInfo(tree, 'odd'), 60);
                    await L.expandPath(win, tree, ['Contoso', 'odd']);
                    await L.settle(win, tree);
                    for (const project of ['Amp', 'Plus', 'Pct']) {
                        await fresh(ctx);
                        await L.contextMenu(win, tree, project, ['Manage NuGet Packages...']);
                        const manager = await L.findFrame(win, /Browse\s+Installed\s+Updates/, 60);
                        ctx.record('manager-opens', !!manager, project);
                        if (!manager) continue;
                        await manager.getByRole('tab', { name: 'Installed', exact: true }).click();
                        const loaded = await ctx.waitFor(async () => /Top-level packages \(\d+\)|No packages/i.test(await manager.locator('body').innerText({ timeout: 1000 })), 60);
                        ctx.record('lists-installed-none', loaded, `${project}: ${(await manager.locator('body').innerText()).slice(0, 300)}`);
                        const tabs = (await win.locator('.tabs-container .tab .label-name').allTextContents()).join(' | ');
                        ctx.record('tab-names-project', tabs.includes(project), `${project}: ${tabs}`);
                    }
                } finally {
                    await fresh(ctx).catch(() => {});
                    for (const folder of ['R&D', 'C++Interop', '100%']) await removeWhenFree(ctx, folder);
                }
            },
            expect: recorded(['manager-opens', 'lists-installed-none', 'tab-names-project']),
        },
        {
            id: '11.110', title: 'A test project with 3000 build warnings: the Testing view builds it, discovers and runs its tests', budget: 720, detour: true,
            tour: { do: 'Add 3000 #warning lines to Shop.Core.XUnit2Tests; Refresh Tests in the Testing view; Run All Tests.', expect: 'The project is built and its tests listed; they run (passed or failed, the sample fails one on purpose).', doc: 'docs/tests.md' },
            run: async ctx => {
                const { win, L } = ctx;
                await ctx.tree();
                await fresh(ctx);
                const noise = ['namespace Shop.Core.XUnit2Tests;', '', 'internal static class Noise', '{', ...Array.from({ length: 3000 }, (_, i) => `#warning noise ${i}`), '}', ''].join('\n');
                write(ctx, 'tests/Shop.Core.XUnit2Tests/Noise.cs', noise);
                // the Testing view shown (a click on its tab while it is open would close the side bar: 11.111 after 11.110)
                await (await import('../../lib-testing.mjs')).testingView(win).show();
                const rows = win.locator('.pane-body .monaco-list-row');
                const texts = () => rows.allInnerTexts();
                const refresh = async () => {
                    await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
                    // Discovery ended: no "not built yet", the XUnit2 project listed
                    return ctx.waitFor(async () => { const now = await texts(); return now.some(t => t.includes('Shop.Core.XUnit2Tests')) && !now.some(t => /not built yet|building|discovering/i.test(t)); }, 180, 1000);
                };
                await ctx.waitFor(async () => (await texts()).length >= 3, 20);
                ctx.record('refresh-builds-warnings-project', await refresh(), json(await texts()));
                await L.runCommand(win, 'Test: Run All Tests');
                await rows.first().click();
                const read = () => rows.evaluateAll(l => l.map(e => ({ text: e.innerText.replace(/\s+/g, ' '), state: [...e.querySelectorAll('.codicon')].map(c => c.className).join(' ').match(/testing-(passed|failed|error|queued|running|unset)-icon/)?.[1] ?? '' })));
                let states = [];
                await ctx.waitFor(async () => {
                    states = await read();
                    const project = states.find(r => r.text.startsWith('Shop.Core.XUnit2Tests'));
                    return project && ['passed', 'failed', 'error'].includes(project.state) && !states.some(r => r.state === 'queued' || r.state === 'running');
                }, 240, 1000);
                const project = states.find(r => r.text.startsWith('Shop.Core.XUnit2Tests'));
                // The sample's FailsOnPurpose fails on purpose: failed means the tests ran (an unbuilt project would be an error)
                ctx.record('run-all-tests-runs', !!project && ['passed', 'failed'].includes(project.state), json(states));
            },
            expect: recorded(['refresh-builds-warnings-project', 'run-all-tests-runs']),
        },
        {
            id: '11.111', title: 'The extension host\'s memory grows by less than 150 MB over 20 refreshes of the Testing view (3000 build warnings)', budget: 1500, detour: true,
            // reads /proc, as the old check (it skipped elsewhere)
            only: ['linux'],
            tour: { do: 'With the 3000 #warning lines in Shop.Core.XUnit2Tests, Refresh Tests 21 times.', expect: 'The extension host\'s memory stays below 150 MB more than after the first refresh; the projects are still listed.', doc: 'docs/tests.md' },
            run: async ctx => {
                const { win } = ctx;
                await ctx.tree();
                await fresh(ctx);
                const noise = ['namespace Shop.Core.XUnit2Tests;', '', 'internal static class Noise', '{', ...Array.from({ length: 3000 }, (_, i) => `#warning noise ${i}`), '}', ''].join('\n');
                write(ctx, 'tests/Shop.Core.XUnit2Tests/Noise.cs', noise);
                // the Testing view shown (a click on its tab while it is open would close the side bar: 11.111 after 11.110)
                await (await import('../../lib-testing.mjs')).testingView(win).show();
                const rows = win.locator('.pane-body .monaco-list-row');
                const texts = () => rows.allInnerTexts();
                const refresh = async () => {
                    await win.getByRole('button', { name: /Refresh Tests/i }).first().click();
                    return ctx.waitFor(async () => { const now = await texts(); return now.some(t => t.includes('Shop.Core.XUnit2Tests')) && !now.some(t => /not built yet|building|discovering/i.test(t)); }, 180, 1000);
                };
                // The extension host: the Node service process of VS Code that holds the extension logs (window1/exthost/...) open
                const pid = ctx.app.process().pid;
                const descendants = root => {
                    const all = readdirSync('/proc').filter(p => /^\d+$/.test(p)).map(p => { try { return { pid: Number(p), ppid: Number(readFileSync(`/proc/${p}/stat`, 'utf8').split(') ')[1].split(' ')[1]) }; } catch { return undefined; } }).filter(Boolean);
                    const out = [];
                    const walk = parent => { for (const p of all.filter(x => x.ppid === parent)) { out.push(p.pid); walk(p.pid); } };
                    walk(root);
                    return out;
                };
                const holdsExthostLog = p => { try { return readdirSync(`/proc/${p}/fd`).some(fd => { try { return /[\\/]exthost[\\/]/.test(readlinkSync(`/proc/${p}/fd/${fd}`)); } catch { return false; } }); } catch { return false; } };
                const host = descendants(pid).find(p => { try { return /node\.mojom\.NodeService/.test(readFileSync(`/proc/${p}/cmdline`, 'utf8')) && holdsExthostLog(p); } catch { return false; } });
                ctx.record('exthost-found', !!host);
                if (!host) return;
                const rss = () => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${host}/status`, 'utf8'))?.[1] ?? 0) / 1024;
                await refresh();
                const start = rss();
                for (let i = 0; i < 20; i++) await refresh();
                await win.waitForTimeout(5000); // deliberate: lets the memory of the refreshes settle before it is measured; no state to wait for
                const end = rss();
                ctx.note(`extension host RSS ${start.toFixed(0)} MB -> ${end.toFixed(0)} MB after 20 refreshes`);
                ctx.record('exthost-grows-less-than-150mb', end - start < 150, `${start.toFixed(0)} -> ${end.toFixed(0)} MB`);
                ctx.record('testing-view-still-lists', (await texts()).some(t => t.includes('Shop.Core.XUnit2Tests')));
            },
            expect: recorded(['exthost-found', 'exthost-grows-less-than-150mb', 'testing-view-still-lists']),
        },
        {
            id: '11.112', title: 'Create New Project with an option the template refuses: the error, the new solution folder removed, Create works again', budget: 600, detour: true,
            needs: ['sdk:8'],
            tour: { do: '.NET: Create New Project..., ASP.NET Core Empty named Tld with --localhost-tld; write a global.json pinning the 8.0 SDK, Create; delete global.json, Create again.', expect: '"Creating Tld failed" in the wizard and nothing new in the folder; without global.json Tld is created.', doc: 'docs/templates.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const { expect } = await import('../../expect.mjs');
                await ctx.tree();
                await fresh(ctx);
                const sdk8 = (await import('node:child_process')).execFileSync('dotnet', ['--list-sdks'], { encoding: 'utf8', env: homeEnv(ctx) }).match(/^(8\.0\.\d+)/m)?.[1];
                if (!sdk8) throw new Error('no 8.0 SDK');
                try {
                    await L.runCommand(win, '.NET: Create New Project...');
                    const wiz = await L.findFrame(win, /Create a New Project/, 60);
                    ctx.record('wizard-opens', !!wiz);
                    if (!wiz) return;
                    await win.waitForTimeout(3000);
                    await wiz.getByPlaceholder('Search templates').fill('ASP.NET Core Empty');
                    await win.waitForTimeout(800);
                    await wiz.locator('[role=listbox] [role=option]').filter({ hasText: /ASP\.NET Core Empty/ }).first().click();
                    await wiz.getByRole('button', { name: 'Next' }).click();
                    await wiz.getByLabel('Project name', { exact: true }).waitFor({ timeout: 20000 });
                    await win.waitForTimeout(2000);
                    await wiz.getByLabel('Project name', { exact: true }).fill('Tld');
                    const tld = wiz.locator('input[type=checkbox][id*="localhost" i]').first();
                    try { await expect(tld).toHaveCount(1); ctx.record('template-offers-localhost-tld', true); } catch (error) { ctx.record('template-offers-localhost-tld', false, String(error?.message ?? error).split('\n')[0]); }
                    await tld.check();
                    const before = readdirSync(ctx.at()).sort().join(',');
                    // Now dotnet new runs under the 8.0 SDK, whose web template has no --localhost-tld
                    writeFileSync(ctx.at('global.json'), JSON.stringify({ sdk: { version: sdk8, rollForward: 'disable' } }));
                    const body = async () => (await wiz.locator('body').innerText()).replace(/\s+/g, ' ');
                    await wiz.getByRole('button', { name: 'Create', exact: true }).click();
                    ctx.record('create-fails-error-in-wizard', await ctx.waitFor(async () => /Creating Tld failed/.test(await body()), 120), (await body()).slice(-600));
                    const after = readdirSync(ctx.at()).filter(f => f !== 'global.json').sort().join(',');
                    ctx.record('solution-folder-removed', after === before, `${before} -> ${after}`);
                    rmSync(ctx.at('global.json'));
                    await wiz.getByRole('button', { name: 'Create', exact: true }).click();
                    const created = ctx.at('Tld', 'Tld', 'Tld.csproj');
                    ctx.record('create-works-again', await ctx.waitFor(() => existsSync(created), 120), existsSync(ctx.at('Tld')) ? readdirSync(ctx.at('Tld')).join(', ') : 'no folder');
                } finally {
                    await fresh(ctx).catch(() => {});
                    remove(ctx, 'global.json');
                    // Tld was just made by dotnet new and loaded: on Windows its folder is busy a while (EBUSY, rmdir, chain run 53159071402)
                    await removeWhenFree(ctx, 'Tld');
                }
            },
            expect: recorded(['wizard-opens', 'template-offers-localhost-tld', 'create-fails-error-in-wizard', 'solution-folder-removed', 'create-works-again']),
        },
        {
            // last of the part: it reloads the window twice (after the reloads the tree missed files written meanwhile, 11.108 on
            // 2026-12-25), and a failure in it leaves the least behind
            id: '11.104', title: 'A solution that fails to load: the notification names the reason; switching editors does not load the Solution Explorer again', budget: 300, detour: true,
            tour: { do: 'Break Contoso.slnx (an unclosed Project element) while it is open; open Program.cs and appsettings.json and switch between them with Ctrl+PageDown.', expect: '"Could not load Contoso.slnx: ..." with the reason; the Solution Explorer shows its state for no loaded solution and its frame is not loaded again.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const { win, L } = ctx;
                await ctx.tree();
                await fresh(ctx);
                // the old check started VS Code on the broken file: here the window is reloaded on it (Developer: Reload Window), since
                // a file broken while it is open keeps the solution loaded ("Could not reload ...", run on 2026-12-25)
                const good = readFileSync(ctx.at('Contoso.slnx'), 'utf8');
                ctx.state.goodSlnx = good;
                writeFileSync(ctx.at('Contoso.slnx'), '<Solution>\n  <Project Path="src/Shop.Core/Shop.Core.csproj"\n</Solution>\n');
                await L.clearToasts(win);
                await reloadWindow(ctx);
                const toast = await L.waitForToast(win, /Could not load Contoso\.slnx: /, 60);
                ctx.record('could-not-load-names-reason', !!toast, json(await L.toasts(win)));
                if (toast) ctx.note(`it says: ${(await toast.innerText()).replace(/\s+/g, ' ').slice(0, 200)}`);
                const frame = await L.findFrame(win, /No solution|Could not load/, 60);
                ctx.record('no-solution-state', !!frame);
                if (!frame) return;
                let loads = 0;
                const counter = f => { if (f.url().includes('fake.html')) loads++; };
                win.on('framenavigated', counter);
                try {
                    // Switching editors: two files opened, then Ctrl+PageDown back and forth
                    for (const file of ['Program.cs', 'appsettings.json']) {
                        await win.locator('.part.editor').click({ timeout: 5000 }).catch(() => {});
                        await win.keyboard.press('Control+p');
                        if (!await L.quickInput(win)) throw new Error('Quick Open did not open');
                        await win.keyboard.type(file);
                        await L.pickQuick(win, new RegExp(`^${file.replace('.', '\\.')}`));
                        await win.waitForTimeout(1500);
                    }
                    for (let i = 0; i < 6; i++) { await win.keyboard.press('Control+PageDown'); await win.waitForTimeout(700); }
                    await win.waitForTimeout(2000); // deliberate: the frame must NOT load again, nothing to wait for
                } finally { win.off('framenavigated', counter); }
                ctx.record('switching-editors-no-reload', loads === 0, `${loads} loads`);
                ctx.record('frame-stays', !frame.isDetached());
                await fresh(ctx);
                // the solution back and loaded, as a start on it: the steps after this one work on it
                writeFileSync(ctx.at('Contoso.slnx'), good);
                await reloadWindow(ctx);
                await ctx.tree();
            },
            expect: recorded(['could-not-load-names-reason', 'no-solution-state', 'switching-editors-no-reload', 'frame-stays']),
        },
    ],
};
