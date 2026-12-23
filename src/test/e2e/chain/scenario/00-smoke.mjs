// Chapter 0, the smoke chapter: the runner's own check on Contoso (open, tree, build). Runs only when asked (CHAPTERS=0) or when it is
// the only chapter. CHAIN_SELFTEST=1 adds a step that fails on purpose after changing the workspace (the reset must undo it: 0.5 checks)
// and one that hangs the window (the runner must restart VS Code and go on: 0.7 checks). Steps 0.8-0.11 are the captures' own check
// (CM0 of the 1.9 plan): a webview PNG (project-properties.png), a PNG with a menu open (context-menu.png) and a GIF
// (solution-explorer.gif), each the state capture.sh's scene of that name photographs.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { processTable } from '../runner/processes.mjs';

const selftest = process.env.CHAIN_SELFTEST === '1';
const SLEEPER = 'chain-selftest-sleeper';
const names = async tree => (await tree.locator('[data-vscode-context]').allTextContents()).map(t => t.trim());
/** The rows' names only (a row's text also has its icon: a C# file's is a glyph of the theme's icon font) */
const rowNames = async tree => (await tree.locator('.tree-node .node-name').allTextContents()).map(t => t.trim());
const focusedRow = async tree => (await tree.locator('.tree-node.focused .node-name').first().textContent({ timeout: 2000 }).catch(() => ''))?.trim();
const propertiesPage = ctx => ctx.L.findFrame(ctx.win, /Shop\.Web\s+Configuration: Debug/, 30);
/** capture.sh's start of a scene: the tree collapsed (the toolbar's Collapse All), then the solution and src opened */
async function openToSrc(ctx, tree) {
    await tree.getByRole('button', { name: 'Collapse All' }).click();
    // (the tree's own element is the first with a context: the solution row is the second)
    await ctx.waitFor(async () => (await names(tree)).length === 2, 15, 200);
    await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
}

const DIRECTORY_BUILD_PROPS = '<Project>\n  <PropertyGroup>\n    <LangVersion>latest</LangVersion>\n  </PropertyGroup>\n</Project>\n';

/**
 * Type-to-find in the Solution Explorer (as a person navigates, and as capture.sh's scene did): types the name and waits until its row
 * has the focus. The tree joins letters typed within 1 s into one search (SolutionTree.tsx), so a name typed sooner after the one
 * before first lets that second pass.
 */
async function typeToFind(ctx, tree, name) {
    const since = Date.now() - (ctx.state.lastTyped ?? 0);
    if (since < 1100) await new Promise(resolve => setTimeout(resolve, 1100 - since));
    await ctx.win.keyboard.type(name);
    ctx.state.lastTyped = Date.now();
    if (!await ctx.waitFor(async () => await focusedRow(tree) === name, 10, 200)) throw new Error(`type-to-find "${name}" focused ${await focusedRow(tree)}`);
}
const readme = ctx => ctx.at('README.md');

const failOnPurpose = {
    id: '0.4', title: 'Self-test: a step that changes the workspace and fails', budget: 120,
    run: async ctx => {
        // a new file, a changed tracked file, an unsaved editor and a process in a terminal: all of it must be gone after the reset
        writeFileSync(ctx.at('src/Shop.Core/SelfTest.cs'), 'namespace Shop.Core;\npublic class SelfTest {}\n');
        writeFileSync(readme(ctx), `${readFileSync(readme(ctx), 'utf8')}\nchanged by the self-test\n`);
        await ctx.L.runCommand(ctx.win, 'Terminal: Create New Terminal');
        await ctx.win.locator('.terminal-wrapper.active .xterm').waitFor({ timeout: 20000 });
        // the terminal's pty keeps what is typed before the shell's prompt; typed once more if the shell still lost it
        // by its command line as run (node -e ... <name>): a shell that only mentions the name, e.g. a pgrep of it, is not the sleeper
        const sleepers = () => processTable().filter(p => /^\S*node(\.exe)?\s+-e\s/.test(p.cmd) && p.cmd.includes(SLEEPER));
        const sleeperRuns = () => { ctx.state.sleepers = sleepers().map(p => p.pid); return ctx.state.sleepers.length > 0; };
        let started = false;
        for (let attempt = 0; attempt < 2 && !started; attempt++) {
            await ctx.win.keyboard.type(`node -e "setTimeout(() => {}, 600000)" ${SLEEPER}`);
            await ctx.win.keyboard.press('Enter');
            started = await ctx.waitFor(sleeperRuns, 15);
        }
        if (!started) throw new Error('the self-test process did not start in the terminal');
        await ctx.win.keyboard.press('Control+p');
        await ctx.win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await ctx.win.keyboard.type('Contoso.slnx');
        await ctx.L.pickQuick(ctx.win, /^Contoso\.slnx/);
        await ctx.win.locator('.editor-group-container.active .monaco-editor').first().waitFor({ timeout: 20000 });
        await ctx.win.locator('.editor-group-container.active .monaco-editor').first().click();
        await ctx.win.keyboard.press('Control+End');
        await ctx.win.keyboard.type('<!-- unsaved -->');
        if (!await ctx.waitFor(async () => await ctx.win.locator('.tabs-container .tab.dirty').count() > 0, 10)) throw new Error('the editor did not become dirty');
    },
    expect: [{ id: '0.4/fails-on-purpose', check: async () => ({ ok: false, detail: 'fails on purpose (CHAIN_SELFTEST=1)' }) }],
};

