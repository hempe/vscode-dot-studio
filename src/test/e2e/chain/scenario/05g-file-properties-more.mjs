// Chapter 5, part g: what check-file-properties-more.mjs adds to File Properties (moved in nearly as it was: its assertions recorded with
// ctx.record; 5.10 has its globbed Labels.resx of Shop.Web). 5.60 adds two projects to Contoso.slnx (Shop.Wpf: WPF on <tfm>-windows with
// EnableWindowsTargeting, so it evaluates on Linux; Shop.Multi: <tfm>;net8.0) and gives Shop.Core a Named.txt with its own Include and
// metadata, a Labels.resx, a value under a Condition, a file included under a Condition and an excluded file. Then: Build Action renames an
// item in place; Custom Tool on a .resx; the conditioned value (Show in project file); the conditioned Include refused; an excluded file;
// the first framework's values of a multi-targeted project; WPF's Build Actions. 5.68 puts the sample back. Not here: the tab in Chinese
// (another VS Code start: S-chinese).
import { collapseAll, fresh, json, recorded, tfm } from '../steps-lib.mjs';
import { editorTabs, scene, tab, text, command, freshP6 } from '../helpers/p6.mjs';

const CORE = 'src/Shop.Core/Shop.Core.csproj';
const files = scene('filePropertiesMore');
const resx = '<?xml version="1.0" encoding="utf-8"?>\n<root>\n  <resheader name="resmimetype"><value>text/microsoft-resx</value></resheader>\n'
    + '  <resheader name="version"><value>2.0</value></resheader>\n  <data name="Hello" xml:space="preserve"><value>Hello</value></data>\n</root>\n';
const coreText = ctx => text(ctx, CORE);
const normalized = t => t.replace(/\r\n/g, '\n');
const lineOf = (t, pattern) => normalized(t).split('\n').findIndex(line => pattern.test(line));
const tabOf = (ctx, file, project = 'Shop.Core') => ctx.L.findFrame(ctx.win, new RegExp(`${file.replace(/\./g, '\\.')}\\s+Project: ${project.replace(/\./g, '\\.')}`), 30);
const evaluated = (ctx, page) => ctx.waitFor(async () => await page.getByText('Asking MSBuild', { exact: false }).count() === 0
    && await page.locator('#item-type').isEnabled({ timeout: 1000 }).catch(() => false), 90, 250);
async function pick(page, id, option) {
    await page.locator(`#${id}`).click();
    await page.getByRole('option', { name: option, exact: true }).click();
}
async function options(ctx, page, id) {
    await page.locator(`#${id}`).click();
    const list = await page.getByRole('option').allInnerTexts();
    await ctx.win.keyboard.press('Escape');
    return list.map(s => s.trim());
}
const shown = (page, id) => page.locator(`#${id}`).innerText({ timeout: 1000 }).catch(() => '');
const fieldOf = (page, id) => page.locator('.pp-field').filter({ has: page.locator(`#${id}`) });
/** F4 on the row (the extension learns the focused row through the webview). Pressed again while the Properties tab does not show the
 *  file: on Windows CI one F4 after Show in project file opened nothing (the tab stayed on cond.json, run 51750909277; F4 acts on the node
 *  the webview reported focused) */
