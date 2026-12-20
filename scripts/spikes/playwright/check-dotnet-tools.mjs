// Manage .NET Tools (docs/dotnet-tools.md) on a copy of the sample, against a local feed (startFeed) with a tool packed by the check (demo-tool
// 1.0.0 and 1.1.0, command `demo-tool`) and a throwaway HOME: nothing of the real NuGet.Config, package cache or global tools is read or written.
// - the solution opens with a tool manifest that lists demo-tool 1.0.0, not restored: one message names it and offers Restore Tools, which restores it
// - the solution's menu has Manage .NET Tools... next to Manage NuGet Packages...; the tab shows the manifest, Installed lists demo-tool as the
//   repository's with its command `dotnet demo-tool`
// - Updates offers 1.0.0 -> 1.1.0; Update writes 1.1.0 into the manifest
// - Browse lists the feed's tool; the commands of a version that is not installed are read from the package; Install for Global (for me only)
//   installs it into the HOME's tools, Installed shows both rows; Uninstall of the global one removes it
// - .NET: Restore Tools in the palette says the tools are restored
// Needs the .NET 10 SDK (packs a net10.0 tool); no network.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, isolateHome, sh, startFeed, launch, openSolutionExplorer, contextMenu, menuLabels, findFrame, waitForToast, clearToasts,
    runCommand, settle, part, check, samePath,
} from './lib.mjs';

const ws = prepareWorkspace();
const home = isolateHome(ws);
process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
process.env.DOTNET_NOLOGO = '1';
delete process.env.DOTNET_CLI_HOME;
delete process.env.NUGET_PACKAGES;

// The tool, packed in two versions into the feed's folder
const feedDir = join(ws.work, 'feed');
const toolSrc = join(ws.work, 'tool-src');
mkdirSync(toolSrc, { recursive: true });
writeFileSync(join(toolSrc, 'DemoTool.csproj'), `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><OutputType>Exe</OutputType><TargetFramework>net10.0</TargetFramework><PackAsTool>true</PackAsTool>
  <ToolCommandName>demo-tool</ToolCommandName><PackageId>demo-tool</PackageId><Authors>Tool Author</Authors><Description>A demo tool of the local feed</Description></PropertyGroup>
</Project>`);
writeFileSync(join(toolSrc, 'Program.cs'), 'System.Console.WriteLine("demo-tool ran");\n');
for (const version of ['1.0.0', '1.1.0']) {
    const out = await sh({ folder: toolSrc }, `dotnet pack -c Release --disable-build-servers -nologo -v q -p:Version=${version} -o "${feedDir}" 2>&1`);
    check(`demo-tool ${version} packs`, existsSync(join(feedDir, `demo-tool.${version}.nupkg`)), out.slice(-800));
}
const feed = await startFeed(feedDir, { description: () => 'A demo tool of the local feed' });

// The repository: only the local feed, and a manifest that lists demo-tool 1.0.0 (as after a clone: not restored)
writeFileSync(join(ws.folder, 'NuGet.Config'), `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="local" value="${feed.url}" allowInsecureConnections="true" />\n  </packageSources>\n</configuration>\n`);
const manifestPath = join(ws.folder, '.config', 'dotnet-tools.json');
mkdirSync(join(ws.folder, '.config'), { recursive: true });
writeFileSync(manifestPath, JSON.stringify({ version: 1, isRoot: true, tools: { 'demo-tool': { version: '1.0.0', commands: ['demo-tool'], rollForward: false } } }, null, 2));
const manifestVersion = () => { try { return JSON.parse(readFileSync(manifestPath, 'utf8')).tools['demo-tool']?.version; } catch { return undefined; } };
const globalTool = () => existsSync(join(home, '.dotnet', 'tools', process.platform === 'win32' ? 'demo-tool.exe' : 'demo-tool'));

