// Side tour S-offline (P5 of the chain migration): the window's network off (`launch.offline`: every host name but localhost resolves to
// nothing; the extension host and dotnet are not cut off) and company networks whose feeds hang, answer slowly, answer errors or refuse.
// - check-tree-icons.mjs (S-offline.1-S-offline.7) on Contoso with a gRPC reference: the file icon theme's icons and VS Code's codicons
//   are drawn without the internet (VS Code's main process records every request of the window: none of a webview leaves the machine,
//   none at all goes to api.iconify.design), and the codicons keep a contrast of 3:1 in Default Light Modern and Default High Contrast;
// - check-offline-feeds.mjs (S-offline.8-S-offline.14): the sample replaced by Offline.slnx (App with Feed.Lib 1.0.0), as the check did,
//   and a local feed with a fault. Each part of the check started VS Code on a feed of its own: here each step starts a new feed (a new
//   address, so nothing the extension cached for the one before applies) and reloads the window. Its part nonet (no network at all:
//   VS Code inside `unshare -rn`) needs a start of VS Code in a network namespace, which the chain's runner has no launch option for: it
//   stays in check-offline-feeds.mjs.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fresh, recorded, runIn, tfm } from '../steps-lib.mjs';
import { cpmLib, packer, removeWhenFree, runWith, writeWhenFree } from '../helpers/p5.mjs';

// ---- check-tree-icons.mjs ----
/** The workspace's settings (an empty object when the file is not there) */
const workspaceSettings = ctx => existsSync(ctx.at('.vscode', 'settings.json')) ? JSON.parse(readFileSync(ctx.at('.vscode', 'settings.json'), 'utf8') || '{}') : {};
const userSettingsPath = ctx => join(ctx.ws.work, 'profile', 'User', 'settings.json');
const setUser = (ctx, values) => writeFileSync(userSettingsPath(ctx), JSON.stringify({ ...JSON.parse(readFileSync(userSettingsPath(ctx), 'utf8')), ...values }, null, 2));
const requests = ctx => ctx.app.evaluate(() => globalThis.__shinobiRequests ?? []);

/** The icons of the tree's rows: node type, name, the icon element's kind and look */
const icons = tree => tree.locator('.tree-node').evaluateAll(rows => {
    // what is behind the icons: the page's background (the side bar's colour), else the side bar's colour itself
    const body = getComputedStyle(document.body).backgroundColor;
    const sideBar = body && !/rgba\(0, 0, 0, 0\)|transparent/.test(body) ? body : getComputedStyle(document.documentElement).getPropertyValue('--vscode-sideBar-background').trim();
    return rows.map(row => {
        let type = '';
        try { type = JSON.parse(row.getAttribute('data-vscode-context') ?? '{}').nodeType ?? ''; } catch { /* a temporary row */ }
        const holder = row.querySelector('.node-icon');
        const element = holder?.firstElementChild;
        const glyph = element?.classList.contains('codicon') ? getComputedStyle(element, '::before') : undefined;
        const box = element?.getBoundingClientRect();
        const chevron = row.querySelector('.expand-icon');
        const chevronGlyph = chevron ? getComputedStyle(chevron, '::before') : undefined;
        return {
            type, name: row.textContent.trim(),
            kind: !element ? 'none' : element.tagName === 'IMG' ? 'img' : element.classList.contains('theme-glyph') ? 'theme-glyph' : element.classList.contains('codicon') ? 'codicon' : element.tagName,
            cls: element?.className ?? '',
            src: element?.tagName === 'IMG' ? element.getAttribute('src') ?? '' : '',
            loaded: element?.tagName === 'IMG' ? element.complete && element.naturalWidth > 0 : undefined,
            font: element?.classList.contains('theme-glyph') ? getComputedStyle(element).fontFamily : glyph?.fontFamily ?? '',
            glyph: glyph?.content ?? (element?.classList.contains('theme-glyph') ? element.textContent : ''),
            color: element ? getComputedStyle(element).color : '',
            width: box?.width ?? 0, height: box?.height ?? 0,
            chevron: chevron ? { cls: chevron.className, glyph: chevronGlyph?.content ?? '', font: chevronGlyph?.fontFamily ?? '', width: chevron.getBoundingClientRect().width } : undefined,
            sideBar,
        };
    });
});

/** The Solution Explorer's frame after it was loaded again: the new frame (not the detached one) once it shows rows */
async function reloadedTree(ctx) {
    const { win } = ctx;
    let found;
    await ctx.waitFor(async () => {
        for (const frame of win.frames()) {
            if (frame.isDetached() || !frame.url().includes('fake.html')) continue;
            if (await frame.locator('[data-vscode-context]').count().catch(() => 0) > 0) { found = frame; return true; }
        }
        return false;
    }, 30, 500);
    if (!found) throw new Error('the Solution Explorer did not show rows after the reload');
    await found.addStyleTag({ content: '.diagnostics-hint { pointer-events: none !important; }' }).catch(() => {});
    return found;
}

/** WCAG contrast of two CSS colours (rgb(), rgba() or #rrggbb) */
function contrast(a, b) {
    const parse = value => {
        const hex = /^#([0-9a-f]{6})/i.exec(value);
        if (hex) return [0, 2, 4].map(i => parseInt(hex[1].slice(i, i + 2), 16));
        return (/rgba?\(([^)]+)\)/.exec(value)?.[1] ?? '0,0,0').split(',').slice(0, 3).map(Number);
    };
    const luminance = rgb => {
        const [r, g, b] = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const [x, y] = [luminance(parse(a)), luminance(parse(b))].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
}