const hangOnPurpose = {
    id: '0.6', title: 'Self-test: the window hangs', budget: 20,
    // the renderer busy for good: the budget runs out, the window does not answer, the runner restarts VS Code
    run: async ctx => { await ctx.win.evaluate(() => { for (;;) { /* hang */ } }); },
};

export default {
    id: 0, title: 'Smoke', from: 'contoso', leaves: 'Contoso built (Debug)',
    steps: [
        {
            id: '0.1', title: 'Contoso opens in the Solution Explorer', budget: 120,
            tour: { do: 'Open the Contoso folder.', expect: 'The Solution Explorer shows the solution Contoso with src, tests and Solution Items.' },
            run: async ctx => {
                const tree = await ctx.tree();
                await ctx.L.expandPath(ctx.win, tree, ['Contoso']);
            },
            expect: [{
                id: '0.1/solution-folders',
                check: async ctx => {
                    const tree = await ctx.tree();
                    const ok = await ctx.waitFor(async () => { const all = await names(tree); return ['src', 'tests', 'Solution Items'].every(n => all.includes(n)); }, 30);
                    const all = await names(tree);
                    return { ok: ok && ['src', 'tests', 'Solution Items'].every(n => all.includes(n)), detail: JSON.stringify(all) };
                },
            }],
        },
        {
            id: '0.2', title: 'Expanding src shows its projects', budget: 60,
            tour: { do: 'Expand **src**.', expect: 'Shop.Api, Shop.Core and Shop.Web are listed.' },
            run: async ctx => ctx.L.expandPath(ctx.win, await ctx.tree(), ['src']),
            expect: [{
                id: '0.2/projects',
                check: async ctx => {
                    const tree = await ctx.tree();
                    const wanted = ['Shop.Api', 'Shop.Core', 'Shop.Web'];
                    await ctx.waitFor(async () => { const all = await names(tree); return wanted.every(n => all.includes(n)); }, 30);
                    const all = await names(tree);
                    return { ok: wanted.every(n => all.includes(n)), detail: JSON.stringify(all) };
                },
            }],
        },
        {
            id: '0.3', title: 'Build Solution (Ctrl+Shift+B) builds the projects', budget: 600,
            tour: { do: 'Press **Ctrl+Shift+B**.', expect: 'The build runs in a terminal and every project has its output.' },
            run: async ctx => { await ctx.win.keyboard.press('Control+Shift+b'); },
            expect: [{
                id: '0.3/outputs',
                check: async ctx => {
                    const outputs = ['src/Shop.Web/bin/Debug/net10.0/Shop.Web.dll', 'src/Shop.Core/bin/Debug/net10.0/Shop.Core.dll', 'tests/Shop.Core.Tests/bin/Debug/net10.0/Shop.Core.Tests.dll'];
                    const ok = await ctx.waitFor(() => outputs.every(p => existsSync(ctx.at(p))), 540, 2000);
                    return { ok, detail: `missing: ${outputs.filter(p => !existsSync(ctx.at(p))).join(', ')}` };
                },
            }],
        },
        ...(selftest ? [failOnPurpose] : []),
        {
            id: '0.5', title: 'The workspace is as the last passed step left it', budget: 60,
            tour: { do: '(runner self-check)', expect: 'No file, editor or process of a failed step is left.' },
            expect: [
                { id: '0.5/new-file-gone', check: async ctx => ({ ok: await ctx.waitFor(() => !existsSync(ctx.at('src/Shop.Core/SelfTest.cs')), 10), detail: 'SelfTest.cs is still there' }) },
                {
                    id: '0.5/tracked-file-back',
                    check: async ctx => {
                        const original = readFileSync(join(ctx.L.repo, 'scripts/screenshots/sample/README.md'), 'utf8');
                        const { ok, text } = await ctx.file('README.md', text => text === original, 10);
                        return { ok, detail: text.slice(-80) };
                    },
                },
                { id: '0.5/no-unsaved-editor', check: async ctx => ({ ok: await ctx.win.locator('.tabs-container .tab.dirty').count() === 0, detail: 'an editor still has unsaved changes' }) },
                {
                    id: '0.5/no-process-left',
                    check: async ctx => {
                        const started = new Set(ctx.state.sleepers ?? []);
                        const left = () => processTable().filter(p => started.has(p.pid) && p.cmd.includes(SLEEPER));
                        const ok = await ctx.waitFor(() => left().length === 0, 10);
                        return { ok, detail: `the self-test process still runs: ${left().map(p => `${p.pid} (parent ${p.ppid}) ${p.cmd}`).join('; ')}` };
                    },
                },
                {
                    id: '0.5/tree-still-there',
                    check: async ctx => {
                        const tree = await ctx.tree();
                        const ok = await ctx.waitFor(async () => (await names(tree)).includes('Shop.Core'), 30);
                        return { ok, detail: JSON.stringify(await names(tree)) };
                    },
                },
            ],
        },
        ...(selftest ? [hangOnPurpose] : []),
        {
            id: '0.7', title: 'The window answers and shows the solution', budget: 120,
            tour: { do: '(runner self-check)', expect: 'After a restart the Solution Explorer shows Contoso again.' },
            expect: [{
                id: '0.7/tree-answers',
                check: async ctx => {
                    const tree = await ctx.tree();
                    const ok = await ctx.waitFor(async () => (await names(tree)).includes('Contoso'), 60);
                    return { ok, detail: JSON.stringify(await names(tree)) };
                },
            }],
        },
        {
            id: '0.8', title: 'Properties (Alt+Enter) shows the Build page with a value inherited from Directory.Build.props', budget: 120, detour: true,
            tour: {
                do: 'Add a Directory.Build.props with `<LangVersion>latest</LangVersion>`, select **Shop.Web**, press **Alt+Enter**, open **Build**.',
                expect: 'The Build page shows Nullable "enable" (set in Shop.Web.csproj) and Language version "latest", Inherited from Directory.Build.props.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                writeFileSync(ctx.at('Directory.Build.props'), DIRECTORY_BUILD_PROPS);
                const tree = await ctx.tree();
                await openToSrc(ctx, tree);
                // focused by type-to-find, as a person with the keyboard (a click on the row would also open it)
                await typeToFind(ctx, tree, 'Shop.Web');
                await ctx.win.keyboard.press('Alt+Enter');
                const page = await propertiesPage(ctx);
                if (!page) throw new Error('the Properties tab did not open');
                await page.getByRole('tab', { name: 'Build' }).click();
                // as capture.sh: the panel the build opened closed, the pointer off the page
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [{
                id: '0.8/inherited-langversion',
                check: async ctx => {
                    const page = await propertiesPage(ctx);
                    const value = () => page.locator('#property-LangVersion').inputValue().catch(() => '');
                    const ok = await ctx.waitFor(async () => await value() === 'latest', 30);
                    return { ok, detail: `LangVersion shows "${await value()}"` };
                },
            }],
            capture: {
                file: 'docs/images/project-properties.png', panel: 'closed',
                shows: async ctx => {
                    const page = await propertiesPage(ctx);
                    return [
                        { name: 'the Build page selected', locator: page.getByRole('tab', { name: 'Build', selected: true }) },
                        { name: 'Language version', locator: page.locator('#property-LangVersion') },
                    ];
                },
            },
        },
        {
            id: '0.9', title: "Shop.Web's context menu with its Add submenu open", budget: 90,
            tour: {
                do: 'Right-click **Shop.Web** and point at **Add**.',
                expect: "Visual Studio's project menu; the Add submenu beside it lists New Item..., Existing Item... and .NET Aspire Orchestrator Support....",
                doc: 'docs/context-menus.md',
            },
            run: async ctx => {
                await openToSrc(ctx, await ctx.tree());
                await ctx.pose({ panel: 'closed', toasts: 'clear', menu: { row: 'Shop.Web', path: ['Add'] } });
            },
            expect: [{
                id: '0.9/add-submenu',
                check: async ctx => {
                    // (every menu showing: the project menu has none of these, so they are the submenu's)
                    const labels = (await ctx.win.locator('.context-view .monaco-menu:visible .action-label').allTextContents()).map(t => t.trim()).filter(Boolean);
                    return { ok: ['New Item...', 'Existing Item...', '.NET Aspire Orchestrator Support...'].every(l => labels.includes(l)), detail: JSON.stringify(labels) };
                },
            }],
            capture: {
                file: 'docs/images/context-menu.png', allow: ['menu'], panel: 'closed',
                shows: async ctx => [{ name: 'the Add submenu', locator: ctx.win.locator('.context-view .monaco-menu .action-label', { hasText: /^New Item\.\.\.$/ }) }],
            },
        },
        {
            id: '0.10', title: 'Collapse All leaves the solution row, focused', budget: 60,
            tour: { do: 'Press **Escape**, click **Collapse All** in the toolbar, click **Contoso**.', expect: 'Only the solution row is left, focused.' },
            run: async ctx => {
                await ctx.win.keyboard.press('Escape');
                await ctx.win.keyboard.press('Escape');
                await ctx.L.runCommand(ctx.win, 'View: Close All Editors');
                const tree = await ctx.tree();
                await tree.getByRole('button', { name: 'Collapse All' }).click();
                // (the tree's own element is the first with a context: the solution row is the second)
                await ctx.waitFor(async () => (await names(tree)).length === 2, 15, 200);
                await ctx.L.rowByName(tree, 'Contoso').locator('.node-name').click();
                await ctx.pose({ pointer: 'away', toasts: 'clear' });
            },
            expect: [{
                id: '0.10/only-the-solution',
                check: async ctx => {
                    const tree = await ctx.tree();
                    const ok = await ctx.waitFor(async () => JSON.stringify((await names(tree)).slice(1)) === '["Contoso"]' && await focusedRow(tree) === 'Contoso', 15, 200);
                    return { ok, detail: `${JSON.stringify(await names(tree))}, focused ${await focusedRow(tree)}` };
                },
            }],
        },
        {
            id: '0.11', title: 'Type-to-find and Right walk the tree to a page; Enter opens its code-behind', budget: 120,
            tour: {
                do: 'Type **Contoso**, **Right**, **src**, **Right**, **Shop.Web**, **Right**, **Pages**, **Right**; type **Index.cshtml**, **Right**; type **Index.cshtml.cs**, **Enter**.',
                expect: 'Each name typed moves the focus to its row and Right opens it; Index.cshtml.cs is nested below Index.cshtml and opens in the editor.',
                doc: 'docs/solution-explorer.md',
            },
            run: async ctx => {
                const tree = await ctx.tree();
                for (const name of ['Contoso', 'src', 'Shop.Web', 'Pages']) {
                    const before = (await names(tree)).length;
                    await typeToFind(ctx, tree, name);
                    await ctx.win.keyboard.press('ArrowRight');
                    if (!await ctx.waitFor(async () => (await names(tree)).length > before, 10, 200)) throw new Error(`${name} did not open: rows ${JSON.stringify(await names(tree))}`);
                }
                await typeToFind(ctx, tree, 'Index.cshtml');
                await ctx.win.keyboard.press('ArrowRight');
                if (!await ctx.waitFor(async () => (await rowNames(tree)).includes('Index.cshtml.cs'), 10, 200)) throw new Error(`Index.cshtml did not open: ${JSON.stringify(await rowNames(tree))}`);
                await typeToFind(ctx, tree, 'Index.cshtml.cs');
                await ctx.win.keyboard.press('Enter');
                await ctx.waitFor(async () => (await ctx.L.editorTabs(ctx.win)).includes('Index.cshtml.cs'), 20, 200);
                // the GIF's last view, long enough to see where it went
                await ctx.hold(2);
            },
            expect: [{
                id: '0.11/code-behind-open',
                check: async ctx => {
                    const active = () => ctx.win.locator('.tabs-container .tab.active .label-name').first().textContent().then(t => t.trim(), () => '');
                    const ok = await ctx.waitFor(async () => await active() === 'Index.cshtml.cs', 20);
                    return { ok, detail: JSON.stringify(await ctx.L.editorTabs(ctx.win)) };
                },
            }],
            capture: {
                file: 'docs/images/solution-explorer.gif',
                shows: async ctx => [{ name: 'the code-behind in the editor', locator: ctx.win.locator('.tabs-container .tab.active', { hasText: 'Index.cshtml.cs' }) }],
            },
        },
    ],
};
