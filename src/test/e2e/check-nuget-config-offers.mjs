// manual-testing.md, the questions about a solution's NuGet config when it opens, on a small solution (App, net10.0) with a throwaway HOME:
// - legacy: a `.nuget/NuGet.Config` (Visual Studio's layout) naming a local feed that needs credentials (in that file), and no nuget.config: the
//   question at open; Not Now asks again at the next start, Don't Ask Again does not; before any move the NuGet manager shows the feed's packages
//   with that file's credentials (Browse, Installed, Updates); a build whose restore fails (NU1101) asks once; Copy leaves both files and
//   `dotnet restore` then finds the feed, Move leaves only nuget.config; never asked with a nuget.config next to the solution, nor with
//   shinobi.solution.offerNugetConfigMove off
// - v3: a NuGet.Config in the solution folder listing nuget.org by its V2 address (with a comment and another feed): the question at open; Not Now
//   asks again at the next start; Update writes https://api.nuget.org/v3/index.json and changes nothing else; https://www.nuget.org/api/v3/ is
//   asked about too, Don't Ask Again is remembered; a V2 address only in the user's NuGet.Config is not offered; shinobi.nuget.offerV3Migration
//   off asks nothing
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { prepareWorkspace, isolateHome, userNuGetConfig, sh, startFeed, check, part, openSolutionExplorer, openNuGetManager, settle, contextMenu,
    waitForToast, runCommand, screenshotFailure, appFramework } from './lib.mjs';
import { launch, until, openTab, search, packageRow, text } from './cpm-lib.mjs';

// The framework the apps target (frameworks.mjs: PW_TFM, else the SDK's own)
const tfm = appFramework();

const basic = (user, password) => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;

/** A workspace (throwaway HOME) whose folder holds only the solution Feeds.slnx with App referencing the given packages */
function appWorkspace(settings = {}, packages = []) {
    const ws = prepareWorkspace(settings);
    isolateHome(ws);
    for (const entry of readdirSync(ws.folder)) if (entry !== '.vscode') rmSync(join(ws.folder, entry), { recursive: true, force: true });
    mkdirSync(join(ws.folder, 'App'), { recursive: true });
    writeFileSync(join(ws.folder, 'Feeds.slnx'), '<Solution>\n  <Project Path="App/App.csproj" />\n</Solution>\n');
    writeFileSync(join(ws.folder, 'App', 'App.csproj'), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm}</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n${packages.map(([id, v]) => `    <PackageReference Include="${id}" Version="${v}" />\n`).join('')}  </ItemGroup>\n</Project>\n`);
    writeFileSync(join(ws.folder, 'App', 'Class1.cs'), 'namespace App; public class Class1 {}\n');
    return ws;
}

/** A notification: its toast, or (an information toast hides after some seconds) its row in the notification center */
async function notification(win, pattern, seconds = 40) {
    const toast = await waitForToast(win, pattern, seconds);
    if (toast) return toast;
    await runCommand(win, 'Notifications: Show Notifications');
    const item = win.locator('.notifications-center .notification-list-item').filter({ hasText: pattern }).first();
    return await item.waitFor({ timeout: 3000 }).then(() => item, () => undefined);
}

/** Whether no such notification came within the seconds (toasts watched, then the notification center) */
async function notAsked(win, pattern, seconds = 15) {
    if (await waitForToast(win, pattern, seconds)) return false;
    await runCommand(win, 'Notifications: Show Notifications');
    await win.waitForTimeout(800);
    const found = await win.locator('.notifications-center .notification-list-item').filter({ hasText: pattern }).count();
    await win.keyboard.press('Escape');
    return found === 0;
}

/** Starts VS Code on the workspace with the Solution Explorer loaded; `fn(win, tree)`; closes it */
async function session(ws, fn) {
    const { app, win } = await launch(ws);
    try {
        const tree = await openSolutionExplorer(win);
        await settle(win, tree);
        await fn(win, tree);
    } finally {
        await screenshotFailure(win);
        await app.close();
    }
}

const press = async (item, label) => { await item.getByRole('button', { name: label, exact: true }).click(); };

// ---- .nuget/NuGet.Config ----
const MOVE = /Move it to nuget\.config in the solution folder\?/;
const FAILED = /The restore or build failed\. If it is NU1101/;

/** Packs Secret.Lib 1.0.0 and 2.0.0 into a folder of the run; returns the folder */
async function secretPackages(work) {
    const lib = join(work, 'pkg-src');
    const feedDir = join(work, 'feed');
    mkdirSync(lib, { recursive: true });
    writeFileSync(join(lib, 'Pkg.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>${tfm}</TargetFramework><PackageId>Secret.Lib</PackageId><Authors>Me</Authors></PropertyGroup></Project>`);
    writeFileSync(join(lib, 'C.cs'), 'public class C {}');
    await sh({ folder: lib }, 'dotnet build -c Release --disable-build-servers -nologo -v q');
    for (const v of ['1.0.0', '2.0.0']) await sh({ folder: lib }, `dotnet pack --no-build -c Release --disable-build-servers -nologo -v q -p:Version=${v} -o "${feedDir}"`);
    return feedDir;
}

