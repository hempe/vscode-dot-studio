// Manage .NET Tools (docs/dotnet-tools.md) on a copy of the sample, against a local feed (startFeed) that needs credentials (Basic, from
// packageSourceCredentials in the repository's NuGet.Config, as a private feed) with tools packed by the check (demo-tool 1.0.0 and 1.1.0,
// command `demo-tool`; demo-other 1.0.0) and a library (DemoLib), and a throwaway HOME: nothing of the real NuGet.Config, package cache or
// global tools is read or written.
// - the solution opens with a tool manifest that lists demo-tool 1.0.0, not restored: one message names it and offers Restore Tools, which restores it
// - the solution's menu has Manage .NET Tools... next to Manage NuGet Packages...; the tab shows the manifest, Installed lists demo-tool as the
//   repository's with its command `dotnet demo-tool`; readable in the dark, light and high contrast themes
// - Updates offers 1.0.0 -> 1.1.0; Update writes 1.1.0 into the manifest
// - Browse asks the feed for packageType=DotnetTool with the credentials and lists the tools only (not DemoLib); the commands of a version that
//   is not installed are read from the package; Install for Global (for me only) installs it into the HOME's tools, Installed shows both rows;
//   Uninstall of the global one removes it
// - Browse at 1024x720 too: a tool with a long unbroken URL in its description and a long author (demo-other) keeps the list in its column and
//   the details beside it in the window (#111)
// - Filter on Installed by id and by description; the details show the package's description
// - repository: an older version through the Version dropdown (downgrade) writes 1.0.0; Uninstall takes it out of the manifest
// - without a manifest the header says so and names the folder; Install for the repository creates the manifest there with the version picked
// - global: Install of 1.0.0, Updates lists only the global row (the repository's is current), Update goes to 1.1.0, a downgrade to 1.0.0,
//   Uninstall
// - a tool added to the manifest by hand (demo-other, not restored) shows in the header with a Restore Tools button, which restores it
// - Include prerelease: Updates offers 1.1.0 -> 1.2.0-beta.1 only with it, the Version list has the prerelease only with it
// - a failed install (the feed refuses the package's download): the error names the tool, Show Output opens the .NET Tools output with dotnet's
//   message, nothing is installed; the manifest link in the header opens dotnet-tools.json; Browse's Package source lists the feed
// - .NET: Manage .NET Tools... in the palette opens the tab; .NET: Restore Tools in the palette says the tools are restored, and without a
//   manifest that there is none
// Needs the .NET 10 SDK (packs net10.0 tools); no network.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    prepareWorkspace, isolateHome, sh, startFeed, launch, openSolutionExplorer, contextMenu, menuLabels, findFrame, waitForToast, clearToasts,
    runCommand, settle, part, check, samePath, installExtension, appFramework } from './lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const ws = prepareWorkspace();
const home = isolateHome(ws);
process.env.DOTNET_CLI_TELEMETRY_OPTOUT = '1';
process.env.DOTNET_NOLOGO = '1';

