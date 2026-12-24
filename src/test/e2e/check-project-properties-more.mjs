// manual-testing.md, "Project Properties": what check-project-properties.mjs leaves out, on the sample with two projects added to Contoso.slnx:
// - .NET: Project Properties from the palette: with a C# file of Shop.Core in the editor it opens Shop.Core's tab; with no editor a pick of the
//   solution's projects (Shop.Worker picked opens its tab)
// - src/Multi (TargetFrameworks net10.0;net8.0, Authors per framework in its Directory.Build.props): the framework picker in the header, the values
//   of the framework picked (Ten, then Eight), the fields MSBuild has not answered for locked while it evaluates the one picked
// - Multi's Directory.Build.targets sets Nullable after the project file: the field is marked Overridden, read only, with the file's name; a click
//   opens the file at that line
// - src/Pinned with a global.json pinning an SDK that is not installed: "MSBuild did not answer", Edit anyway on Assembly name writes it
// - Shop.Web's launchSettings.json open in an editor: a profile typed there (unsaved) shows in the Debug page at once
// - the tab closes when its project is removed from the solution, and when another solution is opened that does not have the project (a tab of a
//   project the new solution has stays)
// - the tooltip of an inherited value's file is its full path as the system writes it (on Windows: drive letter, backslashes)
// Not covered: VS Code's native context menu (unreachable from the DOM), F5 with the edited profile (debugger), the look in other themes, the file
// links on macOS, a solution closed without opening another (no command closes one).
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, expandPath, rowByName, contextMenu, findFrame, editorTabs, pickQuick, quickItems,
    modal, part, check, closeActiveEditor, samePath, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const slnx = readFileSync(join(import.meta.dirname, '../../../scripts/screenshots/sample/Contoso.slnx'), 'utf8')
    .replace('<Project Path="src/Shop.Core/Shop.Core.csproj" />', '<Project Path="src/Multi/Multi.csproj" />\n    <Project Path="src/Pinned/Pinned.csproj" />\n    <Project Path="src/Shop.Core/Shop.Core.csproj" />');
const ws = prepareWorkspace({}, {
    'Contoso.slnx': slnx,
    'src/Multi/Multi.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFrameworks>${tfm};net8.0</TargetFrameworks>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n\n</Project>\n`,
    'src/Multi/Class1.cs': 'namespace Multi;\n\npublic class Class1\n{\n}\n',
    'src/Multi/Directory.Build.props': `<Project>\n  <PropertyGroup Condition="'$(TargetFramework)' == 'net8.0'">\n    <Authors>Eight</Authors>\n  </PropertyGroup>\n  <PropertyGroup Condition="'$(TargetFramework)' == '${tfm}'">\n    <Authors>Ten</Authors>\n  </PropertyGroup>\n</Project>\n`,
    'src/Multi/Directory.Build.targets': '<Project>\n  <PropertyGroup>\n    <Nullable>disable</Nullable>\n  </PropertyGroup>\n</Project>\n',
    'src/Pinned/Pinned.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n`,
    'src/Pinned/Program.cs': 'System.Console.WriteLine("pinned");\n',
    'src/Pinned/global.json': '{\n  "sdk": {\n    "version": "1.0.100",\n    "rollForward": "disable"\n  }\n}\n',
});
const read = path => readFileSync(join(ws.folder, ...path.split('/')), 'utf8');
const launchSettingsBefore = read('src/Shop.Web/Properties/launchSettings.json');

