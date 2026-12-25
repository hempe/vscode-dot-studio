// Side tour S-temporary-solution: a folder with projects and no solution (Shop: Shop.Core and Shop.Web of the sample) shows Visual Studio's
// temporary solution, "Shop (not saved)", whose menu ends with Save Solution As...; saving it writes Shop.slnx and the tree loses
// "(not saved)". Its own folder (capture.sh opened it in the window for temporary-solution.png), so a side tour. Steps 3-4 are the rest of
// check-open-without-solution.mjs's first part (on Shop instead of Contoso without its .slnx: the same temporary solution): Shop.slnx deleted
// and the window reloaded (the old check's start without a solution), the default build task, Add Solution Folder asking to save first.
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { appFramework } from '../../frameworks.mjs';
import { json, names, recorded } from '../steps-lib.mjs';
import { reloadWindow } from '../helpers/p1-find.mjs';

const solutionFiles = ctx => readdirSync(ctx.ws.folder).filter(f => /\.slnx?$/.test(f));
/** A row's text without what is there only for a screen reader (", 2 warnings" after a build, #94) */
const rows = async tree => (await tree.locator('.tree-node').evaluateAll(nodes => nodes.map(node => {
    const copy = node.cloneNode(true);
    copy.querySelectorAll('.visually-hidden').forEach(hidden => hidden.remove());
    return copy.textContent;
}))).map(t => t.trim());

