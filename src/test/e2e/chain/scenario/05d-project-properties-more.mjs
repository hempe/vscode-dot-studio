// Chapter 5, part f: what check-project-properties-more.mjs adds to Project Properties (moved in nearly as it was: its assertions recorded
// with ctx.record). 5.30 adds two projects to Contoso.slnx: src/Multi (TargetFrameworks <tfm>;net8.0, Authors per framework in its
// Directory.Build.props, Nullable set again in its Directory.Build.targets) and src/Pinned (a global.json pinning an SDK that is not
// installed). Then: .NET: Project Properties from the palette (the editor's project, or a pick); Multi's framework picker (the values of
// the framework picked, the fields locked while MSBuild evaluates it); Nullable Overridden by Directory.Build.targets (the file's full path
// as its tooltip, a click opens it at the line); Edit anyway on Pinned; the tab closes when its project is removed from the solution;
// launchSettings.json typed in an editor shows in the Debug page at once; Open Solution... to another solution closes the tab of a project
// it does not have. 5.38 opens Contoso.slnx again and puts the files back.
import { realpathSync, rmSync, writeFileSync } from 'node:fs';
import { collapseAll, fresh, json, quickOpen, recorded, tfm } from '../steps-lib.mjs';
import { editorTabs, scene, text, userSettings, userSettingsPath, command, freshP6 } from '../helpers/p6.mjs';

const files = scene('projectPropertiesMore');
const TYPING = { 'editor.autoClosingBrackets': 'never', 'editor.autoClosingQuotes': 'never', 'editor.autoIndent': 'none' };
const LAUNCH = 'src/Shop.Web/Properties/launchSettings.json';
const hasTab = (ctx, name) => async () => (await editorTabs(ctx)).includes(name);
const tabsText = async ctx => json(await editorTabs(ctx));
/** The Properties tab's frame of the project (the Solution Explorer is a fake.html frame too: the header names the project) */
const propertiesFrame = (ctx, project) => ctx.L.findFrame(ctx.win, new RegExp(`(?:^|\\s)${project.replace(/\./g, '\\.')}\\s+Configuration: Debug`), 30);
const evaluated = (ctx, frame) => ctx.waitFor(async () => await frame.getByText('Asking MSBuild', { exact: false }).count() === 0, 60, 250);
/** Every editor closed, the tree collapsed and opened down to Contoso > src */
async function src(ctx) {
    await freshP6(ctx, fresh);
    const tree = await ctx.tree();
    await collapseAll(ctx, tree);
    await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
    return tree;
}
const closeEditors = async ctx => {
    await command(ctx, 'View: Close All Editors');
    await ctx.waitFor(async () => (await editorTabs(ctx)).length === 0, 10, 250);
};

