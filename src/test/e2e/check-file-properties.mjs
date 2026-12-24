// docs/file-properties.md, Visual Studio's Properties window (F4) for a file, on the Contoso sample. Shop.Core gets a globbed data.json and
// Extra.cs, an explicit `<EmbeddedResource Include="Resources\logo.txt" />` and a linked ..\..\shared\shared.json; Shop.Web has appsettings.json,
// which the Web SDK copies. The check opens the tab from a file's context menu and with F4 (another file: the same tab, its title follows;
// Alt+Enter on the project still opens the project Properties), then asserts the project file's text after each change:
// Copy to Output Directory on a globbed file (an Update item; Do not copy restores the file), Build Action Compile -> None -> Compile
// (Remove + Include, then the file as before), Custom Tool Namespace on the explicit Include (a child, taken out again; typed, confirmed and
// cleared at once ends cleared, #104), Copy on the linked
// file (on its own Include), Do not copy on appsettings.json (Never written: the SDK default would win). With the project file open in an
// editor a change lands there unsaved, the tab says so, and after Ctrl+S MSBuild evaluates again. Last `dotnet build` of both projects
// passes and copies the files as set.
// Not covered: Chinese (the webview's unit test), conditioned values, multi-targeted projects, Windows.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, expandPath, rowByName, contextMenu, findFrame, editorTabs, part, check, sh, settle, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const ws = prepareWorkspace({}, {
    'src/Shop.Core/data.json': '{ "data": 1 }\n',
    'src/Shop.Core/Extra.cs': 'namespace Shop.Core;\n\npublic static class Extra\n{\n}\n',
    'src/Shop.Core/Resources/logo.txt': 'logo\n',
    'shared/shared.json': '{ "shared": true }\n',
});
const core = join(ws.folder, 'src', 'Shop.Core', 'Shop.Core.csproj');
const web = join(ws.folder, 'src', 'Shop.Web', 'Shop.Web.csproj');
// The explicit Include and the linked file, in an ItemGroup of their own at the end
writeFileSync(core, readFileSync(core, 'utf8').replace(/<\/Project>\s*$/,
    '  <ItemGroup>\n    <EmbeddedResource Include="Resources\\logo.txt" />\n    <None Include="..\\..\\shared\\shared.json" Link="shared.json" />\n  </ItemGroup>\n\n</Project>\n'));
const coreText = () => readFileSync(core, 'utf8');
const webText = () => readFileSync(web, 'utf8');
const webOriginal = webText();

const { app, win } = await launch(ws);
const until = async (condition, seconds = 20) => {
    let value;
    for (let i = 0; i < seconds * 4; i++) {
        value = await Promise.resolve().then(condition).catch(() => undefined); // a read that timed out: not yet
        if (value) return value;
        await win.waitForTimeout(250);
    }
    return value;
};
/** The file Properties tab of `file` (the Project Properties tab has no "Project:" line) */
const tabOf = (file, project = 'Shop.Core') => findFrame(win, new RegExp(`${file.replace(/\./g, '\\.')}\\s+Project: ${project.replace(/\./g, '\\.')}`), 30);
const tabTitle = file => `${file} Properties`;
const fileTabs = async () => (await editorTabs(win)).filter(name => / Properties$/.test(name));
/** MSBuild has answered (no pending line): the fields take changes */
const evaluated = page => until(async () => await page.getByText('Asking MSBuild', { exact: false }).count() === 0
    && await page.locator('#item-type').isEnabled({ timeout: 1000 }).catch(() => false), 90);
const pick = async (page, id, option) => {
    await page.locator(`#${id}`).click();
    await page.getByRole('option', { name: option, exact: true }).click();
};
/** Focuses the row (the extension learns it through the webview: wait for that) and presses the key */
const keyOn = async (tree, name, key) => {
    await rowByName(tree, name).click();
    await win.waitForTimeout(800);
    await win.keyboard.press(key);
};
const shown = (page, id) => page.locator(`#${id}`).innerText().catch(() => '');
const normalized = text => text.replace(/\r\n/g, '\n');
/** The lines of `after` that are not in `before`, and the other way round */
const diff = (before, after) => {
    const a = normalized(before).split('\n'), b = normalized(after).split('\n');
    return { added: b.filter(line => !a.includes(line)), removed: a.filter(line => !b.includes(line)) };
};