const legacyConfig = feed => `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <add key="Company" value="${feed.url}" allowInsecureConnections="true" />\n  </packageSources>\n  <packageSourceCredentials>\n    <Company>\n      <add key="Username" value="me" />\n      <add key="ClearTextPassword" value="team-token" />\n    </Company>\n  </packageSourceCredentials>\n</configuration>\n`;

/** A workspace whose solution has .nuget/NuGet.Config naming the feed */
function legacyWorkspace(feed, settings = {}) {
    const ws = appWorkspace(settings, [['Secret.Lib', '1.0.0']]);
    mkdirSync(join(ws.folder, '.nuget'), { recursive: true });
    writeFileSync(join(ws.folder, '.nuget', 'NuGet.Config'), legacyConfig(feed));
    return ws;
}

await part('legacy', async () => {
    const probe = prepareWorkspace({});
    const feedDir = await secretPackages(probe.work);
    const feed = await startFeed(feedDir, { authorize: req => req.headers.authorization === basic('me', 'team-token') });
    try {
        const ws = legacyWorkspace(feed);
        // As Visual Studio would have restored it (it reads .nuget/NuGet.Config)
        const restored = await sh(ws, 'dotnet restore Feeds.slnx --configfile .nuget/NuGet.Config --disable-build-servers');
        check('restored with --configfile, as Visual Studio would', !/error/i.test(restored), restored);
        await session(ws, async (win, tree) => {
            const asked = await notification(win, MOVE);
            check('opening the solution asks to move .nuget/NuGet.Config', !!asked);
            if (asked) await press(asked, 'Not Now');
            check('Not Now moves nothing', !existsSync(join(ws.folder, 'nuget.config')) && existsSync(join(ws.folder, '.nuget', 'NuGet.Config')));

            const manager = await openNuGetManager(win);
            await openTab(win, manager, 'Installed');
            check('before the move: Installed lists Secret.Lib', await until(win, async () => await packageRow(manager, 'Secret.Lib').count() > 0, 60), (await text(manager)).slice(0, 400));
            await openTab(win, manager, 'Updates');
            check('Updates offers Secret.Lib 2.0.0 (the feed, with the credentials of .nuget/NuGet.Config)', await until(win, async () => /Secret\.Lib[\s\S]{0,120}2\.0\.0/.test(await text(manager)), 60), (await text(manager)).slice(0, 400));
            await openTab(win, manager, 'Browse');
            await manager.getByLabel('Package source', { exact: true }).click();
            await manager.getByRole('option', { name: 'Company', exact: true }).click();
            await search(win, manager, 'Secret.Lib');
            check('Browse lists the feed (from that file) and finds Secret.Lib on it', await until(win, async () => await packageRow(manager, 'Secret.Lib').count() > 0, 30), (await text(manager)).slice(0, 400));
            check('the feed got the credentials of that file', feed.requests.some(r => r.authorization === basic('me', 'team-token')));

            // A build whose restore cannot find the package (dotnet does not read .nuget/NuGet.Config) asks once
            rmSync(join(ws.folder, 'App', 'obj'), { recursive: true, force: true });
            // from the package folder dotnet uses (Windows: not home\.nuget\packages unless NUGET_PACKAGES says so, run 50408482202)
            const globalPackages = (await sh(ws, 'dotnet nuget locals global-packages --list')).replace(/^[^:]*:\s*/, '').trim();
            rmSync(join(globalPackages, 'secret.lib'), { recursive: true, force: true });
            if (!globalPackages.startsWith(ws.work)) console.log(`NOTE  the package folder is outside the run's home: ${globalPackages}`);
            await runCommand(win, 'View: Close All Editors');
            await contextMenu(win, tree, 'Feeds', ['Build']);
            const failed = await notification(win, FAILED, 120);
            check('a failed build asks to move it', !!failed);
            if (failed) await press(failed, 'Not Now');
            await runCommand(win, 'Notifications: Clear All Notifications');
            await contextMenu(win, tree, 'Feeds', ['Build']);
            check('a second failed build does not ask again', await notAsked(win, FAILED, 60));
        });
        await session(ws, async win => {
            const again = await notification(win, MOVE);
            check('after Not Now: asked again at the next start', !!again);
            if (again) await press(again, "Don't Ask Again");
        });
        await session(ws, async win => {
            check('after Don\'t Ask Again: not asked at the next start', await notAsked(win, MOVE));
        });

        const copy = legacyWorkspace(feed);
        await session(copy, async win => {
            const asked = await notification(win, MOVE);
            if (asked) await press(asked, 'Copy');
            check('Copy: nuget.config written, .nuget/NuGet.Config kept', await until(win, async () => existsSync(join(copy.folder, 'nuget.config')), 10) && existsSync(join(copy.folder, '.nuget', 'NuGet.Config')),
                readdirSync(copy.folder).join(', '));
        });
        const after = await sh(copy, 'dotnet restore Feeds.slnx --disable-build-servers');
        check('then dotnet restore finds the feed', !/error/i.test(after) && existsSync(join(copy.folder, 'App', 'obj', 'project.assets.json')), after);

        const move = legacyWorkspace(feed);
        await session(move, async win => {
            const asked = await notification(win, MOVE);
            if (asked) await press(asked, 'Move');
            check('Move: only nuget.config is left', await until(win, async () => existsSync(join(move.folder, 'nuget.config')) && !existsSync(join(move.folder, '.nuget', 'NuGet.Config')), 10),
                readdirSync(move.folder).join(', '));
        });
        check('nuget.config has the feed and its credentials', /key="Company"/.test(readFileSync(join(move.folder, 'nuget.config'), 'utf8')) && /team-token/.test(readFileSync(join(move.folder, 'nuget.config'), 'utf8')));

        const both = legacyWorkspace(feed);
        writeFileSync(join(both.folder, 'nuget.config'), '<?xml version="1.0" encoding="utf-8"?>\n<configuration />\n');
        await session(both, async win => {
            check('with a nuget.config next to the solution: never asked', await notAsked(win, MOVE));
        });
        const off = legacyWorkspace(feed, { 'shinobi.solution.offerNugetConfigMove': false });
        await session(off, async win => {
            check('with shinobi.solution.offerNugetConfigMove off: not asked at open', await notAsked(win, MOVE));
        });
    } finally {
        feed.close();
    }
});