export default {
    id: 5, title: 'Project settings', from: 'checkpoint-2',
    steps: [
        {
            id: '5.30', title: 'Setup for Project Properties: Multi (two frameworks) and Pinned (an SDK that is not installed) in Contoso.slnx', budget: 90,
            tour: {
                do: '(src/Multi targets two frameworks, Authors per framework in its Directory.Build.props, Nullable set again in its Directory.Build.targets; src/Pinned has a global.json pinning SDK 1.0.100; both added to Contoso.slnx)',
                expect: 'Multi and Pinned show under src.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                await freshP6(ctx, fresh);
                const t = tfm();
                files.write(ctx, {
                    'Contoso.slnx': old => old.replace('<Project Path="src/Shop.Core/Shop.Core.csproj" />', '<Project Path="src/Multi/Multi.csproj" />\n    <Project Path="src/Pinned/Pinned.csproj" />\n    <Project Path="src/Shop.Core/Shop.Core.csproj" />'),
                    'src/Multi/Multi.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFrameworks>${t};net8.0</TargetFrameworks>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n\n</Project>\n`,
                    'src/Multi/Class1.cs': 'namespace Multi;\n\npublic class Class1\n{\n}\n',
                    'src/Multi/Directory.Build.props': `<Project>\n  <PropertyGroup Condition="'$(TargetFramework)' == 'net8.0'">\n    <Authors>Eight</Authors>\n  </PropertyGroup>\n  <PropertyGroup Condition="'$(TargetFramework)' == '${t}'">\n    <Authors>Ten</Authors>\n  </PropertyGroup>\n</Project>\n`,
                    'src/Multi/Directory.Build.targets': '<Project>\n  <PropertyGroup>\n    <Nullable>disable</Nullable>\n  </PropertyGroup>\n</Project>\n',
                    'src/Pinned/Pinned.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${t}</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n`,
                    'src/Pinned/Program.cs': 'System.Console.WriteLine("pinned");\n',
                    'src/Pinned/global.json': '{\n  "sdk": {\n    "version": "1.0.100",\n    "rollForward": "disable"\n  }\n}\n',
                });
                const tree = await src(ctx);
                if (!await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Multi').count() > 0 && await ctx.L.rowByName(tree, 'Pinned').count() > 0, 30, 250)) throw new Error('Multi and Pinned do not show under src');
            },
        },
        {
            id: '5.31', title: '.NET: Project Properties from the palette: the editor\'s project, or a pick of the solution\'s projects', budget: 120,
            tour: {
                do: 'Open Product.cs; run **.NET: Project Properties**; close every editor and run it again; pick **Shop.Worker**.',
                expect: 'With Product.cs it opens Shop.Core Properties (only that tab); with no editor it lists the solution\'s projects, and Shop.Worker picked opens its tab.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                await src(ctx);
                await quickOpen(ctx, 'src/Shop.Core/Catalog/Product.cs');
                await command(ctx, '.NET: Project Properties');
                ctx.record('editor-project', await ctx.waitFor(hasTab(ctx, 'Shop.Core Properties'), 20, 250), await tabsText(ctx));
                ctx.record('only-that-one', (await editorTabs(ctx)).filter(name => name.endsWith(' Properties')).length === 1, await tabsText(ctx));
                await closeEditors(ctx);
                await command(ctx, '.NET: Project Properties');
                let items = [];
                await ctx.waitFor(async () => (items = await ctx.L.quickItems(ctx.win)).length > 0, 10, 250);
                const names = items.map(item => item.split(' ')[0]);
                ctx.record('asks-project', ['Multi', 'Pinned', 'Shop.Core', 'Shop.Web', 'Shop.Worker', 'Shop.Core.Tests'].every(name => names.includes(name)), json(items));
                await ctx.L.pickQuick(ctx.win, /^Shop\.Worker\b/);
                ctx.record('picked-opens', await ctx.waitFor(hasTab(ctx, 'Shop.Worker Properties'), 20, 250), await tabsText(ctx));
            },
            expect: recorded(['editor-project', 'only-that-one', 'asks-project', 'picked-opens']),
        },
        {
            id: '5.32', title: 'A multi-targeted project: the framework picker shows the values of the framework picked, locked while MSBuild evaluates it', budget: 180,
            tour: {
                do: 'Right-click **Multi** > **Properties**; on **Package** read Authors; on **Application** pick **net8.0** in the framework picker; read Authors again.',
                expect: 'The header has the framework picker on the first framework; Assembly name is editable once MSBuild answered; Authors is Ten; picking net8.0 locks Assembly name while MSBuild evaluates, then Authors is Eight and the picker says net8.0.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                const tree = await src(ctx);
                await ctx.L.contextMenu(ctx.win, tree, 'Multi', ['Properties']);
                const page = await propertiesFrame(ctx, 'Multi');
                ctx.record('multi-tab', !!page, await tabsText(ctx));
                if (!page) throw new Error('Multi\'s tab did not open');
                await evaluated(ctx, page);
                const picker = page.locator('#framework');
                ctx.record('picker-first', (await picker.innerText().catch(() => '')).includes(tfm()), await page.locator('.pp-header').innerText().catch(() => ''));
                const assemblyName = page.locator('#property-AssemblyName');
                const editable = () => assemblyName.evaluate(e => !e.readOnly, undefined, { timeout: 1000 }).catch(() => false);
                ctx.record('assembly-editable', await ctx.waitFor(editable, 20, 250), await assemblyName.evaluate(e => e.outerHTML).catch(() => 'none'));
                await page.getByRole('tab', { name: 'Package' }).click();
                const authors = page.locator('#property-Authors');
                ctx.record('authors-ten', await ctx.waitFor(async () => await authors.inputValue({ timeout: 1000 }).catch(() => '') === 'Ten', 20, 250), await authors.inputValue().catch(() => ''));
                // while MSBuild evaluates the framework picked, what it has not answered is locked: watched in the page, Application shown
                await page.getByRole('tab', { name: 'Application' }).click();
                await page.evaluate(() => {
                    window.__locked = []; window.__seen = []; window.addEventListener('message', e => window.__seen.push(`msg:${e.data?.type}:${e.data?.state?.evaluation}:${e.data?.state?.framework}`));
                    const look = () => {
                        const state = document.querySelector('.pp-evaluation')?.textContent ?? 'done';
                        const entry = `${state.slice(0, 20)}:${document.getElementById('property-AssemblyName')?.readOnly}`;
                        if (window.__seen.at(-1) !== entry) window.__seen.push(entry);
                        if (state.includes('Asking MSBuild')) window.__locked.push(document.getElementById('property-AssemblyName')?.readOnly);
                    };
                    new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true });
                });
                await picker.click();
                await page.getByRole('option', { name: 'net8.0', exact: true }).click();
                // the extension answers with the new framework's state (MSBuild pending, values locked), then with MSBuild's answer
                ctx.record('net8-state', await ctx.waitFor(() => page.evaluate(() => window.__seen.includes('msg:state:done:net8.0')), 60, 250), json(await page.evaluate(() => window.__seen)));
                const locked = await page.evaluate(() => window.__locked);
                ctx.record('locked-meanwhile', locked.length > 0 && locked.every(value => value === true), json(await page.evaluate(() => window.__seen)));
                ctx.record('editable-again', await ctx.waitFor(editable, 20, 250));
                await page.getByRole('tab', { name: 'Package' }).click();
                ctx.record('authors-eight', await ctx.waitFor(async () => await authors.inputValue({ timeout: 1000 }).catch(() => '') === 'Eight', 20, 250), await authors.inputValue().catch(() => ''));
                ctx.record('picker-net8', /net8\.0/.test(await picker.innerText().catch(() => '')), await picker.innerText().catch(() => ''));
            },
            expect: recorded(['multi-tab', 'picker-first', 'assembly-editable', 'authors-ten', 'net8-state', 'locked-meanwhile', 'editable-again', 'authors-eight', 'picker-net8']),
        },
        {
            id: '5.33', title: 'Nullable set again in Directory.Build.targets: Overridden, read only, the file named (full path), a click opens it at the line', budget: 120,
            tour: {
                do: 'On Multi\'s **Build** page look at Nullable; click **Directory.Build.targets** beside it.',
                expect: 'Nullable is marked Overridden, its dropdown disabled with the value that wins (disable); the file\'s button has its full path as tooltip; the click opens Directory.Build.targets at Ln 3.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                let page = await propertiesFrame(ctx, 'Multi');
                if (!page || !await hasTab(ctx, 'Multi Properties')()) {
                    const tree = await src(ctx);
                    await ctx.L.contextMenu(ctx.win, tree, 'Multi', ['Properties']);
                    page = await propertiesFrame(ctx, 'Multi');
                }
                if (!page) throw new Error('Multi\'s tab is not open');
                await page.getByRole('tab', { name: 'Build' }).click();
                const field = page.locator('.pp-field').filter({ has: page.locator('#property-Nullable') });
                ctx.record('overridden', await ctx.waitFor(async () => /Overridden/.test(await field.innerText({ timeout: 1000 }).catch(() => '')), 30, 250), await field.innerText().catch(() => ''));
                ctx.record('read-only-wins', await page.locator('#property-Nullable').isDisabled() && /disable/.test(await page.locator('#property-Nullable').innerText()), await page.locator('#property-Nullable').innerText());
                const link = field.getByRole('button', { name: 'Directory.Build.targets', exact: true });
                ctx.record('file-named', await link.count() === 1, await field.innerText());
                // the path as the system writes it (Windows: drive letter and backslashes), the folder's real path accepted (a short 8.3 temp folder)
                const targetsFile = ctx.at('src', 'Multi', 'Directory.Build.targets');
                const title = await link.getAttribute('title');
                ctx.record('tooltip-full-path', ctx.L.samePath(title, targetsFile) || ctx.L.samePath(title, realpathSync.native(targetsFile)), `${title} (expected ${targetsFile})`);
                await link.click();
                ctx.record('click-opens', await ctx.waitFor(hasTab(ctx, 'Directory.Build.targets'), 20, 250), await tabsText(ctx));
                const position = ctx.win.locator('.statusbar-item').filter({ hasText: /^Ln \d+, Col \d+/ }).first();
                ctx.record('at-line', await ctx.waitFor(async () => /^Ln 3,/.test(await position.innerText({ timeout: 1000 }).catch(() => '')), 20, 250), await position.innerText().catch(() => ''));
            },
            expect: recorded(['overridden', 'read-only-wins', 'file-named', 'tooltip-full-path', 'click-opens', 'at-line']),
        },
        {
            id: '5.34', title: 'Pinned (an SDK that is not installed): MSBuild did not answer; Edit anyway writes Assembly name as one line', budget: 150,
            tour: {
                do: 'Right-click **Pinned** > **Properties**; at Assembly name click **Edit anyway**, type `PinnedApp`, Tab.',
                expect: 'The tab says MSBuild did not answer; Assembly name is read only, Not verified; Edit anyway makes it editable and Pinned.csproj gets one line `<AssemblyName>PinnedApp</AssemblyName>`.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                const tree = await src(ctx);
                const before = text(ctx, 'src/Pinned/Pinned.csproj');
                await ctx.L.contextMenu(ctx.win, tree, 'Pinned', ['Properties']);
                const page = await propertiesFrame(ctx, 'Pinned');
                ctx.record('pinned-tab', !!page, await tabsText(ctx));
                if (!page) throw new Error('Pinned\'s tab did not open');
                const failed = page.getByText('MSBuild did not answer', { exact: false });
                ctx.record('did-not-answer', await ctx.waitFor(async () => await failed.count() > 0, 60, 250), await page.locator('body').innerText());
                const field = page.locator('.pp-field').filter({ has: page.locator('#property-AssemblyName') });
                const input = page.locator('#property-AssemblyName');
                ctx.record('not-verified', await input.evaluate(e => e.readOnly) && /Not verified/.test(await field.innerText()), await field.innerText());
                await field.getByRole('button', { name: 'Edit anyway', exact: true }).click();
                ctx.record('edit-anyway', await ctx.waitFor(async () => await input.evaluate(e => !e.readOnly, undefined, { timeout: 1000 }), 20, 250), await field.innerText());
                await input.fill('PinnedApp');
                await input.press('Tab');
                const pinned = () => text(ctx, 'src/Pinned/Pinned.csproj');
                ctx.record('written', await ctx.waitFor(() => /<AssemblyName>PinnedApp<\/AssemblyName>/.test(pinned()), 20, 250), pinned());
                const now = pinned().split(/\r?\n/), old = before.split(/\r?\n/);
                ctx.record('one-line', now.length === old.length + 1 && now.filter(line => !old.includes(line)).length === 1, pinned());
            },
            expect: recorded(['pinned-tab', 'did-not-answer', 'not-verified', 'edit-anyway', 'written', 'one-line']),
        },
        {
            id: '5.35', title: 'Remove from Solution closes the removed project\'s Properties tab; another project\'s tab stays', budget: 120,
            tour: {
                do: 'Open the Properties of **Pinned** and **Multi**; right-click **Pinned** > **Remove from Solution** (Remove).',
                expect: 'Contoso.slnx no longer has Pinned; Pinned Properties closes, Multi Properties stays.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                const tree = await src(ctx);
                await ctx.L.contextMenu(ctx.win, tree, 'Pinned', ['Properties']);
                await ctx.waitFor(hasTab(ctx, 'Pinned Properties'), 20, 250);
                await ctx.L.contextMenu(ctx.win, tree, 'Multi', ['Properties']);
                await ctx.waitFor(hasTab(ctx, 'Multi Properties'), 20, 250);
                await ctx.L.contextMenu(ctx.win, tree, 'Pinned', ['Remove from Solution']);
                const question = await ctx.L.modal(ctx.win, 5);
                if (question) await ctx.win.locator('.monaco-dialog-box').getByRole('button', { name: /^Remove/ }).first().click();
                ctx.record('slnx-without', await ctx.waitFor(() => !/Pinned/.test(text(ctx, 'Contoso.slnx')), 20, 250), text(ctx, 'Contoso.slnx'));
                ctx.record('tab-closes', await ctx.waitFor(async () => !(await editorTabs(ctx)).includes('Pinned Properties'), 20, 250), await tabsText(ctx));
                ctx.record('other-stays', await hasTab(ctx, 'Multi Properties')(), await tabsText(ctx));
            },
            expect: recorded(['slnx-without', 'tab-closes', 'other-stays']),
        },
        {
            id: '5.36', title: 'A profile typed into launchSettings.json in an editor shows in the Debug page at once; closed without saving, it goes', budget: 150,
            tour: {
                do: 'Open Shop.Web\'s Properties > **Debug**; open Shop.Web/Properties/launchSettings.json beside it (Ctrl+Enter in Quick Open); type `"Typed": { "commandName": "Project" },` after `"profiles": {`; close it with **Don\'t Save**.',
                expect: 'The editor is dirty, the file on disk unchanged, and Typed is in the Debug page at once; closed without saving, Typed goes (http and https stay) and the file is as before.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                // typed text goes into the editor as it is (no closing brackets or quotes added)
                writeFileSync(userSettingsPath(ctx), JSON.stringify({ ...userSettings(ctx), ...TYPING }, null, 2));
                const tree = await src(ctx);
                const before = text(ctx, LAUNCH);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Properties']);
                const page = await propertiesFrame(ctx, 'Shop.Web');
                if (!page) throw new Error('Shop.Web\'s tab did not open');
                await page.getByRole('tab', { name: 'Debug' }).click();
                const options = () => page.getByRole('listbox', { name: 'Launch profiles' }).getByRole('option').allTextContents();
                ctx.record('lists-http-https', await ctx.waitFor(async () => (await options()).includes('https'), 20, 250), json(await options()));
                // the file beside the tab, so both are visible (Ctrl+Enter in Quick Open)
                await ctx.win.keyboard.press('Control+p');
                await ctx.win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
                await ctx.win.keyboard.type('Shop.Web/Properties/launchSettings.json');
                ctx.record('quick-open-finds', await ctx.waitFor(async () => { const items = await ctx.L.quickItems(ctx.win); return items.length === 1 && /Shop\.Web/.test(items[0]); }, 10, 250), json(await ctx.L.quickItems(ctx.win)));
                await ctx.win.keyboard.press('Control+Enter');
                ctx.record('opens-beside', await ctx.waitFor(async () => await hasTab(ctx, 'launchSettings.json')() && await ctx.win.locator('.editor-group-container').count() === 2, 20, 250), await tabsText(ctx));
                // line 3 is "profiles": {, a new profile goes after it
                await ctx.win.keyboard.press('Control+g');
                await ctx.win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
                await ctx.win.keyboard.type('3');
                await ctx.win.keyboard.press('Enter');
                await ctx.win.locator('.quick-input-widget').waitFor({ state: 'hidden', timeout: 8000 });
                await ctx.win.keyboard.press('End');
                await ctx.win.keyboard.press('Enter');
                await ctx.win.keyboard.type('"Typed": { "commandName": "Project" },');
                const tab = ctx.win.locator('.tabs-container .tab').filter({ hasText: 'launchSettings.json' });
                ctx.record('dirty-disk-unchanged', await ctx.waitFor(async () => /\bdirty\b/.test(await tab.getAttribute('class', { timeout: 1000 }) ?? ''), 5, 250) && text(ctx, LAUNCH) === before, await tab.getAttribute('class'));
                ctx.record('typed-shows', await ctx.waitFor(async () => (await options()).includes('Typed'), 10, 250), json(await options()));
                // closed without saving: the editor's text is the file's again
                await tab.click();
                await ctx.L.closeActiveEditor(ctx.win);
                const save = await ctx.L.modal(ctx.win, 5);
                await save?.press("Don't Save");
                ctx.record('closed-goes', await ctx.waitFor(async () => { const o = await options(); return !o.includes('Typed') && o.includes('http') && o.includes('https'); }, 10, 250), json(await options()));
                ctx.record('disk-as-before', text(ctx, LAUNCH) === before);
            },
            expect: recorded(['lists-http-https', 'quick-open-finds', 'opens-beside', 'dirty-disk-unchanged', 'typed-shows', 'closed-goes', 'disk-as-before']),
        },
        {
            id: '5.37', title: 'Open Solution... to another solution closes the tab of a project it does not have; one it has stays', budget: 150,
            tour: {
                do: 'Write Other.slnx with Shop.Core only; open the Properties of **Shop.Web** and **Shop.Core**; run **.NET: Open Solution...** and pick **Other**.',
                expect: 'The tree shows Other; Shop.Web Properties closes, Shop.Core Properties stays and still answers.',
                doc: 'docs/project-properties.md',
            },
            run: async ctx => {
                const tree = await src(ctx);
                // written now: with two solutions at the start the extension would ask which one to open
                writeFileSync(ctx.at('Other.slnx'), '<Solution>\n  <Project Path="src/Shop.Core/Shop.Core.csproj" />\n</Solution>\n');
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Web', ['Properties']);
                await ctx.waitFor(hasTab(ctx, 'Shop.Web Properties'), 20, 250);
                await ctx.L.contextMenu(ctx.win, tree, 'Shop.Core', ['Properties']);
                ctx.record('both-tabs', await ctx.waitFor(async () => await hasTab(ctx, 'Shop.Web Properties')() && await hasTab(ctx, 'Shop.Core Properties')(), 20, 250), await tabsText(ctx));
                await command(ctx, '.NET: Open Solution...');
                await ctx.L.pickQuick(ctx.win, /^Other\b/);
                const other = await ctx.tree();
                const root = () => other.locator('.tree-node .node-name').first().innerText({ timeout: 1000 }).then(t => t.trim(), () => '');
                ctx.record('tree-other', await ctx.waitFor(async () => await root() === 'Other', 30, 250), await root());
                ctx.record('web-tab-closes', await ctx.waitFor(async () => !(await editorTabs(ctx)).includes('Shop.Web Properties'), 20, 250), await tabsText(ctx));
                // opening Other first disposes the solution before (no active solution for a moment): Shop.Core's tab waits for Other, which
                // has it. The tab must STAY: a close would come within 1 s
                const closed = await ctx.waitFor(async () => !await hasTab(ctx, 'Shop.Core Properties')(), 1, 200);
                ctx.record('core-tab-stays', !closed, await tabsText(ctx));
                ctx.record('core-answers', !!await propertiesFrame(ctx, 'Shop.Core'));
            },
            expect: recorded(['both-tabs', 'tree-other', 'web-tab-closes', 'core-tab-stays', 'core-answers']),
        },
        {
            id: '5.38', title: 'Clean-up: Contoso.slnx opened again, without Multi and Pinned; no Other.slnx', budget: 120,
            tour: { do: '(**.NET: Open Solution...** > Contoso; the files of 5.30 and Other.slnx taken out, the editor settings of 5.36 too)', expect: 'The tree shows Contoso with its projects as the sample has them.' },
            run: async ctx => {
                await freshP6(ctx, fresh);
                const tree = await ctx.tree();
                const root = () => tree.locator('.tree-node .node-name').first().innerText({ timeout: 1000 }).then(t => t.trim(), () => '');
                if (await root() !== 'Contoso') {
                    await command(ctx, '.NET: Open Solution...');
                    await ctx.L.pickQuick(ctx.win, /^Contoso\b/);
                    await ctx.waitFor(async () => await root() === 'Contoso', 30, 250);
                }
                rmSync(ctx.at('Other.slnx'), { force: true });
                files.restore(ctx, ['src/Multi', 'src/Pinned']);
                const user = userSettings(ctx);
                for (const key of Object.keys(TYPING)) delete user[key];
                writeFileSync(userSettingsPath(ctx), JSON.stringify(user, null, 2));
            },
            expect: [{
                id: '5.38/contoso-again',
                check: async ctx => {
                    const tree = await ctx.tree();
                    await collapseAll(ctx, tree);
                    await ctx.L.expandPath(ctx.win, tree, ['Contoso', 'src']);
                    const ok = await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Multi').count() === 0 && await ctx.L.rowByName(tree, 'Pinned').count() === 0 && await ctx.L.rowByName(tree, 'Shop.Web').count() === 1, 30, 250);
                    return { ok, detail: text(ctx, 'Contoso.slnx') };
                },
            }],
        },
    ],
};