/** The rows the built-in codicons stand for (no file icon theme covers them) */
const BUILT_IN = [
    ['the solution', r => r.type === 'solution'],
    ['projects', r => r.type === 'project'],
    ['Dependencies', r => r.type === 'dependencies'],
    ['the Dependencies categories', r => r.type === 'dependencyCategory'],
    ['Properties', r => r.name === 'Properties'],
    ['Connected Services', r => r.name === 'Connected Services'],
    ['analyzers', r => r.type === 'analyzer' || r.type === 'sourceGenerator'],
    ['gRPC references', r => r.type === 'grpcReference'],
];

/** Every built-in kind of row is there and shows a codicon with a glyph of the codicon font and a size (one slug for every kind and theme) */
function checkBuiltIn(ctx, rows, label, except = []) {
    for (const [name, matches] of BUILT_IN.filter(([kind]) => !except.includes(kind))) {
        const found = rows.filter(matches);
        const bad = found.filter(r => r.kind !== 'codicon' || !/codicon-/.test(r.cls) || !/codicon/.test(r.font) || ['', 'none', 'normal', '""'].includes(r.glyph) || r.width <= 0 || r.height <= 0);
        ctx.record('show-a-codicon-rows', found.length > 0 && bad.length === 0, `${label}: ${name} (${found.length} rows): ${JSON.stringify(bad.length ? bad.slice(0, 3) : found.slice(0, 1))}`);
    }
}

/** A theme of the window: the workbench turns to it, every built-in row keeps its codicon, every codicon a contrast of 3:1 */
const themeStep = (id, theme, kind, last) => ({
    id, title: `${theme}: the built-in rows keep their codicons, each with a contrast of at least 3:1 to the side bar`, budget: 120,
    tour: { do: `Set \`workbench.colorTheme\` to **${theme}**.`, expect: 'The solution, projects, Dependencies and its categories, Properties, Connected Services, analyzers and gRPC references keep their icons, visible against the side bar.', doc: 'docs/solution-explorer.md' },
    run: async ctx => {
        const { win } = ctx;
        setUser(ctx, { 'workbench.colorTheme': theme });
        const workbench = win.locator('.monaco-workbench');
        await ctx.waitFor(async () => kind.test(await workbench.getAttribute('class', { timeout: 1000 }).catch(() => '') ?? ''), 10, 250);
        ctx.record('the-window-turned-to', kind.test(await workbench.getAttribute('class') ?? ''), `${theme}: ${await workbench.getAttribute('class')}`);
        await win.waitForTimeout(1500); // deliberate: the webview takes the new theme's colours after the workbench (as the check)
        const tree = await reloadedTree(ctx);
        const rows = await icons(tree);
        checkBuiltIn(ctx, rows, theme);
        const codicons = rows.filter(r => r.kind === 'codicon');
        const faint = codicons.map(r => ({ type: r.type, name: r.name, color: r.color, sideBar: r.sideBar, contrast: Number(contrast(r.color, r.sideBar).toFixed(2)) })).filter(r => r.contrast < 3);
        ctx.record('every-codicon-has-a-contrast-of', codicons.length > 10 && faint.length === 0,
            `${theme} (${codicons.length} rows): ${JSON.stringify([...new Map(faint.map(r => [`${r.type} ${r.color}`, r])).values()])}`);
        // the chain's theme again after the last one
        if (last) setUser(ctx, { 'workbench.colorTheme': ctx.state.theme });
    },
    expect: recorded(['the-window-turned-to', 'show-a-codicon-rows', 'every-codicon-has-a-contrast-of']),
});

