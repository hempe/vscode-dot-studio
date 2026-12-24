// Chapter 5, Project settings, on Contoso with the C# extension: Project Properties (from the project's menu and with Alt+Enter, the Build
// page with a value inherited from a Directory.Build.props, Override here and Clear, Nullable as a one-line change of the .csproj, build
// events read from and written to Visual Studio's PreBuild/PostBuild targets) and the Options tab (a setting changed in the tab lands in
// the user settings and shows its origin). Each image of capture.sh's chapter 5 scenes is the `capture` of the step that reaches its
// state (1.9 plan, section 4; CM4): project-properties.png (5.2, from the smoke chapter's 0.8), build-events.png (5.3), the site's
// properties.png (5.4) and options.png (5.8).
//
// Fixtures -> how they enter the chain: chapter 2's checkpoint (Contoso as the sample). The Directory.Build.props and the build events of
// capture.sh's scenes are written by the steps, which are detours: the workspace and the user settings go back to the mark after each,
// so the chapters after this one see the plain sample. The Options step's user setting is put back by the step after it.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { collapseAll, fresh, json, openToSrc, typeToFind } from '../steps-lib.mjs';

const CSPROJ = 'src/Shop.Web/Shop.Web.csproj';
const TAB = 'Shop.Web Properties';
const KEY = 'shinobi.solutionExplorer.previewSelectedItems';
const DIRECTORY_BUILD_PROPS = '<Project>\n  <PropertyGroup>\n    <LangVersion>latest</LangVersion>\n  </PropertyGroup>\n</Project>\n';
/** capture.sh's build-events scene: a pre-build and a post-build event in Shop.Web.csproj, as Visual Studio writes them */
const BUILD_EVENTS = `  <Target Name="PreBuild" BeforeTargets="PreBuildEvent">
    <Exec Command="dotnet tool restore" />
  </Target>

  <Target Name="PostBuild" AfterTargets="PostBuildEvent">
    <Exec Command="echo Built $(TargetPath)&#xD;&#xA;mkdir -p &quot;$(SolutionDir)artifacts&quot;&#xD;&#xA;cp &quot;$(TargetPath)&quot; &quot;$(SolutionDir)artifacts/&quot;" />
  </Target>

`;
/** capture.sh's site-properties scene: a post-build event only */
const POST_BUILD = `  <Target Name="PostBuild" AfterTargets="PostBuildEvent">
    <Exec Command="mkdir -p &quot;$(SolutionDir)artifacts&quot;&#xD;&#xA;cp &quot;$(TargetPath)&quot; &quot;$(SolutionDir)artifacts/&quot;" />
  </Target>

`;

const csproj = ctx => readFileSync(ctx.at(CSPROJ), 'utf8');
/** Shop.Web.csproj with `targets` before its closing tag (capture.sh's `sed '$d'` and the targets appended) */
const withTargets = (text, targets) => text.replace(/<\/Project>\s*$/, `${targets}</Project>\n`);
/** The Properties tab's webview: the Solution Explorer is a fake.html frame too, only the tab has "Configuration: Debug" */
const propertiesPage = ctx => ctx.L.findFrame(ctx.win, /Shop\.Web\s+Configuration: Debug/, 30);
const editorTabs = async ctx => (await ctx.win.locator('.tabs-container .tab .label-name').allTextContents()).map(t => t.trim());
const userSettingsPath = ctx => join(ctx.ws.work, 'profile/User/settings.json');
const userSettings = ctx => { try { return JSON.parse(readFileSync(userSettingsPath(ctx), 'utf8')); } catch { return {}; } };

/**
 * capture.sh's way to the Build page: the tree collapsed, Contoso > src opened, Shop.Web found by type-to-find, Alt+Enter, Build; the
 * panel closed and the pointer off the page
 */
async function buildPage(ctx) {
    await fresh(ctx);
    const tree = await ctx.tree();
    await openToSrc(ctx, tree);
    await typeToFind(ctx, tree, 'Shop.Web');
    await ctx.win.keyboard.press('Alt+Enter');
    const page = await propertiesPage(ctx);
    if (!page) throw new Error('the Properties tab did not open');
    await page.getByRole('tab', { name: 'Build' }).click();
    ctx.state.page = page;
    return page;
}