// Typed text goes into the editor as it is (no closing brackets or quotes added)
const { app, win } = await launch(ws, { userSettings: { 'editor.autoClosingBrackets': 'never', 'editor.autoClosingQuotes': 'never', 'editor.autoIndent': 'none' }, args: ['--password-store=basic'] });
/** Polls until the condition holds (or the time is up); its last value */
const until = async (condition, seconds = 20) => {
    let value;
    for (let i = 0; i < seconds * 4; i++) {
        value = await Promise.resolve().then(condition).catch(() => undefined); // a read that timed out: not yet
        if (value) return value;
        await win.waitForTimeout(250);
    }
    return value;
};
const tabsText = async () => JSON.stringify(await editorTabs(win));
const hasTab = name => async () => (await editorTabs(win)).includes(name);
/** Runs a palette command once the palette's input has the focus with its '>' (typing earlier lands in the editor) */
const palette = async title => {
    for (let attempt = 1; ; attempt++) {
        await win.keyboard.press('Control+Shift+p');
        if (await until(() => win.evaluate(() => !!document.activeElement?.matches('.quick-input-widget .quick-input-box input') && document.activeElement.value === '>'), 3)) break;
        if (attempt >= 3) throw new Error(`the command palette did not open for ${title}: ${await win.evaluate(() => `${document.activeElement?.tagName}.${document.activeElement?.className} widget ${document.querySelector('.quick-input-widget')?.style.display} value ${document.querySelector('.quick-input-widget .quick-input-box input')?.value}`)}`);
        await win.keyboard.press('Escape');
        // The keys reach nothing while the focus is on the page's body (after a webview tab opened from the tree's menu): the active tab takes it
        if (await win.evaluate(() => document.activeElement === document.body)) await win.locator('.tabs-container .tab.active').first().click().catch(() => {});
    }
    await win.keyboard.type(title);
    await win.waitForTimeout(900);
    await win.keyboard.press('Enter');
};
const closeEditors = async () => {
    await palette('View: Close All Editors');
    await until(async () => (await editorTabs(win)).length === 0, 10);
};
/** The Properties tab's frame of the project (the Solution Explorer is a fake.html frame too: the header names the project) */
const propertiesFrame = project => findFrame(win, new RegExp(`(?:^|\\s)${project.replace(/\./g, '\\.')}\\s+Configuration: Debug`), 30);
/** Opens a file with Ctrl+P */
const quickOpen = async name => {
    await win.keyboard.press('Control+p');
    await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
    await win.keyboard.type(name);
    await pickQuick(win, new RegExp(`^${name.replace(/\./g, '\\.')}\\b`));
    await until(hasTab(name), 10);
};
const evaluated = frame => until(async () => await frame.getByText('Asking MSBuild', { exact: false }).count() === 0, 60);