const TREE_ICONS = [
    {
        id: 'S-offline.1', title: 'Contoso with a gRPC reference in Shop.Web, restored (dotnet has the network, the window not); every request of the window recorded from here on', budget: 600,
        tour: { do: 'Add `<Protobuf Include="Protos/greet.proto" GrpcServices="Client" />` and the proto file to Shop.Web; `dotnet restore Contoso.slnx`.', expect: 'The solution restores.', doc: 'docs/solution-explorer.md' },
        run: async ctx => {
            const { win } = ctx;
            const web = 'src/Shop.Web/Shop.Web.csproj';
            await writeWhenFree(ctx, web, readFileSync(ctx.at(web), 'utf8').replace('</Project>', '  <ItemGroup>\n    <Protobuf Include="Protos/greet.proto" GrpcServices="Client" />\n  </ItemGroup>\n</Project>'));
            await writeWhenFree(ctx, 'src/Shop.Web/Protos/greet.proto', 'syntax = "proto3";\npackage greet;\nservice Greeter { rpc SayHello (HelloRequest) returns (HelloReply); }\nmessage HelloRequest { string name = 1; }\nmessage HelloReply { string message = 1; }\n');
            const settings = workspaceSettings(ctx);
            await writeWhenFree(ctx, '.vscode/settings.json', JSON.stringify({ ...settings, 'shinobi.solutionExplorer.fileNesting': 'off' }, null, 2));
            ctx.state.theme = JSON.parse(readFileSync(userSettingsPath(ctx), 'utf8'))['workbench.colorTheme'] ?? 'Default Dark Modern';
            ctx.state.restored = await runIn(ctx, 'dotnet', ['restore', 'Contoso.slnx', '-v', 'q', '-nologo'], { seconds: 600 });
            // Every request of the window's pages and frames, recorded in the main process (VS Code itself uses onBeforeRequest and
            // onHeadersReceived; onCompleted and onErrorOccurred are free)
            await ctx.app.evaluate(({ session }) => {
                globalThis.__shinobiRequests = [];
                const record = details => globalThis.__shinobiRequests.push({ url: details.url, referrer: details.referrer ?? '', frame: (() => { try { return details.frame?.url ?? ''; } catch { return ''; } })(), error: details.error ?? '' });
                session.defaultSession.webRequest.onCompleted(record);
                session.defaultSession.webRequest.onErrorOccurred(record);
            });
            await ctx.L.settle(win, await ctx.tree());
        },
        expect: [{ id: 'S-offline.1/restored', check: async ctx => ({ ok: ctx.state.restored?.code === 0, detail: ctx.state.restored?.out?.slice(-600) }) }],
    },
    {
        id: 'S-offline.2', title: 'The Solution Explorer loaded again while recorded: the codicon font is loaded, the chevrons show', budget: 180,
        tour: { do: 'Switch to the **Explorer** and back to the **Solution Explorer**; expand Shop.Core\'s Analyzers, Packages, Orders and Shop.Web\'s Connected Services, Properties, Pages.', expect: 'The codicon font is loaded; every row that opens shows its chevron.', doc: 'docs/solution-explorer.md' },
        run: async ctx => {
            const { win, L } = ctx;
            await fresh(ctx);
            // The webview loaded before the recording started: another view in the side bar disposes it, back to the Solution Explorer
            // loads it again, recorded
            await win.locator('.activitybar [role=tab]:has(a[aria-label^="Explorer"])').first().click();
            await win.waitForTimeout(1500); // deliberate: the Solution Explorer's webview is disposed after the switch (as the check)
            await win.locator('.activitybar [role=tab]:has(a[aria-label="Solution Explorer"])').click();
            const tree = await reloadedTree(ctx);
            for (const path of [['Contoso', 'src', 'Shop.Core', 'Dependencies', 'Analyzers'], ['Contoso', 'src', 'Shop.Core', 'Dependencies', 'Packages'], ['Contoso', 'src', 'Shop.Core', 'Orders'],
                ['Contoso', 'src', 'Shop.Web', 'Connected Services'], ['Contoso', 'src', 'Shop.Web', 'Properties'], ['Contoso', 'src', 'Shop.Web', 'Pages']]) {
                await L.expandPath(win, tree, path);
            }
            const fonts = await tree.evaluate(async () => { await document.fonts.ready; return [...document.fonts].map(face => `${face.family}:${face.status}`); });
            ctx.record('the-codicon-font-is-loaded-in', fonts.some(face => /codicon.*:loaded/.test(face)), JSON.stringify(fonts));
            const rows = await icons(tree);
            const chevrons = rows.filter(r => r.chevron);
            const badChevrons = chevrons.filter(r => !/codicon-chevron-right/.test(r.chevron.cls) || !/codicon/.test(r.chevron.font) || ['', 'none', 'normal'].includes(r.chevron.glyph) || r.chevron.width <= 0);
            ctx.record('the-chevrons-show-rows-that-open', chevrons.length > 10 && badChevrons.length === 0, `${chevrons.length} rows: ${JSON.stringify(badChevrons.slice(0, 3))}`);
        },
        expect: recorded(['the-codicon-font-is-loaded-in', 'the-chevrons-show-rows-that-open']),
    },
    {
        id: 'S-offline.3', title: 'Seti: files show the theme\'s glyphs (its font loaded), the rows no theme covers VS Code\'s codicons', budget: 120,
        tour: { do: '(`workbench.iconTheme`: Seti)', expect: '.cs, .json and .cshtml files show Seti\'s glyphs; the solution, projects, Dependencies and the rest show codicons.', doc: 'docs/solution-explorer.md' },
        run: async ctx => {
            const tree = await reloadedTree(ctx);
            const rows = await icons(tree);
            const files = rows.filter(r => r.type === 'file' && /\.(cs|json|cshtml)$/.test(r.name));
            const fonts = await tree.evaluate(() => [...document.fonts].map(face => `${face.family}:${face.status}`));
            ctx.record('the-theme-s-font-seti-is', fonts.some(face => /theme-icon-.*:loaded/.test(face)), JSON.stringify(fonts));
            const notTheme = files.filter(r => r.kind !== 'theme-glyph' || !/theme-icon-/.test(r.font) || !r.glyph || r.width <= 0);
            ctx.record('files-cs-json-cshtml-show-seti', files.length > 5 && notTheme.length === 0, `${files.length} rows: ${JSON.stringify(notTheme.slice(0, 3))}`);
            checkBuiltIn(ctx, rows, 'Seti');
        },
        expect: recorded(['the-theme-s-font-seti-is', 'files-cs-json-cshtml-show-seti', 'show-a-codicon-rows']),
    },
    {
        id: 'S-offline.4', title: 'Minimal (Visual Studio Code): files and folders show its pictures, from VS Code and not the internet; Properties is a folder there', budget: 180,
        tour: { do: 'Set `workbench.iconTheme` to **Minimal (Visual Studio Code)**.', expect: 'Folders and files show Minimal\'s pictures; the built-in rows keep their codicons.', doc: 'docs/solution-explorer.md' },
        run: async ctx => {
            setUser(ctx, { 'workbench.iconTheme': 'vs-minimal' });
            let tree;
            const minimal = async () => (await icons(tree = await reloadedTree(ctx))).filter(r => r.type === 'folder' && r.name !== 'Properties' && r.name !== 'Connected Services');
            await ctx.waitFor(async () => (await minimal()).some(r => r.kind === 'img'), 10, 250);
            await ctx.win.waitForTimeout(1000); // deliberate: the pictures of the other rows load after the first (as the check)
            tree = await reloadedTree(ctx);
            const rows = await icons(tree);
            const folders = rows.filter(r => r.type === 'folder' && !['Properties', 'Connected Services', 'wwwroot'].includes(r.name));
            const files = rows.filter(r => r.type === 'file');
            const pictures = list => list.filter(r => r.kind !== 'img' || !r.loaded);
            ctx.record('folders-show-minimal-s-folder-picture', folders.length > 3 && pictures(folders).length === 0, `${folders.length} rows: ${JSON.stringify(pictures(folders).slice(0, 3))}`);
            ctx.record('files-show-minimal-s-file-picture', files.length > 5 && pictures(files).length === 0, `${files.length} rows: ${JSON.stringify(pictures(files).slice(0, 3))}`);
            // file+.vscode-resource.vscode-cdn.net is VS Code's address for local files in a webview (its service worker serves them)
            const remote = [...folders, ...files].filter(r => /^https?:/i.test(r.src) && !/^https?:\/\/(localhost|127\.0\.0\.1|file%2B\.vscode-resource\.vscode-cdn\.net)[:/]/i.test(r.src));
            ctx.record('the-pictures-come-from-vs-code', remote.length === 0, JSON.stringify(remote.slice(0, 2)));
            // Properties is a folder: a theme with folder icons (Minimal) draws it as one; Seti has none, so it keeps its wrench
            checkBuiltIn(ctx, rows, 'Minimal', ['Properties']);
            setUser(ctx, { 'workbench.iconTheme': 'vs-seti' });
        },
        expect: recorded(['folders-show-minimal-s-folder-picture', 'files-show-minimal-s-file-picture', 'the-pictures-come-from-vs-code', 'show-a-codicon-rows']),
    },
    themeStep('S-offline.5', 'Default Light Modern', /(^|\s)vs(\s|$)/, false),
    themeStep('S-offline.6', 'Default High Contrast', /\bhc-black\b/, true),
    {
        id: 'S-offline.7', title: 'Nothing from the internet: the recording saw the Solution Explorer\'s webview load, no request of a webview left the machine, none went to api.iconify.design', budget: 60,
        tour: { do: '(the window\'s requests since S-offline.1, recorded by VS Code\'s main process)', expect: 'No request of a webview goes to the internet; none to api.iconify.design.', doc: 'docs/solution-explorer.md' },
        run: async ctx => {
            const all = await requests(ctx);
            const internet = all.filter(r => /^https?:/i.test(r.url) && !/^https?:\/\/(localhost|127\.0\.0\.1|file%2B\.vscode-resource\.vscode-cdn\.net)[:/]/i.test(r.url));
            const fromWebviews = internet.filter(r => /^vscode-webview:/.test(r.referrer) || /^vscode-webview:/.test(r.frame));
            ctx.note(`requests recorded: ${all.length}, of them to the internet: ${internet.length}`);
            ctx.record('the-recording-saw-the-solution-explorer', all.some(r => /^vscode-webview:/.test(r.url) || /^vscode-webview:/.test(r.frame)), JSON.stringify(all.slice(0, 5)));
            ctx.record('no-request-of-a-webview-goes', fromWebviews.length === 0, JSON.stringify(fromWebviews.slice(0, 5)));
            ctx.record('no-request-to-api-iconify-design', !all.some(r => /api\.iconify\.design/i.test(r.url)), JSON.stringify(all.filter(r => /iconify/.test(r.url))));
        },
        expect: recorded(['the-recording-saw-the-solution-explorer', 'no-request-of-a-webview-goes', 'no-request-to-api-iconify-design']),
    },
];

