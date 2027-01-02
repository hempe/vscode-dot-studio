// Side tour S-feeds (P4 of the chain migration): NuGet against local feeds on src/__fixtures__/central-packages/cpm (Central.slnx: App and
// OptOut with central versions, Legacy without CPM, Override with a VersionOverride, GlobalOnly, Packages.Extra.props imported), whose
// packages come from a local feed (cpm-lib.mjs's FEED: Newtonsoft.Json 13.0.1-13.0.3, Serilog 3.1.1 and 4.0.0, Polly 8.0.0-8.2.0,
// Microsoft.SourceLink.GitHub 8.0.0, Humanizer.Core), moved in nearly as the checks were (ctx.record keeps each old check(...)):
// - check-nuget-in-project-files.mjs' second half (S-feeds.2-S-feeds.4): Directory.Packages.props' underline, hover and quick fix, and
//   shinobi.nuget.checkForUpdates off;
// - check-nuget-block-updates.mjs (S-feeds.5-S-feeds.11): Block Updates / Allow Updates in every place a version is written, Update
//   Selected with a blocked package and a range, a multi-target project.
// The feed's packages are fakes of real ids (one library packed under each id and version). They must never reach the packages folder the
// chapters share (a later restore of the real package would get the fake): S-feeds.1 first restores the real ones of every id and version
// (and what they depend on) from nuget.org into it, so a restore from the feed finds them there and never extracts a fake.
// The fixture's nuget.config names no source yet (a folder that is not there: the first restore of the C# server asks nobody); S-feeds.1
// starts the feed and writes its address.
// - check-nuget-config-offers.mjs (S-feeds.13-S-feeds.20) and check-nuget-private-icons.mjs (S-feeds.21-S-feeds.25): the cpm solution makes
//   room for a small one in the same folder, "the next start" of the checks is a window reload (below).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fresh, quickOpen, recorded, tfm } from '../steps-lib.mjs';
import { runWith, writeWhenFree } from '../helpers/p4.mjs';
import { chainNuGetPackages } from '../runner/fixtures.mjs';

/** The tour's own packages folder (fakes of real ids must not reach the shared one) */
/** The packages folder the chain's runs share (fixtures.mjs): what S-feeds.14 and S-feeds.21 take out of it are the tour's own packages */
const PACKAGES = chainNuGetPackages();
const ENV = {};
const FEED = {
    'Newtonsoft.Json': ['13.0.1', '13.0.2', '13.0.3'],
    Serilog: ['3.1.1', '4.0.0'],
    Polly: ['8.0.0', '8.1.0', '8.2.0'],
    'Microsoft.SourceLink.GitHub': ['8.0.0'],
    'Humanizer.Core': ['2.14.1'],
};
const config = source => `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="Local" value="${source}" allowInsecureConnections="true" />\n  </packageSources>\n</configuration>\n`;
const read = (ctx, rel) => existsSync(ctx.at(rel)) ? readFileSync(ctx.at(rel), 'utf8') : '';
const cpmLib = () => import('../../cpm-lib.mjs');
/** `dotnet build` of the solution: what was written restores and builds */
const builds = async ctx => {
    const r = await runWith(ctx, 'dotnet', ['build', 'Central.slnx', '--disable-build-servers', '-nologo', '-v', 'q'], { env: ENV, seconds: 400 });
    return { ok: r.code === 0 && /Build succeeded/i.test(r.out) && !/ error /i.test(r.out), out: r.out.slice(-1500) };
};
/** The text spans of the editor drawn with a wavy underline */
const wavy = ctx => ctx.win.locator('.editor-group-container.active .editor-instance .view-lines span').evaluateAll(spans => spans
    .filter(span => !span.querySelector('span') && getComputedStyle(span).textDecorationStyle === 'wavy' && getComputedStyle(span).textDecorationLine.includes('underline'))
    .map(span => span.textContent));
/** Puts the cursor at the start of the first match of the text (Find, then Escape and Left) */
async function cursorAt(ctx, text) {
    const { win } = ctx;
    await win.keyboard.press('Control+f');
    await win.keyboard.type(text);
    await win.keyboard.press('Enter');
    await win.keyboard.press('Escape');
    await win.keyboard.press('ArrowLeft');
}
/** Opens a file of the workspace with Ctrl+P: its row picked by name (Enter took the row on top of the recent files before the filter
 *  had run: on Windows Legacy.csproj stayed the active editor, S-feeds.4), then waits until its tab is the active one (else throws) */
async function open(ctx, name) {
    await quickOpen(ctx, name);
    await ctx.win.locator('.editor-group-container.active .editor-instance .view-lines').first().waitFor({ timeout: 20000 });
}
/** The wavy spans, once all of `expected` are underlined (or after `seconds`) */
async function underlined(ctx, expected, seconds = 90) {
    let found = [];
    await ctx.waitFor(async () => { found = await wavy(ctx); return expected.every(text => found.includes(text)); }, seconds, 1000);
    return found;
}
/** The text of the hover over the last span with exactly this text (an underlined version is a span of its own) */
async function hoverOnSpan(ctx, text) {
    const { win } = ctx;
    const span = win.locator('.editor-group-container.active .editor-instance .view-lines span', { hasText: new RegExp(`^${text.replace(/\./g, '\\.')}$`) }).last();
    const box = await span.boundingBox();
    await win.mouse.move(box.x + 4, box.y + box.height / 2, { steps: 3 });
    let shown = '';
    await ctx.waitFor(async () => /available/.test(shown = (await win.locator('.monaco-hover:visible').allTextContents()).join(' | ')), 15, 500);
    await win.mouse.move(5, 500);
    await win.keyboard.press('Escape');
    return shown;
}
/** The text of the hover at the start of the first match of `text` (Ctrl+K Ctrl+I: a version without underline is no span of its own) */
async function hoverOn(ctx, text, until = /available/) {
    const { win } = ctx;
    // the mouse on the span that has the text (a version without underline shares its span with the quotes)
    const span = win.locator('.editor-group-container.active .editor-instance .view-lines span', { hasText: new RegExp(text.replace(/\./g, '\\.')) }).last();
    const box = await span.boundingBox().catch(() => null);
    let shown = '';
    if (box) {
        await win.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 3 });
        await ctx.waitFor(async () => until.test(shown = (await win.locator('.monaco-hover:visible').allTextContents()).join(' | ')), 10, 500);
        await win.mouse.move(5, 500);
        if (until.test(shown)) return shown;
    }
    await win.locator('.editor-group-container.active .editor-instance .view-lines').first().click();
    await cursorAt(ctx, text);
    await win.keyboard.press('ArrowRight');
    for (let i = 0; i < 10 && !until.test(shown); i++) {
        await win.keyboard.press('Control+k');
        await win.keyboard.press('Control+i');
        await ctx.waitFor(async () => until.test(shown = (await win.locator('.monaco-hover:visible').allTextContents()).join(' | ')), 3, 500);
    }
    await win.keyboard.press('Escape');
    return shown;
}
const quickFixes = async ctx => (await ctx.win.locator('.action-widget .monaco-list-row').allTextContents()).map(text => text.trim());
/** "<selected tab> / <selected row>" of the NuGet manager */
const landedOn = async manager => {
    const tab = (await manager?.locator('[role="tab"][aria-selected="true"]').first().innerText().catch(() => '') ?? '').trim();
    const row = (await manager?.locator('[role="option"][aria-selected="true"]').first().innerText().catch(() => '') ?? '').trim();
    return `${tab} / ${row}`;
};
/** The labels of a package row's context menu (closed again) */
async function rowMenu(ctx, row) {
    const { win } = ctx;
    await row.click({ button: 'right' });
    const menu = win.locator('.context-view .monaco-menu:visible').first();
    await menu.waitFor({ timeout: 8000 });
    const labels = (await menu.locator('.action-item .action-label').allInnerTexts()).map(label => label.trim()).filter(Boolean);
    await win.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden', timeout: 5000 }).catch(() => {});
    return labels;
}
/** The ids listed on the Updates tab */
const updateIds = async manager => (await manager.locator('[role="option"] span[style*="font-weight: 500"]').allInnerTexts()).map(id => id.trim());
/**
 * Answers a question when one comes (a change that reaches several projects asks; one project does not): until the question shows or
 * `done()` (the change is written, which a question would come before). Waiting for the question alone ran its 5 s on every change that
 * rightly asks nothing (6x in S-feeds.8-.11, 2026-12-30)
 */
async function answerIfAsked(ctx, label, done, seconds = 30) {
    const box = ctx.win.locator('.monaco-dialog-box');
    await ctx.waitFor(async () => await box.isVisible().catch(() => false) || !!await Promise.resolve().then(done).catch(() => false), seconds, 250);
    const question = await box.isVisible().catch(() => false) ? await ctx.L.modal(ctx.win, 2) : undefined;
    if (question) await question.press(label);
    return question;
}
/** The end of a part: notifications and editors gone */
async function tidy(ctx) {
    await ctx.L.clearToasts(ctx.win);
    await fresh(ctx);
}

// ---- check-nuget-config-offers.mjs (S-feeds.13-S-feeds.24) and check-nuget-private-icons.mjs (S-feeds.25-S-feeds.29) ----
// The checks started VS Code once per question on a workspace of their own; here the cpm solution makes room for a small one (App in
// Feeds.slnx, then Icons.slnx) in the same folder, and "the next start" is a window reload. The questions are remembered per workspace
// (Don't Ask Again), so the order differs from the checks': every case that must still be asked comes before the Don't Ask Again.

const basic = (user, password) => `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`;
const MOVE = /Move it to nuget\.config in the solution folder\?/;
const FAILED = /The restore or build failed\. If it is NU1101/;
const OLD = /lists nuget\.org by an old address/;
const CPM_FILES = ['Central.slnx', 'App', 'GlobalOnly', 'Legacy', 'OptOut', 'Override', 'Directory.Packages.props', 'Packages.Extra.props', 'nuget.config'];
const legacyConfig = url => `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <add key="Company" value="${url}" allowInsecureConnections="true" />\n  </packageSources>\n  <packageSourceCredentials>\n    <Company>\n      <add key="Username" value="me" />\n      <add key="ClearTextPassword" value="team-token" />\n    </Company>\n  </packageSourceCredentials>\n</configuration>\n`;
const v2Config = (address, other) => `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <!-- The team's feeds; nuget.org as it was written in 2015 -->\n  <packageSources>\n    <add key="nuget.org" value="${address}" />\n    <!-- <add key="old" value="https://www.nuget.org/api/v2/" /> -->\n    <add key="Team" value="${other}" />\n  </packageSources>\n</configuration>\n`;
/** The workspace's settings file written whole */
const settings = (ctx, values) => writeWhenFree(ctx, '.vscode/settings.json', `${JSON.stringify({ 'shinobi.solutionExplorer.previewSelectedItems': false, ...values }, null, 2)}\n`);
/** Developer: Reload Window, as the next start of VS Code on the workspace; the Solution Explorer loaded again */
async function reload(ctx) {
    return (ctx.phase ?? ((kind, fn) => fn()))('reload', () => reloadUntimed(ctx), { what: 'Developer: Reload Window' });
}
async function reloadUntimed(ctx) {
    const { win, L } = ctx;
    await fresh(ctx);
    await L.runCommand(win, 'Developer: Reload Window');
    await ctx.waitFor(async () => await win.locator('.monaco-workbench').count() > 0, 60);
    const tree = await ctx.tree();
    await L.settle(win, tree);
    return tree;
}
/** A notification: its toast, or (an information toast hides after some seconds) its row in the notification center */
async function notification(ctx, pattern, seconds = 40) {
    const { win, L } = ctx;
    const toast = await L.waitForToast(win, pattern, seconds);
    if (toast) return toast;
    await L.runCommand(win, 'Notifications: Show Notifications');
    const item = win.locator('.notifications-center .notification-list-item').filter({ hasText: pattern }).first();
    return await item.waitFor({ timeout: 3000 }).then(() => item, () => undefined);
}
/** Whether no such notification came within the seconds (toasts watched, then the notification center). The callers start it once
 *  the thing that would ask is over: after reload(), whose tree is drawn once the solution is open, and the offers are made right when it
 *  opens (solutionSession.ts, before the tree's data); after a build, once the extension logged its end (the failed-build offer is made in
 *  the same task-end event). 3 s: where the extension asks, the question came within 2 s of the reload or build (S-feeds.14-20,
 *  2026-12-26); 8 s ran out 6x a run (48 s, 2026-12-30) */
