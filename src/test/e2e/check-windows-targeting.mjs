// docs/troubleshooting.md "A WPF or Windows Forms project doesn't build on Linux or macOS", on a copy of src/__fixtures__/windows-targeting
// (Shop.Wpf: WPF on net10.0-windows; Shop.Core: a library) with Shop.Tools added, a library whose Windows target framework comes from an
// imported props file (its project file does not mention Windows, so only its build's NETSDK1100 tells). Linux and macOS only:
// - opening the solution: a message names Shop.Wpf (not Shop.Core or Shop.Tools), with Enable Windows Targeting; Enable adds
//   EnableWindowsTargeting to Shop.Wpf.csproj only, after its TargetFramework
// - Ctrl+Shift+B: the build's NETSDK1100 for Shop.Tools (Error List) brings the message for Shop.Tools; Enable adds it there
// - the next build builds Shop.Wpf (its dll in bin/Debug/<framework>-windows)
// - Set as Startup Project on Shop.Wpf; F5 and Ctrl+F5 on it: "Shop.Wpf runs only on Windows." in a modal dialog, no debug session
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareFixture, launch, openSolutionExplorer, settle, check, part, modal, toasts, waitForFileContent, runCommand, expandPath, contextMenu } from './lib.mjs';

if (process.platform === 'win32') {
    console.log('SKIP: Windows builds Windows projects without EnableWindowsTargeting; the message never shows there');
    process.exit(0);
}