// ---- check-offline-feeds.mjs ----
const feedConfig = sources => `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n${sources}  </packageSources>\n</configuration>\n`;
const add = (name, url) => `    <add key="${name}" value="${url}"${url.startsWith('http:') ? ' allowInsecureConnections="true"' : ''} />\n`;
const workDir = ctx => ctx.at('..', 's-offline');
const feedDir = ctx => join(workDir(ctx), 'feed');
const CSPROJ = 'App/App.csproj';
const banner = manager => manager.locator('[data-testid="source-problems"]');
const bannerText = async manager => (await banner(manager).innerText({ timeout: 1000 }).catch(() => '')).replace(/\s+/g, ' ');
const initializing = manager => manager.locator('input[placeholder="Initializing..."]');

/** Waits until the manager has its lists (no "Initializing..."); the seconds it took, or -1 */
async function initialized(ctx, manager, seconds) {
    const started = Date.now();
    return await ctx.waitFor(async () => await initializing(manager).count() === 0, seconds) ? (Date.now() - started) / 1000 : -1;
}

/** Types a search on Browse and waits for its answer (results, no results or the failure); the seconds it took, or -1 */
async function searchFor(ctx, manager, query, seconds = 60) {
    const { openTab, text } = await cpmLib();
    await openTab(ctx.win, manager, 'Browse');
    const box = manager.getByPlaceholder('Search for packages...');
    await box.fill(query);
    await box.press('Enter');
    const started = Date.now();
    await ctx.waitFor(async () => /Searching for packages/.test(await text(manager)), 3, 200);
    return await ctx.waitFor(async () => !/Searching for packages/.test(await text(manager)), seconds) ? (Date.now() - started) / 1000 : -1;
}

/** The tree answers: App expands to its files */
async function treeUsable(ctx, tree) {
    await ctx.L.expandPath(ctx.win, tree, ['Offline', 'App']);
    return (await ctx.L.rows(tree)).some(row => /Class1\.cs/.test(row.name));
}

