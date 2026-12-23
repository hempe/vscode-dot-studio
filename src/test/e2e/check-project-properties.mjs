// manual-testing.md, "Project Properties" (Shop.Web of the sample, which declares Nullable; a Directory.Build.props with Authors written by the check):
// the tab opens from the project's context menu (Properties, drawn in the page with window.menuStyle custom) and with Alt+Enter on the focused row;
// changing Nullable is a one-line diff of the .csproj; Authors from Directory.Build.props is read only with the file named, Override here adds it to the
// project file and Clear removes it again; a Description typed, confirmed with Enter and cleared at once ends cleared in the file (#104); with the project file open in an editor a change lands there unsaved (tab dirty, file on disk unchanged, the
// page says the project file has unsaved changes), Ctrl+Z undoes it, and after Ctrl+S MSBuild evaluates again; Debug page: a new profile typed in the
// page, renamed and deleted with the page's own question reach Properties/launchSettings.json. Build > Events: a post-build event typed in the page
// becomes Visual Studio's PostBuild target, building Shop.Web from its menu shows the event's output in the terminal, emptying the field removes it.
// Not covered: the palette command (.NET: Project Properties), the framework picker (Shop.Web has one framework), Edit anyway, Directory.Build.targets.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, launch, openSolutionExplorer, expandPath, rowByName, contextMenu, runCommand, findFrame, editorTabs, terminalText, part, check,
} from './lib.mjs';
import { checkEventually } from './expect.mjs';

const ws = prepareWorkspace({}, {
    'Directory.Build.props': '<Project>\n  <PropertyGroup>\n    <Authors>Contoso</Authors>\n  </PropertyGroup>\n</Project>\n',
});
const csprojPath = join(ws.folder, 'src', 'Shop.Web', 'Shop.Web.csproj');
const launchPath = join(ws.folder, 'src', 'Shop.Web', 'Properties', 'launchSettings.json');
const csproj = () => readFileSync(csprojPath, 'utf8');
const launchSettings = () => readFileSync(launchPath, 'utf8');
const TAB = 'Shop.Web Properties';

const { app, win } = await launch(ws);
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
// The tab's webview: the Solution Explorer is a fake.html frame too, only the tab has "Configuration: Debug"
const propertiesFrame = () => findFrame(win, /Shop\.Web\s+Configuration: Debug/, 30);
const closeEditors = async () => { await runCommand(win, 'View: Close All Editors'); await win.waitForTimeout(800); };

