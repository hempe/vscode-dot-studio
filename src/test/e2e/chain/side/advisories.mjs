// Side tour S-advisories (P4 of the chain migration): check-nuget-advisories.mjs moved in nearly as it was (ctx.record keeps each old
// check(...)). The NuGet manager on a solution shaped like Acme (lib-nuget-advisories.mjs: a local feed with vulnerability data of its own,
// a fake System.Security.Cryptography.Pkcs 9.0.11 that is vulnerable, reached through a project and a package): the transitive version and
// its hover, old data while a slow feed reloads, the vulnerability labels from the last read, the network off, a new window offline.
// S-advisories.1 writes Acme into the empty folder (the feed's address is known only then) and reloads the window: the extension starts
// with a solution. The fake Pkcs must not reach the packages folder the chapters share: S-advisories.1 first restores the real Pkcs 9.0.11
// (and what it depends on) from nuget.org into it, so a restore from the feed finds it there and never extracts the fake. NuGet's HTTP
// cache is the tour's own (below its HOME, launch.ownHome): "the network off" empties it, else `dotnet list package` would answer from it.
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fresh, recorded, tfm } from '../steps-lib.mjs';
import { removeWhenFree, runWith, writeWhenFree } from '../helpers/p4.mjs';
import { chainNuGetPackages } from '../runner/fixtures.mjs';

/** The packages folder the chain's runs share (fixtures.mjs) */
const PACKAGES = chainNuGetPackages();
const ENV = {};
const PKCS = 'System.Security.Cryptography.Pkcs';
const PKCS_VERSION = '9.0.11';
/** two advisories, so the tooltip lists two severities (lib-nuget-advisories.mjs) */
const ADVISORIES = [
    { severity: 2, url: 'https://github.com/advisories/GHSA-test-high-pkcs', versions: '(, 9.0.12)', affected: [PKCS_VERSION] },
    { severity: 1, url: 'https://github.com/advisories/GHSA-test-mode-pkcs', versions: '(, 9.0.12)', affected: [PKCS_VERSION] },
];
const projects = ['Acme.App', 'Acme.Core', 'Acme.Direct', 'Acme.Other', 'Acme.Web'];
const project = (framework, items = '') => `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <${framework.includes(';') ? 'TargetFrameworks' : 'TargetFramework'}>${framework}</${framework.includes(';') ? 'TargetFrameworks' : 'TargetFramework'}>\n  </PropertyGroup>\n${items ? `  <ItemGroup>\n${items}  </ItemGroup>\n` : ''}</Project>\n`;
// dotnet's requests (the vulnerability read: `dotnet list package`), not the extension's own (the lists)
const fromDotnet = req => !/DotNet-Extension-VSCode/.test(req.headers['user-agent'] ?? '');
const cpmLib = () => import('../../cpm-lib.mjs');

