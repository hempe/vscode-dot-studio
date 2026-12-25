// docs/troubleshooting.md, "Using with ReSharper for VS Code": JetBrains' ReSharper (JetBrains.resharper-code, installed into the run's
// profile from the editor's gallery: the Marketplace for Microsoft's VS Code, Open VSX for Code - OSS; PW_RESHARPER_VSIX names a .vsix
// instead) next to this extension and Microsoft's C# extension (csharp: true). ReSharper is not set up here: its first start asks for a
// region and the acceptance of JetBrains' user agreement, then a JetBrains account or licence, which a check must not give. What the
// check covers works without that:
// - turned off: the C# extension disabled in the Extensions view, as JetBrains advise: this extension says once what stops working
//   (the ReSharper warning, not "A C# extension is needed"), and its button opens the C# extension's page, where it can be enabled
// - side by side: both enabled: no warning of ours, ReSharper is running (its setup tab opens), and F5 on a console project still
//   starts it with the C# extension's debugger (vsdbg): ReSharper's own `coreclr` debugger stays out while it is not set up
// - turned off without ReSharper (#81, a profile of its own): the general warning says the C# extension is installed but turned off and
//   offers Show (its page, Enable), not Install (which did nothing for an installed extension). OBSERVE=1 clicks the first button
//   instead and prints what happens (how #81 was seen with 1.4.0's Install)
import { execSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempRoot, launch, linkCSharp, installExtension, check, part, runCommand, openSolutionExplorer, settle, expandPath, menuLabels, contextMenu, editorTabs, findFrame, screenshotFailure, waitForFileContent } from './lib.mjs';

/** A copy of the Hello console solution (restored) in a work folder of its own, so each copy has its own profile */
function helloWorkspace() {
    const work = mkdtempSync(join(tempRoot, 'shinobi-pw-'));
    const folder = join(work, 'Hello');
    const project = join(folder, 'Hello');
    mkdirSync(project, { recursive: true });
    mkdirSync(join(folder, '.vscode'), { recursive: true });
    writeFileSync(join(folder, '.vscode/settings.json'), '{}');
    writeFileSync(join(folder, 'Demo.slnx'), '<Solution>\n  <Project Path="Hello/Hello.csproj" />\n</Solution>\n');
    writeFileSync(join(project, 'Hello.csproj'), '<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <OutputType>Exe</OutputType>\n    <TargetFramework>net8.0</TargetFramework>\n    <ImplicitUsings>enable</ImplicitUsings>\n  </PropertyGroup>\n</Project>\n');
    writeFileSync(join(project, 'Program.cs'), 'File.WriteAllText("started.json", "{}");\nConsole.WriteLine("HELLO-MARKER");\n');
    execSync('dotnet restore Demo.slnx', { cwd: folder, stdio: 'ignore' });
    return { work, folder, project };
}
const ws = helloWorkspace();
const project = ws.project;

// The C# extension linked before anything is installed into the profile (lib.mjs linkCSharp), then ReSharper
linkCSharp(ws, true, { microsoftOnly: true });
await installExtension(ws, process.env.PW_RESHARPER_VSIX ?? 'JetBrains.resharper-code');

const WARNING = "ReSharper for VS Code is installed without a C# extension. This extension's refactorings, namespace updates, Attach to Process and live Error List need ms-dotnettools.csharp or muhammad-sammy.csharp. F5, Ctrl+F5 and Debug Tests go to ReSharper's debugger, which works only after ReSharper's setup and with its licence.";
const OURS = /ReSharper for VS Code is installed without|A C# extension is needed/;

/** The notifications of the window (the notification center: a toast is hidden while a webview such as ReSharper's setup tab has the focus) */
async function notifications(win) {
    await runCommand(win, 'Notifications: Show Notifications').catch(() => {});
    await win.waitForTimeout(1000);
    const list = (await win.locator('.notifications-center .notification-list-item').allInnerTexts().catch(() => [])).map(t => t.replace(/\s+/g, ' ').trim());
    return list;
}
async function waitForNotification(win, pattern, seconds) {
    for (let i = 0; i < seconds / 3; i++) {
        const found = (await notifications(win)).find(text => pattern.test(text));
        if (found) return found;
        await win.keyboard.press('Escape');
        await win.waitForTimeout(2000);
    }
    return undefined;
}