// The tools, packed into the feed's folder (demo-tool in two versions, demo-other), and a library that Browse must not list
const feedDir = join(ws.work, 'feed');
async function packProject(name, project, versions, code = `System.Console.WriteLine("${name} ran");\n`) {
    const src = join(ws.work, `src-${name}`);
    mkdirSync(src, { recursive: true });
    writeFileSync(join(src, `${name}.csproj`), project);
    writeFileSync(join(src, 'Program.cs'), code);
    for (const version of versions) {
        const out = await sh({ folder: src }, `dotnet pack -c Release --disable-build-servers -nologo -v q -p:Version=${version} -o "${feedDir}" 2>&1`);
        check(`${name} ${version} packs`, existsSync(join(feedDir, `${name}.${version}.nupkg`)), out.slice(-800));
    }
}
const toolProject = (id, description) => `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><OutputType>Exe</OutputType><TargetFramework>${tfm}</TargetFramework><PackAsTool>true</PackAsTool>
  <ToolCommandName>${id}</ToolCommandName><PackageId>${id}</PackageId><Authors>Tool Author</Authors><Description>${description}</Description></PropertyGroup>
</Project>`;
// 1.2.0-beta.1: a prerelease, offered only with Include prerelease
await packProject('demo-tool', toolProject('demo-tool', 'A demo tool of the local feed'), ['1.0.0', '1.1.0', '1.2.0-beta.1']);
await packProject('demo-other', toolProject('demo-other', 'Another tool of the local feed'), ['1.0.0']);
await packProject('DemoLib', '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework><PackageId>DemoLib</PackageId></PropertyGroup></Project>', ['1.0.0'], 'public class C {}\n');
// A private feed: Basic credentials from the NuGet.Config's packageSourceCredentials, else 401
let failingDownload;
const longUrl = 'https://github.com/dotnet/dotnet/tree/d203efbcc95e6e682202de9bfe890a1bfd20a3f9d203efbcc95e6e682202de9bfe890a1bfd20a3f9';
const longAuthor = 'Ã¤Ã¶Ã¼'.repeat(40);
const credentials = `Basic ${Buffer.from('me:tools-token').toString('base64')}`;
const feed = await startFeed(feedDir, {
    // demo-other: a description with a long unbroken URL and a long author without spaces, as nuget.org's Microsoft.dotnet-openapi and
    // monorepo-dotnet have (#111: they pushed the details pane out of view)
    description: id => id === 'demo-tool' ? 'A demo tool of the local feed' : id === 'demo-other' ? `${id} of the local feed: ${longUrl}` : `${id} of the local feed`,
    authors: id => id === 'demo-other' ? longAuthor : 'Me',
    packageTypes: { 'demo-tool': 'DotnetTool', 'demo-other': 'DotnetTool' },
    // failingDownload: the id whose package downloads are refused (a failed install), the index still lists it
    authorize: req => req.headers.authorization === credentials && !(failingDownload && new RegExp(`/flat/${failingDownload}/.+\\.nupkg$`, 'i').test(req.url)),
});

// The repository: only the local feed, and a manifest that lists demo-tool 1.0.0 (as after a clone: not restored)
writeFileSync(join(ws.folder, 'NuGet.Config'), `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="local" value="${feed.url}" allowInsecureConnections="true" />\n  </packageSources>\n  <packageSourceCredentials>\n    <local>\n      <add key="Username" value="me" />\n      <add key="ClearTextPassword" value="tools-token" />\n    </local>\n  </packageSourceCredentials>\n</configuration>\n`);
const manifestPath = join(ws.folder, '.config', 'dotnet-tools.json');
mkdirSync(join(ws.folder, '.config'), { recursive: true });
writeFileSync(manifestPath, JSON.stringify({ version: 1, isRoot: true, tools: { 'demo-tool': { version: '1.0.0', commands: ['demo-tool'], rollForward: false } } }, null, 2));
// The manifest the repository has: .config/dotnet-tools.json, or dotnet-tools.json at the root (what `dotnet new tool-manifest` of the .NET 10 SDK writes)
const manifestFiles = () => [manifestPath, join(ws.folder, 'dotnet-tools.json')].filter(file => existsSync(file));
const manifestTools = () => { try { return JSON.parse(readFileSync(manifestFiles()[0], 'utf8')).tools ?? {}; } catch { return undefined; } };
const manifestVersion = (id = 'demo-tool') => manifestTools()?.[id]?.version;
const globalTool = () => existsSync(join(home, '.dotnet', 'tools', process.platform === 'win32' ? 'demo-tool.exe' : 'demo-tool'));
/** The version of demo-tool in `dotnet tool list -g` (the HOME's), or undefined */
const globalVersion = async () => /^demo-tool\s+(\S+)/m.exec(await sh(ws, 'dotnet tool list -g 2>&1'))?.[1];

