// docs/troubleshooting.md, "Using with ReSharper for VS Code": JetBrains' ReSharper (JetBrains.resharper-code, installed into the run's
// profile from the editor's gallery: the Marketplace for Microsoft's VS Code, Open VSX for Code - OSS; PW_RESHARPER_VSIX names a .vsix
// instead) next to this extension and Microsoft's C# extension (csharp: true). ReSharper is not set up here: its first start asks for a
// region and the acceptance of JetBrains' user agreement, then a JetBrains account or licence, which a check must not give. What the
// check covers works without that:
// - turned off: the C# extension disabled in the Extensions view, as JetBrains advise: this extension says once what stops working
//   (the ReSharper warning, not "A C# extension is needed"), and its button opens the C# extension's page, where it can be enabled
// - side by side: both enabled: no warning of ours, ReSharper is running (its setup tab opens), and F5 on a console project still
//   starts it with the C# extension's debugger (vsdbg): ReSharper's own `coreclr` debugger stays out while it is not set up
import { execSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempRoot, launch, linkCSharp, installExtension, check, part, runCommand, openSolutionExplorer, settle, expandPath, menuLabels, contextMenu, editorTabs, findFrame, screenshotFailure } from './lib.mjs';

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
const ws = { work, folder };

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
    const { app, win } = await launch(ws, { csharp: true, microsoftOnly: true });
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
        await runCommand(win, 'Debug: Start Debugging');
        let ran = false;
        for (let i = 0; i < 240 && !ran; i++) {
            try { readFileSync(join(project, 'started.json')); ran = true; } catch { await win.waitForTimeout(500); }
        }
        if (!ran) await screenshotFailure(win);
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

await part('turned off', async () => {
    // Turned off as a user does it (Extensions view > C# > Disable), not with --disable-extension: an extension "disabled by the
    // environment" has no Enable button on its page
    {
        const { app, win } = await launch(ws, { csharp: true, microsoftOnly: true });
        try {
            // from the Solution Explorer (the keys would go to ReSharper's setup tab, which has the focus at the start)
            await settle(win, await openSolutionExplorer(win));
            await win.keyboard.press('Control+Shift+x');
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
    const { app, win } = await launch(ws, { csharp: true, microsoftOnly: true });
    try {
        const text = await waitForNotification(win, OURS, 60);
        check('the ReSharper warning, not "A C# extension is needed"', !!text?.includes(WARNING), String(text));
        const id = text?.match(/Show (\S+)/)?.[1];
        check('its button is Show <the C# extension>', id === 'ms-dotnettools.csharp' || id === 'muhammad-sammy.csharp', String(text));
        const button = win.locator('.notifications-center .notification-list-item').filter({ hasText: 'ReSharper for VS Code is installed without' }).getByRole('button', { name: `Show ${id}` });
        await button.click();
        let tabs = [];
        for (let i = 0; i < 20 && !(tabs = await editorTabs(win)).some(tab => /^Extension: /.test(tab)); i++) await win.waitForTimeout(500);
        check('Show opens the C# extension\'s page', tabs.some(tab => /^Extension: C#/.test(tab)), JSON.stringify(tabs));
        // The page offers Enable (the extension is installed but turned off); Install where it is missing
        let actions = [];
        for (let i = 0; i < 30 && !(actions = await visibleActions(win)).some(action => /^Enable/.test(action)); i++) await win.waitForTimeout(500);
        if (process.env.PW_SHOTS) await win.screenshot({ path: join(process.env.PW_SHOTS, 'pw-resharper-extension-page.png') });
        check('the page offers Enable', actions.some(action => /^Enable/.test(action)), JSON.stringify(actions));
    } finally {
        await app.close();
    }
});