try {
    const tree = await openSolutionExplorer(win);
    await expandPath(win, tree, ['Contoso', 'src', 'Shop.Core']);
    await settle(win, tree);
    let page;

    await part('context menu and F4', async () => {
        await contextMenu(win, tree, 'data.json', ['Properties']);
        page = await tabOf('data.json');
        check('Properties in the menu of a file opens its tab', !!page && (await fileTabs()).includes(tabTitle('data.json')), JSON.stringify(await editorTabs(win)));
        check('with Build Action None for a globbed data.json', !!page && await evaluated(page) && /None/.test(await shown(page, 'item-type')), page && await shown(page, 'item-type'));

        await keyOn(tree, 'Extra.cs', 'F4');
        const extra = await tabOf('Extra.cs');
        check('F4 on another file shows it in the same tab, titled with its name', !!extra && await until(async () => JSON.stringify(await fileTabs()) === JSON.stringify([tabTitle('Extra.cs')])), JSON.stringify(await fileTabs()));
        check('Build Action Compile for Extra.cs', !!extra && await evaluated(extra) && /Compile/.test(await shown(extra, 'item-type')), extra && await shown(extra, 'item-type'));

        await keyOn(tree, 'Shop.Core', 'Alt+Enter');
        check('Alt+Enter on the project still opens the project Properties', !!await findFrame(win, /Shop\.Core\s+Configuration: Debug/, 30), JSON.stringify(await editorTabs(win)));
        await win.locator('.tabs-container .tab').filter({ hasText: 'Shop.Core Properties' }).locator('.codicon-close').click({ timeout: 5000 }).catch(() => {});
        await win.waitForTimeout(500);
        // A click on the project row toggles it
        await expandPath(win, tree, ['Shop.Core']);
    });

    await part('Copy to Output Directory on a globbed file', async () => {
        await keyOn(tree, 'data.json', 'F4');
        page = await tabOf('data.json');
        await evaluated(page);
        check('Copy to Output Directory shows Do not copy', /Do not copy/.test(await shown(page, 'metadata-CopyToOutputDirectory')), await shown(page, 'metadata-CopyToOutputDirectory'));
        const before = coreText();
        await pick(page, 'metadata-CopyToOutputDirectory', 'Copy if newer');
        const update = '    <None Update="data.json">\n      <CopyToOutputDirectory>PreserveNewest</CopyToOutputDirectory>\n    </None>\n';
        check('Copy if newer writes an Update item for data.json', await until(() => normalized(coreText()).includes(update)), coreText());
        check('and nothing else changes', diff(before, coreText()).removed.length === 0 && diff(before, coreText()).added.length === 3, JSON.stringify(diff(before, coreText())));
        check('the field says Set here', await until(async () => /Set here/.test(await page.locator('.pp-field').filter({ has: page.locator('#metadata-CopyToOutputDirectory') }).innerText({ timeout: 1000 }))));
        await evaluated(page);
        await pick(page, 'metadata-CopyToOutputDirectory', 'Do not copy');
        check('Do not copy takes the Update out again: the project file is as before', await until(() => coreText() === before), coreText());
        await evaluated(page);
        await pick(page, 'metadata-CopyToOutputDirectory', 'Copy always');
        check('Copy always (for the build at the end)', await until(() => /<CopyToOutputDirectory>Always<\/CopyToOutputDirectory>/.test(coreText())), coreText());
    });

    await part('Build Action', async () => {
        await keyOn(tree, 'Extra.cs', 'F4');
        page = await tabOf('Extra.cs');
        await evaluated(page);
        const before = coreText();
        await pick(page, 'item-type', 'None');
        check('Compile -> None: a Remove of Compile and an Include of None', await until(() => /<Compile Remove="Extra\.cs" \/>\r?\n\s*<None Include="Extra\.cs" \/>/.test(coreText())), coreText());
        check('the tab shows None', await until(async () => /None/.test(await shown(page, 'item-type')), 60), await shown(page, 'item-type'));
        await evaluated(page);
        await pick(page, 'item-type', 'Compile');
        check('None -> Compile: both go, the project file is as before', await until(() => coreText() === before), coreText());
        check('the tab shows Compile', await until(async () => /Compile/.test(await shown(page, 'item-type')), 60), await shown(page, 'item-type'));
    });

    await part('Custom Tool Namespace on an explicit Include', async () => {
        await expandPath(win, tree, ['Resources']);
        await keyOn(tree, 'logo.txt', 'F4');
        page = await tabOf('logo.txt');
        await evaluated(page);
        check('Build Action EmbeddedResource', /EmbeddedResource/.test(await shown(page, 'item-type')), await shown(page, 'item-type'));
        const before = coreText();
        const input = page.locator('#metadata-CustomToolNamespace');
        await input.click();
        await input.fill('Contoso.Resources');
        await input.press('Enter');
        const block = '    <EmbeddedResource Include="Resources\\logo.txt">\n      <CustomToolNamespace>Contoso.Resources</CustomToolNamespace>\n    </EmbeddedResource>\n';
        check('Enter writes it as a child of the file\'s own Include', await until(() => normalized(coreText()).includes(block)), coreText());
        check('no Update item for it', !/Update="Resources\\logo\.txt"/.test(coreText()), coreText());
        // The tab shows the value it wrote before the next change (a change typed before that compares with the old value)
        check('the field says Set here', await until(async () => /Set here/.test(await page.locator('.pp-field').filter({ has: input }).innerText({ timeout: 1000 })), 60));
        await evaluated(page);
        await input.click();
        await input.fill('');
        await win.keyboard.press('Tab');
        check('emptied: the Include is self-closing again, the project file as before', await until(() => coreText() === before), coreText());

        // #104: a value confirmed with Enter and cleared at once (before the tab's new state comes) is written as cleared
        await evaluated(page);
        await input.click();
        await input.fill('Quick.Namespace');
        await input.press('Enter');
        await input.fill('');
        await input.press('Enter');
        // Give the first write time to land: a clear that was not sent would leave <CustomToolNamespace>Quick.Namespace</CustomToolNamespace>
        await new Promise(resolve => setTimeout(resolve, 3000));
        check('typed, confirmed and cleared at once: the project file ends as before (the clear was written)', await until(() => coreText() === before), coreText());
        check('and the field stays empty', await input.inputValue().catch(() => '?') === '', await input.inputValue().catch(() => '?'));
    });

    await part('linked file', async () => {
        await keyOn(tree, 'shared.json', 'F4');
        page = await tabOf('shared.json');
        await evaluated(page);
        check('the tab marks it as a linked file', await page.getByText('Linked file', { exact: true }).count() === 1);
        await pick(page, 'metadata-CopyToOutputDirectory', 'Copy if newer');
        const block = '    <None Include="..\\..\\shared\\shared.json" Link="shared.json">\n      <CopyToOutputDirectory>PreserveNewest</CopyToOutputDirectory>\n    </None>\n';
        check('the value goes on the linking Include, Link kept', await until(() => normalized(coreText()).includes(block)), coreText());
    });

    await part('appsettings.json of the web project', async () => {
        await expandPath(win, tree, ['Shop.Web']);
        // appsettings.json has nested files: a click opens it in an editor, which takes the keys
        await contextMenu(win, tree, 'appsettings.json', ['Properties']);
        page = await tabOf('appsettings.json', 'Shop.Web');
        await evaluated(page);
        check('Build Action Content, Copy if newer from the SDK (Default)',
            /Content/.test(await shown(page, 'item-type')) && /Copy if newer/.test(await shown(page, 'metadata-CopyToOutputDirectory'))
            && /Default/.test(await page.locator('.pp-field').filter({ has: page.locator('#metadata-CopyToOutputDirectory') }).innerText()),
            `${await shown(page, 'item-type')} / ${await shown(page, 'metadata-CopyToOutputDirectory')}`);
        await pick(page, 'metadata-CopyToOutputDirectory', 'Do not copy');
        const update = '    <Content Update="appsettings.json">\n      <CopyToOutputDirectory>Never</CopyToOutputDirectory>\n    </Content>\n';
        check('Do not copy writes Never, which wins over the SDK', await until(() => normalized(webText()).includes(update)), webText());
        check('and the field shows Do not copy', await until(async () => /Do not copy/.test(await shown(page, 'metadata-CopyToOutputDirectory')), 60), await shown(page, 'metadata-CopyToOutputDirectory'));
        check('only that is added to Shop.Web.csproj', diff(webOriginal, webText()).removed.length === 0, JSON.stringify(diff(webOriginal, webText())));
    });

    await part('open project file', async () => {
        await win.keyboard.press('Control+p');
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await win.keyboard.type('Shop.Core.csproj');
        await win.waitForTimeout(1200);
        await win.keyboard.press('Enter');
        await until(async () => (await editorTabs(win)).includes('Shop.Core.csproj'));
        await keyOn(tree, 'data.json', 'F4');
        page = await tabOf('data.json');
        await evaluated(page);
        const onDisk = coreText();
        const input = page.locator('#metadata-Generator');
        await input.click();
        await input.fill('TextTemplatingFileGenerator');
        await input.press('Enter');
        const csprojTab = win.locator('.tabs-container .tab').filter({ hasText: 'Shop.Core.csproj' });
        check('a change with the project file open makes its editor dirty', await until(async () => /\bdirty\b/.test(await csprojTab.getAttribute('class', { timeout: 1000 }) ?? '')), await csprojTab.getAttribute('class'));
        check('and leaves the file on disk unchanged', coreText() === onDisk);
        check('the tab says the project file has unsaved changes', await until(async () => await page.getByText('The project file has unsaved changes', { exact: false }).count() > 0));
        await csprojTab.click();
        await win.waitForTimeout(500);
        await win.keyboard.press('Control+s');
        check('Ctrl+S writes it to disk', await until(() => /<Generator>TextTemplatingFileGenerator<\/Generator>/.test(coreText())), coreText());
        await win.locator('.tabs-container .tab').filter({ hasText: tabTitle('data.json') }).click();
        check('after the save MSBuild answers with the value (Set here)', await until(async () => await page.getByText('The project file has unsaved changes', { exact: false }).count() === 0
            && await page.locator('#metadata-Generator').inputValue({ timeout: 1000 }) === 'TextTemplatingFileGenerator'
            && /Set here/.test(await page.locator('.pp-field').filter({ has: page.locator('#metadata-Generator') }).innerText({ timeout: 1000 })), 60));
        // Back out, so that the build does not look for the generator
        await input.click();
        await input.fill('');
        await win.keyboard.press('Tab');
        await csprojTab.click();
        await win.waitForTimeout(500);
        await win.keyboard.press('Control+s');
        check('emptied and saved: no Generator in the project file', await until(() => !/<Generator>/.test(coreText())), coreText());
    });

    await part('dotnet build', async () => {
        const output = await sh(ws, `dotnet build src/Shop.Web/Shop.Web.csproj -nologo -v q -clp:NoSummary && echo BUILD-OK`);
        check('dotnet build of Shop.Web (and Shop.Core) passes', /BUILD-OK/.test(output), output.slice(-1500));
        const coreBin = join(ws.folder, 'src', 'Shop.Core', 'bin', 'Debug', tfm);
        const webBin = join(ws.folder, 'src', 'Shop.Web', 'bin', 'Debug', tfm);
        check('data.json (Copy always) is copied to Shop.Core\'s output', existsSync(join(coreBin, 'data.json')));
        check('shared.json (linked, Copy if newer) is copied to Shop.Core\'s output', existsSync(join(coreBin, 'shared.json')));
        check('logo.txt (Do not copy) is not', !existsSync(join(coreBin, 'Resources', 'logo.txt')));
        check('appsettings.json (Do not copy) is not in Shop.Web\'s output', !existsSync(join(webBin, 'appsettings.json')));
        check('appsettings.Development.json (the SDK\'s Copy if newer) is', existsSync(join(webBin, 'appsettings.Development.json')));
    });
} finally {
    await app.close();
}
