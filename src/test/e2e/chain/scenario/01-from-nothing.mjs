// Chapter 1, "From nothing": an empty folder; the Solution Explorer offers to create or open a solution; Create New Project... makes a
// solution with a console project, which the tree shows; Add New Item on the solution adds a solution item. (1.9 plan, section 2.)
//
// Fixtures -> how they enter the chain: none (the chapter starts in an empty folder, `from: 'empty'`). The images that show Contoso
// (new-project.gif, add-new-item-solution.png) are taken in chapter 2, which runs on Contoso, so they keep showing the sample; the ones
// that need a folder of their own (any-project-types.png, temporary-solution.png) are side tours (side/any-project-types.mjs,
// side/temporary-solution.mjs).
import { existsSync, readdirSync } from 'node:fs';
import { json } from '../steps-lib.mjs';

/** The empty state's frame (the view without rows: Create New Project... / Open Solution...) */
async function emptyState(ctx) {
    const tab = ctx.win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])');
    await tab.waitFor({ timeout: 30000 });
    if (await tab.getAttribute('aria-expanded') !== 'true') await tab.click();
    return ctx.L.findFrame(ctx.win, /Create New Project/, 60);
}

/** The wizard's frame once its templates are read (dotnet new takes a while the first time) */
async function wizardFrame(ctx, seconds) {
    let found;
    await ctx.waitFor(async () => {
        for (const frame of ctx.win.frames().filter(f => f.url().includes('fake.html'))) {
            if (await frame.getByPlaceholder('Search templates').count().catch(() => 0) > 0) { found = frame; return true; }
        }
        return false;
    }, seconds);
    return found;
}

const solutionIn = dir => existsSync(dir) ? readdirSync(dir).find(f => /\.slnx?$/.test(f)) : undefined;
const rootName = async tree => (await tree.locator('.tree-node .node-name').first().textContent({ timeout: 2000 }).catch(() => ''))?.trim();

