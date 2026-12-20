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
    runCommand, settle, part, check, samePath, installExtension,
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

if (process.env.TOOLS_THEME_VSIX) await installExtension(ws, process.env.TOOLS_THEME_VSIX);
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
        const body = await manager.locator('body').innerText();
        check('Installed has the section of the repository\'s tools and the one of the global tools', /Repository tools \(tool manifest\) \(1\)/.test(body) && /Global tools \(for me only\) \(0\)/.test(body), body.slice(0, 600));
        check('it names the manifest of the repository', samePath(shown, manifestPath), `${shown} vs ${manifestPath}`);
        const row = manager.locator('[role="option"]').filter({ hasText: 'demo-tool' }).first();
        check('Installed lists demo-tool as the repository\'s (restored now)', await until(async () => /Repository \(tool manifest\)(?!, not restored)/.test(await row.innerText().catch(() => '')), 60), await row.innerText().catch(() => ''));
        await row.click();
        check('its details show the command as it is typed', await until(async () => await manager.getByText('dotnet demo-tool', { exact: true }).count() > 0, 20));
    });

    await part('readable in every theme', async () => {
        if (!manager) return;
        const settingsPath = join(ws.work, 'profile/User/settings.json');
        // Every text of the tab: its colour against the first background behind it (the page's when none is set), WCAG contrast
        const texts = () => manager.evaluate(() => {
            const rgb = text => (/rgba?\(([^)]+)\)/.exec(text)?.[1] ?? '0,0,0,0').split(',').map(Number);
            const background = element => {
                for (let e = element; e; e = e.parentElement) {
                    const c = rgb(getComputedStyle(e).backgroundColor);
                    if ((c[3] ?? 1) > 0.5) return c;
                }
                return rgb(getComputedStyle(document.documentElement).backgroundColor);
            };
            const luminance = c => 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
            function f(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }
            const ratio = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
            const named = [
                ...[...document.querySelectorAll('[role="tab"]')].map(e => ['tab', e]),
                ...[...document.querySelectorAll('label')].map(e => ['label', e]),
                ...[...document.querySelectorAll('[role="option"] span, [role="option"] div')].filter(e => e.childElementCount === 0).map(e => ['row', e]),
                ...[...document.querySelectorAll('div')].filter(e => /^(Repository tools \(tool manifest\)|Global tools \(for me only\)|Browse|Updates) \(\d+\)/.test(e.textContent ?? '') && e.childElementCount === 0).map(e => ['list title', e]),
            ];
            // and every other element with text of its own (the details: the tool's name, Installed for..., Commands, the description)
            const own = [...document.querySelectorAll('body *')].filter(e => !named.some(([, n]) => n === e)
                && [...e.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim())).map(e => ['text', e]);
            return [...named, ...own].filter(([, e]) => (e.textContent ?? '').trim() && e.getBoundingClientRect().width > 0)
                .map(([kind, e]) => ({ kind, text: e.textContent.trim().slice(0, 40), color: getComputedStyle(e).color, contrast: Number(ratio(rgb(getComputedStyle(e).color), background(e)).toFixed(2)) }));
        });
        // TOOLS_THEME_VSIX + TOOLS_THEME: a theme of your own too (installed into the check's extensions folder before the start), e.g. a
        // third-party dark theme a user saw black text with: TOOLS_THEME='Fili.VSCode2026 Dark' TOOLS_THEME_VSIX=<the .vsix from Open VSX>
        const themes = [['Default Dark Modern', /\bvs-dark\b/], ['Default Light Modern', /(^|\s)vs(\s|$)/], ['Default High Contrast', /\bhc-black\b/],
            // a dark theme with a black badge text, as Fili.VSCode2026 Dark has: vscrui's Panels coloured all text with it
            ['Default Dark Modern', /\bvs-dark\b/, { 'badge.foreground': '#000000' }],
            ...(process.env.TOOLS_THEME ? [[process.env.TOOLS_THEME, /\bvs(-dark)?\b|\bhc-/]] : [])];
        for (const [name, kind, colors] of themes) {
            const theme = colors ? `${name} with a black badge text` : name;
            writeFileSync(settingsPath, JSON.stringify({ ...JSON.parse(readFileSync(settingsPath, 'utf8')), 'workbench.colorTheme': name, 'workbench.colorCustomizations': colors ?? {} }, null, 2));
            const workbench = win.locator('.monaco-workbench');
            for (let i = 0; i < 40 && !kind.test(await workbench.getAttribute('class') ?? ''); i++) await win.waitForTimeout(250);
            await win.waitForTimeout(1500);
            const seen = [];
            for (const tab of ['Installed', 'Browse']) {
                await manager.getByRole('tab', { name: tab, exact: true }).click();
                await win.waitForTimeout(1000);
                // the details of a tool too
                await manager.locator('[role="option"]').filter({ hasText: 'demo-tool' }).first().click().catch(() => {});
                await win.waitForTimeout(1000);
                seen.push(...await texts());
            }
            const faint = seen.filter(t => t.contrast < 3);
            check(`${theme}: the tab labels, "Package source:" and the list title are there`, ['tab', 'label', 'list title'].every(k => seen.some(t => t.kind === k)) && seen.some(t => /Package source/.test(t.text)), JSON.stringify(seen.slice(0, 8)));
            check(`${theme}: every text of the tab has a contrast of at least 3:1 (${seen.length} texts)`, seen.length > 5 && faint.length === 0, JSON.stringify(faint.slice(0, 6)));
        }
        await manager.getByRole('tab', { name: 'Installed', exact: true }).click();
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