async function f4(ctx, tree, name) {
    for (let attempt = 0; attempt < 3; attempt++) {
        await ctx.L.rowByName(tree, name).click();
        await ctx.win.waitForTimeout(800); // deliberate: the extension learns the focused row through the webview (no state to wait for)
        await ctx.win.keyboard.press('F4');
        // the tab's heading: the file, then "Project: Shop..." (in Chinese another label, the same colon); not the tree's rows
        if (await ctx.L.findFrame(ctx.win, new RegExp(`${name.replace(/\./g, '\\.')}\\s+[^\\n]*?[:：]\\s*Shop\\.`), 10)) return;
        ctx.note(`F4 on ${name} showed no Properties tab for it (attempt ${attempt + 1})`);
    }
}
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
            id: '5.60', title: 'Setup for File Properties: Shop.Wpf and Shop.Multi in Contoso.slnx; Shop.Core\'s files with an Include, conditions, an exclusion', budget: 90,
            tour: {
                do: '(Shop.Wpf: WPF on <tfm>-windows; Shop.Multi: two frameworks with a file conditioned on each; Shop.Core: Resources/Named.txt with `<LogicalName>`, Labels.resx, cond.json copied only in Debug, debugonly.txt included only in Debug, Excluded.txt removed)',
                expect: 'Shop.Multi and Shop.Wpf show under src.',
                doc: 'docs/file-properties.md',
            },
            run: async ctx => {
                await freshP6(ctx, fresh);
                const t = tfm();
                files.write(ctx, {
                    'src/Shop.Core/Resources/Named.txt': 'named\n',
                    'src/Shop.Core/Labels.resx': resx,
                    'src/Shop.Core/cond.json': '{}\n',
                    'src/Shop.Core/debugonly.txt': 'debug\n',
                    'src/Shop.Core/Excluded.txt': 'excluded\n',
                    'src/Shop.Wpf/Shop.Wpf.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <OutputType>WinExe</OutputType>\n'
                        + `    <TargetFramework>${t}-windows</TargetFramework>\n    <UseWPF>true</UseWPF>\n    <EnableWindowsTargeting>true</EnableWindowsTargeting>\n  </PropertyGroup>\n\n</Project>\n`,
                    'src/Shop.Wpf/MainWindow.xaml': '<Window x:Class="Shop.Wpf.MainWindow" xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"\n        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" Title="Shop" />\n',
                    'src/Shop.Multi/Shop.Multi.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFrameworks>${t};net8.0</TargetFrameworks>\n  </PropertyGroup>\n\n`
                        + `  <ItemGroup>\n    <None Update="ten.json" Condition="'$(TargetFramework)' == '${t}'">\n      <CopyToOutputDirectory>Always</CopyToOutputDirectory>\n    </None>\n`
                        + '    <None Update="eight.json" Condition="\'$(TargetFramework)\' == \'net8.0\'">\n      <CopyToOutputDirectory>Always</CopyToOutputDirectory>\n    </None>\n  </ItemGroup>\n\n</Project>\n',
                    'src/Shop.Multi/ten.json': '{}\n',
                    'src/Shop.Multi/eight.json': '{}\n',
                    'Contoso.slnx': old => old.replace('    <Project Path="src/Shop.Core/Shop.Core.csproj" />',
                        '    <Project Path="src/Shop.Core/Shop.Core.csproj" />\n    <Project Path="src/Shop.Multi/Shop.Multi.csproj" />\n    <Project Path="src/Shop.Wpf/Shop.Wpf.csproj" />'),
                    [CORE]: old => old.replace(/<\/Project>\s*$/, `  <ItemGroup>
    <EmbeddedResource Include="Resources\\Named.txt">
      <LogicalName>Shop.Named</LogicalName>
    </EmbeddedResource>
    <None Update="cond.json" Condition="'$(Configuration)' == 'Debug'">
      <CopyToOutputDirectory>Always</CopyToOutputDirectory>
    </None>
    <None Remove="Excluded.txt" />
  </ItemGroup>

  <ItemGroup Condition="'$(Configuration)' == 'Debug'">
    <Content Include="debugonly.txt" />
  </ItemGroup>

</Project>
`),
                });
                const tree = await at(ctx, ['Contoso', 'src']);
                if (!await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Shop.Multi').count() > 0 && await ctx.L.rowByName(tree, 'Shop.Wpf').count() > 0, 30, 250)) throw new Error('Shop.Multi and Shop.Wpf do not show under src');
            },
        },
        {
            id: '5.61', title: 'Build Action on a file with its own Include and metadata: the item renamed in place, the metadata kept', budget: 180,
            tour: {
                do: 'F4 on **Shop.Core > Resources > Named.txt**; Build Action **Content**, then **EmbeddedResource**.',
                expect: 'EmbeddedResource first; Content renames the item on the same line (the path as written, `<LogicalName>` kept, no Remove), the tab shows Content; back, the project file is as before.',
                doc: 'docs/file-properties.md',
            },
            run: async ctx => {
                const tree = await at(ctx, [...CORE_PATH, 'Resources']);
                await f4(ctx, tree, 'Named.txt');
                const page = await tabOf(ctx, 'Named.txt');
                ctx.record('embedded-resource', !!page && await evaluated(ctx, page) && /EmbeddedResource/.test(await shown(page, 'item-type')), page && await shown(page, 'item-type'));
                if (!page) throw new Error('the tab of Named.txt did not open');
                const before = coreText(ctx);
                const line = lineOf(before, /<EmbeddedResource Include="Resources\\Named\.txt">/);
                await pick(page, 'item-type', 'Content');
                const block = '    <Content Include="Resources\\Named.txt">\n      <LogicalName>Shop.Named</LogicalName>\n    </Content>\n';
                ctx.record('renamed-in-place', await ctx.waitFor(() => normalized(coreText(ctx)).includes(block), 20, 250), coreText(ctx));
                ctx.record('same-line', lineOf(coreText(ctx), /<Content Include="Resources\\Named\.txt">/) === line && !/Remove="Resources\\Named\.txt"/.test(coreText(ctx)), coreText(ctx));
                ctx.record('shows-content', await ctx.waitFor(async () => /Content/.test(await shown(page, 'item-type')), 60, 250), await shown(page, 'item-type'));
                await evaluated(ctx, page);
                await pick(page, 'item-type', 'EmbeddedResource');
                ctx.record('back-as-before', await ctx.waitFor(() => coreText(ctx) === before, 20, 250), coreText(ctx));
            },
            expect: recorded(['embedded-resource', 'renamed-in-place', 'same-line', 'shows-content', 'back-as-before']),
        },
        {
            id: '5.62', title: 'Custom Tool on a globbed .resx: ResXFileCodeGenerator goes into an Update item', budget: 150,
            tour: {
                do: 'F4 on **Shop.Core > Labels.resx**; type `ResXFileCodeGenerator` into Custom Tool and Enter.',
                expect: 'Build Action EmbeddedResource; `<EmbeddedResource Update="Labels.resx">` with the Generator; the field says Set here.',
                doc: 'docs/file-properties.md',
            },
            run: async ctx => {
                const tree = await at(ctx, CORE_PATH);
                await f4(ctx, tree, 'Labels.resx');
                const page = await tabOf(ctx, 'Labels.resx');
                if (!page) throw new Error('the tab of Labels.resx did not open');
                await evaluated(ctx, page);
                // (5.10/build-action maps the old check's "a globbed .resx is an EmbeddedResource": Labels.resx of Shop.Web)
                const input = page.locator('#metadata-Generator');
                await input.click();
                await input.fill('ResXFileCodeGenerator');
                await input.press('Enter');
                const update = '    <EmbeddedResource Update="Labels.resx">\n      <Generator>ResXFileCodeGenerator</Generator>\n    </EmbeddedResource>\n';
                ctx.record('update-item', await ctx.waitFor(() => normalized(coreText(ctx)).includes(update), 20, 250), coreText(ctx));
                ctx.record('set-here', await ctx.waitFor(async () => /Set here/.test(await fieldOf(page, 'metadata-Generator').innerText({ timeout: 1000 })), 60, 250));
            },
            expect: recorded(['update-item', 'set-here']),
        },
        {
            id: '5.63', title: 'A value under a Condition: shown with the note; Show in project file opens it at its line', budget: 150,
            tour: {
                do: 'F4 on **cond.json**; click **Show ... in project file** at Copy to Output Directory.',
                expect: 'Copy always (the Debug value) with the note "Set under a condition in the project file"; Shop.Core.csproj opens at the conditioned value\'s line.',
                doc: 'docs/file-properties.md',
            },
            run: async ctx => {
                const tree = await at(ctx, CORE_PATH);
                await f4(ctx, tree, 'cond.json');
                const page = await tabOf(ctx, 'cond.json');
                if (!page) throw new Error('the tab of cond.json did not open');
                await evaluated(ctx, page);
                ctx.record('debug-value', /Copy always/.test(await shown(page, 'metadata-CopyToOutputDirectory')), await shown(page, 'metadata-CopyToOutputDirectory'));
                const field = fieldOf(page, 'metadata-CopyToOutputDirectory');
                ctx.record('condition-note', /Set under a condition in the project file/.test(await field.innerText()), await field.innerText());
                await field.getByRole('button', { name: /Show .* in project file/ }).click();
                const conditionLine = lineOf(coreText(ctx), /<None Update="cond\.json" Condition=/) + 1;
                ctx.record('opens-project-file', await ctx.waitFor(async () => (await editorTabs(ctx)).includes('Shop.Core.csproj'), 20, 250), json(await editorTabs(ctx)));
                const position = async () => (await ctx.win.locator('.statusbar-item[id="status.editor.selection"]').innerText({ timeout: 1000 }).catch(() => '')).trim();
                ctx.record('at-line', await ctx.waitFor(async () => {
                    const m = /Ln (\d+)/.exec(await position());
                    return !!m && [conditionLine, conditionLine + 1].includes(Number(m[1]));
                }, 20, 250), `${await position()} (line ${conditionLine})`);
                await tab(ctx, 'cond.json Properties').click();
            },
            expect: recorded(['debug-value', 'condition-note', 'opens-project-file', 'at-line']),
        },
        {
            id: '5.64', title: 'A file included under a Condition: another Build Action is refused with the reason', budget: 150,
            tour: {
                do: 'F4 on **debugonly.txt**; pick Build Action **None**.',
                expect: 'Content first; the tab says debugonly.txt is included under a condition (change its Build Action there); the project file is unchanged.',
                doc: 'docs/file-properties.md',
            },
            run: async ctx => {
                const tree = await at(ctx, CORE_PATH);
                await f4(ctx, tree, 'debugonly.txt');
                const page = await tabOf(ctx, 'debugonly.txt');
                if (!page) throw new Error('the tab of debugonly.txt did not open');
                await evaluated(ctx, page);
                ctx.record('content', /Content/.test(await shown(page, 'item-type')), await shown(page, 'item-type'));
                const before = coreText(ctx);
                await pick(page, 'item-type', 'None');
                ctx.record('refused', await ctx.waitFor(async () => /debugonly\.txt is included under a condition in the project file: change its Build Action there\./
                    .test(await page.locator('body').innerText({ timeout: 1000 })), 30, 250), await page.locator('body').innerText());
                ctx.record('unchanged', coreText(ctx) === before, coreText(ctx));
            },
            expect: recorded(['content', 'refused', 'unchanged']),
        },
        {
            id: '5.65', title: 'An excluded file (Show All Files): File Name and Full Path only, with the note that it is not part of the project', budget: 150,
            tour: {
                do: 'Click **Show All Files**; F4 on **Excluded.txt**; Show All Files off again.',
                expect: 'Excluded.txt shows; its tab says it is not part of the project and has no Build Action, only File Name and Full Path.',
                doc: 'docs/file-properties.md',
            },
            run: async ctx => {
                const tree = await at(ctx, CORE_PATH);
                const toolbar = ctx.L.solutionToolbar(ctx.win, tree);
                await toolbar.click('Show All Files');
                try {
                    ctx.record('shows', await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Excluded.txt').count() > 0, 30, 250));
                    await f4(ctx, tree, 'Excluded.txt');
                    const page = await ctx.L.findFrame(ctx.win, /Excluded\.txt\s+Project: Shop\.Core/, 30);
                    ctx.record('tab-opens', !!page, json(await editorTabs(ctx)));
                    if (page) {
                        ctx.record('not-part', await ctx.waitFor(async () => /Excluded\.txt is not part of the project: include it in the project to set its properties\./
                            .test(await page.locator('body').innerText({ timeout: 1000 })), 30, 250), await page.locator('body').innerText());
                        ctx.record('names-only', await page.locator('#item-type').count() === 0 && /Excluded\.txt/.test(await shown(page, 'full-path')), await page.locator('body').innerText());
                    }
                } finally {
                    await toolbar.click('Show All Files');
                }
            },
            expect: recorded(['shows', 'tab-opens', 'not-part', 'names-only']),
        },
        {
            id: '5.66', title: 'A multi-targeted project: the values of its first framework (one conditioned on it shows, one on net8.0 does not)', budget: 180,
            tour: {
                do: 'F4 on **Shop.Multi > ten.json**, then on **eight.json**.',
                expect: 'MSBuild answers (None); ten.json, conditioned on the first framework, says Copy always; eight.json, conditioned on net8.0, Do not copy.',
                doc: 'docs/file-properties.md',
            },
            run: async ctx => {
                const tree = await at(ctx, ['Contoso', 'src', 'Shop.Multi']);
                await f4(ctx, tree, 'ten.json');
                let page = await tabOf(ctx, 'ten.json', 'Shop.Multi');
                ctx.record('msbuild-answers', !!page && await evaluated(ctx, page) && /None/.test(await shown(page, 'item-type')), page && await page.locator('body').innerText());
                if (!page) throw new Error('the tab of ten.json did not open');
                ctx.record('first-framework', /Copy always/.test(await shown(page, 'metadata-CopyToOutputDirectory')), await shown(page, 'metadata-CopyToOutputDirectory'));
                await f4(ctx, tree, 'eight.json');
                page = await tabOf(ctx, 'eight.json', 'Shop.Multi');
                if (!page) throw new Error('the tab of eight.json did not open');
                await evaluated(ctx, page);
                ctx.record('net8-not', /Do not copy/.test(await shown(page, 'metadata-CopyToOutputDirectory')), await shown(page, 'metadata-CopyToOutputDirectory'));
            },
            expect: recorded(['msbuild-answers', 'first-framework', 'net8-not']),
        },
        {
            id: '5.67', title: 'A WPF project: MainWindow.xaml is a Page; the Build Action list has WPF\'s actions', budget: 180,
            tour: {
                do: 'F4 on **Shop.Wpf > MainWindow.xaml**; open the Build Action list.',
                expect: 'Page; the list has ApplicationDefinition, Page, Resource and SplashScreen.',
                doc: 'docs/file-properties.md',
            },
            run: async ctx => {
                const tree = await at(ctx, ['Contoso', 'src', 'Shop.Wpf']);
                await f4(ctx, tree, 'MainWindow.xaml');
                const page = await tabOf(ctx, 'MainWindow.xaml', 'Shop.Wpf');
                ctx.record('page', !!page && await evaluated(ctx, page) && /Page/.test(await shown(page, 'item-type')), page && await shown(page, 'item-type'));
                if (!page) throw new Error('the tab of MainWindow.xaml did not open');
                const list = await options(ctx, page, 'item-type');
                ctx.record('wpf-actions', ['ApplicationDefinition', 'Page', 'Resource', 'SplashScreen'].every(o => list.includes(o)), json(list));
            },
            expect: recorded(['page', 'wpf-actions']),
        },
        {
            id: '5.68', title: 'Clean-up: Contoso.slnx and Shop.Core as the sample has them', budget: 60, cleanup: '5.60',
            tour: { do: '(the projects and files of 5.60 taken out)', expect: 'src shows no Shop.Multi and no Shop.Wpf.' },
            run: async ctx => {
                await freshP6(ctx, fresh);
                files.restore(ctx, ['src/Shop.Wpf', 'src/Shop.Multi', 'src/Shop.Core/Resources']);
            },
            expect: [{
                id: '5.68/sample-again',
                check: async ctx => {
                    const tree = await at(ctx, ['Contoso', 'src']);
                    const ok = await ctx.waitFor(async () => await ctx.L.rowByName(tree, 'Shop.Multi').count() === 0 && await ctx.L.rowByName(tree, 'Shop.Wpf').count() === 0, 30, 250);
                    return { ok, detail: text(ctx, 'Contoso.slnx') };
                },
            }],
        },
    ],
};