export default {
    id: 'S-temporary-solution', title: 'A folder without a solution', from: 'shop-folder',
    leaves: 'Shop with the saved Shop.slnx (with the solution folder Libs) and built',
    steps: [
        {
            id: 'S-temporary-solution.1', title: 'The folder opens as a temporary solution, "Shop (not saved)", with Save Solution As... on its menu', budget: 180,
            tour: {
                do: 'Open a folder with two projects and no solution; expand **Shop (not saved)** and **Shop.Core**; right-click the solution.',
                expect: 'The projects at the root of "Shop (not saved)"; the menu ends with **Save Solution As...**.',
                doc: 'docs/solution-explorer.md#without-a-solution',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Shop (not saved)', 'Shop.Core']);
                await ctx.L.settle(ctx.win, tree, 1000, 15000);
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear', menu: { row: 'Shop (not saved)', x: 300 } });
            },
            expect: [
                {
                    id: 'S-temporary-solution.1/projects-at-the-root',
                    check: async ctx => {
                        const all = await names(await ctx.tree());
                        return { ok: all.includes('Shop (not saved)') && all.includes('Shop.Core') && all.includes('Shop.Web') && !existsSync(ctx.at('Shop.slnx')), detail: json(all) };
                    },
                },
                {
                    id: 'S-temporary-solution.1/save-solution-as',
                    check: async ctx => {
                        const labels = (await ctx.win.locator('.context-view .monaco-menu:visible .action-label').allTextContents()).map(t => t.trim()).filter(Boolean);
                        return { ok: labels.at(-1) === 'Save Solution As...', detail: json(labels) };
                    },
                },
            ],
            capture: {
                file: 'docs/images/temporary-solution.png', allow: ['menu'], panel: 'closed',
                shows: async ctx => [{ name: 'Save Solution As...', locator: ctx.win.locator('.context-view .monaco-menu .action-label', { hasText: /^Save Solution As\.\.\.$/ }) }],
            },
        },
        {
            id: 'S-temporary-solution.2', title: 'Save Solution As... writes Shop.slnx with the projects; the tree loses "(not saved)"', budget: 120,
            tour: { do: 'Click **Save Solution As...** and save **Shop.slnx** in the folder.', expect: 'Shop.slnx lists both projects; the tree shows the solution Shop.', doc: 'docs/solution-explorer.md#without-a-solution' },
            run: async ctx => {
                // the menu left open by the step before (its image)
                await ctx.L.pickMenu(ctx.win, ['Save Solution As...']);
                await ctx.L.answerInput(ctx.win, ctx.at('Shop.slnx'));
            },
            expect: [
                {
                    id: 'S-temporary-solution.2/slnx-written',
                    check: async ctx => {
                        const { ok, text } = await ctx.file('Shop.slnx', text => /Shop\.Core\/Shop\.Core\.csproj/.test(text) && /Shop\.Web\/Shop\.Web\.csproj/.test(text) && /<\/Solution>/.test(text), 60);
                        return { ok, detail: text };
                    },
                },
                {
                    id: 'S-temporary-solution.2/tree-shows-the-solution',
                    check: async ctx => {
                        const tree = await ctx.tree();
                        const ok = await ctx.waitFor(async () => { const all = await names(tree); return all.includes('Shop') && !all.some(n => /not saved/.test(n)); }, 60);
                        return { ok, detail: json(await names(tree)) };
                    },
                },
            ],
        },
        // --- check-open-without-solution.mjs's temporary solution: the build, and Add Solution Folder asking to save first ------------
        {
            id: 'S-temporary-solution.3', title: 'The temporary solution builds with the default build task and writes no solution file; Add Solution Folder asks to save first, Cancel writes nothing', budget: 420,
            tour: {
                do: 'Delete Shop.slnx and reload the window; press **Ctrl+Shift+B**; right-click **Shop (not saved)** > **Add** > **New Solution Folder** "Libs", **Cancel**.',
                expect: 'Shop.Core is built and no solution file is written; the question says the solution is not saved yet; after Cancel there is still no solution file and the solution stays "(not saved)".',
                doc: 'docs/solution-explorer.md#without-a-solution',
            },
            run: async ctx => {
                const { win, L } = ctx;
                rmSync(ctx.at('Shop.slnx'), { force: true });
                // Shop.Core's source generator (..\Shop.Generators, an analyzer reference): without it Shop.Core does not build (the old check
                // had the whole sample)
                cpSync(join(ctx.L.repo, 'scripts/screenshots/sample/src/Shop.Generators'), ctx.at('Shop.Generators'), { recursive: true, filter: src => !/[\\/](bin|obj)$/.test(src) });
                await reloadWindow(ctx);
                const tree = await ctx.tree();
                if (!await ctx.waitFor(async () => (await rows(tree)).includes('Shop (not saved)'), 60, 500)) throw new Error(`no temporary solution after the reload: ${json(await rows(tree))}`);
                await L.settle(win, tree);
                await win.keyboard.press('Control+Shift+b');
                const dll = ctx.at('Shop.Core', 'bin', 'Debug', appFramework(), 'Shop.Core.dll');
                ctx.record('default-build-task-builds', await ctx.waitFor(() => existsSync(dll), 180, 1000), dll);
                ctx.record('writes-no-solution-file', solutionFiles(ctx).length === 0, json(solutionFiles(ctx)));

                await L.contextMenu(win, tree, 'Shop (not saved)', ['Add', 'New Solution Folder']);
                await L.answerInput(win, 'Libs');
                const ask = await L.modal(win);
                ctx.record('asks-to-save-first', !!ask && /not saved yet/.test(ask.text), ask?.text);
                if (ask) await ask.press('Cancel');
                // Cancel must write NO solution file: it would within a few seconds
                const written = await ctx.waitFor(() => solutionFiles(ctx).length > 0, 3, 250);
                ctx.record('cancel-writes-no-solution-file', !written, json(solutionFiles(ctx)));
                ctx.record('stays-not-saved', (await rows(tree)).includes('Shop (not saved)'), json(await rows(tree)));
            },
            expect: recorded(['default-build-task-builds', 'writes-no-solution-file', 'asks-to-save-first', 'cancel-writes-no-solution-file', 'stays-not-saved']),
        },
        {
            id: 'S-temporary-solution.4', title: 'Add Solution Folder, Save...: Shop.slnx is written next to the projects with them and the folder; the tree shows the saved solution with Libs', budget: 180,
            tour: {
                do: 'Right-click **Shop (not saved)** > **Add** > **New Solution Folder** "Libs", **Save...**, save **Shop.slnx** in the folder.',
                expect: 'Shop.slnx lists Shop.Core, Shop.Web and the folder /Libs/; the tree shows Shop (not "not saved") with Libs.',
                doc: 'docs/solution-explorer.md#without-a-solution',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const tree = await ctx.tree();
                await L.contextMenu(win, tree, 'Shop (not saved)', ['Add', 'New Solution Folder']);
                await L.answerInput(win, 'Libs');
                const ask = await L.modal(win);
                if (!ask) throw new Error('Add Solution Folder did not ask to save the solution');
                await ask.press('Save...');
                await L.answerFileDialog(win, ctx.at('Shop.slnx'));
                // On Windows the file cannot be read while dotnet sln add writes it (EBUSY): such a read counts as not written yet
                const { text } = await ctx.file('Shop.slnx', /Libs[\s\S]*<\/Solution>/, 60);
                const xml = text ?? '';
                ctx.record('save-writes-slnx-with-projects', /Shop\.Core\/Shop\.Core\.csproj/.test(xml) && /Shop\.Web\.csproj/.test(xml), xml);
                ctx.record('with-the-new-solution-folder', /<Folder Name="\/Libs\/"/.test(xml), xml);
                await L.settle(win, tree);
                const saved = await ctx.waitFor(async () => { const all = await rows(tree); return all.includes('Shop') && !all.some(r => /not saved/.test(r)); }, 60, 500);
                if (saved) await L.expandPath(win, tree, ['Shop']);
                ctx.record('with-the-libs-folder', await ctx.waitFor(async () => (await rows(tree)).includes('Libs'), 30, 500), json(await rows(tree)));
            },
            expect: recorded(['save-writes-slnx-with-projects', 'with-the-new-solution-folder', 'with-the-libs-folder']),
        },
    ],
};
