// manual-testing.md, Central Package Management, watching (and the Versions.props of "review fixes"), on copies of
// src/__fixtures__/central-packages/cpm whose packages come from a local feed (cpm-lib.mjs):
// - Serilog's version changed in Directory.Packages.props outside the editor: App's Dependencies > Packages and the open NuGet manager show it
//   without reopening; the same for Polly in the imported Packages.Extra.props
// - after Update Selected and after Consolidate the Installed tab shows the new versions at once
// - Directory.Packages.props importing a props file outside the opened folder: an edit of that file shows when the manager's tab is clicked
// - a Versions.props imported by Directory.Packages.props that only defines <SerilogVersion> (Version="$(SerilogVersion)"): an edit shows in the
//   tree and the manager
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { openSolutionExplorer, settle, sh, modal, part, check, clearToasts, openNuGetManager, runCommand, editorTabs, findFrame } from './lib.mjs';
import {
    prepareCpm, launch, until, openTab, selectPackage, button, packageRow, projectVersions, expandAfter, projectPackages,
} from './cpm-lib.mjs';

const versionIn = async (tree, project, id) => (await projectPackages(tree, project)).find(name => name.startsWith(`${id} (`)) ?? '';

await part('edits outside, Update Selected and Consolidate', async () => {
    const cpm = await prepareCpm();
    const { app, win } = await launch(cpm.ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        await expandAfter(win, tree, ['Central', 'App', 'Dependencies', 'Packages']);
        check('App shows Serilog (3.1.1)', await until(win, async () => (await versionIn(tree, 'App', 'Serilog')).startsWith('Serilog (3.1.1)'), 30), await versionIn(tree, 'App', 'Serilog'));
        const manager = await openNuGetManager(win);
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, 'Serilog');
        check('the manager shows App v3.1.1', (await projectVersions(manager, ['App'])).App === 'v3.1.1');

        cpm.write('Directory.Packages.props', cpm.read('Directory.Packages.props').replace('Include="Serilog" Version="3.1.1"', 'Include="Serilog" Version="4.0.0"'));
        check('Serilog 4.0.0 written by hand: the tree shows it', await until(win, async () => (await versionIn(tree, 'App', 'Serilog')).startsWith('Serilog (4.0.0)'), 90), await versionIn(tree, 'App', 'Serilog'));
        check('and the open manager', await until(win, async () => (await projectVersions(manager, ['App'])).App === 'v4.0.0', 90), JSON.stringify(await projectVersions(manager, ['App'])));

        cpm.write('Packages.Extra.props', cpm.read('Packages.Extra.props').replace('Version="8.1.0"', 'Version="8.2.0"'));
        check('Polly 8.2.0 in Packages.Extra.props: the tree shows it', await until(win, async () => (await versionIn(tree, 'App', 'Polly')).startsWith('Polly (8.2.0)'), 90), await versionIn(tree, 'App', 'Polly'));
        await selectPackage(win, manager, 'Polly');
        check('and the open manager', await until(win, async () => (await projectVersions(manager, ['App'])).App === 'v8.2.0', 90), JSON.stringify(await projectVersions(manager, ['App'])));

        // Update Selected: Newtonsoft.Json to 13.0.3
        await openTab(win, manager, 'Updates');
        await packageRow(manager, 'Newtonsoft.Json').getByRole('checkbox').evaluate(e => e.click());
        await button(manager, 'Update Selected (1)').click();
        const question = await modal(win, 5);
        if (question) await question.press('Update All Projects').catch(() => {});
        const written = await until(win, async () => /Include="Newtonsoft\.Json" Version="13\.0\.3"/.test(cpm.read('Directory.Packages.props')), 60);
        // When nothing was written, the notifications tell an update that failed (and why) from one still running or never started
        const toasts = written ? [] : await win.locator('.notification-toast').allInnerTexts().catch(() => []);
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, 'Newtonsoft.Json');
        check('after Update Selected Installed shows App v13.0.3 at once', await until(win, async () => (await projectVersions(manager, ['App'])).App === 'v13.0.3', 15),
            JSON.stringify({ ...await projectVersions(manager, ['App', 'Override']), written, question: question?.text, toasts: toasts.map(text => text.replace(/\s+/g, ' ').trim()) }));
        await clearToasts(win);

        // Consolidate: Polly (App 8.2.0 central, Legacy 8.0.0) to 8.2.0
        await openTab(win, manager, 'Consolidate');
        await packageRow(manager, 'Polly').getByRole('checkbox').evaluate(e => e.click());
        await button(manager, 'Consolidate (1)').click();
        const again = await modal(win, 5);
        if (again) await again.press('Consolidate').catch(() => {});
        await until(win, async () => /Include="Polly" Version="8\.2\.0"/.test(cpm.read('Legacy/Legacy.csproj')), 120);
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, 'Polly');
        check('after Consolidate Installed shows Legacy v8.2.0 at once', await until(win, async () => (await projectVersions(manager, ['Legacy'])).Legacy === 'v8.2.0', 15), JSON.stringify(await projectVersions(manager, ['App', 'Legacy'])));
    } finally { await app.close(); cpm.feed.close(); }
});