async function notAsked(ctx, pattern, seconds = 3) {
    const { win, L } = ctx;
    if (await L.waitForToast(win, pattern, seconds)) return false;
    await L.runCommand(win, 'Notifications: Show Notifications');
    const center = win.locator('.notifications-center');
    await center.waitFor({ timeout: 3000 }).catch(() => {});
    const found = await center.locator('.notification-list-item').filter({ hasText: pattern }).count();
    await win.keyboard.press('Escape');
    return found === 0;
}
/** How many builds the extension's log says have ended in this window ("[UpToDate] Build of Feeds.slnx ended (exit code 1)") */
const buildsEnded = async ctx => (await cpmLib()).extensionLog(ctx.ws).filter(line => /\] Build of .* ended \(exit code/.test(line)).length;
const press = async (item, label) => { await item.getByRole('button', { name: label, exact: true }).click(); };
/** Deletes what the workspace has but .vscode (and .git, the runner's) */
async function emptyWorkspace(ctx, names) {
    const { removeWhenFree } = await import('../helpers/p4.mjs');
    for (const name of names) await removeWhenFree(ctx, ctx.at(name));
}
/** The App of Feeds.slnx and Icons.slnx: one project referencing the packages */
const appProject = packages => `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>${tfm()}</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n${packages.map(([id, v]) => `    <PackageReference Include="${id}" Version="${v}" />\n`).join('')}  </ItemGroup>\n</Project>\n`;
/** The legacy layout: .nuget/NuGet.Config naming the company feed (with its credentials), no nuget.config */
async function legacyLayout(ctx) {
    mkdirSync(ctx.at('.nuget'), { recursive: true });
    await writeWhenFree(ctx, '.nuget/NuGet.Config', legacyConfig(ctx.state.company.url));
}

