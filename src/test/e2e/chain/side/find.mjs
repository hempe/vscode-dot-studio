// Side tour S-find: how the extension finds and opens a solution. Lift and shift of check-finding-solutions.mjs (#142: solutions only in
// subfolders, two solutions and the pick, App.SLN, 100 projects, Create New Project... in an open folder and in an empty window, a
// multi-root workspace, a .csproj on the command line), check-open-solution-file.mjs (#103, #101, #136: a solution file opened as a file)
// and the Node folder part of check-open-without-solution.mjs. Each check(...) of the old checks is a ctx.record of the step doing its part.
//
// Fixtures -> how they enter the chain: the side tour starts in an empty folder (`from: 'empty'`, the folder Start) with a HOME of its
// own (dotnet new's templates, no user NuGet.Config). The old checks' folders of their own are layouts written into that folder by a step,
// then Developer: Reload Window (the old checks' start, and their second launch() "at the next start": the workspace state that remembers
// the solution survives a reload as it does a restart); each such step is a detour, so the folder is empty again afterwards. The parts
// that need another process start (a file passed on the command line without a folder, an empty window, a multi-root .code-workspace)
// start a short VS Code of their own (helpers/p1-find.mjs ownWindow: its own work folder and HOME), as the old part did, and close it.
// Already mapped elsewhere: the empty state and the first Create New Project... (chapter 1, 1.1-1.2), the temporary solution of loose
// projects (S-temporary-solution.1).
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { appFramework } from '../../frameworks.mjs';
import { absentFor, json, pickOpen, recorded, runIn } from '../steps-lib.mjs';
import { removeWhenFree } from '../helpers/p1-paths.mjs';
import {
    createNewProject, emptySolutionExplorer, ownWindow, project, reloadWindow, rootName, slnx, solutionFileIn, titles, waitForRoot, windowOn,
    windowTitle } from '../helpers/p1-find.mjs';

const ID = 'S-find';
const DOC = 'docs/solution-explorer.md#opening-solutions';
const toastText = async win => json(await win.locator('.notification-toast').allInnerTexts().catch(() => []));
/** The workspace's entries without the runner's own (.git) */
const entries = ctx => readdirSync(ctx.ws.folder).filter(name => name !== '.git').sort();

