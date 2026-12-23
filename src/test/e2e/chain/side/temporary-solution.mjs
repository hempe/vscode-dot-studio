// Side tour S-temporary-solution: a folder with projects and no solution (Shop: Shop.Core and Shop.Web of the sample) shows Visual Studio's
// temporary solution, "Shop (not saved)", whose menu ends with Save Solution As...; saving it writes Shop.slnx and the tree loses
// "(not saved)". Its own folder (capture.sh opened it in the window for temporary-solution.png), so a side tour.
import { existsSync } from 'node:fs';
import { json, names } from '../steps-lib.mjs';

export default {
    id: 'S-temporary-solution', title: 'A folder without a solution', from: 'shop-folder',
    leaves: 'Shop with the saved Shop.slnx',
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
    ],
};
