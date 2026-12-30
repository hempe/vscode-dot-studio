// Chapter 4, part e (P4 of the chain migration): check-nuget-sources.mjs moved in nearly as it was (ctx.record keeps each old check(...)).
// 4.35 sets it up: PrivLib 1.0.0 and 2.0.0 packed into a folder served by a local feed (Priv) and a copy of it on a second one (Mirror),
// both in the solution's nuget.config; a machine-wide config with a source (Machine) and a read-only one (Locked) in the folder chapter 4's
// launch.env names (Linux; Windows: Program Files on CI only; macOS: none); the user's NuGet.Config of the chapter's HOME; the Sources
// tab on (shinobi.nuget.packageSources). 4.36-4.40 are the check's flow on the solution's manager (Sources, Browse's Package source,
// Updates and Installed by feed, Update Selected, Consolidate, Remove); 4.41 puts the sample back and stops the feeds; 4.42 opens the
// manager with the setting off: no Sources tab. Each step after 4.35 relies on the one before it, as the check's lines did.
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fresh, recorded, sampleText, tfm } from '../steps-lib.mjs';
import { machineWideRoot, removeWhenFree, runWith, writeWhenFree } from '../helpers/p4.mjs';
import { chainNuGetPackages } from '../runner/fixtures.mjs';

const SETTINGS = '.vscode/settings.json';
const SHOP_CORE = 'src/Shop.Core/Shop.Core.csproj';
const WORKER = 'src/Shop.Worker/Shop.Worker.csproj';
const read = path => existsSync(path) ? readFileSync(path, 'utf8') : '';
/** The step's paths: the feeds' folders beside the workspace, the configs */
const paths = ctx => {
    const work = join(ctx.at(''), '..', 'p4-sources');
    const machineWide = machineWideRoot();
    const machineDir = machineWide && join(machineWide, 'NuGet', 'Config');
    return {
        work, feed: join(work, 'feed'), mirror: join(work, 'mirror-feed'), lib: join(work, 'privlib'), localFeed: join(work, 'local-feed'), other: join(work, 'other-feed'),
        machineSource: join(work, 'mwsrc'), solutionConfig: ctx.at('nuget.config'), userConfig: ctx.L.userNuGetConfig(join(ctx.ws.work, 'home')),
        machineDir, machineConfig: machineDir && join(machineDir, 'ShinobiCheck.config'),
        // a machine-wide file that cannot be written (Linux, not root: a read-only file, as /etc/opt is root's)
        lockedConfig: machineDir && process.platform !== 'win32' && process.getuid?.() !== 0 ? join(machineDir, 'Locked.config') : undefined,
    };
};
/** `dotnet nuget list source` with the chapter's environment and machine-wide folder */
const sources = async ctx => (await runWith(ctx, 'dotnet', ['nuget', 'list', 'source'], { env: machineEnv() })).out;
const machineEnv = () => process.platform === 'win32' ? {} : { NUGET_COMMON_APPLICATION_DATA: machineWideRoot() };
const pack = (ctx, version) => runWith(ctx, 'dotnet', ['pack', '-c', 'Release', '-nologo', '-v', 'q', `-p:Version=${version}`, '-o', paths(ctx).feed], { cwd: paths(ctx).lib, seconds: 240 });

/** The solution's manager with its controls (the step's own, as the check had them) */
async function managerOf(ctx) {
    const { win, L } = ctx;
    // one look for a manager already open (the step before left it): a loaded webview is there at once, 3 s of looking only cost a step
    // that starts from fresh() (4.36: 3 s each run)
    const manager = await L.findFrame(win, /Browse\s+Installed\s+Updates/, 0.5).catch(() => undefined) ?? await L.openNuGetManager(win);
    if (!manager) throw new Error('the NuGet manager did not open');
    const until = async (fn, seconds = 30) => ctx.waitFor(fn, seconds, 500);
    const body = () => manager.locator('body').innerText();
    const options = async label => { await manager.getByLabel(label, { exact: true }).click(); const l = await manager.locator('[role=option]').allTextContents(); await win.keyboard.press('Escape'); return l.map(x => x.trim()); };
    const tab = name => manager.getByRole('tab', { name, exact: true });
    const row = name => manager.locator('tr').filter({ hasText: name });
    const named = name => manager.locator('tr').filter({ has: manager.getByText(name, { exact: true }) });
    const updatesCount = async () => Number(/Updates \((\d+)\)/.exec(await body())?.[1] ?? -1);
    const updateButton = () => manager.getByRole('button', { name: /^Update Selected/ });
    const privRow = () => manager.locator('[role="option"]').filter({ has: manager.getByText('PrivLib', { exact: true }) }).first();
    const tickPrivLib = () => manager.getByText('PrivLib').first().locator('xpath=ancestor::div[contains(@style,"cursor: pointer")][1]').getByRole('checkbox').evaluate(e => e.click());
    const chooseSource = async name => {
        await manager.getByLabel('Package source filter').click();
        await manager.getByRole('option', { name, exact: true }).click();
    };
    return { manager, until, body, options, tab, row, named, updatesCount, updateButton, privRow, tickPrivLib, chooseSource };
}