// ---- nuget.org by an old address ----
const OLD = /lists nuget\.org by an old address/;
const v2Config = (address, other) => `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <!-- The team's feeds; nuget.org as it was written in 2015 -->\n  <packageSources>\n    <add key="nuget.org" value="${address}" />\n    <!-- <add key="old" value="https://www.nuget.org/api/v2/" /> -->\n    <add key="Team" value="${other}" />\n  </packageSources>\n</configuration>\n`;

await part('v3', async () => {
    const ws = appWorkspace();
    const local = join(ws.work, 'team-packages');
    mkdirSync(local, { recursive: true });
    const file = join(ws.folder, 'NuGet.Config');
    const before = v2Config('https://www.nuget.org/api/v2/', local);
    writeFileSync(file, before);
    await session(ws, async win => {
        const asked = await notification(win, OLD);
        check('a V2 address of nuget.org in the solution\'s NuGet.Config: asked at open', !!asked);
        if (asked) await press(asked, 'Not Now');
        await win.waitForTimeout(1000); // deliberate: Not Now writes nothing, so there is no state to wait for; the file must still be as it was after it
        check('Not Now changes nothing', readFileSync(file, 'utf8') === before);
    });
    await session(ws, async win => {
        const again = await notification(win, OLD);
        check('after Not Now: asked again at the next start', !!again);
        if (again) await press(again, 'Update');
        const expected = before.replace('value="https://www.nuget.org/api/v2/" />\n    <!--', 'value="https://api.nuget.org/v3/index.json" />\n    <!--');
        check('Update writes the V3 address and nothing else (comments, the other feed, the commented V2 line stay)', await until(win, async () => readFileSync(file, 'utf8') === expected, 10), readFileSync(file, 'utf8'));
    });

    const v3 = appWorkspace();
    const v3File = join(v3.folder, 'nuget.config');
    writeFileSync(v3File, v2Config('https://www.nuget.org/api/v3/', local));
    await session(v3, async win => {
        const asked = await notification(win, OLD);
        check('https://www.nuget.org/api/v3/ is asked about too', !!asked);
        if (asked) await press(asked, "Don't Ask Again");
    });
    await session(v3, async win => {
        check('after Don\'t Ask Again: not asked at the next start', await notAsked(win, OLD));
        check('and the file is as it was', /https:\/\/www\.nuget\.org\/api\/v3\//.test(readFileSync(v3File, 'utf8')));
    });

    const user = appWorkspace();
    await sh(user, 'dotnet nuget list source'); // writes the user's NuGet.Config in the throwaway HOME
    const userFile = userNuGetConfig(join(user.work, 'home'));
    writeFileSync(userFile, v2Config('https://www.nuget.org/api/v2/', local));
    await session(user, async win => {
        check('a V2 address only in the user\'s NuGet.Config: not offered', await notAsked(win, OLD));
    });
    check('the user\'s file is untouched', /api\/v2\//.test(readFileSync(userFile, 'utf8')));

    const off = appWorkspace({ 'shinobi.nuget.offerV3Migration': false });
    writeFileSync(join(off.folder, 'NuGet.Config'), before);
    await session(off, async win => {
        check('with shinobi.nuget.offerV3Migration off: nothing asked', await notAsked(win, OLD));
    });
});
