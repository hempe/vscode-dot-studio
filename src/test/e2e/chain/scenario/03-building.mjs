// Chapter 3, Building, on Contoso with the C# extension: the build and its problems (the Error List, its sort, search and the jump to
// the line; an error from a build; the Error List's status bar item), the Configuration Manager, a solution filter (.slnf) and Unload /
// Reload Project. Each image of capture.sh's chapter 3 scenes is the `capture` of the step that reaches its state (1.9 plan, section 4;
// CM2): error-list.png (3.2), configuration-manager.gif (3.7), solution-filter.png (3.10), the site's solution.png (3.11),
// unload-reload.gif (3.15); from capture.sh's last scenes (CM5) error-list-status-bar.png (3.17) and the project platforms'
// configuration-manager-project-platform.png (3.18), -new-project-platform.png (3.19), -edit-project-platforms.png (3.20) and
// -edit-platforms.png (3.21).
//
// Fixtures -> how they enter the chain: chapter 2's checkpoint (Contoso as the sample). The broken file of 3.4, the x64 platform and the
// Build switch of 3.7, Shop.slnf of 3.9 and the unsaved line of 3.14 are written by the steps and taken out again by a clean-up step, so
// the chapters after this one see the plain sample.
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { collapseAll, csharpSettled, fresh, json, quickOpen, rowNames, debugOutput, removeWhenFree, sampleText, unstick } from '../steps-lib.mjs';

/** A file of the sample as the repository has it (what a clean-up step puts back) */
const SAMPLE = 'scripts/screenshots/sample';
/** A file of the sample as the copy has it (retargeted to the run's framework: steps-lib.mjs sampleText) */
const sampleFile = sampleText;
const slnx = ctx => readFileSync(ctx.at('Contoso.slnx'), 'utf8');

/** The Error List's frame (its table) */
async function errorList(ctx, seconds = 30) {
    let found;
    await ctx.waitFor(async () => {
        for (const frame of ctx.win.frames().filter(f => f.url().includes('fake.html'))) {
            if (await frame.getByLabel('Search Error List').count().catch(() => 0) > 0) { found = frame; return true; }
        }
        return false;
    }, seconds);
    return found;
}
/** The codes the Error List shows, in its order */
const codes = async list => list ? (await list.locator('tbody tr.row td:nth-child(2)').allInnerTexts().catch(() => [])).map(t => t.trim()) : [];
const toggles = async list => (await list.locator('.toolbar .toggle').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());

/** The Error List's status bar item as shown: its codicons and counts in order ("error 1 warning 2"), '' while hidden */
const statusItem = ctx => ctx.win.locator('.statusbar-item[id$="shinobi.errorList.status"]');
/** The workbench's hover (the status bar item's tooltip) */
const statusHover = ctx => ctx.win.locator('.workbench-hover-container .workbench-hover').first();
async function statusText(ctx) {
    const item = statusItem(ctx);
    if (!await item.isVisible().catch(() => false)) return '';
    return item.evaluate(e => {
        const parts = [];
        const walk = node => {
            for (const child of node.childNodes) {
                if (child.nodeType === 3) parts.push(...child.textContent.trim().split(/\s+/));
                else if (child.classList?.contains('codicon')) parts.push([...child.classList].find(c => c.startsWith('codicon-'))?.slice(8));
                else walk(child);
            }
        };
        walk(e);
        return parts.filter(Boolean).join(' ');
    }, undefined, { timeout: 2000 }).catch(() => '');
}

/**
 * Ctrl+Shift+B with the editor area focused (the build task), then until `done` holds. A webview's focus freed first (unstick: a real
 * click on the status bar): with no editor open (3.5) the click lands on the editor area's watermark, which on Windows left the keyboard
 * in the Error List's webview (opened by 3.4's check), and the key built nothing (CI 51841314562: no build in 300 s). `ended`: also until
 * the build task has ended (buildsEnded)
 */
async function build(ctx, done, seconds = 300, { ended = false } = {}) {
    const before = buildsEnded(ctx);
    await unstick(ctx);
    await ctx.win.locator('.part.editor').first().click({ position: { x: 600, y: 300 } });
    await ctx.win.keyboard.press('Control+Shift+b');
    return ctx.waitFor(async () => (!ended || buildsEnded(ctx) > before) && await done(), seconds, 1000);
}

/**
 * How many build tasks have ended in this window, by the extension's log ("[UpToDate] Build of Contoso.slnx ended (exit code 1)"). The
 * language server's live error satisfies 3.4's status bar before its build has ended; a build still running then took 3.5's Ctrl+Shift+B
 * (VS Code runs a task once) and compiled without the Broken.cs 3.5 had deleted meanwhile (Windows CI 52596673723)
 */
function buildsEnded(ctx) {
    let count = 0;
    const walk = dir => {
        for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
            if (entry.isDirectory()) walk(join(dir, entry.name));
            else if (entry.name === 'Shinobi .NET Studio.log') count += (readFileSync(join(dir, entry.name), 'utf8').match(/\] Build of .* ended \(exit code/g) ?? []).length;
        }
    };
    walk(join(ctx.ws.work, 'profile', 'logs'));
    return count;
}

/** The Configuration Manager's frame */
async function configurationManager(ctx, seconds = 30) {
    let found;
    await ctx.waitFor(async () => {
        for (const frame of ctx.win.frames().filter(f => f.url().includes('fake.html'))) {
            if (await frame.getByRole('heading', { name: 'Configuration Manager' }).count().catch(() => 0) > 0) { found = frame; return true; }
        }
        return false;
    }, seconds);
    return found;
}

