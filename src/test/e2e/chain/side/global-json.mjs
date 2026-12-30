// Side tour S-global-json: manual-testing.md, "New Project / Add New Item with a global.json pinning an older SDK" (check-global-json.mjs
// moved in nearly as it was). With a global.json pinning the installed 8.0 SDK (rollForward disable) the New Project wizard shows that
// SDK's templates and options (net8.0, not the newest SDK's framework) and Create writes a net8.0 project and a .sln (the 8.0 SDK has no
// .slnx), without "Invalid option(s)"; Add New Item on a folder lists 8.0's item templates ("NUnit 3 Test Item", not 10.0's "MSTest Test
// Class") and writes an API Controller with read/write actions. Without global.json the newest SDK's framework and item templates show.
//
// Fixtures -> how they enter the chain: the old check made four copies of Contoso (pinned and free, for each wizard), each its own VS Code
// start; here one Contoso: step 1 writes the pinned global.json and reloads the window, the pinned wizards are detours (what they create
// goes again), step 4 deletes global.json and reloads, then the free wizards. Needs an 8.0 SDK besides the newest (`needs: ['sdk:8']`;
// the old check failed its first assertion without one, CI installs it).
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fresh, json, recorded, runIn } from '../steps-lib.mjs';
import { firstRow, reloadWindow } from '../helpers/p1-paths.mjs';

const ID = 'S-global-json';
const DOC = 'docs/templates.md';

/** The New Project wizard on a Console template, at its second page (the options) */
async function newProjectWizard(ctx) {
    await fresh(ctx);
    await ctx.L.openSolutionExplorer(ctx.win);
    await ctx.L.runCommand(ctx.win, '.NET: Create New Project...');
    const wiz = await ctx.L.findFrame(ctx.win, /Create a New Project/, 60);
    if (!wiz) return undefined;
    const search = wiz.getByPlaceholder('Search templates');
    await search.waitFor({ timeout: 60000 });
    // the templates are read when the wizard opens: wait for the list before searching in it
    await wiz.locator('[role=listbox] [role=option]').first().waitFor({ timeout: 120000 });
    await search.fill('Console');
    const option = wiz.locator('[role=listbox] [role=option]').filter({ hasText: /^Console/ }).first();
    await option.waitFor({ timeout: 15000 });
    await option.click();
    await wiz.getByRole('button', { name: 'Next' }).click();
    await wiz.getByLabel('Project name').waitFor({ timeout: 20000 }).catch(() => {});
    await wiz.getByLabel('framework', { exact: true }).waitFor({ timeout: 30000 });
    return wiz;
}

/** The wizard's framework option's entries */
async function frameworks(ctx, wiz) {
    const trigger = wiz.getByLabel('framework', { exact: true });
    await trigger.click();
    await wiz.locator('[role=option]').first().waitFor({ timeout: 10000 }).catch(() => {});
    const list = (await wiz.locator('[role=option]').allTextContents()).map(t => t.trim());
    await ctx.win.keyboard.press('Escape');
    return list;
}

/** Add New Item on Shop.Core's Pricing folder; the names of its item templates once they are listed */
async function itemWizard(ctx) {
    await fresh(ctx);
    // the New Project wizard before it opened its new solution in this window (a detour that git took away again): back to Contoso
    let tree = await ctx.tree().catch(() => undefined);
    if (!tree || await firstRow(tree) !== 'Contoso') tree = await reloadWindow(ctx, 'Contoso');
    await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src', 'Shop.Core']);
    await ctx.L.contextMenu(ctx.win, tree, 'Pricing', ['Add', 'New Item...']);
    const wiz = await ctx.L.findFrame(ctx.win, /Add New Item to/, 60);
    if (!wiz) return { wiz };
    await wiz.locator('[role=listbox] [role=option]').first().waitFor({ timeout: 60000 });
    // the list fills in as the templates are read: until its length stays the same for 2 s
    let last = -1;
    let same = 0;
    await ctx.waitFor(async () => { const n = await wiz.locator('[role=listbox] [role=option]').count(); same = n === last ? same + 1 : 0; last = n; return same >= 4; }, 30, 500);
    const names = (await wiz.locator('[role=listbox] [role=option]').allTextContents()).map(t => t.trim());
    return { wiz, names };
}
const listed = (names, name) => names.some(n => n.startsWith(name));
const invalidText = async (ctx, wiz) => (await wiz.locator('body').innerText().catch(() => '')) + (await ctx.win.locator('.notification-toast').allInnerTexts().catch(() => [])).join(' ');