/**
 * The start of an offline-feeds step, as the check's setup and launch: a new feed on the feed folder (a new address), nuget.config naming
 * it as Company (or `sources(feed)`), restored when asked (before the fault), `obj` gone when not; then the fault, and the window reloaded
 * (the extension host starts again, as VS Code did for each part). Returns { feed, tree, manager-less helpers }.
 */
async function startPart(ctx, { restore = true, fault = null, sources } = {}) {
    const { win, L } = ctx;
    await fresh(ctx);
    for (const old of ctx.state.feeds ?? []) old.close();
    const feed = await L.startFeed(feedDir(ctx));
    ctx.state.feeds = [feed];
    await writeWhenFree(ctx, 'nuget.config', feedConfig(add('Company', feed.url)));
    if (restore) {
        const restored = await runWith(ctx, 'dotnet', ['restore', 'Offline.slnx', '--disable-build-servers'], { seconds: 300 });
        if (!/Restored|up-to-date/i.test(restored.out)) ctx.note(`restore said: ${restored.out.slice(-600)}`);
    } else {
        await removeWhenFree(ctx, ctx.at('App', 'obj'));
    }
    if (sources) await writeWhenFree(ctx, 'nuget.config', feedConfig(await sources(feed)));
    if (fault) feed.setFault(fault);
    await L.runCommand(win, 'Developer: Reload Window');
    await ctx.waitFor(async () => await win.locator('.monaco-workbench').count() > 0, 60);
    const tree = await ctx.tree();
    await L.settle(win, tree);
    return { feed, tree, lib: await cpmLib() };
}

