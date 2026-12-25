// Side tour S-fsharp-order: F# compile order, Visual Studio's way (docs/solution-explorer.md#f-compile-order), on src/__fixtures__/fsharp-order
// in a folder FsOrder without the preview on click (Order.slnx with the F# library FsOrder: Types.fs defines Shape, Geometry/Area.fs uses it,
// Report.fs uses Area; README.md is a None item). Its own folder (capture.sh opened it in the window for fsharp-order.gif), so a side tour.
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { below, json, quickOpen, recorded } from '../steps-lib.mjs';

const PROJECT = 'FsOrder/FsOrder.fsproj';
const compileItems = text => [...text.matchAll(/<Compile Include="([^"]+)"/g)].map(m => m[1]);
const sameOrder = wanted => text => json(compileItems(text)) === json(wanted);
const activeTab = ctx => ctx.win.locator('.tabs-container .tab.active .label-name').first().textContent().then(t => t.trim(), () => '');
const files = async tree => (await below(tree, 'FsOrder')).filter(n => n !== 'Dependencies');
const filesAre = (ctx, tree, wanted, seconds = 30) => ctx.waitFor(async () => json(await files(tree)) === json(wanted), seconds);
const project = ctx => readFileSync(ctx.at(PROJECT), 'utf8');

export default {
    id: 'S-fsharp-order', title: 'F# compile order', from: 'fsharp-order',
    leaves: 'FsOrder with Types.fs and README.md only (Report.fs and Geometry deleted)',
    steps: [
        {
            id: 'S-fsharp-order.1', title: "FsOrder's files show in compile order; the project file open", budget: 420,
            tour: {
                do: 'Build the solution once; expand **Order**, **FsOrder** and **Geometry**; open **FsOrder.fsproj**.',
                expect: 'FsOrder shows Types.fs, Geometry, Report.fs (the compile order), then README.md.',
                doc: 'docs/solution-explorer.md#f-compile-order',
            },
            run: async ctx => {
                // built beforehand, as capture.sh: the build in the next step only compiles
                await promisify(execFile)('dotnet', ['build', 'Order.slnx', '-v', 'q', '-nologo'], { cwd: ctx.ws.folder, maxBuffer: 16 * 1024 * 1024, timeout: 360000 });
                // the project file as the copy has it (retargeted): Alt+Up in .2 puts it back byte for byte
                ctx.state.original = project(ctx);
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Order', 'FsOrder', 'Geometry']);
                await quickOpen(ctx, 'FsOrder/FsOrder.fsproj');
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [{
                id: 'S-fsharp-order.1/compile-order',
                check: async ctx => {
                    const tree = await ctx.tree();
                    const ok = await ctx.waitFor(async () => json(await files(tree)) === json(['Types.fs', 'Geometry', 'Report.fs', 'README.md']), 30);
                    return { ok, detail: json(await files(tree)) };
                },
            }],
        },
        {
            id: 'S-fsharp-order.2', title: 'Move Down breaks the build, Alt+Up mends it; Add Below > New Item... puts Shapes.fs right below Types.fs', budget: 300,
            tour: {
                do: 'Right-click **Types.fs** > **Move Down**; **Ctrl+Shift+B**; select **Types.fs**, **Alt+Up**; right-click **Types.fs** > **Add Below** > **New Item...**, **Source File** "Shapes.fs", **Add**; back to the project file.',
                expect: 'Move Down puts Geometry\\Area.fs first and the build fails (Area.fs uses Shape); Alt+Up moves Types.fs back; Shapes.fs lands right below Types.fs, in the tree and in the project file.',
                doc: 'docs/solution-explorer.md#f-compile-order',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.hold(1);
                await ctx.L.contextMenu(ctx.win, tree, 'Types.fs', ['Move Down']);
                ctx.state.movedDown = (await ctx.file(PROJECT, sameOrder(['Geometry\\Area.fs', 'Types.fs', 'Report.fs']), 30)).ok;
                ctx.state.movedDownTree = await filesAre(ctx, tree, ['Geometry', 'Types.fs', 'Report.fs', 'README.md']);
                ctx.state.movedDownRows = json(await files(tree));
                await ctx.hold(1);
                await ctx.win.keyboard.press('Control+Shift+b');
                ctx.state.failed = await ctx.waitFor(async () => /FS0039|error FS/.test(await ctx.L.terminalText(ctx.win)), 120, 500);
                await ctx.hold(2);
                await ctx.L.rowByName(tree, 'Types.fs').click();
                await ctx.win.keyboard.press('Alt+ArrowUp');
                ctx.state.movedBack = (await ctx.file(PROJECT, sameOrder(['Types.fs', 'Geometry\\Area.fs', 'Report.fs']), 30)).ok;
                ctx.state.movedBackTree = await filesAre(ctx, tree, ['Types.fs', 'Geometry', 'Report.fs', 'README.md']);
                ctx.state.movedBackRows = json(await files(tree));
                ctx.state.asAtStart = (await ctx.file(PROJECT, text => text === ctx.state.original, 30)).ok;
                await ctx.hold(1);
                await ctx.L.contextMenu(ctx.win, tree, 'Types.fs', ['Add Below', 'New Item...']);
                const wizard = await ctx.L.findFrame(ctx.win, /Add New Item to/, 60);
                if (!wizard) throw new Error('the Add New Item wizard did not open');
                await wizard.locator('[role=listbox] [role=option]').filter({ hasText: /^Source File/ }).first().click();
                const name = wizard.locator('#name');
                // the template fills in its default name a moment after the click: typed over only once it is there
                await ctx.waitFor(async () => (await name.inputValue({ timeout: 1000 }).catch(() => '')) !== '', 10, 200);
                await name.click();
                await name.press(ctx.L.key('Control+a'));
                await name.pressSequentially('Shapes.fs', { delay: 30 });
                if (await name.inputValue() !== 'Shapes.fs') { ctx.note(`the name box read "${await name.inputValue()}": filled in`); await name.fill('Shapes.fs'); }
                await wizard.getByRole('button', { name: 'Add', exact: true }).click();
                await ctx.file(PROJECT, sameOrder(['Types.fs', 'Shapes.fs', 'Geometry\\Area.fs', 'Report.fs']), 30);
                // the new file opens a moment later: the project file's tab clicked after that
                await ctx.waitFor(async () => await activeTab(ctx) === 'Shapes.fs', 20, 200);
                await ctx.hold(1);
                await ctx.win.locator('.tabs-container .tab', { hasText: 'FsOrder.fsproj' }).first().click();
                await ctx.waitFor(async () => await activeTab(ctx) === 'FsOrder.fsproj', 10, 200);
                await ctx.win.mouse.move(1000, 350);
                await ctx.hold(2);
            },
            expect: [
                { id: 'S-fsharp-order.2/move-down', check: async ctx => ({ ok: !!ctx.state.movedDown, detail: 'the .fsproj did not list Geometry\\Area.fs first' }) },
                { id: 'S-fsharp-order.2/move-down-tree', check: async ctx => ({ ok: !!ctx.state.movedDownTree, detail: ctx.state.movedDownRows }) },
                { id: 'S-fsharp-order.2/build-fails', check: async ctx => ({ ok: !!ctx.state.failed, detail: (await ctx.L.terminalText(ctx.win)).slice(-400) }) },
                { id: 'S-fsharp-order.2/alt-up', check: async ctx => ({ ok: !!ctx.state.movedBack, detail: 'the .fsproj did not list Types.fs first again' }) },
                { id: 'S-fsharp-order.2/alt-up-tree', check: async ctx => ({ ok: !!ctx.state.movedBackTree, detail: ctx.state.movedBackRows }) },
                { id: 'S-fsharp-order.2/as-at-start', check: async ctx => ({ ok: !!ctx.state.asAtStart, detail: `${ctx.state.asAtStart ? '' : 'the .fsproj after Alt+Up differs from the start: '}${project(ctx)}` }) },
                {
                    id: 'S-fsharp-order.2/shapes-below-types',
                    check: async ctx => {
                        const { ok, text } = await ctx.file(PROJECT, sameOrder(['Types.fs', 'Shapes.fs', 'Geometry\\Area.fs', 'Report.fs']), 30);
                        const module = await ctx.file('FsOrder/Shapes.fs', /^module Shapes/, 30);
                        const tree = await ctx.tree();
                        const shown = await ctx.waitFor(async () => json(await files(tree)) === json(['Types.fs', 'Shapes.fs', 'Geometry', 'Report.fs', 'README.md']), 30);
                        return { ok: ok && module.ok && shown, detail: `${json(await files(tree))}; ${text}` };
                    },
                },
            ],
            capture: {
                file: 'docs/images/fsharp-order.gif', allow: ['toast'],
                shows: async ctx => [{ name: 'the project file in the editor', locator: ctx.win.locator('.tabs-container .tab.active', { hasText: 'FsOrder.fsproj' }) }],
            },
        },
        {
            id: 'S-fsharp-order.3', title: 'The compile-order entries in the menus: Add Above/Below and Move Up/Down where they apply', budget: 120,
            tour: {
                do: 'Right-click **Types.fs** (and point at **Add Above**), **Report.fs**, **README.md** and **Geometry**.',
                expect: 'Types.fs: Add Above, Add Below, Move Down, no Move Up; Add Above has New Item... and Existing Item...; Report.fs: Move Up, no Move Down; README.md (not compiled): none of them; Geometry: Move Up and Move Down.',
                doc: 'docs/solution-explorer.md#f-compile-order',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                const close = async () => {
                    await ctx.win.keyboard.press('Escape');
                    await ctx.waitFor(async () => await ctx.win.locator('.context-view .monaco-menu:visible').count() === 0, 5, 200);
                };
                const types = await ctx.L.menuLabels(ctx.win, tree, 'Types.fs'); await close();
                ctx.record('types-menu', ['Add Above', 'Add Below', 'Move Down'].every(l => types.includes(l)) && !types.includes('Move Up'), json(types));
                const above = await ctx.L.menuLabels(ctx.win, tree, 'Types.fs', 'Add Above'); await close(); await close();
                ctx.record('add-above-submenu', above.includes('New Item...') && above.includes('Existing Item...'), json(above));
                const report = await ctx.L.menuLabels(ctx.win, tree, 'Report.fs'); await close();
                ctx.record('report-menu', report.includes('Move Up') && !report.includes('Move Down'), json(report));
                const readme = await ctx.L.menuLabels(ctx.win, tree, 'README.md'); await close();
                ctx.record('readme-menu', !['Add Above', 'Move Up', 'Move Down'].some(l => readme.includes(l)), json(readme));
                const geometry = await ctx.L.menuLabels(ctx.win, tree, 'Geometry'); await close();
                ctx.record('geometry-menu', geometry.includes('Move Up') && geometry.includes('Move Down'), json(geometry));
            },
            expect: recorded(['types-menu', 'add-above-submenu', 'report-menu', 'readme-menu', 'geometry-menu']),
        },
        {
            id: 'S-fsharp-order.4', title: 'Cut Shapes.fs, Paste on Geometry: the file moves and keeps its place in the compile order (#26)', budget: 120,
            tour: {
                do: 'Select **Shapes.fs**, **Ctrl+X**; select **Geometry**, **Ctrl+V**.',
                expect: 'Shapes.fs moves into Geometry on disk; the .fsproj lists Geometry\\Shapes.fs above Geometry\\Area.fs; FsOrder shows Types.fs, Geometry, Report.fs, README.md.',
                doc: 'docs/solution-explorer.md#f-compile-order',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                const selected = async name => (await tree.locator('.tree-node.selected .node-name').allTextContents()).map(t => t.trim()).includes(name);
                await ctx.L.rowByName(tree, 'Shapes.fs').click();
                await ctx.waitFor(() => selected('Shapes.fs'), 10, 200);
                await ctx.win.keyboard.press(ctx.L.key('Control+x'));
                await ctx.L.rowByName(tree, 'Geometry').click();
                await ctx.waitFor(() => selected('Geometry'), 10, 200);
                await ctx.win.keyboard.press(ctx.L.key('Control+v'));
                ctx.record('moved-on-disk', await ctx.waitFor(() => existsSync(ctx.at('FsOrder/Geometry/Shapes.fs')) && !existsSync(ctx.at('FsOrder/Shapes.fs')), 30), `in Geometry ${existsSync(ctx.at('FsOrder/Geometry/Shapes.fs'))}, left at the top ${existsSync(ctx.at('FsOrder/Shapes.fs'))}`);
                const { ok } = await ctx.file(PROJECT, sameOrder(['Types.fs', 'Geometry\\Shapes.fs', 'Geometry\\Area.fs', 'Report.fs']), 30);
                ctx.record('fsproj-in-its-place', ok, json(compileItems(project(ctx))));
                ctx.record('tree-after-paste', await filesAre(ctx, tree, ['Types.fs', 'Geometry', 'Report.fs', 'README.md']), json(await files(tree)));
            },
            expect: recorded(['moved-on-disk', 'fsproj-in-its-place', 'tree-after-paste']),
        },
        {
            id: 'S-fsharp-order.5', title: 'Report.fs and Geometry selected, Delete: one question, both gone, the .fsproj lists Types.fs only (#26)', budget: 120,
            tour: {
                do: 'Click **Report.fs**, Ctrl+click **Geometry**, press **Delete**, answer **Delete**.',
                expect: 'One question for the 2 items; Report.fs and Geometry are gone from disk, the .fsproj and the tree.',
                doc: 'docs/solution-explorer.md#f-compile-order',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                const selectedNames = async () => (await tree.locator('.tree-node.selected .node-name').allTextContents()).map(t => t.trim());
                await ctx.L.rowByName(tree, 'Report.fs').click();
                await ctx.waitFor(async () => (await selectedNames()).includes('Report.fs'), 10, 200);
                await ctx.L.rowByName(tree, 'Geometry').click({ modifiers: ['ControlOrMeta'] });
                if (!await ctx.waitFor(async () => (await selectedNames()).length === 2, 10, 200)) throw new Error(`selected: ${json(await selectedNames())}`);
                await ctx.win.keyboard.press('Delete');
                const ask = await ctx.L.modal(ctx.win);
                ctx.record('asks-once', !!ask && /2/.test(ask.text), ask?.text ?? 'no question');
                if (ask) await ask.press('Delete');
                // without a trash (Xvfb, CI) VS Code asks to delete permanently
                const permanently = await ctx.L.modal(ctx.win, 3);
                if (permanently && /permanently/i.test(permanently.text)) await permanently.press(permanently.buttons.find(b => /Permanently/.test(b)) ?? 'Delete Permanently');
                ctx.record('gone-from-disk', await ctx.waitFor(() => !existsSync(ctx.at('FsOrder/Report.fs')) && !existsSync(ctx.at('FsOrder/Geometry')), 30), `Report.fs ${existsSync(ctx.at('FsOrder/Report.fs'))}, Geometry ${existsSync(ctx.at('FsOrder/Geometry'))}`);
                const { ok } = await ctx.file(PROJECT, sameOrder(['Types.fs']), 30);
                ctx.record('fsproj-types-only', ok, json(compileItems(project(ctx))));
                ctx.record('tree-types-readme', await filesAre(ctx, tree, ['Types.fs', 'README.md']), json(await files(tree)));
            },
            expect: recorded(['asks-once', 'gone-from-disk', 'fsproj-types-only', 'tree-types-readme']),
        },
    ],
};
