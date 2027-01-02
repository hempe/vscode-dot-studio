// Chapter 4, part f (P4 of the chain migration): check-dotnet-tools.mjs moved in nearly as it was (ctx.record keeps each old check(...)).
// Manage .NET Tools against a local feed that needs credentials (Basic, from packageSourceCredentials in the repository's NuGet.Config, as a
// private feed) with tools packed by 4.45 (demo-tool 1.0.0, 1.1.0 and 1.2.0-beta.1, demo-other 1.0.0) and a library (DemoLib), with the
// chapter's own HOME (its global tools). 4.45 writes the repository's NuGet.Config (the feed only) and a manifest with demo-tool 1.0.0 in
// place of the sample's (as after a clone: not restored), then reloads the window: the message about the tools comes when a solution opens.
// 4.46-4.62 are the check's parts in its order, each relying on the one before it; 4.63 puts the sample's manifest back (dotnet-ef
// restored), removes the NuGet.Config and the global tools, and stops the feed.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fresh, recorded, runIn, sampleText, tfm } from '../steps-lib.mjs';
import { removeWhenFree, writeWhenFree } from '../helpers/p4.mjs';
import { chainNuGetPackages } from '../runner/fixtures.mjs';

/** The step's own packages out of the packages folder the runs share: a tool restored by an earlier run counts as restored (4.46 asks nothing) */
const forgetOwnPackages = async ctx => { for (const id of ['demo-tool', 'demo-other', 'demolib']) await removeWhenFree(ctx, join(chainNuGetPackages(), id)); };

const MANIFEST = '.config/dotnet-tools.json';
const credentials = `Basic ${Buffer.from('me:tools-token').toString('base64')}`;
const longUrl = 'https://github.com/dotnet/dotnet/tree/d203efbcc95e6e682202de9bfe890a1bfd20a3f9d203efbcc95e6e682202de9bfe890a1bfd20a3f9';
const longAuthor = 'Ã¤Ã¶Ã¼'.repeat(40);
const toolProject = (id, description) => `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><OutputType>Exe</OutputType><TargetFramework>${tfm()}</TargetFramework><PackAsTool>true</PackAsTool>
  <ToolCommandName>${id}</ToolCommandName><PackageId>${id}</PackageId><Authors>Tool Author</Authors><Description>${description}</Description></PropertyGroup>
</Project>`;

/** What the steps share: the paths, the manifest, the global tools of the chapter's HOME, the feed (ctx.state.tools) */
function kit(ctx) {
    const home = join(ctx.ws.work, 'home');
    const manifestPath = ctx.at(MANIFEST);
    const manifestFiles = () => [manifestPath, ctx.at('dotnet-tools.json')].filter(file => existsSync(file));
    const manifestTools = () => { try { return JSON.parse(readFileSync(manifestFiles()[0], 'utf8')).tools ?? {}; } catch { return undefined; } };
    const manifestVersion = (id = 'demo-tool') => manifestTools()?.[id]?.version;
    const globalTool = () => existsSync(join(home, '.dotnet', 'tools', process.platform === 'win32' ? 'demo-tool.exe' : 'demo-tool'));
    const dotnet = async (...args) => { const r = await runIn(ctx, 'dotnet', args, { seconds: 120 }); return r.out; };
    /** The version of demo-tool in `dotnet tool list -g` (the HOME's), or undefined */
    const globalVersion = async () => /^demo-tool\s+(\S+)/m.exec(await dotnet('tool', 'list', '-g'))?.[1];
    const until = (fn, seconds = 30) => ctx.waitFor(fn, seconds, 500);
    const toastText = async () => JSON.stringify(await ctx.win.locator('.notification-toast').allInnerTexts());
    return { home, manifestPath, manifestFiles, manifestTools, manifestVersion, globalTool, dotnet, globalVersion, until, toastText };
}
/** The .NET Tools tab's frame and its controls (the open one, else opened from the palette) */
async function toolsTab(ctx, open = true) {
    const { win, L } = ctx;
    // open: one look for the tab already open (else the palette opens it, no 3 s of looking first); not open: the step's own action
    // opens it, so the tab gets its 3 s
    let manager = await L.findFrame(win, /Tool manifest:[\s\S]*Browse\s+Installed\s+Updates|no \.NET tools yet[\s\S]*Browse\s+Installed\s+Updates/, open ? 0.5 : 3).catch(() => undefined);
    if (!manager && open) {
        await L.runCommand(win, '.NET: Manage .NET Tools...');
        manager = await L.findFrame(win, /Browse\s+Installed\s+Updates/, 30);
    }
    if (!manager) throw new Error('the .NET Tools tab is not open');
    const body = () => manager.locator('body').innerText();
    const options = () => manager.locator('[role="option"]');
    const tab = name => manager.getByRole('tab', { name, exact: true }).click();
    const button = name => manager.getByRole('button', { name, exact: true });
    /** Picks a version in the details' Version dropdown */
    const pickVersion = async version => {
        await manager.getByLabel('Version', { exact: true }).click();
        await manager.locator(`li[role="option"][data-value="${version}"]`).first().click();
        await ctx.waitFor(async () => await manager.locator(`li[role="option"][data-value="${version}"]`).count() === 0, 3, 100);
    };
    return { manager, body, options, tab, button, pickVersion };
}

