// Company networks: a private feed that does not answer, answers slowly, answers errors or refuses TLS, and no network at all (1.9's
// offline probe, 2026-12-24). Local feeds (startFeed with a `fault`) and a throwaway HOME; nothing of the real NuGet.Config is read.
// - hang: the solution opened for the first time (not restored) while the only feed accepts and never answers: the tree is usable at
//   once, Installed lists the project file's package at once with its details on their way and Updates says it checks the source (#199),
//   after one timeout (it took about 3 minutes: every package's lookup waited three times) the details are given up and the manager
//   names the feed and the problem above its lists, Browse fails at once with the same words, and once the feed is back the banner's
//   Refresh brings the lists and the search back without reloading the window
// - slow: a feed that answers after 20 s is waited for (no problem shown), Browse finds its packages
// - mixed: one feed answers 500, one is named by https on a port without TLS, one works: the working one's packages are found, the
//   manager names the two others with the reason in words (not an OpenSSL dump)
// - credentials: a feed that refuses the extension's first two requests (401) and then works: the rejection names the feed, Refresh brings
//   complete lists and no problem stays named
// - install: the feed stops answering after the package was chosen: Install ends (dotnet add's time limit) with a message that says
//   why, and the tree stays usable meanwhile
// - cancel (#198): Install while the feed hangs (dotnet add wrote the reference, the restore waits): the manager's Cancel ends it at once,
//   says so, the project file is as it was, no restore is left running (Linux, macOS), the manager is usable again
// - nonet: no network at all (Linux: the check runs again inside `unshare -rn`, a network namespace with only a loopback): nuget.org
//   and a company host that cannot be resolved are named as "could not be reached", Browse ends at once
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { prepareWorkspace, isolateHome, sh, startFeed, check, part, openSolutionExplorer, openNuGetManager, settle, screenshotFailure, waitForToast, expandPath, rows, appFramework } from './lib.mjs';
import { launch, openTab, text, until, packageRow, selectPackage, button, DEBUG_LOG, extensionLog } from './cpm-lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const config = sources => `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n${sources}  </packageSources>\n</configuration>\n`;
const add = (name, url) => `    <add key="${name}" value="${url}"${url.startsWith('http:') ? ' allowInsecureConnections="true"' : ''} />\n`;
const NETNS = process.env.SHINOBI_OFFLINE_NETNS === '1';