const ws = prepareFixture('windows-targeting', {}, {
    'Desktop.slnx': '<Solution>\n  <Project Path="Shop.Core/Shop.Core.csproj" />\n  <Project Path="Shop.Tools/Shop.Tools.csproj" />\n  <Project Path="Shop.Wpf/Shop.Wpf.csproj" />\n</Solution>\n',
    'Shop.Tools/Shop.Tools.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n\n  <Import Project="desktop.props" />\n\n  <PropertyGroup>\n    <Nullable>enable</Nullable>\n  </PropertyGroup>\n\n</Project>\n',
    'Shop.Tools/desktop.props': '<Project>\n  <PropertyGroup>\n    <TargetFramework>net10.0-windows</TargetFramework>\n    <UseWindowsForms>true</UseWindowsForms>\n  </PropertyGroup>\n</Project>\n',
    'Shop.Tools/Clipboard.cs': 'namespace Shop.Tools;\n\npublic static class ClipboardText\n{\n    public static string Trimmed(string text) => text.Trim();\n}\n',
});
const wpfProject = join(ws.folder, 'Shop.Wpf/Shop.Wpf.csproj');
const toolsProject = join(ws.folder, 'Shop.Tools/Shop.Tools.csproj');
const PROPERTY = '<EnableWindowsTargeting>true</EnableWindowsTargeting>';
const { app, win } = await launch(ws);
try {
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);
    // A warning with buttons leaves its toast after a while (VS Code); then it is in the notification center: looked for in both
    const notification = async (pattern, seconds) => {
        for (let i = 0; i < seconds * 2; i++) {
            const found = win.locator('.notification-toast, .notifications-center .notification-list-item').filter({ hasText: pattern }).first();
            if (await found.count()) return found;
            if (i % 10 === 9) await runCommand(win, 'Notifications: Show Notifications');
            await win.waitForTimeout(500);
        }
        return undefined;
    };
    const build = async () => {
        await win.locator('.part.editor').first().click().catch(() => undefined);
        await win.keyboard.press('Control+Shift+B');
    };

    await part('opening the solution names the WPF project', async () => {
        const toast = await notification(/targets? Windows/, 90);
        const text = toast ? (await toast.innerText()).replace(/\s+/g, ' ') : '';
        check('a message: Shop.Wpf targets Windows, NETSDK1100, the app still runs only on Windows', /Shop\.Wpf targets Windows/.test(text) && /NETSDK1100/.test(text) && /runs only on Windows/.test(text), JSON.stringify(await toasts(win)));
        check('it does not name Shop.Core or Shop.Tools', !/Shop\.Core|Shop\.Tools/.test(text), text);
        const enable = toast?.getByRole('button', { name: 'Enable Windows Targeting' });
        check('with Enable Windows Targeting', !!enable && await enable.count() === 1, text);
        await enable?.click();
        const written = await waitForFileContent(wpfProject, content => content.includes(PROPERTY));
        check('Enable adds EnableWindowsTargeting to Shop.Wpf.csproj after its TargetFramework', written.ok
            && /<TargetFramework>[^<]*-windows<\/TargetFramework>\r?\n {4}<EnableWindowsTargeting>true<\/EnableWindowsTargeting>/.test(written.text), written.text);
        check('Shop.Core.csproj is unchanged', !readFileSync(join(ws.folder, 'Shop.Core/Shop.Core.csproj'), 'utf8').includes('EnableWindowsTargeting'));
        check('and says so', !!await notification(/EnableWindowsTargeting added to Shop\.Wpf/, 15), JSON.stringify(await toasts(win)));
    });

    await part('a build\'s NETSDK1100 names the project the file did not tell', async () => {
        await build();
        const toast = await notification(/Shop\.Tools targets Windows/, 240);
        check('after Ctrl+Shift+B: a message names Shop.Tools (its framework is in desktop.props)', !!toast, JSON.stringify(await toasts(win)));
        await toast?.getByRole('button', { name: 'Enable Windows Targeting' }).click();
        const written = await waitForFileContent(toolsProject, content => content.includes(PROPERTY));
        check('Enable adds it to Shop.Tools.csproj (a new line in its PropertyGroup)', written.ok, written.text);
    });

    await part('the solution builds', async () => {
        const dll = () => {
            const debug = join(ws.folder, 'Shop.Wpf/bin/Debug');
            const framework = existsSync(debug) ? readdirSync(debug).find(name => /-windows$/.test(name)) : undefined;
            return framework && existsSync(join(debug, framework, 'Shop.Wpf.dll'));
        };
        // The build of the part before may still run: build again once it has ended (a second Ctrl+Shift+B while it runs asks to restart)
        let built = false;
        for (let attempt = 0; attempt < 3 && !built; attempt++) {
            await win.waitForTimeout(3000);
            await build();
            const restart = await modal(win, 3);
            if (restart) await restart.press(restart.buttons.find(label => /Restart|Terminate/i.test(label)) ?? restart.buttons[0]);
            for (let i = 0; i < 240 && !built; i++) { built = !!dll(); if (!built) await win.waitForTimeout(500); }
        }
        check('Ctrl+Shift+B builds Shop.Wpf (bin/Debug/<framework>-windows/Shop.Wpf.dll)', built);
    });

    await part('F5 on the WPF app: it runs only on Windows', async () => {
        await expandPath(win, tree, ['Desktop']);
        await contextMenu(win, tree, 'Shop.Wpf', ['Set as Startup Project']);
        const launchJson = join(ws.folder, '.vscode/launch.json');
        const written = await waitForFileContent(launchJson, text => /"name":\s*"Startup"/.test(text) && text.includes('Shop.Wpf'));
        check('Set as Startup Project on Shop.Wpf writes the Startup configuration', written.ok, written.text);
        for (const [key, name] of [['F5', 'F5'], ['Control+F5', 'Ctrl+F5']]) {
            await win.locator('.part.editor').first().click().catch(() => undefined);
            await win.keyboard.press(key);
            const asked = await modal(win, 30);
            check(`${name}: "Shop.Wpf runs only on Windows." in a modal dialog`, !!asked && /Shop\.Wpf runs only on Windows\./.test(asked.text)
                && /to run or debug it, use Windows/.test(asked.text), asked?.text);
            if (asked) await asked.press(asked.buttons.find(label => /^OK$/i.test(label)) ?? asked.buttons[0]);
            await win.waitForTimeout(3000); // deliberate: nothing may start, there is nothing to wait for
            check(`${name}: no debug session`, await win.locator('.debug-toolbar').isVisible().catch(() => false) === false);
        }
    });
} finally {
    await app.close();
}
