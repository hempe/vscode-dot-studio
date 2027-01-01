// Chapter 3, part c: the rest of the solution filters (check-solution-filters.mjs, moved in nearly as it was: its assertions recorded with
// ctx.record). Shop.slnf (Shop.Web, Shop.Core) opened again: two unloaded projects reloaded at once (the .slnf file not touched), Load
// Direct Dependencies, Save As Solution Filter... (Web.slnf), the build of a filter, Reload Window, Unload of a project with an unsaved
// file (Cancel, then Don't Save). Then the C# extension's side (the check's own second start; here the chapter's C# server): Shop.slnf
// opened from a server that has more projects offers Reload Window (#64), the new server loads only the filter's projects, Ctrl+Shift+B
// builds only them, F12 across them, no Problems of a project left out (full-solution analysis), a hidden project reloaded stays after
// Reload Window. The last step opens Contoso.slnx again and takes every file of these steps out.
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fresh, json, quickOpen, recorded, removeWhenFree, rowNames, sampleText } from '../steps-lib.mjs';
import { HOST, completedLoads, loadedExactly, loadsAfter } from '../helpers/host-loads.mjs';

const SHOP_SLNF = JSON.stringify({ solution: { path: 'Contoso.slnx', projects: ['src\\Shop.Web\\Shop.Web.csproj', 'src\\Shop.Core\\Shop.Core.csproj'] } }, null, 2) + '\n';
// The C# steps' Shop.slnf: the same two projects in another order. The session of a filter (what was loaded or unloaded since it opened)
// is remembered while the file stays the same: 3.34 reloaded two projects of the first Shop.slnf; the C# steps start from the file's own two
// projects, as the check's second start did
const SHOP_SLNF_CS = JSON.stringify({ solution: { path: 'Contoso.slnx', projects: ['src\\Shop.Core\\Shop.Core.csproj', 'src\\Shop.Web\\Shop.Web.csproj'] } }, null, 2) + '\n';
const OTHERS = ['Shop.Api', 'Shop.Generators', 'Shop.Storefront', 'Shop.Worker', 'Shop.Core.NUnitTests', 'Shop.Core.Tests', 'Shop.Core.XUnit2Tests'];
const PRODUCT = 'src/Shop.Core/Catalog/Product.cs';
const warn = (ns, cls) => `namespace ${ns};\n\npublic class ${cls}\n{\n    public void Run()\n    {\n        int unused;\n    }\n}\n`;
/** The C# steps' files: a warning in Shop.Core and in Shop.Worker (left out by the filter), a use of Shop.Core in Shop.Web */
const CSHARP_FILES = {
    'src/Shop.Core/Catalog/CoreWarning.cs': warn('Shop.Core.Catalog', 'CoreWarning'),
    'src/Shop.Worker/WorkerWarning.cs': warn('Shop.Worker', 'WorkerWarning'),
    'src/Shop.Web/UsesCore.cs': 'using Shop.Core.Catalog;\n\nnamespace Shop.Web;\n\npublic class UsesCore\n{\n    public ProductDto? Dto { get; set; }\n}\n',
};
const FULL_SOLUTION = { 'dotnet.backgroundAnalysis.compilerDiagnosticsScope': 'fullSolution', 'dotnet.backgroundAnalysis.analyzerDiagnosticsScope': 'fullSolution' };