await part('a props file outside the folder', async () => {
    const cpm = await prepareCpm({ restore: '' });
    // Polly's version in a file next to the folder (not below it): ../shared/Packages.Shared.props
    const shared = join(cpm.ws.work, 'shared', 'Packages.Shared.props');
    mkdirSync(join(cpm.ws.work, 'shared'), { recursive: true });
    writeFileSync(shared, readFileSync(join(cpm.ws.folder, 'Packages.Extra.props'), 'utf8'));
    cpm.write('Directory.Packages.props', cpm.read('Directory.Packages.props').replace('<Import Project="Packages.Extra.props" />', '<Import Project="../shared/Packages.Shared.props" />'));
    await sh(cpm.ws, 'dotnet restore Central.slnx --disable-build-servers');
    const { app, win } = await launch(cpm.ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        const manager = await openNuGetManager(win);
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, 'Polly');
        check('the manager shows App v8.1.0 from the outside file', await until(win, async () => (await projectVersions(manager, ['App'])).App === 'v8.1.0', 30), JSON.stringify(await projectVersions(manager, ['App'])));
        // Another editor in front, the file edited, then the manager's tab clicked
        await runCommand(win, 'Go to File...');
        await win.keyboard.type('App.csproj');
        await win.waitForTimeout(1000);
        await win.keyboard.press('Enter');
        await until(win, async () => (await editorTabs(win)).includes('App.csproj'), 15);
        writeFileSync(shared, readFileSync(shared, 'utf8').replace('Version="8.1.0"', 'Version="8.2.0"'));
        await win.waitForTimeout(2000);
        await win.locator('.tabs-container .tab').filter({ hasText: /NuGet/ }).first().click();
        // The webview's page is built again when its tab comes back: the frame is a new one
        await win.waitForTimeout(1500);
        const shown = await findFrame(win, /Browse\s+Installed\s+Updates/, 30);
        await openTab(win, shown, 'Installed');
        await selectPackage(win, shown, 'Polly');
        check('clicking the manager\'s tab shows App v8.2.0', await until(win, async () => (await projectVersions(shown, ['App'])).App === 'v8.2.0', 60), JSON.stringify(await projectVersions(shown, ['App'])));
    } finally { await app.close(); cpm.feed.close(); }
});

await part('Versions.props defines SerilogVersion', async () => {
    const cpm = await prepareCpm({
        files: { 'Versions.props': '<Project>\n  <PropertyGroup>\n    <SerilogVersion>3.1.1</SerilogVersion>\n  </PropertyGroup>\n</Project>\n' },
        restore: '',
    });
    cpm.write('Directory.Packages.props', cpm.read('Directory.Packages.props')
        .replace('<Import Project="Packages.Extra.props" />', '<Import Project="Packages.Extra.props" />\n  <Import Project="Versions.props" />')
        .replace('Include="Serilog" Version="3.1.1"', 'Include="Serilog" Version="$(SerilogVersion)"'));
    await sh(cpm.ws, 'dotnet restore Central.slnx --disable-build-servers');
    const { app, win } = await launch(cpm.ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        await expandAfter(win, tree, ['Central', 'App', 'Dependencies', 'Packages']);
        check('App shows Serilog (3.1.1) from $(SerilogVersion)', await until(win, async () => (await versionIn(tree, 'App', 'Serilog')).startsWith('Serilog (3.1.1)'), 30), await versionIn(tree, 'App', 'Serilog'));
        const manager = await openNuGetManager(win);
        await openTab(win, manager, 'Installed');
        await selectPackage(win, manager, 'Serilog');
        cpm.write('Versions.props', cpm.read('Versions.props').replace('3.1.1', '4.0.0'));
        check('Versions.props edited: the tree shows Serilog (4.0.0)', await until(win, async () => (await versionIn(tree, 'App', 'Serilog')).startsWith('Serilog (4.0.0)'), 90), await versionIn(tree, 'App', 'Serilog'));
        check('and the manager App v4.0.0', await until(win, async () => (await projectVersions(manager, ['App'])).App === 'v4.0.0', 90), JSON.stringify(await projectVersions(manager, ['App'])));
    } finally { await app.close(); cpm.feed.close(); }
});