export default {
    id: 4, title: 'NuGet', from: 'checkpoint-2',
    steps: [
        {
            id: '4.45', title: '.NET tools: demo-tool and demo-other packed onto a local feed that needs credentials, the repository\'s NuGet.Config and a manifest with demo-tool 1.0.0 (not restored); the window reloaded', budget: 600,
            tour: {
                do: 'Pack demo-tool (1.0.0, 1.1.0, 1.2.0-beta.1), demo-other and DemoLib onto a local feed that needs credentials; write the repository\'s **NuGet.Config** (only that feed, its credentials) and **.config/dotnet-tools.json** with demo-tool 1.0.0; **Developer: Reload Window**.',
                expect: 'Every package packs; the window comes back with the solution.',
                doc: 'docs/dotnet-tools.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                await fresh(ctx);
                await forgetOwnPackages(ctx);
                const work = ctx.at('..', 'p4-tools');
                const feedDir = join(work, 'feed');
                mkdirSync(feedDir, { recursive: true });
                const packed = [];
                const packProject = async (name, project, versions, code = `System.Console.WriteLine("${name} ran");\n`) => {
                    const src = join(work, `src-${name}`);
                    mkdirSync(src, { recursive: true });
                    writeFileSync(join(src, `${name}.csproj`), project);
                    writeFileSync(join(src, 'Program.cs'), code);
                    for (const version of versions) {
                        const out = await runIn(ctx, 'dotnet', ['pack', '-c', 'Release', '--disable-build-servers', '-nologo', '-v', 'q', `-p:Version=${version}`, '-o', feedDir], { cwd: join('..', 'p4-tools', `src-${name}`), seconds: 240 });
                        packed.push(`${name} ${version}: ${existsSync(join(feedDir, `${name}.${version}.nupkg`))} ${out.code === 0 ? '' : out.out.slice(-300)}`);
                    }
                };
                // 1.2.0-beta.1: a prerelease, offered only with Include prerelease
                await packProject('demo-tool', toolProject('demo-tool', 'A demo tool of the local feed'), ['1.0.0', '1.1.0', '1.2.0-beta.1']);
                await packProject('demo-other', toolProject('demo-other', 'Another tool of the local feed'), ['1.0.0']);
                await packProject('DemoLib', '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework><PackageId>DemoLib</PackageId></PropertyGroup></Project>', ['1.0.0'], 'public class C {}\n');
                ctx.state.packedTools = packed;
                // a private feed: Basic credentials from the NuGet.Config's packageSourceCredentials, else 401
                ctx.state.tools?.feed?.close();
                const state = ctx.state.tools = { failing: undefined };
                state.feed = await L.startFeed(feedDir, {
                    // demo-other: a description with a long unbroken URL and a long author without spaces, as nuget.org's Microsoft.dotnet-openapi and
                    // monorepo-dotnet have (#111: they pushed the details pane out of view)
                    description: id => id === 'demo-tool' ? 'A demo tool of the local feed' : id === 'demo-other' ? `${id} of the local feed: ${longUrl}` : `${id} of the local feed`,
                    authors: id => id === 'demo-other' ? longAuthor : 'Me',
                    packageTypes: { 'demo-tool': 'DotnetTool', 'demo-other': 'DotnetTool' },
                    // failing: the id whose package downloads are refused (a failed install), the index still lists it
                    authorize: req => req.headers.authorization === credentials && !(state.failing && new RegExp(`/flat/${state.failing}/.+\\.nupkg$`, 'i').test(req.url)),
                });
                // the repository: only the local feed, and a manifest that lists demo-tool 1.0.0 (as after a clone: not restored)
                await writeWhenFree(ctx, 'NuGet.Config', `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="local" value="${state.feed.url}" allowInsecureConnections="true" />\n  </packageSources>\n  <packageSourceCredentials>\n    <local>\n      <add key="Username" value="me" />\n      <add key="ClearTextPassword" value="tools-token" />\n    </local>\n  </packageSourceCredentials>\n</configuration>\n`);
                await writeWhenFree(ctx, MANIFEST, JSON.stringify({ version: 1, isRoot: true, tools: { 'demo-tool': { version: '1.0.0', commands: ['demo-tool'], rollForward: false } } }, null, 2));
                // the message about the tools comes when a solution opens: the window reloaded
                await L.runCommand(win, 'Developer: Reload Window');
                await ctx.waitFor(async () => await win.locator('.monaco-workbench').count() > 0, 60);
                const tree = await ctx.tree();
                await L.settle(win, tree);
            },
            expect: [{
                id: '4.45/packed',
                check: async ctx => ({ ok: (ctx.state.packedTools ?? []).length === 5 && ctx.state.packedTools.every(p => / true /.test(`${p} `)), detail: JSON.stringify(ctx.state.packedTools) }),
            }],
        },
        {
            id: '4.46', title: 'After the reload one message names demo-tool as not restored; its Restore Tools restores it', budget: 240,
            tour: { do: 'Click **Restore Tools** in the message.', expect: 'The message names demo-tool; afterwards `dotnet demo-tool` runs.', doc: 'docs/dotnet-tools.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const k = kit(ctx);
                // an information toast hides after some seconds: else its row in the notification center
                const pattern = /tool manifest lists \.NET tools that are not restored on this machine: demo-tool/;
                let offer = await L.waitForToast(win, pattern, 40);
                if (!offer) {
                    await L.runCommand(win, 'Notifications: Show Notifications');
                    const item = win.locator('.notifications-center .notification-list-item').filter({ hasText: pattern }).first();
                    offer = await item.waitFor({ timeout: 5000 }).then(() => item, () => undefined);
                }
                ctx.record('one-message-names-the-tool-that-is-not-restored', !!offer, await k.toastText());
                if (!offer) return;
                await offer.getByRole('button', { name: 'Restore Tools' }).click();
                const ran = await k.until(async () => /demo-tool ran/.test(await k.dotnet('demo-tool')), 90);
                ctx.record('restore-tools-restores-it-dotnet-demo-tool-runs', ran, await k.dotnet('demo-tool'));
                await L.clearToasts(win);
            },
            expect: recorded(['one-message-names-the-tool-that-is-not-restored', 'restore-tools-restores-it-dotnet-demo-tool-runs']),
        },
        {
            id: '4.47', title: 'The solution\'s menu > Manage .NET Tools...: the manifest named, demo-tool the repository\'s with its command', budget: 180,
            tour: {
                do: 'Right-click **Contoso** > **Manage .NET Tools...**; click **demo-tool**.',
                expect: 'The menu has it right after Manage NuGet Packages...; Installed: Repository tools (1), Global tools (0); the manifest named; the details show `dotnet demo-tool`.',
                doc: 'docs/dotnet-tools.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const k = kit(ctx);
                await fresh(ctx);
                const tree = await ctx.tree();
                const menu = await L.menuLabels(win, tree, 'Contoso');
                const nuget = menu.indexOf('Manage NuGet Packages...');
                ctx.record('the-solution-menu-has-manage-net-tools', nuget >= 0 && menu[nuget + 1] === 'Manage .NET Tools...', JSON.stringify(menu));
                await L.contextMenu(win, tree, 'Contoso', ['Manage .NET Tools...']);
                const manager = await L.findFrame(win, /Tool manifest:[\s\S]*Browse\s+Installed\s+Updates/);
                ctx.record('the-net-tools-tab-opens-with-the-manifest-named', !!manager);
                if (!manager) return;
                // VS Code writes the drive letter in lower case (Uri.fsPath: c:\...), node in upper case
                const shown = (await manager.locator('a').filter({ hasText: 'dotnet-tools.json' }).first().innerText().catch(() => '')).trim();
                let body = '';
                await k.until(async () => /Repository tools \(tool manifest\) \(1\)/.test(body = await manager.locator('body').innerText({ timeout: 1000 })), 30);
                ctx.record('installed-has-both-sections', /Repository tools \(tool manifest\) \(1\)/.test(body) && /Global tools \(for me only\) \(0\)/.test(body), body.slice(0, 600));
                ctx.record('it-names-the-manifest-of-the-repository', L.samePath(shown, k.manifestPath), `${shown} vs ${k.manifestPath}`);
                const row = manager.locator('[role="option"]').filter({ hasText: 'demo-tool' }).first();
                ctx.record('installed-lists-demo-tool-as-the-repository', await k.until(async () => /Repository \(tool manifest\)(?!, not restored)/.test(await row.innerText({ timeout: 1000 }).catch(() => '')), 60), await row.innerText().catch(() => ''));
                await row.click();
                ctx.record('its-details-show-the-command-as-it-is-typed', await k.until(async () => await manager.getByText('dotnet demo-tool', { exact: true }).count() > 0, 20));
            },
            expect: recorded(['the-solution-menu-has-manage-net-tools', 'the-net-tools-tab-opens-with-the-manifest-named', 'installed-has-both-sections',
                'it-names-the-manifest-of-the-repository', 'installed-lists-demo-tool-as-the-repository', 'its-details-show-the-command-as-it-is-typed']),
        },
        {
            id: '4.48', title: 'The .NET Tools tab is readable in the dark, light and high contrast themes and with a black badge text (3:1 at least)', budget: 240,
            tour: { do: 'Switch the colour theme to Default Dark Modern, Default Light Modern, Default High Contrast, and Dark Modern with a black badge text; look at Installed and Browse.', expect: 'Every text has a contrast of at least 3:1.', doc: 'docs/dotnet-tools.md' },
            run: async ctx => {
                const { win } = ctx;
                const k = kit(ctx);
                const { manager } = await toolsTab(ctx);
                const settingsPath = join(ctx.ws.work, 'profile/User/settings.json');
                const original = readFileSync(settingsPath, 'utf8');
                // every text of the tab: its colour against the first background behind it (the page's when none is set), WCAG contrast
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
                    const own = [...document.querySelectorAll('body *')].filter(e => !named.some(([, n]) => n === e)
                        && [...e.childNodes].some(n => n.nodeType === Node.TEXT_NODE && n.textContent.trim())).map(e => ['text', e]);
                    return [...named, ...own].filter(([, e]) => (e.textContent ?? '').trim() && e.getBoundingClientRect().width > 0)
                        .map(([kind, e]) => ({ kind, text: e.textContent.trim().slice(0, 40), color: getComputedStyle(e).color, contrast: Number(ratio(rgb(getComputedStyle(e).color), background(e)).toFixed(2)) }));
                });
                const themes = [['Default Dark Modern', /\bvs-dark\b/], ['Default Light Modern', /(^|\s)vs(\s|$)/], ['Default High Contrast', /\bhc-black\b/],
                    // a dark theme with a black badge text, as Fili.VSCode2026 Dark has: vscrui's Panels coloured all text with it
                    ['Default Dark Modern', /\bvs-dark\b/, { 'badge.foreground': '#000000' }]];
                try {
                    for (const [name, kind, colors] of themes) {
                        const theme = colors ? `${name} with a black badge text` : name;
                        writeFileSync(settingsPath, JSON.stringify({ ...JSON.parse(original), 'workbench.colorTheme': name, 'workbench.colorCustomizations': colors ?? {} }, null, 2));
                        const workbench = win.locator('.monaco-workbench');
                        await ctx.waitFor(async () => kind.test(await workbench.getAttribute('class', { timeout: 1000 }).catch(() => '') ?? ''), 10, 250);
                        // the webview follows a moment later: until its body has the theme's kind and its badge colour is the one set. Not "the
                        // texts' colours changed": the first theme is the one already shown and the last one changes only the badge, so that wait
                        // ran out each time (17 s, 2026-12-30)
                        const webKind = /High Contrast/.test(name) ? 'vscode-high-contrast' : /Light/.test(name) ? 'vscode-light' : 'vscode-dark';
                        const badge = colors?.['badge.foreground']?.toLowerCase();
                        await ctx.waitFor(async () => await manager.evaluate(([cls, want]) => document.body.classList.contains(cls)
                            && (!want || getComputedStyle(document.documentElement).getPropertyValue('--vscode-badge-foreground').trim().toLowerCase() === want), [webKind, badge]).catch(() => false), 10, 250);
                        const seen = [];
                        for (const tab of ['Installed', 'Browse']) {
                            await manager.getByRole('tab', { name: tab, exact: true }).click();
                            await k.until(async () => (await texts()).some(t => t.kind === 'list title'), 10);
                            // the details of a tool too (its name outside the list: the details pane is shown)
                            await manager.locator('[role="option"]').filter({ hasText: 'demo-tool' }).first().click().catch(() => {});
                            await k.until(async () => (await texts()).some(t => t.kind === 'text' && /demo-tool/.test(t.text)), 10);
                            seen.push(...await texts());
                        }
                        const faint = seen.filter(t => t.contrast < 3);
                        ctx.record('the-tab-labels-package-source-and-the-list-title-are-there', ['tab', 'label', 'list title'].every(kd => seen.some(t => t.kind === kd)) && seen.some(t => /Package source/.test(t.text)), `${theme}: ${JSON.stringify(seen.slice(0, 8))}`);
                        ctx.record('every-text-of-the-tab-has-a-contrast-of-at-least-3-1', seen.length > 5 && faint.length === 0, `${theme} (${seen.length} texts): ${JSON.stringify(faint.slice(0, 6))}`);
                    }
                } finally {
                    writeFileSync(settingsPath, original);
                }
                await manager.getByRole('tab', { name: 'Installed', exact: true }).click();
            },
            expect: recorded(['the-tab-labels-package-source-and-the-list-title-are-there', 'every-text-of-the-tab-has-a-contrast-of-at-least-3-1']),
        },
        {
            id: '4.49', title: '.NET Tools > Updates offers demo-tool 1.0.0 -> 1.1.0; Update writes 1.1.0 into the manifest', budget: 240,
            tour: { do: '**Updates**, select **demo-tool**, **Update**.', expect: 'The manifest has 1.1.0; Updates says all tools are up to date.', doc: 'docs/dotnet-tools.md' },
            run: async ctx => {
                const k = kit(ctx);
                const { manager } = await toolsTab(ctx);
                await manager.getByRole('tab', { name: 'Updates', exact: true }).click();
                const row = manager.locator('[role="option"]').filter({ hasText: 'demo-tool' }).first();
                ctx.record('updates-offers-demo-tool-1-0-0-1-1-0', await k.until(async () => /v1\.0\.0 → v1\.1\.0/.test(await row.innerText({ timeout: 1000 }).catch(() => '')), 60), await manager.locator('body').innerText());
                await row.click();
                await manager.getByRole('button', { name: 'Update', exact: true }).click();
                ctx.record('update-writes-1-1-0-into-the-manifest', await k.until(async () => k.manifestVersion() === '1.1.0', 120), String(k.manifestVersion()));
                ctx.record('and-updates-is-empty-again', await k.until(async () => /All \.NET tools are up to date/.test(await manager.locator('body').innerText({ timeout: 1000 })), 60));
            },
            expect: recorded(['updates-offers-demo-tool-1-0-0-1-1-0', 'update-writes-1-1-0-into-the-manifest', 'and-updates-is-empty-again']),
        },
        {
            id: '4.50', title: '.NET Tools > Browse lists the feed\'s tools; Install for Global installs demo-tool into the HOME\'s tools; Uninstall removes it', budget: 300,
            tour: { do: '**Browse**, select **demo-tool**, **Global (for me only)**, **Install**; **Installed**, select the global row, **Uninstall**.', expect: 'Browse lists it marked as installed for the repository; Installed shows both rows; the global one goes, the repository\'s stays.', doc: 'docs/dotnet-tools.md' },
            run: async ctx => {
                const k = kit(ctx);
                const { manager } = await toolsTab(ctx);
                await manager.getByRole('tab', { name: 'Browse', exact: true }).click();
                const row = manager.locator('[role="option"]').filter({ hasText: 'demo-tool' }).first();
                ctx.record('browse-lists-the-feed-tool-without-a-search', await k.until(async () => await row.count() > 0, 60), await manager.locator('body').innerText());
                ctx.record('marked-as-installed-for-the-repository', /Installed: repository 1\.1\.0/.test(await row.innerText()), await row.innerText());
                await row.click();
                await manager.getByLabel('Global (for me only)').check();
                ctx.record('the-global-command-is-read-from-the-package', await k.until(async () => await manager.getByText('demo-tool', { exact: true }).locator('xpath=self::code').count() > 0, 60), await manager.locator('body').innerText());
                await manager.getByRole('button', { name: 'Install', exact: true }).click();
                ctx.record('install-for-global-installs-it-into-the-user-tools', await k.until(async () => k.globalTool(), 120));
                await manager.getByRole('tab', { name: 'Installed', exact: true }).click();
                ctx.record('installed-shows-it-twice', await k.until(async () =>
                    await manager.locator('[role="option"]').filter({ hasText: 'Global (for me only)' }).count() === 1
                    && await manager.locator('[role="option"]').filter({ hasText: 'Repository (tool manifest)' }).count() === 1, 60), await manager.locator('body').innerText());
                await manager.locator('[role="option"]').filter({ hasText: 'Global (for me only)' }).first().click();
                await manager.getByRole('button', { name: 'Uninstall', exact: true }).click();
                ctx.record('uninstall-removes-the-global-one', await k.until(async () => !k.globalTool(), 120));
                ctx.record('the-repository-stays', k.manifestVersion() === '1.1.0', String(k.manifestVersion()));
            },
            expect: recorded(['browse-lists-the-feed-tool-without-a-search', 'marked-as-installed-for-the-repository', 'the-global-command-is-read-from-the-package',
                'install-for-global-installs-it-into-the-user-tools', 'installed-shows-it-twice', 'uninstall-removes-the-global-one', 'the-repository-stays']),
        },
        {
            id: '4.51', title: '.NET Tools > Browse asks the private feed for tools only, with its credentials; a long description keeps the list in its column (#111)', budget: 180,
            tour: { do: 'Search **demo** on **Browse**, select **demo-tool**.', expect: 'demo-tool and demo-other, not DemoLib; the description; demo-other\'s long URL and author keep the list in its column, the details beside it.', doc: 'docs/dotnet-tools.md' },
            run: async ctx => {
                const k = kit(ctx);
                const { manager, body, options, tab } = await toolsTab(ctx);
                const feed = ctx.state.tools.feed;
                const asked = feed.requests.filter(r => /^\/search\?/.test(r.path) && /packageType=DotnetTool/i.test(r.path));
                ctx.record('browse-asked-the-feed-for-packagetype-dotnettool', asked.length > 0, JSON.stringify(feed.requests.filter(r => /search/.test(r.path)).slice(0, 4)));
                ctx.record('with-the-credentials-of-the-nuget-config', asked.length > 0 && asked.every(r => r.authorization === credentials), JSON.stringify(asked.map(r => r.authorization)));
                await tab('Browse');
                await manager.getByPlaceholder('Search for .NET tools...').fill('demo');
                await manager.getByPlaceholder('Search for .NET tools...').press('Enter');
                ctx.record('a-search-lists-the-tools-not-the-library', await k.until(async () => {
                    const all = (await options().allInnerTexts()).join('|');
                    return /demo-tool/.test(all) && /demo-other/.test(all) && !/DemoLib/.test(all);
                }, 30), JSON.stringify(await options().allInnerTexts()));
                await options().filter({ hasText: 'demo-tool' }).first().click();
                ctx.record('the-details-show-the-package-description', await k.until(async () => /A demo tool of the local feed/.test(await body()), 20), (await body()).slice(0, 800));
                // #111: demo-other's long URL and author stay in the list's column; the details show beside it, within the window
                await k.until(async () => /Commands/.test(await body()), 20);
                const layout = await manager.evaluate(() => {
                    const view = [...document.querySelectorAll('.vscrui-view')].find(e => !e.hidden);
                    const list = document.querySelector('[role="option"]')?.closest('[tabindex="0"]');
                    const details = [...document.querySelectorAll('div')].find(e => e.textContent === 'Commands' && e.childElementCount === 0);
                    const box = e => e ? (({ left, right, width }) => ({ left, right, width }))(e.getBoundingClientRect()) : null;
                    return { width: window.innerWidth, page: document.documentElement.scrollWidth, view: view && { scroll: view.scrollWidth, client: view.clientWidth },
                        list: box(list), listScroll: list && list.scrollWidth - list.clientWidth, details: box(details) };
                });
                ctx.record('browse-with-a-long-description-and-author-the-list-stays-in-its-column',
                    !!layout.list && !!layout.details && layout.page <= layout.width && layout.view.scroll <= layout.view.client + 1 && layout.listScroll <= 1
                    && layout.list.width < layout.width * 0.6 && layout.details.left >= layout.list.right - 1 && layout.details.right <= layout.width && layout.details.width > 100,
                    JSON.stringify(layout));
            },
            expect: recorded(['browse-asked-the-feed-for-packagetype-dotnettool', 'with-the-credentials-of-the-nuget-config', 'a-search-lists-the-tools-not-the-library',
                'the-details-show-the-package-description', 'browse-with-a-long-description-and-author-the-list-stays-in-its-column']),
        },
        {
            id: '4.52', title: '.NET Tools > Installed\'s filter: nothing matching empties the section; the description matches too', budget: 90,
            tour: { do: 'On **Installed** type **nothing-like-it**, then **local feed** in the filter.', expect: 'No tools in the tool manifest; then demo-tool.', doc: 'docs/dotnet-tools.md' },
            run: async ctx => {
                const k = kit(ctx);
                const { manager, body, options, tab } = await toolsTab(ctx);
                await tab('Installed');
                const filter = manager.getByPlaceholder('Filter .NET tools...');
                await filter.fill('nothing-like-it');
                ctx.record('a-filter-that-matches-nothing-empties-the-repository-section', await k.until(async () => /No tools in the tool manifest/.test(await body()) && await options().count() === 0, 10), (await body()).slice(0, 600));
                await filter.fill('local feed');
                ctx.record('a-filter-matches-the-description-too', await k.until(async () => await options().filter({ hasText: 'demo-tool' }).count() === 1, 10), (await body()).slice(0, 600));
                await filter.fill('');
            },
            expect: recorded(['a-filter-that-matches-nothing-empties-the-repository-section', 'a-filter-matches-the-description-too']),
        },
        {
            id: '4.53', title: '.NET Tools: the repository\'s demo-tool downgraded to 1.0.0 through the Version list, then uninstalled (the manifest stays)', budget: 300,
            tour: { do: 'On **Installed** select the repository\'s **demo-tool**, Version **1.0.0**, **Update**; then **Uninstall**.', expect: 'The manifest has 1.0.0, then no demo-tool; the section is empty.', doc: 'docs/dotnet-tools.md' },
            run: async ctx => {
                const k = kit(ctx);
                const { body, options, tab, button, pickVersion } = await toolsTab(ctx);
                await tab('Installed');
                await options().filter({ hasText: 'Repository (tool manifest)' }).first().click();
                await pickVersion('1.0.0');
                ctx.record('an-older-version-makes-the-button-update', await k.until(() => button('Update').isEnabled({ timeout: 1000 }).catch(() => false), 5));
                await button('Update').click();
                ctx.record('the-downgrade-writes-1-0-0-into-the-manifest', await k.until(async () => k.manifestVersion() === '1.0.0', 120), String(k.manifestVersion()));
                ctx.record('installed-shows-1-0-0', await k.until(async () => /1\.0\.0/.test(await options().filter({ hasText: 'Repository (tool manifest)' }).first().innerText({ timeout: 1000 }).catch(() => '')), 30), (await body()).slice(0, 600));
                await options().filter({ hasText: 'Repository (tool manifest)' }).first().click();
                await button('Uninstall').click();
                ctx.record('uninstall-takes-it-out-of-the-manifest', await k.until(async () => k.manifestTools() !== undefined && !k.manifestVersion(), 120), JSON.stringify(k.manifestTools()));
                ctx.record('the-repository-section-is-empty', await k.until(async () => /Repository tools \(tool manifest\) \(0\)/.test(await body()), 30), (await body()).slice(0, 600));
            },
            expect: recorded(['an-older-version-makes-the-button-update', 'the-downgrade-writes-1-0-0-into-the-manifest', 'installed-shows-1-0-0',
                'uninstall-takes-it-out-of-the-manifest', 'the-repository-section-is-empty']),
        },
        {
            id: '4.54', title: '.NET Tools without a manifest: the header says so and names the folder; Install for the repository creates it with the version picked', budget: 360,
            tour: {
                do: 'Delete the manifest; on **Browse** select **demo-tool**, **Repository (tool manifest)**, Version **1.0.0**, **Install**; **Updates**, **Update**.',
                expect: 'The header says there are no tools yet and names the solution\'s folder; the manifest is created there with 1.0.0 and named in the header; `dotnet demo-tool` runs; Update writes 1.1.0.',
                doc: 'docs/dotnet-tools.md',
            },
            run: async ctx => {
                const { L } = ctx;
                const k = kit(ctx);
                const { manager, body, options, tab, button, pickVersion } = await toolsTab(ctx);
                for (const file of k.manifestFiles()) rmSync(file);
                const header = /This repository has no \.NET tools yet \(no tool manifest\)\. Installing a tool for the repository creates the manifest in (.+)\./;
                ctx.record('without-a-manifest-the-header-says-so', await k.until(async () => header.test(await body()), 30), (await body()).slice(0, 400));
                const named = header.exec(await body())?.[1];
                ctx.record('and-names-the-repository-folder', L.samePath(named, ctx.at('')), `${named} vs ${ctx.at('')}`);
                await tab('Browse');
                await options().filter({ hasText: 'demo-tool' }).first().click();
                await manager.getByLabel('Repository (tool manifest)').check();
                await pickVersion('1.0.0');
                await button('Install').click();
                ctx.record('install-for-the-repository-creates-the-manifest-in-that-folder', await k.until(async () => k.manifestFiles().length === 1, 120), JSON.stringify(k.manifestFiles()));
                ctx.record('with-the-version-picked-1-0-0', await k.until(async () => k.manifestVersion() === '1.0.0', 30), JSON.stringify(k.manifestTools()));
                ctx.record('the-header-names-the-new-manifest', await k.until(async () => L.samePath((await manager.locator('a').filter({ hasText: 'dotnet-tools.json' }).first().innerText({ timeout: 1000 }).catch(() => '')).trim(), k.manifestFiles()[0]), 30), (await body()).slice(0, 400));
                const ran = await k.dotnet('demo-tool');
                ctx.record('dotnet-demo-tool-runs-from-it', /demo-tool ran/.test(ran), ran);
                await tab('Updates');
                const row = options().filter({ hasText: 'demo-tool' }).first();
                ctx.record('updates-offers-the-repository-1-0-0-1-1-0', await k.until(async () => /v1\.0\.0 → v1\.1\.0/.test(await row.innerText({ timeout: 1000 }).catch(() => '')), 60), (await body()).slice(0, 600));
                await row.click();
                await button('Update').click();
                ctx.record('update-writes-1-1-0', await k.until(async () => k.manifestVersion() === '1.1.0', 120), JSON.stringify(k.manifestTools()));
            },
            expect: recorded(['without-a-manifest-the-header-says-so', 'and-names-the-repository-folder', 'install-for-the-repository-creates-the-manifest-in-that-folder',
                'with-the-version-picked-1-0-0', 'the-header-names-the-new-manifest', 'dotnet-demo-tool-runs-from-it', 'updates-offers-the-repository-1-0-0-1-1-0', 'update-writes-1-1-0']),
        },
        {
            id: '4.55', title: '.NET Tools, global: Install of 1.0.0, Updates lists only the global row, Update to 1.1.0, a downgrade to 1.0.0, Uninstall', budget: 420,
            tour: { do: 'On **Browse**: demo-tool, **Global (for me only)**, Version **1.0.0**, **Install**; **Updates**, the global row, **Update**; **Installed**, Version **1.0.0**, **Update**; **Uninstall**.', expect: '`dotnet tool list -g` follows each; the repository\'s stays 1.1.0; the global section ends empty.', doc: 'docs/dotnet-tools.md' },
            run: async ctx => {
                const k = kit(ctx);
                const { manager, body, options, tab, button, pickVersion } = await toolsTab(ctx);
                await tab('Browse');
                await options().filter({ hasText: 'demo-tool' }).first().click();
                await manager.getByLabel('Global (for me only)').check();
                await pickVersion('1.0.0');
                await button('Install').click();
                ctx.record('install-for-global-with-1-0-0-picked-installs-1-0-0', await k.until(async () => await k.globalVersion() === '1.0.0', 120), await k.dotnet('tool', 'list', '-g'));
                await tab('Updates');
                const rows = async () => (await options().allInnerTexts()).filter(text => /demo-tool/.test(text));
                ctx.record('updates-lists-only-the-global-one', await k.until(async () => { const r = await rows(); return r.length === 1 && /Global \(for me only\)/.test(r[0]) && /v1\.0\.0 → v1\.1\.0/.test(r[0]); }, 60), JSON.stringify(await rows()));
                await options().filter({ hasText: 'Global (for me only)' }).first().click();
                await button('Update').click();
                ctx.record('update-of-the-global-one-goes-to-1-1-0', await k.until(async () => await k.globalVersion() === '1.1.0', 120), await k.dotnet('tool', 'list', '-g'));
                ctx.record('the-repository-stays-1-1-0', k.manifestVersion() === '1.1.0', JSON.stringify(k.manifestTools()));
                await tab('Installed');
                await options().filter({ hasText: 'Global (for me only)' }).first().click();
                await pickVersion('1.0.0');
                await button('Update').click();
                ctx.record('a-downgrade-of-the-global-one-installs-1-0-0', await k.until(async () => await k.globalVersion() === '1.0.0', 120), await k.dotnet('tool', 'list', '-g'));
                await options().filter({ hasText: 'Global (for me only)' }).first().click();
                await button('Uninstall').click();
                ctx.record('uninstall-removes-it', await k.until(async () => !k.globalTool(), 120));
                ctx.record('the-global-section-is-empty', await k.until(async () => /Global tools \(for me only\) \(0\)/.test(await body()), 30), (await body()).slice(0, 600));
            },
            expect: recorded(['install-for-global-with-1-0-0-picked-installs-1-0-0', 'updates-lists-only-the-global-one', 'update-of-the-global-one-goes-to-1-1-0', 'the-repository-stays-1-1-0',
                'a-downgrade-of-the-global-one-installs-1-0-0', 'uninstall-removes-it', 'the-global-section-is-empty']),
        },
        {
            id: '4.56', title: '.NET Tools > Include prerelease: Updates offers 1.1.0 -> 1.2.0-beta.1 and the Version list has it only with it', budget: 180,
            tour: { do: 'On **Updates** tick **Include prerelease**, select demo-tool, open Version; untick it; on **Installed** open Version.', expect: 'Only with it: the update to 1.2.0-beta.1 and the prerelease in the list.', doc: 'docs/dotnet-tools.md' },
            run: async ctx => {
                const { win } = ctx;
                const k = kit(ctx);
                const { manager, body, options, tab } = await toolsTab(ctx);
                /** the visible Include prerelease checkbox (each tab has its toolbar) */
                const prerelease = () => manager.locator('label:visible').filter({ hasText: 'Include prerelease' }).first();
                /** the versions of the details' Version dropdown */
                const versionList = async () => {
                    await manager.getByLabel('Version', { exact: true }).click();
                    await k.until(async () => await manager.locator('li[role="option"][data-value]').count() > 0, 3);
                    const values = await manager.locator('li[role="option"][data-value]').evaluateAll(items => items.map(item => item.getAttribute('data-value')));
                    await win.keyboard.press('Escape');
                    await k.until(async () => await manager.locator('li[role="option"][data-value]').count() === 0, 3);
                    return values;
                };
                await tab('Updates');
                ctx.record('without-include-prerelease-the-repository-1-1-0-has-no-update', await k.until(async () => /All \.NET tools are up to date/.test(await body()), 30), (await body()).slice(0, 600));
                await prerelease().click();
                const row = options().filter({ hasText: 'demo-tool' }).first();
                ctx.record('with-it-updates-offers-1-1-0-1-2-0-beta-1', await k.until(async () => /v1\.1\.0 → v1\.2\.0-beta\.1/.test(await row.innerText({ timeout: 1000 }).catch(() => '')), 30), (await body()).slice(0, 600));
                await row.click();
                const withPre = await versionList();
                ctx.record('and-the-version-list-has-the-prerelease', withPre.includes('1.2.0-beta.1') && withPre.includes('1.1.0'), JSON.stringify(withPre));
                await prerelease().click();
                ctx.record('turned-off-again-updates-is-empty', await k.until(async () => /All \.NET tools are up to date/.test(await body()), 30), (await body()).slice(0, 600));
                await tab('Installed');
                await options().filter({ hasText: 'Repository (tool manifest)' }).first().click();
                const without = await versionList();
                ctx.record('without-it-the-version-list-has-no-prerelease', without.includes('1.1.0') && !without.some(v => /-/.test(v)), JSON.stringify(without));
            },
            expect: recorded(['without-include-prerelease-the-repository-1-1-0-has-no-update', 'with-it-updates-offers-1-1-0-1-2-0-beta-1', 'and-the-version-list-has-the-prerelease',
                'turned-off-again-updates-is-empty', 'without-it-the-version-list-has-no-prerelease']),
        },
        {
            id: '4.57', title: '.NET Tools: a failed install (the feed refuses the download) names the tool; Show Output opens the .NET Tools output with dotnet\'s message', budget: 240,
            tour: { do: 'Search **demo-other**, **Global (for me only)**, **Install** (the feed refuses its download); **Show Output**.', expect: '"Installing demo-other failed."; nothing installed; the .NET Tools output names demo-other.', doc: 'docs/dotnet-tools.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const k = kit(ctx);
                const { manager, body, options, tab, button } = await toolsTab(ctx);
                await L.clearToasts(win);
                await tab('Browse');
                await manager.getByPlaceholder('Search for .NET tools...').fill('demo-other');
                await manager.getByPlaceholder('Search for .NET tools...').press('Enter');
                const row = options().filter({ hasText: 'demo-other' }).first();
                ctx.record('browse-finds-demo-other', await k.until(async () => await row.count() > 0, 30), (await body()).slice(0, 600));
                await row.click();
                await manager.getByLabel('Global (for me only)').check();
                // the feed refuses the package's download (the index still lists it; a file taken away would leave dotnet's HTTP cache without the version)
                ctx.state.tools.failing = 'demo-other';
                try {
                    await button('Install').click();
                    const failed = await L.waitForToast(win, /Installing demo-other failed\./, 120);
                    ctx.record('the-error-says-installing-demo-other-failed', !!failed, await k.toastText());
                    ctx.record('nothing-is-installed', !/demo-other/.test(await k.dotnet('tool', 'list', '-g')));
                    await failed?.getByRole('button', { name: 'Show Output' }).click();
                    const output = async () => (await win.locator('.part.panel .view-lines').allInnerTexts().catch(() => [])).join('\n').replace(/\u00a0/g, ' ');
                    ctx.record('show-output-opens-the-net-tools-output-with-dotnet-message', await k.until(async () => /demo-other/i.test(await output()), 20), (await output()).slice(-1200));
                    ctx.record('the-output-is-the-net-tools-one', await k.until(async () => /\.NET Tools/.test(await win.locator('.part.panel').innerText({ timeout: 1000 }).catch(() => '')), 10), (await win.locator('.part.panel').innerText().catch(() => '')).slice(0, 400));
                } finally {
                    ctx.state.tools.failing = undefined;
                    await L.clearToasts(win);
                }
            },
            expect: recorded(['browse-finds-demo-other', 'the-error-says-installing-demo-other-failed', 'nothing-is-installed', 'show-output-opens-the-net-tools-output-with-dotnet-message', 'the-output-is-the-net-tools-one']),
        },
        {
            id: '4.58', title: '.NET Tools: the header\'s manifest link opens dotnet-tools.json; Browse\'s Package source lists All and the feed', budget: 180,
            tour: { do: 'Click the manifest link in the header; back on the tab, open **Package source** on **Browse**, pick **local**.', expect: 'dotnet-tools.json opens in an editor; All and local are listed; with local the tools are listed.', doc: 'docs/dotnet-tools.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const k = kit(ctx);
                let { manager } = await toolsTab(ctx);
                await manager.locator('a').filter({ hasText: 'dotnet-tools.json' }).first().click();
                ctx.record('the-manifest-link-opens-dotnet-tools-json-in-an-editor', await k.until(async () => await win.locator('.tabs-container .tab').filter({ hasText: 'dotnet-tools.json' }).count() > 0, 15),
                    JSON.stringify(await win.locator('.tabs-container .tab').allInnerTexts()));
                await win.locator('.tabs-container .tab').filter({ hasText: '.NET Tools' }).first().click();
                manager = await L.findFrame(win, /Browse\s+Installed\s+Updates/, 15) ?? manager;
                const options = () => manager.locator('[role="option"]');
                await manager.getByRole('tab', { name: 'Browse', exact: true }).click();
                await manager.getByPlaceholder('Search for .NET tools...').fill('');
                await manager.getByLabel('Package source', { exact: true }).click();
                const sources = (await manager.locator('li[role="option"]').allInnerTexts()).map(v => v.trim());
                ctx.record('browse-package-source-lists-all-and-the-feed-local', sources.includes('All') && sources.includes('local'), JSON.stringify(sources));
                await manager.locator('li[role="option"]').filter({ hasText: /^local$/ }).first().click();
                ctx.record('with-local-chosen-the-feed-is-asked-and-the-tools-listed', await k.until(async () => await options().filter({ hasText: 'demo-tool' }).count() > 0, 30), (await manager.locator('body').innerText()).slice(0, 600));
                await manager.getByRole('tab', { name: 'Installed', exact: true }).click();
            },
            expect: recorded(['the-manifest-link-opens-dotnet-tools-json-in-an-editor', 'browse-package-source-lists-all-and-the-feed-local', 'with-local-chosen-the-feed-is-asked-and-the-tools-listed']),
        },
        {
            id: '4.59', title: '.NET Tools: a tool added to the manifest by hand shows in the header with Restore Tools, which restores it', budget: 240,
            tour: { do: 'Add demo-other 1.0.0 to dotnet-tools.json; click the header\'s **Restore Tools**.', expect: 'The header names demo-other as not restored, Installed marks it; afterwards `dotnet demo-other` runs and the header no longer names it.', doc: 'docs/dotnet-tools.md' },
            run: async ctx => {
                const k = kit(ctx);
                const { body, options, button } = await toolsTab(ctx);
                const file = k.manifestFiles()[0];
                const json = JSON.parse(readFileSync(file, 'utf8'));
                json.tools['demo-other'] = { version: '1.0.0', commands: ['demo-other'], rollForward: false };
                writeFileSync(file, JSON.stringify(json, null, 2));
                ctx.record('the-header-names-the-tool-that-is-not-restored', await k.until(async () => /Not restored on this machine: demo-other/.test(await body()), 30), (await body()).slice(0, 400));
                ctx.record('installed-marks-it-not-restored', await k.until(async () => /Repository \(tool manifest\), not restored/.test(await options().filter({ hasText: 'demo-other' }).first().innerText({ timeout: 1000 }).catch(() => '')), 10));
                await button('Restore Tools').click();
                ctx.record('restore-tools-in-the-header-restores-it', await k.until(async () => /demo-other ran/.test(await k.dotnet('demo-other')), 120), await k.dotnet('demo-other'));
                ctx.record('and-the-header-no-longer-names-it', await k.until(async () => !/Not restored on this machine/.test(await body()), 30), (await body()).slice(0, 400));
            },
            expect: recorded(['the-header-names-the-tool-that-is-not-restored', 'installed-marks-it-not-restored', 'restore-tools-in-the-header-restores-it', 'and-the-header-no-longer-names-it']),
        },
        {
            id: '4.60', title: '.NET: Manage .NET Tools... and .NET: Restore Tools in the palette; without a manifest Restore Tools says there is none', budget: 240,
            tour: { do: 'Close the editors; run **.NET: Manage .NET Tools...**, **.NET: Restore Tools**; delete the manifest, **.NET: Restore Tools** again.', expect: 'The tab opens; "The .NET tools are restored."; then "There is no tool manifest (dotnet-tools.json) for this solution."', doc: 'docs/dotnet-tools.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const k = kit(ctx);
                await fresh(ctx);
                await L.runCommand(win, '.NET: Manage .NET Tools...');
                ctx.record('palette-manage-net-tools-opens-the-tab', !!await L.findFrame(win, /Tool manifest:[\s\S]*Browse\s+Installed\s+Updates/, 30));
                await L.clearToasts(win);
                await L.runCommand(win, '.NET: Restore Tools');
                ctx.record('palette-restore-tools-says-the-tools-are-restored', !!await L.waitForToast(win, /The \.NET tools are restored\./, 120), await k.toastText());
                await L.clearToasts(win);
                for (const file of k.manifestFiles()) rmSync(file);
                await L.runCommand(win, '.NET: Restore Tools');
                ctx.record('palette-restore-tools-says-there-is-no-tool-manifest', !!await L.waitForToast(win, /There is no tool manifest \(dotnet-tools\.json\) for this solution\./, 30), await k.toastText());
                await L.clearToasts(win);
            },
            expect: recorded(['palette-manage-net-tools-opens-the-tab', 'palette-restore-tools-says-the-tools-are-restored', 'palette-restore-tools-says-there-is-no-tool-manifest']),
        },
        {
            id: '4.61', title: 'Clean-up: the sample\'s tool manifest (dotnet-ef restored), no NuGet.Config, no global tools, the feed stopped', budget: 420, cleanup: '4.45',
            tour: { do: '(the sample as it was: its dotnet-tools.json, no NuGet.Config, `dotnet tool restore`)', expect: 'dotnet-ef is restored.' },
            run: async ctx => {
                const k = kit(ctx);
                await fresh(ctx);
                await removeWhenFree(ctx, ctx.at('dotnet-tools.json'));
                await writeWhenFree(ctx, MANIFEST, sampleText(ctx, MANIFEST));
                await removeWhenFree(ctx, ctx.at('NuGet.Config'));
                for (const id of ['demo-tool', 'demo-other']) if (existsSync(join(k.home, '.dotnet', 'tools', process.platform === 'win32' ? `${id}.exe` : id))) await k.dotnet('tool', 'uninstall', '-g', id);
                ctx.state.tools?.feed?.close();
                await removeWhenFree(ctx, ctx.at('..', 'p4-tools'));
                await forgetOwnPackages(ctx);
                ctx.state.toolRestore = await runIn(ctx, 'dotnet', ['tool', 'restore'], { seconds: 300 });
            },
            expect: [{
                id: '4.61/sample-again',
                check: async ctx => ({
                    ok: readFileSync(ctx.at(MANIFEST), 'utf8') === sampleText(ctx, MANIFEST) && !existsSync(ctx.at('NuGet.Config')) && ctx.state.toolRestore?.code === 0 && /dotnet-ef/.test(ctx.state.toolRestore.out),
                    detail: ctx.state.toolRestore?.out?.slice(-600),
                }),
            }],
        },
    ],
};