/** Visual Studio's solution filter: Shop.Web and Shop.Core of the nine projects, paths as Visual Studio writes them */
const SHOP_SLNF = `{
  "solution": {
    "path": "Contoso.slnx",
    "projects": [
      "src\\\\Shop.Core\\\\Shop.Core.csproj",
      "src\\\\Shop.Web\\\\Shop.Web.csproj"
    ]
  }
}
`;
const HIDDEN = ['Shop.Api', 'Shop.Generators', 'Shop.Storefront', 'Shop.Worker'];
const HIDDEN_TESTS = ['Shop.Core.NUnitTests', 'Shop.Core.Tests', 'Shop.Core.XUnit2Tests'];
const solutionRowText = async tree => (await tree.locator('.tree-node').first().innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
/** .NET: Open Solution... and the solution or filter picked by its name */
async function openSolution(ctx, name) {
    await ctx.L.runCommand(ctx.win, '.NET: Open Solution...');
    await ctx.L.pickQuick(ctx.win, new RegExp(`^${name.replace(/\./g, '\\.')}`), 30);
}
const menuLabels = async ctx => (await ctx.win.locator('.context-view .monaco-menu:visible .action-label').allTextContents()).map(t => t.trim()).filter(Boolean);

/** The sample's project files (paths in the workspace) */
const projectFiles = ctx => ['src', 'tests'].flatMap(dir => readdirSync(join(ctx.L.repo, SAMPLE, dir)).map(name => `${dir}/${name}/${name}.csproj`))
    .filter(path => existsSync(join(ctx.L.repo, SAMPLE, path)));
/** Contoso.slnx and every project file as in the sample (written in place: a replaced file reads as deleted to the solution's watcher) */
function platformsAsSample(ctx) {
    for (const path of ['Contoso.slnx', ...projectFiles(ctx)]) if (readFileSync(ctx.at(path), 'utf8') !== sampleFile(ctx, path)) writeFileSync(ctx.at(path), sampleFile(ctx, path));
}
const platformsAreSample = ctx => ['Contoso.slnx', ...projectFiles(ctx)].every(path => readFileSync(ctx.at(path), 'utf8') === sampleFile(ctx, path));
const WORKER_PROJECT = 'src/Shop.Worker/Shop.Worker.csproj';

const BROKEN = 'src/Shop.Core/Broken.cs';
const WORKER = 'src/Shop.Worker/Worker.cs';

export default {
    id: 3, title: 'Building', from: 'checkpoint-2',
    leaves: 'Contoso built (Debug), as the sample: no broken file, no x64, no solution filter, every project loaded',
    launch: { csharp: true },
    steps: [
        {
            id: '3.1', title: 'Build Solution builds every project; the Error List item in the status bar counts the two warnings', budget: 600,
            tour: { do: 'Press **Ctrl+Shift+B**.', expect: 'Every project has its output; the status bar shows the Error List item with 0 errors and 2 warnings.', doc: 'docs/error-list.md' },
            run: async ctx => {
                await fresh(ctx);
                await ctx.tree();
                // not during the C# server's own restore of a copy without obj (a build then failed: no project.assets.json)
                if (!await csharpSettled(ctx)) ctx.note('the C# server did not finish loading and restoring the solution');
                await build(ctx, () => existsSync(ctx.at(debugOutput('src/Shop.Web', 'Shop.Web'))), 540);
            },
            expect: [
                {
                    id: '3.1/outputs',
                    check: async ctx => {
                        const outputs = [debugOutput('src/Shop.Web', 'Shop.Web'), debugOutput('src/Shop.Core', 'Shop.Core'), debugOutput('src/Shop.Api', 'Shop.Api'), debugOutput('tests/Shop.Core.Tests', 'Shop.Core.Tests')];
                        const ok = await ctx.waitFor(() => outputs.every(p => existsSync(ctx.at(p))), 120, 1000);
                        return { ok, detail: `missing: ${outputs.filter(p => !existsSync(ctx.at(p))).join(', ')}` };
                    },
                },
                {
                    id: '3.1/status-bar-counts',
                    check: async ctx => {
                        const ok = await ctx.waitFor(async () => await statusText(ctx) === 'error 0 warning 2', 120, 500);
                        return { ok, detail: await statusText(ctx) };
                    },
                },
            ],
        },
        {
            id: '3.17', title: "The Error List's item in the status bar with its tooltip: the build's two warnings", budget: 90,
            tour: {
                do: 'Expand **Contoso** > **src**; point at the Error List item in the status bar (after Problems\' counter).',
                expect: 'The item says 0 errors and 2 warnings; its tooltip: 0 errors, 2 warnings, where they come from, and that a click shows the Error List.',
                doc: 'docs/error-list.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                // Endpoints Explorer folded (the side bar shows the tree), and no "Building..." left in the status bar
                const endpoints = ctx.win.locator('.pane-header', { hasText: 'Endpoints Explorer' }).first();
                if (await endpoints.getAttribute('aria-expanded').catch(() => '') === 'true') await endpoints.click();
                await ctx.waitFor(async () => await ctx.win.locator('.part.statusbar .statusbar-item', { hasText: /Building/ }).count() === 0, 180, 500);
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear', hover: statusItem(ctx) });
                // the workbench's hover comes after a moment
                ctx.state.tooltip = '';
                await ctx.waitFor(async () => /2 warnings/.test(ctx.state.tooltip = (await statusHover(ctx).innerText({ timeout: 1000 }).catch(() => '')).replace(/\s+/g, ' ')), 15, 250);
            },
            expect: [{
                id: '3.17/tooltip',
                check: async ctx => ({ ok: await statusText(ctx) === 'error 0 warning 2' && /0 errors/.test(ctx.state.tooltip) && /2 warnings/.test(ctx.state.tooltip), detail: `${await statusText(ctx)} | ${ctx.state.tooltip}` }),
            }],
            capture: {
                file: 'docs/images/error-list-status-bar.png', box: { x: 0, y: 800, width: 760, height: 200 }, allow: ['hover'], panel: 'closed',
                shows: async ctx => [{ name: 'the tooltip', locator: statusHover(ctx) }, { name: 'the status bar item', locator: statusItem(ctx) }],
            },
        },
        {
            id: '3.2', title: 'Show Error List: the two warnings of the build, the tree marks their nodes', budget: 120,
            tour: {
                do: 'Open **PriceCalculator.cs**; run **Show Error List**.',
                expect: 'The Error List shows CS0168 (Orders/Order.cs, line 15) and CS8602 (Pricing/PriceCalculator.cs, line 9), both in Shop.Core; its toolbar says 0 Errors, 2 Warnings; the tree underlines the nodes with warnings.',
                doc: 'docs/error-list.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                // the solution open with its folders (a restored checkpoint starts with it closed)
                await ctx.L.expandPath(ctx.win, tree, ['Contoso']);
                await quickOpen(ctx, 'src/Shop.Core/Pricing/PriceCalculator.cs');
                // the editor as a person sees it once the C# server has the file: its CodeLens (references) above the members
                if (!await ctx.waitFor(async () => await ctx.win.locator('.editor-group-container.active .codelens-decoration').count() > 0, 90)) ctx.note('no CodeLens in PriceCalculator.cs');
                await ctx.L.runCommand(ctx.win, 'Show Error List');
                ctx.state.list = await errorList(ctx, 30);
                if (!ctx.state.list) throw new Error('the Error List did not show');
                await ctx.waitFor(async () => (await codes(ctx.state.list)).length >= 2, 60);
                await ctx.pose({ pointer: 'away', toasts: 'clear' });
            },
            expect: [
                {
                    id: '3.2/two-warnings',
                    check: async ctx => {
                        const listed = await codes(ctx.state.list);
                        const projects = (await ctx.state.list.locator('tbody tr.row td:nth-child(4)').allInnerTexts()).map(t => t.trim());
                        return { ok: json([...listed].sort()) === '["CS0168","CS8602"]' && projects.every(p => p === 'Shop.Core'), detail: `${json(listed)} ${json(projects)}` };
                    },
                },
                {
                    id: '3.2/toolbar-counts',
                    check: async ctx => ({ ok: (await toggles(ctx.state.list)).some(t => /^2 Warnings$/.test(t)) && (await toggles(ctx.state.list)).some(t => /^0 Errors$/.test(t)), detail: json(await toggles(ctx.state.list)) }),
                },
                {
                    id: '3.2/tree-marks',
                    check: async ctx => {
                        const tree = await ctx.tree();
                        const ok = await ctx.waitFor(async () => await tree.locator('.node-name.diagnostic-warning').count() > 0, 30);
                        return { ok, detail: json(await rowNames(tree)) };
                    },
                },
            ],
            capture: {
                file: 'docs/images/error-list.png', panel: 'open',
                shows: async ctx => [
                    { name: 'the warnings in the Error List', locator: ctx.state.list.locator('tbody tr.row').first() },
                    { name: 'PriceCalculator.cs in the editor', locator: ctx.win.locator('.tabs-container .tab.active', { hasText: 'PriceCalculator.cs' }) },
                ],
            },
        },
        {
            id: '3.3', title: 'The Error List sorts, searches, and a double-click opens the file at the line', budget: 120,
            tour: {
                do: 'Click the **Code** header twice; type **unused** in the search box, then clear it; double-click **CS0168**.',
                expect: 'The second click reverses the order; the search leaves CS0168; the double-click opens Order.cs at line 15.',
                doc: 'docs/error-list.md',
            },
            run: async ctx => {
                const list = ctx.state.list ?? await errorList(ctx);
                await list.getByRole('button', { name: 'Sort by Code' }).click();
                ctx.state.first = await codes(list);
                await list.getByRole('button', { name: 'Sort by Code' }).click();
                ctx.state.second = await codes(list);
                await list.getByLabel('Search Error List').fill('unused');
                await ctx.waitFor(async () => json(await codes(list)) === '["CS0168"]', 10, 200);
                ctx.state.searched = await codes(list);
                await list.getByLabel('Search Error List').fill('');
                await ctx.waitFor(async () => (await codes(list)).length === 2, 10, 200);
                await list.locator('tbody tr.row', { hasText: 'CS0168' }).dblclick();
            },
            expect: [
                {
                    id: '3.3/sort-reverses',
                    check: async ctx => {
                        const { first = [], second = [] } = ctx.state;
                        return { ok: first.length === 2 && first[0] === second[1] && first[1] === second[0], detail: json({ first, second }) };
                    },
                },
                { id: '3.3/search', check: async ctx => ({ ok: json(ctx.state.searched) === '["CS0168"]', detail: json(ctx.state.searched) }) },
                {
                    id: '3.3/double-click-opens-the-line',
                    check: async ctx => {
                        const ok = await ctx.waitFor(async () => await ctx.win.locator('.tabs-container .tab.active', { hasText: 'Order.cs' }).count() > 0
                            && await ctx.win.locator('.statusbar').getByText(/Ln 15,/).count() > 0, 20);
                        return { ok, detail: `${json(await ctx.L.editorTabs(ctx.win))} ${(await ctx.win.locator('.statusbar').innerText()).replace(/\s+/g, ' ').slice(0, 200)}` };
                    },
                },
            ],
        },
        {
            id: '3.4', title: 'A build with an error: the Error List and the status bar item count it', budget: 420,
            tour: {
                do: 'Add `src/Shop.Core/Broken.cs` that returns a string as an int; press **Ctrl+Shift+B**.',
                expect: 'The Error List lists CS0029 and its toolbar says 1 Error; the status bar item says 1 error and 2 warnings, its tooltip names the last build and the language server.',
                doc: 'docs/error-list.md',
            },
            run: async ctx => {
                await fresh(ctx);
                writeFileSync(ctx.at(BROKEN), 'namespace Shop.Core;\n\npublic static class Broken\n{\n    public static int Value() => "not a number";\n}\n');
                // open, so the tour video shows the line the build reports (its clip starts here: tour-video.mjs)
                ctx.cue('broken-written');
                await quickOpen(ctx, BROKEN);
                ctx.state.list = await errorList(ctx, 5) ?? ctx.state.list;
                await build(ctx, async () => /error 1 warning 2$/.test(await statusText(ctx)), 300, { ended: true });
            },
            expect: [
                {
                    id: '3.4/error-listed',
                    check: async ctx => {
                        await ctx.L.runCommand(ctx.win, 'Show Error List');
                        const list = await errorList(ctx, 30);
                        const ok = await ctx.waitFor(async () => (await codes(list)).includes('CS0029') && (await toggles(list)).some(t => /^1 Error$/.test(t)), 60);
                        return { ok, detail: `${json(await codes(list))} ${json(await toggles(list))}` };
                    },
                },
                {
                    id: '3.4/status-bar-counts-the-error',
                    check: async ctx => {
                        const ok = await ctx.waitFor(async () => await statusText(ctx) === 'error 1 warning 2', 30);
                        const label = await statusItem(ctx).getAttribute('aria-label').catch(() => '') ?? '';
                        return { ok: ok && /1 error\b/.test(label) && /2 warnings/.test(label) && /last build/.test(label) && /language server/.test(label), detail: `${await statusText(ctx)} | ${label}` };
                    },
                },
            ],
        },
        {
            id: '3.5', title: 'The fix and a rebuild clear the error; a click on the status bar item opens the Error List; its setting hides it', budget: 540,
            // macOS: the C# server loaded Broken.cs (opened at once in 3.4) as a loose file and keeps it after the delete (#222)
            knownIssue: { on: ['macos'], issue: 222, why: 'macOS: the C# server keeps the deleted Broken.cs as a loose file (CS2001, CS0029)' },
            tour: {
                do: 'Delete Broken.cs, press **Ctrl+Shift+B**; close the panel and click the Error List item in the status bar; set `"shinobi.errorList.statusBar": false`, then `true`.',
                expect: 'The item says 0 errors and 2 warnings; the click opens the panel on the Error List with the two warnings; false hides the item, true shows it again.',
                doc: 'docs/error-list.md',
            },
            run: async ctx => {
                await fresh(ctx);
                // the tour video's clip starts here (tour-video.mjs)
                ctx.cue('fixing');
                // gone before the build (Windows: a file still held is only marked for deletion)
                await removeWhenFree(ctx, ctx.at(BROKEN), 30);
                await build(ctx, async () => /error 0 warning 2$/.test(await statusText(ctx)), 300, { ended: true });
                ctx.state.fixed = await statusText(ctx);
                if (process.platform === 'darwin' && ctx.state.fixed !== 'error 0 warning 2') {
                    // #222: the rows stay until the language server restarts; restarted here, so the later steps (3.23-3.27) start clean
                    ctx.note(`3.5: ${ctx.state.fixed} after the rebuild (#222): restarting the C# language server`);
                    await ctx.L.runCommand(ctx.win, '.NET: Restart Language Server').catch(error => ctx.note(`3.5: the restart failed: ${error}`));
                    await ctx.waitFor(async () => await statusText(ctx) === 'error 0 warning 2', 120);
                }
                await ctx.pose({ panel: 'closed' });
                ctx.state.panelClosed = await ctx.waitFor(async () => !await ctx.win.locator('.part.panel').isVisible().catch(() => false), 10, 250);
                await statusItem(ctx).click();
                ctx.state.opened = await ctx.waitFor(async () => await ctx.win.locator('.part.panel').isVisible().catch(() => false)
                    && await ctx.win.locator('.part.panel .composite-bar .action-item.checked', { hasText: /Error List/ }).count() > 0, 15);
                const list = await errorList(ctx, 15);
                ctx.state.rows = (await ctx.waitFor(async () => (await codes(list)).length === 2, 15)) ? 2 : (await codes(list)).length;
                // the tour video ends here (tour-video.mjs: to 'error-list-open'), before the setting is switched
                await ctx.hold(2);
                ctx.cue('error-list-open');
                ctx.state.settings = readFileSync(ctx.at('.vscode/settings.json'), 'utf8');
                const settings = JSON.parse(ctx.state.settings);
                writeFileSync(ctx.at('.vscode/settings.json'), json({ ...settings, 'shinobi.errorList.statusBar': false }));
                ctx.state.hidden = await ctx.waitFor(async () => await statusText(ctx) === '', 20);
                writeFileSync(ctx.at('.vscode/settings.json'), json({ ...settings, 'shinobi.errorList.statusBar': true }));
                ctx.state.shownAgain = await ctx.waitFor(async () => await statusText(ctx) === 'error 0 warning 2', 20);
                writeFileSync(ctx.at('.vscode/settings.json'), ctx.state.settings);
            },
            expect: [
                { id: '3.5/error-gone', check: async ctx => ({ ok: ctx.state.fixed === 'error 0 warning 2' && !existsSync(ctx.at(BROKEN)), detail: ctx.state.fixed }) },
                { id: '3.5/panel-closed-before', check: async ctx => ({ ok: !!ctx.state.panelClosed, detail: `panel closed ${ctx.state.panelClosed}` }) },
                { id: '3.5/click-opens-the-error-list', check: async ctx => ({ ok: !!ctx.state.opened && ctx.state.rows === 2, detail: `opened ${ctx.state.opened}, ${ctx.state.rows} rows` }) },
                { id: '3.5/setting-hides-and-shows', check: async ctx => ({ ok: !!ctx.state.hidden && !!ctx.state.shownAgain, detail: `hidden ${ctx.state.hidden}, shown again ${ctx.state.shownAgain} (${await statusText(ctx)})` }) },
            ],
        },
        {
            id: '3.6', title: '.NET: Configuration Manager... opens the tab; with only Any CPU there is no platform dropdown', budget: 90,
            tour: { do: 'Run **.NET: Configuration Manager...**.', expect: 'The Configuration Manager tab: the active configuration Debug, no solution platform dropdown, a row per project.', doc: 'docs/configuration-manager.md#opening-it' },
            run: async ctx => {
                await fresh(ctx);
                await ctx.pose({ panel: 'closed' });
                await ctx.L.runCommand(ctx.win, '.NET: Configuration Manager...');
                ctx.state.cm = await configurationManager(ctx, 30);
                if (!ctx.state.cm) throw new Error('the Configuration Manager did not open');
                await ctx.state.cm.getByLabel('Shop.Worker build').waitFor({ timeout: 15000 });
                await ctx.pose({ pointer: 'away' });
            },
            expect: [{
                id: '3.6/no-platform-dropdown',
                check: async ctx => ({ ok: await ctx.state.cm.getByLabel('Active solution platform').count() === 0, detail: `${await ctx.state.cm.getByLabel('Active solution platform').count()} dropdown(s)` }),
            }],
        },
        {
            id: '3.7', title: 'Edit Platforms... adds x64 (the platform dropdown appears); Shop.Worker\'s Build switched off', budget: 120,
            tour: {
                do: 'Click **Edit Platforms...**, type **x64** (**Create new project platforms** stays ticked, as in Visual Studio), click **Add**; untick **Build** of **Shop.Worker**.',
                expect: 'x64 is in the list and in Contoso.slnx, the platform dropdown appears; the project files get the x64 platform; Contoso.slnx says Shop.Worker is not built.',
                doc: 'docs/configuration-manager.md#editing-the-lists',
            },
            run: async ctx => {
                const cm = ctx.state.cm ?? await configurationManager(ctx);
                await ctx.hold(1);
                await cm.getByRole('button', { name: 'Edit Platforms...' }).click();
                ctx.state.createProjectPlatforms = await cm.getByLabel('Create new project platforms').isChecked().catch(() => false);
                await cm.getByLabel('New platform name').click();
                await cm.getByLabel('New platform name').pressSequentially('x64', { delay: 30 });
                await cm.getByRole('button', { name: 'Add', exact: true }).last().click();
                await cm.getByLabel('Active solution platform').first().waitFor({ timeout: 15000 });
                await ctx.hold(1);
                await cm.getByLabel('Shop.Worker build').click();
                await ctx.file('Contoso.slnx', /Shop\.Worker\.csproj"[^>]*>[\s\S]*?<Build[^>]*Project="false"/, 30);
                await ctx.win.mouse.move(1000, 900);
                await ctx.hold(2);
            },
            expect: [
                {
                    id: '3.7/x64-added',
                    check: async ctx => {
                        const { ok, text } = await ctx.file('Contoso.slnx', /Platform Name="x64"/, 30);
                        return { ok: ok && await ctx.state.cm.getByLabel('Rename x64').count() === 1 && await ctx.state.cm.getByLabel('Active solution platform').count() > 0, detail: text };
                    },
                },
                {
                    id: '3.7/project-platforms',
                    check: async ctx => {
                        // (Create new project platforms, ticked by default since 1.7: the projects get the platform too)
                        const { ok, text } = await ctx.file(WORKER_PROJECT, /<Platforms>[^<]*x64/, 30);
                        return { ok: ok && ctx.state.createProjectPlatforms === true, detail: `ticked ${ctx.state.createProjectPlatforms}; ${text}` };
                    },
                },
                {
                    id: '3.7/worker-not-built',
                    check: async ctx => {
                        const { ok, text } = await ctx.file('Contoso.slnx', /Shop\.Worker\.csproj"[^>]*>[\s\S]*?<Build[^>]*Project="false"/, 30);
                        // (the grid is drawn again from the file after the edit: until it shows the box unticked)
                        const unticked = await ctx.waitFor(async () => !await ctx.state.cm.getByLabel('Shop.Worker build').isChecked({ timeout: 1000 }), 15, 250);
                        return { ok: ok && unticked, detail: `unticked ${unticked}; ${text}` };
                    },
                },
            ],
            capture: {
                file: 'docs/images/configuration-manager.gif',
                shows: async ctx => [{ name: 'the x64 platform', locator: ctx.state.cm.getByLabel('Rename x64') }],
            },
        },
        {
            id: '3.8', title: 'Clean-up: Contoso.slnx and the project files as in the sample again', budget: 60, cleanup: '3.6',
            tour: { do: '(the sample as it was: the tab closed, Contoso.slnx and the project files put back)', expect: 'Contoso.slnx and the project files are as in the sample.' },
            run: async ctx => {
                await fresh(ctx);
                platformsAsSample(ctx);
            },
            expect: [{ id: '3.8/sample-again', check: async ctx => ({ ok: platformsAreSample(ctx), detail: slnx(ctx) }) }],
        },
        {
            id: '3.18', title: "Configuration Manager: Shop.Worker's Platform dropdown offers Any CPU, <New...> and <Edit...>", budget: 120,
            tour: {
                do: 'Run **.NET: Configuration Manager...**; open the **Platform** dropdown of **Shop.Worker**.',
                expect: 'The list: Any CPU, <New...>, <Edit...> (a project\'s own platforms, as in Visual Studio).',
                doc: 'docs/configuration-manager.md',
            },
            run: async ctx => {
                await fresh(ctx);
                await ctx.pose({ panel: 'closed', toasts: 'clear' });
                await ctx.L.runCommand(ctx.win, '.NET: Configuration Manager...');
                const cm = ctx.state.cm = await configurationManager(ctx, 30);
                if (!cm) throw new Error('the Configuration Manager did not open');
                await cm.getByLabel('Shop.Worker platform', { exact: true }).click();
                await cm.getByRole('option', { name: '<Edit...>', exact: true }).waitFor({ timeout: 15000 });
                ctx.state.options = (await cm.getByRole('option').allInnerTexts()).map(t => t.trim());
                await ctx.win.mouse.move(1000, 900);
            },
            expect: [{ id: '3.18/new-and-edit', check: async ctx => ({ ok: json(ctx.state.options) === json(['Any CPU', '<New...>', '<Edit...>']), detail: json(ctx.state.options) }) }],
            capture: {
                file: 'docs/images/configuration-manager-project-platform.png', box: { x: 0, y: 0, width: 1600, height: 600 }, panel: 'closed',
                shows: async ctx => [{ name: 'the <New...> entry', locator: ctx.state.cm.getByRole('option', { name: '<New...>', exact: true }) }],
            },
        },
        {
            id: '3.19', title: '<New...>: New Project Platform for Shop.Worker (x64 from Any CPU, Create new solution platforms)', budget: 90,
            tour: {
                do: 'Pick **<New...>**.',
                expect: 'New Project Platform: Shop.Worker below the grid: New platform x64, Copy settings from Any CPU, Create new solution platforms ticked, OK and Cancel.',
                doc: 'docs/configuration-manager.md',
            },
            run: async ctx => {
                const cm = ctx.state.cm ?? await configurationManager(ctx);
                await cm.getByRole('option', { name: '<New...>', exact: true }).click();
                ctx.state.dialog = cm.getByRole('dialog', { name: 'New Project Platform: Shop.Worker' });
                await ctx.state.dialog.waitFor({ timeout: 15000 });
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [{
                id: '3.19/x64-from-any-cpu',
                check: async ctx => {
                    const dialog = ctx.state.dialog;
                    const platform = await dialog.getByLabel('New platform').innerText().catch(() => '');
                    const from = await dialog.getByLabel('Copy settings from').innerText().catch(() => '');
                    const solution = await dialog.getByLabel('Create new solution platforms').isChecked().catch(() => false);
                    return { ok: /x64/.test(platform) && /Any CPU/.test(from) && solution, detail: `${platform} | ${from} | ${solution}` };
                },
            }],
            capture: {
                file: 'docs/images/configuration-manager-new-project-platform.png', box: { x: 0, y: 0, width: 1600, height: 760 }, panel: 'closed',
                shows: async ctx => [{ name: 'the dialog', locator: ctx.state.dialog.getByRole('button', { name: 'OK', exact: true }) }],
            },
        },
        {
            id: '3.20', title: 'OK adds x64 to Shop.Worker and the solution; <Edit...> opens Edit Project Platforms', budget: 120,
            tour: {
                do: 'Click **OK**; open Shop.Worker\'s **Platform** dropdown again and pick **<Edit...>**.',
                expect: 'Shop.Worker.csproj gets x64, the solution the platform x64 (the Active solution platform dropdown appears); Edit Project Platforms lists Any CPU and x64, each with Rename and Remove, and Close.',
                doc: 'docs/configuration-manager.md',
            },
            run: async ctx => {
                const cm = ctx.state.cm ?? await configurationManager(ctx);
                await ctx.state.dialog.getByRole('button', { name: 'OK', exact: true }).click();
                await ctx.file(WORKER_PROJECT, /<Platforms>[^<]*x64/, 30);
                await cm.getByLabel('Active solution platform').first().waitFor({ timeout: 15000 });
                await cm.getByLabel('Shop.Worker platform', { exact: true }).click();
                await cm.getByRole('option', { name: '<Edit...>', exact: true }).click();
                ctx.state.edit = cm.getByRole('dialog', { name: 'Edit Project Platforms: Shop.Worker' });
                await ctx.state.edit.waitFor({ timeout: 15000 });
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [
                { id: '3.20/project-file', check: async ctx => { const { ok, text } = await ctx.file(WORKER_PROJECT, /<Platforms>[^<]*x64/, 30); return { ok, detail: text }; } },
                { id: '3.20/solution-platform', check: async ctx => { const { ok, text } = await ctx.file('Contoso.slnx', /Platform Name="x64"/, 30); return { ok, detail: text }; } },
                {
                    id: '3.20/edit-lists-both',
                    check: async ctx => {
                        const edit = ctx.state.edit;
                        const both = await edit.getByRole('button', { name: 'Rename x64' }).count() === 1 && await edit.getByRole('button', { name: 'Remove Any CPU' }).count() === 1;
                        return { ok: both, detail: (await edit.innerText().catch(() => '')).replace(/\s+/g, ' ') };
                    },
                },
            ],
            capture: {
                file: 'docs/images/configuration-manager-edit-project-platforms.png', box: { x: 0, y: 0, width: 1600, height: 760 }, panel: 'closed',
                shows: async ctx => [{ name: 'the dialog', locator: ctx.state.edit.getByRole('button', { name: 'Close', exact: true }) }],
            },
        },
        {
            id: '3.21', title: "Close; the solution's Edit Platforms...: Any CPU and x64, Create new project platforms ticked", budget: 90,
            tour: {
                do: 'Click **Close**; click **Edit Platforms...**.',
                expect: 'The solution platforms Any CPU and x64 with Rename and Remove, a new platform\'s name, Copy settings from Any CPU and Create new project platforms ticked, then Add.',
                doc: 'docs/configuration-manager.md',
            },
            run: async ctx => {
                const cm = ctx.state.cm ?? await configurationManager(ctx);
                await ctx.state.edit.getByRole('button', { name: 'Close', exact: true }).click();
                await ctx.state.edit.waitFor({ state: 'hidden', timeout: 10000 });
                await cm.getByRole('button', { name: 'Edit Platforms...' }).click();
                await cm.getByLabel('Create new project platforms').waitFor({ timeout: 10000 });
                await ctx.win.mouse.move(1000, 990);
            },
            expect: [{
                id: '3.21/platforms-listed',
                check: async ctx => {
                    const cm = ctx.state.cm;
                    const ok = await cm.getByLabel('Rename x64').count() === 1 && await cm.getByLabel('Rename Any CPU').count() === 1 && await cm.getByLabel('Create new project platforms').isChecked();
                    return { ok, detail: `x64 ${await cm.getByLabel('Rename x64').count()}, Any CPU ${await cm.getByLabel('Rename Any CPU').count()}` };
                },
            }],
            capture: {
                file: 'docs/images/configuration-manager-edit-platforms.png', box: { x: 0, y: 0, width: 1600, height: 480 }, panel: 'closed',
                shows: async ctx => [{ name: 'Create new project platforms', locator: ctx.state.cm.getByLabel('Create new project platforms') }],
            },
        },
        {
            id: '3.22', title: 'Clean-up: Contoso.slnx and Shop.Worker.csproj as in the sample again', budget: 60, cleanup: '3.18',
            tour: { do: '(the sample as it was: the tab closed, Contoso.slnx and the project files put back)', expect: 'Contoso.slnx and the project files are as in the sample.' },
            run: async ctx => {
                await fresh(ctx);
                platformsAsSample(ctx);
            },
            expect: [{ id: '3.22/sample-again', check: async ctx => ({ ok: platformsAreSample(ctx), detail: slnx(ctx) }) }],
        },
        {
            id: '3.9', title: 'Open Solution... lists Shop.slnf; opened, only its two projects show and the solution row has the funnel', budget: 180,
            tour: {
                do: 'Add Visual Studio\'s solution filter `Shop.slnf` (Shop.Web and Shop.Core); run **.NET: Open Solution...**, pick **Shop.slnf**; expand **Contoso** and **src**.',
                expect: 'The solution row says "Shop (2 of 9 projects)" with a funnel; src lists only Shop.Core and Shop.Web.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                await fresh(ctx);
                writeFileSync(ctx.at('Shop.slnf'), SHOP_SLNF);
                await openSolution(ctx, 'Shop.slnf');
                const tree = await ctx.tree();
                if (!await ctx.waitFor(async () => (await solutionRowText(tree)).includes('Shop (2 of 9 projects)'), 60)) throw new Error(`the filter did not open: ${await solutionRowText(tree)}`);
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
            },
            expect: [
                {
                    id: '3.9/only-its-projects',
                    check: async ctx => {
                        const tree = await ctx.tree();
                        const ok = await ctx.waitFor(async () => { const all = await rowNames(tree); return all.includes('Shop.Web') && all.includes('Shop.Core') && !HIDDEN.some(n => all.some(r => r.startsWith(n))); }, 30);
                        return { ok, detail: json(await rowNames(tree)) };
                    },
                },
                {
                    id: '3.9/funnel-and-count',
                    check: async ctx => {
                        const tree = await ctx.tree();
                        const row = tree.locator('.tree-node').first();
                        return { ok: (await solutionRowText(tree)).includes('Shop (2 of 9 projects)') && await row.locator('.codicon-filter').count() > 0, detail: await solutionRowText(tree) };
                    },
                },
            ],
        },
        {
            id: '3.10', title: "The filtered solution's menu: Show Unloaded Projects and Save As Solution Filter...", budget: 90,
            tour: {
                do: 'Right-click the solution row right of its name.',
                expect: 'The solution menu ends with Show Unloaded Projects and Save As Solution Filter...; the row keeps "Shop (2 of 9 projects)".',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                await fresh(ctx);
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear', menu: { row: 'Contoso', x: 400 } });
            },
            expect: [{
                id: '3.10/filter-entries',
                check: async ctx => {
                    const labels = await menuLabels(ctx);
                    return { ok: ['Show Unloaded Projects', 'Save As Solution Filter...'].every(l => labels.includes(l)), detail: json(labels) };
                },
            }],
            capture: {
                file: 'docs/images/solution-filter.png', allow: ['menu'], panel: 'closed',
                shows: async ctx => [{ name: 'the solution menu', locator: ctx.win.locator('.context-view .monaco-menu .action-label', { hasText: /^Show Unloaded Projects$/ }) }],
            },
        },
        {
            id: '3.11', title: 'Show Unloaded Projects highlighted (the site\'s solution image)', budget: 60,
            tour: { do: 'Move to **Show Unloaded Projects** (arrow keys).', expect: 'The entry is highlighted.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                // the entry reached with the arrow keys (a hover from Playwright marked it focused, but the page screenshot drew no highlight)
                const focused = async () => (await ctx.win.locator('.context-view .monaco-menu:visible .action-item.focused .action-label').first().textContent({ timeout: 1000 }).catch(() => ''))?.trim();
                if (!await ctx.win.locator('.context-view .monaco-menu:visible').count()) await ctx.pose({ menu: { row: 'Contoso', x: 400 } });
                await ctx.win.mouse.move(1000, 900);
                for (let i = 0; i < 25 && await focused() !== 'Show Unloaded Projects'; i++) await ctx.win.keyboard.press('ArrowDown');
            },
            expect: [{
                id: '3.11/entry-highlighted',
                check: async ctx => {
                    const focused = ctx.win.locator('.context-view .monaco-menu:visible .action-item.focused .action-label');
                    const text = (await focused.first().textContent({ timeout: 2000 }).catch(() => ''))?.trim();
                    return { ok: text === 'Show Unloaded Projects', detail: text };
                },
            }],
            capture: {
                file: 'site/assets/images/solution.png', box: { x: 40, y: 40, width: 700, height: 720 }, allow: ['menu'], panel: 'closed',
                shows: async ctx => [{ name: 'the solution menu', locator: ctx.win.locator('.context-view .monaco-menu .action-label', { hasText: /^Show Unloaded Projects$/ }) }],
            },
        },
        {
            id: '3.12', title: 'Show Unloaded Projects shows the others as (unloaded); Hide Unloaded Projects hides them again', budget: 90,
            tour: { do: 'Click **Show Unloaded Projects**; then the solution menu > **Hide Unloaded Projects**.', expect: 'Shop.Api, Shop.Generators, Shop.Storefront, Shop.Worker and the three test projects show as "(unloaded)", then are gone again.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                const entry = ctx.win.locator('.context-view .monaco-menu:visible .action-label', { hasText: /^Show Unloaded Projects$/ }).first();
                if (await entry.isVisible().catch(() => false)) await entry.click();
                else await ctx.L.contextMenu(ctx.win, tree, 'Contoso', ['Show Unloaded Projects']);
                await ctx.waitFor(async () => (await rowNames(tree)).includes('Shop.Worker (unloaded)'), 20);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'tests']);
                ctx.state.shown = await ctx.waitFor(async () => { const all = await rowNames(tree); return [...HIDDEN, ...HIDDEN_TESTS].every(n => all.includes(`${n} (unloaded)`)); }, 20);
                ctx.state.shownRows = await rowNames(tree);
                await ctx.L.contextMenu(ctx.win, tree, 'Contoso', ['Hide Unloaded Projects']);
            },
            expect: [
                { id: '3.12/shown-unloaded', check: async ctx => ({ ok: !!ctx.state.shown, detail: json(ctx.state.shownRows) }) },
                {
                    id: '3.12/hidden-again',
                    check: async ctx => {
                        const tree = await ctx.tree();
                        const ok = await ctx.waitFor(async () => !(await rowNames(tree)).some(r => r.endsWith('(unloaded)')), 20);
                        return { ok, detail: json(await rowNames(tree)) };
                    },
                },
            ],
        },
        {
            id: '3.13', title: 'Clean-up: Contoso.slnx open again, Shop.slnf gone', budget: 120, cleanup: '3.9',
            tour: { do: 'Run **.NET: Open Solution...**, pick **Contoso.slnx**; delete Shop.slnf.', expect: 'The solution row says Contoso with every project.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                await fresh(ctx);
                await openSolution(ctx, 'Contoso.slnx');
                const tree = await ctx.tree();
                await ctx.waitFor(async () => !(await solutionRowText(tree)).includes('of 9 projects'), 60);
                rmSync(ctx.at('Shop.slnf'), { force: true });
            },
            expect: [{
                id: '3.13/whole-solution',
                check: async ctx => {
                    const tree = await ctx.tree();
                    await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                    const ok = await ctx.waitFor(async () => { const all = await rowNames(tree); return HIDDEN.every(n => all.includes(n)) && !(await solutionRowText(tree)).includes('of 9'); }, 30);
                    return { ok: ok && !existsSync(ctx.at('Shop.slnf')), detail: `${await solutionRowText(tree)} ${json(await rowNames(tree))}` };
                },
            }],
        },
        {
            id: '3.14', title: 'Worker.cs with a change not saved yet; src open', budget: 90,
            tour: { do: 'Open **Worker.cs**, type `// draft` at its end (not saved); expand **Contoso** > **src**.', expect: 'Worker.cs is dirty in the editor.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                await fresh(ctx);
                ctx.state.settings = existsSync(ctx.at('.vscode/settings.json')) ? readFileSync(ctx.at('.vscode/settings.json'), 'utf8') : undefined;
                await quickOpen(ctx, WORKER);
                // into the editor's text first: right after Quick Open the keys at times reached no editor (run 1 of 3, 2026-12-23)
                await ctx.win.locator('.editor-group-container.active .monaco-editor .view-lines').first().click();
                await ctx.win.keyboard.press('Control+End');
                await ctx.win.keyboard.type('// draft');
                await ctx.win.locator('.tabs-container .tab.active.dirty', { hasText: 'Worker.cs' }).waitFor({ timeout: 10000 });
                const tree = await ctx.tree();
                await collapseAll(ctx, tree);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                // nothing selected (Ctrl+click takes a row out of the selection): 3.15 selects its two projects with Ctrl+click
                for (const name of (await tree.locator('.tree-node.selected .node-name').allTextContents()).map(t => t.trim())) {
                    await ctx.L.rowByName(tree, name).locator('.node-name').click({ modifiers: ['ControlOrMeta'] });
                }
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [{
                id: '3.14/dirty',
                check: async ctx => {
                    const ok = await ctx.waitFor(async () => await ctx.win.locator('.tabs-container .tab.active.dirty', { hasText: 'Worker.cs' }).count() > 0, 10);
                    return { ok, detail: json(await ctx.L.editorTabs(ctx.win)) };
                },
            }],
        },
        {
            id: '3.15', title: 'Ctrl+click two projects, Unload Project asks about the unsaved file; Don\'t Save; Reload Project loads both again', budget: 180,
            tour: {
                do: 'Ctrl+click **Shop.Generators** and **Shop.Worker**, right-click > **Unload Project**, answer **Don\'t Save**; right-click > **Reload Project**.',
                expect: 'The question says Shop.Worker has unsaved changes in 1 file; both show "(unloaded)", Worker.cs closes unchanged on disk; Reload Project loads both again.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                const row = name => ctx.L.rowByName(tree, name);
                await ctx.hold(1);
                // Ctrl+click both: a plain click on a project also opens it a moment later (TreeNode.tsx), which the GIF should not show
                await row('Shop.Generators').locator('.node-name').click({ modifiers: ['ControlOrMeta'] });
                await row('Shop.Worker').locator('.node-name').click({ modifiers: ['ControlOrMeta'] });
                const selected = async () => (await tree.locator('.tree-node.selected .node-name').allTextContents()).map(t => t.trim());
                if (!await ctx.waitFor(async () => { const now = await selected(); return now.includes('Shop.Generators') && now.includes('Shop.Worker'); }, 10, 200)) throw new Error(`selected ${json(await selected())}`);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Generators', ['Unload Project']);
                const question = await ctx.L.modal(ctx.win, 20);
                ctx.state.question = question?.text ?? '';
                await ctx.hold(2);
                if (question) await question.press(question.buttons.find(b => /Don't Save/i.test(b)));
                ctx.state.unloaded = await ctx.waitFor(async () => { const all = await rowNames(tree); return all.includes('Shop.Generators (unloaded)') && all.includes('Shop.Worker (unloaded)'); }, 30);
                ctx.state.tabs = await ctx.L.editorTabs(ctx.win);
                await ctx.win.mouse.move(1000, 600);
                await ctx.hold(2);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Generators (unloaded)', ['Reload Project']);
                await ctx.waitFor(async () => { const all = await rowNames(tree); return all.includes('Shop.Generators') && all.includes('Shop.Worker'); }, 30);
                await ctx.L.mouseOffTree(ctx.win, tree);
                await ctx.win.mouse.move(1000, 600);
                await ctx.hold(2);
            },
            expect: [
                { id: '3.15/asks-about-the-file', check: async ctx => ({ ok: /Shop\.Worker has unsaved changes in 1 file/.test(ctx.state.question ?? ''), detail: ctx.state.question }) },
                {
                    id: '3.15/unloaded-file-unchanged',
                    check: async ctx => {
                        const unchanged = readFileSync(ctx.at(WORKER), 'utf8') === sampleFile(ctx, WORKER);
                        return { ok: !!ctx.state.unloaded && !(ctx.state.tabs ?? []).includes('Worker.cs') && unchanged, detail: `unloaded ${ctx.state.unloaded}, tabs ${json(ctx.state.tabs)}, unchanged ${unchanged}` };
                    },
                },
                {
                    id: '3.15/reloaded',
                    check: async ctx => {
                        const tree = await ctx.tree();
                        const ok = await ctx.waitFor(async () => { const all = await rowNames(tree); return all.includes('Shop.Generators') && all.includes('Shop.Worker') && !all.some(r => r.endsWith('(unloaded)')); }, 30);
                        return { ok, detail: json(await rowNames(tree)) };
                    },
                },
            ],
            capture: {
                // (the C# server keeps the projects it has loaded: its notification offers Reload Window)
                file: 'docs/images/unload-reload.gif', panel: 'closed', allow: ['toast'],
                shows: async ctx => [{ name: 'Shop.Worker loaded', locator: ctx.L.rowByName(await ctx.tree(), 'Shop.Worker') }],
            },
        },
        {
            id: '3.16', title: 'Clean-up: the workspace settings as before, no .vs folder', budget: 60, cleanup: '3.14',
            tour: { do: '(the sample as it was: the settings the unload changed put back, .vs deleted)', expect: 'The workspace settings are as before the unload.' },
            run: async ctx => {
                await fresh(ctx);
                if (ctx.state.settings !== undefined) writeFileSync(ctx.at('.vscode/settings.json'), ctx.state.settings);
                await removeWhenFree(ctx, ctx.at('.vs'));
            },
            expect: [{
                id: '3.16/settings-back',
                check: async ctx => ({ ok: !existsSync(ctx.at('.vs')) && (ctx.state.settings === undefined || readFileSync(ctx.at('.vscode/settings.json'), 'utf8') === ctx.state.settings), detail: existsSync(ctx.at('.vscode/settings.json')) ? readFileSync(ctx.at('.vscode/settings.json'), 'utf8') : '(none)' }),
            }],
        },
    ],
};