/** The version element of a project's row in the details' project list (the element that has the hover) */
const versionOf = (manager, project) => manager.getByText(project, { exact: true }).first().locator('xpath=following-sibling::*[1]');
const text = manager => manager.locator('body').innerText();
const labelled = async manager => /System\.Security\.Cryptography\.Pkcs[\s\S]{0,300}?vulnerable: high/.test(await text(manager));
/** The Installed tab's lists loaded (not the old ones) */
const freshLists = async manager => {
    const body = await text(manager);
    const placeholder = await manager.locator('input[placeholder]').first().getAttribute('placeholder', { timeout: 1000 }).catch(() => 'Initializing...');
    return !/Showing the last result/.test(body) && /Top-level packages \([1-9]\d*\)/.test(body) && placeholder !== 'Initializing...';
};
/** Selects a package of the Installed tab (top-level or in the opened transitive section) and waits for its project list */
async function select(ctx, manager, id) {
    const { packageRow } = await cpmLib();
    await packageRow(manager, id).click();
    await ctx.waitFor(async () => await manager.getByText('Acme.Web', { exact: true }).count() > 0, 30);
    await ctx.waitFor(async () => (await versionOf(manager, 'Acme.Web').innerText({ timeout: 1000 }).catch(() => '')).trim() !== '', 5, 250);
}
/** Opens the solution's manager, returns its frame */
async function openManager(ctx) {
    const manager = await ctx.L.openNuGetManager(ctx.win);
    if (!manager) throw new Error('the manager did not open');
    return manager;
}
/** Closes the manager's tab, waits until its frame is gone (else the old frame is taken for the new one) and opens it again */
async function reopenManager(ctx) {
    const { win } = ctx;
    await fresh(ctx);
    const open = async () => { for (const f of win.frames()) if (f.url().includes('fake.html') && /Browse\s+Installed\s+Updates/.test(await f.locator('body').innerText({ timeout: 1000 }).catch(() => ''))) return true; return false; };
    await ctx.waitFor(async () => !await open(), 20);
    return openManager(ctx);
}
/** The open manager, else opened */
async function managerOf(ctx) {
    return await ctx.L.findFrame(ctx.win, /Browse\s+Installed\s+Updates/, 3).catch(() => undefined) ?? openManager(ctx);
}
/** Hovers a project's version; returns { loadingFirst, box } (box: the tooltip's text, undefined when none shows) */
async function hoverVersion(ctx, manager, project) {
    const { win } = ctx;
    await win.mouse.move(5, 5);
    await ctx.waitFor(async () => await manager.locator('[role=tooltip]').count() === 0, 3, 100);
    await manager.evaluate(() => {
        window.__sawLoading = false;
        window.__loadingObserver?.disconnect();
        window.__loadingObserver = new MutationObserver(() => {
            if ([...document.querySelectorAll('[role=tooltip]')].some(e => e.textContent.includes('Loading...'))) window.__sawLoading = true;
        });
        window.__loadingObserver.observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    await versionOf(manager, project).hover();
    const tooltip = manager.locator('[role=tooltip]');
    // a box comes (Loading..., then the hops) or none: watched for 1.5 s as the check did
    await ctx.waitFor(async () => await tooltip.count() > 0 && !/Loading\.\.\./.test(await tooltip.first().innerText({ timeout: 500 }).catch(() => 'Loading...')), 1.5, 100);
    const box = await tooltip.count() ? await tooltip.first().innerText() : undefined;
    const loadingFirst = await manager.evaluate(() => window.__sawLoading);
    return { loadingFirst, box };
}
/** The colour of the theme's error text and the version element's colour, weight and title */
async function versionStyle(manager, project) {
    // the innermost element with the version (a transitive version is wrapped once more)
    const span = versionOf(manager, project).locator('span').filter({ hasText: new RegExp(`^v?${PKCS_VERSION.replace(/\./g, '\\.')}$`) }).last();
    return span.evaluate(e => {
        const probe = document.createElement('span');
        probe.style.color = 'var(--vscode-errorForeground)';
        document.body.appendChild(probe);
        const error = getComputedStyle(probe).color;
        probe.remove();
        const style = getComputedStyle(e);
        return { color: style.color, error, weight: Number(style.fontWeight), title: e.title, text: e.textContent };
    });
}
/** NuGet's HTTP cache of the tour's HOME (where `dotnet nuget locals` says it is), emptied */
async function dropHttpCache(ctx) {
    ctx.state.httpCache ??= (await runWith(ctx, 'dotnet', ['nuget', 'locals', 'http-cache', '--list'])).out.replace(/^[^:]*:\s*/, '').trim();
    // the run's (lib/home.mjs gives the runner's environment one of its own) or the tour's HOME's: never another
    const own = ctx.state.httpCache.startsWith(ctx.ws.work) || ctx.state.httpCache === process.env.NUGET_HTTP_CACHE_PATH;
    if (!ctx.state.httpCache || !own) throw new Error(`NuGet's HTTP cache is not the run's: ${ctx.state.httpCache}`);
    await removeWhenFree(ctx, ctx.state.httpCache);
}
const offline = async (ctx, on) => { ctx.state.feed.offline(on); if (on) await dropHttpCache(ctx); };

export default {
    id: 'S-advisories', title: 'NuGet vulnerabilities and transitive packages (Acme)', from: 'empty',
    leaves: 'Acme restored; the feed stopped',
    // the extension's debug lines: S-advisories.5 waits for the end of the vulnerability read ("dotnet list package --vulnerable done for")
    launch: { csharp: true, ownHome: true, args: ['--log=shinobi.dotnet-studio:debug'] },
    steps: [
        {
            id: 'S-advisories.1', title: 'Acme: a local feed with vulnerability data (a vulnerable Pkcs 9.0.11), five projects reaching it directly, through a package and through projects; the window reloaded', budget: 600,
            tour: {
                do: 'Pack a vulnerable Pkcs 9.0.11 and Acme.Security (depends on it) onto a local feed with vulnerability data; write **Acme.slnx** (Acme.App, Acme.Core, Acme.Direct, Acme.Other, Acme.Web) and a **nuget.config** naming only it; `dotnet restore`; **Developer: Reload Window**.',
                expect: 'Acme restores; the Solution Explorer shows it.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const work = ctx.at('..', 'acme-work');
                const feedDir = join(work, 'feed');
                mkdirSync(feedDir, { recursive: true });
                // the real Pkcs 9.0.11 (and what it depends on, for both frameworks) from nuget.org into the shared packages folder first
                const real = join(work, 'prefetch');
                mkdirSync(real, { recursive: true });
                writeFileSync(join(real, 'Prefetch.csproj'), project(`${tfm()};netstandard2.0`, `    <PackageReference Include="${PKCS}" Version="[${PKCS_VERSION}]" />\n`));
                ctx.state.prefetch = await runWith(ctx, 'dotnet', ['restore', '--disable-build-servers', '-nologo', '-v', 'q'], { cwd: real, seconds: 300 });
                // the packages: netstandard2.0 libraries packed into the feed's folder (Acme.Security depends on Pkcs through the folder as a source)
                const pkcs = join(work, 'pkcs');
                mkdirSync(pkcs, { recursive: true });
                writeFileSync(join(pkcs, 'Pkcs.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework><PackageId>${PKCS}</PackageId><Version>${PKCS_VERSION}</Version><AssemblyName>Fake.Pkcs</AssemblyName><Authors>Feed Author</Authors><Description>A fake ${PKCS} of the local feed</Description></PropertyGroup></Project>`);
                writeFileSync(join(pkcs, 'C.cs'), 'public class P {}');
                const sec = join(work, 'security');
                mkdirSync(sec, { recursive: true });
                writeFileSync(join(sec, 'Security.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework><PackageId>Acme.Security</PackageId><Version>1.0.0</Version><Authors>Feed Author</Authors><Description>A package that depends on ${PKCS}</Description><RestoreAdditionalProjectSources>${feedDir}</RestoreAdditionalProjectSources></PropertyGroup><ItemGroup><PackageReference Include="${PKCS}" Version="${PKCS_VERSION}" /></ItemGroup></Project>`);
                writeFileSync(join(sec, 'C.cs'), 'public class S {}');
                const flags = ['-c', 'Release', '--disable-build-servers', '-nologo', '-v', 'q', '-o', feedDir];
                const packed = [await runWith(ctx, 'dotnet', ['pack', ...flags], { env: ENV, cwd: pkcs, seconds: 300 }), await runWith(ctx, 'dotnet', ['pack', ...flags], { env: ENV, cwd: sec, seconds: 300 })];
                ctx.state.packed = [ctx.state.prefetch, ...packed].map(r => `${r.code} ${r.code ? r.out.slice(-300) : ''}`);
                // netstandard2.0 (the second framework of Acme.Core and Acme.App) needs NETStandard.Library: its copies from the packing's cache go on the feed
                for (const [id, version] of [['netstandard.library', '2.0.3'], ['microsoft.netcore.platforms', '1.1.0']]) {
                    const file = join(PACKAGES, id, version, `${id}.${version}.nupkg`);
                    if (existsSync(file)) copyFileSync(file, join(feedDir, `${id}.${version}.nupkg`));
                    else ctx.note(`no ${file}`);
                }
                const { startAdvisoryFeed } = await import('../../lib-nuget-advisories.mjs');
                ctx.state.feed?.close();
                ctx.state.feed = await startAdvisoryFeed(feedDir, { [PKCS.toLowerCase()]: ADVISORIES });
                const app = tfm();
                const files = {
                    'nuget.config': `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="Local" value="${ctx.state.feed.url}" allowInsecureConnections="true" />\n  </packageSources>\n</configuration>\n`,
                    'Acme.slnx': '<Solution>\n  <Project Path="src/Acme.App/Acme.App.csproj" />\n  <Project Path="src/Acme.Core/Acme.Core.csproj" />\n  <Project Path="src/Acme.Direct/Acme.Direct.csproj" />\n  <Project Path="src/Acme.Other/Acme.Other.csproj" />\n  <Project Path="src/Acme.Web/Acme.Web.csproj" />\n</Solution>\n',
                    'src/Acme.Core/Acme.Core.csproj': project(`${app};netstandard2.0`, '    <PackageReference Include="Acme.Security" Version="1.0.0" />\n'),
                    'src/Acme.App/Acme.App.csproj': project(`${app};netstandard2.0`, '    <ProjectReference Include="../Acme.Core/Acme.Core.csproj" />\n'),
                    'src/Acme.Direct/Acme.Direct.csproj': project(app, `    <PackageReference Include="${PKCS}" Version="${PKCS_VERSION}" />\n`),
                    'src/Acme.Other/Acme.Other.csproj': project(app),
                    'src/Acme.Web/Acme.Web.csproj': project(app, '    <ProjectReference Include="../Acme.App/Acme.App.csproj" />\n'),
                };
                for (const [path, content] of Object.entries(files)) {
                    mkdirSync(join(ctx.at(path), '..'), { recursive: true });
                    await writeWhenFree(ctx, path, content);
                }
                ctx.state.restore = await runWith(ctx, 'dotnet', ['restore', 'Acme.slnx', '--disable-build-servers'], { env: ENV, seconds: 400 });
                // the extension starts with a solution (the folder had none when VS Code started)
                await L.runCommand(win, 'Developer: Reload Window');
                await ctx.waitFor(async () => await win.locator('.monaco-workbench').count() > 0, 60);
                await ctx.tree();
            },
            expect: [{
                id: 'S-advisories.1/restored',
                check: async ctx => ({ ok: ctx.state.prefetch?.code === 0 && ctx.state.restore?.code === 0 && existsSync(ctx.at('src', 'Acme.App', 'obj', 'project.assets.json')), detail: `${JSON.stringify(ctx.state.packed)} | ${ctx.state.restore?.out?.slice(-800)}` }),
            }],
        },
        {
            id: 'S-advisories.2', title: 'The first open: the vulnerable Pkcs labelled, the Vulnerable filter, "9.0.11 (transitive)" with its hops per framework, red and bold versions', budget: 480,
            tour: {
                do: 'Open the solution\'s NuGet manager, **Installed**; tick **Vulnerable**, untick it; select **System.Security.Cryptography.Pkcs**, point at each project\'s version; open **Transitive packages**, select **Microsoft.NETCore.Platforms**.',
                expect: 'Pkcs "vulnerable: high"; the filter leaves Pkcs only; Acme.App, Acme.Core and Acme.Web say "9.0.11 (transitive)", Acme.Direct v9.0.11, Acme.Other Not installed; the hover says Loading... first, then the hops per framework; the versions red and bold with both severities; a transitive-only package has the short note.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win } = ctx;
                const { openTab, packageRow } = await cpmLib();
                const manager = ctx.state.manager = await openManager(ctx);
                await openTab(win, manager, 'Installed');
                ctx.record('the-vulnerable-pkcs-is-labelled-within-a-few-minutes', await ctx.waitFor(() => labelled(manager), 240), (await text(manager)).slice(0, 800));
                const all = await manager.locator('[role=option]').count();
                await manager.getByText('Vulnerable', { exact: true }).click();
                const onlyPkcs = rows => rows.length >= 1 && rows.length < all && rows.every(t => t.includes(PKCS));
                await ctx.waitFor(async () => onlyPkcs(await manager.locator('[role=option]').allInnerTexts()), 10);
                const vulnerable = await manager.locator('[role=option]').allInnerTexts();
                ctx.record('the-vulnerable-filter-fills-with-pkcs-only', onlyPkcs(vulnerable), `${all} -> ${JSON.stringify(vulnerable)}`);
                await manager.getByText('Vulnerable', { exact: true }).click();
                await ctx.waitFor(async () => await manager.locator('[role=option]').count() === all, 5, 200);

                await select(ctx, manager, PKCS);
                const versions = {};
                for (const name of projects) versions[name] = (await versionOf(manager, name).innerText()).trim();
                ctx.record('the-projects-that-get-pkcs-through-others-say-transitive', ['Acme.App', 'Acme.Core', 'Acme.Web'].every(p => versions[p] === `${PKCS_VERSION} (transitive)`), JSON.stringify(versions));
                ctx.record('the-project-that-references-it-says-its-version-the-one-without-it-not-installed', versions['Acme.Direct'] === `v${PKCS_VERSION}` && versions['Acme.Other'] === 'Not installed', JSON.stringify(versions));

                const app = await hoverVersion(ctx, manager, 'Acme.App');
                ctx.record('the-hover-over-a-transitive-version-says-loading-first', app.loadingFirst);
                const lines = (app.box ?? '').split('\n').map(l => l.replace(/^↳\s*/, '').trim()).filter(Boolean);
                const hopsFor = framework => { const at = lines.indexOf(framework); return at < 0 ? [] : lines.slice(at + 1, at + 5); };
                for (const framework of [tfm(), 'netstandard2.0']) {
                    const hops = hopsFor(framework);
                    ctx.record('then-the-hops-for-the-framework', hops[0] === 'Acme.App' && /^Acme\.Core \(project\)/.test(hops[1] ?? '') && /^Acme\.Security/.test(hops[2] ?? '') && new RegExp(`^${PKCS.replace(/\./g, '\\.')}`).test(hops[3] ?? ''), `${framework}: ${JSON.stringify(lines)}`);
                }
                for (const name of ['Acme.Direct', 'Acme.Other']) {
                    const hover = await hoverVersion(ctx, manager, name);
                    ctx.record('no-box-over-the-version', hover.box === undefined, `${name}: ${hover.box}`);
                }
                await win.mouse.move(5, 5);
                // red and bold, with the severities in the tooltip: the direct version and a transitive one
                for (const name of ['Acme.Direct', 'Acme.App']) {
                    const style = await versionStyle(manager, name);
                    ctx.record('the-version-is-red-and-bold-with-the-severities-in-its-tooltip', style.color === style.error && style.weight >= 600 && /High/.test(style.title) && /Moderate/.test(style.title), `${name}: ${JSON.stringify(style)}`);
                }
                // a package only referenced through others: the details start with the short note
                const transitive = manager.getByText(/Transitive packages \(\d+\)/).first();
                if (await transitive.getAttribute('aria-expanded') === 'false') await transitive.click();
                await packageRow(manager, 'Microsoft.NETCore.Platforms').waitFor({ timeout: 10000 });
                await packageRow(manager, 'Microsoft.NETCore.Platforms').click();
                await ctx.waitFor(async () => /Only referenced through other packages/.test(await text(manager)), 15);
                const details = await text(manager);
                ctx.record('a-transitive-only-package-details-have-the-short-note', /Only referenced through other packages\. Hover the version of a project below/.test(details), details.slice(-1200));
                ctx.record('and-no-list-of-who-references-it', !/Transitively referenced by|Referenced by:/i.test(details));
            },
            expect: recorded(['the-vulnerable-pkcs-is-labelled-within-a-few-minutes', 'the-vulnerable-filter-fills-with-pkcs-only', 'the-projects-that-get-pkcs-through-others-say-transitive',
                'the-project-that-references-it-says-its-version-the-one-without-it-not-installed', 'the-hover-over-a-transitive-version-says-loading-first', 'then-the-hops-for-the-framework',
                'no-box-over-the-version', 'the-version-is-red-and-bold-with-the-severities-in-its-tooltip', 'a-transitive-only-package-details-have-the-short-note', 'and-no-list-of-who-references-it']),
        },
        {
            id: 'S-advisories.3', title: 'A slow feed after Refresh: the lists at once (#199), the labels from the last read (#211); then the details; the hover box over the last row fits', budget: 300,
            tour: {
                do: '(the feed answers after 15 s) **Refresh**, close the manager and open it again; select Pkcs; (the feed fast again) wait; point at Acme.Web\'s version.',
                expect: 'The installed lists show at once while the feed is held, the search box is ready, the labels show from the last read; then the details come; the box over the last row is within the window, each hop on one line.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win } = ctx;
                const feed = ctx.state.feed;
                let manager = await managerOf(ctx);
                // a slow feed, as the lists of a big solution take long: Refresh empties the manager's caches of the feed's answers, the tab
                // closes while that read is held, and the manager opened again has to ask the feed too
                feed.delay(15000);
                try {
                    await manager.locator('span[title="Refresh"] button').click();
                    // (the reload has started: the lists say so)
                    await ctx.waitFor(async () => !await freshLists(manager), 2, 100);
                    manager = await reopenManager(ctx);
                    // since #199 (1.9) the installed lists come from the projects at once, without waiting for the feed: no "Showing the last
                    // result" note any more (the check's three assertions about it, adapted to that; listed for the user in the migration report)
                    const listed = await ctx.waitFor(async () => /Top-level packages \(2\)/.test(await text(manager)), 10);
                    const held = feed.waiting();
                    ctx.record('reopened-the-lists-show-at-once', listed && held > 0, `feed requests held: ${held}; ${(await text(manager)).slice(0, 600)}`);
                    const placeholder = await manager.locator('input[placeholder]').first().getAttribute('placeholder');
                    ctx.record('the-search-box-is-ready', placeholder !== 'Initializing...', String(placeholder));
                    // the labels of the last read come with those lists (#211), not after the feed answered
                    const early = await ctx.waitFor(() => labelled(manager), 30);
                    ctx.record('the-labels-show-from-the-last-read-while-the-feed-is-held', early && feed.waiting() > 0, `labelled ${early}, feed requests still held ${feed.waiting()}`);
                    await select(ctx, manager, PKCS);
                    // the lists are the current ones since #199/#211: the buttons are no longer off while the feed is held (the old
                    // check's "the buttons are off" went with #211); noted for a failure's reading
                    const actions = manager.getByRole('button', { name: /^(Install|Uninstall|Update)$/ });
                    ctx.note(`buttons while the feed is held: ${JSON.stringify(await actions.evaluateAll(list => list.map(b => `${b.textContent.trim()}:${b.disabled}`)))}`);
                } finally {
                    feed.delay(0);
                }
                ctx.record('then-the-new-lists-replace-them-and-the-note-goes', await ctx.waitFor(() => freshLists(manager), 120), (await text(manager)).slice(0, 400));
                const placeholderAfter = await manager.locator('input[placeholder]').first().getAttribute('placeholder');
                ctx.record('and-the-search-box-is-back', placeholderAfter !== 'Initializing...', String(placeholderAfter));

                // the hover box over the last row's version: within the window, one line per hop
                await select(ctx, manager, PKCS);
                const last = (await manager.getByText(/^Acme\.\w+$/).allInnerTexts()).filter(name => projects.includes(name)).pop();
                ctx.record('acme-web-is-the-last-row', last === 'Acme.Web', String(last));
                await versionOf(manager, 'Acme.Web').hover();
                const tooltip = manager.locator('[role=tooltip]').first();
                const measure = () => tooltip.evaluate(e => {
                    const r = e.getBoundingClientRect();
                    const hops = [...e.querySelectorAll('div[title]')].map(h => ({ text: h.textContent, height: h.getBoundingClientRect().height, line: parseFloat(getComputedStyle(h).lineHeight) || parseFloat(getComputedStyle(h).fontSize) * 1.4, cut: h.scrollWidth > h.clientWidth }));
                    return { left: r.left, right: r.right, width: r.width, window: window.innerWidth, hops };
                }, undefined, { timeout: 5000 }).catch(() => ({ hops: [] }));
                // the box says "Loading..." first, the hops come a moment later
                let box;
                await ctx.waitFor(async () => (box = await measure()).hops.length >= 5, 15);
                ctx.record('the-box-over-the-last-row-is-within-the-window', box.left >= 0 && box.right <= box.window && box.width <= box.window, JSON.stringify({ ...box, hops: box.hops.length }));
                ctx.record('each-hop-is-on-one-line-and-not-cut', box.hops.length >= 5 && box.hops.every(h => h.height <= h.line * 1.5 && !h.cut), JSON.stringify(box.hops));
                await win.mouse.move(5, 5);
                ctx.state.manager = manager;
            },
            expect: recorded(['reopened-the-lists-show-at-once', 'the-search-box-is-ready', 'the-labels-show-from-the-last-read-while-the-feed-is-held',
                'then-the-new-lists-replace-them-and-the-note-goes', 'and-the-search-box-is-back', 'acme-web-is-the-last-row', 'the-box-over-the-last-row-is-within-the-window',
                'each-hop-is-on-one-line-and-not-cut']),
        },
        {
            id: 'S-advisories.4', title: 'The vulnerabilities after a change: the labels and the filter from the last read while the new one runs; with the network off Refresh and reopening keep them', budget: 360,
            tour: {
                do: '(dotnet\'s vulnerability read held by the feed) reopen the manager, tick **Vulnerable**; (the network off) **Refresh**; reopen the manager.',
                expect: 'The labels show while the new read runs and the filter works; offline the labels stay after Refresh and after reopening.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win } = ctx;
                const { openTab } = await cpmLib();
                const feed = ctx.state.feed;
                // the lists answer at once, the vulnerability read (dotnet, its HTTP cache emptied) is held: the labels and the filter come from the last read
                feed.delay(60000, fromDotnet);
                let manager;
                try {
                    await dropHttpCache(ctx);
                    manager = await reopenManager(ctx);
                    await openTab(win, manager, 'Installed');
                    await ctx.waitFor(() => freshLists(manager), 60);
                    // the labels come with the answer to the webview's request, the new read (dotnet, held by the feed) starts right after it
                    const shown = await ctx.waitFor(() => labelled(manager), 10);
                    const running = await ctx.waitFor(async () => feed.waiting() > 0, 30);
                    const still = await labelled(manager);
                    ctx.record('reopened-the-labels-show-while-the-new-read-runs', shown && running && still, `labelled ${shown}, read held ${running}, labelled while held ${still}`);
                    await manager.getByText('Vulnerable', { exact: true }).click();
                    const onlyPkcs = rows => rows.length >= 1 && rows.every(t => t.includes(PKCS));
                    // the filter only narrows: wait until it has (fewer rows, all Pkcs)
                    await ctx.waitFor(async () => onlyPkcs(await manager.locator('[role=option]').allInnerTexts()), 10);
                    const vulnerable = await manager.locator('[role=option]').allInnerTexts();
                    ctx.record('and-the-vulnerable-filter-works', onlyPkcs(vulnerable), JSON.stringify(vulnerable));
                    await manager.getByText('Vulnerable', { exact: true }).click();
                } finally {
                    feed.delay(0);
                }
                // the network goes off: Refresh, and the manager opened again, keep the labels
                await offline(ctx, true);
                await manager.locator('span[title="Refresh"] button').click();
                await ctx.waitFor(async () => !await freshLists(manager), 3, 100);
                await ctx.waitFor(() => freshLists(manager), 90);
                // the labels must stay while the failing read runs: watched for 15 s (they are there already)
                // (the labels come from the last read a moment after the lists; then they must stay while the failing read runs: watched 15 s)
                await ctx.waitFor(() => labelled(manager), 15, 500);
                await ctx.waitFor(async () => !await labelled(manager), 15, 500);
                ctx.record('with-the-network-off-refresh-keeps-the-labels', await labelled(manager), (await text(manager)).slice(0, 600));
                manager = await reopenManager(ctx);
                await openTab(win, manager, 'Installed');
                await ctx.waitFor(() => freshLists(manager), 90);
                // (the labels come from the last read a moment after the lists; then they must stay while the failing read runs: watched 15 s)
                await ctx.waitFor(() => labelled(manager), 15, 500);
                await ctx.waitFor(async () => !await labelled(manager), 15, 500);
                ctx.record('and-so-does-opening-it-again', await labelled(manager), (await text(manager)).slice(0, 600));
            },
            expect: recorded(['reopened-the-labels-show-while-the-new-read-runs', 'and-the-vulnerable-filter-works', 'with-the-network-off-refresh-keeps-the-labels', 'and-so-does-opening-it-again']),
        },
        {
            id: 'S-advisories.5', title: 'A new window with the network off: the lists from the restore, no labels, no error box but the note naming the feed', budget: 300,
            tour: { do: '(the network off) **Developer: Reload Window**; open the solution\'s NuGet manager, **Installed**.', expect: 'Top-level packages (2) with Acme.Security and Pkcs; no "vulnerable" labels; the only box is the note that Local could not be reached.', doc: 'docs/nuget.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const { openTab } = await cpmLib();
                await offline(ctx, true);
                await fresh(ctx);
                await L.runCommand(win, 'Developer: Reload Window');
                await ctx.waitFor(async () => await win.locator('.monaco-workbench').count() > 0, 60);
                await ctx.tree();
                const { extensionLog } = await cpmLib();
                const reads = flag => extensionLog(ctx.ws).filter(line => line.includes(`dotnet list package ${flag} done for`) || line.includes(`dotnet list package ${flag} failed for`)).length;
                const readsBefore = { vulnerable: reads('--vulnerable'), deprecated: reads('--deprecated') };
                const manager = await openManager(ctx);
                await openTab(win, manager, 'Installed');
                const listed = await ctx.waitFor(async () => /Top-level packages \(2\)/.test(await text(manager)), 90);
                const body = await text(manager);
                ctx.record('the-lists-show-from-the-restore', listed && body.includes('Acme.Security') && body.includes(PKCS), body.slice(0, 600));
                // no label and no error box may come while the read fails offline: watched until the read is over (both lists of `dotnet
                // list package` logged their end), a label would come right then (watching a fixed 20 s ran out each run, 2026-12-30)
                const readOver = await ctx.waitFor(async () => reads('--vulnerable') > readsBefore.vulnerable && reads('--deprecated') > readsBefore.deprecated
                    || /vulnerable: /.test(await text(manager)), 120, 500);
                if (!readOver) ctx.note('the extension did not log the end of the vulnerability read within 120 s');
                await win.waitForTimeout(1000); // deliberate: the read's answer reaches the page a moment after its log line
                const later = await text(manager);
                ctx.record('no-labels', !/vulnerable: /.test(later), later.slice(0, 600));
                // since 1.9 the manager names a feed it could not read above its lists (the offline probe): that note, naming the feed, is the
                // only box; no error of the vulnerability read
                const boxes = await manager.locator('[role=alert]').allInnerTexts();
                ctx.record('no-error-box-only-the-note-naming-the-feed', boxes.every(box => /^Some package sources could not be read; .*\bLocal could not be reached\b/.test(box)), JSON.stringify(boxes));
            },
            expect: recorded(['the-lists-show-from-the-restore', 'no-labels', 'no-error-box-only-the-note-naming-the-feed']),
        },
        {
            id: 'S-advisories.6', title: 'Clean-up: the network on again, the feed stopped', budget: 60,
            tour: { do: '(the feed stopped)', expect: 'Nothing is left beside the workspace.' },
            run: async ctx => {
                await fresh(ctx);
                ctx.state.feed?.offline(false);
                ctx.state.feed?.close();
                await removeWhenFree(ctx, ctx.at('..', 'acme-work'));
                await dropHttpCache(ctx);
            },
            expect: [{ id: 'S-advisories.6/feed-gone', check: async ctx => ({ ok: !existsSync(ctx.at('..', 'acme-work')), detail: ctx.at('..', 'acme-work') }) }],
        },
    ],
};