try {
    const tree = await openSolutionExplorer(win);
    await expandPath(win, tree, ['Contoso', 'src']);
    let page;

    await part('context menu', async () => {
        await contextMenu(win, tree, 'Shop.Web', ['Properties']);
        page = await propertiesFrame();
        check('Properties in the project menu opens the tab', !!page && (await editorTabs(win)).includes(TAB), JSON.stringify(await editorTabs(win)));
        const tabs = page ? await page.getByRole('tab').allTextContents() : [];
        check('with the pages Application, Build, Package, Debug', tabs.join(',') === 'Application,Build,Package,Debug', JSON.stringify(tabs));
        await contextMenu(win, tree, 'Shop.Web', ['Properties']);
        await win.waitForTimeout(1000); // deliberate: NO second tab may open; it would within this
        check('a second time shows the same tab (one per project)', (await editorTabs(win)).filter(name => name === TAB).length === 1, JSON.stringify(await editorTabs(win)));
        await closeEditors();
    });

    await part('Alt+Enter', async () => {
        await rowByName(tree, 'Shop.Web').click();
        await win.keyboard.press('Alt+Enter');
        page = await propertiesFrame();
        check('Alt+Enter on the focused project row opens the tab', !!page && (await editorTabs(win)).includes(TAB), JSON.stringify(await editorTabs(win)));
    });
    page ??= await propertiesFrame();

    /** Picks a value of the shared Select (button + listbox) */
    const pick = async (id, value) => {
        await page.locator(`#${id}`).click();
        await page.getByRole('option', { name: value, exact: true }).click();
    };
    const nullableShown = () => page.locator('#property-Nullable').innerText().catch(() => '');

    await part('Nullable', async () => {
        const before = csproj();
        await page.getByRole('tab', { name: 'Build' }).click();
        check('Nullable shows the declared enable', await until(async () => (await nullableShown()).trim() === 'enable', 15), await nullableShown());
        await pick('property-Nullable', 'disable');
        const after = await until(() => csproj() !== before && csproj());
        const old = before.split('\n'), now = (after || before).split('\n');
        const changed = now.filter((line, i) => line !== old[i]);
        check('changing Nullable is a one-line diff of the .csproj', now.length === old.length && changed.length === 1 && /^\s*<Nullable>disable<\/Nullable>\s*$/.test(changed[0]), changed.join(' | '));
        check('and the field shows it', await until(async () => (await nullableShown()).trim() === 'disable'));
    });

    const authorsField = () => page.locator('.pp-field').filter({ has: page.locator('#property-Authors') });
    await part('inherited Authors', async () => {
        await page.getByRole('tab', { name: 'Package' }).click();
        const input = page.locator('#property-Authors');
        check('Authors shows Contoso from Directory.Build.props', await until(async () => await input.inputValue({ timeout: 1000 }).catch(() => '') === 'Contoso'), await input.inputValue().catch(() => ''));
        check('read only, marked Inherited', await input.evaluate(e => e.readOnly) && /Inherited/.test(await authorsField().innerText()), await authorsField().innerText());
        check('with its file name', await authorsField().getByRole('button', { name: 'Directory.Build.props' }).count() === 1, await authorsField().innerText());
        await authorsField().getByRole('button', { name: 'Override here' }).click();
        check('Override here adds Authors to the project file', await until(() => /<Authors>Contoso<\/Authors>/.test(csproj())), csproj());
        check('then the field is editable and marked Set here', await until(async () => !await input.evaluate(e => e.readOnly, undefined, { timeout: 1000 }) && /Set here/.test(await authorsField().innerText({ timeout: 1000 }))), await authorsField().innerText());
    });

    await part('Clear', async () => {
        await authorsField().getByRole('button', { name: 'Clear Authors' }).click();
        check('Clear removes Authors from the project file', await until(() => !/<Authors>/.test(csproj())), csproj());
        check('and the field is inherited again', await until(async () => /Inherited/.test(await authorsField().innerText({ timeout: 1000 }))), await authorsField().innerText());
    });

    // #104: a value confirmed with Enter and cleared at once (before the tab's new state comes) is written as cleared
    await part('typed, confirmed and cleared at once', async () => {
        const description = page.locator('#property-Description');
        await description.click();
        await description.fill('Quick shop');
        await description.press('Enter');
        await description.fill('');
        await description.press('Enter');
        // Give the first write time to land: a cleared field that was not sent would leave <Description>Quick shop</Description>
        await new Promise(resolve => setTimeout(resolve, 3000));
        check('the project file ends without the typed description (the clear was written)', await until(() => !/Quick shop/.test(csproj())), csproj());
        check('and the field stays empty', await description.inputValue().catch(() => '?') === '', await description.inputValue().catch(() => '?'));
    });

    await part('build events', async () => {
        const before = csproj();
        await page.getByRole('tab', { name: 'Build' }).click();
        const postBuild = page.getByLabel('Post-build event', { exact: true });
        check('Build > Events shows Pre-build event, Post-build event and When to run the post-build event',
            await until(async () => await postBuild.count() === 1) && await page.getByLabel('Pre-build event', { exact: true }).count() === 1 && await page.locator('#property-RunPostBuildEvent').count() === 1);
        check('When to run the post-build event shows On successful build (not set)',
            await until(async () => /On successful build/.test(await page.locator('#property-RunPostBuildEvent').innerText({ timeout: 1000 }).catch(() => ''))), await page.locator('#property-RunPostBuildEvent').innerText().catch(() => ''));
        await postBuild.click();
        await postBuild.fill('echo shinobi-post-build');
        // Written when the field is left (Enter adds a line)
        await page.getByLabel('Pre-build event', { exact: true }).click();
        const target = '  <Target Name="PostBuild" AfterTargets="PostBuildEvent">\n    <Exec Command="echo shinobi-post-build" />\n  </Target>\n';
        check("the .csproj has Visual Studio's PostBuild target", await until(() => csproj().replace(/\r\n/g, '\n').includes(target)), csproj());
        const old = before.split(/\r?\n/), now = csproj().split(/\r?\n/);
        check('and nothing else changed', now.filter(line => !old.includes(line)).length === 3 && old.every(line => now.includes(line)), csproj());

        await contextMenu(win, tree, 'Shop.Web', ['Build']);
        // The terminal draws only the rows in view and the build's warnings scroll the echo out of it: once the task has
        // ended, its whole buffer through Select All and Copy
        const ended = await until(async () => /Terminal will be reused|press any key to close/i.test(await terminalText(win)), 300);
        check('the build task ends', !!ended, (await terminalText(win)).slice(-400));
        await runCommand(win, 'Terminal: Select All');
        await win.waitForTimeout(500);
        await runCommand(win, 'Terminal: Copy Selection');
        await checkEventually('building Shop.Web runs the post-build event (its output shows shinobi-post-build)', () => app.evaluate(({ clipboard }) => clipboard.readText()),
            output => /^\s*shinobi-post-build\s*$/m.test(output), { detail: output => output.slice(-800) });
        await win.locator('.tabs-container .tab').filter({ hasText: TAB }).click();
        await win.waitForTimeout(500);

        await postBuild.click();
        await postBuild.fill('');
        await page.getByLabel('Pre-build event', { exact: true }).click();
        check('emptying the field removes the target: the .csproj is as before', await until(() => csproj() === before), csproj());
    });

    await part('open project file', async () => {
        // The project file in an editor of the same group, then back to the Properties tab
        await win.keyboard.press('Control+p');
        await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
        await win.keyboard.type('Shop.Web.csproj');
        await win.waitForTimeout(1200);
        await win.keyboard.press('Enter');
        await until(async () => (await editorTabs(win)).includes('Shop.Web.csproj'));
        await win.locator('.tabs-container .tab').filter({ hasText: TAB }).click();
        await win.waitForTimeout(800);
        const onDisk = csproj();
        await page.getByRole('tab', { name: 'Build' }).click();
        await pick('property-Nullable', 'warnings');
        const csprojTab = win.locator('.tabs-container .tab').filter({ hasText: 'Shop.Web.csproj' });
        check('a change from the tab makes the open project file dirty', await until(async () => /\bdirty\b/.test(await csprojTab.getAttribute('class', { timeout: 1000 }) ?? '')), await csprojTab.getAttribute('class'));
        check('and leaves the file on disk unchanged', csproj() === onDisk);
        const outdated = page.getByText('The project file has unsaved changes', { exact: false });
        check('the tab says the project file has unsaved changes', await until(async () => await outdated.count() > 0));
        check('the field shows the new value', (await nullableShown()).trim() === 'warnings', await nullableShown());

        // Ctrl+Z in the editor undoes it
        await csprojTab.click();
        await win.waitForTimeout(500);
        await win.keyboard.press('Control+z');
        check('Ctrl+Z in the editor undoes it (no longer dirty)', await until(async () => !/\bdirty\b/.test(await csprojTab.getAttribute('class', { timeout: 1000 }) ?? ''), 10), await csprojTab.getAttribute('class'));
        await win.locator('.tabs-container .tab').filter({ hasText: TAB }).click();
        check('and the tab shows the value of the file again', await until(async () => (await nullableShown()).trim() === 'disable', 10), await nullableShown());

        // Again, then Ctrl+S: on disk, and MSBuild evaluates the saved file
        await pick('property-Nullable', 'warnings');
        await until(async () => /\bdirty\b/.test(await csprojTab.getAttribute('class', { timeout: 1000 }) ?? ''));
        // A watcher in the page: the 'Asking MSBuild' line must show up after the save (a new evaluation), not only the
        // unsaved line go away
        await page.evaluate(() => {
            window.__askedMsbuild = false;
            const look = () => { if (document.body.innerText.includes('Asking MSBuild')) { window.__askedMsbuild = true; } };
            new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true });
        });
        await csprojTab.click();
        await win.waitForTimeout(500);
        await win.keyboard.press('Control+s');
        check('Ctrl+S writes it to disk', await until(() => /<Nullable>warnings<\/Nullable>/.test(csproj())), csproj());
        await win.locator('.tabs-container .tab').filter({ hasText: TAB }).click();
        check('the unsaved changes line goes away', await until(async () => await outdated.count() === 0, 30));
        const asking = page.getByText('Asking MSBuild', { exact: false });
        check('MSBuild was asked again after the save (the Asking MSBuild line showed)', await page.evaluate(() => window.__askedMsbuild === true));
        check('and MSBuild answers (no pending or failed line)', await until(async () => await asking.count() === 0 && await page.getByText('MSBuild did not answer', { exact: false }).count() === 0, 60));
    });

    await part('Debug profiles', async () => {
        await page.getByRole('tab', { name: 'Debug' }).click();
        const options = () => page.getByRole('listbox', { name: 'Launch profiles' }).getByRole('option').allTextContents();
        check('the Debug page lists http and https', await until(async () => { const o = await options(); return o.includes('http') && o.includes('https'); }), JSON.stringify(await options()));
        await page.getByRole('button', { name: 'New profile' }).click();
        const name = page.getByLabel('Profile name');
        await name.fill('Staging');
        await name.press('Enter');
        check('a new profile typed in the page reaches launchSettings.json', await until(() => /"Staging"\s*:/.test(launchSettings())), launchSettings());
        const selected = () => page.locator('[role=option][aria-selected=true]').innerText().catch(() => '');
        check('and is selected', await until(async () => (await selected()).trim() === 'Staging'), await selected());

        await page.getByRole('button', { name: 'Rename', exact: true }).click();
        await name.fill('Qa');
        await name.press('Enter');
        check('rename: launchSettings.json has Qa and no Staging', await until(() => /"Qa"\s*:/.test(launchSettings()) && !/"Staging"/.test(launchSettings())), launchSettings());
        check('and Qa stays selected', await until(async () => (await selected()).trim() === 'Qa'), await selected());

        await page.getByRole('button', { name: 'Delete', exact: true }).click();
        const question = page.getByRole('group', { name: 'Delete profile Qa?' });
        check('Delete asks in the page', await until(async () => await question.count() === 1, 5));
        await question.getByRole('button', { name: 'Delete', exact: true }).click();
        check('Delete removes Qa, http and https stay', await until(() => !/"Qa"/.test(launchSettings()) && /"http"\s*:/.test(launchSettings()) && /"https"\s*:/.test(launchSettings())), launchSettings());
        check('and the list follows', await until(async () => !(await options()).includes('Qa')), JSON.stringify(await options()));
    });
} finally {
    await app.close();
}
