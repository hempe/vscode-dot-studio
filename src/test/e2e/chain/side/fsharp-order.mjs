// Side tour S-fsharp-order: F# compile order, Visual Studio's way (docs/solution-explorer.md#f-compile-order), on src/__fixtures__/fsharp-order
// in a folder FsOrder without the preview on click (Order.slnx with the F# library FsOrder: Types.fs defines Shape, Geometry/Area.fs uses it,
// Report.fs uses Area; README.md is a None item). Its own folder (capture.sh opened it in the window for fsharp-order.gif), so a side tour.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { below, json, quickOpen } from '../steps-lib.mjs';

const PROJECT = 'FsOrder/FsOrder.fsproj';
const compileItems = text => [...text.matchAll(/<Compile Include="([^"]+)"/g)].map(m => m[1]);
const sameOrder = wanted => text => json(compileItems(text)) === json(wanted);
const activeTab = ctx => ctx.win.locator('.tabs-container .tab.active .label-name').first().textContent().then(t => t.trim(), () => '');
const files = async tree => (await below(tree, 'FsOrder')).filter(n => n !== 'Dependencies');

export default {
    id: 'S-fsharp-order', title: 'F# compile order', from: 'fsharp-order',
    leaves: 'FsOrder with Shapes.fs below Types.fs',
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
                await ctx.hold(1);
                await ctx.win.keyboard.press('Control+Shift+b');
                ctx.state.failed = await ctx.waitFor(async () => /FS0039|error FS/.test(await ctx.L.terminalText(ctx.win)), 120, 500);
                await ctx.hold(2);
                await ctx.L.rowByName(tree, 'Types.fs').click();
                await ctx.win.keyboard.press('Alt+ArrowUp');
                ctx.state.movedBack = (await ctx.file(PROJECT, sameOrder(['Types.fs', 'Geometry\\Area.fs', 'Report.fs']), 30)).ok;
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
                { id: 'S-fsharp-order.2/build-fails', check: async ctx => ({ ok: !!ctx.state.failed, detail: (await ctx.L.terminalText(ctx.win)).slice(-400) }) },
                { id: 'S-fsharp-order.2/alt-up', check: async ctx => ({ ok: !!ctx.state.movedBack, detail: 'the .fsproj did not list Types.fs first again' }) },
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
    ],
};
