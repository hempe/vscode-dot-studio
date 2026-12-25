// docs/file-properties.md, what check-file-properties.mjs leaves out, on the Contoso sample with two projects added (Shop.Wpf: WPF on
// net10.0-windows with EnableWindowsTargeting, so it evaluates on Linux; Shop.Multi: net10.0;net8.0):
// - Build Action on a file with its own Include and metadata (EmbeddedResource with LogicalName -> Content): the item is renamed in place
//   (same line, the path as written), its metadata kept; back to EmbeddedResource: the project file as before (-> None, which the SDK's glob
//   already gives the file, writes an Update instead: the unit tests)
// - Custom Tool on a globbed .resx: ResXFileCodeGenerator goes into an Update item (Set here)
// - a value under a Condition: shown with the note, Show in project file opens the project file at its line
// - a file included under a Condition: another Build Action is refused with the reason, the project file unchanged
// - an excluded file (Show All Files): File Name and Full Path only, with the note that it is not part of the project
// - a multi-targeted project: the values of its first framework (a value conditioned on net10.0 shows, one on net8.0 does not)
// - a WPF project: MainWindow.xaml is a Page, and the Build Action list has WPF's ApplicationDefinition, Page, Resource and SplashScreen
// - the tab in Chinese (VS Code's display language zh-cn)
// The light and high-contrast themes: check-ui-polish.mjs (File Properties).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, expandPath, rowByName, findFrame, editorTabs, part, check, settle, solutionToolbar, chinese, zh, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const resx = '<?xml version="1.0" encoding="utf-8"?>\n<root>\n  <resheader name="resmimetype"><value>text/microsoft-resx</value></resheader>\n'
    + '  <resheader name="version"><value>2.0</value></resheader>\n  <data name="Hello" xml:space="preserve"><value>Hello</value></data>\n</root>\n';
const ws = prepareWorkspace({}, {
    'src/Shop.Core/Resources/Named.txt': 'named\n',
    'src/Shop.Core/Labels.resx': resx,
    'src/Shop.Core/cond.json': '{}\n',
    'src/Shop.Core/debugonly.txt': 'debug\n',
    'src/Shop.Core/Excluded.txt': 'excluded\n',
    'src/Shop.Wpf/Shop.Wpf.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <OutputType>WinExe</OutputType>\n'
        + `    <TargetFramework>${tfm}-windows</TargetFramework>\n    <UseWPF>true</UseWPF>\n    <EnableWindowsTargeting>true</EnableWindowsTargeting>\n  </PropertyGroup>\n\n</Project>\n`,
    'src/Shop.Wpf/MainWindow.xaml': '<Window x:Class="Shop.Wpf.MainWindow" xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"\n        xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml" Title="Shop" />\n',
    'src/Shop.Multi/Shop.Multi.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFrameworks>${tfm};net8.0</TargetFrameworks>\n  </PropertyGroup>\n\n`
        + `  <ItemGroup>\n    <None Update="ten.json" Condition="'$(TargetFramework)' == '${tfm}'">\n      <CopyToOutputDirectory>Always</CopyToOutputDirectory>\n    </None>\n`
        + '    <None Update="eight.json" Condition="\'$(TargetFramework)\' == \'net8.0\'">\n      <CopyToOutputDirectory>Always</CopyToOutputDirectory>\n    </None>\n  </ItemGroup>\n\n</Project>\n',
    'src/Shop.Multi/ten.json': '{}\n',
    'src/Shop.Multi/eight.json': '{}\n',
});
const slnx = join(ws.folder, 'Contoso.slnx');
writeFileSync(slnx, readFileSync(slnx, 'utf8').replace('    <Project Path="src/Shop.Core/Shop.Core.csproj" />',
    '    <Project Path="src/Shop.Core/Shop.Core.csproj" />\n    <Project Path="src/Shop.Multi/Shop.Multi.csproj" />\n    <Project Path="src/Shop.Wpf/Shop.Wpf.csproj" />'));
const core = join(ws.folder, 'src', 'Shop.Core', 'Shop.Core.csproj');
writeFileSync(core, readFileSync(core, 'utf8').replace(/<\/Project>\s*$/, `  <ItemGroup>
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
`));
const coreText = () => readFileSync(core, 'utf8');
const normalized = text => text.replace(/\r\n/g, '\n');
const lineOf = (text, pattern) => normalized(text).split('\n').findIndex(line => pattern.test(line));

let { app, win } = await launch(ws);
const until = async (condition, seconds = 20) => {
    let value;
    for (let i = 0; i < seconds * 4; i++) {
        value = await Promise.resolve().then(condition).catch(() => undefined);
        if (value) return value;
        await win.waitForTimeout(250);
    }
    return value;
};
const tabOf = (file, project = 'Shop.Core', projectLabel = 'Project: ') =>
    findFrame(win, new RegExp(`${file.replace(/\./g, '\\.')}\\s+${projectLabel}${project.replace(/\./g, '\\.')}`), 30);