const { app, win } = await launch(ws);
try {
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await fn()) return true; await win.waitForTimeout(500); } return false; };
    const toastText = async () => JSON.stringify(await win.locator('.notification-toast').allInnerTexts());
    const tree = await openSolutionExplorer(win);
    await settle(win, tree);

    await part('restore after a clone', async () => {
        // An information toast hides after some seconds: else its row in the notification center
        const pattern = /tool manifest lists \.NET tools that are not restored on this machine: demo-tool/;
        let offer = await waitForToast(win, pattern, 40);
        if (!offer) {
            await runCommand(win, 'Notifications: Show Notifications');
            const item = win.locator('.notifications-center .notification-list-item').filter({ hasText: pattern }).first();
            offer = await item.waitFor({ timeout: 5000 }).then(() => item, () => undefined);
        }
        check('one message names the tool that is not restored', !!offer, await toastText());
        if (!offer) return;
        await offer.getByRole('button', { name: 'Restore Tools' }).click();
        const ran = await until(async () => /demo-tool ran/.test(await sh(ws, 'dotnet demo-tool 2>&1')), 90);
        check('Restore Tools restores it: dotnet demo-tool runs', ran, await sh(ws, 'dotnet demo-tool 2>&1'));
        await clearToasts(win);
    });

    let manager;
    await part('open the tab', async () => {
        const menu = await menuLabels(win, tree, 'Contoso');
        const nuget = menu.indexOf('Manage NuGet Packages...');
        check('the solution menu has Manage .NET Tools... right after Manage NuGet Packages...', nuget >= 0 && menu[nuget + 1] === 'Manage .NET Tools...', JSON.stringify(menu));
        await contextMenu(win, tree, 'Contoso', ['Manage .NET Tools...']);
        manager = await findFrame(win, /Tool manifest:[\s\S]*Browse\s+Installed\s+Updates/);
        check('the .NET Tools tab opens with the manifest named', !!manager);
        if (!manager) return;
        // VS Code writes the drive letter in lower case (Uri.fsPath: c:\...), node in upper case
        const shown = (await manager.locator('a').filter({ hasText: 'dotnet-tools.json' }).first().innerText().catch(() => '')).trim();
        check('it names the manifest of the repository', samePath(shown, manifestPath), `${shown} vs ${manifestPath}`);
        const row = manager.locator('[role="option"]').filter({ hasText: 'demo-tool' }).first();
        check('Installed lists demo-tool as the repository\'s (restored now)', await until(async () => /Repository \(tool manifest\)(?!, not restored)/.test(await row.innerText().catch(() => '')), 60), await row.innerText().catch(() => ''));
        await row.click();
        check('its details show the command as it is typed', await until(async () => await manager.getByText('dotnet demo-tool', { exact: true }).count() > 0, 20));
    });

    await part('updates', async () => {
        if (!manager) return;
        await manager.getByRole('tab', { name: 'Updates', exact: true }).click();
        const row = manager.locator('[role="option"]').filter({ hasText: 'demo-tool' }).first();
        check('Updates offers demo-tool 1.0.0 -> 1.1.0', await until(async () => /v1\.0\.0 → v1\.1\.0/.test(await row.innerText().catch(() => '')), 60), await manager.locator('body').innerText());
        await row.click();
        await manager.getByRole('button', { name: 'Update', exact: true }).click();
        check('Update writes 1.1.0 into the manifest', await until(async () => manifestVersion() === '1.1.0', 120), String(manifestVersion()));
        check('and Updates is empty again', await until(async () => /All \.NET tools are up to date/.test(await manager.locator('body').innerText()), 60));
    });

    await part('browse and install globally', async () => {
        if (!manager) return;
        await manager.getByRole('tab', { name: 'Browse', exact: true }).click();
        const row = manager.locator('[role="option"]').filter({ hasText: 'demo-tool' }).first();
        check('Browse lists the feed\'s tool without a search', await until(async () => await row.count() > 0, 60), await manager.locator('body').innerText());
        check('marked as installed for the repository', /Installed: repository 1\.1\.0/.test(await row.innerText()), await row.innerText());
        await row.click();
        await manager.getByLabel('Global (for me only)').check();
        check('the global command is read from the package (not installed)', await until(async () => await manager.getByText('demo-tool', { exact: true }).locator('xpath=self::code').count() > 0, 60), await manager.locator('body').innerText());
        await manager.getByRole('button', { name: 'Install', exact: true }).click();
        check('Install for Global installs it into the user\'s tools', await until(async () => globalTool(), 120));
        await manager.getByRole('tab', { name: 'Installed', exact: true }).click();
        check('Installed shows it twice: the repository\'s and the global one', await until(async () =>
            await manager.locator('[role="option"]').filter({ hasText: 'Global (for me only)' }).count() === 1
            && await manager.locator('[role="option"]').filter({ hasText: 'Repository (tool manifest)' }).count() === 1, 60), await manager.locator('body').innerText());
        await manager.locator('[role="option"]').filter({ hasText: 'Global (for me only)' }).first().click();
        await manager.getByRole('button', { name: 'Uninstall', exact: true }).click();
        check('Uninstall removes the global one', await until(async () => !globalTool(), 120));
        check('the repository\'s stays', manifestVersion() === '1.1.0', String(manifestVersion()));
    });

    await part('palette Restore Tools', async () => {
        await clearToasts(win);
        await runCommand(win, '.NET: Restore Tools');
        check('.NET: Restore Tools says the tools are restored', !!await waitForToast(win, /The \.NET tools are restored\./, 120), await toastText());
    });
} finally {
    await app.close();
    feed.close();
}