const total = ctx => (readFileSync(ctx.at('Contoso.slnx'), 'utf8').match(/<Project /g) ?? []).length;
const solutionText = async ctx => (await ctx.L.rowByName(await ctx.tree(), 'Contoso').innerText({ timeout: 2000 }).catch(() => '')).replace(/\s+/g, ' ').trim();
const names = async ctx => rowNames(await ctx.tree());
const openAll = async ctx => { const tree = await ctx.tree(); await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']); await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'tests']); await ctx.L.settle(ctx.win, tree, 1000); };
async function openSolution(ctx, name) {
    await ctx.L.runCommand(ctx.win, '.NET: Open Solution...');
    await ctx.L.pickQuick(ctx.win, new RegExp(`^${name.replace(/\./g, '\\.')}`), 30);
}
/** Developer: Reload Window, until the window shows the Solution Explorer again (the page is the same Playwright page after a reload) */
async function reloadWindow(ctx) {
    await ctx.L.runCommand(ctx.win, 'Developer: Reload Window');
    await ctx.win.waitForLoadState('domcontentloaded');
    // the old workbench goes first: until the Solution Explorer answers in the new one
    await ctx.waitFor(async () => (await ctx.L.rows(await ctx.tree())).length > 0, 60, 1000);
}
/** VS Code's logs of this run whose file names contain `namePart` (the C# extension's: 'C#'), every session (lib-refactor.mjs logText) */
function logText(ctx, namePart) {
    const out = [];
    const walk = dir => {
        for (const entry of existsSync(dir) ? readdirSync(dir) : []) {
            const full = join(dir, entry);
            if (statSync(full).isDirectory()) walk(full);
            else if (entry.includes(namePart) && entry.endsWith('.log')) out.push(readFileSync(full, 'utf8'));
        }
    };
    walk(join(ctx.ws.work, 'profile', 'logs'));
    return out.join('\n');
}
/** The C# steps' files, written again when a reset after a failed step took them out (3.40 writes them first) */
function csharpFiles(ctx) {
    for (const [path, text] of Object.entries(CSHARP_FILES)) if (!existsSync(ctx.at(path))) writeFileSync(ctx.at(path), text);
    // and the C# steps' Shop.slnf and full-solution analysis (a reset after a failed 3.40 put the first ones back: Windows CI 51709236308)
    if (!existsSync(ctx.at('Shop.slnf')) || readFileSync(ctx.at('Shop.slnf'), 'utf8') !== SHOP_SLNF_CS) writeFileSync(ctx.at('Shop.slnf'), SHOP_SLNF_CS);
    const settings = existsSync(settingsPath(ctx)) ? JSON.parse(readFileSync(settingsPath(ctx), 'utf8') || '{}') : {};
    if (Object.entries(FULL_SOLUTION).some(([key, value]) => settings[key] !== value)) writeFileSync(settingsPath(ctx), json({ ...settings, ...FULL_SOLUTION }));
}
const serverFilter = ctx => ctx.at('.vs', 'Contoso', 'Contoso.slnf');
const settingsPath = ctx => ctx.at('.vscode', 'settings.json');

/** The server's project system lines of the C# logs (the C# extensions' and vscode-roslyn-host's "C# Language Server.log") */
const projectLog = ctx => logText(ctx, 'C#').split('\n').filter(line => line.includes('LanguageServerProjectSystem')).join('\n');
const SHOP_PROJECTS = ['Shop.Core.csproj', 'Shop.Web.csproj'];
const RELOAD_OFFER = /keeps the projects it has loaded until the window reloads/;

/**
 * 3.40 with the host (helpers/host-loads.mjs): Shop.slnf opened, the host's server restarts with Shop.Core and Shop.Web, nothing is
 * written for it (no dotnet.defaultSolution, no .vs filter) and nothing offered; after Reload Window its first load is the two again
 */
async function openFilterWithHost(ctx) {
    await fresh(ctx);
    for (const [path, text] of Object.entries(CSHARP_FILES)) writeFileSync(ctx.at(path), text);
    const settings = ctx.state.settings ? JSON.parse(ctx.state.settings) : {};
    writeFileSync(settingsPath(ctx), json({ ...settings, ...FULL_SOLUTION }));
    writeFileSync(ctx.at('Shop.slnf'), SHOP_SLNF_CS);
    const before = completedLoads(projectLog(ctx));
    await ctx.L.clearToasts(ctx.win);
    await openSolution(ctx, 'Shop.slnf');
    ctx.record('shop-opens', await ctx.waitFor(async () => (await solutionText(ctx)).includes(`Shop (2 of ${total(ctx)} projects)`), 30, 250), await solutionText(ctx));
    ctx.record('server-loads-filter-projects', await ctx.waitFor(() => loadedExactly(loadsAfter(projectLog(ctx), before), SHOP_PROJECTS), 180, 1000), json(loadsAfter(projectLog(ctx), before)));
    const written = JSON.parse(readFileSync(settingsPath(ctx), 'utf8') || '{}');
    ctx.record('nothing-written', !('dotnet.defaultSolution' in written) && !existsSync(serverFilter(ctx)), json(written));
    // the host restarted its server with the two: nothing to offer (the C# extensions' notice comes within seconds of the open; none in 5 s)
    const offered = await ctx.waitFor(async () => (await ctx.L.toasts(ctx.win)).some(text => RELOAD_OFFER.test(text)), 5, 250);
    ctx.record('nothing-offered', !offered, json(await ctx.L.toasts(ctx.win)));
    const beforeReload = completedLoads(projectLog(ctx));
    await reloadWindow(ctx);
    ctx.record('after-reload-shop', await ctx.waitFor(async () => (await solutionText(ctx)).includes(`Shop (2 of ${total(ctx)} projects)`), 30, 250), await solutionText(ctx));
    // the new server's first load: the two (the host waits for our projects, opensWorkspace; no load of all nine first)
    await ctx.waitFor(() => completedLoads(projectLog(ctx)) > beforeReload, 180, 1000);
    const afterReload = loadsAfter(projectLog(ctx), beforeReload);
    ctx.record('new-server-projects', loadedExactly(afterReload.slice(0, 1), SHOP_PROJECTS), json(afterReload));
}

/** 3.44 with the host: Reload Project of Shop.Worker restarts the server with the three, nothing offered; the same after Reload Window */
async function reloadWorkerWithHost(ctx) {
    await fresh(ctx);
    csharpFiles(ctx);
    const tree = await ctx.tree();
    const three = [...SHOP_PROJECTS, 'Shop.Worker.csproj'];
    await ctx.L.contextMenu(ctx.win, tree, 'Contoso', ['Show Unloaded Projects']);
    await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
    await ctx.waitFor(async () => (await names(ctx)).includes('Shop.Worker (unloaded)'), 15, 250);
    await ctx.L.clearToasts(ctx.win);
    const before = completedLoads(projectLog(ctx));
    await ctx.L.contextMenu(ctx.win, tree, 'Shop.Worker (unloaded)', ['Reload Project']);
    ctx.record('three-of-n', await ctx.waitFor(async () => (await solutionText(ctx)).includes(`Shop (3 of ${total(ctx)} projects)`), 20, 250), await solutionText(ctx));
    ctx.record('server-loads-with-worker', await ctx.waitFor(() => loadedExactly(loadsAfter(projectLog(ctx), before), three), 120, 1000), json(loadsAfter(projectLog(ctx), before)));
    const offered = await ctx.waitFor(async () => (await ctx.L.toasts(ctx.win)).some(text => /until the window reloads/.test(text)), 2, 250);
    ctx.record('no-reload-offered', !offered, json(await ctx.L.toasts(ctx.win)));
    const beforeReload = completedLoads(projectLog(ctx));
    await reloadWindow(ctx);
    ctx.record('still-three-after-reload', await ctx.waitFor(async () => (await solutionText(ctx)).includes(`Shop (3 of ${total(ctx)} projects)`), 30, 250), await solutionText(ctx));
    await ctx.waitFor(() => completedLoads(projectLog(ctx)) > beforeReload, 180, 1000);
    ctx.record('new-server-with-worker', loadedExactly(loadsAfter(projectLog(ctx), beforeReload).slice(0, 1), three), json(loadsAfter(projectLog(ctx), beforeReload)));
    await ctx.L.expandPath(ctx.win, await ctx.tree(), ['Contoso', 'src']);
    ctx.record('worker-loaded', await ctx.waitFor(async () => (await names(ctx)).includes('Shop.Worker'), 15, 250), json(await names(ctx)));
    ctx.record('slnf-unchanged', readFileSync(ctx.at('Shop.slnf'), 'utf8') === SHOP_SLNF_CS, readFileSync(ctx.at('Shop.slnf'), 'utf8'));
}

export default {
    id: 3, title: 'Building', from: 'checkpoint-2',
    leaves: 'Contoso built (Debug), as the sample: no broken file, no x64, no solution filter, every project loaded',
    steps: [
        {
            id: '3.34', title: 'Shop.slnf opened again; Ctrl+click two unloaded projects, Reload Project: both load, the .slnf file untouched', budget: 150,
            tour: {
                do: 'Add Shop.slnf again and open it; solution menu > **Show Unloaded Projects**; click **Shop.Generators (unloaded)**, Ctrl+click **Shop.Worker (unloaded)**, right-click > **Reload Project**.',
                expect: 'Both load and can be expanded; the row says "Shop (4 of 9 projects)"; Shop.slnf is unchanged (the session changes, not the file).',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                await fresh(ctx);
                ctx.state.settings = existsSync(settingsPath(ctx)) ? readFileSync(settingsPath(ctx), 'utf8') : undefined;
                writeFileSync(ctx.at('Shop.slnf'), SHOP_SLNF);
                await openSolution(ctx, 'Shop.slnf');
                const tree = await ctx.tree();
                if (!await ctx.waitFor(async () => (await solutionText(ctx)).includes(`Shop (2 of ${total(ctx)} projects)`), 60)) throw new Error(`the filter did not open: ${await solutionText(ctx)}`);
                await ctx.L.contextMenu(ctx.win, tree, 'Contoso', ['Show Unloaded Projects']);
                await ctx.waitFor(async () => (await names(ctx)).includes('Shop.Worker (unloaded)'), 15, 250);
                await openAll(ctx);
                await ctx.L.rowByName(tree, 'Shop.Generators (unloaded)').click();
                await ctx.L.rowByName(tree, 'Shop.Worker (unloaded)').click({ modifiers: ['ControlOrMeta'] });
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Worker (unloaded)', ['Reload Project']);
                const loaded = await ctx.waitFor(async () => { const shown = await names(ctx); return shown.includes('Shop.Worker') && shown.includes('Shop.Generators'); }, 20, 250);
                await ctx.L.settle(ctx.win, tree, 1000);
                const worker = await ctx.L.rowInfo(tree, 'Shop.Worker');
                const generators = await ctx.L.rowInfo(tree, 'Shop.Generators');
                ctx.record('both-load', loaded, json(await names(ctx)));
                ctx.record('both-expandable', !!worker?.expandable && !!generators?.expandable, json({ worker, generators }));
                ctx.record('row-says-4', (await solutionText(ctx)).includes(`Shop (4 of ${total(ctx)} projects)`), await solutionText(ctx));
                ctx.record('slnf-unchanged', readFileSync(ctx.at('Shop.slnf'), 'utf8') === SHOP_SLNF, readFileSync(ctx.at('Shop.slnf'), 'utf8'));
            },
            expect: recorded(['both-load', 'both-expandable', 'row-says-4', 'slnf-unchanged']),
        },
        {
            id: '3.35', title: 'Shop.Core unloaded; Load Direct Dependencies on Shop.Web loads it again', budget: 90,
            tour: { do: 'Right-click **Shop.Core** > **Unload Project**; right-click **Shop.Web** > **Load Direct Dependencies**.', expect: 'Shop.Core shows "(unloaded)", then loads again.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                await openAll(ctx);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Core', ['Unload Project']);
                ctx.record('core-unloaded', await ctx.waitFor(async () => (await names(ctx)).includes('Shop.Core (unloaded)'), 15, 250), json(await names(ctx)));
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Load Direct Dependencies']);
                const back = await ctx.waitFor(async () => { const shown = await names(ctx); return shown.includes('Shop.Core') && !shown.includes('Shop.Core (unloaded)'); }, 20, 250);
                ctx.record('direct-dependencies', back, json(await names(ctx)));
            },
            expect: recorded(['core-unloaded', 'direct-dependencies']),
        },
        {
            id: '3.36', title: 'Save As Solution Filter... writes Web.slnf (paths relative) and the row says "Web (4 of 9 projects)"', budget: 90,
            tour: { do: 'Solution menu > **Save As Solution Filter...**, save as Web.slnf.', expect: 'Web.slnf lists the four loaded projects relative to the solution, the solution relative to the filter; the row says "Web (4 of 9 projects)".', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                const tree = await ctx.tree();
                const web = ctx.at('Web.slnf');
                await ctx.L.contextMenu(ctx.win, tree, 'Contoso', ['Save As Solution Filter...']);
                await ctx.L.answerFileDialog(ctx.win, web);
                const { ok, text } = await ctx.file('Web.slnf', t => { try { return !!JSON.parse(t).solution; } catch { return false; } }, 20);
                ctx.record('web-written', ok, web);
                const filter = ok ? JSON.parse(text) : {};
                const projects = (filter.solution?.projects ?? []).map(p => p.replace(/\\/g, '/')).sort();
                const expected = ['src/Shop.Core/Shop.Core.csproj', 'src/Shop.Generators/Shop.Generators.csproj', 'src/Shop.Web/Shop.Web.csproj', 'src/Shop.Worker/Shop.Worker.csproj'];
                ctx.record('projects-relative', json(projects) === json(expected), text);
                ctx.record('solution-relative', filter.solution?.path === 'Contoso.slnx', text);
                ctx.record('row-says-web', await ctx.waitFor(async () => (await solutionText(ctx)).includes(`Web (4 of ${total(ctx)} projects)`), 15, 250), await solutionText(ctx));
            },
            expect: recorded(['web-written', 'projects-relative', 'solution-relative', 'row-says-web']),
        },
        {
            id: '3.37', title: 'Build of the filtered solution builds a .slnf', budget: 300,
            tour: { do: 'Solution menu > **Build**.', expect: 'The terminal runs dotnet build of a .slnf (the temporary build filter).', doc: 'docs/solution-explorer.md#solution-filters' },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.contextMenu(ctx.win, tree, 'Contoso', ['Build']);
                // Everything the terminal showed while polling: on Windows the build output scrolls the command line out of view quickly
                const pattern = /dotnet(\.exe)? build[^\n]*\.slnf/i;
                let text = '';
                await ctx.waitFor(async () => { text += ' ' + (await ctx.L.terminalText(ctx.win)).replace(/\n/g, ''); return pattern.test(text); }, 60, 250);
                // Not seen while polling: the command line is in the terminal's scrollback (terminalBuffer: the whole buffer)
                if (!pattern.test(text)) text += ' ' + (await ctx.L.terminalBuffer(ctx.app, ctx.win)).replace(/\n/g, '');
                ctx.record('build-slnf', pattern.test(text), text.slice(0, 600));
                // the build to its end (the next step reloads the window)
                await ctx.waitFor(async () => /\d+ Error\(s\)|Build FAILED|Terminal will be reused|Build succeeded/i.test(text += ' ' + await ctx.L.terminalText(ctx.win)), 240, 1000);
            },
            expect: recorded(['build-slnf']),
        },
        {
            id: '3.38', title: 'After Reload Window the filter is open again', budget: 150,
            tour: { do: 'Run **Developer: Reload Window**.', expect: 'The Solution Explorer opens Web.slnf again: "Web (4 of 9 projects)".', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                await fresh(ctx);
                await reloadWindow(ctx);
                ctx.record('filter-after-reload', await ctx.waitFor(async () => / \(\d+ of \d+ projects\)/.test(await solutionText(ctx)), 30, 250), await solutionText(ctx));
                ctx.note(`after the reload the row says "${await solutionText(ctx)}"`);
            },
            expect: recorded(['filter-after-reload']),
        },
        {
            id: '3.39', title: 'Unload of Shop.Core with Product.cs changed: Cancel keeps it; Don\'t Save unloads it, the file unchanged', budget: 150,
            tour: {
                do: 'Open **Product.cs** and type a line (not saved); right-click **Shop.Core** > **Unload Project**, **Cancel**; again, **Don\'t Save**.',
                expect: 'The question names Shop.Core\'s unsaved file; Cancel leaves Shop.Core loaded and the editor dirty; Don\'t Save unloads Shop.Core without a second prompt, closes the tab, the file on disk unchanged.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const win = ctx.win;
                const original = readFileSync(ctx.at(PRODUCT), 'utf8');
                await quickOpen(ctx, PRODUCT);
                ctx.record('product-opens', (await ctx.L.editorTabs(win)).includes('Product.cs'), json(await ctx.L.editorTabs(win)));
                await win.locator('.editor-group-container.active .monaco-editor .view-lines').first().click();
                await win.keyboard.press('Control+End');
                await win.keyboard.type('// changed\n');
                const tab = win.locator('.tabs-container .tab', { hasText: 'Product.cs' }).first();
                const dirty = () => tab.evaluate(e => e.classList.contains('dirty')).catch(() => false);
                ctx.record('editor-dirty', await ctx.waitFor(dirty, 15, 250), await tab.evaluate(e => e.className).catch(() => ''));
                await openAll(ctx);
                const tree = await ctx.tree();
                await ctx.L.contextMenu(win, tree, 'Shop.Core', ['Unload Project']);
                let question = await ctx.L.modal(win, 8);
                ctx.record('unload-asks', !!question && /Shop\.Core has unsaved changes in 1 file/.test(question.text), question?.text);
                if (question) await question.press('Cancel');
                // Cancel changes nothing: Shop.Core stays loaded for 1.5 s (no state to wait for)
                const unloadedEarly = await ctx.waitFor(async () => !(await names(ctx)).includes('Shop.Core'), 1.5, 250);
                ctx.record('cancel-stays-loaded', !unloadedEarly && (await names(ctx)).includes('Shop.Core'), json(await names(ctx)));
                ctx.record('editor-stays-dirty', (await ctx.L.editorTabs(win)).includes('Product.cs') && await dirty(), json(await ctx.L.editorTabs(win)));
                await ctx.L.contextMenu(win, tree, 'Shop.Core', ['Unload Project']);
                question = await ctx.L.modal(win, 8);
                ctx.record('asks-again', !!question, question?.text);
                if (question) await question.press("Don't Save");
                const second = await ctx.L.modal(win, 4);
                ctx.record('no-second-prompt', !second, second?.text);
                if (second) await second.press('Cancel');
                ctx.record('core-unloaded', await ctx.waitFor(async () => { const shown = await names(ctx); return shown.includes('Shop.Core (unloaded)') || !shown.includes('Shop.Core'); }, 15, 250), json(await names(ctx)));
                ctx.record('tab-closed', await ctx.waitFor(async () => !(await ctx.L.editorTabs(win)).includes('Product.cs'), 15, 250), json(await ctx.L.editorTabs(win)));
                ctx.record('file-unchanged', readFileSync(ctx.at(PRODUCT), 'utf8') === original, readFileSync(ctx.at(PRODUCT), 'utf8').slice(-200));
            },
            expect: recorded(['product-opens', 'editor-dirty', 'unload-asks', 'cancel-stays-loaded', 'editor-stays-dirty', 'asks-again', 'no-second-prompt', 'core-unloaded', 'tab-closed', 'file-unchanged']),
        },
        {
            id: '3.40', title: 'C#: Shop.slnf opened from a server that has more projects: the server gets the filter; Reload Window is offered (#64)', budget: 420,
            tour: {
                do: 'Add CoreWarning.cs (Shop.Core), WorkerWarning.cs (Shop.Worker), UsesCore.cs (Shop.Web) and full-solution analysis; open **Shop.slnf**; click **Reload Window** in the notification.',
                expect: 'The C# server opens .vs/Contoso/Contoso.slnf with Shop.Web and Shop.Core; a notification offers Reload Window (the running server keeps its projects); after it the new server loads Shop.Web and Shop.Core, not Shop.Worker; the row says "Shop (2 of 9 projects)".',
                doc: 'docs/solution-explorer.md',
            },
            run: HOST ? openFilterWithHost : async ctx => {
                await fresh(ctx);
                for (const [path, text] of Object.entries(CSHARP_FILES)) writeFileSync(ctx.at(path), text);
                const settings = ctx.state.settings ? JSON.parse(ctx.state.settings) : {};
                writeFileSync(settingsPath(ctx), json({ ...settings, ...FULL_SOLUTION }));
                writeFileSync(ctx.at('Shop.slnf'), SHOP_SLNF_CS);
                const filter = serverFilter(ctx);
                const before = logText(ctx, 'C#').split(`Loading ${filter}`).length;
                // the Reload Window notification may come (and go) while the steps below wait for the log: watched from now on. An information
                // toast hides after about 10 s in a window that has the focus (Windows CI run 51719489300: seen, then gone before the click;
                // Xvfb's window has no focus, the toast stays): what it showed is kept, the click goes to the notification center if need be
                const OFFER = /keeps the projects it has loaded until the window reloads/;
                let offered = '';
                const watching = ctx.waitFor(async () => {
                    const toast = ctx.win.locator('.notification-toast, .notifications-center .notification-list-item').filter({ hasText: OFFER }).first();
                    if (await toast.count().catch(() => 0) > 0 && await toast.getByRole('button', { name: 'Reload Window' }).count().catch(() => 0) === 1) {
                        offered = (await toast.innerText({ timeout: 1000 }).catch(() => 'Reload Window')).replace(/\s+/g, ' ').trim();
                        return true;
                    }
                    return false;
                }, 120, 250).catch(() => false);
                await openSolution(ctx, 'Shop.slnf');
                ctx.record('shop-opens', await ctx.waitFor(async () => (await solutionText(ctx)).includes(`Shop (2 of ${total(ctx)} projects)`), 30, 250), await solutionText(ctx));
                // A filter's left-out projects are unloaded projects, which the language server gets as its own filter of the loaded ones
                // (.vs/Contoso/Contoso.slnf, as for Unload Project), without a question
                ctx.record('server-opens-filter', await ctx.waitFor(() => logText(ctx, 'C#').split(`Loading ${filter}`).length > before, 180, 1000), logText(ctx, 'C#').split('\n').slice(-6).join('\n'));
                const { text } = await ctx.file('.vs/Contoso/Contoso.slnf', t => { try { return !!JSON.parse(t).solution; } catch { return false; } }, 20);
                let serverProjects = [];
                try { serverProjects = JSON.parse(text).solution.projects.map(p => p.replace(/\\/g, '/')).sort(); } catch { /* not written */ }
                ctx.record('server-filter-projects', json(serverProjects) === json(['src/Shop.Core/Shop.Core.csproj', 'src/Shop.Web/Shop.Web.csproj']), json(serverProjects));
                // #64: the running server only adds projects: it keeps the others until the window reloads, which a notification offers
                await watching;
                ctx.record('reload-offered', !!offered, offered || json(await ctx.L.toasts(ctx.win)));
                const loads = logText(ctx, 'C#').split(`Loading ${filter}`).length;
                // Reload Window of the notification: its toast, else the notification center's entry (as a user who missed the toast)
                let reload = ctx.win.locator('.notification-toast').filter({ hasText: OFFER }).getByRole('button', { name: 'Reload Window' }).first();
                if (offered && !await reload.isVisible().catch(() => false)) {
                    await ctx.L.runCommand(ctx.win, 'Notifications: Show Notifications');
                    reload = ctx.win.locator('.notifications-center .notification-list-item').filter({ hasText: OFFER }).getByRole('button', { name: 'Reload Window' }).first();
                    await reload.waitFor({ timeout: 10000 }).catch(() => {});
                }
                if (offered && await reload.isVisible().catch(() => false)) await reload.click();
                else await ctx.L.runCommand(ctx.win, 'Developer: Reload Window');
                await ctx.win.waitForLoadState('domcontentloaded');
                await ctx.waitFor(async () => (await ctx.L.rows(await ctx.tree())).length > 0, 60, 1000);
                ctx.record('after-reload-shop', await ctx.waitFor(async () => (await solutionText(ctx)).includes(`Shop (2 of ${total(ctx)} projects)`), 30, 250), await solutionText(ctx));
                // The new server's load of the filter, from its start: the projects it loads are listed until "Completed (re)load"
                const since = () => logText(ctx, 'C#').split(`Loading ${filter}`).slice(loads).join('\n');
                ctx.record('new-server-loads-filter', await ctx.waitFor(() => /Completed \(re\)load of \d+ project/.test(since()), 180, 1000), logText(ctx, 'C#').split('\n').slice(-6).join('\n'));
                const loaded = [...since().matchAll(/Successfully completed load of (\S+)/g)].map(m => m[1].replace(/^.*[\\/]/, '')).sort();
                ctx.record('new-server-projects', loaded.includes('Shop.Core.csproj') && loaded.includes('Shop.Web.csproj') && !loaded.includes('Shop.Worker.csproj'), json(loaded));
            },
            expect: recorded(HOST
                ? ['shop-opens', 'server-loads-filter-projects', 'nothing-written', 'nothing-offered', 'after-reload-shop', 'new-server-projects']
                : ['shop-opens', 'server-opens-filter', 'server-filter-projects', 'reload-offered', 'after-reload-shop', 'new-server-loads-filter', 'new-server-projects']),
        },
        {
            id: '3.41', title: 'C#: Ctrl+Shift+B builds a filter of Shop.Core and Shop.Web only', budget: 300,
            tour: { do: 'Press **Ctrl+Shift+B**.', expect: 'The build task builds a .slnf of Shop.Core and Shop.Web; 0 errors; no project line of Shop.Worker or the tests.', doc: 'docs/solution-explorer.md#solution-filters' },
            run: async ctx => {
                await fresh(ctx);
                csharpFiles(ctx);
                await ctx.win.locator('.part.editor').first().click({ position: { x: 600, y: 300 } });
                await ctx.win.keyboard.press('Control+Shift+b');
                let text = '';
                const done = await ctx.waitFor(async () => { text += '\n' + await ctx.L.terminalText(ctx.win); return /\d+ Error\(s\)|Build FAILED|Terminal will be reused/.test(text); }, 240, 500);
                // The build filter the task builds (its command line): the projects it lists are what is built. Windows names the program
                // `C:\Program Files\dotnet\dotnet.EXE`: the extension is matched in any case
                const filterPath = /dotnet(?:\.exe)? build (\S+\.slnf)/i.exec(text.replace(/\n/g, ''))?.[1];
                let filterProjects = [];
                try { filterProjects = JSON.parse(readFileSync(filterPath, 'utf8')).solution.projects.map(p => p.replace(/\\/g, '/')).sort(); } catch { /* gone or not found */ }
                ctx.record('builds-filter', done && json(filterProjects) === json(['src/Shop.Core/Shop.Core.csproj', 'src/Shop.Web/Shop.Web.csproj']), `${filterPath} ${json(filterProjects)} ${text.slice(-600)}`);
                ctx.record('zero-errors', /\b0 Error\(s\)/.test(text), text.slice(-600));
                const built = [...new Set([...text.matchAll(/^\s*([\w.]+) -> /gm)].map(m => m[1]))];
                ctx.record('no-left-out-projects', built.length > 0 && !built.some(name => /Shop\.Worker|Tests$/.test(name)), json(built));
            },
            expect: recorded(['builds-filter', 'zero-errors', 'no-left-out-projects']),
        },
        {
            id: '3.42', title: 'C#: F12 on ProductDto in Shop.Web opens Shop.Core\'s Product.cs', budget: 150,
            tour: { do: 'In **UsesCore.cs** put the cursor on **ProductDto**, press **F12**.', expect: 'Product.cs of Shop.Core opens.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                await fresh(ctx);
                csharpFiles(ctx);
                const { cursorOnName } = await import('../../lib-refactor.mjs');
                const active = async () => (await ctx.win.locator('.tabs-container .tab.active .label-name').first().textContent({ timeout: 1000 }).catch(() => ''))?.trim();
                let landed = false;
                for (let attempt = 1; attempt <= 6 && !landed; attempt++) {
                    await cursorOnName(ctx.win, ctx.ws, 'src/Shop.Web/UsesCore.cs', 'public ProductDto? Dto', 'ProductDto');
                    await ctx.win.keyboard.press('F12');
                    // (the server may still be loading: up to 15 s per try)
                    landed = await ctx.waitFor(async () => await active() === 'Product.cs', 15, 500);
                }
                ctx.record('f12-across-projects', landed, json(await ctx.L.editorTabs(ctx.win)));
            },
            expect: recorded(['f12-across-projects']),
        },
        {
            id: '3.43', title: 'C#: the Problems panel has Shop.Core\'s warning from the server and none of Shop.Worker, which the filter leaves out', budget: 180,
            tour: { do: 'Open the Problems panel (**Ctrl+Shift+M**), filter by CoreWarning.cs, then WorkerWarning.cs.', expect: 'CS0168 of CoreWarning.cs is listed; nothing of WorkerWarning.cs.', doc: 'docs/solution-explorer.md' },
            run: async ctx => {
                await fresh(ctx);
                csharpFiles(ctx);
                const win = ctx.win;
                await win.keyboard.press('Control+Shift+m');
                // The panel's list draws only the rows in view: its filter narrows it to one file's entries
                const filter = win.locator('.part.panel .viewpane-filter input, .part.panel .markers-panel-action-filter input').first();
                const rows = () => win.locator('.markers-panel .monaco-list-row').allTextContents().catch(() => []);
                // the filter applies a moment after the text changes: until no file row of the other file is left
                const problems = async (file, other) => {
                    await filter.fill(file);
                    await ctx.waitFor(async () => !(await rows()).some(row => row.startsWith(other)), 5, 250);
                    return rows();
                };
                // the server's own entry (the build's names the project file): its full-solution analysis has run
                const live = rows => rows.some(row => /CS0168/.test(row) && !/\.csproj\]/.test(row));
                // vscode-roslyn-host reads its own diagnosticsScope, not Microsoft's dotnet.backgroundAnalysis.* names: no full-solution
                // analysis here (the host's gap, being fixed: gaps2)
                if (HOST) ctx.knownIssue('core-warning-listed', 'host: diagnostics scope', 'vscode-roslyn-host does not read dotnet.backgroundAnalysis.*DiagnosticsScope');
                ctx.record('core-warning-listed', await ctx.waitFor(async () => live(await problems('CoreWarning.cs', 'WorkerWarning.cs')), 120, 500), json(await problems('CoreWarning.cs', 'WorkerWarning.cs')));
                // the server analyses project by project; before #64's Reload Window Shop.Worker's came within a second of Shop.Core's: none
                // may come within 5 s
                // only WorkerWarning.cs's own file row counts: when the filter had not applied within problems()'s 5 s, CoreWarning.cs's rows
                // were still listed and counted as Shop.Worker's (a local run, 2026-12-30: the list was [] once the filter applied)
                const workerRows = async () => (await problems('WorkerWarning.cs', 'CoreWarning.cs')).filter(row => row.startsWith('WorkerWarning.cs'));
                const workerShowed = await ctx.waitFor(async () => (await workerRows()).length > 0, 5, 500);
                ctx.record('no-worker-warning', !workerShowed, json(await problems('WorkerWarning.cs', 'CoreWarning.cs')));
                await filter.fill('');
                await win.keyboard.press('Control+Shift+m');
            },
            expect: recorded(['core-warning-listed', 'no-worker-warning']),
        },
        {
            id: '3.44', title: 'C#: Reload Project of the hidden Shop.Worker: "Shop (3 of 9)", no Reload Window offered; it stays after Reload Window', budget: 240,
            tour: {
                do: 'Solution menu > **Show Unloaded Projects**; right-click **Shop.Worker (unloaded)** > **Reload Project**; run **Developer: Reload Window**.',
                expect: 'The row says "Shop (3 of 9 projects)"; the server opens the filter with Shop.Worker, without the Reload Window notification; after the reload still 3 of 9 with Shop.Worker loaded; Shop.slnf unchanged.',
                doc: 'docs/solution-explorer.md',
            },
            run: HOST ? reloadWorkerWithHost : async ctx => {
                await fresh(ctx);
                csharpFiles(ctx);
                const tree = await ctx.tree();
                const filter = serverFilter(ctx);
                await ctx.L.contextMenu(ctx.win, tree, 'Contoso', ['Show Unloaded Projects']);
                await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                await ctx.waitFor(async () => (await names(ctx)).includes('Shop.Worker (unloaded)'), 15, 250);
                await ctx.L.clearToasts(ctx.win);
                const opens = logText(ctx, 'C#').split(`Loading ${filter}`).length;
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Worker (unloaded)', ['Reload Project']);
                ctx.record('three-of-n', await ctx.waitFor(async () => (await solutionText(ctx)).includes(`Shop (3 of ${total(ctx)} projects)`), 20, 250), await solutionText(ctx));
                // the server only gains a project: it opens the new filter, and no Reload Window is offered (none within 2 s)
                ctx.record('server-opens-with-worker', await ctx.waitFor(() => logText(ctx, 'C#').split(`Loading ${filter}`).length > opens, 30, 500), logText(ctx, 'C#').split('\n').slice(-4).join('\n'));
                const offered = await ctx.waitFor(async () => (await ctx.L.toasts(ctx.win)).some(text => /until the window reloads/.test(text)), 2, 250);
                ctx.record('no-reload-offered', !offered, json(await ctx.L.toasts(ctx.win)));
                await reloadWindow(ctx);
                ctx.record('still-three-after-reload', await ctx.waitFor(async () => (await solutionText(ctx)).includes(`Shop (3 of ${total(ctx)} projects)`), 30, 250), await solutionText(ctx));
                await ctx.L.expandPath(ctx.win, await ctx.tree(), ['Contoso', 'src']);
                ctx.record('worker-loaded', await ctx.waitFor(async () => (await names(ctx)).includes('Shop.Worker'), 15, 250), json(await names(ctx)));
                ctx.record('slnf-unchanged', readFileSync(ctx.at('Shop.slnf'), 'utf8') === SHOP_SLNF_CS, readFileSync(ctx.at('Shop.slnf'), 'utf8'));
            },
            expect: recorded(HOST
                ? ['three-of-n', 'server-loads-with-worker', 'no-reload-offered', 'still-three-after-reload', 'new-server-with-worker', 'worker-loaded', 'slnf-unchanged']
                : ['three-of-n', 'server-opens-with-worker', 'no-reload-offered', 'still-three-after-reload', 'worker-loaded', 'slnf-unchanged']),
        },
        {
            id: '3.45', title: 'Clean-up: Contoso.slnx open again (Reload Window: the server with every project), the filters and the added files gone', budget: 240, cleanup: '3.34',
            tour: { do: '(the sample as it was: Contoso.slnx opened, Shop.slnf, Web.slnf, the three .cs files and .vs deleted, the settings put back, the window reloaded)', expect: 'The solution row says Contoso with every project.' },
            run: async ctx => {
                await fresh(ctx);
                await openSolution(ctx, 'Contoso.slnx');
                await ctx.waitFor(async () => !/ of \d+ projects/.test(await solutionText(ctx)), 60, 500);
                for (const path of ['Shop.slnf', 'Web.slnf', ...Object.keys(CSHARP_FILES)]) rmSync(ctx.at(path), { force: true });
                if (ctx.state.settings !== undefined) writeFileSync(settingsPath(ctx), ctx.state.settings);
                if (readFileSync(ctx.at(PRODUCT), 'utf8') !== sampleText(ctx, PRODUCT)) writeFileSync(ctx.at(PRODUCT), sampleText(ctx, PRODUCT));
                // the C# server loaded only the filter's projects at its start: a new one with the whole solution
                await reloadWindow(ctx);
                await removeWhenFree(ctx, ctx.at('.vs'));
            },
            expect: [{
                id: '3.45/whole-solution',
                check: async ctx => {
                    const tree = await ctx.tree();
                    await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                    const ok = await ctx.waitFor(async () => { const all = await names(ctx); return OTHERS.slice(0, 4).every(n => all.includes(n)) && !/ of \d+ projects/.test(await solutionText(ctx)); }, 30, 250);
                    const left = ['Shop.slnf', 'Web.slnf', ...Object.keys(CSHARP_FILES)].filter(path => existsSync(ctx.at(path)));
                    return { ok: ok && left.length === 0, detail: `${await solutionText(ctx)} ${json(await names(ctx))} left ${json(left)}` };
                },
            }],
        },
    ],
};