if (process.env.TOOLS_THEME_VSIX) await installExtension(ws, process.env.TOOLS_THEME_VSIX);
const { app, win } = await launch(ws);
try {
    const until = async (fn, seconds = 30) => { for (let i = 0; i < seconds * 2; i++) { if (await Promise.resolve().then(fn).catch(() => false)) return true; await win.waitForTimeout(500); } return false; };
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
        check('Installed lists demo-tool as the repository\'s (restored now)', await until(async () => /Repository \(tool manifest\)(?!, not restored)/.test(await row.innerText({ timeout: 1000 }).catch(() => '')), 60), await row.innerText().catch(() => ''));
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
            for (let i = 0; i < 40 && !kind.test(await workbench.getAttribute('class', { timeout: 1000 }).catch(() => '') ?? ''); i++) await win.waitForTimeout(250);
            await win.waitForTimeout(1500); // deliberate: the webview's colours follow the theme class a moment later, and there is no state that says they did
            const seen = [];
            for (const tab of ['Installed', 'Browse']) {
                await manager.getByRole('tab', { name: tab, exact: true }).click();
                await until(async () => (await texts()).some(t => t.kind === 'list title'), 10);
                // the details of a tool too (its name outside the list: the details pane is shown)
                await manager.locator('[role="option"]').filter({ hasText: 'demo-tool' }).first().click().catch(() => {});
                await until(async () => (await texts()).some(t => t.kind === 'text' && /demo-tool/.test(t.text)), 10);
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
        check('Updates offers demo-tool 1.0.0 -> 1.1.0', await until(async () => /v1\.0\.0 → v1\.1\.0/.test(await row.innerText({ timeout: 1000 }).catch(() => '')), 60), await manager.locator('body').innerText());
        await row.click();
        await manager.getByRole('button', { name: 'Update', exact: true }).click();
        check('Update writes 1.1.0 into the manifest', await until(async () => manifestVersion() === '1.1.0', 120), String(manifestVersion()));
        check('and Updates is empty again', await until(async () => /All \.NET tools are up to date/.test(await manager.locator('body').innerText({ timeout: 1000 })), 60));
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

    const body = () => manager.locator('body').innerText();
    const options = () => manager.locator('[role="option"]');
    const tab = name => manager.getByRole('tab', { name, exact: true }).click();
    /** Picks a version in the details' Version dropdown */
    async function pickVersion(version) {
        await manager.getByLabel('Version', { exact: true }).click();
        await manager.locator(`li[role="option"][data-value="${version}"]`).first().click();
        await win.waitForTimeout(300);
    }
    const button = name => manager.getByRole('button', { name, exact: true });

    await part('private feed: Browse lists only tools', async () => {
        if (!manager) return;
        const asked = feed.requests.filter(r => /^\/search\?/.test(r.path) && /packageType=DotnetTool/i.test(r.path));
        check('Browse asked the feed for packageType=DotnetTool', asked.length > 0, JSON.stringify(feed.requests.filter(r => /search/.test(r.path)).slice(0, 4)));
        check('with the credentials of the NuGet.Config', asked.length > 0 && asked.every(r => r.authorization === credentials), JSON.stringify(asked.map(r => r.authorization)));
        await tab('Browse');
        await manager.getByPlaceholder('Search for .NET tools...').fill('demo');
        await manager.getByPlaceholder('Search for .NET tools...').press('Enter');
        check('a search lists the tools demo-tool and demo-other, not the library DemoLib', await until(async () => {
            const all = (await options().allInnerTexts()).join('|');
            return /demo-tool/.test(all) && /demo-other/.test(all) && !/DemoLib/.test(all);
        }, 30), JSON.stringify(await options().allInnerTexts()));
        await options().filter({ hasText: 'demo-tool' }).first().click();
        check('the details show the package\'s description', await until(async () => /A demo tool of the local feed/.test(await body()), 20), (await body()).slice(0, 800));
        // #111: demo-other's long URL and author stay in the list's column; the details show beside it, within the window
        await until(async () => /Commands/.test(await body()), 20);
        const layout = await manager.evaluate(() => {
            const view = [...document.querySelectorAll('.vscrui-view')].find(e => !e.hidden);
            const list = document.querySelector('[role="option"]')?.closest('[tabindex="0"]');
            const details = [...document.querySelectorAll('div')].find(e => e.textContent === 'Commands' && e.childElementCount === 0);
            const box = e => e ? (({ left, right, width }) => ({ left, right, width }))(e.getBoundingClientRect()) : null;
            return { width: window.innerWidth, page: document.documentElement.scrollWidth, view: view && { scroll: view.scrollWidth, client: view.clientWidth },
                list: box(list), listScroll: list && list.scrollWidth - list.clientWidth, details: box(details) };
        });
        check('Browse with a long description and author: the list stays in its column (no horizontal scroll), the details beside it in the window (#111)',
            !!layout.list && !!layout.details && layout.page <= layout.width && layout.view.scroll <= layout.view.client + 1 && layout.listScroll <= 1
            && layout.list.width < layout.width * 0.6 && layout.details.left >= layout.list.right - 1 && layout.details.right <= layout.width && layout.details.width > 100,
            JSON.stringify(layout));
    });

    await part('filter', async () => {
        if (!manager) return;
        await tab('Installed');
        const filter = manager.getByPlaceholder('Filter .NET tools...');
        await filter.fill('nothing-like-it');
        check('a filter that matches nothing empties the repository\'s section', await until(async () => /No tools in the tool manifest/.test(await body()) && await options().count() === 0, 10), (await body()).slice(0, 600));
        await filter.fill('local feed');
        check('a filter matches the description too', await until(async () => await options().filter({ hasText: 'demo-tool' }).count() === 1, 10), (await body()).slice(0, 600));
        await filter.fill('');
    });

    await part('repository: downgrade and uninstall', async () => {
        if (!manager) return;
        await tab('Installed');
        await options().filter({ hasText: 'Repository (tool manifest)' }).first().click();
        await pickVersion('1.0.0');
        check('an older version makes the button Update', await button('Update').isEnabled().catch(() => false));
        await button('Update').click();
        check('the downgrade writes 1.0.0 into the manifest', await until(async () => manifestVersion() === '1.0.0', 120), String(manifestVersion()));
        check('Installed shows 1.0.0', await until(async () => /1\.0\.0/.test(await options().filter({ hasText: 'Repository (tool manifest)' }).first().innerText({ timeout: 1000 }).catch(() => '')), 30), (await body()).slice(0, 600));
        await options().filter({ hasText: 'Repository (tool manifest)' }).first().click();
        await button('Uninstall').click();
        check('Uninstall takes it out of the manifest (the file stays)', await until(async () => manifestTools() !== undefined && !manifestVersion(), 120), JSON.stringify(manifestTools()));
        check('the repository\'s section is empty', await until(async () => /Repository tools \(tool manifest\) \(0\)/.test(await body()), 30), (await body()).slice(0, 600));
    });

    await part('no manifest: the header, and Install creates it', async () => {
        if (!manager) return;
        for (const file of manifestFiles()) rmSync(file);
        const header = /This repository has no \.NET tools yet \(no tool manifest\)\. Installing a tool for the repository creates the manifest in (.+)\./;
        check('without a manifest the header says so', await until(async () => header.test(await body()), 30), (await body()).slice(0, 400));
        const named = header.exec(await body())?.[1];
        check('and names the repository\'s folder', samePath(named, ws.folder), `${named} vs ${ws.folder}`);
        await tab('Browse');
        await options().filter({ hasText: 'demo-tool' }).first().click();
        await manager.getByLabel('Repository (tool manifest)').check();
        await pickVersion('1.0.0');
        await button('Install').click();
        check('Install for the repository creates the manifest in that folder', await until(async () => manifestFiles().length === 1, 120), JSON.stringify(manifestFiles()));
        check('with the version picked, 1.0.0', await until(async () => manifestVersion() === '1.0.0', 30), JSON.stringify(manifestTools()));
        check('the header names the new manifest', await until(async () => samePath((await manager.locator('a').filter({ hasText: 'dotnet-tools.json' }).first().innerText({ timeout: 1000 }).catch(() => '')).trim(), manifestFiles()[0]), 30), (await body()).slice(0, 400));
        check('dotnet demo-tool runs from it', /demo-tool ran/.test(await sh(ws, 'dotnet demo-tool 2>&1')), await sh(ws, 'dotnet demo-tool 2>&1'));
        await tab('Updates');
        const row = options().filter({ hasText: 'demo-tool' }).first();
        check('Updates offers the repository\'s 1.0.0 -> 1.1.0', await until(async () => /v1\.0\.0 → v1\.1\.0/.test(await row.innerText({ timeout: 1000 }).catch(() => '')), 60), (await body()).slice(0, 600));
        await row.click();
        await button('Update').click();
        check('Update writes 1.1.0', await until(async () => manifestVersion() === '1.1.0', 120), JSON.stringify(manifestTools()));
    });

    await part('global: install, update, downgrade, uninstall', async () => {
        if (!manager) return;
        await tab('Browse');
        await options().filter({ hasText: 'demo-tool' }).first().click();
        await manager.getByLabel('Global (for me only)').check();
        await pickVersion('1.0.0');
        await button('Install').click();
        check('Install for Global with 1.0.0 picked installs 1.0.0', await until(async () => await globalVersion() === '1.0.0', 120), await sh(ws, 'dotnet tool list -g 2>&1'));
        await tab('Updates');
        const rows = async () => (await options().allInnerTexts()).filter(text => /demo-tool/.test(text));
        check('Updates lists only the global one (the repository\'s is current)', await until(async () => { const r = await rows(); return r.length === 1 && /Global \(for me only\)/.test(r[0]) && /v1\.0\.0 → v1\.1\.0/.test(r[0]); }, 60), JSON.stringify(await rows()));
        await options().filter({ hasText: 'Global (for me only)' }).first().click();
        await button('Update').click();
        check('Update of the global one goes to 1.1.0', await until(async () => await globalVersion() === '1.1.0', 120), await sh(ws, 'dotnet tool list -g 2>&1'));
        check('the repository\'s stays 1.1.0', manifestVersion() === '1.1.0', JSON.stringify(manifestTools()));
        await tab('Installed');
        await options().filter({ hasText: 'Global (for me only)' }).first().click();
        await pickVersion('1.0.0');
        await button('Update').click();
        check('a downgrade of the global one installs 1.0.0', await until(async () => await globalVersion() === '1.0.0', 120), await sh(ws, 'dotnet tool list -g 2>&1'));
        await options().filter({ hasText: 'Global (for me only)' }).first().click();
        await button('Uninstall').click();
        check('Uninstall removes it', await until(async () => !globalTool(), 120));
        check('the global section is empty', await until(async () => /Global tools \(for me only\) \(0\)/.test(await body()), 30), (await body()).slice(0, 600));
    });

    /** The visible Include prerelease checkbox (each tab has its toolbar) */
    const prerelease = () => manager.locator('label:visible').filter({ hasText: 'Include prerelease' }).first();
    /** The versions of the details' Version dropdown */
    async function versionList() {
        await manager.getByLabel('Version', { exact: true }).click();
        await win.waitForTimeout(300);
        const values = await manager.locator('li[role="option"][data-value]').evaluateAll(items => items.map(item => item.getAttribute('data-value')));
        await win.keyboard.press('Escape');
        await win.waitForTimeout(300);
        return values;
    }

    await part('include prerelease', async () => {
        if (!manager) return;
        await tab('Updates');
        check('without Include prerelease the repository\'s 1.1.0 has no update', await until(async () => /All \.NET tools are up to date/.test(await body()), 30), (await body()).slice(0, 600));
        await prerelease().click();
        const row = options().filter({ hasText: 'demo-tool' }).first();
        check('with it Updates offers 1.1.0 -> 1.2.0-beta.1', await until(async () => /v1\.1\.0 → v1\.2\.0-beta\.1/.test(await row.innerText({ timeout: 1000 }).catch(() => '')), 30), (await body()).slice(0, 600));
        await row.click();
        const withPre = await versionList();
        check('and the Version list has the prerelease', withPre.includes('1.2.0-beta.1') && withPre.includes('1.1.0'), JSON.stringify(withPre));
        await prerelease().click();
        check('turned off again, Updates is empty', await until(async () => /All \.NET tools are up to date/.test(await body()), 30), (await body()).slice(0, 600));
        await tab('Installed');
        await options().filter({ hasText: 'Repository (tool manifest)' }).first().click();
        const without = await versionList();
        check('without it the Version list has no prerelease', without.includes('1.1.0') && !without.some(v => /-/.test(v)), JSON.stringify(without));
    });

    await part('a failed install: the message and Show Output', async () => {
        if (!manager) return;
        await clearToasts(win);
        await tab('Browse');
        await manager.getByPlaceholder('Search for .NET tools...').fill('demo-other');
        await manager.getByPlaceholder('Search for .NET tools...').press('Enter');
        const row = options().filter({ hasText: 'demo-other' }).first();
        check('Browse finds demo-other', await until(async () => await row.count() > 0, 30), (await body()).slice(0, 600));
        await row.click();
        await manager.getByLabel('Global (for me only)').check();
        // The feed refuses the package's download (the index still lists it; a file taken away would leave dotnet's HTTP cache without the version)
        failingDownload = 'demo-other';
        try {
            await button('Install').click();
            const failed = await waitForToast(win, /Installing demo-other failed\./, 120);
            check('the error says Installing demo-other failed.', !!failed, await toastText());
            check('nothing is installed', !/demo-other/.test(await sh(ws, 'dotnet tool list -g 2>&1')));
            await failed?.getByRole('button', { name: 'Show Output' }).click();
            const output = async () => (await win.locator('.part.panel .view-lines').allInnerTexts().catch(() => [])).join('\n').replace(/\u00a0/g, ' ');
            check('Show Output opens the .NET Tools output with dotnet\'s message about demo-other', await until(async () => /demo-other/i.test(await output()), 20), (await output()).slice(-1200));
            check('the output is the .NET Tools one', await until(async () => /\.NET Tools/.test(await win.locator('.part.panel').innerText({ timeout: 1000 }).catch(() => '')), 10), (await win.locator('.part.panel').innerText().catch(() => '')).slice(0, 400));
        } finally {
            failingDownload = undefined;
            await clearToasts(win);
        }
    });

    await part('the header\'s manifest link and Browse\'s Package source', async () => {
        if (!manager) return;
        await manager.locator('a').filter({ hasText: 'dotnet-tools.json' }).first().click();
        check('the manifest link opens dotnet-tools.json in an editor', await until(async () => await win.locator('.tabs-container .tab').filter({ hasText: 'dotnet-tools.json' }).count() > 0, 15),
            JSON.stringify(await win.locator('.tabs-container .tab').allInnerTexts()));
        await win.locator('.tabs-container .tab').filter({ hasText: '.NET Tools' }).first().click();
        await win.waitForTimeout(500);
        manager = await findFrame(win, /Browse\s+Installed\s+Updates/, 15) ?? manager;
        await tab('Browse');
        await manager.getByPlaceholder('Search for .NET tools...').fill('');
        await manager.getByLabel('Package source', { exact: true }).click();
        const sources = (await manager.locator('li[role="option"]').allInnerTexts()).map(v => v.trim());
        check('Browse\'s Package source lists All and the feed local', sources.includes('All') && sources.includes('local'), JSON.stringify(sources));
        await manager.locator('li[role="option"]').filter({ hasText: /^local$/ }).first().click();
        check('with local chosen the feed is asked and the tools listed', await until(async () => await options().filter({ hasText: 'demo-tool' }).count() > 0, 30), (await body()).slice(0, 600));
        await tab('Installed');
    });

    await part('a tool added to the manifest: the header\'s Restore Tools', async () => {
        if (!manager) return;
        const file = manifestFiles()[0];
        const json = JSON.parse(readFileSync(file, 'utf8'));
        json.tools['demo-other'] = { version: '1.0.0', commands: ['demo-other'], rollForward: false };
        writeFileSync(file, JSON.stringify(json, null, 2));
        check('the header names the tool that is not restored', await until(async () => /Not restored on this machine: demo-other/.test(await body()), 30), (await body()).slice(0, 400));
        check('Installed marks it not restored', /Repository \(tool manifest\), not restored/.test(await options().filter({ hasText: 'demo-other' }).first().innerText().catch(() => '')));
        await button('Restore Tools').click();
        check('Restore Tools in the header restores it: dotnet demo-other runs', await until(async () => /demo-other ran/.test(await sh(ws, 'dotnet demo-other 2>&1')), 120), await sh(ws, 'dotnet demo-other 2>&1'));
        check('and the header no longer names it', await until(async () => !/Not restored on this machine/.test(await body()), 30), (await body()).slice(0, 400));
    });

    await part('palette Manage .NET Tools...', async () => {
        await runCommand(win, 'View: Close All Editors');
        await win.waitForTimeout(800); // deliberate: lets the editors close before the next command (a pause before input; findFrame below waits for the tab)
        await runCommand(win, '.NET: Manage .NET Tools...');
        check('.NET: Manage .NET Tools... in the palette opens the tab', !!await findFrame(win, /Tool manifest:[\s\S]*Browse\s+Installed\s+Updates/, 30));
    });

    await part('palette Restore Tools', async () => {
        await clearToasts(win);
        await runCommand(win, '.NET: Restore Tools');
        check('.NET: Restore Tools says the tools are restored', !!await waitForToast(win, /The \.NET tools are restored\./, 120), await toastText());
    });
    await part('palette Restore Tools without a manifest', async () => {
        await clearToasts(win);
        for (const file of manifestFiles()) rmSync(file);
        await runCommand(win, '.NET: Restore Tools');
        check('.NET: Restore Tools says there is no tool manifest', !!await waitForToast(win, /There is no tool manifest \(dotnet-tools\.json\) for this solution\./, 30), await toastText());
    });
} finally {
    await app.close();
    feed.close();
}