await part('side by side', async () => {
    const { app, win } = await launch(ws, { csharp: true, microsoftOnly: true, userSettings: { 'debug.showInStatusBar': 'always' } });
    try {
        check('ReSharper is running (its setup tab opens)', !!await findFrame(win, /Select your region|JETBRAINS USER AGREEMENT|ReSharper/, 90));
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        await expandPath(win, tree, ['Demo']);
        let labels = [];
        for (let i = 0; i < 30 && !(labels = await menuLabels(win, tree, 'Hello')).includes('Set as Startup Project'); i++) await win.waitForTimeout(2000);
        if (labels.includes('Set as Startup Project')) await contextMenu(win, tree, 'Hello', ['Set as Startup Project']);
        check('Hello can be made the startup project', labels.includes('Set as Startup Project'), JSON.stringify(labels));
        rmSync(join(project, 'started.json'), { force: true });
        // #105: F5 right after Set as Startup Project found no launch.json (CI run 51122172959: "missing" when F5 was pressed). VS Code
        // then has no configuration and asks the debuggers for one: the C# extension's "Required assets to build and debug are missing
        // from 'Hello'. Add them?", and nothing starts. A person is slower than that; the check waits for the Startup configuration in
        // the file and for VS Code to have read it (the debug item of the status bar names it: debug.showInStatusBar "always")
        const launchJson = join(ws.folder, '.vscode', 'launch.json');
        const written = await waitForFileContent(launchJson, /"name":\s*"Startup"/);
        check('Set as Startup Project writes the Startup configuration into launch.json', written.ok, written.text.slice(0, 300));
        const debugItem = win.locator('.statusbar-item[id="status.debug"], .statusbar-item[id$=".debug"]').first();
        let known = '';
        for (let i = 0; i < 40 && !/Startup/.test(known); i++) {
            known = (await debugItem.innerText({ timeout: 1000 }).catch(() => '')).trim();
            if (!/Startup/.test(known)) await win.waitForTimeout(500);
        }
        console.log(`      the status bar's launch configuration before F5: ${known || '(none shown)'}`);
        await runCommand(win, 'Debug: Start Debugging');
        let ran = false;
        for (let i = 0; i < 240 && !ran; i++) {
            try { readFileSync(join(project, 'started.json')); ran = true; } catch { await win.waitForTimeout(500); }
        }
        if (!ran) {
            await screenshotFailure(win);
            // what held the start (run 50849233668: nothing on the screen, an unread notification on Windows)
            console.log(`      the notifications: ${JSON.stringify(await notifications(win))}`);
            await win.keyboard.press('Escape');
        }
        check('F5 starts the console app next to ReSharper', ran);
        const ours = (await notifications(win)).filter(text => OURS.test(text));
        check('no C# extension warning of ours', ours.length === 0, JSON.stringify(ours));
    } finally {
        await app.close();
    }
});

/** The labels of the extension page's visible header buttons (the hidden ones are in the page too) */
const visibleActions = win => win.locator('.extension-editor .header .actions-container .action-label')
    .evaluateAll(labels => labels.filter(label => label.offsetParent !== null).map(label => label.textContent.trim()).filter(Boolean)).catch(() => []);

/** Turns the C# extension off as a user does it (Extensions view > C# > Disable), not with --disable-extension: an extension "disabled
 *  by the environment" has no Enable button on its page */
async function turnOffCSharp(workspace) {
    {
        const { app, win } = await launch(workspace, { csharp: true, microsoftOnly: true });
        try {
            // from the Solution Explorer (the keys would go to ReSharper's setup tab, which has the focus at the start)
            await settle(win, await openSolutionExplorer(win));
            // the activity bar's item, not Ctrl+Shift+X: that key press once did not return for 5 minutes although the view opened
            // (CI run 51122172959, Linux)
            await win.locator('.activitybar [role=tab]:has(a[aria-label^="Extensions"])').first().click({ timeout: 15000 });
            // the view puts the focus into its search box
            await win.locator('.extensions-viewlet .suggest-input-container').first().waitFor({ timeout: 15000 });
            await win.waitForTimeout(1000);
            await win.keyboard.type('@installed ms-dotnettools.csharp');
            const row = win.locator('.extensions-list .monaco-list-row').filter({ hasText: 'C#' }).first();
            await row.waitFor({ timeout: 20000 });
            await row.click();
            let actions = [];
            for (let i = 0; i < 30 && !(actions = await visibleActions(win)).includes('Disable'); i++) await win.waitForTimeout(500);
            await win.locator('.extension-editor .header .actions-container .action-label').filter({ hasText: /^Disable$/ }).first().click();
            for (let i = 0; i < 30 && !(actions = await visibleActions(win)).some(action => /^Enable/.test(action)); i++) await win.waitForTimeout(500);
            check('the C# extension is turned off in the Extensions view', actions.some(action => /^Enable/.test(action)), JSON.stringify(actions));
        } catch (error) {
            await screenshotFailure(win);
            throw error;
        } finally {
            await app.close();
        }
    }
}