/** Packs a library of the apps' framework (appFramework()) (nothing to download: the check also runs without a network) under each [id, version] into the folder */
async function packInto(work, feedDir, list) {
    const lib = join(work, 'pkg-src');
    mkdirSync(lib, { recursive: true });
    mkdirSync(feedDir, { recursive: true });
    writeFileSync(join(lib, 'Pkg.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>${tfm}</TargetFramework><Authors>Feed Author</Authors><Description>A package of the local feed</Description></PropertyGroup></Project>`);
    writeFileSync(join(lib, 'C.cs'), 'public class C {}');
    await sh({ folder: lib }, 'dotnet build -c Release --disable-build-servers -nologo -v q');
    for (const [id, version] of list) await sh({ folder: lib }, `dotnet pack --no-build -c Release --disable-build-servers -nologo -v q -p:PackageId=${id} -p:Version=${version} -o "${feedDir}"`);
}

/** A solution of one project App (appFramework()) referencing Feed.Lib 1.0.0, in place of the sample (its settings stay, its launch.json goes) */
function writeApp(dir) {
    for (const entry of readdirSync(dir)) if (entry !== '.vscode') rmSync(join(dir, entry), { recursive: true, force: true });
    for (const file of ['launch.json', 'tasks.json']) rmSync(join(dir, '.vscode', file), { force: true });
    mkdirSync(join(dir, 'App'), { recursive: true });
    writeFileSync(join(dir, 'Offline.slnx'), '<Solution>\n  <Project Path="App/App.csproj" />\n</Solution>\n');
    writeFileSync(join(dir, 'App', 'App.csproj'), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include="Feed.Lib" Version="1.0.0" />\n  </ItemGroup>\n</Project>\n`);
    writeFileSync(join(dir, 'App', 'Class1.cs'), 'namespace App; public class Class1 {}\n');
}

/** The workspace with App, a local feed with Feed.Lib 1.0.0 and 2.0.0 and Feed.Other 1.0.0 as the only source (restored with it when asked) */
async function setup({ restore = false } = {}) {
    const ws = prepareWorkspace({ 'shinobi.nuget.offerV3Migration': false });
    isolateHome(ws);
    writeApp(ws.folder);
    const feedDir = join(ws.work, 'feed');
    await packInto(ws.work, feedDir, [['Feed.Lib', '1.0.0'], ['Feed.Lib', '2.0.0'], ['Feed.Other', '1.0.0']]);
    const feed = await startFeed(feedDir);
    const sources = list => writeFileSync(join(ws.folder, 'nuget.config'), config(list));
    sources(add('Company', feed.url));
    if (restore) {
        const restored = await sh(ws, 'dotnet restore Offline.slnx --disable-build-servers');
        if (!/Restored|up-to-date/i.test(restored)) console.log(`restore said:\n${restored}`);
    }
    return { ws, feed, feedDir, sources };
}

const banner = manager => manager.locator('[data-testid="source-problems"]');
const bannerText = async manager => (await banner(manager).innerText({ timeout: 1000 }).catch(() => '')).replace(/\s+/g, ' ');
const initializing = manager => manager.locator('input[placeholder="Initializing..."]');

/** Waits until the manager has its lists (no "Initializing..."); the seconds it took, or -1 */
async function initialized(win, manager, seconds) {
    const started = Date.now();
    return await until(win, async () => await initializing(manager).count() === 0, seconds) ? (Date.now() - started) / 1000 : -1;
}

/** Types a search on Browse and waits for its answer (results, no results or the failure); the seconds it took, or -1 */
async function searchFor(win, manager, query, seconds = 60) {
    await openTab(win, manager, 'Browse');
    const box = manager.getByPlaceholder('Search for packages...');
    await box.fill(query);
    await box.press('Enter');
    const started = Date.now();
    await until(win, async () => /Searching for packages/.test(await text(manager)), 3);
    return await until(win, async () => !/Searching for packages/.test(await text(manager)), seconds) ? (Date.now() - started) / 1000 : -1;
}

/** The tree answers: App expands to its files */
async function treeUsable(win, tree) {
    await expandPath(win, tree, ['Offline', 'App']);
    return (await rows(tree)).some(row => /Class1\.cs/.test(row.name));
}

async function withCode(ws, fn, options = {}) {
    const { app, win } = await launch(ws, options);
    try {
        await fn(win);
    } catch (e) {
        await screenshotFailure(win);
        throw e;
    } finally {
        await app.close();
    }
}

if (!NETNS) {
    await part('hang', async () => {
        const { ws, feed } = await setup();
        feed.setFault({ hang: true });
        try {
            await withCode(ws, async win => {
                const tree = await openSolutionExplorer(win);
                await settle(win, tree);
                check('hang: the tree is usable while the only feed does not answer', await treeUsable(win, tree), (await rows(tree)).map(row => row.name).join(' | '));
                const opened = Date.now();
                const manager = await openNuGetManager(win);
                // #199: the packages of the project file at once, well before the feed's 30 s timeout; their details follow
                const took = await initialized(win, manager, 75);
                check('hang: the manager ends "Initializing..." before the feed\'s timeout (the project file\'s packages)', took >= 0 && (Date.now() - opened) / 1000 < 25, `${took} s, ${(Date.now() - opened) / 1000} s after opening`);
                await openTab(win, manager, 'Installed');
                check('hang: Installed lists the project\'s package at once', await until(win, async () => await packageRow(manager, 'Feed.Lib').count() > 0, 10), (await text(manager)).slice(0, 300));
                const listed = await text(manager);
                check('hang: its row says its details are on their way', /Loading details\.\.\./.test(listed), listed.slice(0, 300));
                await openTab(win, manager, 'Updates');
                const updates = await text(manager);
                check('hang: Updates says it checks the source, not "No updates available"', /Checking 1 package source\.\.\./.test(updates), updates.slice(0, 300));
                await openTab(win, manager, 'Installed');
                // One idle timeout (30 s) and the work around it, not one per package and try
                check('hang: once the timeout passed it names the feed and says it did not answer', await until(win, async () => /Company did not answer within 30 s/.test(await bannerText(manager)), 60), await text(manager));
                check('hang: then the row no longer waits for details', await until(win, async () => !/Loading details\.\.\./.test(await text(manager)), 10), (await text(manager)).slice(0, 300));
                check('hang: Installed still lists the project\'s package', await packageRow(manager, 'Feed.Lib').count() > 0, (await text(manager)).slice(0, 300));
                const searched = await searchFor(win, manager, 'Feed');
                check('hang: Browse fails at once with the same words (the feed counts as down)', searched >= 0 && searched < 10 && /Search failed: Company did not answer within 30 s/.test(await text(manager)), `${searched} s: ${(await text(manager)).slice(0, 300)}`);
                check('hang: the tree still answers', await treeUsable(win, tree));

                // The feed is back: the banner's Refresh asks again, without reloading the window
                feed.setFault(null);
                await banner(manager).getByRole('button', { name: 'Refresh' }).click();
                check('hang: after Refresh the problem is gone', await until(win, async () => await initializing(manager).count() === 0 && await banner(manager).count() === 0, 60), await bannerText(manager));
                await searchFor(win, manager, 'Feed');
                check('hang: Browse finds the feed\'s packages again', await until(win, () => packageRow(manager, 'Feed.Other').count().then(n => n > 0), 30), (await text(manager)).slice(0, 300));
                await openTab(win, manager, 'Updates');
                check('hang: Updates offers Feed.Lib 2.0.0', await until(win, async () => /Feed\.Lib[\s\S]{0,200}2\.0\.0/.test(await text(manager)), 60), (await text(manager)).slice(0, 300));
            });
        } finally { feed.close(); }
    });

    await part('slow', async () => {
        const { ws, feed } = await setup({ restore: true });
        feed.setFault({ delayMs: 20000 });
        try {
            await withCode(ws, async win => {
                const tree = await openSolutionExplorer(win);
                await settle(win, tree);
                const manager = await openNuGetManager(win);
                const took = await initialized(win, manager, 120);
                check('slow: a feed that answers after 20 s is waited for', took >= 0, `${took} s`);
                check('slow: no problem is shown for it', await banner(manager).count() === 0, await bannerText(manager));
                const searched = await searchFor(win, manager, 'Feed', 90);
                check('slow: Browse finds its packages', searched >= 0 && await packageRow(manager, 'Feed.Other').count() > 0, `${searched} s: ${(await text(manager)).slice(0, 300)}`);
            });
        } finally { feed.close(); }
    });

    await part('mixed', async () => {
        const { ws, feed, feedDir, sources } = await setup({ restore: true });
        const broken = await startFeed(feedDir, { fault: { status: 500 } });
        sources(add('Broken', broken.url) + add('Mirror', feed.httpsUrl) + add('Company', feed.url));
        try {
            await withCode(ws, async win => {
                const tree = await openSolutionExplorer(win);
                await settle(win, tree);
                const manager = await openNuGetManager(win);
                check('mixed: the manager has its lists', await initialized(win, manager, 75) >= 0);
                // The note comes with the complete lists, after the project files' ones (#199)
                await until(win, async () => /Broken answered/.test(await bannerText(manager)) && /Mirror TLS/.test(await bannerText(manager)), 60);
                const said = await bannerText(manager);
                check('mixed: the 500 is named in words', /Broken answered with an error \(HTTP 500\)/.test(said), said);
                check('mixed: the https on a port without TLS is named in words, without OpenSSL\'s dump', /Mirror TLS \(https\) failed: wrong version number/.test(said) && !/third_party|boringssl/.test(said), said);
                check('mixed: the working feed is not named', !/Company/.test(said), said);
                await searchFor(win, manager, 'Feed');
                check('mixed: Browse finds the working feed\'s packages', await until(win, () => packageRow(manager, 'Feed.Other').count().then(n => n > 0), 30), (await text(manager)).slice(0, 300));
                await openTab(win, manager, 'Updates');
                check('mixed: Updates offers Feed.Lib 2.0.0 from it', await until(win, async () => /Feed\.Lib[\s\S]{0,200}2\.0\.0/.test(await text(manager)), 60), (await text(manager)).slice(0, 300));
            });
        } finally { feed.close(); broken.close(); }
    });

    await part('credentials', async () => {
        const { ws, feed } = await setup({ restore: true });
        // The extension's first requests are refused (a token the feed's proxy had not seen yet), then the feed answers
        feed.setFault({ status: 401, times: 2, agent: /DotNet-Extension/ });
        try {
            await withCode(ws, async win => {
                const tree = await openSolutionExplorer(win);
                await settle(win, tree);
                const manager = await openNuGetManager(win);
                check('credentials: the manager has its lists', await initialized(win, manager, 75) >= 0);
                check('credentials: the 401 is said, naming the feed', !!await waitForToast(win, /'Company' needs credentials/, 30));
                // The lists of the project files come before the feed is asked (#199): wait for the extension's requests after the refused ones
                check('credentials: the feed was asked with the extension\'s requests refused first',
                    await until(win, async () => feed.requests.filter(r => /DotNet-Extension/.test(r.agent ?? '')).length > 2, 30), JSON.stringify(feed.requests.map(r => r.path)));
                // Refresh asks again: the lists are complete and nothing names the feed any more
                await manager.locator('span[title="Refresh"] button').click();
                check('credentials: after Refresh no problem is named', await until(win, async () => await initializing(manager).count() === 0 && await banner(manager).count() === 0, 60), await bannerText(manager));
                await openTab(win, manager, 'Updates');
                check('credentials: Updates offers Feed.Lib 2.0.0', await until(win, async () => /Feed\.Lib[\s\S]{0,200}2\.0\.0/.test(await text(manager)), 60), (await text(manager)).slice(0, 300));
            });
        } finally { feed.close(); }
    });

    await part('install', async () => {
        const { ws, feed } = await setup({ restore: true });
        try {
            await withCode(ws, async win => {
                const tree = await openSolutionExplorer(win);
                await settle(win, tree);
                const manager = await openNuGetManager(win);
                await initialized(win, manager, 75);
                await searchFor(win, manager, 'Feed.Other');
                await selectPackage(win, manager, 'Feed.Other');
                // The feed stops answering after the package was chosen: the install's restore waits for it
                feed.setFault({ hang: true });
                const started = Date.now();
                await button(manager, 'Install').click();
                check('install: the tree answers while the install waits for the feed', await treeUsable(win, tree));
                // dotnet add --no-restore, then a restore that waits for the feed (NuGet's timeouts, our 3 minute limit)
                const failed = await waitForToast(win, /Failed to install Feed\.Other/, 300);
                const said = (await failed?.innerText().catch(() => '') ?? '').replace(/\s+/g, ' ');
                check('install: it ends with a message (dotnet add\'s time limit, or NuGet giving up)', !!failed,
                    `${(Date.now() - started) / 1000} s; log: ${extensionLog(ws).filter(line => /PackageOperations|centralPackage|nugetMessageHandlers/.test(line)).slice(-12).join('\n')}`);
                check('install: the message says why: the source did not answer, not "Check logs"', /NU1301|did not finish in time|127\.0\.0\.1/.test(said) && !/Check logs/.test(said), said);
                // The reference was added before the restore (dotnet add --no-restore): the details offer Uninstall; either button works again
                const usable = async () => (await button(manager, 'Uninstall').isEnabled({ timeout: 1000 }).catch(() => false)) || (await button(manager, 'Install').isEnabled({ timeout: 1000 }).catch(() => false));
                check('install: the manager can be used again', await until(win, usable, 30));
            }, { args: DEBUG_LOG });
        } finally { feed.close(); }
    });

    await part('cancel', async () => {
        const { ws, feed } = await setup({ restore: true });
        const csproj = join(ws.folder, 'App', 'App.csproj');
        // The restore of this solution (its command line names the project), Linux and macOS: Windows has no pgrep
        const restoreRunning = () => process.platform !== 'win32'
            && (spawnSync('pgrep', ['-af', 'dotnet'], { encoding: 'utf8' }).stdout ?? '').split('\n').some(line => / restore /.test(line) && line.includes(ws.folder));
        try {
            await withCode(ws, async win => {
                const tree = await openSolutionExplorer(win);
                await settle(win, tree);
                const manager = await openNuGetManager(win);
                await initialized(win, manager, 75);
                await searchFor(win, manager, 'Feed.Other');
                await selectPackage(win, manager, 'Feed.Other');
                const before = readFileSync(csproj, 'utf8');
                // The feed stops answering: dotnet add writes the reference (--no-restore), then the restore waits for the feed
                feed.setFault({ hang: true });
                await button(manager, 'Install').click();
                check('cancel: the reference was written and the restore waits for the feed', await until(win, async () => readFileSync(csproj, 'utf8').includes('Feed.Other'), 60), readFileSync(csproj, 'utf8'));
                check('cancel: the progress notification says what runs', !!await waitForToast(win, /Installing Feed\.Other\.\.\./, 30));
                const cancel = manager.getByRole('button', { name: 'Cancel', exact: true });
                check('cancel: the manager offers Cancel while it runs', await until(win, async () => await cancel.isVisible().catch(() => false), 30), (await text(manager)).slice(0, 300));
                const started = Date.now();
                await cancel.click();
                const said = await waitForToast(win, /Installing Feed\.Other was cancelled; the project files are as they were\./, 30);
                check('cancel: Cancel ends the install at once and says so', !!said && (Date.now() - started) / 1000 < 30, `${(Date.now() - started) / 1000} s`);
                check('cancel: the project file is as it was before the install', await until(win, async () => readFileSync(csproj, 'utf8') === before, 30), readFileSync(csproj, 'utf8'));
                if (process.platform !== 'win32') {
                    check('cancel: no dotnet restore of the solution is left running', await until(win, async () => !restoreRunning(), 15),
                        spawnSync('pgrep', ['-af', 'dotnet'], { encoding: 'utf8' }).stdout);
                }
                check('cancel: no failure is reported for it', !await waitForToast(win, /Failed to install Feed\.Other/, 2));
                const usable = async () => (await cancel.count()) === 0 && await button(manager, 'Install').isEnabled({ timeout: 1000 }).catch(() => false);
                check('cancel: the manager can be used again, without Cancel', await until(win, usable, 30), (await text(manager)).slice(0, 300));
            }, { args: DEBUG_LOG });
        } finally { feed.close(); }
    });

    await part('nonet', async () => {
        // A network namespace with only a loopback (Linux, unprivileged user namespaces); elsewhere this part is not run
        const probe = spawnSync('unshare', ['-rn', 'true']);
        if (process.platform !== 'linux' || probe.status !== 0) {
            console.log(`SKIP  nonet: no network namespace here (${probe.error?.message ?? probe.stderr})`);
            return;
        }
        const child = spawn('unshare', ['-rn', 'sh', '-c', `ip link set lo up && exec "${process.execPath}" "${process.argv[1]}"`],
            { env: { ...process.env, SHINOBI_OFFLINE_NETNS: '1', PARTS: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '';
        for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { out += chunk; process.stdout.write(chunk); });
        const code = await new Promise(resolve => child.on('close', resolve));
        check('nonet: the check inside the network namespace passed', code === 0 && /PASS {2}nonet:/.test(out) && !/FAIL/.test(out), `exit ${code}`);
    });
} else {
    await part('nonet', async () => {
        const { ws, feed, sources } = await setup({ restore: true });
        feed.close();
        sources(add('nuget.org', 'https://api.nuget.org/v3/index.json') + add('Company', 'https://nuget.company.invalid/v3/index.json'));
        await withCode(ws, async win => {
            const tree = await openSolutionExplorer(win);
            await settle(win, tree);
            check('nonet: the tree is usable without a network', await treeUsable(win, tree), (await rows(tree)).map(row => row.name).join(' | '));
            const manager = await openNuGetManager(win);
            const took = await initialized(win, manager, 75);
            check('nonet: the manager has its lists at once', took >= 0 && took < 20, `${took} s`);
            await until(win, async () => /nuget\.org could not be reached/.test(await bannerText(manager)) && /Company could not be reached/.test(await bannerText(manager)), 20);
            const said = await bannerText(manager);
            check('nonet: nuget.org and the company host are named as not reachable', /nuget\.org could not be reached \(.*(ENOTFOUND|EAI_AGAIN)/.test(said) && /Company could not be reached/.test(said), said);
            const searched = await searchFor(win, manager, 'Newtonsoft');
            check('nonet: Browse ends at once and says why', searched >= 0 && searched < 10 && /Search failed: .*could not be reached/.test(await text(manager)), `${searched} s: ${(await text(manager)).slice(0, 300)}`);
        });
    });
}