export default {
    id: ID, title: 'Finding and opening a solution', from: 'empty',
    launch: { ownHome: true },
    leaves: 'Start empty again (every step is a detour or works in a VS Code of its own)',
    steps: [
        {
            id: `${ID}.1`, title: 'An empty folder: no "No solution found" notification', budget: 120,
            tour: { do: 'Open an empty folder.', expect: 'The Solution Explorer shows its empty state; no notification.', doc: DOC },
            run: async ctx => {
                const tree = await emptySolutionExplorer(ctx, ctx.win, /Create New Project/);
                if (!tree) throw new Error('the Solution Explorer shows no empty state');
                const toast = await ctx.L.waitForToast(ctx.win, /No solution found/, 8);
                ctx.record('no-notification', !toast, toast && await toast.innerText({ timeout: 2000 }).catch(() => ''));
            },
            expect: recorded(['no-notification']),
        },
        {
            id: `${ID}.2`, title: '#142: solutions only in subfolders: a plain folder; Open Solution... lists both, the one picked opens again at the next start', budget: 300, detour: true,
            tour: {
                do: 'A folder with src/App.sln and samples/Demo.slnx (nothing at the root): open it; click **Open Solution...** in the Solution Explorer, pick **App.sln**; reload the window.',
                expect: 'The empty state "No solution in this folder" with Create New Project... and Open Solution..., no notification, no pick; Open Solution... lists both; App opens, and again after the reload without asking.',
                doc: DOC,
            },
            run: async ctx => {
                const { win, L } = ctx;
                mkdirSync(ctx.at('src'), { recursive: true });
                project(ctx.at('src'), 'App');
                L.writeSln({ folder: ctx.at('src') }, 'App.sln', { '': ['App/App.csproj'] });
                mkdirSync(ctx.at('samples'), { recursive: true });
                project(ctx.at('samples'), 'Demo');
                slnx(ctx.at('samples'), 'Demo.slnx', ['Demo/Demo.csproj']);
                await reloadWindow(ctx);
                const tree = await emptySolutionExplorer(ctx);
                const text = tree ? (await tree.locator('body').innerText({ timeout: 5000 })).replace(/\s+/g, ' ') : '';
                ctx.record('empty-state-no-solution', !!tree, text.slice(0, 200));
                ctx.record('create-and-open-buttons', !!tree
                    && await tree.getByRole('button', { name: 'Create New Project...' }).count() === 1
                    && await tree.getByRole('button', { name: 'Open Solution...' }).count() === 1, text.slice(0, 200));
                ctx.record('no-tree', !!tree && await tree.locator('.tree-node').count() === 0);
                // Nothing is to come: the pick and the notification came within seconds of the view showing before #142
                const toast = await L.waitForToast(win, /No solution found|Multiple Solution/, 8);
                ctx.record('no-notification', !toast, toast && await toast.innerText({ timeout: 2000 }).catch(() => ''));
                ctx.record('no-pick', await absentFor(ctx, pickOpen(ctx, win)), json(await L.quickItems(win, 0)));
                if (!tree) return;
                await tree.getByRole('button', { name: 'Open Solution...' }).click();
                const items = await ctx.waitFor(async () => (await L.quickItems(win)).some(i => /Browse/.test(i)), 15, 250) ? await L.quickItems(win) : [];
                ctx.record('open-solution-lists-both', items.some(i => /^App\.sln/.test(i)) && items.some(i => /^Demo\.slnx/.test(i)), json(items));
                await L.pickQuick(win, /^App\.sln/);
                ctx.record('picking-app-opens-it', await waitForRoot(ctx, win, 'App'));
                // the next start of the folder
                await reloadWindow(ctx);
                const again = await L.openSolutionExplorer(win);
                const ok = await ctx.waitFor(async () => await rootName(again) === 'App', 30, 250) && await absentFor(ctx, pickOpen(ctx, win));
                ctx.record('next-start-app-again', ok, await rootName(again));
            },
            expect: recorded(['empty-state-no-solution', 'create-and-open-buttons', 'no-tree', 'no-notification', 'no-pick', 'open-solution-lists-both', 'picking-app-opens-it', 'next-start-app-again']),
        },
        {
            id: `${ID}.3`, title: 'Two solutions: the pick "Multiple Solution Files Found", remembered at the next start; Open Solution... switches and Browse... opens one outside', budget: 360, detour: true,
            tour: {
                do: 'A folder with Alpha.slnx and Beta.slnx: open it and pick **Beta.slnx**; reload the window; **.NET: Open Solution...** > **Alpha.slnx**; **.NET: Open Solution...** > **Browse...** > Gamma.slnx outside the folder.',
                expect: 'The pick lists both; Beta opens, and again after the reload without asking; Open Solution... lists both (Beta "Open now") and Browse...; Alpha, then Gamma open.',
                doc: DOC,
            },
            run: async ctx => {
                const { win, L } = ctx;
                project(ctx.ws.folder, 'Alpha');
                project(ctx.ws.folder, 'Beta');
                slnx(ctx.ws.folder, 'Alpha.slnx', ['Alpha/Alpha.csproj']);
                slnx(ctx.ws.folder, 'Beta.slnx', ['Beta/Beta.csproj']);
                // a solution outside the workspace, for Browse... (deleted at the end: the detour only resets the workspace)
                const outside = join(ctx.ws.work, 'elsewhere');
                rmSync(outside, { recursive: true, force: true });
                mkdirSync(outside, { recursive: true });
                project(outside, 'Gamma');
                slnx(outside, 'Gamma.slnx', ['Gamma/Gamma.csproj']);
                try {
                    await reloadWindow(ctx);
                    // The pick comes when the Solution Explorer looks for the solution; the tab is clicked only when it did not show, and not
                    // while the pick is up (a click into the workbench closes a quick pick)
                    const tab = win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])');
                    await tab.waitFor({ timeout: 30000 });
                    const listed = async () => (await L.quickItems(win)).some(i => /Beta\.slnx/.test(i));
                    if (!await ctx.waitFor(listed, 15, 250) && (await tab.getAttribute('aria-expanded')) !== 'true') await tab.click();
                    const items = await ctx.waitFor(listed, 30, 250) ? await L.quickItems(win) : [];
                    const title = await win.locator('.quick-input-widget .quick-input-title').innerText().catch(() => '');
                    ctx.record('pick-lists-both', items.some(i => /^Alpha\.slnx/.test(i)) && items.some(i => /^Beta\.slnx/.test(i)), json(items));
                    ctx.record('titled-multiple-solution-files-found', /Multiple Solution Files Found/.test(title), title);
                    await L.pickQuick(win, /^Beta\.slnx/);
                    ctx.record('picking-beta-opens-it', await waitForRoot(ctx, win, 'Beta'));

                    await reloadWindow(ctx);
                    const tree = await L.openSolutionExplorer(win);
                    await L.settle(win, tree, 1500);
                    ctx.record('next-start-beta-again', await ctx.waitFor(async () => await rootName(tree) === 'Beta', 30, 250) && await absentFor(ctx, pickOpen(ctx, win)),
                        `${await rootName(tree)} ${json(await L.quickItems(win, 0))}`);
                    await L.runCommand(win, '.NET: Open Solution...');
                    const offered = await ctx.waitFor(async () => (await L.quickItems(win)).some(i => /Browse/.test(i)), 15, 250) ? await L.quickItems(win) : [];
                    ctx.record('open-solution-lists-both-and-browse', offered.some(i => /^Alpha\.slnx/.test(i)) && offered.some(i => /^Beta\.slnx.*Open now/.test(i)) && offered.some(i => /Browse\.\.\./.test(i)), json(offered));
                    await L.pickQuick(win, /^Alpha\.slnx/);
                    ctx.record('picking-alpha-switches', await waitForRoot(ctx, win, 'Alpha'));
                    await L.runCommand(win, '.NET: Open Solution...');
                    await L.pickQuick(win, /Browse\.\.\./);
                    await L.answerFileDialog(win, join(outside, 'Gamma.slnx'));
                    ctx.record('browse-opens-gamma', await waitForRoot(ctx, win, 'Gamma'));
                } finally {
                    // Gamma is the remembered solution now and opens again at every start while it exists: back to Alpha (deleted with the
                    // detour, so the next steps discover their own), then Gamma's folder, which Windows keeps busy while it is open (Windows
                    // CI 51734078654: Gamma stayed and S-find.4 and .5 opened it instead of App.SLN and Big.sln)
                    if (await waitForRoot(ctx, win, 'Gamma', 3)) {
                        await win.keyboard.press('Escape');
                        await L.runCommand(win, '.NET: Open Solution...');
                        await L.pickQuick(win, /^Alpha\.slnx/);
                        if (!await waitForRoot(ctx, win, 'Alpha')) ctx.note('could not switch back from Gamma to Alpha');
                    }
                    await removeWhenFree(ctx, outside).catch(error => ctx.note(error.message));
                }
            },
            expect: recorded(['pick-lists-both', 'titled-multiple-solution-files-found', 'picking-beta-opens-it', 'next-start-beta-again', 'open-solution-lists-both-and-browse', 'picking-alpha-switches', 'browse-opens-gamma']),
        },
        {
            id: `${ID}.15`, title: '#212: two solutions, Escape on the pick: the empty state; a changed project or solution file does not bring the pick back, a new solution file asks again', budget: 300, detour: true,
            tour: {
                do: 'A folder with One.slnx and Two.slnx: open it and press **Escape** on the pick; change Alpha.csproj and Two.slnx from outside; add Three.slnx; pick **Three.slnx**.',
                expect: 'Escape leaves the Solution Explorer empty; the changes refresh it without asking again; the new solution file brings the pick back with Three, which opens.',
                doc: DOC,
            },
            run: async ctx => {
                const { win, L } = ctx;
                project(ctx.ws.folder, 'Alpha');
                project(ctx.ws.folder, 'Beta');
                // solutions of their own names: S-find.3 left Alpha.slnx remembered for this workspace, which would open without a pick
                slnx(ctx.ws.folder, 'One.slnx', ['Alpha/Alpha.csproj']);
                slnx(ctx.ws.folder, 'Two.slnx', ['Beta/Beta.csproj']);
                await reloadWindow(ctx);
                const tab = win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])');
                await tab.waitFor({ timeout: 30000 });
                const listed = async () => (await L.quickItems(win)).some(i => /Two\.slnx/.test(i));
                if (!await ctx.waitFor(listed, 15, 250) && (await tab.getAttribute('aria-expanded')) !== 'true') await tab.click();
                ctx.record('pick-shows', await ctx.waitFor(listed, 30, 250), json(await L.quickItems(win)));
                // Escape where the pick has the focus (Windows CI, run 51767686614: an Escape that went elsewhere left it open): pressed
                // again in its input while it shows
                const pickShown = () => win.locator('.quick-input-widget').isVisible().catch(() => false);
                await win.keyboard.press('Escape');
                for (let i = 0; i < 3 && !await ctx.waitFor(async () => !await pickShown(), 3, 250); i++) {
                    ctx.note('the pick still shows after Escape: Escape in its input');
                    await win.locator('.quick-input-widget .quick-input-box input').click({ timeout: 2000 }).catch(() => {});
                    await win.keyboard.press('Escape');
                }
                ctx.record('escape-empty-state', !!await emptySolutionExplorer(ctx));
                // a project file and a solution file change: the tree refreshes; the pick must not come back
                const alpha = join(ctx.ws.folder, 'Alpha/Alpha.csproj');
                writeFileSync(alpha, readFileSync(alpha, 'utf8').replace('</Project>', '<!-- changed -->\n</Project>'));
                slnx(ctx.ws.folder, 'Two.slnx', ['Beta/Beta.csproj', 'Alpha/Alpha.csproj']);
                const back = await ctx.waitFor(pickShown, 10, 250);
                ctx.record('change-no-pick', !back, json(await L.quickItems(win, 0)));
                if (back) await win.keyboard.press('Escape');
                // a third solution appears: asked again, with it
                slnx(ctx.ws.folder, 'Three.slnx', ['Alpha/Alpha.csproj']);
                const again = await ctx.waitFor(async () => (await L.quickItems(win)).some(i => /^Three\.slnx/.test(i)), 30, 250);
                ctx.record('new-solution-asks-again', again, json(await L.quickItems(win)));
                if (again) await L.pickQuick(win, /^Three\.slnx/);
                ctx.record('picking-three-opens-it', await waitForRoot(ctx, win, 'Three'));
            },
            expect: recorded(['pick-shows', 'escape-empty-state', 'change-no-pick', 'new-solution-asks-again', 'picking-three-opens-it']),
        },
        {
            id: `${ID}.4`, title: 'App.SLN (upper-case extension) loads', budget: 180, detour: true,
            tour: { do: 'A folder with App.SLN and its project: open it.', expect: 'The Solution Explorer shows App with its project.', doc: DOC },
            run: async ctx => {
                project(ctx.ws.folder, 'App');
                ctx.L.writeSln(ctx.ws, 'App.SLN', { '': ['App/App.csproj'] });
                await reloadWindow(ctx);
                const tree = await ctx.L.openSolutionExplorer(ctx.win);
                ctx.record('opens-app-sln-upper', await ctx.waitFor(async () => await rootName(tree) === 'App', 60, 250), await rootName(tree));
                await ctx.L.expandPath(ctx.win, tree, ['App']);
                ctx.record('with-its-project', await ctx.waitFor(async () => await tree.locator('.tree-node.project').count() === 1, 30, 250));
            },
            expect: recorded(['opens-app-sln-upper', 'with-its-project']),
        },
        {
            id: `${ID}.5`, title: 'Scale: a solution with 100 projects loads, its folder and last project open within bounds', budget: 360, detour: true,
            tour: {
                do: 'A folder with Big.sln and 100 projects in the solution folder src: open it; expand **Big** > **src** and **Lib100**.',
                expect: 'The solution shows within 60 s of the start; src shows all 100 projects and Lib100 its file within 20 s each.',
                doc: 'docs/solution-explorer.md#large-solutions',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const count = 100;
                const tfm = appFramework();
                const libs = Array.from({ length: count }, (_, i) => `Lib${String(i + 1).padStart(3, '0')}`);
                for (const name of libs) {
                    mkdirSync(ctx.at('src', name), { recursive: true });
                    writeFileSync(ctx.at('src', name, `${name}.csproj`), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n</Project>\n`);
                    writeFileSync(ctx.at('src', name, 'Class1.cs'), `namespace ${name};\n\npublic class Class1 { }\n`);
                }
                L.writeSln(ctx.ws, 'Big.sln', { src: libs.map(name => `src/${name}/${name}.csproj`) });
                const started = Date.now();
                await reloadWindow(ctx);
                const tree = await L.openSolutionExplorer(win);
                const shown = await ctx.waitFor(async () => await rootName(tree) === 'Big', 120, 250);
                const loaded = (Date.now() - started) / 1000;
                ctx.record('solution-shows-in-time', shown && loaded < 60, `${loaded.toFixed(1)} s after the start (bound 60 s)`);
                const expandStart = Date.now();
                await L.expandPath(win, tree, ['Big', 'src']);
                const all = await ctx.waitFor(async () => (await tree.locator('.tree-node.project').count()) === count, 60, 250);
                const expanded = (Date.now() - expandStart) / 1000;
                ctx.record('src-shows-all-projects', all && expanded < 20, `${await tree.locator('.tree-node.project').count()} projects in ${expanded.toFixed(1)} s (bound 20 s)`);
                const projectStart = Date.now();
                await L.expandPath(win, tree, ['Lib100']);
                const files = await ctx.waitFor(async () => await L.rowByName(tree, 'Class1.cs').count() > 0, 60, 250);
                const opened = (Date.now() - projectStart) / 1000;
                ctx.record('last-project-opens', files && opened < 20, `${opened.toFixed(1)} s (bound 20 s)`);
                ctx.note(`${count} projects: solution shown ${loaded.toFixed(1)} s after the reload, src expanded in ${expanded.toFixed(1)} s, Lib100 in ${opened.toFixed(1)} s`);
            },
            expect: recorded(['solution-shows-in-time', 'src-shows-all-projects', 'last-project-opens']),
        },
        {
            id: `${ID}.6`, title: 'Create New Project... in an open folder: "Place solution and project in the same directory"', budget: 420, detour: true,
            tour: {
                do: 'In a folder without a solution (only notes.md): **.NET: Create New Project...**, **Console App**, name **Same**, tick **Place solution and project in the same directory**, **Create**.',
                expect: 'The location is the opened folder (on Windows with an upper-case drive letter); Same holds the solution and Same.csproj; the tree shows Same.',
                doc: DOC,
            },
            run: async ctx => {
                writeFileSync(ctx.at('notes.md'), '# notes\n');
                const location = await createNewProject(ctx, ctx.win, 'Same', { sameDirectory: true });
                // Visual Studio's spelling, not VS Code's c:\... (#65); the old check asked it only on Windows
                if (process.platform === 'win32') ctx.record('drive-letter-upper-case', /^[A-Z]:\\/.test(location), location);
                else ctx.notApplicable('drive-letter-upper-case', `a drive letter only on Windows (location ${location})`);
                const same = ctx.at('Same');
                ctx.record('same-directory-layout', await ctx.waitFor(() => !!solutionFileIn(same) && existsSync(join(same, 'Same.csproj')), 180, 1000), json(existsSync(same) ? readdirSync(same) : []));
                ctx.record('tree-switches-to-same', await waitForRoot(ctx, ctx.win, 'Same', 60));
            },
            expect: recorded(['drive-letter-upper-case', 'same-directory-layout', 'tree-switches-to-same']),
        },
        {
            id: `${ID}.7`, title: 'A folder without .NET (a Node project): Create New Project... cancelled, F5/Ctrl+F5 stay VS Code\'s; a solution turns the .NET features on', budget: 300, detour: true,
            tour: {
                do: 'A folder with package.json and index.js: open it; **.NET: Create New Project...**, **Cancel**; Ctrl+F5 and F5 in index.js; then `dotnet new sln -n Web --format slnx` in a terminal and Ctrl+F5 again.',
                expect: 'The wizard closes and nothing is created; no Error List; Ctrl+F5 and F5 open VS Code\'s debugger picker; with Web.slnx the Error List is there, Ctrl+F5 says "There is no startup project", the tree shows Web.',
                doc: 'docs/solution-explorer.md#without-a-solution',
            },
            run: async ctx => {
                const { win, L } = ctx;
                // the build outputs of the earlier steps' projects (Same/bin, Same/obj) outlive their detours (the reset keeps bin and obj):
                // the old check's folder had nothing but the Node project
                for (const name of entries(ctx)) if (name !== '.vscode') rmSync(ctx.at(name), { recursive: true, force: true });
                writeFileSync(ctx.at('package.json'), JSON.stringify({ name: 'web', version: '1.0.0', main: 'index.js', scripts: { start: 'node index.js' } }, null, 2));
                writeFileSync(ctx.at('index.js'), "console.log('hello');\n");
                await reloadWindow(ctx);
                /** The views of the panel: its tabs and those in its "Additional Views" menu (a narrow panel moves the last tabs there) */
                const panelViews = async () => {
                    const tabs = await win.locator('.part.panel .composite-bar .action-label').evaluateAll(l => l.map(e => e.getAttribute('aria-label') ?? ''));
                    const more = win.locator('.part.panel .composite-bar .action-label[aria-label="Additional Views"]').first();
                    if (!await more.isVisible().catch(() => false)) return tabs;
                    await more.click();
                    const menu = win.locator('.context-view .monaco-menu:visible').first();
                    if (!await menu.waitFor({ timeout: 5000 }).then(() => true, () => false)) return tabs;
                    const hidden = (await menu.locator('.action-label').allTextContents()).map(t => t.trim()).filter(Boolean);
                    await win.keyboard.press('Escape');
                    await menu.waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
                    return [...tabs.filter(label => label !== 'Additional Views'), ...hidden];
                };
                const hasErrorList = async () => (await panelViews()).some(label => /^Error List/.test(label));
                const showPanel = async () => {
                    if (!await win.locator('.part.panel').isVisible().catch(() => false)) await win.keyboard.press('Control+j');
                    await win.locator('.part.panel').waitFor({ state: 'visible', timeout: 8000 });
                    await win.locator('.part.panel .composite-bar .action-label').first().waitFor({ timeout: 8000 }).catch(() => {});
                };
                const empty = await emptySolutionExplorer(ctx, win, /Create New Project/);
                if (!empty) throw new Error('the Solution Explorer shows no empty state');

                await L.runCommand(win, '.NET: Create New Project...');
                const wizard = await L.findFrame(win, /Create a New Project/, 60);
                ctx.record('create-new-project-opens-wizard', !!wizard);
                const cancel = wizard?.getByRole('button', { name: 'Cancel', exact: true });
                if (cancel && await cancel.count()) await cancel.click();
                else await win.locator('.tabs-container .tab.active .tab-actions .action-label').first().click(); // the close button (codicon-close-small, no longer codicon-close)
                ctx.record('cancelled-wizard-closes', await ctx.waitFor(async () => !(await L.editorTabs(win)).some(t => /New Project/i.test(t)), 10, 250), json(await L.editorTabs(win)));
                const left = entries(ctx);
                ctx.record('nothing-created', left.includes('index.js') && left.includes('package.json') && left.every(name => ['.vscode', 'index.js', 'package.json'].includes(name)), left.join(','));

                await showPanel();
                ctx.record('no-error-list', !await hasErrorList(), json(await panelViews()));

                // Ctrl+F5 and F5 from the editor of index.js: VS Code's own (its debugger picker for a folder without launch.json)
                await win.keyboard.press('Control+p');
                await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
                await win.keyboard.type('index.js');
                await L.pickQuick(win, /^index\.js/, 15);
                await ctx.waitFor(async () => (await L.editorTabs(win)).includes('index.js'), 10, 250);
                for (const key of ['Control+F5', 'F5']) {
                    await L.clearToasts(win);
                    await win.locator('.editor-instance .view-lines').first().click();
                    await win.keyboard.press(key);
                    const picker = await L.quickInput(win, 10);
                    const text = picker ? (await picker.innerText()).replace(/\s+/g, ' ') : '';
                    const shinobi = await L.waitForToast(win, /There is no startup project|startup project/i, 3);
                    ctx.record('stays-vs-codes', !shinobi, `${key}: ${await toastText(win)}`);
                    ctx.record('debugger-picker-answers', !!picker || await win.locator('.debug-toolbar, .part.panel .repl').first().isVisible().catch(() => false), `${key}: ${text.slice(0, 300)}`);
                    await win.keyboard.press('Escape');
                    await win.locator('.quick-input-widget').waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
                }

                // A solution created in the folder turns the .NET features on
                const created = await runIn(ctx, 'dotnet', ['new', 'sln', '-n', 'Web', '--format', 'slnx'], { seconds: 120 });
                ctx.record('dotnet-new-sln-writes-web-slnx', existsSync(ctx.at('Web.slnx')), created.out);
                await showPanel();
                ctx.record('error-list-is-there', await ctx.waitFor(hasErrorList, 30, 500), json(await panelViews()));
                await L.clearToasts(win);
                await win.locator('.editor-instance .view-lines').first().click();
                await win.keyboard.press('Control+F5');
                ctx.record('ctrl-f5-is-the-extensions', !!await L.waitForToast(win, /There is no startup project/, 15), await toastText(win));
                await win.keyboard.press('Escape');
                const shown = await L.openSolutionExplorer(win);
                ctx.record('tree-shows-the-solution', await ctx.waitFor(async () => (await shown.locator('.tree-node').allInnerTexts()).some(t => t.trim() === 'Web'), 30, 500),
                    json(await shown.locator('.tree-node').allInnerTexts()));
            },
            expect: recorded(['create-new-project-opens-wizard', 'cancelled-wizard-closes', 'nothing-created', 'no-error-list', 'stays-vs-codes', 'debugger-picker-answers',
                'dotnet-new-sln-writes-web-slnx', 'error-list-is-there', 'ctrl-f5-is-the-extensions', 'tree-shows-the-solution']),
        },
        {
            id: `${ID}.8`, title: '#136: File > Open File... of a solution in another folder opens a new window on it; the running window keeps its folder, solution and unsaved editor', budget: 300, detour: true,
            tour: {
                do: 'With the solution Shop open and an unsaved Untitled editor: **File: Open File...** > App.sln of a folder elsewhere (with App.sln and Other.slnx); then **File: Open File...** > Shop/Shop.csproj.',
                expect: 'A second window opens on "elsewhere" with App (no pick); the running window keeps Start, Shop and its unsaved editor, App.sln\'s text tab is gone; Shop.csproj opens as text, no third window.',
                doc: DOC,
            },
            run: async ctx => {
                const { win, app, L } = ctx;
                project(ctx.ws.folder, 'Shop');
                slnx(ctx.ws.folder, 'Shop.slnx', ['Shop/Shop.csproj']);
                // The solution to open, beside the workspace, in a folder with two solutions
                const other = join(ctx.ws.work, 'elsewhere');
                rmSync(other, { recursive: true, force: true });
                mkdirSync(other, { recursive: true });
                project(other, 'App');
                project(other, 'Other');
                L.writeSln({ folder: other }, 'App.sln', { '': ['App/App.csproj'] });
                slnx(other, 'Other.slnx', ['Other/Other.csproj']);
                const folderName = ctx.ws.folder.split(/[\\/]/).pop();
                let opened;
                try {
                    await reloadWindow(ctx);
                    const tree = await L.openSolutionExplorer(win);
                    ctx.record('running-window-has-shop', await ctx.waitFor(async () => await rootName(tree) === 'Shop', 60, 250), await rootName(tree));
                    // An unsaved editor in the running window: no question, it stays
                    await win.keyboard.press('Control+n');
                    await ctx.waitFor(async () => /Untitled/.test(await win.locator('.tab.active').innerText({ timeout: 1000 }).catch(() => '')), 10, 250);
                    await win.keyboard.type('unsaved notes');

                    await L.runCommand(win, 'File: Open File...');
                    await L.answerFileDialog(win, join(other, 'App.sln'));
                    opened = await windowOn(ctx, app, 'elsewhere');
                    ctx.record('new-window-on-the-folder', !!opened && await windowTitle(opened) !== await windowTitle(win), await titles(app));
                    if (!opened) return;
                    ctx.record('two-windows', app.windows().length === 2, await titles(app));
                    ctx.record('no-question-in-running-window', !(await L.modal(win, 2)));
                    const newTree = await L.openSolutionExplorer(opened);
                    ctx.record('new-window-opens-app', await ctx.waitFor(async () => await rootName(newTree) === 'App', 60, 250), await rootName(newTree));
                    ctx.record('without-asking-which', await absentFor(ctx, pickOpen(ctx, opened, /Other/)));
                    ctx.record('running-window-keeps-folder', new RegExp(`\\b${folderName}\\b`).test(await windowTitle(win)), await windowTitle(win));
                    ctx.record('and-its-solution', await rootName(tree) === 'Shop', await rootName(tree));
                    ctx.record('text-tab-gone', await ctx.waitFor(async () => !(await L.editorTabs(win)).some(tab => /App\.sln/.test(tab)), 20, 250), json(await L.editorTabs(win)));
                    ctx.record('unsaved-editor-stays', (await L.editorTabs(win)).some(tab => /Untitled|unsaved notes/.test(tab)), json(await L.editorTabs(win)));

                    // A project file of the running window's own folder: text there, as a click in the Explorer
                    await win.bringToFront();
                    await L.runCommand(win, 'File: Open File...');
                    await L.answerFileDialog(win, ctx.at('Shop', 'Shop.csproj'));
                    ctx.record('project-file-opens-as-text', await ctx.waitFor(async () => (await L.editorTabs(win)).some(tab => /Shop\.csproj/.test(tab)), 20, 250), json(await L.editorTabs(win)));
                    // no third window may open: it would within a few seconds
                    const third = await ctx.waitFor(() => app.windows().length > 2, 5, 250);
                    ctx.record('no-new-window-for-it', !third && app.windows().length === 2, await titles(app));
                    ctx.record('running-window-still-has-shop', await rootName(tree) === 'Shop', await rootName(tree));
                } finally {
                    // the second window closed (Ctrl+Shift+W, then Playwright's close), the unsaved editor without saving
                    if (opened) {
                        await opened.keyboard.press('Control+Shift+w').catch(() => {});
                        if (!await ctx.waitFor(() => app.windows().length < 2, 10, 250)) await opened.close().catch(() => {});
                        await ctx.waitFor(() => app.windows().length < 2, 10, 250);
                    }
                    await L.runCommand(win, 'View: Revert and Close Editor').catch(() => {});
                    try { rmSync(other, { recursive: true, force: true, maxRetries: 5 }); } catch { /* held open (Windows): deleted first at the next run */ }
                }
            },
            expect: recorded(['running-window-has-shop', 'new-window-on-the-folder', 'two-windows', 'no-question-in-running-window', 'new-window-opens-app', 'without-asking-which',
                'running-window-keeps-folder', 'and-its-solution', 'text-tab-gone', 'unsaved-editor-stays', 'project-file-opens-as-text', 'no-new-window-for-it', 'running-window-still-has-shop']),
        },
        // --- the parts that need a start of their own (another command line, an empty window): a short VS Code each ------------------
        {
            id: `${ID}.9`, title: 'App.sln passed without a folder, in a folder with two solutions: the window reopens on the folder with App.sln, remembered at the next start (own VS Code)', budget: 360,
            tour: {
                do: 'Start VS Code with only App.sln of a folder that also has Other.slnx (`code App.sln`); start it again on the folder.',
                expect: 'The same window reopens on the folder with App and its project, no pick; the next start opens App again, no pick.',
                doc: DOC,
            },
            run: async ctx => {
                const prepare = ws => {
                    project(ws.folder, 'App');
                    project(ws.folder, 'Other');
                    ctx.L.writeSln(ws, 'App.sln', { '': ['App/App.csproj'] });
                    slnx(ws.folder, 'Other.slnx', ['Other/Other.csproj']);
                };
                await ownWindow(ctx, 'pair', async ({ app, relaunch }) => {
                    const { L } = ctx;
                    const opened = await windowOn(ctx, app, 'pair');
                    ctx.record('reopens-on-the-folder', !!opened, await titles(app));
                    if (!opened) return;
                    ctx.record('in-the-same-window', app.windows().length === 1, await titles(app));
                    const tree = await L.openSolutionExplorer(opened);
                    ctx.record('opens-app-sln', await ctx.waitFor(async () => await rootName(tree) === 'App', 60, 250), await rootName(tree));
                    ctx.record('without-asking-which', await absentFor(ctx, pickOpen(ctx, opened, /Other/)));
                    await L.expandPath(opened, tree, ['App']);
                    ctx.record('with-its-project', await tree.locator('.tree-node.project').count() === 1);
                    // the folder's next start: App.sln is remembered
                    const again = await relaunch();
                    const next = await L.openSolutionExplorer(again.win);
                    ctx.record('next-start-app-again', await ctx.waitFor(async () => await rootName(next) === 'App', 60, 250), await rootName(next));
                    ctx.record('still-without-pick', await absentFor(ctx, pickOpen(ctx, again.win, /Other/)));
                }, { prepare, open: () => null, options: ws => ({ args: [join(ws.folder, 'App.sln')] }) });
            },
            expect: recorded(['reopens-on-the-folder', 'in-the-same-window', 'opens-app-sln', 'without-asking-which', 'with-its-project', 'next-start-app-again', 'still-without-pick']),
        },
        {
            id: `${ID}.10`, title: 'An empty window where the extension runs: Show Error List needs a folder; File > Open File... on a solution asks about an unsaved editor, then reopens on its folder (own VS Code)', budget: 300,
            tour: {
                do: 'Start VS Code with only a text file; **.NET: Show Error List**; with an unsaved editor **File: Open File...** App.sln, **Cancel**; close it unsaved and open Other.slnx.',
                expect: '"Error List needs a folder" with Open Folder...; the question about the unsaved editor; Cancel keeps the empty window with App.sln as text; Other.slnx reopens the window on its folder with Other.',
                doc: DOC,
            },
            run: async ctx => {
                const prepare = ws => {
                    project(ws.folder, 'App');
                    project(ws.folder, 'Other');
                    ctx.L.writeSln(ws, 'App.sln', { '': ['App/App.csproj'] });
                    slnx(ws.folder, 'Other.slnx', ['Other/Other.csproj']);
                    writeFileSync(join(ws.work, 'notes.txt'), 'notes\n');
                };
                await ownWindow(ctx, 'later', async ({ app, win, ws }) => {
                    const { L } = ctx;
                    // the command activates the extension in this window first: on CI the toast took more than 20 s (run 51822019723), and
                    // twice none came in 60 s (runs 51822019723, 51841314562; locally it comes in a few seconds): run again when the first
                    // did not reach the extension, and look in the notification center too (a toast hides there after a while, or when more
                    // than three come at once)
                    let toast;
                    for (let attempt = 1; attempt <= 3 && !toast; attempt++) {
                        await L.runCommand(win, '.NET: Show Error List');
                        toast = await L.waitForNotification(win, /Error List needs a folder/, attempt === 1 ? 40 : 30);
                        if (!toast) ctx.note(`try ${attempt}: no "needs a folder" message; toasts ${JSON.stringify(await L.toasts(win))}`);
                    }
                    ctx.record('error-list-needs-a-folder', !!toast, await toastText(win));
                    ctx.record('offers-open-folder', !!toast && await toast.getByRole('button', { name: 'Open Folder...' }).count() === 1);
                    await win.keyboard.press('Escape');
                    await L.runCommand(win, 'Notifications: Clear All Notifications').catch(() => {});

                    await win.keyboard.press('Control+n');
                    await ctx.waitFor(async () => /Untitled/.test(await win.locator('.tab.active').innerText({ timeout: 1000 }).catch(() => '')), 10, 250);
                    await win.keyboard.type('unsaved notes');
                    await L.runCommand(win, 'File: Open File...');
                    await L.answerFileDialog(win, join(ws.folder, 'App.sln'));
                    const asked = await L.modal(win, 20);
                    ctx.record('unsaved-editor-asks-first', !!asked && /unsaved/.test(asked.text), asked?.text);
                    if (asked) await asked.press('Cancel');
                    // the window must NOT switch to the folder: it would within a few seconds
                    const switched = await ctx.waitFor(async () => /\blater\b/.test(await windowTitle(win)) || app.windows().length > 1, 4, 250);
                    ctx.record('cancel-stays-without-folder', !switched, await titles(app));
                    ctx.record('app-sln-open-as-text', (await L.editorTabs(win)).some(tab => /App\.sln/.test(tab)), json(await L.editorTabs(win)));
                    // the unsaved editor closed without saving
                    // (all editors closed, the question answered Don't Save: Revert and Close Editor closed the active App.sln and kept it)
                    await win.keyboard.press('Control+k');
                    await win.keyboard.press('Control+w');
                    const save = await L.modal(win, 5);
                    if (save) await save.press(save.buttons.find(label => /Don.t Save/.test(label)) ?? save.buttons[1]);
                    await ctx.waitFor(async () => (await L.editorTabs(win)).length === 0, 10, 250);

                    await L.runCommand(win, 'File: Open File...');
                    await L.answerFileDialog(win, join(ws.folder, 'Other.slnx'));
                    const opened = await windowOn(ctx, app, 'later');
                    ctx.record('slnx-reopens-on-its-folder', !!opened, await titles(app));
                    if (!opened) return;
                    const tree = await L.openSolutionExplorer(opened);
                    ctx.record('with-that-solution-other', await ctx.waitFor(async () => await rootName(tree) === 'Other', 60, 250), await rootName(tree));
                }, { prepare, open: () => null, options: ws => ({ args: [join(ws.work, 'notes.txt')] }) });
            },
            expect: recorded(['error-list-needs-a-folder', 'offers-open-folder', 'unsaved-editor-asks-first', 'cancel-stays-without-folder', 'app-sln-open-as-text', 'slnx-reopens-on-its-folder', 'with-that-solution-other']),
        },
        {
            id: `${ID}.11`, title: 'shinobi.solution.openFolderOfFile off: the solution file stays text; Show Error List says why and its button opens the folder (own VS Code)', budget: 300,
            tour: {
                do: 'With **shinobi.solution.openFolderOfFile** off, start VS Code with only App.sln; **.NET: Show Error List**; click **Open off**.',
                expect: 'App.sln stays open as text in an empty window; "Error List needs a folder" with a button that reopens the window on the folder with App.',
                doc: 'docs/settings.md',
            },
            run: async ctx => {
                const prepare = ws => {
                    project(ws.folder, 'App');
                    project(ws.folder, 'Other');
                    ctx.L.writeSln(ws, 'App.sln', { '': ['App/App.csproj'] });
                    slnx(ws.folder, 'Other.slnx', ['Other/Other.csproj']);
                };
                await ownWindow(ctx, 'off', async ({ app, win }) => {
                    const { L } = ctx;
                    await ctx.waitFor(async () => (await L.editorTabs(win)).some(tab => /App\.sln/.test(tab)), 20, 250);
                    // the window must NOT open the folder: it would within a few seconds
                    const switched = await ctx.waitFor(async () => /\boff\b/.test(await windowTitle(win)), 5, 250);
                    ctx.record('window-stays-without-folder', !switched, await titles(app));
                    ctx.record('app-sln-open-as-text', (await L.editorTabs(win)).some(tab => /App\.sln/.test(tab)), json(await L.editorTabs(win)));
                    await L.runCommand(win, '.NET: Show Error List');
                    const toast = await L.waitForToast(win, /Error List needs a folder/, 60);
                    ctx.record('error-list-says-it-needs-a-folder', !!toast);
                    const button = toast?.getByRole('button', { name: 'Open off' });
                    ctx.record('button-opens-the-folder', !!button && await button.count() === 1, toast ? await toast.innerText() : '');
                    if (!button || !await button.count()) return;
                    await button.click();
                    const opened = await windowOn(ctx, app, 'off');
                    ctx.record('button-reopens-on-the-folder', !!opened, await titles(app));
                    if (!opened) return;
                    const tree = await L.openSolutionExplorer(opened);
                    ctx.record('with-app-sln', await ctx.waitFor(async () => await rootName(tree) === 'App', 60, 250), await rootName(tree));
                }, { prepare, open: () => null, options: ws => ({ args: [join(ws.folder, 'App.sln')], userSettings: { 'shinobi.solution.openFolderOfFile': false } }) });
            },
            expect: recorded(['window-stays-without-folder', 'app-sln-open-as-text', 'error-list-says-it-needs-a-folder', 'button-opens-the-folder', 'button-reopens-on-the-folder', 'with-app-sln']),
        },
        {
            id: `${ID}.12`, title: 'Create New Project... in an empty window: the location is the home folder, the window opens the new solution\'s folder (own VS Code)', budget: 480,
            tour: {
                do: 'In an empty window: **.NET: Create New Project...**, **Console App**, name **Fresh**, **Create**.',
                expect: 'The location is the home folder; Fresh is created there; the window opens Fresh\'s folder and shows the solution Fresh.',
                doc: DOC,
            },
            run: async ctx => {
                await ownWindow(ctx, 'unused', async ({ app, win, home }) => {
                    const location = await createNewProject(ctx, win, 'Fresh');
                    ctx.record('location-is-home', location === home, `${location} (home ${home})`);
                    const dir = join(home, 'Fresh');
                    ctx.record('solution-created-there', await ctx.waitFor(() => !!solutionFileIn(dir) && existsSync(join(dir, 'Fresh', 'Fresh.csproj')), 180, 1000), json(existsSync(dir) ? readdirSync(dir) : []));
                    // the window opens the solution's folder (it reloads, or another window takes it)
                    const opened = await windowOn(ctx, app, 'Fresh');
                    ctx.record('window-opens-solution-folder', !!opened, await titles(app));
                    if (opened) ctx.record('shows-solution-fresh', await waitForRoot(ctx, opened, 'Fresh', 90));
                }, { open: () => null });
            },
            expect: recorded(['location-is-home', 'solution-created-there', 'window-opens-solution-folder', 'shows-solution-fresh']),
        },
        {
            id: `${ID}.13`, title: 'A multi-root workspace with the solution in the second folder: launch.json and tasks.json go there, F5 asks for a C# extension, Ctrl+F5 builds with its task (own VS Code)', budget: 480,
            tour: {
                do: 'Open a .code-workspace with the folders docs and code (Tool.slnx); pick **Tool** in the status bar\'s **Set Startup Project**; press F5.',
                expect: 'The solution of the second folder opens; code/.vscode gets launch.json with the Startup configuration and tasks.json, nothing in docs or beside the workspace file; F5 builds Tool.',
                doc: 'docs/run-and-debug.md',
            },
            run: async ctx => {
                const prepare = ws => {
                    const docs = join(ws.folder, 'docs');
                    const code = join(ws.folder, 'code');
                    mkdirSync(docs, { recursive: true });
                    writeFileSync(join(docs, 'readme.md'), '# docs\n');
                    mkdirSync(code, { recursive: true });
                    project(code, 'Tool');
                    slnx(code, 'Tool.slnx', ['Tool/Tool.csproj']);
                    writeFileSync(join(ws.folder, 'both.code-workspace'), JSON.stringify({ folders: [{ path: 'docs' }, { path: 'code' }] }, null, 2));
                };
                await ownWindow(ctx, 'multi', async ({ win, ws }) => {
                    const { L } = ctx;
                    const docs = join(ws.folder, 'docs');
                    const code = join(ws.folder, 'code');
                    const tree = await L.openSolutionExplorer(win);
                    ctx.record('second-folder-solution-opens', await ctx.waitFor(async () => await rootName(tree) === 'Tool', 30, 250), await rootName(tree));
                    await L.expandPath(win, tree, ['Tool']);
                    await L.settle(win, tree, 2000);
                    const launchJson = join(code, '.vscode', 'launch.json');
                    ctx.record('no-launch-json-before-f5', !existsSync(launchJson));
                    const item = win.locator('.statusbar-item[id$="shinobi.startupProject"]');
                    ctx.record('status-bar-offers-set-startup', await ctx.waitFor(async () => /Set Startup Project/.test(await item.innerText({ timeout: 1000 })), 30, 250), await item.innerText().catch(() => ''));
                    await item.click();
                    await L.pickQuick(win, /^Tool/, 60);
                    ctx.record('launch-json-in-second-folder', await ctx.waitFor(() => existsSync(launchJson), 60, 250));
                    const { ok: startup, text } = await L.waitForFileContent(launchJson, t => /"Startup"/.test(t) && /Tool/.test(t), { seconds: 30 });
                    ctx.record('startup-configuration-of-tool', startup, (text ?? '').slice(0, 300));
                    ctx.record('tasks-json-next-to-it', await ctx.waitFor(() => existsSync(join(code, '.vscode', 'tasks.json')), 30, 250));
                    ctx.record('nothing-in-first-folder', !existsSync(join(docs, '.vscode')) && !existsSync(join(ws.folder, '.vscode')));
                    // No C# extension here: F5 asks for one and starts nothing (since the first-run work); Ctrl+F5 runs without it and
                    // builds with the second folder's task. The click only puts the focus into the workbench: it times out here (the
                    // pointer lands on something that takes it), 2 s, not the default 30 s (each was 30 s of this step, 2026-12-26)
                    await win.locator('.part.sidebar').click({ position: { x: 150, y: 400 }, timeout: 2000 }).catch(() => {});
                    await win.keyboard.press('F5');
                    const ask = await L.modal(win, 30);
                    ctx.record('f5-asks-for-csharp', /C# extension/.test(ask?.text ?? ''), ask?.text);
                    if (ask) await ask.press('Cancel');
                    await win.locator('.part.sidebar').click({ position: { x: 150, y: 400 }, timeout: 2000 }).catch(() => {});
                    await win.keyboard.press('Control+F5');
                    const dll = join(code, 'Tool', 'bin', 'Debug', appFramework(), 'Tool.dll');
                    ctx.record('ctrl-f5-builds-with-second-folder-task', await ctx.waitFor(() => existsSync(dll), 240, 1000));
                }, { prepare, open: ws => join(ws.folder, 'both.code-workspace') });
            },
            expect: recorded(['second-folder-solution-opens', 'no-launch-json-before-f5', 'status-bar-offers-set-startup', 'launch-json-in-second-folder', 'startup-configuration-of-tool',
                'tasks-json-next-to-it', 'nothing-in-first-folder', 'f5-asks-for-csharp', 'ctrl-f5-builds-with-second-folder-task']),
        },
        {
            id: `${ID}.14`, title: 'A .csproj passed without a folder whose solution is one folder up: the window opens that folder with that solution (own VS Code)', budget: 300,
            tour: {
                do: 'Start VS Code with only repo/App/App.csproj (what a double-click with the --new-window launcher does); repo has App.sln listing it.',
                expect: 'The window opens on repo with the solution App and its project, not a "(not saved)" one, without a question.',
                doc: DOC,
            },
            run: async ctx => {
                const prepare = ws => {
                    project(ws.folder, 'App');
                    ctx.L.writeSln(ws, 'App.sln', { '': ['App/App.csproj'] });
                };
                await ownWindow(ctx, 'repo', async ({ app }) => {
                    const { L } = ctx;
                    const opened = await windowOn(ctx, app, 'repo');
                    ctx.record('opens-on-the-repository-folder', !!opened, await titles(app));
                    if (!opened) return;
                    const tree = await L.openSolutionExplorer(opened);
                    ctx.record('with-the-solution-app', await ctx.waitFor(async () => await rootName(tree) === 'App', 60, 250), await rootName(tree));
                    const body = await tree.locator('body').innerText();
                    ctx.record('not-a-temporary-solution', !/not saved/.test(body), body.slice(0, 200));
                    await L.expandPath(opened, tree, ['App']);
                    ctx.record('and-its-project', await tree.locator('.tree-node.project').count() === 1);
                    const question = await L.modal(opened, 1);
                    ctx.record('no-question-on-the-way', !question, question?.text);
                }, { prepare, open: () => null, options: ws => ({ args: [join(ws.folder, 'App', 'App.csproj')] }) });
            },
            expect: recorded(['opens-on-the-repository-folder', 'with-the-solution-app', 'not-a-temporary-solution', 'and-its-project', 'no-question-on-the-way']),
        },
    ],
};

