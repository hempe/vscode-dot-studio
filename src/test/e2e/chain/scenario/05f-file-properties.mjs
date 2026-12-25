// Chapter 5, part d: File Properties (check-file-properties.mjs, moved in nearly as it was: its assertions recorded with ctx.record).
// 5.50 gives Shop.Core a globbed data.json and Extra.cs, an explicit `<EmbeddedResource Include="Resources\logo.txt" />` and a linked
// ..\..\shared\shared.json (Shop.Web has appsettings.json, which the Web SDK copies); the steps open the tab from a file's menu and with F4
// (another file: the same tab, its title follows; Alt+Enter on the project still opens the project Properties), then assert the project
// file's text after each change: Copy to Output Directory on a globbed file (an Update item; Do not copy restores the file), Build Action
// Compile -> None -> Compile, Custom Tool Namespace on the explicit Include (typed, confirmed and cleared at once ends cleared, #104), Copy
// on the linked file, Do not copy on appsettings.json (Never), the project file open in an editor; then `dotnet build` copies the files as
// set. 5.59 puts the sample back.
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { collapseAll, fresh, json, recorded, tfm } from '../steps-lib.mjs';
import { dirty, editorTabs, focusEditor, scene, tab, text, command, freshP6 } from '../helpers/p6.mjs';

const CORE = 'src/Shop.Core/Shop.Core.csproj';
const WEB = 'src/Shop.Web/Shop.Web.csproj';
const files = scene('fileProperties');
const coreText = ctx => text(ctx, CORE);
const webText = ctx => text(ctx, WEB);
const normalized = t => t.replace(/\r\n/g, '\n');
/** The lines of `after` that are not in `before`, and the other way round */
const diff = (before, after) => {
    const a = normalized(before).split('\n'), b = normalized(after).split('\n');
    return { added: b.filter(line => !a.includes(line)), removed: a.filter(line => !b.includes(line)) };
};

/** The file Properties tab of `file` (the Project Properties tab has no "Project:" line) */
const tabOf = (ctx, file, project = 'Shop.Core') => ctx.L.findFrame(ctx.win, new RegExp(`${file.replace(/\./g, '\\.')}\\s+Project: ${project.replace(/\./g, '\\.')}`), 30);
const tabTitle = file => `${file} Properties`;
const fileTabs = async ctx => (await editorTabs(ctx)).filter(name => / Properties$/.test(name));
/** MSBuild has answered (no pending line): the fields take changes */
const evaluated = (ctx, page) => ctx.waitFor(async () => await page.getByText('Asking MSBuild', { exact: false }).count() === 0
    && await page.locator('#item-type').isEnabled({ timeout: 1000 }).catch(() => false), 90, 250);
async function pick(page, id, option) {
    await page.locator(`#${id}`).click();
    await page.getByRole('option', { name: option, exact: true }).click();
}
/** Focuses the row (the extension learns it through the webview) and presses the key */
async function keyOn(ctx, tree, name, key) {
    await ctx.L.rowByName(tree, name).click();
    await ctx.win.waitForTimeout(800); // deliberate: the extension learns the focused row through the webview (no state to wait for)
    await ctx.win.keyboard.press(key);
}
const shown = (page, id) => page.locator(`#${id}`).innerText({ timeout: 1000 }).catch(() => '');
const fieldOf = (page, id) => page.locator('.pp-field').filter({ has: page.locator(`#${id}`) });
/** Every editor closed, the tree collapsed and opened down to `path` */
async function at(ctx, path) {
    await freshP6(ctx, fresh);
    const tree = await ctx.tree();
    await collapseAll(ctx, tree);
    await ctx.L.expandPath(ctx.win, tree, path);
    return tree;
}
const CORE_PATH = ['Contoso', 'src', 'Shop.Core'];