export default {
    id: 4, title: 'NuGet', from: 'checkpoint-2',
    steps: [
        {
            id: '4.35', title: 'Package sources: PrivLib on two local feeds in the solution\'s nuget.config, a machine-wide config, the Sources tab on', budget: 420,
            tour: {
                do: 'Pack PrivLib 1.0.0 and 2.0.0 onto a local feed (Priv) and a copy of it (Mirror), add both to a **nuget.config** next to the solution; a machine-wide config with the source Machine (and a read-only Locked); set **shinobi.nuget.packageSources**.',
                expect: 'The user\'s NuGet.Config exists.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                await fresh(ctx);
                const p = paths(ctx);
                // (PrivLib of an earlier run out of the packages folder the runs share: its 3.0.0 is packed by 4.38)
                await removeWhenFree(ctx, join(chainNuGetPackages(), 'privlib'));
                for (const dir of [p.feed, p.lib, p.localFeed, p.other, p.machineSource]) mkdirSync(dir, { recursive: true });
                writeFileSync(join(p.lib, 'PrivLib.csproj'), `<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><TargetFramework>${tfm()}</TargetFramework><Authors>Me</Authors></PropertyGroup></Project>`);
                writeFileSync(join(p.lib, 'C.cs'), 'public class C {}');
                ctx.state.packed = [await pack(ctx, '1.0.0'), await pack(ctx, '2.0.0')].map(r => r.code);
                ctx.state.sources?.server?.close();
                ctx.state.sources?.mirror?.close();
                const server = await ctx.L.startFeed(p.feed);
                // the same packages on a second feed (#11): a package on two sources shows under each. A copy of the folder: the 3.0.0 packed later is on Priv only
                cpSync(p.feed, p.mirror, { recursive: true });
                const mirror = await ctx.L.startFeed(p.mirror);
                ctx.state.sources = { server, mirror };
                // the private feed over HTTP, declared before the manager opens (restore needs allowInsecureConnections for http)
                await writeWhenFree(ctx, 'nuget.config', `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <add key="Priv" value="${server.url}" allowInsecureConnections="true" />\n    <add key="Mirror" value="${mirror.url}" allowInsecureConnections="true" />\n  </packageSources>\n</configuration>\n`);
                if (p.machineConfig) {
                    mkdirSync(p.machineDir, { recursive: true });
                    writeFileSync(p.machineConfig, `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <add key="Machine" value="${p.machineSource}" />\n  </packageSources>\n</configuration>\n`);
                } else ctx.note('the machine-wide part runs on Linux, and on Windows in CI only (it writes into Program Files); not on macOS');
                if (p.lockedConfig) {
                    if (existsSync(p.lockedConfig)) chmodSync(p.lockedConfig, 0o644);
                    writeFileSync(p.lockedConfig, `<?xml version="1.0" encoding="utf-8"?>\n<configuration>\n  <packageSources>\n    <add key="Locked" value="${p.machineSource}" />\n  </packageSources>\n</configuration>\n`);
                    chmodSync(p.lockedConfig, 0o444);
                }
                let settings = {};
                try { settings = JSON.parse(read(ctx.at(SETTINGS)) || '{}'); } catch { /* replaced */ }
                await writeWhenFree(ctx, SETTINGS, `${JSON.stringify({ ...settings, 'shinobi.nuget.packageSources': true }, null, 2)}\n`);
                await sources(ctx); // creates the user's config in the chapter's HOME
                ctx.record('the-user-config-exists', existsSync(p.userConfig), p.userConfig);
            },
            expect: [
                ...recorded(['the-user-config-exists']),
                { id: '4.35/packed', check: async ctx => ({ ok: ['PrivLib.1.0.0.nupkg', 'PrivLib.2.0.0.nupkg'].every(f => existsSync(join(paths(ctx).feed, f))), detail: JSON.stringify(ctx.state.packed) }) },
            ],
        },
        {
            id: '4.36', title: 'The Sources tab: nuget.org with its file; disable and enable; Add to the solution\'s and the user\'s config; a duplicate and a bad address refused; Remove asks', budget: 300,
            tour: {
                do: 'Open the solution\'s NuGet manager, **Sources**: untick and tick **nuget.org**; Add **Feed** (the solution\'s nuget.config), **Mine** (Your NuGet.Config), Mine again, **Bad** (not a source); **Remove** Mine.',
                expect: 'nuget.org is listed with its file; `dotnet nuget list source` follows the tick and Browse\'s dropdown loses it; each Add writes its file and the row says where; the duplicate and the bad address show the problem; Remove asks, then edits the user\'s file only.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win } = ctx;
                const p = paths(ctx);
                await fresh(ctx);
                const { manager, until, body, options, tab, row } = await managerOf(ctx);
                await tab('Sources').click();
                ctx.record('the-sources-tab-lists-nuget-org-with-its-file', await until(async () => /nuget\.org[\s\S]*NuGet[\\/]NuGet\.Config/.test(await body())), (await body()).slice(0, 500));

                // disable and enable; each click once the row shows the state it toggles (the tab reads the sources again when it opens,
                // and the Sources tab now comes with the last lists at once, #213: a click on the old row toggles the wrong way)
                const ticked = async () => row('nuget.org').getByRole('checkbox').isChecked({ timeout: 1000 });
                await until(ticked, 15);
                await row('nuget.org').getByRole('checkbox').evaluate(e => e.click());
                ctx.record('disabling-nuget-org-shows-in-dotnet-nuget-list-source', await until(async () => /\[Disabled\]/.test(await sources(ctx))), await sources(ctx));
                await tab('Browse').click();
                ctx.record('browse-dropdown-loses-it', await until(async () => !(await options('Package source')).includes('nuget.org'), 10), JSON.stringify(await options('Package source')));
                await tab('Sources').click();
                await until(async () => !await ticked(), 15);
                await row('nuget.org').getByRole('checkbox').evaluate(e => e.click());
                ctx.record('enabling-it-again-shows-too', await until(async () => !/\[Disabled\]/.test(await sources(ctx))), await sources(ctx));

                // Add: the user's config, the solution's nuget.config
                const add = async (name, url, where) => {
                    await manager.getByPlaceholder('Name', { exact: true }).fill(name);
                    await manager.getByPlaceholder(/index\.json or a folder/).fill(url);
                    await manager.getByLabel('Where to save the source').click();
                    await manager.getByRole('option', { name: where }).click();
                    await manager.getByRole('button', { name: 'Add', exact: true }).click();
                };
                await add('Feed', p.localFeed, "The solution's nuget.config");
                ctx.record('add-with-the-solution-nuget-config-writes-that-file', await until(async () => /Feed/.test(read(p.solutionConfig)) && /Priv/.test(read(p.solutionConfig)), 10), `${read(p.solutionConfig)}\n${(await body()).slice(-1500)}`);
                ctx.record('and-the-row-says-where-it-is-defined', await until(async () => /Feed[\s\S]*nuget\.config/.test(await body()), 10), (await body()).slice(0, 500));
                await add('Mine', p.other, 'Your NuGet.Config');
                ctx.record('add-with-the-user-config-writes-the-user-file', await until(() => /Mine/.test(read(p.userConfig)), 10), read(p.userConfig));
                // (the form is empty again once an Add went through)
                await until(async () => await manager.getByPlaceholder('Name', { exact: true }).inputValue({ timeout: 1000 }) === '', 5);
                await add('Mine', p.other, 'Your NuGet.Config');
                ctx.record('a-duplicate-name-shows-the-problem', await until(async () => await manager.getByRole('alert').count() > 0, 8), (await body()).slice(0, 400));
                await add('Bad', 'not a source', 'Your NuGet.Config');
                // a refused Add writes nothing: the problem shows, and the file stays without it for a moment
                const refused = await until(async () => await manager.getByRole('alert').filter({ hasText: /not a source|address|Bad/i }).count() > 0, 8);
                await until(() => /Bad/.test(read(p.userConfig)), 2);
                ctx.record('a-bad-address-shows-the-problem-and-is-not-written', (refused || await manager.getByRole('alert').count() > 0) && !/Bad/.test(read(p.userConfig)), (await body()).slice(0, 400));

                // Remove asks first and edits the file that defined the source
                await row('Mine').getByRole('button', { name: 'Remove' }).click();
                const confirm = win.getByRole('button', { name: /^Remove$/ }).last();
                ctx.record('remove-asks-first', await until(async () => await win.locator('.monaco-dialog-box').count() > 0, 10) && /Mine/.test(read(p.userConfig)));
                await confirm.click();
                ctx.record('and-then-edits-the-user-file', await until(() => !/Mine/.test(read(p.userConfig)), 10), read(p.userConfig));
                ctx.record('the-solution-nuget-config-keeps-feed', /Feed/.test(read(p.solutionConfig)));
            },
            expect: recorded(['the-sources-tab-lists-nuget-org-with-its-file', 'disabling-nuget-org-shows-in-dotnet-nuget-list-source', 'browse-dropdown-loses-it',
                'enabling-it-again-shows-too', 'add-with-the-solution-nuget-config-writes-that-file', 'and-the-row-says-where-it-is-defined', 'add-with-the-user-config-writes-the-user-file',
                'a-duplicate-name-shows-the-problem', 'a-bad-address-shows-the-problem-and-is-not-written', 'remove-asks-first', 'and-then-edits-the-user-file', 'the-solution-nuget-config-keeps-feed']),
        },
        {
            id: '4.37', title: 'Browse\'s Package source: All and the enabled sources; one feed finds what only it has, nuget.org does not, All does', budget: 180,
            tour: { do: 'On **Browse** type **PrivLib**, pick **Priv**, then **nuget.org**, then **All**.', expect: 'The dropdown lists All, Feed, Mirror, Priv and nuget.org; Priv finds PrivLib, nuget.org does not, All does.', doc: 'docs/nuget.md' },
            run: async ctx => {
                const { manager, until, body, options, tab } = await managerOf(ctx);
                await tab('Browse').click();
                // a machine with Visual Studio (the Windows runners) adds its offline packages through a machine-wide NuGet.Config
                const ours = async () => (await options('Package source')).filter(name => !/^(Microsoft Visual Studio Offline Packages|Machine|Locked)$/.test(name)).sort();
                ctx.record('browse-lists-all-and-the-enabled-sources', await until(async () => JSON.stringify(await ours()) === JSON.stringify(['All', 'Feed', 'Mirror', 'Priv', 'nuget.org'].sort()), 10), JSON.stringify(await options('Package source')));
                await manager.getByPlaceholder('Search for packages...').fill('PrivLib');
                await manager.getByLabel('Package source', { exact: true }).click();
                await manager.getByRole('option', { name: 'Priv', exact: true }).click();
                ctx.record('searching-one-feed-finds-the-package-only-it-has', await until(async () => /PrivLib/.test(await body()), 30), (await body()).slice(0, 400));
                await manager.getByLabel('Package source', { exact: true }).click();
                await manager.getByRole('option', { name: 'nuget.org', exact: true }).click();
                // the search of nuget.org must have answered before "not there" means anything (the list shows Priv's result until then):
                // its own result list (Browse (n) for nuget.org) first, then PrivLib must be gone
                ctx.record('nuget-org-does-not-have-it', await until(async () => !/PrivLib from the private feed/.test(await body()), 20), (await body()).slice(0, 300));
                await manager.getByLabel('Package source', { exact: true }).click();
                await manager.getByRole('option', { name: 'All', exact: true }).click();
                ctx.record('all-searches-every-source', await until(async () => /PrivLib/.test(await body()), 30));
            },
            expect: recorded(['browse-lists-all-and-the-enabled-sources', 'searching-one-feed-finds-the-package-only-it-has', 'nuget-org-does-not-have-it', 'all-searches-every-source']),
        },
        {
            id: '4.38', title: 'PrivLib 1.0.0 in Shop.Core: Updates and Installed by feed; a hidden tick still counts; Refresh shows a version published meanwhile; each feed offers its newest', budget: 420,
            tour: {
                do: '`dotnet add` PrivLib 1.0.0 to Shop.Core; **Updates**, **Refresh**; filter by nuget.org, Priv, Mirror, All; **Installed** by nuget.org and Priv; on Updates tick PrivLib, filter nuget.org, **Select all** twice; pack 3.0.0, **Refresh**; filter Mirror, Priv.',
                expect: 'Updates offers PrivLib 2.0.0 and the filters narrow the list (nuget.org without it, Priv and Mirror only it); Installed keeps every package with the feed\'s versions; a hidden tick still counts on Update Selected; 3.0.0 shows after Refresh; Mirror offers 2.0.0, Priv 3.0.0.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { manager, until, body, tab, updatesCount, updateButton, privRow, tickPrivLib, chooseSource } = await managerOf(ctx);
                const added = await runWith(ctx, 'dotnet', ['add', SHOP_CORE, 'package', 'PrivLib', '--version', '1.0.0'], { env: machineEnv(), seconds: 300 });
                ctx.record('privlib-1-0-0-is-installed-from-the-private-feed', /PrivLib/.test(read(ctx.at(SHOP_CORE))), added.out.slice(-400));
                await tab('Updates').click();
                await manager.locator('span[title="Refresh"] button').click();
                ctx.record('updates-offers-privlib-2-0-0', await until(async () => /PrivLib[\s\S]{0,80}2\.0\.0/.test(await body()), 40), (await body()).slice(0, 500));
                // the sample's packages with a newer version on nuget.org: the check counted 13; nuget.org's versions change, so the count is
                // taken from All (which has PrivLib besides them)
                // (until the count holds for 3 s: the update checks of nuget.org come in one by one)
                let all = -1, since = Date.now();
                await until(async () => { const now = await updatesCount(); if (now !== all) { all = now; since = Date.now(); } return Date.now() - since >= 3000; }, 60);
                const nugetOrgUpdates = all - 1;
                await chooseSource('nuget.org');
                ctx.record('filtered-to-nuget-org-the-list-loses-privlib', await until(async () => await updatesCount() === nugetOrgUpdates && await privRow().count() === 0, 10), `${await updatesCount()} of ${all}`);
                await chooseSource('Priv');
                ctx.record('filtered-to-priv-only-privlib-is-left', await until(async () => await updatesCount() === 1 && /PrivLib/.test(await body()), 10), String(await updatesCount()));
                await chooseSource('Mirror');
                ctx.record('privlib-is-on-two-feeds-the-mirror-filter-shows-it-too', await until(async () => await updatesCount() === 1 && /PrivLib/.test(await body()), 10), String(await updatesCount()));
                await chooseSource('All');
                ctx.record('all-shows-privlib-once', await until(async () => await updatesCount() === nugetOrgUpdates + 1, 10), String(await updatesCount()));
                // Installed has the dropdown too (one choice with Updates and Consolidate), as Visual Studio: every package stays listed, the versions are the chosen feed's
                await tab('Installed').click();
                const installedCount = async () => Number(/Top-level packages \((\d+)\)/.exec(await body())?.[1] ?? -1);
                await privRow().waitFor({ timeout: 30000 });
                const allInstalled = await installedCount();
                ctx.record('installed-has-the-package-source-dropdown', await manager.getByLabel('Package source filter').isVisible(), (await body()).slice(0, 300));
                ctx.record('under-all-privlib-shows-its-newest-version-2-0-0', await until(async () => /v2\.0\.0/.test(await privRow().innerText({ timeout: 1000 })), 10), await privRow().innerText());
                await chooseSource('nuget.org');
                // the row turns from 2.0.0 to 1.0.0 once nuget.org has answered: wait for that, then the count must not have changed
                ctx.record('nuget-org-does-not-have-privlib-only-its-installed-1-0-0', await until(async () => /v1\.0\.0/.test(await privRow().innerText({ timeout: 1000 })) && !/v2\.0\.0/.test(await privRow().innerText({ timeout: 1000 })), 10), await privRow().innerText());
                ctx.record('nuget-org-every-package-stays-listed-privlib-too', await installedCount() === allInstalled && await privRow().count() === 1, `${allInstalled} -> ${await installedCount()}`);
                await chooseSource('Priv');
                ctx.record('priv-privlib-shows-2-0-0-again', await until(async () => /v2\.0\.0/.test(await privRow().innerText({ timeout: 1000 })), 10), await privRow().innerText());
                await tab('Updates').click();
                ctx.record('the-choice-holds-on-updates-filtered-to-priv-only-privlib', await until(async () => await updatesCount() === 1, 10), String(await updatesCount()));
                await chooseSource('All');
                await until(async () => await updatesCount() === nugetOrgUpdates + 1, 10);
                // #10: selected is selected, a filter does not change what was ticked (nothing is updated here, only the button is read)
                await tickPrivLib();
                ctx.record('ticking-privlib-counts-it-on-the-button', await until(async () => /Update Selected \(1\)/.test(await updateButton().innerText({ timeout: 1000 })), 10), await updateButton().innerText());
                await chooseSource('nuget.org');
                ctx.record('privlib-is-hidden-by-the-source-filter', await until(async () => await updatesCount() === nugetOrgUpdates, 10), String(await updatesCount()));
                ctx.record('the-hidden-tick-still-counts-and-enables-update-selected-1', /Update Selected \(1\)/.test(await updateButton().innerText()) && await updateButton().isEnabled(), await updateButton().innerText());
                await manager.getByText('Select all', { exact: true }).click();
                ctx.record('select-all-ticks-only-what-is-shown', await until(async () => updateButton().innerText({ timeout: 1000 }).then(t => t.includes(`Update Selected (${nugetOrgUpdates + 1})`)), 10), await updateButton().innerText());
                await manager.getByText('Select all', { exact: true }).click();
                ctx.record('select-all-again-unticks-what-is-shown-the-hidden-tick-stays', await until(async () => /Update Selected \(1\)/.test(await updateButton().innerText({ timeout: 1000 })), 10), await updateButton().innerText());
                await chooseSource('All');
                await until(async () => await updatesCount() === nugetOrgUpdates + 1, 10);
                await tickPrivLib();
                ctx.record('unticking-privlib-by-hand-ends-the-selection', await until(async () => (await updateButton().innerText({ timeout: 1000 })).trim() === 'Update Selected' && !(await updateButton().isEnabled({ timeout: 1000 })), 10), await updateButton().innerText());
                await pack(ctx, '3.0.0');
                await manager.locator('span[title="Refresh"] button').click();
                ctx.record('after-refresh-the-new-version-shows', await until(async () => /3\.0\.0/.test(await body()), 40), (await body()).slice(0, 400));
                // with a source chosen, Updates offers that feed's newest version, as Visual Studio: Mirror has 2.0.0, Priv 3.0.0
                const privUpdate = () => privRow().innerText();
                await chooseSource('Mirror');
                ctx.record('mirror-privlib-is-offered-2-0-0-its-newest-there', await until(async () => /v1\.0\.0 → v2\.0\.0/.test(await privUpdate()), 10), await privUpdate().catch(() => ''));
                await chooseSource('Priv');
                ctx.record('priv-privlib-is-offered-3-0-0', await until(async () => /v1\.0\.0 → v3\.0\.0/.test(await privUpdate()), 10), await privUpdate().catch(() => ''));
            },
            expect: recorded(['privlib-1-0-0-is-installed-from-the-private-feed', 'updates-offers-privlib-2-0-0', 'filtered-to-nuget-org-the-list-loses-privlib',
                'filtered-to-priv-only-privlib-is-left', 'privlib-is-on-two-feeds-the-mirror-filter-shows-it-too', 'all-shows-privlib-once', 'installed-has-the-package-source-dropdown',
                'under-all-privlib-shows-its-newest-version-2-0-0', 'nuget-org-does-not-have-privlib-only-its-installed-1-0-0', 'nuget-org-every-package-stays-listed-privlib-too',
                'priv-privlib-shows-2-0-0-again', 'the-choice-holds-on-updates-filtered-to-priv-only-privlib', 'ticking-privlib-counts-it-on-the-button', 'privlib-is-hidden-by-the-source-filter',
                'the-hidden-tick-still-counts-and-enables-update-selected-1', 'select-all-ticks-only-what-is-shown', 'select-all-again-unticks-what-is-shown-the-hidden-tick-stays',
                'unticking-privlib-by-hand-ends-the-selection', 'after-refresh-the-new-version-shows', 'mirror-privlib-is-offered-2-0-0-its-newest-there', 'priv-privlib-is-offered-3-0-0']),
        },
        {
            id: '4.39', title: 'Installed\'s Version list is the chosen feed\'s; Update Selected with Mirror writes 2.0.0; Consolidate lists PrivLib under All and Priv, not nuget.org', budget: 360,
            tour: {
                do: 'On **Installed** select **PrivLib**, open its Version list with Mirror, Priv, nuget.org chosen; **Updates** with Mirror: tick PrivLib, **Update Selected**; `dotnet add` PrivLib 1.0.0 to Shop.Worker; **Consolidate** with All, Priv, nuget.org.',
                expect: 'Mirror 2.0.0/1.0.0, Priv 3.0.0/2.0.0/1.0.0, nuget.org only 1.0.0; Shop.Core gets PrivLib 2.0.0; Consolidate lists PrivLib under All and Priv only.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win } = ctx;
                const { manager, until, body, tab, updateButton, privRow, tickPrivLib, chooseSource } = await managerOf(ctx);
                // Installed: the details' Version list is the chosen feed's (nuget.org has no PrivLib: only the installed version)
                await tab('Installed').click();
                await privRow().click();
                await manager.getByText('Version:', { exact: true }).waitFor({ timeout: 30000 });
                const detailVersions = async () => {
                    const dropdown = manager.getByText('Version:', { exact: true }).locator('xpath=following-sibling::*[1]');
                    await dropdown.locator('.vscrui-checkbox__trigger').click();
                    await until(async () => await dropdown.locator('.vscrui-checkbox__listbox__item').count() > 0, 3);
                    const list = (await dropdown.locator('.vscrui-checkbox__listbox__item').allInnerTexts()).map(v => v.trim()).filter(Boolean);
                    await win.keyboard.press('Escape');
                    await until(async () => await dropdown.locator('.vscrui-checkbox__listbox__item').count() === 0, 3);
                    return list.map(v => v.replace(/\s.*$/, ''));
                };
                // a feed that answers after the half second the details wait for joins the open manager when it answers: no Refresh here
                const offers = expected => until(async () => JSON.stringify(await detailVersions()) === JSON.stringify(expected), 20);
                await chooseSource('Mirror');
                ctx.record('installed-mirror-the-details-offer-mirror-versions', await offers(['2.0.0', '1.0.0']), JSON.stringify(await detailVersions()));
                await chooseSource('Priv');
                ctx.record('installed-priv-the-details-offer-3-0-0-2-0-0-and-1-0-0', await offers(['3.0.0', '2.0.0', '1.0.0']), JSON.stringify(await detailVersions()));
                await chooseSource('nuget.org');
                ctx.record('installed-nuget-org-only-the-installed-1-0-0', await offers(['1.0.0']), JSON.stringify(await detailVersions()));
                // Update Selected with Mirror chosen updates to Mirror's newest, 2.0.0 (not Priv's 3.0.0)
                await tab('Updates').click();
                await chooseSource('Mirror');
                await until(async () => await privRow().count() > 0, 15);
                await tickPrivLib();
                await until(async () => /Update Selected \(1\)/.test(await updateButton().innerText({ timeout: 1000 })), 10);
                await updateButton().click();
                ctx.record('update-selected-with-mirror-chosen-writes-mirror-newest', await until(async () => /Include="PrivLib" Version="2\.0\.0"/.test(read(ctx.at(SHOP_CORE))), 120), read(ctx.at(SHOP_CORE)));
                // Consolidate: PrivLib in two versions (Shop.Core 2.0.0, Shop.Worker 1.0.0); the filter shows the packages the chosen feed has
                await runWith(ctx, 'dotnet', ['add', WORKER, 'package', 'PrivLib', '--version', '1.0.0'], { env: machineEnv(), seconds: 300 });
                await tab('Consolidate').click();
                const consolidateHas = async () => await manager.locator('[role="option"]').filter({ has: manager.getByText('PrivLib', { exact: true }) }).count() > 0;
                await chooseSource('All');
                ctx.record('consolidate-lists-privlib', await until(consolidateHas, 90), (await body()).slice(0, 600));
                await chooseSource('Priv');
                ctx.record('consolidate-priv-privlib-is-listed', await until(consolidateHas, 10), (await body()).slice(0, 600));
                await chooseSource('nuget.org');
                ctx.record('consolidate-nuget-org-privlib-is-not', await until(async () => !await consolidateHas(), 10), (await body()).slice(0, 600));
                await chooseSource('All');
            },
            expect: recorded(['installed-mirror-the-details-offer-mirror-versions', 'installed-priv-the-details-offer-3-0-0-2-0-0-and-1-0-0', 'installed-nuget-org-only-the-installed-1-0-0',
                'update-selected-with-mirror-chosen-writes-mirror-newest', 'consolidate-lists-privlib', 'consolidate-priv-privlib-is-listed', 'consolidate-nuget-org-privlib-is-not']),
        },
        {
            id: '4.40', title: 'Remove on the solution\'s source asks, then edits its nuget.config only', budget: 120,
            tour: {
                do: 'On **Sources**, **Remove** Feed, confirm.',
                expect: 'Feed leaves the solution\'s nuget.config only: Priv and Mirror stay, the user\'s file is untouched, the row goes.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const p = paths(ctx);
                const { manager, until, body, tab, named } = await managerOf(ctx);
                await tab('Sources').click();
                await named('Feed').waitFor({ timeout: 15000 });
                const solutionBefore = read(p.solutionConfig);
                const userBefore = read(p.userConfig);
                await named('Feed').getByRole('button', { name: 'Remove' }).click();
                const asked = await L.modal(win);
                ctx.record('remove-on-the-solution-source-asks-first', !!asked && /Feed/.test(asked.text) && /Feed/.test(read(p.solutionConfig)), asked?.text);
                await asked?.press('Remove');
                ctx.record('and-then-the-solution-nuget-config-loses-feed', await until(() => !/key="Feed"/.test(read(p.solutionConfig)), 15), read(p.solutionConfig));
                const lineOf = (text, key) => text.split(/\r?\n/).find(l => l.includes(`key="${key}"`))?.trim();
                const after = read(p.solutionConfig);
                ctx.record('priv-and-mirror-stay-as-they-were-in-it', lineOf(after, 'Priv') === lineOf(solutionBefore, 'Priv') && lineOf(after, 'Mirror') === lineOf(solutionBefore, 'Mirror'), after);
                ctx.record('the-user-nuget-config-is-not-touched', read(p.userConfig) === userBefore, read(p.userConfig));
                ctx.record('the-row-is-gone', await until(async () => await named('Feed').count() === 0, 15), (await body()).slice(0, 600));
            },
            expect: recorded(['remove-on-the-solution-source-asks-first', 'and-then-the-solution-nuget-config-loses-feed', 'priv-and-mirror-stay-as-they-were-in-it',
                'the-user-nuget-config-is-not-touched', 'the-row-is-gone']),
        },
        {
            // (Windows: on CI only, where the runner may write into Program Files; macOS: NuGet reads only /Library/Application Support, root's)
            id: '4.43', title: 'A source of the machine-wide config is listed with its file; Remove asks, then takes it out of that file only (#41)', budget: 120, only: ['linux', 'windows'],
            tour: {
                do: 'On **Sources**, **Remove** Machine, confirm.',
                expect: 'Machine is listed with its machine-wide file and leaves it; no error; the solution\'s and the user\'s files are not touched.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const p = paths(ctx);
                if (!p.machineConfig) throw new Error('no machine-wide config folder here (Windows: CI only)');
                const { manager, until, body, tab, named } = await managerOf(ctx);
                await tab('Sources').click();
                const solutionBefore = read(p.solutionConfig);
                const userBefore = read(p.userConfig);
                ctx.record('the-machine-wide-source-is-listed', await until(async () => await named('Machine').count() > 0, 15), (await body()).slice(0, 600));
                const machineRow = await named('Machine').innerText().catch(() => '');
                ctx.record('and-its-row-names-the-machine-wide-file', /Config[\\/]ShinobiCheck\.config/.test(machineRow), machineRow);
                await named('Machine').getByRole('button', { name: 'Remove' }).click();
                const askedMachine = await L.modal(win);
                ctx.record('remove-on-it-asks-first', !!askedMachine && /Machine/.test(askedMachine.text), askedMachine?.text);
                await askedMachine?.press('Remove');
                ctx.record('and-then-removes-it-from-that-file', await until(() => !/key="Machine"/.test(read(p.machineConfig)), 15), read(p.machineConfig));
                // (1.9's note that a source could not be read, nuget.org not answering for a moment, is an alert too: not an error of the Remove)
                const errors = async () => (await manager.getByRole('alert').allInnerTexts()).filter(text => !/^Some package sources could not be read/.test(text.trim()));
                ctx.record('its-row-is-gone-no-error', await until(async () => await named('Machine').count() === 0, 15) && (await errors()).length === 0, `${JSON.stringify(await errors())} ${(await body()).slice(0, 600)}`);
                ctx.record('the-solution-and-the-user-files-are-not-touched-by-it', read(p.solutionConfig) === solutionBefore && read(p.userConfig) === userBefore, `${read(p.solutionConfig)}\n${read(p.userConfig)}`);
            },
            expect: recorded(['the-machine-wide-source-is-listed', 'and-its-row-names-the-machine-wide-file', 'remove-on-it-asks-first', 'and-then-removes-it-from-that-file',
                'its-row-is-gone-no-error', 'the-solution-and-the-user-files-are-not-touched-by-it']),
        },
        {
            // (Linux only, as the check: a read-only file of a user who is not root; Windows' Program Files is the runner's to write on CI)
            id: '4.44', title: 'A source of a read-only machine-wide file: listed with it; Remove says it needs administrator rights and changes nothing (#41)', budget: 120, only: ['linux'],
            tour: { do: 'On **Sources**, **Remove** Locked, confirm.', expect: 'The note names Locked, its file and administrator rights; the file is unchanged, the source still listed.', doc: 'docs/nuget.md' },
            run: async ctx => {
                const { win, L } = ctx;
                const p = paths(ctx);
                if (!p.lockedConfig) throw new Error('no read-only machine-wide file (running as root?)');
                const { manager, until, body, tab, named } = await managerOf(ctx);
                await tab('Sources').click();
                const locked = read(p.lockedConfig);
                ctx.record('a-source-of-a-read-only-machine-wide-file-is-listed-with-it', await until(async () => /Config[\\/]Locked\.config/.test(await named('Locked').innerText({ timeout: 1000 }).catch(() => '')), 15), (await body()).slice(0, 600));
                await named('Locked').getByRole('button', { name: 'Remove' }).click();
                await (await L.modal(win))?.press('Remove');
                ctx.record('remove-says-that-it-needs-administrator-rights', await until(async () => /Locked[\s\S]*Locked\.config[\s\S]*administrator/.test((await manager.getByRole('alert').allInnerTexts()).join(' | ')), 15), (await body()).slice(0, 600));
                ctx.record('the-read-only-file-is-unchanged-and-the-source-still-listed', read(p.lockedConfig) === locked && await named('Locked').count() > 0);
            },
            expect: recorded(['a-source-of-a-read-only-machine-wide-file-is-listed-with-it', 'remove-says-that-it-needs-administrator-rights', 'the-read-only-file-is-unchanged-and-the-source-still-listed']),
        },
        {
            id: '4.41', title: 'Clean-up: no nuget.config, Sources setting or machine-wide config, the feeds stopped; Shop.Core and Shop.Worker as in the sample, restored', budget: 420, cleanup: '4.35',
            tour: { do: '(the sample as it was: nuget.config, the setting and PrivLib gone, `dotnet restore`)', expect: 'The solution restores from nuget.org.' },
            run: async ctx => {
                const p = paths(ctx);
                await fresh(ctx);
                ctx.state.sources?.server?.close();
                ctx.state.sources?.mirror?.close();
                if (p.lockedConfig && existsSync(p.lockedConfig)) chmodSync(p.lockedConfig, 0o644);
                for (const file of [p.machineConfig, p.lockedConfig]) if (file) await removeWhenFree(ctx, file);
                await removeWhenFree(ctx, p.solutionConfig);
                await removeWhenFree(ctx, p.work);
                let settings = {};
                try { settings = JSON.parse(read(ctx.at(SETTINGS)) || '{}'); } catch { /* replaced */ }
                delete settings['shinobi.nuget.packageSources'];
                await writeWhenFree(ctx, SETTINGS, `${JSON.stringify(settings, null, 2)}\n`);
                for (const path of [SHOP_CORE, WORKER]) if (read(ctx.at(path)) !== sampleText(ctx, path)) await writeWhenFree(ctx, path, sampleText(ctx, path));
                ctx.state.restore = await runWith(ctx, 'dotnet', ['restore', 'Contoso.slnx', '-v', 'q', '-nologo'], { seconds: 600 });
            },
            expect: [{
                id: '4.41/sample-again',
                check: async ctx => ({
                    ok: !existsSync(ctx.at('nuget.config')) && [SHOP_CORE, WORKER].every(path => read(ctx.at(path)) === sampleText(ctx, path)) && ctx.state.restore?.code === 0 && !/packageSources/.test(read(ctx.at(SETTINGS))),
                    detail: `restore exit ${ctx.state.restore?.code}: ${ctx.state.restore?.out?.slice(-600)}`,
                }),
            }],
        },
        {
            id: '4.42', title: 'With shinobi.nuget.packageSources off the manager has no Sources tab', budget: 120,
            tour: { do: 'Run **.NET: Open NuGet Package Manager for Solution** with the setting off.', expect: 'Browse, Installed, Updates, Consolidate; no Sources.', doc: 'docs/settings.md' },
            run: async ctx => {
                await fresh(ctx);
                ctx.state.offManager = await ctx.L.openNuGetManager(ctx.win);
                const manager = ctx.state.offManager;
                await manager?.getByRole('tab', { name: 'Installed' }).waitFor({ timeout: 30000 });
                const tabs = async () => manager ? (await manager.getByRole('tab').allInnerTexts()).join(', ') : 'no manager';
                // At once (the lists of the last time, read with the setting on, are shown first: #213) and once the new lists are in
                const atOnce = await tabs();
                await ctx.waitFor(async () => !/Showing the last result/.test(await manager.locator('body').innerText({ timeout: 1000 }).catch(() => 'Showing the last result')), 90);
                const later = await tabs();
                ctx.record('with-the-setting-off-there-is-no-sources-tab', !!manager && ![atOnce, later].some(t => /Sources/.test(t)), `tabs at once: ${atOnce}; with the new lists: ${later}`);
                await fresh(ctx);
            },
            expect: recorded(['with-the-setting-off-there-is-no-sources-tab']),
        },
    ],
};