const evaluated = page => until(async () => await page.getByText('Asking MSBuild', { exact: false }).count() === 0
    && await page.locator('#item-type').isEnabled({ timeout: 1000 }).catch(() => false), 90);
const pick = async (page, id, option) => {
    await page.locator(`#${id}`).click();
    await page.getByRole('option', { name: option, exact: true }).click();
};
const options = async (page, id) => {
    await page.locator(`#${id}`).click();
    const list = await page.getByRole('option').allInnerTexts();
    await win.keyboard.press('Escape');
    return list.map(s => s.trim());
};
const shown = (page, id) => page.locator(`#${id}`).innerText().catch(() => '');
const fieldOf = (page, id) => page.locator('.pp-field').filter({ has: page.locator(`#${id}`) });
/** F4 on the row (the extension learns the focused row through the webview: wait for that) */
const f4 = async (tree, name) => {
    // Pressed again while the Properties tab does not show the file: on Windows CI one F4 after Show in project file opened nothing (the
    // tab stayed on cond.json, run 51750909277; F4 acts on the node the webview reported focused)
    for (let attempt = 0; attempt < 3; attempt++) {
        await rowByName(tree, name).click();
        await win.waitForTimeout(800);
        await win.keyboard.press('F4');
        // the tab's heading: the file, then "Project: Shop..." (in Chinese another label, the same colon); not the tree's rows
        if (await findFrame(win, new RegExp(`${name.replace(/\./g, '\\.')}\\s+[^\\n]*?[:：]\\s*Shop\\.`), 10)) return;
        console.log(`      F4 on ${name} showed no Properties tab for it (attempt ${attempt + 1})`);
    }
};