export default {
    id: ID, title: 'A global.json pinning an older SDK', from: 'contoso',
    needs: ['sdk:8'],
    leaves: 'Contoso without global.json',
    steps: [
        {
            id: `${ID}.1`, title: 'A global.json pinning the installed 8.0 SDK (rollForward disable)', budget: 240,
            tour: {
                do: 'Write a global.json with the installed 8.0 SDK\'s version and `"rollForward": "disable"`; reload the window.',
                expect: 'An 8.0 SDK and a newer one are installed; the Solution Explorer shows Contoso again.',
                doc: DOC,
            },
            run: async ctx => {
                const sdks = (await runIn(ctx, 'dotnet', ['--list-sdks'])).out;
                ctx.record('sdk8-and-newer-installed', /^8\.0\./m.test(sdks) && /^(9|1\d)\./m.test(sdks), sdks);
                const sdk8 = sdks.match(/^(8\.0\.\d+)/m)?.[1] ?? '8.0.100';
                writeFileSync(ctx.at('global.json'), JSON.stringify({ sdk: { version: sdk8, rollForward: 'disable' } }));
                await reloadWindow(ctx, 'Contoso');
            },
            expect: recorded(['sdk8-and-newer-installed']),
        },
        {
            id: `${ID}.2`, title: 'Pinned: the New Project wizard offers net8.0, not the newest; Create writes a net8.0 project and a .sln', budget: 420, detour: true,
            tour: {
                do: '**.NET: Create New Project...**, **Console App**, **Next**; open the framework list; **Create**.',
                expect: 'net8.0 is offered, the newest SDK\'s framework is not; ConsoleApp1 targets net8.0 in a .sln; no "Invalid option(s)".',
                doc: DOC,
            },
            run: async ctx => {
                const newest = ctx.L.sdkFramework();
                const wiz = await newProjectWizard(ctx);
                ctx.record('wizard-opens', !!wiz, 'pinned');
                if (!wiz) return;
                const list = await frameworks(ctx, wiz);
                ctx.record('pinned-lists-net8', list.some(t => t.startsWith('net8.0')), json(list));
                ctx.record('not-newest', !list.some(t => t.startsWith(newest)), `${newest}: ${json(list)}`);
                await wiz.getByRole('button', { name: 'Create', exact: true }).click();
                const created = 'ConsoleApp1/ConsoleApp1/ConsoleApp1.csproj';
                ctx.record('pinned-create-writes', await ctx.waitFor(() => existsSync(ctx.at(created)), 60, 1000), created);
                // dotnet new may still be writing it (Windows: locked; Linux: there and still empty)
                const { text: xml } = await ctx.file(created, '</Project>', 30);
                ctx.record('targets-net8', /<TargetFramework>net8\.0</.test(xml ?? ''), xml ? xml.slice(0, 300) : '(the file stayed empty for 30 s)');
                const { ok: slnWritten } = await ctx.file('ConsoleApp1/ConsoleApp1.sln', /EndGlobal/, 30);
                ctx.record('pinned-solution-is-sln', slnWritten && !existsSync(ctx.at('ConsoleApp1', 'ConsoleApp1.slnx')), existsSync(ctx.at('ConsoleApp1')) ? readdirSync(ctx.at('ConsoleApp1')).join(', ') : '');
                const text = await invalidText(ctx, wiz);
                ctx.record('no-invalid-options', !/Invalid option/i.test(text), text.slice(0, 300));
            },
            expect: recorded(['wizard-opens', 'pinned-lists-net8', 'not-newest', 'pinned-create-writes', 'targets-net8', 'pinned-solution-is-sln', 'no-invalid-options']),
        },
        {
            id: `${ID}.3`, title: 'Pinned: Add New Item lists 8.0\'s item templates and writes an API Controller with its actions', budget: 300, detour: true,
            tour: {
                do: 'Right-click **Pricing** in Shop.Core > **Add** > **New Item...**; pick **API Controller** with read/write actions, name it OrdersController, **Add**.',
                expect: '"NUnit 3 Test Item" is listed, "MSTest Test Class" is not; OrdersController.cs has [HttpPost]; no "Invalid option(s)".',
                doc: DOC,
            },
            run: async ctx => {
                const { wiz, names = [] } = await itemWizard(ctx);
                ctx.record('add-new-item-opens', !!wiz, 'pinned');
                if (!wiz) return;
                ctx.record('pinned-lists-nunit3-item', listed(names, 'NUnit 3 Test Item'), json(names));
                ctx.record('not-mstest-class', !listed(names, 'MSTest Test Class'), json(names));
                await wiz.getByPlaceholder('Search templates').fill('API Controller');
                const option = wiz.locator('[role=listbox] [role=option]').filter({ hasText: /^API Controller/ }).first();
                await option.waitFor({ timeout: 15000 });
                await option.click();
                await wiz.locator('#option-actions').waitFor({ timeout: 15000 });
                await wiz.locator('#name').fill('OrdersController');
                await wiz.locator('#option-actions').check();
                await wiz.getByRole('button', { name: 'Add', exact: true }).click();
                const file = 'src/Shop.Core/Pricing/OrdersController.cs';
                const controller = await ctx.file(file, /\[HttpPost\]/, 60);
                ctx.record('pinned-writes-api-controller', controller.ok, existsSync(ctx.at(file)) ? (controller.text ?? '').slice(0, 300) : 'no file');
                const text = await invalidText(ctx, wiz);
                ctx.record('item-no-invalid-options', !/Invalid option/i.test(text), text.slice(0, 300));
            },
            expect: recorded(['add-new-item-opens', 'pinned-lists-nunit3-item', 'not-mstest-class', 'pinned-writes-api-controller', 'item-no-invalid-options']),
        },
        {
            id: `${ID}.4`, title: 'Without global.json the New Project wizard offers the newest SDK\'s framework', budget: 360,
            tour: {
                do: 'Delete global.json and reload the window; **.NET: Create New Project...**, **Console App**, **Next**; open the framework list.',
                expect: 'The newest SDK\'s framework is offered.',
                doc: DOC,
            },
            run: async ctx => {
                rmSync(ctx.at('global.json'), { force: true });
                await reloadWindow(ctx, 'Contoso');
                const newest = ctx.L.sdkFramework();
                const wiz = await newProjectWizard(ctx);
                ctx.record('wizard-opens', !!wiz, 'free');
                if (!wiz) return;
                const list = await frameworks(ctx, wiz);
                ctx.record('free-lists-newest', list.some(t => t.startsWith(newest)), `${newest}: ${json(list)}`);
                await fresh(ctx);
            },
            expect: recorded(['wizard-opens', 'free-lists-newest']),
        },
        {
            id: `${ID}.5`, title: 'Without global.json Add New Item lists 10.0\'s "MSTest Test Class", not "NUnit 3 Test Item"', budget: 240,
            tour: {
                do: 'Right-click **Pricing** in Shop.Core > **Add** > **New Item...**.',
                expect: '"MSTest Test Class" is listed, "NUnit 3 Test Item" is not.',
                doc: DOC,
            },
            run: async ctx => {
                const { wiz, names = [] } = await itemWizard(ctx);
                ctx.record('add-new-item-opens', !!wiz, 'free');
                if (!wiz) return;
                ctx.record('free-lists-mstest-class', listed(names, 'MSTest Test Class'), json(names));
                ctx.record('not-nunit3-item', !listed(names, 'NUnit 3 Test Item'), json(names));
                await fresh(ctx);
            },
            expect: recorded(['add-new-item-opens', 'free-lists-mstest-class', 'not-nunit3-item']),
        },
    ],
};