export default {
    id: 5, title: 'Project settings', from: 'checkpoint-2',
    steps: [
        {
            id: '5.50', title: 'Setup for File Properties: Shop.Core gets data.json, Extra.cs, an explicit EmbeddedResource and a linked file', budget: 60,
            tour: {
                do: '(Shop.Core gets data.json, Extra.cs and Resources/logo.txt, an `<EmbeddedResource Include="Resources\\logo.txt" />` and `<None Include="..\\..\\shared\\shared.json" Link="shared.json" />`)',
                expect: 'The files show under Shop.Core.',
                doc: 'docs/file-properties.md',
            },
            run: async ctx => {
                files.write(ctx, {
                    'src/Shop.Core/data.json': '{ "data": 1 }\n',
                    'src/Shop.Core/Extra.cs': 'namespace Shop.Core;\n\npublic static class Extra\n{\n}\n',
                    'src/Shop.Core/Resources/logo.txt': 'logo\n',
                    'shared/shared.json': '{ "shared": true }\n',
                    // the explicit Include and the linked file, in an ItemGroup of their own at the end
                    [CORE]: old => old.replace(/<\/Project>\s*$/,
                        '  <ItemGroup>\n    <EmbeddedResource Include="Resources\\logo.txt" />\n    <None Include="..\\..\\shared\\shared.json" Link="shared.json" />\n  </ItemGroup>\n\n</Project>\n'),
                    // unchanged here; kept for 5.59 (5.56 writes into it)
                    [WEB]: old => old,
                });
                const tree = await at(ctx, CORE_PATH);
                if (!await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'data.json').count() > 0 && await ctx.L.rowByName(tree, 'shared.json').count() > 0, 30, 250)) throw new Error('the new files do not show under Shop.Core');
            },
        },
        {
            id: '5.51', title: 'File Properties from a file\'s menu and with F4: one tab that follows the file; Alt+Enter on the project still opens the project\'s', budget: 240,
            tour: {
                do: 'Right-click **data.json** > **Properties**; select **Extra.cs** and press **F4**; select **Shop.Core** and press **Alt+Enter**.',
                expect: 'data.json Properties shows Build Action None; F4 shows Extra.cs (Compile) in the same tab, titled Extra.cs Properties; Alt+Enter opens Shop.Core\'s project Properties.',
                doc: 'docs/file-properties.md',
            },
            run: async ctx => {
                const tree = await at(ctx, CORE_PATH);
                await ctx.L.contextMenu(ctx.win, tree, 'data.json', ['Properties']);
                const page = await tabOf(ctx, 'data.json');
                ctx.record('menu-opens', !!page && (await fileTabs(ctx)).includes(tabTitle('data.json')), json(await editorTabs(ctx)));
                ctx.record('data-json-none', !!page && await evaluated(ctx, page) && /None/.test(await shown(page, 'item-type')), page && await shown(page, 'item-type'));
                await keyOn(ctx, tree, 'Extra.cs', 'F4');
                const extra = await tabOf(ctx, 'Extra.cs');
                ctx.record('f4-same-tab', !!extra && await ctx.waitFor(async () => json(await fileTabs(ctx)) === json([tabTitle('Extra.cs')]), 20, 250), json(await fileTabs(ctx)));
                ctx.record('extra-compile', !!extra && await evaluated(ctx, extra) && /Compile/.test(await shown(extra, 'item-type')), extra && await shown(extra, 'item-type'));
                await keyOn(ctx, tree, 'Shop.Core', 'Alt+Enter');
                ctx.record('alt-enter-project', !!await ctx.L.findFrame(ctx.win, /Shop\.Core\s+Configuration: Debug/, 30), json(await editorTabs(ctx)));
            },
            expect: recorded(['menu-opens', 'data-json-none', 'f4-same-tab', 'extra-compile', 'alt-enter-project']),
        },
        {
            id: '5.52', title: 'Copy to Output Directory on a globbed file: an Update item; Do not copy restores the project file', budget: 240,
            tour: {
                do: 'F4 on **data.json**; Copy to Output Directory **Copy if newer**, then **Do not copy**, then **Copy always**.',
                expect: 'Do not copy shows first; Copy if newer adds `<None Update="data.json">` with PreserveNewest (three lines, nothing else), Set here; Do not copy makes the project file as before; Copy always writes Always.',
                doc: 'docs/file-properties.md',
            },
            run: async ctx => {
                const tree = await at(ctx, CORE_PATH);
                await keyOn(ctx, tree, 'data.json', 'F4');
                const page = await tabOf(ctx, 'data.json');
                await evaluated(ctx, page);
                ctx.record('do-not-copy-shown', /Do not copy/.test(await shown(page, 'metadata-CopyToOutputDirectory')), await shown(page, 'metadata-CopyToOutputDirectory'));
                const before = coreText(ctx);
                await pick(page, 'metadata-CopyToOutputDirectory', 'Copy if newer');
                const update = '    <None Update="data.json">\n      <CopyToOutputDirectory>PreserveNewest</CopyToOutputDirectory>\n    </None>\n';
                ctx.record('update-item', await ctx.waitFor(() => normalized(coreText(ctx)).includes(update), 20, 250), coreText(ctx));
                const d = diff(before, coreText(ctx));
                ctx.record('nothing-else', d.removed.length === 0 && d.added.length === 3, json(d));
                ctx.record('set-here', await ctx.waitFor(async () => /Set here/.test(await fieldOf(page, 'metadata-CopyToOutputDirectory').innerText({ timeout: 1000 })), 20, 250));
                await evaluated(ctx, page);
                await pick(page, 'metadata-CopyToOutputDirectory', 'Do not copy');
                ctx.record('do-not-copy-restores', await ctx.waitFor(() => coreText(ctx) === before, 20, 250), coreText(ctx));
                await evaluated(ctx, page);
                await pick(page, 'metadata-CopyToOutputDirectory', 'Copy always');
                ctx.record('copy-always', await ctx.waitFor(() => /<CopyToOutputDirectory>Always<\/CopyToOutputDirectory>/.test(coreText(ctx)), 20, 250), coreText(ctx));
            },
            expect: recorded(['do-not-copy-shown', 'update-item', 'nothing-else', 'set-here', 'do-not-copy-restores', 'copy-always']),
        },
        {
            id: '5.53', title: 'Build Action Compile -> None (Remove + Include) -> Compile (the project file as before)', budget: 240,
            tour: {
                do: 'F4 on **Extra.cs**; Build Action **None**, then **Compile**.',
                expect: 'None writes `<Compile Remove="Extra.cs" />` and `<None Include="Extra.cs" />` and the tab shows None; Compile takes both out again and the tab shows Compile.',
                doc: 'docs/file-properties.md',
            },
            run: async ctx => {
                const tree = await at(ctx, CORE_PATH);
                await keyOn(ctx, tree, 'Extra.cs', 'F4');
                const page = await tabOf(ctx, 'Extra.cs');
                await evaluated(ctx, page);
                const before = coreText(ctx);
                await pick(page, 'item-type', 'None');
                ctx.record('compile-to-none', await ctx.waitFor(() => /<Compile Remove="Extra\.cs" \/>\r?\n\s*<None Include="Extra\.cs" \/>/.test(coreText(ctx)), 20, 250), coreText(ctx));
                ctx.record('shows-none', await ctx.waitFor(async () => /None/.test(await shown(page, 'item-type')), 60, 250), await shown(page, 'item-type'));
                await evaluated(ctx, page);
                await pick(page, 'item-type', 'Compile');
                ctx.record('none-to-compile', await ctx.waitFor(() => coreText(ctx) === before, 20, 250), coreText(ctx));
                ctx.record('shows-compile', await ctx.waitFor(async () => /Compile/.test(await shown(page, 'item-type')), 60, 250), await shown(page, 'item-type'));
            },
            expect: recorded(['compile-to-none', 'shows-none', 'none-to-compile', 'shows-compile']),
        },
        {
            id: '5.54', title: 'Custom Tool Namespace on an explicit Include: a child of it; emptied, self-closing again; typed and cleared at once ends cleared (#104)', budget: 240,
            tour: {
                do: 'F4 on **Resources > logo.txt**; type `Contoso.Resources` into Custom Tool Namespace and Enter; empty it and Tab; type `Quick.Namespace`, Enter, empty it, Enter at once.',
                expect: 'Build Action EmbeddedResource; the value goes into the file\'s own Include (no Update), Set here; emptied, the Include is self-closing again; the quick clear also ends with the project file as before and the field empty.',
                doc: 'docs/file-properties.md',
            },
            run: async ctx => {
                const tree = await at(ctx, [...CORE_PATH, 'Resources']);
                await keyOn(ctx, tree, 'logo.txt', 'F4');
                const page = await tabOf(ctx, 'logo.txt');
                await evaluated(ctx, page);
                ctx.record('embedded-resource', /EmbeddedResource/.test(await shown(page, 'item-type')), await shown(page, 'item-type'));
                const before = coreText(ctx);
                const input = page.locator('#metadata-CustomToolNamespace');
                await input.click();
                await input.fill('Contoso.Resources');
                await input.press('Enter');
                const block = '    <EmbeddedResource Include="Resources\\logo.txt">\n      <CustomToolNamespace>Contoso.Resources</CustomToolNamespace>\n    </EmbeddedResource>\n';
                ctx.record('child-of-include', await ctx.waitFor(() => normalized(coreText(ctx)).includes(block), 20, 250), coreText(ctx));
                ctx.record('no-update-item', !/Update="Resources\\logo\.txt"/.test(coreText(ctx)), coreText(ctx));
                // the tab shows the value it wrote before the next change (a change typed before that compares with the old value)
                ctx.record('namespace-set-here', await ctx.waitFor(async () => /Set here/.test(await fieldOf(page, 'metadata-CustomToolNamespace').innerText({ timeout: 1000 })), 60, 250));
                await evaluated(ctx, page);
                await input.click();
                await input.fill('');
                await ctx.win.keyboard.press('Tab');
                ctx.record('emptied-self-closing', await ctx.waitFor(() => coreText(ctx) === before, 20, 250), coreText(ctx));
                // #104: a value confirmed with Enter and cleared at once (before the tab's new state comes) is written as cleared
                await evaluated(ctx, page);
                await input.click();
                await input.fill('Quick.Namespace');
                await input.press('Enter');
                await input.fill('');
                await input.press('Enter');
                // a clear that was not sent would leave <CustomToolNamespace>Quick.Namespace</CustomToolNamespace>: the first write lands
                // within 3 s, so the file must be as before after that
                await ctx.waitFor(() => /Quick\.Namespace/.test(coreText(ctx)), 3, 250);
                ctx.record('quick-clear', await ctx.waitFor(() => coreText(ctx) === before, 20, 250), coreText(ctx));
                ctx.record('quick-clear-field-empty', await input.inputValue().catch(() => '?') === '', await input.inputValue().catch(() => '?'));
            },
            expect: recorded(['embedded-resource', 'child-of-include', 'no-update-item', 'namespace-set-here', 'emptied-self-closing', 'quick-clear', 'quick-clear-field-empty']),
        },
        {
            id: '5.55', title: 'A linked file: marked as linked; Copy if newer goes on its linking Include, Link kept', budget: 180,
            tour: {
                do: 'F4 on **shared.json** (linked from ../../shared); Copy to Output Directory **Copy if newer**.',
                expect: 'The tab says Linked file; the value goes on `<None Include="..\\..\\shared\\shared.json" Link="shared.json">`.',
                doc: 'docs/file-properties.md',
            },
            run: async ctx => {
                const tree = await at(ctx, CORE_PATH);
                await keyOn(ctx, tree, 'shared.json', 'F4');
                const page = await tabOf(ctx, 'shared.json');
                await evaluated(ctx, page);
                ctx.record('linked-marked', await page.getByText('Linked file', { exact: true }).count() === 1);
                await pick(page, 'metadata-CopyToOutputDirectory', 'Copy if newer');
                const block = '    <None Include="..\\..\\shared\\shared.json" Link="shared.json">\n      <CopyToOutputDirectory>PreserveNewest</CopyToOutputDirectory>\n    </None>\n';
                ctx.record('on-linking-include', await ctx.waitFor(() => normalized(coreText(ctx)).includes(block), 20, 250), coreText(ctx));
            },
            expect: recorded(['linked-marked', 'on-linking-include']),
        },
        {
            id: '5.56', title: 'appsettings.json of Shop.Web: Content, Copy if newer from the SDK; Do not copy writes Never', budget: 180,
            tour: {
                do: 'Right-click **Shop.Web > appsettings.json** > **Properties**; Copy to Output Directory **Do not copy**.',
                expect: 'Build Action Content, Copy if newer (Default); Do not copy adds `<Content Update="appsettings.json">` with Never to Shop.Web.csproj (nothing removed) and the field shows Do not copy.',
                doc: 'docs/file-properties.md',
            },
            run: async ctx => {
                const tree = await at(ctx, ['Contoso', 'src', 'Shop.Web']);
                const webOriginal = webText(ctx);
                // appsettings.json has nested files: a click opens it in an editor, which takes the keys
                await ctx.L.contextMenu(ctx.win, tree, 'appsettings.json', ['Properties']);
                const page = await tabOf(ctx, 'appsettings.json', 'Shop.Web');
                await evaluated(ctx, page);
                ctx.record('content-sdk-default', /Content/.test(await shown(page, 'item-type')) && /Copy if newer/.test(await shown(page, 'metadata-CopyToOutputDirectory'))
                    && /Default/.test(await fieldOf(page, 'metadata-CopyToOutputDirectory').innerText()), `${await shown(page, 'item-type')} / ${await shown(page, 'metadata-CopyToOutputDirectory')}`);
                await pick(page, 'metadata-CopyToOutputDirectory', 'Do not copy');
                const update = '    <Content Update="appsettings.json">\n      <CopyToOutputDirectory>Never</CopyToOutputDirectory>\n    </Content>\n';
                ctx.record('never-written', await ctx.waitFor(() => normalized(webText(ctx)).includes(update), 20, 250), webText(ctx));
                ctx.record('field-do-not-copy', await ctx.waitFor(async () => /Do not copy/.test(await shown(page, 'metadata-CopyToOutputDirectory')), 60, 250), await shown(page, 'metadata-CopyToOutputDirectory'));
                ctx.record('only-added', diff(webOriginal, webText(ctx)).removed.length === 0, json(diff(webOriginal, webText(ctx))));
            },
            expect: recorded(['content-sdk-default', 'never-written', 'field-do-not-copy', 'only-added']),
        },
        {
            id: '5.57', title: 'With Shop.Core.csproj open, a change lands in the editor unsaved; after Ctrl+S MSBuild answers with it', budget: 240,
            tour: {
                do: 'Open Shop.Core.csproj; F4 on **data.json**; type `TextTemplatingFileGenerator` into Custom Tool and Enter; Ctrl+S in the project file; empty the field, Tab, Ctrl+S.',
                expect: 'The project file\'s editor gets dirty, the file on disk stays, the tab says the project file has unsaved changes; Ctrl+S writes the Generator, and the field shows it, Set here; emptied and saved, no Generator.',
                doc: 'docs/file-properties.md',
            },
            run: async ctx => {
                const tree = await at(ctx, CORE_PATH);
                await ctx.win.keyboard.press('Control+p');
                await ctx.win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
                await ctx.win.keyboard.type('Shop.Core.csproj');
                await ctx.win.locator('.quick-input-list .monaco-list-row').filter({ hasText: 'Shop.Core.csproj' }).first().waitFor({ timeout: 10000 });
                await ctx.win.keyboard.press('Enter');
                await ctx.waitFor(async () => (await editorTabs(ctx)).includes('Shop.Core.csproj'), 20, 250);
                await keyOn(ctx, tree, 'data.json', 'F4');
                const page = await tabOf(ctx, 'data.json');
                await evaluated(ctx, page);
                const onDisk = coreText(ctx);
                const input = page.locator('#metadata-Generator');
                await input.click();
                await input.fill('TextTemplatingFileGenerator');
                await input.press('Enter');
                ctx.record('editor-dirty', await ctx.waitFor(() => dirty(ctx, 'Shop.Core.csproj'), 20, 250), await tab(ctx, 'Shop.Core.csproj').getAttribute('class').catch(() => ''));
                ctx.record('disk-unchanged', coreText(ctx) === onDisk);
                ctx.record('unsaved-line', await ctx.waitFor(async () => await page.getByText('The project file has unsaved changes', { exact: false }).count() > 0, 20, 250));
                const save = async () => {
                    await focusEditor(ctx, 'Shop.Core.csproj');
                    await ctx.win.keyboard.press('Control+s');
                };
                await save();
                ctx.record('ctrl-s-writes', (await ctx.file(CORE, t => /<Generator>TextTemplatingFileGenerator<\/Generator>/.test(t), 20)).ok, coreText(ctx));
                await tab(ctx, tabTitle('data.json')).click();
                ctx.record('msbuild-answers-value', await ctx.waitFor(async () => await page.getByText('The project file has unsaved changes', { exact: false }).count() === 0
                    && await page.locator('#metadata-Generator').inputValue({ timeout: 1000 }) === 'TextTemplatingFileGenerator'
                    && /Set here/.test(await fieldOf(page, 'metadata-Generator').innerText({ timeout: 1000 })), 60, 250));
                // back out, so that the build does not look for the generator
                await input.click();
                await input.fill('');
                await ctx.win.keyboard.press('Tab');
                await ctx.waitFor(() => dirty(ctx, 'Shop.Core.csproj'), 20, 250);
                await save();
                ctx.record('emptied-saved', (await ctx.file(CORE, t => !/<Generator>/.test(t), 20)).ok, coreText(ctx));
            },
            expect: recorded(['editor-dirty', 'disk-unchanged', 'unsaved-line', 'ctrl-s-writes', 'msbuild-answers-value', 'emptied-saved']),
        },
        {
            id: '5.58', title: 'dotnet build of Shop.Web copies the files as set: data.json and shared.json, not logo.txt and appsettings.json', budget: 420,
            tour: {
                do: 'Run `dotnet build src/Shop.Web/Shop.Web.csproj`.',
                expect: 'It passes; Shop.Core\'s output has data.json and shared.json and no Resources/logo.txt; Shop.Web\'s output has appsettings.Development.json and no appsettings.json.',
                doc: 'docs/file-properties.md',
            },
            run: async ctx => {
                await freshP6(ctx, fresh);
                const coreBin = ctx.at('src', 'Shop.Core', 'bin', 'Debug', tfm());
                const webBin = ctx.at('src', 'Shop.Web', 'bin', 'Debug', tfm());
                // an earlier build of the chain copied appsettings.json: the build of this step decides
                for (const file of [join(coreBin, 'data.json'), join(coreBin, 'shared.json'), join(coreBin, 'Resources', 'logo.txt'), join(webBin, 'appsettings.json'), join(webBin, 'appsettings.Development.json')]) rmSync(file, { force: true });
                const output = await ctx.L.sh(ctx.ws, 'dotnet build src/Shop.Web/Shop.Web.csproj -nologo -v q -clp:NoSummary && echo BUILD-OK');
                ctx.record('build-passes', /BUILD-OK/.test(output), output.slice(-1500));
                ctx.record('data-json-copied', existsSync(join(coreBin, 'data.json')));
                ctx.record('shared-json-copied', existsSync(join(coreBin, 'shared.json')));
                ctx.record('logo-not-copied', !existsSync(join(coreBin, 'Resources', 'logo.txt')));
                ctx.record('appsettings-not-copied', !existsSync(join(webBin, 'appsettings.json')));
                ctx.record('development-copied', existsSync(join(webBin, 'appsettings.Development.json')));
            },
            expect: recorded(['build-passes', 'data-json-copied', 'shared-json-copied', 'logo-not-copied', 'appsettings-not-copied', 'development-copied']),
        },
        {
            id: '5.59', title: 'Clean-up: Shop.Core and Shop.Web as the sample has them', budget: 60,
            tour: { do: '(the files of 5.50 taken out, the project files as before)', expect: 'Shop.Core shows no data.json.' },
            run: async ctx => {
                await freshP6(ctx, fresh);
                files.restore(ctx, ['src/Shop.Core/Resources', 'shared']);
            },
            expect: [{
                id: '5.59/sample-again',
                check: async ctx => {
                    const tree = await at(ctx, CORE_PATH);
                    const ok = await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'data.json').count() === 0 && !/Update="appsettings\.json"/.test(webText(ctx)), 30, 250);
                    return { ok, detail: webText(ctx).slice(0, 400) };
                },
            }],
        },
    ],
};