/** The Options tab's frame (the webview with the tree of pages) */
async function optionsFrame(ctx, seconds = 30) {
    let found;
    await ctx.waitFor(async () => {
        for (const frame of ctx.win.frames().filter(f => f.url().includes('fake.html'))) {
            if (await frame.getByRole('tree', { name: 'Options pages' }).count().catch(() => 0) > 0) { found = frame; return true; }
        }
        return false;
    }, seconds);
    return found;
}

/** The field of a property on the page (its label, control, badge and buttons) */
const field = (page, tag) => page.locator('.pp-field').filter({ has: page.locator(`#property-${tag}`) });
const fieldText = async (page, tag) => (await field(page, tag).innerText().catch(() => '')).replace(/\s+/g, ' ');

export default {
    id: 5, title: 'Project settings', from: 'checkpoint-2',
    leaves: 'Contoso as the sample: no Directory.Build.props, no build events, the user settings without Preview Selected Items',
    launch: { csharp: true },
    steps: [
        {
            id: '5.1', title: 'Properties in the project\'s menu opens one tab per project with the pages Application, Build, Package, Debug', budget: 120,
            tour: {
                do: 'Right-click **Shop.Web** > **Properties**; then once more.',
                expect: 'The tab "Shop.Web Properties" opens with the pages Application, Build, Package and Debug; the second time shows the same tab.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await openToSrc(ctx, tree);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Properties']);
                ctx.state.page = await propertiesPage(ctx);
                ctx.state.tabsFirst = await editorTabs(ctx);
                ctx.state.pages = ctx.state.page ? await ctx.state.page.getByRole('tab').allTextContents() : [];
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Properties']);
                // the tab active again (a second one would open within this)
                await ctx.waitFor(async () => (await ctx.win.locator('.tabs-container .tab.active .label-name').first().textContent().catch(() => ''))?.trim() === TAB, 10, 200);
            },
            expect: [
                { id: '5.1/tab-opens', check: async ctx => ({ ok: !!ctx.state.page && ctx.state.tabsFirst.includes(TAB), detail: json(ctx.state.tabsFirst) }) },
                { id: '5.1/four-pages', check: async ctx => ({ ok: ctx.state.pages.join(',') === 'Application,Build,Package,Debug', detail: json(ctx.state.pages) }) },
                {
                    id: '5.1/one-tab-per-project',
                    check: async ctx => {
                        const ok = await ctx.waitFor(async () => (await editorTabs(ctx)).filter(name => name === TAB).length === 1, 5);
                        return { ok, detail: json(await editorTabs(ctx)) };
                    },
                },
            ],
        },
        {
            id: '5.2', title: 'Alt+Enter on the project: the Build page with Language version inherited from Directory.Build.props', budget: 150, detour: true,
            tour: {
                do: 'Add a Directory.Build.props with `<LangVersion>latest</LangVersion>`; select **Shop.Web**, press **Alt+Enter**, open **Build**.',
                expect: 'The Build page shows Nullable "enable" (Set here: Shop.Web.csproj declares it) and Language version "latest", read only, Inherited, with the file named.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                writeFileSync(ctx.at('Directory.Build.props'), DIRECTORY_BUILD_PROPS);
                await buildPage(ctx);
                // as capture.sh: the panel the build opened closed, the pointer off the page
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [
                {
                    id: '5.2/alt-enter-opens',
                    check: async ctx => ({ ok: (await editorTabs(ctx)).includes(TAB), detail: json(await editorTabs(ctx)) }),
                },
                {
                    id: '5.2/nullable-declared',
                    check: async ctx => {
                        const shown = () => ctx.state.page.locator('#property-Nullable').innerText().catch(() => '');
                        const ok = await ctx.waitFor(async () => (await shown()).trim() === 'enable' && /Set here/.test(await fieldText(ctx.state.page, 'Nullable')), 30);
                        return { ok, detail: `${await shown()} | ${await fieldText(ctx.state.page, 'Nullable')}` };
                    },
                },
                {
                    id: '5.2/inherited-langversion',
                    check: async ctx => {
                        const page = ctx.state.page;
                        const input = page.locator('#property-LangVersion');
                        const ok = await ctx.waitFor(async () => await input.inputValue().catch(() => '') === 'latest', 30)
                            && await input.evaluate(e => e.readOnly)
                            && /Inherited/.test(await fieldText(page, 'LangVersion'))
                            && await field(page, 'LangVersion').getByRole('button', { name: 'Directory.Build.props' }).count() === 1;
                        return { ok, detail: `"${await input.inputValue().catch(() => '')}" | ${await fieldText(page, 'LangVersion')}` };
                    },
                },
            ],
            capture: {
                file: 'docs/images/project-properties.png', panel: 'closed',
                shows: async ctx => [
                    { name: 'the Build page selected', locator: ctx.state.page.getByRole('tab', { name: 'Build', selected: true }) },
                    { name: 'Language version', locator: ctx.state.page.locator('#property-LangVersion') },
                ],
            },
        },
        {
            id: '5.3', title: 'Build > Events shows the pre-build and post-build events of Visual Studio\'s targets', budget: 150, detour: true,
            tour: {
                do: 'Add Visual Studio\'s PreBuild (`dotnet tool restore`) and PostBuild (three commands) targets to Shop.Web.csproj; open its **Properties** > **Build**.',
                expect: 'Events shows the pre-build event and the three lines of the post-build event, both Set here; When to run the post-build event says On successful build (not set).',
                doc: 'docs/project-properties.md#build-events',
            },
            run: async ctx => {
                writeFileSync(ctx.at(CSPROJ), withTargets(csproj(ctx), BUILD_EVENTS));
                await buildPage(ctx);
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [
                {
                    id: '5.3/events-read',
                    check: async ctx => {
                        const page = ctx.state.page;
                        const pre = page.getByLabel('Pre-build event', { exact: true });
                        const post = page.getByLabel('Post-build event', { exact: true });
                        const wanted = ['echo Built $(TargetPath)', 'mkdir -p "$(SolutionDir)artifacts"', 'cp "$(TargetPath)" "$(SolutionDir)artifacts/"'].join('\n');
                        const ok = await ctx.waitFor(async () => await pre.inputValue().catch(() => '') === 'dotnet tool restore' && (await post.inputValue().catch(() => '')).replace(/\r\n/g, '\n') === wanted, 30);
                        return { ok, detail: `${json(await pre.inputValue().catch(() => ''))} ${json(await post.inputValue().catch(() => ''))}` };
                    },
                },
                {
                    id: '5.3/when-to-run',
                    check: async ctx => {
                        const shown = () => ctx.state.page.locator('#property-RunPostBuildEvent').innerText().catch(() => '');
                        const ok = await ctx.waitFor(async () => /On successful build/.test(await shown()), 15);
                        return { ok, detail: await shown() };
                    },
                },
            ],
            capture: {
                file: 'docs/images/build-events.png', panel: 'closed', box: { x: 0, y: 0, width: 1600, height: 810 },
                shows: async ctx => [
                    { name: 'the pre-build event', locator: ctx.state.page.getByLabel('Pre-build event', { exact: true }) },
                    { name: 'the post-build event', locator: ctx.state.page.getByLabel('Post-build event', { exact: true }) },
                ],
            },
        },
        {
            id: '5.4', title: 'The Build page with a post-build event and an inherited Language version (the site\'s crop)', budget: 150, detour: true,
            tour: {
                do: 'Add a Directory.Build.props with `<LangVersion>latest</LangVersion>` and a PostBuild target to Shop.Web.csproj; open its **Properties** > **Build**.',
                expect: 'Events shows the post-build event (two lines, Set here); Advanced shows Language version "latest", Inherited from Directory.Build.props.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                writeFileSync(ctx.at('Directory.Build.props'), DIRECTORY_BUILD_PROPS);
                writeFileSync(ctx.at(CSPROJ), withTargets(csproj(ctx), POST_BUILD));
                await buildPage(ctx);
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [
                {
                    id: '5.4/post-build-and-inherited',
                    check: async ctx => {
                        const page = ctx.state.page;
                        const post = page.getByLabel('Post-build event', { exact: true });
                        const wanted = 'mkdir -p "$(SolutionDir)artifacts"\ncp "$(TargetPath)" "$(SolutionDir)artifacts/"';
                        const ok = await ctx.waitFor(async () => (await post.inputValue().catch(() => '')).replace(/\r\n/g, '\n') === wanted
                            && await page.locator('#property-LangVersion').inputValue().catch(() => '') === 'latest' && /Inherited/.test(await fieldText(page, 'LangVersion')), 30);
                        return { ok, detail: `${json(await post.inputValue().catch(() => ''))} | ${await fieldText(page, 'LangVersion')}` };
                    },
                },
            ],
            capture: {
                file: 'site/assets/images/properties.png', panel: 'closed', box: { x: 675, y: 412, width: 915, height: 520 },
                shows: async ctx => [
                    { name: 'the post-build event', locator: ctx.state.page.getByLabel('Post-build event', { exact: true }) },
                    { name: 'Language version', locator: ctx.state.page.locator('#property-LangVersion') },
                ],
            },
        },
        {
            id: '5.5', title: 'Override here declares the inherited value in the project file; Clear removes it again', budget: 150, detour: true,
            tour: {
                do: 'With the Directory.Build.props of 5.2, on the Build page click **Override here** at Language version, then **Clear**.',
                expect: 'Override here adds `<LangVersion>latest</LangVersion>` to Shop.Web.csproj and the field becomes editable, Set here; Clear removes it and the field is Inherited again.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                writeFileSync(ctx.at('Directory.Build.props'), DIRECTORY_BUILD_PROPS);
                const page = await buildPage(ctx);
                await ctx.waitFor(async () => /Inherited/.test(await fieldText(page, 'LangVersion')), 30);
                await field(page, 'LangVersion').getByRole('button', { name: 'Override here' }).click();
                ctx.state.overridden = await ctx.file(CSPROJ, text => /<LangVersion>latest<\/LangVersion>/.test(text), 30);
                ctx.state.setHere = await ctx.waitFor(async () => !await page.locator('#property-LangVersion').evaluate(e => e.readOnly) && /Set here/.test(await fieldText(page, 'LangVersion')), 30);
                ctx.state.setHereText = await fieldText(page, 'LangVersion');
                await field(page, 'LangVersion').getByRole('button', { name: 'Clear Language version' }).click();
            },
            expect: [
                { id: '5.5/override-writes', check: async ctx => ({ ok: ctx.state.overridden.ok, detail: ctx.state.overridden.text }) },
                { id: '5.5/override-editable', check: async ctx => ({ ok: ctx.state.setHere, detail: ctx.state.setHereText }) },
                {
                    id: '5.5/clear-removes',
                    check: async ctx => {
                        const { ok, text } = await ctx.file(CSPROJ, t => !/<LangVersion>/.test(t), 30);
                        const inherited = await ctx.waitFor(async () => /Inherited/.test(await fieldText(ctx.state.page, 'LangVersion')), 30);
                        return { ok: ok && inherited, detail: `${text.slice(0, 300)} | ${await fieldText(ctx.state.page, 'LangVersion')}` };
                    },
                },
            ],
        },
        {
            id: '5.6', title: 'Nullable changed on the page is a one-line change of the .csproj', budget: 150, detour: true,
            tour: {
                do: 'On Shop.Web\'s Build page pick **disable** for Nullable.',
                expect: 'Shop.Web.csproj differs in one line, `<Nullable>disable</Nullable>`; the field shows disable.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                const page = await buildPage(ctx);
                ctx.state.before = csproj(ctx);
                ctx.state.enable = await ctx.waitFor(async () => (await page.locator('#property-Nullable').innerText().catch(() => '')).trim() === 'enable', 30);
                await page.locator('#property-Nullable').click();
                await page.getByRole('option', { name: 'disable', exact: true }).click();
            },
            expect: [
                { id: '5.6/declared-enable', check: async ctx => ({ ok: ctx.state.enable, detail: 'Nullable did not show enable' }) },
                {
                    id: '5.6/one-line-diff',
                    check: async ctx => {
                        const { ok, text } = await ctx.file(CSPROJ, t => t !== ctx.state.before && /<Nullable>disable<\/Nullable>/.test(t), 30);
                        const old = ctx.state.before.split('\n'), now = text.split('\n');
                        const changed = now.filter((line, i) => line !== old[i]);
                        return { ok: ok && now.length === old.length && changed.length === 1 && /^\s*<Nullable>disable<\/Nullable>\s*$/.test(changed[0]), detail: changed.join(' | ') };
                    },
                },
                {
                    id: '5.6/field-follows',
                    check: async ctx => {
                        const shown = () => ctx.state.page.locator('#property-Nullable').innerText().catch(() => '');
                        return { ok: await ctx.waitFor(async () => (await shown()).trim() === 'disable', 15), detail: await shown() };
                    },
                },
            ],
        },
        {
            id: '5.7', title: 'A post-build event typed on the page becomes Visual Studio\'s PostBuild target; emptied, the target goes', budget: 150, detour: true,
            tour: {
                do: 'On Shop.Web\'s Build page type `echo shinobi-post-build` into **Post-build event** and leave the field; then empty it and leave it.',
                expect: 'Shop.Web.csproj gets `<Target Name="PostBuild" AfterTargets="PostBuildEvent">` with the command, and nothing else changes; emptied, the file is as before.',
                doc: 'docs/project-properties.md#build-events',
            },
            run: async ctx => {
                const page = await buildPage(ctx);
                ctx.state.before = csproj(ctx);
                const post = page.getByLabel('Post-build event', { exact: true });
                const pre = page.getByLabel('Pre-build event', { exact: true });
                ctx.state.fields = await ctx.waitFor(async () => await post.count() === 1 && await pre.count() === 1 && await page.locator('#property-RunPostBuildEvent').count() === 1, 30);
                await post.click();
                await post.fill('echo shinobi-post-build');
                // written when the field is left (Enter adds a line)
                await pre.click();
                const target = '  <Target Name="PostBuild" AfterTargets="PostBuildEvent">\n    <Exec Command="echo shinobi-post-build" />\n  </Target>\n';
                ctx.state.written = await ctx.file(CSPROJ, t => t.replace(/\r\n/g, '\n').includes(target), 30);
                await post.click();
                await post.fill('');
                await pre.click();
            },
            expect: [
                { id: '5.7/three-fields', check: async ctx => ({ ok: ctx.state.fields, detail: 'Pre-build event, Post-build event or When to run the post-build event is missing' }) },
                { id: '5.7/postbuild-target', check: async ctx => ({ ok: ctx.state.written.ok, detail: ctx.state.written.text }) },
                {
                    id: '5.7/nothing-else-changed',
                    check: async ctx => {
                        const old = ctx.state.before.split(/\r?\n/), now = ctx.state.written.text.split(/\r?\n/);
                        return { ok: now.filter(line => !old.includes(line)).length === 3 && old.every(line => now.includes(line)), detail: ctx.state.written.text };
                    },
                },
                {
                    id: '5.7/emptied-removes',
                    check: async ctx => {
                        const { ok, text } = await ctx.file(CSPROJ, t => t === ctx.state.before, 30);
                        return { ok, detail: text };
                    },
                },
            ],
        },
        {
            id: '5.8', title: 'Options: Preview Selected Items unchecked lands in the user settings, the tab says User and the toolbar follows', budget: 120,
            tour: {
                do: 'Run **.NET: Options...**; on **Projects and Solutions > General** uncheck **Preview Selected Items**.',
                expect: 'The tab lists Visual Studio\'s pages; the user settings.json gets `"shinobi.solutionExplorer.previewSelectedItems": false`, the setting is marked User, and the Solution Explorer\'s Preview Selected Items button is no longer pressed.',
                doc: 'docs/settings.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const tree = await ctx.tree();
                await ctx.L.runCommand(ctx.win, '.NET: Options...');
                const options = await optionsFrame(ctx);
                if (!options) throw new Error('the Options tab did not open');
                ctx.state.options = options;
                ctx.state.pages = (await options.getByRole('tree', { name: 'Options pages' }).innerText()).replace(/\s+/g, ' ');
                await options.getByRole('treeitem', { name: 'Projects and Solutions' }).getByRole('treeitem', { name: 'General' }).click();
                const box = options.getByLabel('Preview Selected Items', { exact: true });
                ctx.state.defaultChecked = await box.isChecked() && (await options.getByTestId(`origin-${KEY}`).innerText()) === 'Default';
                ctx.state.pressedBefore = await tree.getByRole('button', { name: 'Preview Selected Items' }).getAttribute('aria-pressed');
                await box.click();
                await ctx.waitFor(() => userSettings(ctx)[KEY] === false, 15);
                // as capture.sh: the tree collapsed to the solution, the pointer off the page
                await collapseAll(ctx, tree);
                await ctx.pose({ panel: 'closed', pointer: 'away', toasts: 'clear' });
            },
            expect: [
                {
                    id: '5.8/visual-studio-pages',
                    check: async ctx => ({ ok: ['Projects and Solutions', 'General', 'Build and Run', 'NuGet Package Manager', 'Test'].every(name => ctx.state.pages.includes(name)), detail: ctx.state.pages }),
                },
                { id: '5.8/default-before', check: async ctx => ({ ok: ctx.state.defaultChecked && ctx.state.pressedBefore === 'true', detail: `pressed ${ctx.state.pressedBefore}` }) },
                { id: '5.8/user-settings', check: async ctx => ({ ok: await ctx.waitFor(() => userSettings(ctx)[KEY] === false, 15), detail: json(userSettings(ctx)[KEY]) }) },
                {
                    id: '5.8/origin-user',
                    check: async ctx => {
                        const origin = () => ctx.state.options.getByTestId(`origin-${KEY}`).innerText().catch(() => '');
                        return { ok: await ctx.waitFor(async () => await origin() === 'User', 15), detail: await origin() };
                    },
                },
                {
                    id: '5.8/toolbar-follows',
                    check: async ctx => {
                        const tree = await ctx.tree();
                        const pressed = () => tree.getByRole('button', { name: 'Preview Selected Items' }).getAttribute('aria-pressed');
                        return { ok: await ctx.waitFor(async () => await pressed() === 'false', 15), detail: await pressed() };
                    },
                },
            ],
            capture: {
                file: 'docs/images/options.png', panel: 'closed',
                shows: async ctx => [
                    { name: 'the General page of Projects and Solutions', locator: ctx.state.options.getByRole('heading', { level: 2, name: 'Projects and Solutions > General' }) },
                    { name: 'Preview Selected Items marked User', locator: ctx.state.options.getByTestId(`origin-${KEY}`) },
                ],
            },
        },
        {
            id: '5.9', title: 'Options: Reset removes the user value; the default shows again', budget: 90,
            tour: {
                do: 'In the Options tab click **Reset** under Preview Selected Items.',
                expect: 'The entry is gone from the user settings.json; the box is checked again and says Default.',
                doc: 'docs/settings.md',
            },
            run: async ctx => {
                const options = ctx.state.options ?? await optionsFrame(ctx);
                await options.getByRole('button', { name: 'Reset Preview Selected Items', exact: true }).click();
            },
            expect: [
                { id: '5.9/entry-removed', check: async ctx => ({ ok: await ctx.waitFor(() => !(KEY in userSettings(ctx)), 15), detail: json(userSettings(ctx)) }) },
                {
                    id: '5.9/default-again',
                    check: async ctx => {
                        const options = ctx.state.options;
                        const ok = await ctx.waitFor(async () => await options.getByLabel('Preview Selected Items', { exact: true }).isChecked()
                            && (await options.getByTestId(`origin-${KEY}`).innerText()) === 'Default', 15);
                        return { ok, detail: await options.getByTestId(`origin-${KEY}`).innerText().catch(() => '') };
                    },
                },
            ],
        },
    ],
};