/** Clicks the warning's Show button (in the notification centre) and checks that the C# extension's page opens with Enable */
async function showOpensPageWithEnable(win, warning, id, shot) {
    // The last row: on Windows the notification centre at times lists the one warning twice (#218, runs 51772376010 and 51802824345: one
    // extension host, one activation, one warning logged; VS Code's model drops a second identical notification, so both rows are the
    // same notification drawn twice by its list, and either row's buttons work)
    const items = win.locator('.notifications-center .notification-list-item').filter({ hasText: warning });
    const count = await items.count();
    if (count > 1) console.log(`      NOTE: the warning shows ${count} times (#218)`);
    await items.last().getByRole('button', { name: `Show ${id}` }).click();
    let tabs = [];
    for (let i = 0; i < 20 && !(tabs = await editorTabs(win)).some(tab => /^Extension: /.test(tab)); i++) await win.waitForTimeout(500);
    check('Show opens the C# extension\'s page', tabs.some(tab => /^Extension: C#/.test(tab)), JSON.stringify(tabs));
    // The page offers Enable (the extension is installed but turned off); Install where it is missing
    let actions = [];
    // ReSharper's setup tab can take the front back after the page opened (run 50894435353, Windows: the page behind it, no buttons
    // visible): the page's tab brought to the front again
    const pageTab = win.locator('.tabs-container .tab .label-name').filter({ hasText: /^Extension: / }).first();
    for (let i = 0; i < 30 && !(actions = await visibleActions(win)).some(action => /^Enable/.test(action)); i++) {
        if (i % 4 === 3) await pageTab.click({ timeout: 2000 }).catch(() => {});
        await win.waitForTimeout(500); // deliberate: the pause of the polling loop above (up to 15 s for Enable)
    }
    if (process.env.PW_SHOTS) await win.screenshot({ path: join(process.env.PW_SHOTS, shot) });
    check('the page offers Enable', actions.some(action => /^Enable/.test(action)), JSON.stringify(actions));
}

await part('turned off', async () => {
    await turnOffCSharp(ws);
    const { app, win } = await launch(ws, { csharp: true, microsoftOnly: true });
    try {
        const text = await waitForNotification(win, OURS, 60);
        check('the ReSharper warning, not "A C# extension is needed"', !!text?.includes(WARNING), String(text));
        const id = text?.match(/Show (\S+)/)?.[1];
        check('its button is Show <the C# extension>', id === 'ms-dotnettools.csharp' || id === 'muhammad-sammy.csharp', String(text));
        await showOpensPageWithEnable(win, 'ReSharper for VS Code is installed without', id, 'pw-resharper-extension-page.png');
    } finally {
        await app.close();
    }
});

await part('turned off without ReSharper', async () => {
    // #81: the general warning offered "Install ms-dotnettools.csharp" for a C# extension that is installed and only turned off
    const plain = helloWorkspace();
    linkCSharp(plain, true, { microsoftOnly: true });
    await turnOffCSharp(plain);
    const { app, win } = await launch(plain, { csharp: true, microsoftOnly: true });
    try {
        const text = await waitForNotification(win, /A C# extension is needed/, 60);
        const item = win.locator('.notifications-center .notification-list-item').filter({ hasText: 'A C# extension is needed' });
        const buttons = (await item.locator('.monaco-button').allInnerTexts()).map(label => label.trim()).filter(Boolean);
        console.log(`      the warning: ${text}; its buttons: ${JSON.stringify(buttons)}`);
        if (process.env.OBSERVE) {
            // What the old Install button does with a turned-off extension
            await item.last().getByRole('button', { name: buttons[0] }).click();
            await win.waitForTimeout(15000); // deliberate: OBSERVE only, it records what the button does within 15 s and checks nothing
            console.log(`      after ${buttons[0]}: tabs ${JSON.stringify(await editorTabs(win))}, notifications ${JSON.stringify(await notifications(win))}`);
            await win.screenshot({ path: join(process.env.PW_SHOTS ?? tempRoot, 'pw-observe-install.png') });
            return;
        }
        check('the warning says the C# extension is turned off', !!text && /ms-dotnettools\.csharp is installed but turned off/.test(text), String(text));
        check('its button is Show ms-dotnettools.csharp, not Install', buttons.includes('Show ms-dotnettools.csharp') && !buttons.some(label => /^Install/.test(label)), JSON.stringify(buttons));
        await showOpensPageWithEnable(win, 'A C# extension is needed', 'ms-dotnettools.csharp', 'pw-csharp-turned-off-page.png');
    } finally {
        await app.close();
    }
});