export default {
    id: 1, title: 'From nothing', from: 'empty',
    leaves: 'Start/Hello: the solution Hello (Hello/Hello.slnx) with the console project Hello, and .editorconfig as a solution item',
    steps: [
        {
            id: '1.1', title: 'An empty folder: the Solution Explorer offers Create New Project... and Open Solution...', budget: 120,
            tour: {
                do: 'Open an empty folder and click the **Solution Explorer** in the activity bar.',
                expect: 'No tree; the view offers **Create New Project...** and **Open Solution...**.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                ctx.state.empty = await emptyState(ctx);
                if (!ctx.state.empty) throw new Error('the Solution Explorer shows no empty state');
            },
            expect: [{
                id: '1.1/empty-state',
                check: async ctx => {
                    const frame = ctx.state.empty;
                    const text = (await frame.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ');
                    const rows = await frame.locator('.tree-node').count();
                    return { ok: /Create New Project/.test(text) && /Open Solution/.test(text) && rows === 0, detail: `${rows} rows; ${text.slice(0, 200)}` };
                },
            }],
        },
        {
            id: '1.2', title: 'Create New Project... makes a solution with a console project, and the tree shows it', budget: 420,
            tour: {
                do: 'Click **Create New Project...**, pick **Console App**, **Next**, name it **Hello**, **Create**.',
                expect: 'The folder Hello holds the solution and the project folder Hello/Hello; the Solution Explorer shows the solution Hello.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                const frame = ctx.state.empty ?? await emptyState(ctx);
                await frame.getByRole('button', { name: 'Create New Project...' }).click();
                let wizard = await wizardFrame(ctx, 120);
                // the button before the extension was ready: the palette's command
                if (!wizard) { await ctx.L.runCommand(ctx.win, '.NET: Create New Project...'); wizard = await wizardFrame(ctx, 180); }
                if (!wizard) throw new Error('the Create a New Project wizard did not open');
                await wizard.getByPlaceholder('Search templates').fill('Console App');
                const option = wizard.locator('[role=listbox] [role=option]').filter({ hasText: /^Console App/ }).first();
                await option.waitFor({ timeout: 15000 });
                await option.click();
                await wizard.getByRole('button', { name: 'Next' }).click();
                await wizard.locator('#name').waitFor({ timeout: 20000 });
                await wizard.locator('#name').fill('Hello');
                ctx.state.location = await wizard.locator('#location').inputValue();
                await wizard.getByRole('button', { name: 'Create', exact: true }).click();
            },
            expect: [
                {
                    id: '1.2/location-is-the-folder',
                    check: async ctx => ({ ok: ctx.state.location === ctx.ws.folder, detail: `${ctx.state.location} (the folder: ${ctx.ws.folder})` }),
                },
                {
                    id: '1.2/solution-and-project',
                    check: async ctx => {
                        const dir = ctx.at('Hello');
                        const ok = await ctx.waitFor(() => !!solutionIn(dir) && existsSync(ctx.at('Hello', 'Hello', 'Hello.csproj')), 240, 1000);
                        return { ok, detail: json(existsSync(dir) ? readdirSync(dir) : []) };
                    },
                },
                {
                    id: '1.2/tree-shows-it',
                    check: async ctx => {
                        let tree;
                        const ok = await ctx.waitFor(async () => { tree = await ctx.tree(); return await rootName(tree) === 'Hello'; }, 90, 1000);
                        return { ok, detail: `the first row: ${tree ? await rootName(tree) : '(no tree)'}` };
                    },
                },
            ],
        },
        {
            id: '1.3', title: 'Add New Item on the solution adds an .editorconfig as a solution item', budget: 180,
            tour: {
                do: "Right-click the solution **Hello** > **Add** > **New Item...**, pick **EditorConfig file**, **Add**.",
                expect: 'The wizard lists plain files and solution-level templates, no C# items; .editorconfig is written next to the solution, listed under Solution Items, and open.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.contextMenu(ctx.win, tree, 'Hello', ['Add', 'New Item...']);
                const wizard = await ctx.L.findFrame(ctx.win, /Add New Item to Hello/, 60);
                if (!wizard) throw new Error('the Add New Item wizard did not open');
                ctx.state.templates = (await wizard.locator('[role=listbox] [role=option]').allInnerTexts()).map(n => n.split('\n')[0]);
                const option = wizard.locator('[role=listbox] [role=option]').filter({ hasText: /^EditorConfig/ }).first();
                await option.click();
                // macOS CI's window is small (1024x674): the toast "A C# extension is needed..." (chapter 1 has none) lies over the
                // wizard's Add button and the click timed out (run 51836327039). Closed with its X, not Escape (that would reach the wizard)
                for (const close of await ctx.win.locator('.notification-toast .codicon-notifications-clear, .notification-toast .codicon-close').all()) await close.click().catch(() => {});
                await ctx.win.locator('.notifications-toasts .notification-toast').first().waitFor({ state: 'hidden', timeout: 8000 }).catch(() => {});
                await wizard.getByRole('button', { name: 'Add', exact: true }).click();
            },
            expect: [
                {
                    id: '1.3/solution-templates-only',
                    check: async ctx => {
                        const names = ctx.state.templates ?? [];
                        const ok = names.some(n => /^Text File/.test(n)) && names.some(n => /^JSON File/.test(n)) && names.some(n => /^EditorConfig/i.test(n)) && !names.some(n => /^(Class|API Controller)\b/.test(n));
                        return { ok, detail: json(names) };
                    },
                },
                {
                    id: '1.3/written-next-to-the-solution',
                    check: async ctx => {
                        const solution = solutionIn(ctx.at('Hello')) ?? 'Hello.slnx';
                        const { ok, text } = await ctx.file(`Hello/${solution}`, text => /\.editorconfig/.test(text), 30);
                        return { ok: ok && existsSync(ctx.at('Hello', '.editorconfig')), detail: text };
                    },
                },
                {
                    id: '1.3/under-solution-items',
                    check: async ctx => {
                        const tree = await ctx.tree();
                        await ctx.L.expandPath(ctx.win, tree, ['Hello', 'Solution Items']);
                        const ok = await ctx.waitFor(async () => !!await ctx.L.rowInfo(tree, '.editorconfig'), 30);
                        return { ok, detail: json(await ctx.L.rows(tree).then(r => r.map(x => x.name)).catch(() => [])) };
                    },
                },
                {
                    id: '1.3/open-in-the-editor',
                    check: async ctx => {
                        const ok = await ctx.waitFor(async () => (await ctx.L.editorTabs(ctx.win)).includes('.editorconfig'), 20);
                        return { ok, detail: json(await ctx.L.editorTabs(ctx.win)) };
                    },
                },
            ],
        },
    ],
};