try {
    const tree = await openSolutionExplorer(win);
    await expandPath(win, tree, ['Contoso', 'src']);

    await part('palette', async () => {
        await quickOpen('Product.cs');
        await palette('.NET: Project Properties');
        check('.NET: Project Properties with a Shop.Core file in the editor opens Shop.Core\'s tab', await until(hasTab('Shop.Core Properties')), await tabsText());
        check('and only that one', (await editorTabs(win)).filter(name => name.endsWith(' Properties')).length === 1, await tabsText());
        await closeEditors();

        await palette('.NET: Project Properties');
        const items = await until(async () => { const list = await quickItems(win); return list.length > 0 && list; }, 10) || [];
        const names = items.map(item => item.split(' ')[0]);
        check('with no editor it asks for one of the solution\'s projects', ['Multi', 'Pinned', 'Shop.Core', 'Shop.Web', 'Shop.Worker', 'Shop.Core.Tests'].every(name => names.includes(name)), JSON.stringify(items));
        await pickQuick(win, /^Shop\.Worker\b/);
        check('the project picked opens its tab', await until(hasTab('Shop.Worker Properties')), await tabsText());
        await closeEditors();
    });

    await part('framework picker', async () => {
        await contextMenu(win, tree, 'Multi', ['Properties']);
        const page = await propertiesFrame('Multi');
        check('Multi\'s tab opens', !!page, await tabsText());
        if (!page) return;
        await evaluated(page);
        const picker = page.locator('#framework');
        check('a multi-targeting project has the framework picker, on its first framework', (await picker.innerText().catch(() => '')).includes(tfm), await page.locator('.pp-header').innerText().catch(() => ''));
        const assemblyName = page.locator('#property-AssemblyName');
        check('Assembly name (not set: the SDK\'s value) is editable once MSBuild answered', await until(async () => await assemblyName.evaluate(e => !e.readOnly, undefined, { timeout: 1000 }).catch(() => false)), await assemblyName.evaluate(e => e.outerHTML).catch(() => 'none'));
        await page.getByRole('tab', { name: 'Package' }).click();
        const authors = page.locator('#property-Authors');
        check(`${tfm}: Authors is the value set for ${tfm} (Ten)`, await until(async () => await authors.inputValue({ timeout: 1000 }).catch(() => '') === 'Ten'), await authors.inputValue().catch(() => ''));

        // While MSBuild evaluates the framework picked, what it has not answered is locked: watched in the page, Application shown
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
        // The extension answers with the new framework's state (MSBuild pending, values locked), then with MSBuild's answer
        check('the tab gets net8.0\'s state with MSBuild\'s answer', await until(() => page.evaluate(() => window.__seen.includes('msg:state:done:net8.0')), 60), JSON.stringify(await page.evaluate(() => window.__seen)));
        const locked = await page.evaluate(() => window.__locked);
        check('picking net8.0 asks MSBuild, and Assembly name is read only meanwhile', locked.length > 0 && locked.every(value => value === true), JSON.stringify(await page.evaluate(() => window.__seen)));
        check('then it is editable again', await until(async () => await assemblyName.evaluate(e => !e.readOnly, undefined, { timeout: 1000 }).catch(() => false)));
        await page.getByRole('tab', { name: 'Package' }).click();
        check('net8.0: Authors is the value set for net8.0 (Eight)', await until(async () => await authors.inputValue({ timeout: 1000 }).catch(() => '') === 'Eight'), await authors.inputValue().catch(() => ''));
        check('and the picker shows net8.0', /net8\.0/.test(await picker.innerText().catch(() => '')), await picker.innerText().catch(() => ''));
    });

    await part('Directory.Build.targets', async () => {
        const page = await propertiesFrame('Multi');
        if (!page) throw new Error('Multi\'s tab is not open');
        await page.getByRole('tab', { name: 'Build' }).click();
        const field = page.locator('.pp-field').filter({ has: page.locator('#property-Nullable') });
        check('Nullable, declared in Multi.csproj and set again in Directory.Build.targets, is marked Overridden', await until(async () => /Overridden/.test(await field.innerText({ timeout: 1000 }).catch(() => ''))), await field.innerText().catch(() => ''));
        check('it is read only (the dropdown disabled) and shows the value that wins (disable)', await page.locator('#property-Nullable').isDisabled() && /disable/.test(await page.locator('#property-Nullable').innerText()), await page.locator('#property-Nullable').innerText());
        const link = field.getByRole('button', { name: 'Directory.Build.targets', exact: true });
        check('with the file named', await link.count() === 1, await field.innerText());
        // the path as the system writes it (Windows: drive letter and backslashes), the folder's real path accepted (a short 8.3 temp folder)
        const targetsFile = join(ws.folder, 'src', 'Multi', 'Directory.Build.targets');
        const title = await link.getAttribute('title');
        check('its tooltip is the file\'s full path, in the system\'s form', samePath(title, targetsFile) || samePath(title, realpathSync.native(targetsFile)), `${title} (expected ${targetsFile})`);
        await link.click();
        check('a click opens Directory.Build.targets', await until(hasTab('Directory.Build.targets')), await tabsText());
        const position = win.locator('.statusbar-item').filter({ hasText: /^Ln \d+, Col \d+/ }).first();
        check('at the line that sets it (Ln 3)', await until(async () => /^Ln 3,/.test(await position.innerText({ timeout: 1000 }).catch(() => ''))), await position.innerText().catch(() => ''));
        await closeEditors();
    });

    await part('Edit anyway', async () => {
        const before = read('src/Pinned/Pinned.csproj');
        await contextMenu(win, tree, 'Pinned', ['Properties']);
        const page = await propertiesFrame('Pinned');
        check('Pinned\'s tab opens', !!page, await tabsText());
        if (!page) return;
        const failed = page.getByText('MSBuild did not answer', { exact: false });
        check('with an SDK that is not installed, the tab says MSBuild did not answer', await until(async () => await failed.count() > 0, 60), await page.locator('body').innerText());
        const field = page.locator('.pp-field').filter({ has: page.locator('#property-AssemblyName') });
        const input = page.locator('#property-AssemblyName');
        check('Assembly name is read only, Not verified', await input.evaluate(e => e.readOnly) && /Not verified/.test(await field.innerText()), await field.innerText());
        await field.getByRole('button', { name: 'Edit anyway', exact: true }).click();
        check('Edit anyway makes it editable', await until(async () => await input.evaluate(e => !e.readOnly, undefined, { timeout: 1000 })), await field.innerText());
        await input.fill('PinnedApp');
        await input.press('Tab');
        check('and the value typed is written into Pinned.csproj', await until(() => /<AssemblyName>PinnedApp<\/AssemblyName>/.test(read('src/Pinned/Pinned.csproj'))), read('src/Pinned/Pinned.csproj'));
        const now = read('src/Pinned/Pinned.csproj').split(/\r?\n/), old = before.split(/\r?\n/);
        check('as one added line', now.length === old.length + 1 && now.filter(line => !old.includes(line)).length === 1, read('src/Pinned/Pinned.csproj'));
    });

    await part('removed from the solution', async () => {
        if (!await hasTab('Pinned Properties')()) {
            await contextMenu(win, tree, 'Pinned', ['Properties']);
            await until(hasTab('Pinned Properties'));
        }
        await contextMenu(win, tree, 'Multi', ['Properties']);
        await until(hasTab('Multi Properties'));
        await contextMenu(win, tree, 'Pinned', ['Remove from Solution']);
        const question = await modal(win, 5);
        if (question) {
            const button = win.locator('.monaco-dialog-box').getByRole('button', { name: /^Remove/ }).first();
            await button.click();
        }
        check('Remove from Solution takes Pinned out of Contoso.slnx', await until(() => !/Pinned/.test(read('Contoso.slnx'))), read('Contoso.slnx'));
        check('and its Properties tab closes', await until(async () => !(await editorTabs(win)).includes('Pinned Properties')), await tabsText());
        check('the tab of a project still in the solution stays', await hasTab('Multi Properties')(), await tabsText());
        await closeEditors();
    });

    await part('launchSettings.json typed', async () => {
        await win.keyboard.press('Escape');
        await closeEditors();
        await contextMenu(win, tree, 'Shop.Web', ['Properties']);
        const page = await propertiesFrame('Shop.Web');
        if (!page) throw new Error('Shop.Web\'s tab did not open');
        await page.getByRole('tab', { name: 'Debug' }).click();
        const options = () => page.getByRole('listbox', { name: 'Launch profiles' }).getByRole('option').allTextContents();
        check('the Debug page lists http and https', await until(async () => (await options()).includes('https')), JSON.stringify(await options()));
        // The file beside the tab, so both are visible (Ctrl+Enter in Quick Open)
        await win.keyboard.press('Control+p');
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await win.keyboard.type('Shop.Web/Properties/launchSettings.json');
        check('Quick Open finds Shop.Web\'s launchSettings.json', await until(async () => { const items = await quickItems(win); return items.length === 1 && /Shop\.Web/.test(items[0]); }, 10), JSON.stringify(await quickItems(win)));
        await win.keyboard.press('Control+Enter');
        check('Shop.Web\'s launchSettings.json opens beside the tab', await until(async () => await hasTab('launchSettings.json')() && await win.locator('.editor-group-container').count() === 2), await tabsText());
        // Line 3 is "profiles": {, a new profile goes after it
        await win.keyboard.press('Control+g');
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await win.keyboard.type('3');
        await win.keyboard.press('Enter');
        await win.locator('.quick-input-widget').waitFor({ state: 'hidden', timeout: 8000 });
        await win.keyboard.press('End');
        await win.keyboard.press('Enter');
        await win.keyboard.type('"Typed": { "commandName": "Project" },');
        const tab = win.locator('.tabs-container .tab').filter({ hasText: 'launchSettings.json' });
        check('the editor is dirty, the file on disk unchanged', await until(async () => /\bdirty\b/.test(await tab.getAttribute('class', { timeout: 1000 }) ?? ''), 5) && read('src/Shop.Web/Properties/launchSettings.json') === launchSettingsBefore, await tab.getAttribute('class'));
        check('the profile typed shows in the Debug page at once (unsaved)', await until(async () => (await options()).includes('Typed'), 10), JSON.stringify(await options()));
        // Closed without saving: the editor's text is the file's again
        await tab.click();
        await closeActiveEditor(win);
        const save = await modal(win, 5);
        await save?.press("Don't Save");
        check('closing it without saving takes the profile out of the page again (http and https stay)', await until(async () => { const o = await options(); return !o.includes('Typed') && o.includes('http') && o.includes('https'); }, 10), JSON.stringify(await options()));
        check('and the file on disk is as before', read('src/Shop.Web/Properties/launchSettings.json') === launchSettingsBefore);
        await closeEditors();
    });

    await part('another solution', async () => {
        await win.keyboard.press('Escape');
        await closeEditors();
        // Written now: with two solutions at the start the extension would ask which one to open
        writeFileSync(join(ws.folder, 'Other.slnx'), '<Solution>\n  <Project Path="src/Shop.Core/Shop.Core.csproj" />\n</Solution>\n');
        await contextMenu(win, tree, 'Shop.Web', ['Properties']);
        await until(hasTab('Shop.Web Properties'));
        await contextMenu(win, tree, 'Shop.Core', ['Properties']);
        check('Shop.Web and Shop.Core have their tabs open', await until(async () => await hasTab('Shop.Web Properties')() && await hasTab('Shop.Core Properties')()), await tabsText());
        await palette('.NET: Open Solution...');
        await pickQuick(win, /^Other\b/);
        const other = await openSolutionExplorer(win);
        check('Open Solution... switches the tree to Other', await until(async () => (await other.locator('.tree-node').first().innerText({ timeout: 1000 }).catch(() => '')).trim() === 'Other', 30), await other.locator('.tree-node').first().innerText().catch(() => ''));
        check('Shop.Web\'s tab closes (not in Other)', await until(async () => !(await editorTabs(win)).includes('Shop.Web Properties')), await tabsText());
        // Opening Other first disposes the solution before (no active solution for a moment): Shop.Core's tab waits for Other, which has it
        await win.waitForTimeout(1000); // deliberate: the tab must STAY; a close would come within this
        check('Shop.Core\'s tab stays (Other has it)', await hasTab('Shop.Core Properties')(), await tabsText());
        check('and still answers for Shop.Core', !!await propertiesFrame('Shop.Core'));
        await rowByName(other, 'Other').waitFor({ timeout: 5000 });
    });
} finally {
    await app.close();
}