const OFFERS_AND_ICONS = [
    {
        id: 'S-feeds.13', title: 'Feeds.slnx (App with Secret.Lib 1.0.0) whose .nuget/NuGet.Config names a feed that needs credentials, as Visual Studio\'s layout; restored with --configfile; the window reloaded', budget: 480,
        tour: {
            do: 'Pack Secret.Lib 1.0.0 and 2.0.0 onto a feed that needs credentials; replace the solution by **Feeds.slnx** with App (Secret.Lib 1.0.0) and **.nuget/NuGet.Config** naming the feed with its credentials; `dotnet restore --configfile .nuget/NuGet.Config`; **Developer: Reload Window**.',
            expect: 'The restore with the config file works, as Visual Studio\'s would.',
            doc: 'docs/nuget.md',
        },
        run: async ctx => {
            await fresh(ctx);
            const work = ctx.at('..', 's-feeds-offers');
            const lib = join(work, 'pkg-src');
            const feedDir = join(work, 'feed');
            mkdirSync(lib, { recursive: true });
            mkdirSync(feedDir, { recursive: true });
            writeFileSync(join(lib, 'Pkg.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>${tfm()}</TargetFramework><PackageId>Secret.Lib</PackageId><Authors>Me</Authors></PropertyGroup></Project>`);
            writeFileSync(join(lib, 'C.cs'), 'public class C {}');
            await runWith(ctx, 'dotnet', ['build', '-c', 'Release', '--disable-build-servers', '-nologo', '-v', 'q'], { env: ENV, cwd: lib, seconds: 300 });
            for (const v of ['1.0.0', '2.0.0']) await runWith(ctx, 'dotnet', ['pack', '--no-build', '-c', 'Release', '--disable-build-servers', '-nologo', '-v', 'q', `-p:Version=${v}`, '-o', feedDir], { env: ENV, cwd: lib, seconds: 120 });
            ctx.state.company?.close();
            ctx.state.company = await ctx.L.startFeed(feedDir, { authorize: req => req.headers.authorization === basic('me', 'team-token') });
            await emptyWorkspace(ctx, CPM_FILES);
            mkdirSync(ctx.at('App'), { recursive: true });
            await writeWhenFree(ctx, 'Feeds.slnx', '<Solution>\n  <Project Path="App/App.csproj" />\n</Solution>\n');
            await writeWhenFree(ctx, 'App/App.csproj', appProject([['Secret.Lib', '1.0.0']]));
            await writeWhenFree(ctx, 'App/Class1.cs', 'namespace App; public class Class1 {}\n');
            await settings(ctx, {});
            await legacyLayout(ctx);
            // as Visual Studio would have restored it (it reads .nuget/NuGet.Config)
            const restored = await runWith(ctx, 'dotnet', ['restore', 'Feeds.slnx', '--configfile', '.nuget/NuGet.Config', '--disable-build-servers'], { env: ENV, seconds: 300 });
            ctx.record('restored-with-configfile-as-visual-studio-would', restored.code === 0 && !/error/i.test(restored.out), restored.out.slice(-600));
            ctx.state.tree = await reload(ctx);
        },
        expect: recorded(['restored-with-configfile-as-visual-studio-would']),
    },
    {
        id: 'S-feeds.14', title: '.nuget/NuGet.Config: asked at open, Not Now moves nothing; the manager uses its feed and credentials; a failed build asks once', budget: 480,
        tour: {
            do: 'Answer **Not Now**; open the solution\'s NuGet manager: **Installed**, **Updates**, **Browse** with Company; delete App/obj and Secret.Lib from the packages folder, **Build** the solution twice.',
            expect: 'The question to move it comes at open; nothing moves; Secret.Lib is listed, 2.0.0 offered, found on Company, with the file\'s credentials; the first failed build asks to move it (NU1101), the second does not.',
            doc: 'docs/nuget.md',
        },
        run: async ctx => {
            const { win, L } = ctx;
            const { openTab, packageRow, search, text, until } = await cpmLib();
            const asked = await notification(ctx, MOVE);
            ctx.record('opening-the-solution-asks-to-move-nuget-nuget-config', !!asked);
            if (asked) await press(asked, 'Not Now');
            ctx.record('not-now-moves-nothing', !existsSync(ctx.at('nuget.config')) && existsSync(ctx.at('.nuget', 'NuGet.Config')));

            const manager = await L.openNuGetManager(win);
            await openTab(win, manager, 'Installed');
            ctx.record('before-the-move-installed-lists-secret-lib', await until(win, async () => await packageRow(manager, 'Secret.Lib').count() > 0, 60), (await text(manager)).slice(0, 400));
            await openTab(win, manager, 'Updates');
            ctx.record('updates-offers-secret-lib-2-0-0', await until(win, async () => /Secret\.Lib[\s\S]{0,120}2\.0\.0/.test(await text(manager)), 60), (await text(manager)).slice(0, 400));
            await openTab(win, manager, 'Browse');
            await manager.getByLabel('Package source', { exact: true }).click();
            await manager.getByRole('option', { name: 'Company', exact: true }).click();
            await search(win, manager, 'Secret.Lib');
            ctx.record('browse-lists-the-feed-and-finds-secret-lib-on-it', await until(win, async () => await packageRow(manager, 'Secret.Lib').count() > 0, 30), (await text(manager)).slice(0, 400));
            ctx.record('the-feed-got-the-credentials-of-that-file', ctx.state.company.requests.some(r => r.authorization === basic('me', 'team-token')));

            // a build whose restore cannot find the package (dotnet does not read .nuget/NuGet.Config) asks once
            const { removeWhenFree } = await import('../helpers/p4.mjs');
            await removeWhenFree(ctx, ctx.at('App', 'obj'));
            await removeWhenFree(ctx, join(PACKAGES, 'secret.lib'));
            await fresh(ctx);
            const tree = await ctx.tree();
            await L.contextMenu(win, tree, 'Feeds', ['Build']);
            const failed = await notification(ctx, FAILED, 120);
            ctx.record('a-failed-build-asks-to-move-it', !!failed);
            if (failed) await press(failed, 'Not Now');
            await L.runCommand(win, 'Notifications: Clear All Notifications');
            const ended = await buildsEnded(ctx);
            await L.contextMenu(win, tree, 'Feeds', ['Build']);
            // the offer comes with the build's end (onDidEndTaskProcess, where the extension also logs "Build of ... ended"): until that
            // line, then notAsked's short look (20 s after Build ran out each run, 2026-12-30; the first failed build asked within 2 s)
            const over = await ctx.waitFor(async () => await buildsEnded(ctx) > ended, 120, 500);
            ctx.record('a-second-failed-build-does-not-ask-again', over && await notAsked(ctx, FAILED), over ? '' : 'the second build did not end within 120 s');
        },
        expect: recorded(['opening-the-solution-asks-to-move-nuget-nuget-config', 'not-now-moves-nothing', 'before-the-move-installed-lists-secret-lib', 'updates-offers-secret-lib-2-0-0',
            'browse-lists-the-feed-and-finds-secret-lib-on-it', 'the-feed-got-the-credentials-of-that-file', 'a-failed-build-asks-to-move-it', 'a-second-failed-build-does-not-ask-again']),
    },
    {
        id: 'S-feeds.15', title: 'After Not Now asked again at the next start; Copy writes nuget.config and keeps .nuget/NuGet.Config; dotnet restore then finds the feed', budget: 300,
        tour: { do: '**Developer: Reload Window**; answer **Copy**; `dotnet restore`.', expect: 'Asked again; nuget.config written, .nuget/NuGet.Config kept; the restore finds the feed.', doc: 'docs/nuget.md' },
        run: async ctx => {
            await reload(ctx);
            const asked = await notification(ctx, MOVE);
            ctx.record('after-not-now-asked-again-at-the-next-start', !!asked);
            if (asked) await press(asked, 'Copy');
            const { readdirSync } = await import('node:fs');
            ctx.record('copy-nuget-config-written-nuget-nuget-config-kept', await ctx.waitFor(() => existsSync(ctx.at('nuget.config')), 10) && existsSync(ctx.at('.nuget', 'NuGet.Config')), readdirSync(ctx.at('')).join(', '));
            const after = await runWith(ctx, 'dotnet', ['restore', 'Feeds.slnx', '--disable-build-servers'], { env: ENV, seconds: 300 });
            ctx.record('then-dotnet-restore-finds-the-feed', after.code === 0 && !/error/i.test(after.out) && existsSync(ctx.at('App', 'obj', 'project.assets.json')), after.out.slice(-600));
        },
        expect: recorded(['after-not-now-asked-again-at-the-next-start', 'copy-nuget-config-written-nuget-nuget-config-kept', 'then-dotnet-restore-finds-the-feed']),
    },
    {
        id: 'S-feeds.16', title: 'Without nuget.config asked again; Move leaves only nuget.config, with the feed and its credentials', budget: 240,
        tour: { do: 'Delete nuget.config; **Developer: Reload Window**; answer **Move**.', expect: 'Only nuget.config is left, with Company and its credentials.', doc: 'docs/nuget.md' },
        run: async ctx => {
            const { removeWhenFree } = await import('../helpers/p4.mjs');
            await removeWhenFree(ctx, ctx.at('nuget.config'));
            await reload(ctx);
            const asked = await notification(ctx, MOVE);
            if (asked) await press(asked, 'Move');
            const { readdirSync } = await import('node:fs');
            ctx.record('move-only-nuget-config-is-left', await ctx.waitFor(() => existsSync(ctx.at('nuget.config')) && !existsSync(ctx.at('.nuget', 'NuGet.Config')), 10), readdirSync(ctx.at('')).join(', '));
            ctx.record('nuget-config-has-the-feed-and-its-credentials', /key="Company"/.test(read(ctx, 'nuget.config')) && /team-token/.test(read(ctx, 'nuget.config')), read(ctx, 'nuget.config'));
        },
        expect: recorded(['move-only-nuget-config-is-left', 'nuget-config-has-the-feed-and-its-credentials']),
    },
    {
        id: 'S-feeds.17', title: 'Never asked with a nuget.config next to the solution, nor with shinobi.solution.offerNugetConfigMove off; Don\'t Ask Again is remembered', budget: 360,
        tour: {
            do: 'Put .nuget/NuGet.Config back beside an empty nuget.config, reload; delete nuget.config and set **shinobi.solution.offerNugetConfigMove** to false, reload; set it back, reload, answer **Don\'t Ask Again**; reload.',
            expect: 'Not asked, not asked, asked, then not asked again.',
            doc: 'docs/settings.md',
        },
        run: async ctx => {
            const { removeWhenFree } = await import('../helpers/p4.mjs');
            await legacyLayout(ctx);
            await writeWhenFree(ctx, 'nuget.config', '<?xml version="1.0" encoding="utf-8"?>\n<configuration />\n');
            await reload(ctx);
            ctx.record('with-a-nuget-config-next-to-the-solution-never-asked', await notAsked(ctx, MOVE));
            await removeWhenFree(ctx, ctx.at('nuget.config'));
            await settings(ctx, { 'shinobi.solution.offerNugetConfigMove': false });
            await reload(ctx);
            ctx.record('with-offernugetconfigmove-off-not-asked-at-open', await notAsked(ctx, MOVE));
            await settings(ctx, {});
            await reload(ctx);
            const again = await notification(ctx, MOVE);
            if (again) await press(again, "Don't Ask Again");
            await reload(ctx);
            ctx.record('after-don-t-ask-again-not-asked-at-the-next-start', !!again && await notAsked(ctx, MOVE), `asked before: ${!!again}`);
            await removeWhenFree(ctx, ctx.at('.nuget'));
        },
        expect: recorded(['with-a-nuget-config-next-to-the-solution-never-asked', 'with-offernugetconfigmove-off-not-asked-at-open', 'after-don-t-ask-again-not-asked-at-the-next-start']),
    },
    {
        id: 'S-feeds.18', title: 'A V2 address of nuget.org in the solution\'s NuGet.Config: asked at open, Not Now changes nothing; asked again, Update writes the V3 address only', budget: 300,
        tour: {
            do: 'Write **NuGet.Config** with nuget.org at https://www.nuget.org/api/v2/ (with a comment and another feed); reload, **Not Now**; reload, **Update**.',
            expect: 'Asked both times; Not Now leaves the file; Update writes https://api.nuget.org/v3/index.json and nothing else.',
            doc: 'docs/nuget.md',
        },
        run: async ctx => {
            const local = join(ctx.at('..', 's-feeds-offers'), 'team-packages');
            mkdirSync(local, { recursive: true });
            const before = v2Config('https://www.nuget.org/api/v2/', local);
            await writeWhenFree(ctx, 'NuGet.Config', before);
            await reload(ctx);
            const asked = await notification(ctx, OLD);
            ctx.record('a-v2-address-in-the-solution-nuget-config-asked-at-open', !!asked);
            if (asked) await press(asked, 'Not Now');
            // Not Now writes nothing (no state to wait for): the file must still be as it was a moment later
            await ctx.waitFor(() => read(ctx, 'NuGet.Config') !== before, 1, 250);
            ctx.record('not-now-changes-nothing', read(ctx, 'NuGet.Config') === before);
            await reload(ctx);
            const again = await notification(ctx, OLD);
            ctx.record('after-not-now-asked-again-at-the-next-start', !!again);
            if (again) await press(again, 'Update');
            const expected = before.replace('value="https://www.nuget.org/api/v2/" />\n    <!--', 'value="https://api.nuget.org/v3/index.json" />\n    <!--');
            ctx.record('update-writes-the-v3-address-and-nothing-else', await ctx.waitFor(() => read(ctx, 'NuGet.Config') === expected, 10), read(ctx, 'NuGet.Config'));
        },
        expect: recorded(['a-v2-address-in-the-solution-nuget-config-asked-at-open', 'not-now-changes-nothing', 'after-not-now-asked-again-at-the-next-start', 'update-writes-the-v3-address-and-nothing-else']),
    },
    {
        id: 'S-feeds.19', title: 'A V2 address only in the user\'s NuGet.Config is not offered (the file untouched); with shinobi.nuget.offerV3Migration off nothing is asked', budget: 300,
        tour: { do: 'Move the V2 address into the user\'s NuGet.Config, reload; put it back into the solution\'s with **shinobi.nuget.offerV3Migration** false, reload.', expect: 'Not asked either time; the user\'s file keeps its V2 address.', doc: 'docs/settings.md' },
        run: async ctx => {
            const { removeWhenFree } = await import('../helpers/p4.mjs');
            const local = join(ctx.at('..', 's-feeds-offers'), 'team-packages');
            await removeWhenFree(ctx, ctx.at('NuGet.Config'));
            await runWith(ctx, 'dotnet', ['nuget', 'list', 'source'], { env: ENV }); // writes the user's NuGet.Config in the tour's HOME
            const userFile = ctx.L.userNuGetConfig(join(ctx.ws.work, 'home'));
            ctx.state.userConfigBefore = read(ctx, userFile);
            writeFileSync(userFile, v2Config('https://www.nuget.org/api/v2/', local));
            try {
                await reload(ctx);
                ctx.record('a-v2-address-only-in-the-user-nuget-config-not-offered', await notAsked(ctx, OLD));
                ctx.record('the-user-file-is-untouched', /api\/v2\//.test(readFileSync(userFile, 'utf8')));
            } finally {
                writeFileSync(userFile, ctx.state.userConfigBefore || '<?xml version="1.0" encoding="utf-8"?>\n<configuration />\n');
            }
            await writeWhenFree(ctx, 'NuGet.Config', v2Config('https://www.nuget.org/api/v2/', local));
            await settings(ctx, { 'shinobi.nuget.offerV3Migration': false });
            await reload(ctx);
            ctx.record('with-offerv3migration-off-nothing-asked', await notAsked(ctx, OLD));
            await settings(ctx, {});
            await removeWhenFree(ctx, ctx.at('NuGet.Config'));
        },
        expect: recorded(['a-v2-address-only-in-the-user-nuget-config-not-offered', 'the-user-file-is-untouched', 'with-offerv3migration-off-nothing-asked']),
    },
    {
        id: 'S-feeds.20', title: 'https://www.nuget.org/api/v3/ is asked about too; Don\'t Ask Again is remembered at the next start, the file as it was', budget: 240,
        tour: { do: 'Write **nuget.config** with nuget.org at https://www.nuget.org/api/v3/; reload, **Don\'t Ask Again**; reload.', expect: 'Asked once, then not; the file keeps its address.', doc: 'docs/nuget.md' },
        run: async ctx => {
            const local = join(ctx.at('..', 's-feeds-offers'), 'team-packages');
            await writeWhenFree(ctx, 'nuget.config', v2Config('https://www.nuget.org/api/v3/', local));
            await reload(ctx);
            const asked = await notification(ctx, OLD);
            ctx.record('https-www-nuget-org-api-v3-is-asked-about-too', !!asked);
            if (asked) await press(asked, "Don't Ask Again");
            await reload(ctx);
            ctx.record('after-don-t-ask-again-not-asked-at-the-next-start', await notAsked(ctx, OLD));
            ctx.record('and-the-file-is-as-it-was', /https:\/\/www\.nuget\.org\/api\/v3\//.test(read(ctx, 'nuget.config')));
        },
        expect: recorded(['https-www-nuget-org-api-v3-is-asked-about-too', 'after-don-t-ask-again-not-asked-at-the-next-start', 'and-the-file-is-as-it-was']),
    },
];

// check-nuget-private-icons.mjs (#200, #201): two local feeds, `nuget.org` (a stand-in reached at http://api.nuget.org:<port>: the extension
// knows nuget.org by that host name; only the forward proxy, VS Code's `http.proxy`, knows where it is) with Public.Lib, and `Company`
// (127.0.0.1) with Company.Icons and Company.Other, both with an embedded icon and README. The window's own requests to nuget.org are
// recorded by a Playwright route, which answers Public.Lib's icon.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const STAND_IN = 'api.nuget.org';
/** A forward proxy for http requests (absolute form): `api.nuget.org` goes to 127.0.0.1, 127.0.0.1 stays; every other host gets 502 */
async function startProxy() {
    const { createServer, request } = await import('node:http');
    const log = [];
    const server = createServer((req, res) => {
        let url;
        try { url = new URL(req.url); } catch { res.statusCode = 400; res.end(); return; }
        log.push({ host: url.hostname, path: url.pathname + url.search, agent: req.headers['user-agent'] ?? '' });
        const address = url.hostname === STAND_IN ? '127.0.0.1' : url.hostname === '127.0.0.1' ? '127.0.0.1' : undefined;
        if (!address) { res.statusCode = 502; res.end(); return; }
        const headers = { ...req.headers };
        delete headers['proxy-connection'];
        const upstream = request({ hostname: address, port: url.port || 80, path: url.pathname + url.search, method: req.method, headers }, answer => {
            res.writeHead(answer.statusCode ?? 502, answer.headers);
            answer.pipe(res);
        });
        upstream.on('error', () => { if (!res.headersSent) res.statusCode = 502; res.end(); });
        req.on('error', () => upstream.destroy());
        res.on('error', () => undefined);
        req.pipe(upstream);
    });
    // https (CONNECT) is refused: nothing goes out (a client that resets the refused tunnel, as Windows does, is no failure)
    server.on('connect', (req, socket) => {
        socket.on('error', () => undefined);
        log.push({ host: req.url, path: 'CONNECT', agent: req.headers['user-agent'] ?? '' });
        socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n');
    });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    return { url: `http://127.0.0.1:${server.address().port}`, log, close: () => { server.closeAllConnections?.(); server.close(); } };
}
/** Packs a netstandard2.0 library for each id into `out`; `embedded`: with an icon and a README in the package */
async function packIcons(ctx, work, name, out, ids, embedded) {
    const lib = join(work, name);
    mkdirSync(lib, { recursive: true });
    mkdirSync(out, { recursive: true });
    writeFileSync(join(lib, 'Pkg.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework><Authors>Author</Authors><Description>A package</Description>${embedded
        ? '<PackageIcon>icon.png</PackageIcon><PackageReadmeFile>README.md</PackageReadmeFile></PropertyGroup><ItemGroup><None Include="icon.png" Pack="true" PackagePath="\\" /><None Include="README.md" Pack="true" PackagePath="\\" /></ItemGroup>'
        : '</PropertyGroup>'}</Project>`);
    writeFileSync(join(lib, 'C.cs'), 'public class C {}');
    writeFileSync(join(lib, 'icon.png'), PNG);
    writeFileSync(join(lib, 'README.md'), '# Company package\n\nRead me from the private package.\n');
    await runWith(ctx, 'dotnet', ['build', '-c', 'Release', '--disable-build-servers', '-nologo', '-v', 'q'], { env: ENV, cwd: lib, seconds: 300 });
    for (const id of ids) {
        const said = await runWith(ctx, 'dotnet', ['pack', '--no-build', '-c', 'Release', '--disable-build-servers', '-nologo', '-v', 'q', `-p:PackageId=${id}`, '-p:Version=1.0.0', '-o', out], { env: ENV, cwd: lib, seconds: 120 });
        if (!existsSync(join(out, `${id}.1.0.0.nupkg`))) ctx.note(`pack ${id} said: ${said.out.slice(-400)}`);
    }
}
/** The icon the list shows for the package: its address (data: URLs cut) and whether it loaded */
const iconOf = (manager, id) => manager.locator(`img[alt="${id} icon"]`).first()
    .evaluate(img => ({ src: img.src.startsWith('data:') ? img.src.slice(0, 22) : img.src, loaded: img.complete && img.naturalWidth > 0 }), undefined, { timeout: 1000 })
    .catch(() => ({ src: '', loaded: false }));
/**
 * Icons.slnx (App with Company.Icons and Public.Lib), the company feed, the nuget.org stand-in and the proxy (new ones each time: fresh
 * request logs), restored through it, VS Code's http.proxy set and the window reloaded. `mapping`: a Package Source Mapping (nuget.org:
 * Public.*, Company: Company.*)
 */
async function prepareIcons(ctx, mapping) {
    const work = ctx.at('..', 's-feeds-icons');
    const { removeWhenFree } = await import('../helpers/p4.mjs');
    await fresh(ctx);
    for (const name of ['company', 'nugetOrg', 'proxy']) ctx.state.icons?.[name]?.close();
    await emptyWorkspace(ctx, ['Feeds.slnx', 'Icons.slnx', 'App', 'nuget.config', 'NuGet.Config', '.nuget']);
    // a fresh packages folder for these packages: a restored one's icon is read from there (#200), the request logs start empty
    for (const id of ['company.icons', 'company.other', 'public.lib']) await removeWhenFree(ctx, join(PACKAGES, id));
    mkdirSync(ctx.at('App'), { recursive: true });
    await settings(ctx, { 'shinobi.nuget.offerV3Migration': false });
    await writeWhenFree(ctx, 'Icons.slnx', '<Solution>\n  <Project Path="App/App.csproj" />\n</Solution>\n');
    await writeWhenFree(ctx, 'App/App.csproj', appProject([['Company.Icons', '1.0.0'], ['Public.Lib', '1.0.0']]));
    await writeWhenFree(ctx, 'App/Class1.cs', 'namespace App; public class Class1 {}\n');
    const privateDir = join(work, 'company-feed');
    const publicDir = join(work, 'nuget-org-feed');
    if (!existsSync(join(privateDir, 'Company.Other.1.0.0.nupkg'))) await packIcons(ctx, work, 'company-src', privateDir, ['Company.Icons', 'Company.Other'], true);
    if (!existsSync(join(publicDir, 'Public.Lib.1.0.0.nupkg'))) await packIcons(ctx, work, 'public-src', publicDir, ['Public.Lib'], false);
    const company = await ctx.L.startFeed(privateDir, { description: id => `${id} of the company` });
    const nugetOrg = await ctx.L.startFeed(publicDir, { nugetOrg: true, origin: port => `http://${STAND_IN}:${port}`, description: id => `${id} of nuget.org` });
    const proxy = await startProxy();
    ctx.state.icons = { company, nugetOrg, proxy };
    // nuget.org first, as NuGet's default config lists it
    await writeWhenFree(ctx, 'nuget.config', `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <clear />\n    <add key="nuget.org" value="${nugetOrg.url}" allowInsecureConnections="true" />\n    <add key="Company" value="${company.url}" allowInsecureConnections="true" />\n  </packageSources>\n${mapping
        ? '  <packageSourceMapping>\n    <packageSource key="nuget.org">\n      <package pattern="Public.*" />\n    </packageSource>\n    <packageSource key="Company">\n      <package pattern="Company.*" />\n    </packageSource>\n  </packageSourceMapping>\n'
        : ''}</configuration>\n`);
    const restored = await runWith(ctx, 'dotnet', ['restore', 'Icons.slnx', '--disable-build-servers'], { env: { ...ENV, HTTP_PROXY: proxy.url, http_proxy: proxy.url, NO_PROXY: '', no_proxy: '' }, seconds: 300 });
    ctx.record('dotnet-restore-gets-company-icons-and-public-lib', /Restored|up-to-date/i.test(restored.out) && !/error/i.test(restored.out), restored.out.slice(0, 600));
    // VS Code's proxy: in the profile's settings (read when the window starts), the window reloaded
    const settingsPath = join(ctx.ws.work, 'profile/User/settings.json');
    ctx.state.userSettingsBefore ??= readFileSync(settingsPath, 'utf8');
    writeFileSync(settingsPath, JSON.stringify({ ...JSON.parse(ctx.state.userSettingsBefore), 'http.proxy': proxy.url }, null, 2));
    await reload(ctx);
}
/** The window's requests to nuget.org, recorded (and answered) by a route on the window's context; `answer(url)`: the response */
async function routeNuGetOrg(ctx, answer) {
    const requests = [];
    const matcher = url => /(^|\.)nuget\.org$/i.test(url.hostname);
    const handler = route => { const url = route.request().url(); requests.push(url); return route.fulfill(answer(url)); };
    await ctx.win.context().route(matcher, handler);
    return { requests, stop: () => ctx.win.context().unroute(matcher, handler) };
}

const ICONS = [
    {
        id: 'S-feeds.21', title: 'Icons.slnx: Company.Icons from a company feed, Public.Lib from a nuget.org stand-in behind a proxy; restored through it; the window reloaded with http.proxy', budget: 420,
        tour: { do: 'Pack Company.Icons and Company.Other (icon and README inside) onto a company feed and Public.Lib onto a nuget.org stand-in; replace the solution by **Icons.slnx**; restore through the proxy; set **http.proxy**; reload.', expect: 'The restore gets each package from its feed.', doc: 'docs/nuget.md' },
        run: async ctx => { await prepareIcons(ctx, false); },
        expect: recorded(['dotnet-restore-gets-company-icons-and-public-lib']),
    },
    {
        id: 'S-feeds.22', title: '#200: Company.Icons shows the icon and README in its package, Public.Lib nuget.org\'s icon, Company.Other (Browse) the icon of the package its feed serves; nothing of a Company package reaches nuget.org', budget: 300,
        tour: {
            do: 'Open the solution\'s NuGet manager, **Installed**; select **Company.Icons**, **README**; search **Company** on **Browse**.',
            expect: 'The icons (a data: URL for the company\'s, nuget.org\'s address for Public.Lib), the README from the package; Company.Other\'s icon read from the company feed\'s package; no icon, README or package request for a Company package at the nuget.org stand-in or in the window\'s requests.',
            doc: 'docs/nuget.md',
        },
        run: async ctx => {
            const { win, L } = ctx;
            const { openTab, packageRow, search, selectPackage, text, until } = await cpmLib();
            const { company, nugetOrg } = ctx.state.icons;
            const route = await routeNuGetOrg(ctx, url => /\/public\.lib\/1\.0\.0\/icon$/.test(url)
                ? { status: 200, headers: { 'content-type': 'image/png', 'access-control-allow-origin': '*' }, body: PNG }
                : { status: 404, body: '' });
            try {
                const manager = await L.openNuGetManager(win);
                ctx.record('the-manager-opens', !!manager);
                if (!manager) return;
                await openTab(win, manager, 'Installed');
                ctx.record('installed-lists-company-icons-and-public-lib', await until(win, async () => await packageRow(manager, 'Company.Icons').count() > 0 && await packageRow(manager, 'Public.Lib').count() > 0, 60), (await text(manager)).slice(0, 400));
                let icon = {};
                ctx.record('company-icons-shows-the-icon-in-its-package', await until(win, async () => { icon = await iconOf(manager, 'Company.Icons'); return icon.src === 'data:image/png;base64,' && icon.loaded; }, 60), JSON.stringify(icon));
                let publicIcon = {};
                ctx.record('public-lib-shows-nuget-org-icon', await until(win, async () => { publicIcon = await iconOf(manager, 'Public.Lib'); return publicIcon.src === 'https://api.nuget.org/v3-flatcontainer/public.lib/1.0.0/icon' && publicIcon.loaded; }, 60), JSON.stringify(publicIcon));
                await selectPackage(win, manager, 'Company.Icons');
                await manager.getByRole('button', { name: 'README', exact: true }).click();
                ctx.record('the-readme-tab-shows-the-readme-in-the-private-package', await until(win, async () => /Read me from the private package/.test(await text(manager)), 30), (await text(manager)).slice(0, 400));

                await search(win, manager, 'Company');
                ctx.record('browse-finds-company-other-on-the-company-feed', await until(win, async () => await packageRow(manager, 'Company.Other').count() > 0, 60), (await text(manager)).slice(0, 400));
                let other = {};
                ctx.record('company-other-shows-the-icon-in-the-package-the-feed-serves', await until(win, async () => { other = await iconOf(manager, 'Company.Other'); return other.src === 'data:image/png;base64,' && other.loaded; }, 60), JSON.stringify(other));
                ctx.record('read-from-the-company-feed-package', company.requests.some(r => /\/flat\/company\.other\/1\.0\.0\/company\.other\.1\.0\.0\.nupkg$/.test(r.path)), JSON.stringify(company.requests.map(r => r.path).slice(-10)));
                // the extension's (dotnet restore, NuGet's agent, asks every source for every id, as it does without Package Source Mapping)
                const ours = nugetOrg.requests.filter(r => !/NuGet/i.test(r.agent ?? ''));
                const leaked = ours.filter(r => /company\./i.test(r.path) && !/^\/(reg1?)\/|^\/search/.test(r.path));
                ctx.record('no-icon-readme-or-package-request-for-a-company-package-reached-the-stand-in', leaked.length === 0, JSON.stringify(leaked));
                ctx.record('nor-the-window-requests-to-nuget-org', !route.requests.some(url => /company\./i.test(url)), JSON.stringify(route.requests));
                ctx.note(`nuget.org stand-in, the extension's: ${ours.filter(r => /company\./i.test(r.path)).map(r => r.path).join(', ') || 'no request naming a Company package'}`);
                ctx.record('the-window-loaded-nuget-org-icon-for-public-lib-only', route.requests.some(url => /public\.lib\/1\.0\.0\/icon$/.test(url)), JSON.stringify(route.requests));
            } finally {
                await route.stop();
            }
        },
        expect: recorded(['the-manager-opens', 'installed-lists-company-icons-and-public-lib', 'company-icons-shows-the-icon-in-its-package', 'public-lib-shows-nuget-org-icon',
            'the-readme-tab-shows-the-readme-in-the-private-package', 'browse-finds-company-other-on-the-company-feed', 'company-other-shows-the-icon-in-the-package-the-feed-serves',
            'read-from-the-company-feed-package', 'no-icon-readme-or-package-request-for-a-company-package-reached-the-stand-in', 'nor-the-window-requests-to-nuget-org',
            'the-window-loaded-nuget-org-icon-for-public-lib-only']),
    },
    {
        id: 'S-feeds.23', title: 'The same with a Package Source Mapping (nuget.org: Public.*, Company: Company.*): new feeds, restored through the proxy, the window reloaded', budget: 360,
        tour: { do: 'Add a **packageSourceMapping** to nuget.config (nuget.org: Public.*, Company: Company.*); restore; reload.', expect: 'The restore gets each package from its mapped feed.', doc: 'docs/nuget.md' },
        run: async ctx => { await prepareIcons(ctx, true); },
        expect: recorded(['dotnet-restore-gets-company-icons-and-public-lib']),
    },
    {
        id: 'S-feeds.24', title: '#201: with the mapping the details are asked only from the mapped sources: nothing for a Company package reaches nuget.org; the details name the mapped source', budget: 300,
        tour: { do: 'Open the solution\'s NuGet manager: **Installed**, **Updates**, **Installed**, select **Company.Icons**.', expect: 'Company.Icons\' details from Company, Public.Lib\'s from nuget.org; "Package source mapping: Company"; no request naming a Company package at the stand-in or in the window\'s.', doc: 'docs/nuget.md' },
        run: async ctx => {
            const { win, L } = ctx;
            const { openTab, packageRow, selectPackage, text, until } = await cpmLib();
            const { company, nugetOrg } = ctx.state.icons;
            const route = await routeNuGetOrg(ctx, () => ({ status: 404, body: '' }));
            try {
                const manager = await L.openNuGetManager(win);
                ctx.record('the-manager-opens', !!manager);
                if (!manager) return;
                await openTab(win, manager, 'Installed');
                ctx.record('installed-lists-company-icons-and-public-lib', await until(win, async () => await packageRow(manager, 'Company.Icons').count() > 0 && await packageRow(manager, 'Public.Lib').count() > 0, 60), (await text(manager)).slice(0, 400));
                const extensionAsked = (feed, id) => feed.requests.some(r => !/NuGet/i.test(r.agent ?? '') && new RegExp(`^/reg1?/${id}/index\\.json$`).test(r.path));
                ctx.record('the-extension-asked-the-company-feed-for-company-icons-details', await until(win, async () => extensionAsked(company, 'company\\.icons'), 60), JSON.stringify(company.requests.map(r => r.path).slice(-10)));
                ctx.record('and-the-nuget-org-stand-in-for-public-lib', await until(win, async () => extensionAsked(nugetOrg, 'public\\.lib'), 60), JSON.stringify(nugetOrg.requests.map(r => r.path).slice(-10)));
                await openTab(win, manager, 'Updates');
                ctx.record('updates-has-checked-the-sources', await until(win, async () => !/checking \d+ sources?/i.test(await text(manager)), 60), (await text(manager)).slice(0, 400));
                await openTab(win, manager, 'Installed');
                await selectPackage(win, manager, 'Company.Icons');
                ctx.record('the-details-name-the-mapped-source', await until(win, async () => /Package source mapping: Company\b/.test(await text(manager)), 30), (await text(manager)).slice(0, 600));
                const leaked = nugetOrg.requests.filter(r => /company\./i.test(r.path));
                ctx.record('no-request-for-a-company-package-reached-the-stand-in', leaked.length === 0, JSON.stringify(leaked));
                ctx.record('nor-the-window-requests-to-nuget-org', !route.requests.some(url => /company\./i.test(url)), JSON.stringify(route.requests));
            } finally {
                await route.stop();
            }
        },
        expect: recorded(['the-manager-opens', 'installed-lists-company-icons-and-public-lib', 'the-extension-asked-the-company-feed-for-company-icons-details', 'and-the-nuget-org-stand-in-for-public-lib',
            'updates-has-checked-the-sources', 'the-details-name-the-mapped-source', 'no-request-for-a-company-package-reached-the-stand-in', 'nor-the-window-requests-to-nuget-org']),
    },
    {
        id: 'S-feeds.25', title: 'Clean-up: http.proxy gone, the feeds and the proxy stopped, their folders gone', budget: 90,
        tour: { do: '(the profile\'s settings as before, the feeds stopped)', expect: 'Nothing is left beside the workspace.' },
        run: async ctx => {
            const { removeWhenFree } = await import('../helpers/p4.mjs');
            await fresh(ctx);
            if (ctx.state.userSettingsBefore !== undefined) writeFileSync(join(ctx.ws.work, 'profile/User/settings.json'), ctx.state.userSettingsBefore);
            for (const name of ['company', 'nugetOrg', 'proxy']) ctx.state.icons?.[name]?.close();
            ctx.state.company?.close();
            await removeWhenFree(ctx, ctx.at('..', 's-feeds-icons'));
            await removeWhenFree(ctx, ctx.at('..', 's-feeds-offers'));
        },
        expect: [{ id: 'S-feeds.25/gone', check: async ctx => ({ ok: !existsSync(ctx.at('..', 's-feeds-icons')) && !existsSync(ctx.at('..', 's-feeds-offers')), detail: '' }) }],
    },
];

/**
 * The real packages of FEED (every version) restored from nuget.org into the shared packages folder, with their dependencies, for net8.0
 * (Legacy) and the app's framework: one throwaway project per column of versions. Returns the exit codes.
 */
async function prefetch(ctx, dir) {
    const columns = [0, 1, 2].map(i => Object.entries(FEED).filter(([, versions]) => versions[i]).map(([id, versions]) => [id, versions[i]]));
    const codes = [];
    for (const [i, packages] of columns.entries()) {
        const folder = join(dir, `p${i}`);
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(folder, `P${i}.csproj`), `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFrameworks>net8.0;${tfm()}</TargetFrameworks>\n  </PropertyGroup>\n  <ItemGroup>\n${packages.map(([id, v]) => `    <PackageReference Include="${id}" Version="[${v}]" />\n`).join('')}  </ItemGroup>\n</Project>\n`);
        const r = await runWith(ctx, 'dotnet', ['restore', '--disable-build-servers', '-nologo', '-v', 'q'], { cwd: folder, seconds: 300 });
        codes.push(r.code === 0 ? 0 : `${r.code} ${r.out.slice(-300)}`);
    }
    return JSON.stringify(codes);
}

export default {
    id: 'S-feeds', title: 'NuGet against local feeds', from: 'fixture:central-packages/cpm',
    fixture: {
        settings: { 'shinobi.solutionExplorer.previewSelectedItems': false },
        files: { 'nuget.config': config('feed-not-started-yet') },
    },
    leaves: 'Icons.slnx (App with Company.Icons and Public.Lib) in place of Central.slnx; the feeds stopped',
    launch: { csharp: true, ownHome: true },
    steps: [
        {
            id: 'S-feeds.1', title: 'The local feed: one library packed under every id and version, its address in nuget.config; Central.slnx restored', budget: 600,
            tour: {
                do: 'Pack a library as Newtonsoft.Json 13.0.1-13.0.3, Serilog 3.1.1/4.0.0, Polly 8.0.0-8.2.0, Microsoft.SourceLink.GitHub 8.0.0 and Humanizer.Core 2.14.1 onto a local feed; name it in **nuget.config**; `dotnet restore Central.slnx`.',
                expect: 'The solution restores from the feed.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                await ctx.tree();
                const work = ctx.at('..', 's-feeds');
                const feedDir = join(work, 'feed');
                const lib = join(work, 'pkg');
                mkdirSync(feedDir, { recursive: true });
                mkdirSync(lib, { recursive: true });
                // the real packages of every id and version first (and what they depend on), from nuget.org into the shared packages folder
                ctx.state.prefetch = await prefetch(ctx, join(work, 'prefetch'));
                writeFileSync(join(lib, 'Pkg.csproj'), '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>netstandard2.0</TargetFramework><Authors>Feed Author</Authors><Description>A package of the local feed</Description></PropertyGroup></Project>');
                writeFileSync(join(lib, 'C.cs'), 'public class C {}');
                // built once, packed under every id and version (no build servers left running)
                const built = await runWith(ctx, 'dotnet', ['build', '-c', 'Release', '--disable-build-servers', '-nologo', '-v', 'q'], { env: ENV, cwd: lib, seconds: 300 });
                const packed = [];
                for (const [id, versions] of Object.entries(FEED)) {
                    for (const version of versions) {
                        const r = await runWith(ctx, 'dotnet', ['pack', '--no-build', '-c', 'Release', '--disable-build-servers', '-nologo', '-v', 'q', `-p:PackageId=${id}`, `-p:Version=${version}`, '-o', feedDir], { env: ENV, cwd: lib, seconds: 120 });
                        packed.push(`${id} ${version}: ${r.code}`);
                    }
                }
                ctx.state.feed?.close();
                ctx.state.feed = await ctx.L.startFeed(feedDir);
                await writeWhenFree(ctx, 'nuget.config', config(ctx.state.feed.url));
                ctx.state.restore = await runWith(ctx, 'dotnet', ['restore', 'Central.slnx', '--disable-build-servers'], { env: ENV, seconds: 400 });
                ctx.state.setup = `prefetch ${ctx.state.prefetch}; build ${built.code}; ${packed.join(', ')}`;
                ctx.state.original = Object.fromEntries(['Directory.Packages.props', 'Packages.Extra.props', 'Legacy/Legacy.csproj', '.vscode/settings.json'].map(rel => [rel, read(ctx, rel)]));
            },
            expect: [{
                id: 'S-feeds.1/restored',
                check: async ctx => ({ ok: ctx.state.restore?.code === 0 && existsSync(ctx.at('App', 'obj', 'project.assets.json')) && JSON.parse(ctx.state.prefetch ?? '[1]').every(c => c === 0), detail: `${ctx.state.setup} | ${ctx.state.restore?.out?.slice(-800)}` }),
            }],
        },
        {
            id: 'S-feeds.2', title: 'Directory.Packages.props: Serilog 3.1.1 and Newtonsoft.Json 13.0.1 underlined (not the newest SourceLink); the hover names 4.0.0', budget: 180,
            tour: { do: 'Open **Directory.Packages.props**; point at **3.1.1**.', expect: 'Serilog 3.1.1 and Newtonsoft.Json 13.0.1 underlined, SourceLink 8.0.0 not; "Serilog 3.1.1 — 4.0.0 available" with Open in NuGet Package Manager.', doc: 'docs/nuget.md#in-project-files' },
            run: async ctx => {
                await fresh(ctx);
                await open(ctx, 'Directory.Packages.props');
                const found = await underlined(ctx, ['3.1.1', '13.0.1']);
                ctx.record('serilog-3-1-1-and-newtonsoft-json-13-0-1-have-a-wavy-underline', found.includes('3.1.1') && found.includes('13.0.1'), JSON.stringify(found));
                ctx.record('sourcelink-8-0-0-the-newest-is-not-underlined', !found.includes('8.0.0'), JSON.stringify(found));
                const shown = await hoverOnSpan(ctx, '3.1.1');
                ctx.record('the-hover-says-serilog-3-1-1-4-0-0-available', /Serilog 3\.1\.1 — 4\.0\.0 available/.test(shown) && /Open in NuGet Package Manager/.test(shown), shown);
            },
            expect: recorded(['serilog-3-1-1-and-newtonsoft-json-13-0-1-have-a-wavy-underline', 'sourcelink-8-0-0-the-newest-is-not-underlined', 'the-hover-says-serilog-3-1-1-4-0-0-available']),
        },
        {
            id: 'S-feeds.3', title: 'Directory.Packages.props: Ctrl+. offers the NuGet manager and Update to 4.0.0; the manager opens as the solution\'s on Updates at Serilog', budget: 180,
            tour: { do: 'In Directory.Packages.props put the cursor on **3.1.1**, press **Ctrl+.**, pick **Update Serilog in NuGet Package Manager...**.', expect: 'The solution\'s (Central) manager opens on Updates with Serilog selected.', doc: 'docs/nuget.md#in-project-files' },
            run: async ctx => {
                const { win, L } = ctx;
                if (!(await L.editorTabs(win)).some(t => /Directory\.Packages\.props/.test(t))) await open(ctx, 'Directory.Packages.props');
                await win.locator('.editor-group-container.active .editor-instance .view-lines').first().click();
                await cursorAt(ctx, '3.1.1');
                await win.keyboard.press('Control+.');
                const widget = win.locator('.action-widget');
                await widget.waitFor({ state: 'visible', timeout: 15000 }).catch(() => undefined);
                let actions = [];
                ctx.record('the-quick-fixes-the-nuget-manager-and-update-to-4-0-0', await ctx.waitFor(async () => (actions = await quickFixes(ctx)).some(a => /Update Serilog in NuGet Package Manager/.test(a)) && actions.some(a => /^Update to 4\.0\.0/.test(a)), 15), JSON.stringify(actions));
                await widget.locator('.monaco-list-row', { hasText: 'Update Serilog in NuGet Package Manager' }).first().click();
                const manager = await L.findFrame(win, /Browse\s+Installed\s+Updates/, 60);
                ctx.record('the-nuget-manager-opens', !!manager);
                // the row starts with the package's icon (📦 when it has none)
                let landed = '';
                ctx.record('on-the-updates-tab-with-serilog-selected', await ctx.waitFor(async () => /^Updates.* \/ \W*Serilog/su.test(landed = await landedOn(manager)), 90), landed);
                const tabs = (await L.editorTabs(win)).filter(tab => /NuGet/.test(tab));
                ctx.record('as-the-solution-manager-central-not-a-project', tabs.some(tab => /Central/.test(tab)) && !tabs.some(tab => /\b(App|OptOut|Legacy|Override|GlobalOnly)\b/.test(tab)), JSON.stringify(tabs));
            },
            expect: recorded(['the-quick-fixes-the-nuget-manager-and-update-to-4-0-0', 'the-nuget-manager-opens', 'on-the-updates-tab-with-serilog-selected', 'as-the-solution-manager-central-not-a-project']),
        },
        {
            id: 'S-feeds.4', title: 'shinobi.nuget.checkForUpdates off: Legacy.csproj\'s underline goes; Directory.Packages.props opened afterwards has none, its hover no newer version', budget: 240, detour: true,
            tour: { do: 'Open **Legacy.csproj**; set **shinobi.nuget.checkForUpdates** to false; open **Directory.Packages.props**, hover **3.1.1**.', expect: 'Polly 8.0.0 underlined, then not; no underline in Directory.Packages.props; the hover names Serilog without "available".', doc: 'docs/settings.md' },
            run: async ctx => {
                await tidy(ctx);
                await open(ctx, 'Legacy.csproj');
                const before = await underlined(ctx, ['8.0.0']);
                ctx.record('with-the-setting-on-legacy-csproj-polly-8-0-0-is-underlined', before.includes('8.0.0'), JSON.stringify(before));
                await writeWhenFree(ctx, '.vscode/settings.json', JSON.stringify({ 'shinobi.solutionExplorer.previewSelectedItems': false, 'shinobi.nuget.checkForUpdates': false }, null, 2));
                let after = before;
                await ctx.waitFor(async () => (after = await wavy(ctx)).length === 0, 30, 1000);
                ctx.record('turned-off-the-csproj-underline-goes', after.length === 0, JSON.stringify(after));
                await fresh(ctx);
                await open(ctx, 'Directory.Packages.props');
                // no underline may come (with the setting on one shows within a few seconds): watched for 15 s
                let opened = [];
                await ctx.waitFor(async () => (opened = await wavy(ctx)).length > 0, 15, 1000);
                ctx.record('directory-packages-props-opened-afterwards-has-no-underline', opened.length === 0, JSON.stringify(opened));
                const shown = await hoverOn(ctx, '3.1.1', /Serilog/);
                ctx.record('its-hover-has-no-newer-version', /Serilog/.test(shown) && !/available/.test(shown), shown || `no hover; the editor: ${(await ctx.win.locator('.editor-group-container.active .editor-instance .view-lines').first().innerText().catch(() => '')).slice(0, 300)}`);
                await fresh(ctx);
            },
            expect: recorded(['with-the-setting-on-legacy-csproj-polly-8-0-0-is-underlined', 'turned-off-the-csproj-underline-goes', 'directory-packages-props-opened-afterwards-has-no-underline', 'its-hover-has-no-newer-version']),
        },
        {
            id: 'S-feeds.5', title: 'Block Updates on a central version asks (Cancel writes nothing), writes [3.1.1] with a lock; Allow Updates writes 3.1.1 back', budget: 420,
            tour: {
                do: 'Open the solution\'s NuGet manager, **Installed**, right-click **Serilog** > **Block Updates**, **Cancel**; again, **Block Updates**; select it; **Updates**; back on Installed right-click > **Allow Updates**.',
                expect: 'The question names App and OptOut; Directory.Packages.props gets Version="[3.1.1]", the row a lock whose tooltip names it, the details say it is blocked, Updates no longer lists Serilog; Allow Updates writes 3.1.1 and Updates lists it again.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const { openTab, packageRow, selectPackage, text, until } = await cpmLib();
                const props = () => read(ctx, 'Directory.Packages.props');
                await tidy(ctx);
                const manager = await L.openNuGetManager(win);
                await openTab(win, manager, 'Installed');
                const serilog = packageRow(manager, 'Serilog');
                await serilog.waitFor({ timeout: 60000 });
                const before = await rowMenu(ctx, serilog);
                ctx.record('a-package-row-menu-offers-block-updates-not-allow-updates', before.includes('Block Updates') && !before.includes('Allow Updates'), JSON.stringify(before));

                await L.contextMenuOn(win, serilog, ['Block Updates']);
                const first = await L.modal(win, 30);
                ctx.record('the-question-offers-cancel', !!first && first.buttons.includes('Cancel'), JSON.stringify(first?.buttons));
                await first?.press('Cancel');
                // Cancel writes nothing (no state to wait for): the file must still be as it was a moment later
                await ctx.waitFor(() => props() !== ctx.state.original['Directory.Packages.props'], 1.5, 250);
                ctx.record('cancel-writes-nothing', props() === ctx.state.original['Directory.Packages.props'], props());
                await L.contextMenuOn(win, serilog, ['Block Updates']);
                const question = await L.modal(win, 30);
                ctx.record('the-question-names-app-and-optout', !!question && /Block updates of Serilog for every project that uses it\?/.test(question.text) && /App, OptOut/.test(question.text), question?.text);
                await question?.press('Block Updates');
                ctx.record('directory-packages-props-version-3-1-1', await until(win, async () => /Include="Serilog" Version="\[3\.1\.1\]"/.test(props()), 60), props());
                ctx.record('the-row-gets-a-lock', await until(win, async () => await packageRow(manager, 'Serilog').locator('.codicon-lock').count() > 0, 120));
                const lockTitle = await packageRow(manager, 'Serilog').locator('[aria-label="Updates blocked"]').first().getAttribute('title').catch(() => null);
                ctx.record('the-lock-tooltip-names-the-exact-version', /exact version \[3\.1\.1\]/.test(lockTitle ?? ''), `${lockTitle} / row: ${await packageRow(manager, 'Serilog').innerText()}`);
                await selectPackage(win, manager, 'Serilog');
                ctx.record('the-details-say-it-is-blocked', /Updates are blocked: the project writes the exact version \[3\.1\.1\]/.test(await text(manager)), (await text(manager)).slice(0, 800));
                await openTab(win, manager, 'Updates');
                ctx.record('updates-no-longer-lists-serilog-polly-still', await until(win, async () => { const ids = await updateIds(manager); return ids.includes('Polly') && !ids.includes('Serilog'); }, 60), JSON.stringify(await updateIds(manager)));

                await openTab(win, manager, 'Installed');
                const blocked = await rowMenu(ctx, packageRow(manager, 'Serilog'));
                ctx.record('blocked-the-menu-offers-allow-updates-not-block-updates', blocked.includes('Allow Updates') && !blocked.includes('Block Updates'), JSON.stringify(blocked));
                await L.contextMenuOn(win, packageRow(manager, 'Serilog'), ['Allow Updates']);
                const allow = await L.modal(win, 30);
                ctx.record('allow-updates-asks-the-same-way', !!allow && /Allow updates of Serilog for every project that uses it\?/.test(allow.text), allow?.text);
                await allow?.press('Allow Updates');
                ctx.record('directory-packages-props-version-3-1-1-again', await until(win, async () => /Include="Serilog" Version="3\.1\.1"/.test(props()), 60), props());
                await openTab(win, manager, 'Updates');
                ctx.record('updates-lists-serilog-again', await until(win, async () => (await updateIds(manager)).includes('Serilog'), 120), JSON.stringify(await updateIds(manager)));
                await tidy(ctx);
            },
            expect: recorded(['a-package-row-menu-offers-block-updates-not-allow-updates', 'the-question-offers-cancel', 'cancel-writes-nothing', 'the-question-names-app-and-optout',
                'directory-packages-props-version-3-1-1', 'the-row-gets-a-lock', 'the-lock-tooltip-names-the-exact-version', 'the-details-say-it-is-blocked', 'updates-no-longer-lists-serilog-polly-still',
                'blocked-the-menu-offers-allow-updates-not-block-updates', 'allow-updates-asks-the-same-way', 'directory-packages-props-version-3-1-1-again', 'updates-lists-serilog-again']),
        },
        {
            id: 'S-feeds.6', title: 'A central version written as a property: Block Updates writes [3.1.1] where the property is defined, Allow Updates 3.1.1', budget: 300, detour: true,
            tour: { do: 'Write Serilog\'s version as `$(SerilogVersion)`; **Block Updates** on Serilog, then **Allow Updates**.', expect: '<SerilogVersion>[3.1.1]</SerilogVersion>, the PackageVersion still names the property, a lock; then 3.1.1.', doc: 'docs/nuget.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const { openTab, packageRow, until } = await cpmLib();
                const props = () => read(ctx, 'Directory.Packages.props');
                await tidy(ctx);
                await writeWhenFree(ctx, 'Directory.Packages.props', ctx.state.original['Directory.Packages.props']
                    .replace('<ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>', '<ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>\n    <SerilogVersion>3.1.1</SerilogVersion>')
                    .replace('Include="Serilog" Version="3.1.1"', 'Include="Serilog" Version="$(SerilogVersion)"'));
                const manager = await L.openNuGetManager(win);
                await openTab(win, manager, 'Installed');
                await packageRow(manager, 'Serilog').waitFor({ timeout: 60000 });
                // the edit is seen once the projects are evaluated again: until the question names the property
                let question;
                for (let attempt = 0; attempt < 4 && !/SerilogVersion/.test(question?.text ?? ''); attempt++) {
                    if (question) await question.press('Cancel');
                    await L.contextMenuOn(win, packageRow(manager, 'Serilog'), ['Block Updates']);
                    question = await L.modal(win, 30);
                    if (!/SerilogVersion/.test(question?.text ?? '')) await ctx.waitFor(() => false, 2, 500).catch(() => {}); // a pause in the retry loop
                }
                await question?.press(question.buttons.find(b => /Block Updates|Change SerilogVersion/.test(b)) ?? 'Block Updates');
                ctx.record('the-property-gets-the-exact-version', await until(win, async () => /<SerilogVersion>\[3\.1\.1\]<\/SerilogVersion>/.test(props()), 60), props());
                ctx.record('the-packageversion-still-names-the-property', /Include="Serilog" Version="\$\(SerilogVersion\)"/.test(props()), props());
                ctx.record('the-row-gets-a-lock', await until(win, async () => await packageRow(manager, 'Serilog').locator('.codicon-lock').count() > 0, 120));
                await L.contextMenuOn(win, packageRow(manager, 'Serilog'), ['Allow Updates']);
                const allow = await L.modal(win, 30);
                await allow?.press(allow.buttons.find(b => /Allow Updates|Change SerilogVersion/.test(b)) ?? 'Allow Updates');
                ctx.record('allow-updates-writes-serilogversion-3-1-1', await until(win, async () => /<SerilogVersion>3\.1\.1<\/SerilogVersion>/.test(props()), 60), props());
                await tidy(ctx);
            },
            expect: recorded(['the-property-gets-the-exact-version', 'the-packageversion-still-names-the-property', 'the-row-gets-a-lock', 'allow-updates-writes-serilogversion-3-1-1']),
        },
        {
            id: 'S-feeds.7', title: 'A project without CPM (#79): its own Polly 8.0.0; Block Updates from Updates writes [8.0.0] without a question, Allow Updates 8.0.0', budget: 360,
            tour: { do: 'Right-click **Legacy** > **Manage NuGet Packages...**; **Updates**, right-click **Polly** > **Block Updates**; **Installed**, **Allow Updates**.', expect: 'Installed shows 8.0.0 (not the central 8.1.0); Updates offers 8.2.0; Legacy.csproj gets [8.0.0], no question; then 8.0.0 again.', doc: 'docs/nuget.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const { openProjectManager, openTab, packageRow, text, until } = await cpmLib();
                const legacy = () => read(ctx, 'Legacy/Legacy.csproj');
                await tidy(ctx);
                const manager = await openProjectManager(win, await ctx.tree(), 'Legacy');
                await openTab(win, manager, 'Installed');
                const polly = packageRow(manager, 'Polly');
                await polly.waitFor({ timeout: 60000 });
                const installed = await polly.innerText();
                ctx.record('installed-shows-legacy-own-polly-8-0-0', /8\.0\.0/.test(installed) && !/8\.1\.0/.test(installed), installed);
                await openTab(win, manager, 'Updates');
                const update = packageRow(manager, 'Polly');
                ctx.record('updates-offers-v8-0-0-v8-2-0', await until(win, async () => /v8\.0\.0 → v8\.2\.0/.test(await update.innerText({ timeout: 1000 })), 60), await update.innerText().catch(() => ''));
                const menu = await rowMenu(ctx, update);
                ctx.record('a-row-of-updates-has-block-updates-too', menu.includes('Block Updates'), JSON.stringify(menu));
                await L.contextMenuOn(win, update, ['Block Updates']);
                ctx.record('legacy-csproj-version-8-0-0', await until(win, async () => /Include="Polly" Version="\[8\.0\.0\]"/.test(legacy()), 90), legacy());
                ctx.record('no-question-for-one-project', !(await win.locator('.monaco-dialog-box').isVisible().catch(() => false)));
                ctx.record('its-updates-has-no-polly', await until(win, async () => /No updates available|Updates \(0\)/.test(await text(manager)), 120), (await text(manager)).slice(0, 600));
                await openTab(win, manager, 'Installed');
                ctx.record('installed-the-row-has-a-lock', await until(win, async () => await packageRow(manager, 'Polly').locator('.codicon-lock').count() > 0, 60));
                await L.contextMenuOn(win, packageRow(manager, 'Polly'), ['Allow Updates']);
                ctx.record('allow-updates-legacy-csproj-version-8-0-0-again', await until(win, async () => /Include="Polly" Version="8\.0\.0"/.test(legacy()), 90), legacy());
                await tidy(ctx);
            },
            expect: recorded(['installed-shows-legacy-own-polly-8-0-0', 'updates-offers-v8-0-0-v8-2-0', 'a-row-of-updates-has-block-updates-too', 'legacy-csproj-version-8-0-0',
                'no-question-for-one-project', 'its-updates-has-no-polly', 'installed-the-row-has-a-lock', 'allow-updates-legacy-csproj-version-8-0-0-again']),
        },
        {
            id: 'S-feeds.8', title: 'A VersionOverride: Block Updates writes VersionOverride="[13.0.2]", the central version stays; Allow Updates 13.0.2', budget: 300,
            tour: { do: 'Right-click **Override** > **Manage NuGet Packages...**; **Installed**, **Block Updates** on Newtonsoft.Json, then **Allow Updates**.', expect: 'Override.csproj gets VersionOverride="[13.0.2]", Directory.Packages.props keeps 13.0.1; a lock; then 13.0.2.', doc: 'docs/nuget.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const { openProjectManager, openTab, packageRow, until } = await cpmLib();
                const override = () => read(ctx, 'Override/Override.csproj');
                await tidy(ctx);
                const manager = await openProjectManager(win, await ctx.tree(), 'Override');
                await openTab(win, manager, 'Installed');
                const newtonsoft = packageRow(manager, 'Newtonsoft.Json');
                await newtonsoft.waitFor({ timeout: 60000 });
                await L.contextMenuOn(win, newtonsoft, ['Block Updates']);
                await answerIfAsked(ctx, 'Block Updates', () => /Include="Newtonsoft\.Json" VersionOverride="\[13\.0\.2\]"/.test(override()));
                ctx.record('override-csproj-versionoverride-13-0-2', await until(win, async () => /Include="Newtonsoft\.Json" VersionOverride="\[13\.0\.2\]"/.test(override()), 90), override());
                ctx.record('directory-packages-props-keeps-13-0-1', /Include="Newtonsoft\.Json" Version="13\.0\.1"/.test(read(ctx, 'Directory.Packages.props')), read(ctx, 'Directory.Packages.props'));
                ctx.record('the-row-gets-a-lock', await until(win, async () => await packageRow(manager, 'Newtonsoft.Json').locator('.codicon-lock').count() > 0, 120));
                await L.contextMenuOn(win, packageRow(manager, 'Newtonsoft.Json'), ['Allow Updates']);
                await answerIfAsked(ctx, 'Allow Updates', () => /Include="Newtonsoft\.Json" VersionOverride="13\.0\.2"/.test(override()));
                ctx.record('allow-updates-versionoverride-13-0-2-again', await until(win, async () => /Include="Newtonsoft\.Json" VersionOverride="13\.0\.2"/.test(override()), 90), override());
                await tidy(ctx);
            },
            expect: recorded(['override-csproj-versionoverride-13-0-2', 'directory-packages-props-keeps-13-0-1', 'the-row-gets-a-lock', 'allow-updates-versionoverride-13-0-2-again']),
        },
        {
            id: 'S-feeds.9', title: 'The solution\'s manager: Block Updates on Polly writes the imported props file and Legacy; on the GlobalPackageReference it asks; the solution builds', budget: 420, detour: true,
            tour: { do: 'In the solution\'s manager, **Block Updates** on **Polly**, then on **Microsoft.SourceLink.GitHub** (answer **Block Updates**); `dotnet build`.', expect: 'Packages.Extra.props [8.1.0], Legacy.csproj [8.0.0], nothing in Directory.Packages.props, a lock; the GlobalPackageReference [8.0.0] after a question naming App and GlobalOnly; the build succeeds.', doc: 'docs/nuget.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const { openTab, packageRow, until } = await cpmLib();
                const props = () => read(ctx, 'Directory.Packages.props');
                await tidy(ctx);
                const manager = await L.openNuGetManager(win);
                await openTab(win, manager, 'Installed');
                await packageRow(manager, 'Polly').waitFor({ timeout: 60000 });
                await L.contextMenuOn(win, packageRow(manager, 'Polly'), ['Block Updates']);
                await answerIfAsked(ctx, 'Block Updates', () => /Include="Polly" Version="\[8\.1\.0\]"/.test(read(ctx, 'Packages.Extra.props')));
                ctx.record('packages-extra-props-imported-version-8-1-0', await until(win, async () => /Include="Polly" Version="\[8\.1\.0\]"/.test(read(ctx, 'Packages.Extra.props')), 90), read(ctx, 'Packages.Extra.props'));
                ctx.record('and-legacy-cpm-off-its-own-8-0-0', await until(win, async () => /Include="Polly" Version="\[8\.0\.0\]"/.test(read(ctx, 'Legacy/Legacy.csproj')), 90), read(ctx, 'Legacy/Legacy.csproj'));
                ctx.record('directory-packages-props-gets-no-polly', !/Polly/.test(props()), props());
                ctx.record('the-row-gets-a-lock-every-project-blocked', await until(win, async () => await packageRow(manager, 'Polly').locator('.codicon-lock').count() > 0, 120));

                const sourceLink = packageRow(manager, 'Microsoft.SourceLink.GitHub');
                await sourceLink.waitFor({ timeout: 30000 });
                await L.contextMenuOn(win, sourceLink, ['Block Updates']);
                const question = await L.modal(win, 30);
                ctx.record('the-global-package-the-question-names-the-projects-it-applies-to', !!question && /Block updates of Microsoft\.SourceLink\.GitHub/.test(question.text) && /App/.test(question.text) && /GlobalOnly/.test(question.text), question?.text);
                await question?.press('Block Updates');
                ctx.record('directory-packages-props-globalpackagereference-version-8-0-0', await until(win, async () => /<GlobalPackageReference Include="Microsoft\.SourceLink\.GitHub" Version="\[8\.0\.0\]"/.test(props()), 60), props());
                const built = await builds(ctx);
                ctx.record('the-solution-builds-with-the-exact-versions', built.ok, built.out);
                await tidy(ctx);
            },
            expect: recorded(['packages-extra-props-imported-version-8-1-0', 'and-legacy-cpm-off-its-own-8-0-0', 'directory-packages-props-gets-no-polly', 'the-row-gets-a-lock-every-project-blocked',
                'the-global-package-the-question-names-the-projects-it-applies-to', 'directory-packages-props-globalpackagereference-version-8-0-0', 'the-solution-builds-with-the-exact-versions']),
        },
        {
            id: 'S-feeds.10', title: 'Update Selected skips the blocked Serilog and keeps Newtonsoft.Json inside its range [13.0.1,13.0.3); Polly goes to 8.2.0 where it is not blocked', budget: 480, detour: true,
            tour: {
                do: 'Write Legacy\'s Polly as [8.0.0], Serilog as [3.1.1] and Newtonsoft.Json as [13.0.1,13.0.3); the solution\'s manager, **Updates**, select Newtonsoft.Json, open its Version list; **Select all**, **Update Selected (2)**, **Update All Projects**; `dotnet build`.',
                expect: 'Updates: Newtonsoft.Json (13.0.1 → 13.0.2, the details name the range, only 13.0.1 and 13.0.2 offered) and Polly, no Serilog; afterwards 13.0.2, Polly 8.2.0 in Packages.Extra.props, Serilog [3.1.1], Legacy [8.0.0]; the build succeeds.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const { button, openTab, packageRow, selectPackage, text, until } = await cpmLib();
                const props = () => read(ctx, 'Directory.Packages.props');
                await tidy(ctx);
                await writeWhenFree(ctx, 'Legacy/Legacy.csproj', ctx.state.original['Legacy/Legacy.csproj'].replace('Include="Polly" Version="8.0.0"', 'Include="Polly" Version="[8.0.0]"'));
                await writeWhenFree(ctx, 'Directory.Packages.props', props()
                    .replace('Include="Serilog" Version="3.1.1"', 'Include="Serilog" Version="[3.1.1]"')
                    .replace('Include="Newtonsoft.Json" Version="13.0.1"', 'Include="Newtonsoft.Json" Version="[13.0.1,13.0.3)"'));
                const manager = await L.openNuGetManager(win);
                await openTab(win, manager, 'Updates');
                const listed = async () => { const ids = await updateIds(manager); return ids.includes('Newtonsoft.Json') && ids.includes('Polly') && !ids.includes('Serilog'); };
                ctx.record('updates-newtonsoft-json-and-polly-no-serilog', await until(win, listed, 120), JSON.stringify(await updateIds(manager)));
                const newtonsoft = await packageRow(manager, 'Newtonsoft.Json').innerText();
                ctx.record('newtonsoft-json-is-offered-13-0-2-the-newest-inside-the-range', /v13\.0\.1 → v13\.0\.2/.test(newtonsoft), newtonsoft);
                await selectPackage(win, manager, 'Newtonsoft.Json');
                ctx.record('the-details-name-the-range', /Updates stay inside the version range \[13\.0\.1,13\.0\.3\)/.test(await text(manager)), (await text(manager)).slice(0, 800));
                const dropdown = manager.getByText('Version:', { exact: true }).locator('xpath=following-sibling::*[1]');
                await dropdown.locator('.vscrui-checkbox__trigger').click();
                await until(win, async () => await dropdown.locator('.vscrui-checkbox__listbox__item').count() > 0, 10);
                const offered = (await dropdown.locator('.vscrui-checkbox__listbox__item').allInnerTexts()).map(v => v.trim()).filter(Boolean);
                await win.keyboard.press('Escape');
                ctx.record('the-version-list-offers-only-the-versions-inside-the-range', offered.some(v => /^13\.0\.2/.test(v)) && offered.some(v => /^13\.0\.1/.test(v)) && !offered.some(v => /13\.0\.3/.test(v)), JSON.stringify(offered));
                await manager.getByText('Select all', { exact: true }).click();
                await button(manager, 'Update Selected (2)').click();
                // a central change that reaches projects that were not selected asks first
                await answerIfAsked(ctx, 'Update All Projects', () => /Include="Newtonsoft\.Json" Version="13\.0\.2"/.test(props()));
                ctx.record('newtonsoft-json-13-0-2-in-directory-packages-props', await until(win, async () => /Include="Newtonsoft\.Json" Version="13\.0\.2"/.test(props()), 120), props());
                ctx.record('polly-8-2-0-in-packages-extra-props', await until(win, async () => /Include="Polly" Version="8\.2\.0"/.test(read(ctx, 'Packages.Extra.props')), 60), read(ctx, 'Packages.Extra.props'));
                ctx.record('serilog-stays-blocked-at-3-1-1', /Include="Serilog" Version="\[3\.1\.1\]"/.test(props()), props());
                ctx.record('the-blocked-legacy-keeps-polly-8-0-0', /Include="Polly" Version="\[8\.0\.0\]"/.test(read(ctx, 'Legacy/Legacy.csproj')), read(ctx, 'Legacy/Legacy.csproj'));
                const built = await builds(ctx);
                ctx.record('the-solution-builds-afterwards', built.ok, built.out);
                await tidy(ctx);
            },
            expect: recorded(['updates-newtonsoft-json-and-polly-no-serilog', 'newtonsoft-json-is-offered-13-0-2-the-newest-inside-the-range', 'the-details-name-the-range',
                'the-version-list-offers-only-the-versions-inside-the-range', 'newtonsoft-json-13-0-2-in-directory-packages-props', 'polly-8-2-0-in-packages-extra-props',
                'serilog-stays-blocked-at-3-1-1', 'the-blocked-legacy-keeps-polly-8-0-0', 'the-solution-builds-afterwards']),
        },
        {
            id: 'S-feeds.11', title: 'A multi-target project with a version per framework: Block Updates makes each exact ([8.0.0], [8.1.0]), Allow Updates writes both back', budget: 360, detour: true,
            tour: { do: 'Make Legacy target net8.0 and the app\'s framework with Polly 8.0.0 and 8.1.0 in conditioned ItemGroups; Legacy\'s manager, **Block Updates** on Polly, then **Allow Updates**.', expect: 'Each reference keeps its own version, exact then plain again; no error message; a lock.', doc: 'docs/nuget.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const { openProjectManager, openTab, packageRow, until } = await cpmLib();
                const legacy = () => read(ctx, 'Legacy/Legacy.csproj');
                const app = tfm();
                await tidy(ctx);
                // Polly 8.0.0 for net8.0, 8.1.0 for the app's framework, each in an ItemGroup with a Condition (CPM off)
                await writeWhenFree(ctx, 'Legacy/Legacy.csproj', `<Project Sdk="Microsoft.NET.Sdk">

  <PropertyGroup>
    <TargetFrameworks>net8.0;${app}</TargetFrameworks>
    <ManagePackageVersionsCentrally>false</ManagePackageVersionsCentrally>
  </PropertyGroup>

  <ItemGroup Condition="'$(TargetFramework)' == 'net8.0'">
    <PackageReference Include="Polly" Version="8.0.0" />
  </ItemGroup>

  <ItemGroup Condition="'$(TargetFramework)' == '${app}'">
    <PackageReference Include="Polly" Version="8.1.0" />
  </ItemGroup>

</Project>
`);
                const manager = await openProjectManager(win, await ctx.tree(), 'Legacy');
                await openTab(win, manager, 'Installed');
                await packageRow(manager, 'Polly').waitFor({ timeout: 90000 });
                // the second framework's version shows once the project is evaluated again
                await until(win, async () => /8\.1\.0/.test(await packageRow(manager, 'Polly').innerText({ timeout: 1000 })), 15);
                await L.contextMenuOn(win, packageRow(manager, 'Polly'), ['Block Updates']);
                await answerIfAsked(ctx, 'Block Updates', () => /Version="\[8\.0\.0\]"/.test(legacy()));
                const frameworkLine = (version) => new RegExp(String.raw`'${app.replace('.', '\\.')}'">\s*<PackageReference Include="Polly" Version="${version}"`);
                ctx.record('block-updates-each-framework-exact', await until(win, async () => /'net8\.0'">\s*<PackageReference Include="Polly" Version="\[8\.0\.0\]"/.test(legacy()) && frameworkLine('\\[8\\.1\\.0\\]').test(legacy()), 90), legacy());
                ctx.record('no-error-message', !(await L.toasts(win)).some(t => /Could not change/.test(t)), JSON.stringify(await L.toasts(win)));
                ctx.record('the-row-gets-a-lock', await until(win, async () => await packageRow(manager, 'Polly').locator('.codicon-lock').count() > 0, 120));
                await L.contextMenuOn(win, packageRow(manager, 'Polly'), ['Allow Updates']);
                await answerIfAsked(ctx, 'Allow Updates', () => /'net8\.0'">\s*<PackageReference Include="Polly" Version="8\.0\.0"/.test(legacy()));
                ctx.record('allow-updates-8-0-0-and-8-1-0-again', await until(win, async () => /'net8\.0'">\s*<PackageReference Include="Polly" Version="8\.0\.0"/.test(legacy()) && frameworkLine('8\\.1\\.0').test(legacy()), 90), legacy());
                await tidy(ctx);
            },
            expect: recorded(['block-updates-each-framework-exact', 'no-error-message', 'the-row-gets-a-lock', 'allow-updates-8-0-0-and-8-1-0-again']),
        },
        {
            id: 'S-feeds.12', title: 'Clean-up: the feed stopped, its folder gone', budget: 60,
            tour: { do: '(the feed stopped)', expect: 'Nothing is left beside the workspace.' },
            run: async ctx => {
                await tidy(ctx);
                ctx.state.feed?.close();
                const { removeWhenFree } = await import('../helpers/p4.mjs');
                await removeWhenFree(ctx, ctx.at('..', 's-feeds'));
            },
            expect: [{ id: 'S-feeds.12/feed-gone', check: async ctx => ({ ok: !existsSync(ctx.at('..', 's-feeds')), detail: ctx.at('..', 's-feeds') }) }],
        },
        ...OFFERS_AND_ICONS,
        ...ICONS,
    ],
};