try {
    let tree = await openSolutionExplorer(win);
    await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
    await settle(win, tree);
    let page;

    await part('Build Action on a file with its own Include and metadata', async () => {
        await expandPath(win, tree, ['Resources']);
        await f4(tree, 'Named.txt');
        page = await tabOf('Named.txt');
        check('the tab opens with Build Action EmbeddedResource', !!page && await evaluated(page) && /EmbeddedResource/.test(await shown(page, 'item-type')), page && await shown(page, 'item-type'));
        const before = coreText();
        const line = lineOf(before, /<EmbeddedResource Include="Resources\\Named\.txt">/);
        await pick(page, 'item-type', 'Content');
        const block = '    <Content Include="Resources\\Named.txt">\n      <LogicalName>Shop.Named</LogicalName>\n    </Content>\n';
        check('Content renames the item in place, the path as written and the metadata kept', await until(() => normalized(coreText()).includes(block)), coreText());
        check('on the same line, no Remove added', lineOf(coreText(), /<Content Include="Resources\\Named\.txt">/) === line && !/Remove="Resources\\Named\.txt"/.test(coreText()), coreText());
        check('the tab shows Content', await until(async () => /Content/.test(await shown(page, 'item-type')), 60), await shown(page, 'item-type'));
        await evaluated(page);
        await pick(page, 'item-type', 'EmbeddedResource');
        check('back to EmbeddedResource: the project file as before', await until(() => coreText() === before), coreText());
    });

    await part('Custom Tool on a .resx file', async () => {
        await f4(tree, 'Labels.resx');
        page = await tabOf('Labels.resx');
        await evaluated(page);
        check('a globbed .resx is an EmbeddedResource', /EmbeddedResource/.test(await shown(page, 'item-type')), await shown(page, 'item-type'));
        const input = page.locator('#metadata-Generator');
        await input.click();
        await input.fill('ResXFileCodeGenerator');
        await input.press('Enter');
        const update = '    <EmbeddedResource Update="Labels.resx">\n      <Generator>ResXFileCodeGenerator</Generator>\n    </EmbeddedResource>\n';
        check('ResXFileCodeGenerator is written into an Update item', await until(() => normalized(coreText()).includes(update)), coreText());
        check('and the field says Set here', await until(async () => /Set here/.test(await fieldOf(page, 'metadata-Generator').innerText({ timeout: 1000 })), 60));
    });

    await part('a value under a Condition', async () => {
        await f4(tree, 'cond.json');
        page = await tabOf('cond.json');
        await evaluated(page);
        check('Copy to Output Directory shows the Debug value, Copy always', /Copy always/.test(await shown(page, 'metadata-CopyToOutputDirectory')), await shown(page, 'metadata-CopyToOutputDirectory'));
        const field = fieldOf(page, 'metadata-CopyToOutputDirectory');
        check('with the note that it is set under a condition', /Set under a condition in the project file/.test(await field.innerText()), await field.innerText());
        await field.getByRole('button', { name: /Show .* in project file/ }).click();
        const conditionLine = lineOf(coreText(), /<None Update="cond\.json" Condition=/) + 1;
        check('Show in project file opens Shop.Core.csproj', await until(async () => (await editorTabs(win)).includes('Shop.Core.csproj')), JSON.stringify(await editorTabs(win)));
        const position = async () => (await win.locator('.statusbar-item[id="status.editor.selection"]').innerText({ timeout: 1000 }).catch(() => '')).trim();
        check(`at the line of the conditioned value (${conditionLine} or the value's line below it)`, await until(async () => {
            const m = /Ln (\d+)/.exec(await position());
            return m && [conditionLine, conditionLine + 1].includes(Number(m[1]));
        }), await position());
        await win.locator('.tabs-container .tab').filter({ hasText: 'cond.json Properties' }).click();
    });

    await part('a file included under a Condition', async () => {
        await f4(tree, 'debugonly.txt');
        page = await tabOf('debugonly.txt');
        await evaluated(page);
        check('Build Action Content', /Content/.test(await shown(page, 'item-type')), await shown(page, 'item-type'));
        const before = coreText();
        await pick(page, 'item-type', 'None');
        check('another Build Action is refused: the tab says it is included under a condition', await until(async () => /debugonly\.txt is included under a condition in the project file: change its Build Action there\./
            .test(await page.locator('body').innerText({ timeout: 1000 })), 30), await page.locator('body').innerText());
        check('and the project file is unchanged', coreText() === before, coreText());
    });

    await part('an excluded file', async () => {
        await solutionToolbar(win, tree).click('Show All Files');
        check('(Excluded.txt shows with Show All Files)', await until(async () => await rowByName(tree, 'Excluded.txt').count() > 0, 30));
        await f4(tree, 'Excluded.txt');
        page = await findFrame(win, /Excluded\.txt\s+Project: Shop\.Core/, 30);
        check('the tab opens for it', !!page, JSON.stringify(await editorTabs(win)));
        if (page) {
            check('it says the file is not part of the project', await until(async () => /Excluded\.txt is not part of the project: include it in the project to set its properties\./
                .test(await page.locator('body').innerText({ timeout: 1000 })), 30), await page.locator('body').innerText());
            check('only File Name and Full Path: no Build Action', await page.locator('#item-type').count() === 0 && /Excluded\.txt/.test(await shown(page, 'full-path')),
                await page.locator('body').innerText());
        }
        await solutionToolbar(win, tree).click('Show All Files');
    });

    await part('a multi-targeted project: its first framework', async () => {
        await expandPath(win, tree, ['Shop.Multi']);
        await f4(tree, 'ten.json');
        page = await tabOf('ten.json', 'Shop.Multi');
        check(`MSBuild answers for ${tfm};net8.0`, !!page && await evaluated(page) && /None/.test(await shown(page, 'item-type')), page && await page.locator('body').innerText());
        check(`a value under ${tfm} (the first) shows: Copy always`, /Copy always/.test(await shown(page, 'metadata-CopyToOutputDirectory')), await shown(page, 'metadata-CopyToOutputDirectory'));
        await f4(tree, 'eight.json');
        page = await tabOf('eight.json', 'Shop.Multi');
        await evaluated(page);
        check('a value under net8.0 does not: Do not copy', /Do not copy/.test(await shown(page, 'metadata-CopyToOutputDirectory')), await shown(page, 'metadata-CopyToOutputDirectory'));
    });

    await part('a WPF project: its Build Actions', async () => {
        await expandPath(win, tree, ['Shop.Wpf']);
        await f4(tree, 'MainWindow.xaml');
        page = await tabOf('MainWindow.xaml', 'Shop.Wpf');
        check('MainWindow.xaml is a Page', !!page && await evaluated(page) && /Page/.test(await shown(page, 'item-type')), page && await shown(page, 'item-type'));
        const list = await options(page, 'item-type');
        check('the list has WPF\'s ApplicationDefinition, Page, Resource and SplashScreen', ['ApplicationDefinition', 'Page', 'Resource', 'SplashScreen'].every(o => list.includes(o)), JSON.stringify(list));
    });

    await part('the tab in Chinese', async () => {
        await app.close();
        // a workspace of its own: chinese() registers the language pack in a profile that was not started yet
        const zhWs = prepareWorkspace({}, { 'src/Shop.Core/Labels.resx': resx });
        const args = await chinese(zhWs);
        ({ app, win } = await launch(zhWs, { args }));
        tree = await openSolutionExplorer(win);
        await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
        await settle(win, tree);
        await f4(tree, 'Labels.resx');
        page = await findFrame(win, new RegExp(`Labels\\.resx\\s+${zh('Project: {0}', 'Shop\\.Core')}`), 30);
        check('the tab opens with its header in Chinese', !!page, JSON.stringify(await editorTabs(win)));
        if (page) {
            await until(async () => await page.locator('#item-type').isEnabled({ timeout: 1000 }).catch(() => false), 90);
            const text = await page.locator('body').innerText();
            check('the groups, labels and badges are Chinese', [zh('Advanced'), zh('Build Action'), zh('Copy to Output Directory'), zh('Default')].every(s => text.includes(s)), text.slice(0, 600));
        }
    });
} finally {
    await app.close();
}