const OFFLINE_FEEDS = [
    {
        id: 'S-offline.8', title: 'The sample replaced by Offline.slnx (App with Feed.Lib 1.0.0); Feed.Lib 1.0.0/2.0.0 and Feed.Other 1.0.0 packed for the company feed', budget: 300,
        tour: { do: 'Replace the folder\'s content with Offline.slnx and App (Feed.Lib 1.0.0); pack Feed.Lib 1.0.0, 2.0.0 and Feed.Other 1.0.0.', expect: 'The packages are ready for the feeds of the next steps.', doc: 'docs/nuget.md' },
        run: async ctx => {
            await fresh(ctx);
            // everything but .vscode (and the runner's .git) goes, and the sample's launch.json and tasks.json
            for (const entry of readdirSync(ctx.at(''))) if (!['.vscode', '.git'].includes(entry)) await removeWhenFree(ctx, ctx.at(entry));
            for (const file of ['launch.json', 'tasks.json']) if (existsSync(ctx.at('.vscode', file))) await removeWhenFree(ctx, ctx.at('.vscode', file));
            const settings = workspaceSettings(ctx);
            await writeWhenFree(ctx, '.vscode/settings.json', JSON.stringify({ ...settings, 'shinobi.nuget.offerV3Migration': false }, null, 2));
            await writeWhenFree(ctx, 'Offline.slnx', '<Solution>\n  <Project Path="App/App.csproj" />\n</Solution>\n');
            await writeWhenFree(ctx, CSPROJ, `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm()}</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include="Feed.Lib" Version="1.0.0" />\n  </ItemGroup>\n</Project>\n`);
            await writeWhenFree(ctx, 'App/Class1.cs', 'namespace App; public class Class1 {}\n');
            await writeWhenFree(ctx, 'nuget.config', feedConfig(''));
            // a library of the apps' framework (nothing to download), packed under each id and version
            mkdirSync(workDir(ctx), { recursive: true });
            const { built, pack } = await packer(ctx, workDir(ctx), feedDir(ctx), { framework: tfm() });
            const packed = [];
            for (const [id, version] of [['Feed.Lib', '1.0.0'], ['Feed.Lib', '2.0.0'], ['Feed.Other', '1.0.0']]) packed.push((await pack(id, version)).code);
            ctx.state.packed = `build ${built.code}, pack ${packed.join(' ')}`;
        },
        expect: [{ id: 'S-offline.8/packed', check: async ctx => ({ ok: /^build 0, pack 0 0 0$/.test(ctx.state.packed ?? '') && existsSync(ctx.at('Offline.slnx')) && !existsSync(ctx.at('Contoso.slnx')), detail: ctx.state.packed }) }],
    },
    {
        id: 'S-offline.9', title: 'hang: the only feed never answers, the solution not restored: the tree and Installed at once (#199); one timeout, then the feed is named; Browse fails at once; Refresh brings everything back once the feed answers', budget: 480,
        tour: {
            do: 'Name a feed that accepts and never answers; open the solution (not restored) and its NuGet manager: **Installed**, **Updates**; wait; **Browse** "Feed"; let the feed answer, **Refresh** in the banner.',
            expect: 'Installed lists Feed.Lib with "Loading details...", Updates says "Checking 1 package source..."; after the timeout "Company did not answer within 30 s"; Browse fails at once with those words; after Refresh the lists and the search work.',
            doc: 'docs/nuget.md',
        },
        run: async ctx => {
            const { win, L } = ctx;
            const { feed, tree, lib } = await startPart(ctx, { restore: false, fault: { hang: true } });
            const { openTab, packageRow, text } = lib;
            ctx.record('hang-the-tree-is-usable-while', await treeUsable(ctx, tree), (await L.rows(tree)).map(row => row.name).join(' | '));
            const opened = Date.now();
            const manager = await L.openNuGetManager(win);
            // #199: the packages of the project file at once, well before the feed's 30 s timeout; their details follow
            const took = await initialized(ctx, manager, 75);
            ctx.record('hang-the-manager-ends-initializing-before', took >= 0 && (Date.now() - opened) / 1000 < 25, `${took} s, ${(Date.now() - opened) / 1000} s after opening`);
            await openTab(win, manager, 'Installed');
            ctx.record('hang-installed-lists-the-project-s', await ctx.waitFor(async () => await packageRow(manager, 'Feed.Lib').count() > 0, 10), (await text(manager)).slice(0, 300));
            const listed = await text(manager);
            ctx.record('hang-its-row-says-its-details', /Loading details\.\.\./.test(listed), listed.slice(0, 300));
            await openTab(win, manager, 'Updates');
            const updates = await text(manager);
            ctx.record('hang-updates-says-it-checks-the', /Checking 1 package source\.\.\./.test(updates), updates.slice(0, 300));
            await openTab(win, manager, 'Installed');
            // One idle timeout (30 s) and the work around it, not one per package and try
            ctx.record('hang-once-the-timeout-passed-it', await ctx.waitFor(async () => /Company did not answer within 30 s/.test(await bannerText(manager)), 60), await text(manager));
            ctx.record('hang-then-the-row-no-longer', await ctx.waitFor(async () => !/Loading details\.\.\./.test(await text(manager)), 10), (await text(manager)).slice(0, 300));
            ctx.record('hang-installed-still-lists-the-project', await packageRow(manager, 'Feed.Lib').count() > 0, (await text(manager)).slice(0, 300));
            const searched = await searchFor(ctx, manager, 'Feed');
            ctx.record('hang-browse-fails-at-once-with', searched >= 0 && searched < 10 && /Search failed: Company did not answer within 30 s/.test(await text(manager)), `${searched} s: ${(await text(manager)).slice(0, 300)}`);
            ctx.record('hang-the-tree-still-answers', await treeUsable(ctx, tree));

            // The feed is back: the banner's Refresh asks again, without reloading the window
            feed.setFault(null);
            await banner(manager).getByRole('button', { name: 'Refresh' }).click();
            ctx.record('hang-after-refresh-the-problem-is', await ctx.waitFor(async () => await initializing(manager).count() === 0 && await banner(manager).count() === 0, 60), await bannerText(manager));
            await searchFor(ctx, manager, 'Feed');
            ctx.record('hang-browse-finds-the-feed-s', await ctx.waitFor(() => packageRow(manager, 'Feed.Other').count().then(n => n > 0), 30), (await text(manager)).slice(0, 300));
            await openTab(win, manager, 'Updates');
            ctx.record('hang-updates-offers-feed-lib-2', await ctx.waitFor(async () => /Feed\.Lib[\s\S]{0,200}2\.0\.0/.test(await text(manager)), 60), (await text(manager)).slice(0, 300));
        },
        expect: recorded(['hang-the-tree-is-usable-while', 'hang-the-manager-ends-initializing-before', 'hang-installed-lists-the-project-s', 'hang-its-row-says-its-details', 'hang-updates-says-it-checks-the', 'hang-once-the-timeout-passed-it', 'hang-then-the-row-no-longer', 'hang-installed-still-lists-the-project', 'hang-browse-fails-at-once-with', 'hang-the-tree-still-answers', 'hang-after-refresh-the-problem-is', 'hang-browse-finds-the-feed-s', 'hang-updates-offers-feed-lib-2']),
    },
    {
        id: 'S-offline.10', title: 'slow: a feed that answers after 20 s is waited for, no problem shown; Browse finds its packages', budget: 360,
        tour: { do: 'Name a feed that answers after 20 s; open the NuGet manager; **Browse** "Feed".', expect: 'The lists come, no problem is named; Browse finds Feed.Other.', doc: 'docs/nuget.md' },
        run: async ctx => {
            const { win, L } = ctx;
            const { lib } = await startPart(ctx, { fault: { delayMs: 20000 } });
            const manager = await L.openNuGetManager(win);
            const took = await initialized(ctx, manager, 120);
            ctx.record('slow-a-feed-that-answers-after', took >= 0, `${took} s`);
            ctx.record('slow-no-problem-is-shown-for', await banner(manager).count() === 0, await bannerText(manager));
            const searched = await searchFor(ctx, manager, 'Feed', 90);
            ctx.record('slow-browse-finds-its-packages', searched >= 0 && await lib.packageRow(manager, 'Feed.Other').count() > 0, `${searched} s: ${(await lib.text(manager)).slice(0, 300)}`);
        },
        expect: recorded(['slow-a-feed-that-answers-after', 'slow-no-problem-is-shown-for', 'slow-browse-finds-its-packages']),
    },
    {
        id: 'S-offline.11', title: 'mixed: one feed answers 500, one is https on a port without TLS, one works: its packages are found, the two others named with the reason in words', budget: 300, detour: true,
        tour: { do: 'Name a feed that answers 500 (Broken), the working feed by https (Mirror) and by http (Company); open the NuGet manager; **Browse** "Feed"; **Updates**.', expect: '"Broken answered with an error (HTTP 500)", "Mirror TLS (https) failed: wrong version number", no word of Company; Feed.Other found, Feed.Lib 2.0.0 offered.', doc: 'docs/nuget.md' },
        run: async ctx => {
            const { win, L } = ctx;
            const { lib } = await startPart(ctx, {
                sources: async feed => {
                    const broken = await L.startFeed(feedDir(ctx), { fault: { status: 500 } });
                    ctx.state.feeds.push(broken);
                    return add('Broken', broken.url) + add('Mirror', feed.httpsUrl) + add('Company', feed.url);
                },
            });
            const { openTab, packageRow, text } = lib;
            const manager = await L.openNuGetManager(win);
            ctx.record('mixed-the-manager-has-its-lists', await initialized(ctx, manager, 75) >= 0);
            // The note comes with the complete lists, after the project files' ones (#199)
            await ctx.waitFor(async () => /Broken answered/.test(await bannerText(manager)) && /Mirror TLS/.test(await bannerText(manager)), 60);
            const said = await bannerText(manager);
            ctx.record('mixed-the-500-is-named-in', /Broken answered with an error \(HTTP 500\)/.test(said), said);
            ctx.record('mixed-the-https-on-a-port', /Mirror TLS \(https\) failed: wrong version number/.test(said) && !/third_party|boringssl/.test(said), said);
            ctx.record('mixed-the-working-feed-is-not', !/Company/.test(said), said);
            await searchFor(ctx, manager, 'Feed');
            ctx.record('mixed-browse-finds-the-working-feed', await ctx.waitFor(() => packageRow(manager, 'Feed.Other').count().then(n => n > 0), 30), (await text(manager)).slice(0, 300));
            await openTab(win, manager, 'Updates');
            ctx.record('mixed-updates-offers-feed-lib-2', await ctx.waitFor(async () => /Feed\.Lib[\s\S]{0,200}2\.0\.0/.test(await text(manager)), 60), (await text(manager)).slice(0, 300));
        },
        expect: recorded(['mixed-the-manager-has-its-lists', 'mixed-the-500-is-named-in', 'mixed-the-https-on-a-port', 'mixed-the-working-feed-is-not', 'mixed-browse-finds-the-working-feed', 'mixed-updates-offers-feed-lib-2']),
    },
    {
        id: 'S-offline.12', title: 'credentials: the feed refuses the extension\'s first two requests (401), then works: the 401 names the feed; Refresh brings complete lists, no problem stays', budget: 300,
        tour: { do: 'Name a feed that refuses the extension\'s first two requests; open the NuGet manager; **Refresh**; **Updates**.', expect: '"\'Company\' needs credentials"; after Refresh no problem is named, Updates offers Feed.Lib 2.0.0.', doc: 'docs/nuget.md' },
        run: async ctx => {
            const { win, L } = ctx;
            // The extension's first requests are refused (a token the feed's proxy had not seen yet), then the feed answers
            const { feed, lib } = await startPart(ctx, { fault: { status: 401, times: 2, agent: /DotNet-Extension/ } });
            const { openTab, text } = lib;
            const manager = await L.openNuGetManager(win);
            ctx.record('credentials-the-manager-has-its-lists', await initialized(ctx, manager, 75) >= 0);
            ctx.record('credentials-the-401-is-said-naming', !!await L.waitForToast(win, /'Company' needs credentials/, 30));
            // The lists of the project files come before the feed is asked (#199): wait for the extension's requests after the refused ones
            ctx.record('credentials-the-feed-was-asked-with',
                await ctx.waitFor(async () => feed.requests.filter(r => /DotNet-Extension/.test(r.agent ?? '')).length > 2, 30), JSON.stringify(feed.requests.map(r => r.path)));
            // Refresh asks again: the lists are complete and nothing names the feed any more
            await manager.locator('span[title="Refresh"] button').click();
            ctx.record('credentials-after-refresh-no-problem-is', await ctx.waitFor(async () => await initializing(manager).count() === 0 && await banner(manager).count() === 0, 60), await bannerText(manager));
            await openTab(win, manager, 'Updates');
            ctx.record('credentials-updates-offers-feed-lib-2', await ctx.waitFor(async () => /Feed\.Lib[\s\S]{0,200}2\.0\.0/.test(await text(manager)), 60), (await text(manager)).slice(0, 300));
        },
        expect: recorded(['credentials-the-manager-has-its-lists', 'credentials-the-401-is-said-naming', 'credentials-the-feed-was-asked-with', 'credentials-after-refresh-no-problem-is', 'credentials-updates-offers-feed-lib-2']),
    },
    {
        id: 'S-offline.13', title: 'install: the feed stops answering after the package was chosen: the tree answers meanwhile; Install ends with a message that says why; the manager is usable again', budget: 480, detour: true,
        tour: { do: 'Browse **Feed.Other**, select it; the feed stops answering; **Install**.', expect: 'The tree answers; "Failed to install Feed.Other" names NU1301 or the time limit, not "Check logs"; Install or Uninstall works again.', doc: 'docs/nuget.md' },
        run: async ctx => {
            const { win, L } = ctx;
            const { feed, tree, lib } = await startPart(ctx);
            const { selectPackage, button } = lib;
            const manager = await L.openNuGetManager(win);
            await initialized(ctx, manager, 75);
            await searchFor(ctx, manager, 'Feed.Other');
            await selectPackage(win, manager, 'Feed.Other');
            // The feed stops answering after the package was chosen: the install's restore waits for it
            feed.setFault({ hang: true });
            const started = Date.now();
            await button(manager, 'Install').click();
            ctx.record('install-the-tree-answers-while-the', await treeUsable(ctx, tree));
            // dotnet add --no-restore, then a restore that waits for the feed (NuGet's timeouts, our 3 minute limit)
            const failed = await L.waitForToast(win, /Failed to install Feed\.Other/, 300);
            const said = (await failed?.innerText().catch(() => '') ?? '').replace(/\s+/g, ' ');
            ctx.record('install-it-ends-with-a-message', !!failed,
                `${(Date.now() - started) / 1000} s; log: ${lib.extensionLog(ctx.ws).filter(line => /PackageOperations|centralPackage|nugetMessageHandlers/.test(line)).slice(-12).join('\n')}`);
            ctx.record('install-the-message-says-why-the', /NU1301|did not finish in time|127\.0\.0\.1/.test(said) && !/Check logs/.test(said), said);
            // The reference was added before the restore (dotnet add --no-restore): the details offer Uninstall; either button works again
            const usable = async () => (await button(manager, 'Uninstall').isEnabled({ timeout: 1000 }).catch(() => false)) || (await button(manager, 'Install').isEnabled({ timeout: 1000 }).catch(() => false));
            ctx.record('install-the-manager-can-be-used', await ctx.waitFor(usable, 30));
        },
        expect: recorded(['install-the-tree-answers-while-the', 'install-it-ends-with-a-message', 'install-the-message-says-why-the', 'install-the-manager-can-be-used']),
    },
    {
        id: 'S-offline.14', title: 'cancel (#198): Install while the feed hangs: the manager\'s Cancel ends it at once and says so, the project file is as it was, no restore left running, the manager usable again', budget: 360, detour: true,
        tour: { do: 'Browse **Feed.Other**, select it; the feed stops answering; **Install**; **Cancel** in the manager.', expect: '"Installing Feed.Other was cancelled; the project files are as they were."; App.csproj as before; no failure reported.', doc: 'docs/nuget.md' },
        run: async ctx => {
            const { win, L } = ctx;
            const { feed, lib } = await startPart(ctx);
            const { selectPackage, button, text } = lib;
            const csproj = ctx.at(CSPROJ);
            // The restore of this solution (its command line names the project), Linux and macOS: Windows has no pgrep
            const restoreRunning = () => process.platform !== 'win32'
                && (spawnSync('pgrep', ['-af', 'dotnet'], { encoding: 'utf8' }).stdout ?? '').split('\n').some(line => / restore /.test(line) && line.includes(ctx.ws.folder));
            const manager = await L.openNuGetManager(win);
            await initialized(ctx, manager, 75);
            await searchFor(ctx, manager, 'Feed.Other');
            await selectPackage(win, manager, 'Feed.Other');
            const before = readFileSync(csproj, 'utf8');
            // The feed stops answering: dotnet add writes the reference (--no-restore), then the restore waits for the feed
            feed.setFault({ hang: true });
            await button(manager, 'Install').click();
            ctx.record('cancel-the-reference-was-written-and', await ctx.waitFor(async () => readFileSync(csproj, 'utf8').includes('Feed.Other'), 60), readFileSync(csproj, 'utf8'));
            ctx.record('cancel-the-progress-notification-says-what', !!await L.waitForToast(win, /Installing Feed\.Other\.\.\./, 30));
            const cancel = manager.getByRole('button', { name: 'Cancel', exact: true });
            ctx.record('cancel-the-manager-offers-cancel-while', await ctx.waitFor(async () => await cancel.isVisible().catch(() => false), 30), (await text(manager)).slice(0, 300));
            const started = Date.now();
            await cancel.click();
            const said = await L.waitForToast(win, /Installing Feed\.Other was cancelled; the project files are as they were\./, 30);
            ctx.record('cancel-cancel-ends-the-install-at', !!said && (Date.now() - started) / 1000 < 30, `${(Date.now() - started) / 1000} s`);
            ctx.record('cancel-the-project-file-is-as', await ctx.waitFor(async () => readFileSync(csproj, 'utf8') === before, 30), readFileSync(csproj, 'utf8'));
            if (process.platform !== 'win32') {
                ctx.record('cancel-no-dotnet-restore-of-the', await ctx.waitFor(async () => !restoreRunning(), 15), spawnSync('pgrep', ['-af', 'dotnet'], { encoding: 'utf8' }).stdout);
            } else {
                ctx.notApplicable('cancel-no-dotnet-restore-of-the', 'Windows has no pgrep (the check made this assertion on Linux and macOS only)');
            }
            ctx.record('cancel-no-failure-is-reported-for', !await L.waitForToast(win, /Failed to install Feed\.Other/, 2));
            const usable = async () => (await cancel.count()) === 0 && await button(manager, 'Install').isEnabled({ timeout: 1000 }).catch(() => false);
            ctx.record('cancel-the-manager-can-be-used', await ctx.waitFor(usable, 30), (await text(manager)).slice(0, 300));
        },
        expect: recorded(['cancel-the-reference-was-written-and', 'cancel-the-progress-notification-says-what', 'cancel-the-manager-offers-cancel-while', 'cancel-cancel-ends-the-install-at', 'cancel-the-project-file-is-as', 'cancel-no-dotnet-restore-of-the', 'cancel-no-failure-is-reported-for', 'cancel-the-manager-can-be-used']),
    },
    {
        id: 'S-offline.15', title: 'Clean-up: the feeds stopped, their folder gone', budget: 60,
        tour: { do: '(the feeds stopped)', expect: 'Nothing is left beside the workspace.' },
        run: async ctx => {
            await fresh(ctx);
            for (const feed of ctx.state.feeds ?? []) feed.close();
            await removeWhenFree(ctx, workDir(ctx));
        },
        expect: [{ id: 'S-offline.15/feeds-gone', check: async ctx => ({ ok: !existsSync(workDir(ctx)), detail: workDir(ctx) }) }],
    },
];

export default {
    id: 'S-offline', title: 'The window offline; feeds that hang, answer slowly or refuse', from: 'contoso',
    leaves: 'Offline.slnx (App with Feed.Lib 1.0.0) in place of the sample; the feeds stopped',
    // the extension's log at debug level (install and cancel read it), the passwords in a file, Seti as the file icon theme
    launch: { ownHome: true, offline: true, args: ['--password-store=basic', '--log=shinobi.dotnet-studio:debug'], userSettings: { 'workbench.iconTheme': 'vs-seti' } },
    steps: [...TREE_ICONS, ...OFFLINE_FEEDS],
};
