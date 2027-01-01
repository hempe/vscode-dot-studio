// Side tour S-cpm (P5 of the chain migration): Central Package Management on src/__fixtures__/central-packages/cpm (Central.slnx: App
// and OptOut with central versions, Legacy without CPM, Override with a VersionOverride, GlobalOnly with only the global package,
// Packages.Extra.props imported), whose packages come from a local feed (cpm-lib.mjs's FEED: one library packed under every id and
// version). The nine check-cpm-*.mjs moved in nearly as they were (ctx.record keeps each old check(...)), and check-review-fixes-tree.mjs'
// Central Package Management part:
// - check-cpm-consolidate.mjs (S-cpm.2-S-cpm.6): the feed has Polly 8.0.0 and 8.1.0 only until S-cpm.5 publishes 8.2.0, as the check did;
// - check-cpm-display.mjs (S-cpm.7-S-cpm.9), check-cpm-evaluations.mjs (S-cpm.10), check-cpm-global-uninstall.mjs (S-cpm.11-S-cpm.17),
//   check-cpm-install-update.mjs (S-cpm.18-S-cpm.26), check-cpm-review-fixes.mjs (S-cpm.27, S-cpm.28 and S-cpm.41),
//   check-cpm-watching.mjs (S-cpm.29-S-cpm.31), check-review-fixes-tree.mjs (S-cpm.32-S-cpm.34), check-cpm-version-property.mjs
//   (S-cpm.35-S-cpm.40: Serilog 4.1.0 is published in S-cpm.39, so it comes after every step that expects 4.0.0 as Serilog's newest).
// Each check started from a fresh copy; here a part that the check ran on its own copy is a detour (the workspace goes back to the mark
// afterwards), and the parts that built on each other in one window are steps in a row followed by a clean-up step. Every step starts
// with no editor, the solution restored (a detour leaves `obj` as the step wrote it) and the tree collapsed.
// The feed's packages are fakes of real ids: S-cpm.1 first restores the real ones of every id and version into the packages folder the
// chapters share (P4's S-feeds does the same), so that no restore from the feed ever extracts a fake there.
// The fixture's nuget.config names no source yet (a folder that is not there: nothing is asked before the feed runs); S-cpm.1 starts the
// feed and writes its address. The window logs the extension at debug level (check-cpm-evaluations.mjs counts its evaluations).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { collapseAll, fresh, recorded, tfm } from '../steps-lib.mjs';
import { cpmLib, nugetConfig, packer, prefetch, read, removeWhenFree, runWith, writeWhenFree } from '../helpers/p5.mjs';

const FEED = {
    'Newtonsoft.Json': ['13.0.1', '13.0.2', '13.0.3'],
    Serilog: ['3.1.1', '4.0.0'],
    Polly: ['8.0.0', '8.1.0'],
    'Microsoft.SourceLink.GitHub': ['8.0.0'],
    'Humanizer.Core': ['2.14.1'],
    'Serilog.Sinks.Console': ['3.1.1', '4.0.0'],
};
/** What the steps publish later (S-cpm.5: Polly 8.2.0, S-cpm.39: Serilog 4.1.0): restored from nuget.org in S-cpm.1 with the rest */
const LATER = { Polly: ['8.2.0'], Serilog: ['4.1.0'] };
const REAL = Object.fromEntries(Object.entries(FEED).map(([id, versions]) => [id, [...versions, ...(LATER[id] ?? [])]]));
const FIXTURE = 'src/__fixtures__/central-packages/cpm';
const TRACKED = ['Central.slnx', 'Directory.Packages.props', 'Packages.Extra.props', 'App/App.csproj', 'GlobalOnly/GlobalOnly.csproj', 'Legacy/Legacy.csproj', 'OptOut/OptOut.csproj', 'Override/Override.csproj'];
/** Files the steps add (taken out by the clean-up steps) */
const ADDED = ['Broken', 'Other', 'Shared', 'Versions.props', 'GlobalOnly/Directory.Build.props'];
const SOURCELINK = 'Microsoft.SourceLink.GitHub';

/** The work folder of the tour beside the workspace (the feed, the library packed into it, the prefetch projects) */
const workDir = ctx => ctx.at('..', 's-cpm');
const restore = ctx => runWith(ctx, 'dotnet', ['restore', 'Central.slnx', '--disable-build-servers', '-nologo', '-v', 'q'], { seconds: 400 });
/** The old checks' `cpm` object on the workspace: read/write a file below the folder, pack(id, version) onto the feed */
const cpmOf = ctx => ({
    ws: ctx.ws,
    read: rel => read(ctx, rel),
    write: (rel, text) => { mkdirSync(join(ctx.at(rel), '..'), { recursive: true }); writeFileSync(ctx.at(rel), text); },
    pack: (id, version) => ctx.state.pack(id, version),
});
/** The fixture's own text of a file */
const fixtureText = (ctx, rel) => readFileSync(join(ctx.L.repo, FIXTURE, rel), 'utf8');

/**
 * The start of a step: no editor and no notification, `files` written (path below the folder -> text), the solution restored, the tree
 * collapsed and settled. Returns what the old checks had: the window, the tree, cpm-lib's helpers and the `cpm` object.
 */
async function begin(ctx, files = {}) {
    await fresh(ctx);
    for (const [rel, text] of Object.entries(files)) await writeWhenFree(ctx, rel, text);
    ctx.state.restored = await restore(ctx);
    if (ctx.state.restored.code !== 0) ctx.note(`dotnet restore said: ${ctx.state.restored.out.slice(-600)}`);
    const tree = await ctx.tree();
    await collapseAll(ctx, tree);
    await ctx.L.settle(ctx.win, tree);
    return { win: ctx.win, tree, lib: await cpmLib(), cpm: cpmOf(ctx), L: ctx.L };
}

/** The files as in the fixture again (the ones the steps add deleted), restored */
async function cpmAgain(ctx) {
    await fresh(ctx);
    for (const rel of TRACKED) if (read(ctx, rel) !== fixtureText(ctx, rel)) await writeWhenFree(ctx, rel, fixtureText(ctx, rel));
    for (const rel of ADDED) if (existsSync(ctx.at(rel))) await removeWhenFree(ctx, ctx.at(rel));
    ctx.state.restored = await restore(ctx);
}
const isFixture = ctx => TRACKED.every(rel => read(ctx, rel) === fixtureText(ctx, rel)) && ADDED.every(rel => !existsSync(ctx.at(rel)));
/** A clean-up step after steps that built on each other */
const cleanUp = (id, what, scene) => ({
    id, title: `Clean-up: the cpm files as in the fixture again (${what}), restored`, budget: 240, cleanup: scene,
    tour: { do: '(the fixture as it was, `dotnet restore`)', expect: 'The project files are as in the fixture; the solution restores.' },
    run: cpmAgain,
    expect: [{ id: `${id}/fixture-again`, check: async ctx => ({ ok: isFixture(ctx) && ctx.state.restored?.code === 0, detail: ctx.state.restored?.out?.slice(-600) }) }],
});

// ---- check-cpm-consolidate.mjs ----
/** Ticks a package's row on the shown list (vscrui's checkbox) */
const tick = async ({ win, manager }, id) => {
    const { packageRow } = await cpmLib();
    await packageRow(manager, id).getByRole('checkbox').evaluate(e => e.click());
    await win.waitForTimeout(300); // deliberate: the list's selection count follows the click (cpm-lib's pace)
};
const consolidateFiles = cpm => ['Directory.Packages.props', 'Packages.Extra.props', 'App/App.csproj', 'Override/Override.csproj', 'Legacy/Legacy.csproj'].map(cpm.read).join('\n----\n');
/** The solution's manager on Consolidate, opened once for the consolidate steps (again after a reset closed it) */
async function consolidateManager(ctx, s) {
    const { lib, win, L } = s;
    let manager = ctx.state.consolidate;
    if (!manager || !await manager.locator('body').count().catch(() => 0) || !(await L.editorTabs(win)).some(t => /NuGet/.test(t))) {
        manager = ctx.state.consolidate = await L.openNuGetManager(win);
        await lib.openTab(win, manager, 'Consolidate');
    }
    return manager;
}
/** The start of a consolidate step: the manager is kept open between them (the check's one window) */
async function beginConsolidate(ctx) {
    const s = { win: ctx.win, tree: await ctx.tree(), lib: await cpmLib(), cpm: cpmOf(ctx), L: ctx.L };
    s.manager = await consolidateManager(ctx, s);
    return s;
}

const CONSOLIDATE = [
    {
        id: 'S-cpm.2', title: 'The solution\'s manager > Consolidate lists Newtonsoft.Json (App v13.0.1, Override v13.0.2 (override)) and Polly (App v8.1.0, Legacy v8.0.0), not Serilog', budget: 300,
        tour: { do: 'Open the solution\'s NuGet manager, **Consolidate**; select **Newtonsoft.Json**, then **Polly**.', expect: 'Newtonsoft.Json: App v13.0.1, Override v13.0.2 (override); Polly: App v8.1.0, Legacy v8.0.0; no Serilog.', doc: 'docs/nuget.md#consolidate' },
        run: async ctx => {
            await begin(ctx);
            ctx.state.consolidate = undefined;
            const { win, lib, manager } = await beginConsolidate(ctx);
            const { until, text, selectPackage, projectVersions } = lib;
            await until(win, async () => /Newtonsoft\.Json/.test(await text(manager)) && /Polly/.test(await text(manager)), 30);
            const body = await text(manager);
            ctx.record('consolidate-lists-newtonsoft-json-and-polly', /Newtonsoft\.Json/.test(body) && /Polly/.test(body), body.slice(0, 800));
            ctx.record('and-not-serilog-one-version', !/Serilog/.test(body.split(/Select a package|Package Details/)[0]), body.slice(0, 800));
            await selectPackage(win, manager, 'Newtonsoft.Json');
            const newtonsoft = await projectVersions(manager, ['App', 'Override']);
            ctx.record('newtonsoft-json-app-v13-0-1', newtonsoft.App === 'v13.0.1' && newtonsoft.Override === 'v13.0.2 (override)', JSON.stringify(newtonsoft));
            await selectPackage(win, manager, 'Polly');
            const polly = await projectVersions(manager, ['App', 'Legacy']);
            ctx.record('polly-app-v8-1-0-legacy', polly.App === 'v8.1.0' && polly.Legacy === 'v8.0.0', JSON.stringify(polly));
        },
        expect: recorded(['consolidate-lists-newtonsoft-json-and-polly', 'and-not-serilog-one-version', 'newtonsoft-json-app-v13-0-1', 'polly-app-v8-1-0-legacy']),
    },
    {
        id: 'S-cpm.3', title: 'Consolidate Newtonsoft.Json: the confirmation names 13.0.3 and the removed override; Cancel changes nothing; Consolidate asks once and writes 13.0.3', budget: 240,
        tour: { do: 'Tick **Newtonsoft.Json**, **Consolidate (1)**, **Cancel**; again, **Consolidate**.', expect: '"Consolidate Newtonsoft.Json to 13.0.3?" names "Override: VersionOverride 13.0.2 removed"; Cancel writes nothing; then Directory.Packages.props has 13.0.3 and Override no VersionOverride.', doc: 'docs/nuget.md#consolidate' },
        run: async ctx => {
            const s = await beginConsolidate(ctx);
            const { win, lib, manager, cpm, L } = s;
            const { until, text, button } = lib;
            const before = consolidateFiles(cpm);
            await tick(s, 'Newtonsoft.Json');
            await button(manager, 'Consolidate (1)').click();
            const question = await L.modal(win, 30);
            ctx.record('the-confirmation-names-newtonsoft-json-13', !!question && /Consolidate Newtonsoft\.Json to 13\.0\.3\?/.test(question.text) && /Override: VersionOverride 13\.0\.2 removed/.test(question.text), question?.text);
            await question?.press('Cancel');
            await win.waitForTimeout(3000); // deliberate: Cancel writes nothing, so there is no state to wait for; no file may change after it
            ctx.record('cancel-changes-nothing', consolidateFiles(cpm) === before);
            await L.clearToasts(win);
            // The tick may have stayed after Cancel
            await until(win, async () => /Newtonsoft\.Json/.test(await text(manager)), 30);
            if (!/Consolidate \(1\)/.test(await text(manager))) await tick(s, 'Newtonsoft.Json');
            await button(manager, 'Consolidate (1)').click();
            let questions = 0;
            const end = Date.now() + 60000;
            while (Date.now() < end) {
                const again = await L.modal(win, 2);
                if (again) { questions++; await again.press('Consolidate'); continue; }
                if (/<PackageVersion Include="Newtonsoft\.Json" Version="13\.0\.3" \/>/.test(cpm.read('Directory.Packages.props')) && !/VersionOverride/.test(cpm.read('Override/Override.csproj'))) break;
            }
            ctx.record('asked-once', questions === 1, String(questions));
            ctx.record('directory-packages-props-has-newtonsoft-json', /<PackageVersion Include="Newtonsoft\.Json" Version="13\.0\.3" \/>/.test(cpm.read('Directory.Packages.props')), cpm.read('Directory.Packages.props'));
            ctx.record('override-s-versionoverride-is-gone', /<PackageReference Include="Newtonsoft\.Json" \/>/.test(cpm.read('Override/Override.csproj')), cpm.read('Override/Override.csproj'));
            await win.waitForTimeout(3000); // deliberate: the restore's notification comes after the write; it is cleared with the rest
            await L.clearToasts(win);
        },
        expect: recorded(['the-confirmation-names-newtonsoft-json-13', 'cancel-changes-nothing', 'asked-once', 'directory-packages-props-has-newtonsoft-json', 'override-s-versionoverride-is-gone']),
    },
    {
        id: 'S-cpm.4', title: 'Consolidate Polly: Legacy\'s Version becomes 8.1.0 (dotnet add package), Packages.Extra.props as it was; nothing left to consolidate', budget: 300,
        tour: { do: 'Tick **Polly**, **Consolidate (1)**.', expect: 'Legacy.csproj gets Version="8.1.0"; Packages.Extra.props unchanged; "No packages need consolidation".', doc: 'docs/nuget.md#consolidate' },
        run: async ctx => {
            const s = await beginConsolidate(ctx);
            const { win, lib, manager, cpm, L } = s;
            const { until, text, button } = lib;
            const extra = cpm.read('Packages.Extra.props');
            await until(win, async () => /Polly/.test(await text(manager)) && !/Newtonsoft\.Json/.test((await text(manager)).split(/Select a package|Package Details/)[0]), 60);
            await tick(s, 'Polly');
            await button(manager, 'Consolidate (1)').click();
            const question = await L.modal(win, 5);
            if (question) { ctx.note(`Consolidate Polly asked: ${question.text}`); await question.press('Consolidate'); }
            ctx.record('legacy-s-version-attribute-becomes-8', await until(win, async () => /<PackageReference Include="Polly" Version="8\.1\.0" \/>/.test(cpm.read('Legacy/Legacy.csproj')), 120), cpm.read('Legacy/Legacy.csproj'));
            ctx.record('packages-extra-props-stays-as-it', cpm.read('Packages.Extra.props') === extra, cpm.read('Packages.Extra.props'));
            ctx.record('the-consolidate-tab-has-nothing-left', await until(win, async () => /No packages need consolidation/.test(await text(manager)), 60), (await text(manager)).slice(0, 600));
            await L.clearToasts(win);
        },
        expect: recorded(['legacy-s-version-attribute-becomes-8', 'packages-extra-props-stays-as-it', 'the-consolidate-tab-has-nothing-left']),
    },
    {
        id: 'S-cpm.5', title: 'Polly 8.2.0 published, Legacy back at 8.0.0: Refresh lists Polly again; Consolidate writes 8.2.0 into Packages.Extra.props and Legacy', budget: 300,
        tour: { do: 'Publish Polly 8.2.0 on the feed, set Legacy back to 8.0.0; **Refresh**; tick **Polly**, **Consolidate (1)**, **Consolidate**.', expect: 'The confirmation names Polly 8.2.0; Packages.Extra.props and Legacy get 8.2.0; Directory.Packages.props no Polly.', doc: 'docs/nuget.md#consolidate' },
        run: async ctx => {
            const s = await beginConsolidate(ctx);
            const { win, lib, manager, cpm, L } = s;
            const { until, text, button } = lib;
            // Legacy back at 8.0.0 and Polly 8.2.0 published: Consolidate takes 8.2.0, which differs from the central 8.1.0
            cpm.write('Legacy/Legacy.csproj', cpm.read('Legacy/Legacy.csproj').replace('Version="8.1.0"', 'Version="8.0.0"'));
            await cpm.pack('Polly', '8.2.0');
            await win.waitForTimeout(3000); // deliberate: the edit of Legacy.csproj is picked up by the watcher before Refresh (as the check)
            await manager.locator('span[title="Refresh"] button').click();
            ctx.record('polly-is-listed-again', await until(win, async () => /Polly/.test((await text(manager)).split(/Select a package|Package Details/)[0]), 90), (await text(manager)).slice(0, 600));
            await tick(s, 'Polly');
            await button(manager, 'Consolidate (1)').click();
            const question = await L.modal(win, 30);
            ctx.record('the-confirmation-names-polly-8-2', !!question && /Polly/.test(question.text) && /8\.2\.0/.test(question.text), question?.text);
            await question?.press('Consolidate');
            ctx.record('packages-extra-props-gets-polly-8', await until(win, async () => /<PackageVersion Include="Polly" Version="8\.2\.0" \/>/.test(cpm.read('Packages.Extra.props')), 60), cpm.read('Packages.Extra.props'));
            ctx.record('legacy-gets-8-2-0', await until(win, async () => /<PackageReference Include="Polly" Version="8\.2\.0" \/>/.test(cpm.read('Legacy/Legacy.csproj')), 120), cpm.read('Legacy/Legacy.csproj'));
            ctx.record('directory-packages-props-gets-no-polly', !/Polly/.test(cpm.read('Directory.Packages.props')));
        },
        expect: recorded(['polly-is-listed-again', 'the-confirmation-names-polly-8-2', 'packages-extra-props-gets-polly-8', 'legacy-gets-8-2-0', 'directory-packages-props-gets-no-polly']),
    },
    cleanUp('S-cpm.6', 'after Consolidate', 'S-cpm.2'),
];

// ---- check-nuget-feeds.mjs, its part consolidate: Consolidate's Package source filter with two feeds (Polly on a second feed too) ----
const CONSOLIDATE_FILTER = {
    id: 'S-cpm.43', title: 'Consolidate\'s Package source filter with two feeds: filtered to Second only Polly shows; Select all ticks the shown package only; Consolidate changes Polly, not Newtonsoft.Json', budget: 360, detour: true,
    tour: { do: 'Add a second feed with Polly 8.0.0/8.1.0; the solution\'s manager > **Consolidate**, **Package source filter**: **Second**, **Select all**; back to **All**; **Consolidate (1)**.', expect: 'Second shows only Polly; with All Newtonsoft.Json is not ticked; Legacy gets Polly 8.1.0, Newtonsoft.Json still needs consolidating (App v13.0.1, Override v13.0.2 (override)).', doc: 'docs/nuget.md#consolidate' },
    run: async ctx => {
        const work = workDir(ctx);
        const second = join(work, 'feed2');
        mkdirSync(second, { recursive: true });
        const { pack } = await packer(ctx, join(work, 'second'), second);
        for (const version of ['8.0.0', '8.1.0']) await pack('Polly', version);
        ctx.state.feed2?.close();
        const feed2 = ctx.state.feed2 = await ctx.L.startFeed(second);
        const { win, lib, cpm, L } = await begin(ctx, { 'nuget.config': nugetConfig([['Local', ctx.state.feed.url], ['Second', feed2.url]]) });
        const { until, openTab, text, button, packageRow, selectPackage, projectVersions } = lib;
        const manager = await L.openNuGetManager(win);
        await openTab(win, manager, 'Consolidate');
        const left = async () => (await text(manager)).split(/Select a package|Package Details/)[0];
        ctx.record('consolidate-lists-newtonsoft-json-and-polly', await until(win, async () => /Newtonsoft\.Json/.test(await left()) && /Polly/.test(await left()), 60), (await text(manager)).slice(0, 600));
        const filter = async name => { await manager.getByLabel('Package source filter').click(); await manager.getByRole('option', { name, exact: true }).click(); };
        await filter('Second');
        ctx.record('filtered-to-second-only-polly-is', await until(win, async () => /Polly/.test(await left()) && !/Newtonsoft\.Json/.test(await left()), 10), await left());
        await manager.getByText('Select all', { exact: true }).click();
        ctx.record('select-all-ticks-the-shown-package', await until(win, async () => await button(manager, 'Consolidate (1)').count() > 0, 10), await left());
        await filter('All');
        await until(win, async () => /Newtonsoft\.Json/.test(await left()), 10);
        const ticked = async id => packageRow(manager, id).getByRole('checkbox').evaluate(e => e.checked);
        ctx.record('with-all-again-newtonsoft-json-is', !(await ticked('Newtonsoft.Json')) && await ticked('Polly'));
        const props = cpm.read('Directory.Packages.props');
        const override = cpm.read('Override/Override.csproj');
        await button(manager, 'Consolidate (1)').click();
        const question = await L.modal(win, 10);
        if (question) await question.press('Consolidate');
        ctx.record('consolidate-changes-polly-legacy-gets-8', await until(win, async () => /<PackageReference Include="Polly" Version="8\.1\.0" \/>/.test(cpm.read('Legacy/Legacy.csproj')), 120), cpm.read('Legacy/Legacy.csproj'));
        ctx.record('and-leaves-newtonsoft-json-as-it', cpm.read('Directory.Packages.props') === props && cpm.read('Override/Override.csproj') === override);
        ctx.record('newtonsoft-json-still-needs-consolidating', await until(win, async () => /Newtonsoft\.Json/.test(await left()) && !/Polly/.test(await left()), 60), await left());
        await selectPackage(win, manager, 'Newtonsoft.Json');
        const versions = await projectVersions(manager, ['App', 'Override']);
        ctx.record('app-v13-0-1-override-v13', versions.App === 'v13.0.1' && versions.Override === 'v13.0.2 (override)', JSON.stringify(versions));
        feed2.close();
    },
    expect: recorded(['consolidate-lists-newtonsoft-json-and-polly', 'filtered-to-second-only-polly-is', 'select-all-ticks-the-shown-package', 'with-all-again-newtonsoft-json-is', 'consolidate-changes-polly-legacy-gets-8', 'and-leaves-newtonsoft-json-as-it', 'newtonsoft-json-still-needs-consolidating', 'app-v13-0-1-override-v13']),
};

// ---- check-cpm-display.mjs ----
const DISPLAY = [
    {
        id: 'S-cpm.7', title: 'The tree shows the central, global and override versions; the solution\'s manager: no "Unknown", the global badge, the versions per project, Updates without SourceLink', budget: 300, detour: true,
        tour: { do: 'Expand **App**, **Override**, **GlobalOnly** and **OptOut** > **Dependencies** > **Packages**; open the solution\'s NuGet manager: **Installed**, select **Newtonsoft.Json**; **Updates**.', expect: 'App: Newtonsoft.Json (13.0.1), Polly (8.1.0), Serilog (3.1.1), Microsoft.SourceLink.GitHub (8.0.0, global); Override (13.0.2, override); the manager says "Version set centrally in Directory.Packages.props, used by App."', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const { win, tree, lib, cpm, L } = await begin(ctx);
            const { until, expandAfter, projectPackages, childrenOf, rowIndex, openTab, text, selectPackage, projectVersions } = lib;
            const before = { props: cpm.read('Directory.Packages.props'), app: cpm.read('App/App.csproj') };
            const has = async (project, name) => (await projectPackages(tree, project)).some(row => row.startsWith(name));
            await expandAfter(win, tree, ['Central', 'App', 'Dependencies', 'Packages']);
            for (const name of ['Newtonsoft.Json (13.0.1)', 'Polly (8.1.0)', 'Serilog (3.1.1)', 'Microsoft.SourceLink.GitHub (8.0.0, global)']) {
                ctx.record('app-s-packages-show', await until(win, () => has('App', name), 30), `${name}: ${JSON.stringify(await projectPackages(tree, 'App'))}`);
            }
            await expandAfter(win, tree, ['Override', 'Dependencies', 'Packages']);
            ctx.record('override-shows-newtonsoft-json-13-0', await until(win, () => has('Override', 'Newtonsoft.Json (13.0.2, override)'), 30), JSON.stringify(await projectPackages(tree, 'Override')));
            await expandAfter(win, tree, ['GlobalOnly', 'Dependencies']);
            const globalDeps = await childrenOf(tree, 'Dependencies', await rowIndex(tree, 'GlobalOnly'));
            ctx.record('globalonly-has-a-dependencies-node-with', globalDeps.some(n => n.startsWith('Packages')), JSON.stringify(globalDeps));
            await expandAfter(win, tree, ['GlobalOnly', 'Dependencies', 'Packages']);
            await L.settle(win, tree);
            const globalOnly = await projectPackages(tree, 'GlobalOnly');
            ctx.record('globalonly-s-packages-has-only-the', globalOnly.length === 1 && /^Microsoft\.SourceLink\.GitHub \(8\.0\.0, global\)/.test(globalOnly[0]), JSON.stringify(globalOnly));
            await expandAfter(win, tree, ['OptOut', 'Dependencies', 'Packages']);
            await L.settle(win, tree);
            const optOut = await projectPackages(tree, 'OptOut');
            ctx.record('optout-shows-serilog-and-no-global', optOut.some(n => n.startsWith('Serilog (3.1.1)')) && !optOut.some(n => /SourceLink/.test(n)), JSON.stringify(optOut));

            const manager = await L.openNuGetManager(win);
            ctx.record('the-solution-s-manager-opens', !!manager);
            await openTab(win, manager, 'Installed');
            // until the feed's details are in (its author): the test feed (lib/nuget.mjs startFeed) answers "Me", not the packages' own
            // "Feed Author", which the wait looked for and so ran its 60 s each run (2026-12-30: the list said "Pollyby Me")
            await until(win, async () => /Serilog/.test(await text(manager)) && /\bby Me\b/.test(await text(manager)), 60);
            let body = await text(manager);
            ctx.record('installed-lists-the-four-packages', ['Newtonsoft.Json', 'Polly', 'Serilog', SOURCELINK].every(id => body.includes(id)), body.slice(0, 800));
            ctx.record('installed-no-unknown', !/Unknown/i.test(body), body.slice(0, 1200));
            ctx.record('the-global-badge-on-microsoft-sourcelink', /Microsoft\.SourceLink\.GitHub\s*global/.test(body), body.slice(0, 800));
            await selectPackage(win, manager, 'Newtonsoft.Json');
            await until(win, async () => /v13\.0\.2 \(override\)/.test(await text(manager)), 20);
            const versions = await projectVersions(manager, ['App', 'Override']);
            ctx.record('the-project-list-shows-v13-0', versions.App === 'v13.0.1' && versions.Override === 'v13.0.2 (override)', JSON.stringify(versions));
            body = await text(manager);
            ctx.record('the-note-names-directory-packages-props',
                /Version set centrally in Directory\.Packages\.props, used by App\./.test(body) && /Override sets its own version \(VersionOverride\)/.test(body), body.slice(-1500));
            ctx.record('details-no-unknown', !/Unknown/i.test(body), body.slice(-1500));
            await openTab(win, manager, 'Updates');
            await until(win, async () => /Updates \(\d+\)/.test(await text(manager)), 60);
            body = await text(manager);
            const updates = body.split(/Updates \(\d+\)/)[1] ?? '';
            ctx.record('updates-lists-newtonsoft-json-polly-and', /Newtonsoft\.Json/.test(updates) && /Polly/.test(updates) && /Serilog/.test(updates), body.slice(0, 1200));
            ctx.record('updates-does-not-list-microsoft-sourcelink', !/SourceLink/.test(updates.split(/Select a package|Package Details/)[0]), body.slice(0, 1200));
            ctx.record('updates-no-unknown', !/Unknown/i.test(body), body.slice(0, 1200));
            ctx.record('nothing-was-written', cpm.read('Directory.Packages.props') === before.props && cpm.read('App/App.csproj') === before.app);
        },
        expect: recorded(['app-s-packages-show', 'override-shows-newtonsoft-json-13-0', 'globalonly-has-a-dependencies-node-with', 'globalonly-s-packages-has-only-the', 'optout-shows-serilog-and-no-global', 'the-solution-s-manager-opens', 'installed-lists-the-four-packages', 'installed-no-unknown', 'the-global-badge-on-microsoft-sourcelink', 'the-project-list-shows-v13-0', 'the-note-names-directory-packages-props', 'details-no-unknown', 'updates-lists-newtonsoft-json-polly-and', 'updates-does-not-list-microsoft-sourcelink', 'updates-no-unknown', 'nothing-was-written']),
    },
    {
        id: 'S-cpm.8', title: 'App\'s manager: no Set for This Project Only for the global package, Set for This Project Only for Serilog writes VersionOverride without a question; Legacy\'s Polly says Update (#125)', budget: 300, detour: true,
        tour: { do: 'App > **Manage NuGet Packages...** > **Installed**: select **Microsoft.SourceLink.GitHub**, then **Serilog**, version **4.0.0**, **Set for This Project Only**; Legacy\'s manager > **Polly**.', expect: 'The global package has no Set for This Project Only; App.csproj gets VersionOverride="4.0.0" without a question; Legacy\'s Polly: Update, disabled for the installed version, enabled for 8.2.0.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const { win, tree, lib, cpm, L } = await begin(ctx);
            const { until, openProjectManager, openTab, text, selectPackage, button, chooseVersion, closeEditors } = lib;
            const props = cpm.read('Directory.Packages.props');
            const optOut = cpm.read('OptOut/OptOut.csproj');
            await L.expandPath(win, tree, ['Central']);
            let manager = await openProjectManager(win, tree, 'App');
            ctx.record('app-s-manager-opens', !!manager);
            await openTab(win, manager, 'Installed');
            await until(win, async () => /SourceLink/.test(await text(manager)), 60);
            ctx.record('app-s-manager-the-global-badge', /Microsoft\.SourceLink\.GitHub\s*global/.test(await text(manager)), (await text(manager)).slice(0, 800));
            await selectPackage(win, manager, SOURCELINK);
            ctx.record('no-set-for-this-project-only', await button(manager, 'Set for This Project Only').count() === 0);
            ctx.record('the-note-says-it-is-a', /Global package \(GlobalPackageReference in Directory\.Packages\.props\)/.test(await text(manager)), (await text(manager)).slice(-1200));
            await selectPackage(win, manager, 'Serilog');
            ctx.record('set-for-this-project-only-for', await until(win, async () => await button(manager, 'Set for This Project Only').count() === 1, 10));
            ctx.record('the-note-names-directory-packages-props', /Version set centrally in Directory\.Packages\.props/.test(await text(manager)), (await text(manager)).slice(-1200));
            await chooseVersion(win, manager, '4.0.0');
            await button(manager, 'Set for This Project Only').click();
            ctx.record('app-csproj-gets-versionoverride-4-0', await until(win, async () => /<PackageReference Include="Serilog" VersionOverride="4\.0\.0" \/>/.test(cpm.read('App/App.csproj')), 60), cpm.read('App/App.csproj'));
            ctx.record('without-a-question', !await L.modal(win, 1));
            ctx.record('directory-packages-props-and-optout-keep', cpm.read('Directory.Packages.props') === props && cpm.read('OptOut/OptOut.csproj') === optOut);
            await closeEditors(win);

            manager = await openProjectManager(win, tree, 'Legacy');
            await openTab(win, manager, 'Installed');
            await selectPackage(win, manager, 'Polly');
            ctx.record('no-set-for-this-project-only-2', await button(manager, 'Set for This Project Only').count() === 0 && await button(manager, 'Update').count() === 1);
            // #125, as Visual Studio: an installed package's button is Update (not Install), disabled while the installed version is selected
            ctx.record('installed-polly-the-button-says-update', await button(manager, 'Install').count() === 0);
            ctx.record('with-the-installed-version-selected-update', await until(win, async () => !await button(manager, 'Update').isEnabled({ timeout: 1000 }), 15));
            await chooseVersion(win, manager, '8.2.0');
            ctx.record('with-another-version-selected-update-is', await until(win, async () => button(manager, 'Update').isEnabled({ timeout: 1000 }), 15));
        },
        expect: recorded(['app-s-manager-opens', 'app-s-manager-the-global-badge', 'no-set-for-this-project-only', 'the-note-says-it-is-a', 'set-for-this-project-only-for', 'the-note-names-directory-packages-props', 'app-csproj-gets-versionoverride-4-0', 'without-a-question', 'directory-packages-props-and-optout-keep', 'no-set-for-this-project-only-2', 'installed-polly-the-button-says-update', 'with-the-installed-version-selected-update', 'with-another-version-selected-update-is']),
    },
    {
        id: 'S-cpm.9', title: 'A project the SDK cannot evaluate (Broken: an Import of a missing file): "version not known" for Serilog, no version of it in Updates', budget: 300, detour: true,
        tour: { do: 'Add Broken (an `<Import>` of a missing file, Serilog) to Central.slnx; the solution\'s manager > **Installed** > **Serilog**; **Updates** > **Serilog**.', expect: 'Broken shows "version not known"; Updates still offers Serilog for App and OptOut.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            // Added after the restore: the SDK cannot evaluate it (an Import of a file that is not there)
            const { win, tree, lib, cpm, L } = await begin(ctx);
            const { until, openTab, text, selectPackage, projectVersions } = lib;
            cpm.write('Broken/Broken.csproj', '<Project Sdk="Microsoft.NET.Sdk">\n  <Import Project="missing.props" />\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n    <PackageReference Include="Serilog" />\n  </ItemGroup>\n</Project>\n');
            cpm.write('Central.slnx', cpm.read('Central.slnx').replace('<Project Path="GlobalOnly', '<Project Path="Broken/Broken.csproj" />\n  <Project Path="GlobalOnly'));
            await ctx.waitFor(async () => (await L.rows(tree)).some(r => r.name === 'Broken'), 60);
            await L.settle(win, tree);
            const manager = await L.openNuGetManager(win);
            await openTab(win, manager, 'Installed');
            await selectPackage(win, manager, 'Serilog');
            await until(win, async () => /version not known/.test(await text(manager)), 30);
            const versions = await projectVersions(manager, ['Broken', 'App']);
            ctx.record('broken-shows-version-not-known-for', versions.Broken === 'version not known', JSON.stringify(versions));
            await openTab(win, manager, 'Updates');
            await selectPackage(win, manager, 'Serilog');
            const inUpdates = await projectVersions(manager, ['Broken', 'App', 'OptOut']);
            ctx.record('updates-still-offers-serilog-app-optout', inUpdates.App === 'v3.1.1' && inUpdates.Broken === 'version not known', JSON.stringify(inUpdates));
            // Nothing of Broken in Updates: ticking Serilog and updating would leave Broken alone; here only the list is read
            const body = await text(manager);
            ctx.record('updates-names-no-version-of-broken', !/Broken[\s\S]{0,20}v\d/.test(body), body.slice(-1200));
        },
        expect: recorded(['broken-shows-version-not-known-for', 'updates-still-offers-serilog-app-optout', 'updates-names-no-version-of-broken']),
    },
];

// ---- check-cpm-evaluations.mjs ----
const evaluatedProject = line => /([\w.]+)\.csproj/.exec(line)?.[1] ?? '?';
const EVALUATIONS = [
    {
        id: 'S-cpm.10', title: 'Update Selected of Serilog: each project evaluated at most once, App and OptOut once, after the restore; an edit by hand still updates the tree', budget: 360, detour: true,
        tour: { do: 'The solution\'s manager > **Updates**: tick **Serilog**, **Update Selected (1)**; then set Serilog back to 3.1.1 in Directory.Packages.props by hand.', expect: 'The extension\'s log (debug) has one restore, then one evaluation of App and of OptOut; the tree shows Serilog (3.1.1) again.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const { win, tree, lib, cpm, L } = await begin(ctx);
            const { until, openTab, button, text, packageRow, expandAfter, projectPackages, extensionLog, isEvaluation, logQuiet } = lib;
            const log = () => extensionLog(ctx.ws);
            const quiet = (ms) => logQuiet(win, ctx.ws, ms);
            ctx.record('the-log-has-the-evaluations-debug', await until(win, async () => log().some(l => isEvaluation(l) && /App\.csproj/.test(l)), 60), log().slice(0, 5).join('\n'));
            await expandAfter(win, tree, ['Central', 'App', 'Dependencies', 'Packages']);
            const manager = await L.openNuGetManager(win);
            await openTab(win, manager, 'Updates');
            await until(win, async () => await packageRow(manager, 'Serilog').count() > 0, 60);
            await quiet();
            const from = log().length;

            await packageRow(manager, 'Serilog').getByRole('checkbox').evaluate(e => e.click());
            await until(win, async () => /Update Selected \(1\)/.test(await text(manager)), 10);
            await button(manager, 'Update Selected (1)').click();
            const question = await L.modal(win, 5);
            if (question) await question.press('Update All Projects').catch(() => {});
            ctx.record('directory-packages-props-gets-serilog-4', await until(win, async () => /Include="Serilog" Version="4\.0\.0"/.test(cpm.read('Directory.Packages.props')), 60), cpm.read('Directory.Packages.props'));
            await win.waitForTimeout(3000); // deliberate: the evaluations after the restore start a moment later; the quiet log is waited for next
            await quiet(10000);

            const after = log().slice(from);
            const at = re => after.map((line, i) => re.test(line) ? i : -1).filter(i => i >= 0);
            const restoreStarts = at(/Restoring packages: dotnet restore/);
            const restoreEnds = at(/Successfully restored packages|Error restoring packages/);
            const evaluations = after.map((line, i) => isEvaluation(line) ? i : -1).filter(i => i >= 0);
            const counts = {};
            for (const i of evaluations) counts[evaluatedProject(after[i])] = (counts[evaluatedProject(after[i])] ?? 0) + 1;
            ctx.note(`after Update Selected: ${restoreStarts.length} restore(s), evaluations ${JSON.stringify(counts)}`);
            ctx.record('a-restore-ran-and-ended', restoreStarts.length >= 1 && restoreEnds.length >= restoreStarts.length, `${restoreStarts.length} started, ${restoreEnds.length} ended`);
            ctx.record('no-project-is-evaluated-twice', Object.values(counts).every(n => n <= 1), JSON.stringify(counts));
            ctx.record('app-and-optout-are-evaluated-once', counts.App === 1 && counts.OptOut === 1, JSON.stringify(counts));
            const restoreEnd = Math.max(...restoreEnds);
            ctx.record('every-evaluation-starts-after-the-restore', evaluations.every(i => i > restoreEnd), JSON.stringify(evaluations.map(i => [evaluatedProject(after[i]), i - restoreEnd])));

            cpm.write('Directory.Packages.props', cpm.read('Directory.Packages.props').replace('Include="Serilog" Version="4.0.0"', 'Include="Serilog" Version="3.1.1"'));
            const serilog = async () => (await projectPackages(tree, 'App')).find(name => name.startsWith('Serilog (')) ?? '';
            ctx.record('an-edit-by-hand-afterwards-still', await until(win, async () => (await serilog()).startsWith('Serilog (3.1.1)'), 90), await serilog());
        },
        expect: recorded(['the-log-has-the-evaluations-debug', 'directory-packages-props-gets-serilog-4', 'a-restore-ran-and-ended', 'no-project-is-evaluated-twice', 'app-and-optout-are-evaluated-once', 'every-evaluation-starts-after-the-restore', 'an-edit-by-hand-afterwards-still']),
    },
];

// ---- check-cpm-global-uninstall.mjs ----
// OptOut uses the central Newtonsoft.Json too: an update of Newtonsoft.Json and Serilog from App reaches it with both
const OPT_OUT_WITH_NEWTONSOFT = '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n\n  <ItemGroup>\n    <PackageReference Include="Serilog" />\n    <PackageReference Include="Newtonsoft.Json" />\n    <GlobalPackageReference Remove="Microsoft.SourceLink.GitHub" />\n  </ItemGroup>\n\n</Project>\n';
/** Uninstall of a package in a project's manager > Installed */
async function uninstall(s, project, id) {
    const { win, tree, lib } = s;
    const manager = await lib.openProjectManager(win, tree, project);
    await lib.openTab(win, manager, 'Installed');
    await lib.selectPackage(win, manager, id);
    await lib.button(manager, 'Uninstall').click();
}
/** The end of a global-uninstall or install-update step: the notifications gone, the editors closed */
async function tidy(s) {
    await s.L.clearToasts(s.win);
    await s.lib.closeEditors(s.win);
}
const GLOBAL_UNINSTALL = [
    {
        id: 'S-cpm.11', title: 'OptOut uses Newtonsoft.Json too; App\'s Updates: Update Selected with two central packages asks once and writes both', budget: 300,
        tour: { do: 'Give OptOut a PackageReference to Newtonsoft.Json; App > **Manage NuGet Packages...** > **Updates**: tick **Newtonsoft.Json** and **Serilog**, **Update Selected (2)**, **Update All Projects**.', expect: '"Change the central versions of 2 packages?" names OptOut; Directory.Packages.props gets Serilog 4.0.0 and Newtonsoft.Json 13.0.3; OptOut no VersionOverride.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = await begin(ctx, { 'OptOut/OptOut.csproj': OPT_OUT_WITH_NEWTONSOFT });
            const { win, tree, lib, cpm, L } = s;
            const { until, openProjectManager, openTab, packageRow, text, button } = lib;
            await L.clearToasts(win);
            // In the solution's manager every project of a package is selected, so nothing else is reached and nothing is asked; App's
            // Updates tab reaches OptOut with both packages: one question for the two
            const manager = await openProjectManager(win, tree, 'App');
            await openTab(win, manager, 'Updates');
            // The new lists, not the last time's (shown at once, marked) or the project files' (the feeds still asked): a list that comes
            // after a tick can take it away (Windows, run 51730719777: Newtonsoft.Json's tick was gone, Serilog's stayed)
            const ids = ['Newtonsoft.Json', 'Serilog'];
            await until(win, async () => {
                const body = await text(manager);
                return !/Showing the last result|Checking \d+ package source/.test(body) && (await Promise.all(ids.map(id => packageRow(manager, id).count()))).every(n => n > 0);
            }, 90);
            // Each unticked one ticked (again, if a list re-rendered without it) until both are and the button counts two
            ctx.record('two-packages-ticked', await until(win, async () => {
                for (const id of ids) {
                    const box = packageRow(manager, id).getByRole('checkbox');
                    if (!await box.isChecked({ timeout: 1000 })) await box.evaluate(e => e.click(), undefined, { timeout: 1000 });
                }
                return /Update Selected \(2\)/.test(await text(manager)) && (await Promise.all(ids.map(id => packageRow(manager, id).getByRole('checkbox').isChecked({ timeout: 1000 })))).every(Boolean);
            }, 30), (await text(manager)).slice(0, 600));
            await button(manager, 'Update Selected (2)').click();
            const texts = [];
            // Every question that comes is counted and answered with Update All Projects
            const end = Date.now() + 60000;
            while (Date.now() < end) {
                const question = await L.modal(win, 2);
                if (question) { texts.push(question.text); await question.press('Update All Projects').catch(() => question.press('OK')); continue; }
                const props = cpm.read('Directory.Packages.props');
                if (/Include="Serilog" Version="4\.0\.0"/.test(props) && /Include="Newtonsoft\.Json" Version="13\.0\.3"/.test(props)) break;
            }
            ctx.record('update-selected-asks-once-for-both', texts.length === 1 && /Change the central versions of 2 packages\?/.test(texts[0]) && /OptOut/.test(texts[0]), JSON.stringify(texts));
            const props = cpm.read('Directory.Packages.props');
            ctx.record('directory-packages-props-has-serilog-4', /Include="Serilog" Version="4\.0\.0"/.test(props) && /Include="Newtonsoft\.Json" Version="13\.0\.3"/.test(props), props);
            ctx.record('optout-gets-no-versionoverride', !/VersionOverride/.test(cpm.read('OptOut/OptOut.csproj')));
            await win.waitForTimeout(3000); // deliberate: the restore's notification comes after the write; it is cleared with the rest
            await tidy(s);
        },
        expect: recorded(['two-packages-ticked', 'update-selected-asks-once-for-both', 'directory-packages-props-has-serilog-4', 'optout-gets-no-versionoverride']),
    },
    {
        id: 'S-cpm.12', title: 'Uninstall the global package on App: the question names App, GlobalOnly and Override; Remove from This Project Only writes GlobalPackageReference Remove into App.csproj only', budget: 240,
        tour: { do: 'App\'s manager > **Installed** > **Microsoft.SourceLink.GitHub** > **Uninstall**, **Remove from This Project Only**.', expect: '"It applies to App, GlobalOnly, Override."; App.csproj gets `<GlobalPackageReference Remove="Microsoft.SourceLink.GitHub" />`, nothing else changes.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = await begin(ctx);
            const { win, tree, lib, cpm, L } = s;
            const { until, openProjectManager, openTab, selectPackage, button } = lib;
            const props = cpm.read('Directory.Packages.props');
            const manager = await openProjectManager(win, tree, 'App');
            await openTab(win, manager, 'Installed');
            await selectPackage(win, manager, SOURCELINK);
            await button(manager, 'Uninstall').click();
            const question = await L.modal(win, 30);
            ctx.record('the-question-names-app-globalonly-and', !!question && /It applies to App, GlobalOnly, Override\./.test(question.text), question?.text);
            ctx.record('it-offers-remove-for-all-projects', !!question && /Remove for All Projects/.test(question.text) && /Remove from This Project Only/.test(question.text), question?.text);
            await question?.press('Remove from This Project Only');
            ctx.record('app-csproj-gets-globalpackagereference-remove', await until(win, async () => /<GlobalPackageReference Remove="Microsoft\.SourceLink\.GitHub" \/>/.test(cpm.read('App/App.csproj')), 60), cpm.read('App/App.csproj'));
            ctx.record('the-other-projects-and-directory-packages', !/GlobalPackageReference/.test(cpm.read('GlobalOnly/GlobalOnly.csproj') + cpm.read('Override/Override.csproj')) && cpm.read('Directory.Packages.props') === props);
            await win.waitForTimeout(3000); // deliberate: the restore's notification comes after the write; it is cleared with the rest
            await tidy(s);
        },
        expect: recorded(['the-question-names-app-globalonly-and', 'it-offers-remove-for-all-projects', 'app-csproj-gets-globalpackagereference-remove', 'the-other-projects-and-directory-packages']),
    },
    {
        id: 'S-cpm.13', title: 'Install of the global package on OptOut takes its opt-out back (the Remove item goes, no PackageReference)', budget: 240,
        tour: { do: 'OptOut\'s manager > **Browse** "SourceLink" > **Microsoft.SourceLink.GitHub** > **Install**.', expect: 'OptOut.csproj loses its GlobalPackageReference Remove and gets no PackageReference; the global package stays in Directory.Packages.props.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = await begin(ctx);
            const { win, tree, lib, cpm, L } = s;
            const { until, openProjectManager, search, selectPackage, button } = lib;
            const manager = await openProjectManager(win, tree, 'OptOut');
            await search(win, manager, 'SourceLink');
            await selectPackage(win, manager, SOURCELINK);
            await button(manager, 'Install').click();
            const question = await L.modal(win, 5);
            if (question) { ctx.note(`Install on OptOut asked: ${question.text}`); await question.press('Update All Projects').catch(() => {}); }
            ctx.record('optout-csproj-loses-its-globalpackagereference-remove', await until(win, async () => !/GlobalPackageReference/.test(cpm.read('OptOut/OptOut.csproj')), 60), cpm.read('OptOut/OptOut.csproj'));
            ctx.record('and-gets-no-packagereference-of-it', !/SourceLink/.test(cpm.read('OptOut/OptOut.csproj')), cpm.read('OptOut/OptOut.csproj'));
            ctx.record('the-global-package-stays-in-directory', /<GlobalPackageReference Include="Microsoft\.SourceLink\.GitHub" Version="8\.0\.0" \/>/.test(cpm.read('Directory.Packages.props')));
            await win.waitForTimeout(3000); // deliberate: the restore's notification comes after the write; it is cleared with the rest
            await tidy(s);
        },
        expect: recorded(['optout-csproj-loses-its-globalpackagereference-remove', 'and-gets-no-packagereference-of-it', 'the-global-package-stays-in-directory']),
    },
    {
        id: 'S-cpm.14', title: 'Uninstall the global package on GlobalOnly, Remove for All Projects: Directory.Packages.props loses the GlobalPackageReference', budget: 240,
        tour: { do: 'GlobalOnly\'s manager > **Installed** > **Microsoft.SourceLink.GitHub** > **Uninstall**, **Remove for All Projects**.', expect: 'Directory.Packages.props has no GlobalPackageReference.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = await begin(ctx);
            const { win, tree, lib, cpm, L } = s;
            const { until, openProjectManager, openTab, selectPackage, button } = lib;
            const manager = await openProjectManager(win, tree, 'GlobalOnly');
            await openTab(win, manager, 'Installed');
            await selectPackage(win, manager, SOURCELINK);
            await button(manager, 'Uninstall').click();
            const question = await L.modal(win, 30);
            ctx.record('the-question-comes', !!question && /global package/.test(question.text), question?.text);
            await question?.press('Remove for All Projects');
            ctx.record('directory-packages-props-loses-the-globalpackagereference', await until(win, async () => !/GlobalPackageReference/.test(cpm.read('Directory.Packages.props')), 60), cpm.read('Directory.Packages.props'));
            await win.waitForTimeout(3000); // deliberate: the restore's notification comes after the write; it is cleared with the rest
            await tidy(s);
        },
        expect: recorded(['the-question-comes', 'directory-packages-props-loses-the-globalpackagereference']),
    },
    {
        id: 'S-cpm.15', title: 'Uninstall Polly from App asks whether to remove its unused PackageVersion; Cancel keeps it in Packages.Extra.props', budget: 240,
        tour: { do: 'App\'s manager > **Installed** > **Polly** > **Uninstall**; **Cancel** the question.', expect: '"No project uses Polly any more. Remove its version from Packages.Extra.props?"; App.csproj loses Polly, Packages.Extra.props keeps it.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = await begin(ctx);
            const { win, lib, cpm, L } = s;
            const { until } = lib;
            await uninstall(s, 'App', 'Polly');
            const question = await L.modal(win, 60);
            ctx.record('asks-whether-to-remove-the-unused', !!question && /No project uses Polly any more\. Remove its version from Packages\.Extra\.props\?/.test(question.text), question?.text);
            await question?.press('Cancel');
            ctx.record('app-csproj-loses-polly', await until(win, async () => !/Polly/.test(cpm.read('App/App.csproj')), 30), cpm.read('App/App.csproj'));
            await win.waitForTimeout(2000); // deliberate: Cancel removes nothing from the props file, so there is no state to wait for
            ctx.record('packages-extra-props-keeps-polly', /<PackageVersion Include="Polly" Version="8\.1\.0" \/>/.test(cpm.read('Packages.Extra.props')), cpm.read('Packages.Extra.props'));
            await win.waitForTimeout(2000); // deliberate: the restore's notification comes after the write; it is cleared with the rest
            await tidy(s);
        },
        expect: recorded(['asks-whether-to-remove-the-unused', 'app-csproj-loses-polly', 'packages-extra-props-keeps-polly']),
    },
    {
        id: 'S-cpm.16', title: 'Uninstall Serilog from OptOut (no question while App uses it), then from App: Remove takes its PackageVersion out of Directory.Packages.props', budget: 300,
        tour: { do: 'OptOut\'s manager > **Installed** > **Serilog** > **Uninstall**; then App\'s, **Remove**.', expect: 'No question for OptOut; for App "No project uses Serilog any more. Remove its version from Directory.Packages.props?"; the PackageVersion goes.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = await begin(ctx);
            const { win, lib, cpm, L } = s;
            const { until } = lib;
            await uninstall(s, 'OptOut', 'Serilog');
            ctx.record('no-question-while-app-still-uses', !await L.modal(win, 8));
            ctx.record('optout-csproj-loses-serilog', await until(win, async () => !/Serilog/.test(cpm.read('OptOut/OptOut.csproj')), 30), cpm.read('OptOut/OptOut.csproj'));
            await win.waitForTimeout(2000); // deliberate: lets the uninstall's notification come before the toasts are cleared (input; the checks below wait for theirs)
            await tidy(s);
            await uninstall(s, 'App', 'Serilog');
            const question = await L.modal(win, 60);
            ctx.record('then-it-asks', !!question && /No project uses Serilog any more\. Remove its version from Directory\.Packages\.props\?/.test(question.text), question?.text);
            await question?.press('Remove');
            ctx.record('directory-packages-props-loses-serilog', await until(win, async () => !/Serilog/.test(cpm.read('Directory.Packages.props')), 30), cpm.read('Directory.Packages.props'));
            ctx.record('app-csproj-loses-serilog', !/Serilog/.test(cpm.read('App/App.csproj')), cpm.read('App/App.csproj'));
        },
        expect: recorded(['no-question-while-app-still-uses', 'optout-csproj-loses-serilog', 'then-it-asks', 'directory-packages-props-loses-serilog', 'app-csproj-loses-serilog']),
    },
    cleanUp('S-cpm.17', 'after the global package and Uninstall', 'S-cpm.7'),
];

// ---- check-cpm-install-update.mjs ----
const COMMENTED_PROPS = `<Project>
  <PropertyGroup>
    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>
  </PropertyGroup>
  <Import Project="Packages.Extra.props" />
  <!-- Logging: keep Serilog in step with the sinks -->
  <ItemGroup>
    <PackageVersion Include="Newtonsoft.Json" Version="13.0.1" />

    <PackageVersion Include="Serilog"   Version="3.1.1" />
  </ItemGroup>
  <ItemGroup>
    <GlobalPackageReference Include="Microsoft.SourceLink.GitHub" Version="8.0.0" />
  </ItemGroup>
</Project>
`;
/** The tree's Serilog row of a project (its Dependencies > Packages opened) */
const serilogIn = async (s, project) => (await s.lib.projectPackages(s.tree, project)).find(name => name.startsWith('Serilog')) ?? '';
/** App's and OptOut's Packages opened */
async function openPackages(s) {
    await s.lib.expandAfter(s.win, s.tree, ['Central', 'App', 'Dependencies', 'Packages']);
    await s.lib.expandAfter(s.win, s.tree, ['OptOut', 'Dependencies', 'Packages']);
}
const installFromBrowse = async (s, project) => {
    const { win, tree, lib } = s;
    const manager = await lib.openProjectManager(win, tree, project);
    await lib.search(win, manager, 'Humanizer');
    await lib.selectPackage(win, manager, 'Humanizer.Core');
    await lib.button(manager, 'Install').click();
};
const INSTALL_UPDATE = [
    {
        id: 'S-cpm.18', title: 'Directory.Packages.props with a comment, a blank line and extra spaces: App and OptOut show Serilog (3.1.1)', budget: 240,
        tour: { do: 'Write Directory.Packages.props with a comment and a blank line; expand App\'s and OptOut\'s **Packages**.', expect: 'Both show Serilog (3.1.1).', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = await begin(ctx, { 'Directory.Packages.props': COMMENTED_PROPS });
            await openPackages(s);
            ctx.record('before-app-and-optout-show-serilog', await s.lib.until(s.win, async () => (await serilogIn(s, 'App')).startsWith('Serilog (3.1.1)') && (await serilogIn(s, 'OptOut')).startsWith('Serilog (3.1.1)'), 30),
                `${await serilogIn(s, 'App')} / ${await serilogIn(s, 'OptOut')}`);
        },
        expect: recorded(['before-app-and-optout-show-serilog']),
    },
    {
        id: 'S-cpm.19', title: 'App\'s manager: Serilog 4.0.0 > Update asks (names OptOut); Update All Projects changes only the version in Directory.Packages.props; both trees show 4.0.0', budget: 300,
        tour: { do: 'App\'s manager > **Installed** > **Serilog**, **4.0.0**, **Update**, **Update All Projects**.', expect: '"Change Serilog to 4.0.0 for every project that uses it?" names OptOut; only the version changes (comment, blank line, spacing kept); App and OptOut show Serilog (4.0.0).', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = await begin(ctx);
            const { win, tree, lib, cpm, L } = s;
            const { until, openProjectManager, openTab, selectPackage, chooseVersion, button } = lib;
            await openPackages(s);
            const manager = await openProjectManager(win, tree, 'App');
            await openTab(win, manager, 'Installed');
            await selectPackage(win, manager, 'Serilog');
            await chooseVersion(win, manager, '4.0.0');
            await button(manager, 'Update').click();
            const question = await L.modal(win, 30);
            ctx.record('the-confirmation-names-optout', !!question && /Change Serilog to 4\.0\.0 for every project that uses it\?/.test(question.text) && /OptOut/.test(question.text), question?.text);
            ctx.record('it-offers-update-all-projects-and', !!question && /Update All Projects/.test(question.text) && /Set for This Project Only/.test(question.text), question?.text);
            await question?.press('Update All Projects');
            const expected = COMMENTED_PROPS.replace('Version="3.1.1"', 'Version="4.0.0"');
            ctx.record('directory-packages-props-only-the-version', await until(win, async () => cpm.read('Directory.Packages.props') === expected, 60), cpm.read('Directory.Packages.props'));
            ctx.record('app-csproj-is-not-changed', !/Version/.test(cpm.read('App/App.csproj').replace(/TargetFramework/g, '')), cpm.read('App/App.csproj'));
            ctx.record('both-trees-show-serilog-4-0', await until(win, async () => (await serilogIn(s, 'App')).startsWith('Serilog (4.0.0)') && (await serilogIn(s, 'OptOut')).startsWith('Serilog (4.0.0)'), 120),
                `${await serilogIn(s, 'App')} / ${await serilogIn(s, 'OptOut')}`);
            await tidy(s);
        },
        expect: recorded(['the-confirmation-names-optout', 'it-offers-update-all-projects-and', 'directory-packages-props-only-the-version', 'app-csproj-is-not-changed', 'both-trees-show-serilog-4-0']),
    },
    {
        id: 'S-cpm.20', title: 'Serilog 3.1.1 > Update, Set for This Project Only from the confirmation: App.csproj gets VersionOverride="3.1.1", the central 4.0.0 and OptOut stay', budget: 300,
        tour: { do: 'App\'s manager > **Installed** > **Serilog**, **3.1.1**, **Update**, **Set for This Project Only**.', expect: 'App.csproj: VersionOverride="3.1.1"; the trees: App Serilog (3.1.1, override), OptOut Serilog (4.0.0).', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = await begin(ctx);
            const { win, tree, lib, cpm, L } = s;
            const { until, openProjectManager, openTab, selectPackage, chooseVersion, button, text } = lib;
            await openPackages(s);
            const manager = await openProjectManager(win, tree, 'App');
            await openTab(win, manager, 'Installed');
            await selectPackage(win, manager, 'Serilog');
            await until(win, async () => /v4\.0\.0|4\.0\.0/.test(await text(manager)), 30);
            await chooseVersion(win, manager, '3.1.1');
            await button(manager, 'Update').click();
            const question = await L.modal(win, 30);
            ctx.record('the-confirmation-comes-again', !!question && /OptOut/.test(question.text), question?.text);
            await question?.press('Set for This Project Only');
            ctx.record('app-csproj-gets-versionoverride-3-1', await until(win, async () => /<PackageReference Include="Serilog" VersionOverride="3\.1\.1" \/>/.test(cpm.read('App/App.csproj')), 60), cpm.read('App/App.csproj'));
            ctx.record('the-central-version-stays-4-0', /<PackageVersion Include="Serilog"\s+Version="4\.0\.0" \/>/.test(cpm.read('Directory.Packages.props')), cpm.read('Directory.Packages.props'));
            ctx.record('optout-keeps-the-central-version-no', !/VersionOverride/.test(cpm.read('OptOut/OptOut.csproj')));
            ctx.record('the-trees-app-serilog-3-1', await until(win, async () => (await serilogIn(s, 'App')).startsWith('Serilog (3.1.1, override)') && (await serilogIn(s, 'OptOut')).startsWith('Serilog (4.0.0)'), 120),
                `${await serilogIn(s, 'App')} / ${await serilogIn(s, 'OptOut')}`);
            await tidy(s);
        },
        expect: recorded(['the-confirmation-comes-again', 'app-csproj-gets-versionoverride-3-1', 'the-central-version-stays-4-0', 'optout-keeps-the-central-version-no', 'the-trees-app-serilog-3-1']),
    },
    {
        id: 'S-cpm.21', title: 'Polly (from the imported Packages.Extra.props) to 8.2.0: changed in that file only; Legacy keeps its own 8.0.0', budget: 240,
        tour: { do: 'App\'s manager > **Installed** > **Polly**, **8.2.0**, **Update**.', expect: 'Packages.Extra.props gets Polly 8.2.0; Directory.Packages.props no Polly; Legacy keeps 8.0.0.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = await begin(ctx);
            const { win, tree, lib, cpm, L } = s;
            const { until, openProjectManager, openTab, selectPackage, chooseVersion, button } = lib;
            const extra = cpm.read('Packages.Extra.props');
            const manager = await openProjectManager(win, tree, 'App');
            await openTab(win, manager, 'Installed');
            await selectPackage(win, manager, 'Polly');
            await chooseVersion(win, manager, '8.2.0');
            await button(manager, 'Update').click();
            // Legacy has CPM off: no other project uses the central Polly, so there may be no question; answer one if it comes
            const question = await L.modal(win, 5);
            if (question) await question.press('Update All Projects').catch(() => {});
            ctx.record('packages-extra-props-gets-polly-8', await until(win, async () => cpm.read('Packages.Extra.props') === extra.replace('Version="8.1.0"', 'Version="8.2.0"'), 60), cpm.read('Packages.Extra.props'));
            ctx.record('directory-packages-props-gets-no-polly', !/Polly/.test(cpm.read('Directory.Packages.props')));
            ctx.record('legacy-keeps-its-own-polly-8', /<PackageReference Include="Polly" Version="8\.0\.0" \/>/.test(cpm.read('Legacy/Legacy.csproj')));
            await tidy(s);
        },
        expect: recorded(['packages-extra-props-gets-polly-8', 'directory-packages-props-gets-no-polly', 'legacy-keeps-its-own-polly-8']),
    },
    {
        id: 'S-cpm.22', title: 'Browse > Humanizer.Core > Install on GlobalOnly: a PackageReference without Version and a PackageVersion in Directory.Packages.props', budget: 240,
        tour: { do: 'GlobalOnly\'s manager > **Browse** "Humanizer" > **Humanizer.Core** > **Install**.', expect: 'GlobalOnly.csproj: `<PackageReference Include="Humanizer.Core" />`; Directory.Packages.props: its PackageVersion 2.14.1.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = await begin(ctx);
            const { win, lib, cpm } = s;
            const { until } = lib;
            await installFromBrowse(s, 'GlobalOnly');
            ctx.record('globalonly-csproj-gets-a-packagereference-without', await until(win, async () => /<PackageReference Include="Humanizer\.Core" \/>/.test(cpm.read('GlobalOnly/GlobalOnly.csproj')), 90), cpm.read('GlobalOnly/GlobalOnly.csproj'));
            // Waited for: written after the project file, and read once it was caught empty while being written (2026-12-23)
            ctx.record('directory-packages-props-gets-its-packageversion', await until(win, async () => /<PackageVersion Include="Humanizer\.Core" Version="2\.14\.1" \/>/.test(cpm.read('Directory.Packages.props')), 30), cpm.read('Directory.Packages.props'));
            await tidy(s);
        },
        expect: recorded(['globalonly-csproj-gets-a-packagereference-without', 'directory-packages-props-gets-its-packageversion']),
    },
    {
        id: 'S-cpm.23', title: 'The same on Legacy (CPM off): a PackageReference with a Version attribute; Directory.Packages.props keeps one Humanizer.Core', budget: 240,
        tour: { do: 'Legacy\'s manager > **Browse** "Humanizer" > **Humanizer.Core** > **Install**.', expect: 'Legacy.csproj: `<PackageReference Include="Humanizer.Core" Version="2.14.1" />`.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = await begin(ctx);
            const { win, lib, cpm } = s;
            const { until } = lib;
            await installFromBrowse(s, 'Legacy');
            ctx.record('legacy-csproj-gets-a-packagereference-with', await until(win, async () => /<PackageReference Include="Humanizer\.Core" Version="2\.14\.1" \/>/.test(cpm.read('Legacy/Legacy.csproj')), 120), cpm.read('Legacy/Legacy.csproj'));
            ctx.record('directory-packages-props-keeps-one-humanizer', (cpm.read('Directory.Packages.props').match(/Humanizer\.Core/g) ?? []).length === 1);
        },
        expect: recorded(['legacy-csproj-gets-a-packagereference-with', 'directory-packages-props-keeps-one-humanizer']),
    },
    {
        id: 'S-cpm.24', title: 'Legacy (CPM off): Updates > Polly > 8.1.0 writes Version="8.1.0" without a question, 8.2.0 still offered; Uninstall of Humanizer.Core takes it out of Legacy only', budget: 360,
        tour: { do: 'Legacy\'s manager > **Updates** > **Polly**, **8.1.0**, **Update**; **Installed** > **Humanizer.Core** > **Uninstall**.', expect: 'Legacy.csproj gets Version="8.1.0", Updates still offers 8.2.0; Humanizer.Core leaves Legacy.csproj, GlobalOnly keeps it.', doc: 'docs/nuget.md' },
        run: async ctx => {
            const s = await begin(ctx);
            const { win, tree, lib, cpm, L } = s;
            const { until, openProjectManager, openTab, selectPackage, chooseVersion, button, text, packageRow } = lib;
            await tidy(s);
            const legacy = () => cpm.read('Legacy/Legacy.csproj');
            const manager = await openProjectManager(win, tree, 'Legacy');
            await openTab(win, manager, 'Updates');
            await selectPackage(win, manager, 'Polly');
            await chooseVersion(win, manager, '8.1.0');
            await button(manager, 'Update').click();
            const asked = await L.modal(win, 3);
            ctx.record('one-project-no-cpm-no-question', !asked, asked?.text);
            ctx.record('updates-polly-8-1-0-legacy', await until(win, async () => /<PackageReference Include="Polly" Version="8\.1\.0" \/>/.test(legacy()), 120), legacy());
            ctx.record('directory-packages-props-is-not-changed', /<PackageVersion Include="Polly" Version="8\.1\.0" \/>/.test(cpm.read('Packages.Extra.props')) || !/Polly/.test(cpm.read('Directory.Packages.props')), cpm.read('Directory.Packages.props'));
            ctx.record('updates-still-offers-polly-8-2', await until(win, async () => /Polly[\s\S]{0,200}8\.2\.0/.test(await text(manager)), 60), (await text(manager)).slice(0, 600));

            await openTab(win, manager, 'Installed');
            await selectPackage(win, manager, 'Humanizer.Core');
            await button(manager, 'Uninstall').click();
            await L.modal(win, 3).then(question => question?.press(question.buttons.find(b => /Uninstall|Remove|OK/.test(b)) ?? question.buttons[0]));
            ctx.record('installed-humanizer-core-uninstall-takes-it', await until(win, async () => !/Humanizer/.test(legacy()) && /<\/Project>/.test(legacy()), 120), legacy());
            ctx.record('the-other-projects-keep-it-globalonly', /Humanizer\.Core/.test(cpm.read('GlobalOnly/GlobalOnly.csproj')));
            ctx.record('installed-no-longer-lists-humanizer-core', await until(win, async () => await packageRow(manager, 'Humanizer.Core').count() === 0 && await packageRow(manager, 'Polly').count() === 1, 60), (await text(manager)).slice(0, 600));
        },
        expect: recorded(['one-project-no-cpm-no-question', 'updates-polly-8-1-0-legacy', 'directory-packages-props-is-not-changed', 'updates-still-offers-polly-8-2', 'installed-humanizer-core-uninstall-takes-it', 'the-other-projects-keep-it-globalonly', 'installed-no-longer-lists-humanizer-core']),
    },
    {
        id: 'S-cpm.25', title: 'The solution builds with what the manager wrote', budget: 420,
        tour: { do: '`dotnet build Central.slnx`', expect: 'Build succeeded.' },
        run: async ctx => {
            await fresh(ctx);
            const r = await runWith(ctx, 'dotnet', ['build', 'Central.slnx', '--disable-build-servers', '-nologo', '-v', 'q'], { seconds: 400 });
            ctx.record('the-solution-builds-with-what-the', r.code === 0 && /Build succeeded/i.test(r.out) && !/ error /i.test(r.out), r.out.slice(-1500));
        },
        expect: recorded(['the-solution-builds-with-what-the']),
    },
    cleanUp('S-cpm.26', 'after install and update', 'S-cpm.18'),
];

// ---- check-cpm-review-fixes.mjs (the first two parts; the third, Open Solution of another solution, is S-cpm.41) ----
const REVIEW_FIXES = [
    {
        id: 'S-cpm.27', title: 'A PackageReference from GlobalOnly/Directory.Build.props: no Set for This Project Only for Serilog on GlobalOnly, neither under Update nor in the confirmation; Cancel writes nothing', budget: 300, detour: true,
        tour: { do: 'Add GlobalOnly/Directory.Build.props with Serilog; GlobalOnly\'s manager > **Installed** > **Serilog**, **4.0.0**, **Update**, **Cancel**.', expect: 'Only Update; the confirmation names App and OptOut and offers no Set for This Project Only; nothing is written.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            // Directory.Build.props of GlobalOnly's folder imports the one above it (none here) and adds Serilog
            const { win, tree, lib, cpm, L } = await begin(ctx, { 'GlobalOnly/Directory.Build.props': '<Project>\n  <ItemGroup>\n    <PackageReference Include="Serilog" />\n  </ItemGroup>\n</Project>\n' });
            const { openProjectManager, openTab, selectPackage, text, button, chooseVersion } = lib;
            const files = ['Directory.Packages.props', 'GlobalOnly/GlobalOnly.csproj', 'GlobalOnly/Directory.Build.props', 'App/App.csproj'];
            const before = files.map(cpm.read).join('\n');
            const manager = await openProjectManager(win, tree, 'GlobalOnly');
            await openTab(win, manager, 'Installed');
            await selectPackage(win, manager, 'Serilog');
            ctx.record('globalonly-s-manager-lists-serilog-from', /Serilog/.test(await text(manager)));
            ctx.record('no-set-for-this-project-only', await button(manager, 'Update').count() === 1 && await button(manager, 'Set for This Project Only').count() === 0);
            await chooseVersion(win, manager, '4.0.0');
            await button(manager, 'Update').click();
            const question = await L.modal(win, 30);
            ctx.record('the-confirmation-names-app-and-optout', !!question && /App/.test(question.text) && /OptOut/.test(question.text), question?.text);
            ctx.record('the-confirmation-offers-no-set-for', !!question && !/Set for This Project Only/.test(question.text) && /Update All Projects/.test(question.text), question?.text);
            await question?.press('Cancel');
            await win.waitForTimeout(3000); // deliberate: Cancel writes nothing, so there is no state to wait for; no file may change after it
            ctx.record('cancel-writes-nothing', files.map(cpm.read).join('\n') === before);
        },
        expect: recorded(['globalonly-s-manager-lists-serilog-from', 'no-set-for-this-project-only', 'the-confirmation-names-app-and-optout', 'the-confirmation-offers-no-set-for', 'cancel-writes-nothing']),
    },
    {
        id: 'S-cpm.28', title: 'With a multi-targeted project in the solution, Uninstall of Polly from its last user App asks nothing; Packages.Extra.props keeps it', budget: 300, detour: true,
        tour: { do: 'Make GlobalOnly multi-targeted (net8.0 and the app\'s framework); App\'s manager > **Installed** > **Polly** > **Uninstall**.', expect: 'App.csproj loses Polly; no question about the PackageVersion; Packages.Extra.props unchanged.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const { win, tree, lib, cpm, L } = await begin(ctx, { 'GlobalOnly/GlobalOnly.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFrameworks>net8.0;${tfm()}</TargetFrameworks>\n  </PropertyGroup>\n\n</Project>\n` });
            const { until, openProjectManager, openTab, selectPackage, button } = lib;
            const extra = cpm.read('Packages.Extra.props');
            const manager = await openProjectManager(win, tree, 'App');
            await openTab(win, manager, 'Installed');
            await selectPackage(win, manager, 'Polly');
            await button(manager, 'Uninstall').click();
            ctx.record('app-csproj-loses-polly', await until(win, async () => !/Polly/.test(cpm.read('App/App.csproj')), 60), cpm.read('App/App.csproj'));
            const question = await L.modal(win, 8);
            ctx.record('no-question-about-the-unused-packageversion', !question, question?.text);
            ctx.record('packages-extra-props-keeps-polly', cpm.read('Packages.Extra.props') === extra, cpm.read('Packages.Extra.props'));
        },
        expect: recorded(['app-csproj-loses-polly', 'no-question-about-the-unused-packageversion', 'packages-extra-props-keeps-polly']),
    },
];

// ---- check-cpm-watching.mjs ----
/**
 * Ticks a package and waits until the button that counts it (`Update Selected (1)`) can be clicked. The external edits before make the
 * manager read its lists again (the project files' first, then the feeds'): the button is disabled while they load, and a tick given to
 * a list that is replaced right then is ticked again (PR #220's Linux run timed out on the click)
 */
async function tickUntil(win, manager, lib, id, name) {
    const ready = async () => await lib.button(manager, name).isEnabled({ timeout: 1000 }).catch(() => false);
    for (let i = 0; i < 4 && !await ready(); i++) {
        const box = lib.packageRow(manager, id).getByRole('checkbox');
        await box.waitFor({ timeout: 60000 });
        if (!await box.evaluate(e => e.checked)) await box.evaluate(e => e.click());
        await lib.until(win, ready, 30);
    }
}
const versionIn = async (s, project, id) => (await s.lib.projectPackages(s.tree, project)).find(name => name.startsWith(`${id} (`)) ?? '';
const WATCHING = [
    {
        id: 'S-cpm.29', title: 'Versions changed outside the editor (Directory.Packages.props, Packages.Extra.props) show in the tree and the open manager; Installed is current after Update Selected and Consolidate', budget: 480, detour: true,
        tour: { do: 'Open the solution\'s manager on **Installed** > **Serilog**; write Serilog 4.0.0 into Directory.Packages.props and Polly 8.2.0 into Packages.Extra.props by hand; **Updates**: Newtonsoft.Json, **Update Selected**; **Consolidate**: Polly.', expect: 'The tree and the manager follow each edit; Installed shows App v13.0.3 and Legacy v8.2.0 at once.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = await begin(ctx);
            const { win, tree, lib, cpm, L } = s;
            const { until, expandAfter, openTab, selectPackage, projectVersions, packageRow, button } = lib;
            await expandAfter(win, tree, ['Central', 'App', 'Dependencies', 'Packages']);
            ctx.record('app-shows-serilog-3-1-1', await until(win, async () => (await versionIn(s, 'App', 'Serilog')).startsWith('Serilog (3.1.1)'), 30), await versionIn(s, 'App', 'Serilog'));
            const manager = await L.openNuGetManager(win);
            await openTab(win, manager, 'Installed');
            await selectPackage(win, manager, 'Serilog');
            ctx.record('the-manager-shows-app-v3-1', (await projectVersions(manager, ['App'])).App === 'v3.1.1');

            cpm.write('Directory.Packages.props', cpm.read('Directory.Packages.props').replace('Include="Serilog" Version="3.1.1"', 'Include="Serilog" Version="4.0.0"'));
            ctx.record('serilog-4-0-0-written-by', await until(win, async () => (await versionIn(s, 'App', 'Serilog')).startsWith('Serilog (4.0.0)'), 90), await versionIn(s, 'App', 'Serilog'));
            ctx.record('and-the-open-manager', await until(win, async () => (await projectVersions(manager, ['App'])).App === 'v4.0.0', 90), JSON.stringify(await projectVersions(manager, ['App'])));

            cpm.write('Packages.Extra.props', cpm.read('Packages.Extra.props').replace('Version="8.1.0"', 'Version="8.2.0"'));
            ctx.record('polly-8-2-0-in-packages', await until(win, async () => (await versionIn(s, 'App', 'Polly')).startsWith('Polly (8.2.0)'), 90), await versionIn(s, 'App', 'Polly'));
            await selectPackage(win, manager, 'Polly');
            ctx.record('and-the-open-manager-2', await until(win, async () => (await projectVersions(manager, ['App'])).App === 'v8.2.0', 90), JSON.stringify(await projectVersions(manager, ['App'])));

            // Update Selected: Newtonsoft.Json to 13.0.3
            await openTab(win, manager, 'Updates');
            await tickUntil(win, manager, lib, 'Newtonsoft.Json', 'Update Selected (1)');
            await button(manager, 'Update Selected (1)').click();
            const question = await L.modal(win, 5);
            if (question) await question.press('Update All Projects').catch(() => {});
            const written = await until(win, async () => /Include="Newtonsoft\.Json" Version="13\.0\.3"/.test(cpm.read('Directory.Packages.props')), 60);
            // When nothing was written, the notifications tell an update that failed (and why) from one still running or never started
            const toasts = written ? [] : await win.locator('.notification-toast').allInnerTexts().catch(() => []);
            await openTab(win, manager, 'Installed');
            await selectPackage(win, manager, 'Newtonsoft.Json');
            ctx.record('after-update-selected-installed-shows-app', await until(win, async () => (await projectVersions(manager, ['App'])).App === 'v13.0.3', 15),
                JSON.stringify({ ...await projectVersions(manager, ['App', 'Override']), written, question: question?.text, toasts: toasts.map(t => t.replace(/\s+/g, ' ').trim()) }));
            await L.clearToasts(win);

            // Consolidate: Polly (App 8.2.0 central, Legacy 8.0.0) to 8.2.0
            await openTab(win, manager, 'Consolidate');
            await tickUntil(win, manager, lib, 'Polly', 'Consolidate (1)');
            await button(manager, 'Consolidate (1)').click();
            const again = await L.modal(win, 5);
            if (again) await again.press('Consolidate').catch(() => {});
            await until(win, async () => /Include="Polly" Version="8\.2\.0"/.test(cpm.read('Legacy/Legacy.csproj')), 120);
            await openTab(win, manager, 'Installed');
            await selectPackage(win, manager, 'Polly');
            ctx.record('after-consolidate-installed-shows-legacy-v8', await until(win, async () => (await projectVersions(manager, ['Legacy'])).Legacy === 'v8.2.0', 15), JSON.stringify(await projectVersions(manager, ['App', 'Legacy'])));
        },
        expect: recorded(['app-shows-serilog-3-1-1', 'the-manager-shows-app-v3-1', 'serilog-4-0-0-written-by', 'and-the-open-manager', 'polly-8-2-0-in-packages', 'and-the-open-manager-2', 'after-update-selected-installed-shows-app', 'after-consolidate-installed-shows-legacy-v8']),
    },
    {
        id: 'S-cpm.30', title: 'Directory.Packages.props importing a props file outside the opened folder: an edit of it shows when the manager\'s tab is clicked', budget: 300, detour: true,
        tour: { do: 'Import ../shared/Packages.Shared.props (Polly 8.1.0) instead of Packages.Extra.props; the solution\'s manager > **Installed** > **Polly**; open App.csproj, set Polly 8.2.0 in the outside file, click the manager\'s tab.', expect: 'App v8.1.0, then v8.2.0.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            // Polly's version in a file next to the folder (not below it): ../s-cpm/shared/Packages.Shared.props
            const shared = join(workDir(ctx), 'shared', 'Packages.Shared.props');
            const relative = '../s-cpm/shared/Packages.Shared.props';
            await writeWhenFree(ctx, shared, read(ctx, 'Packages.Extra.props'));
            const { win, lib, L } = await begin(ctx, { 'Directory.Packages.props': read(ctx, 'Directory.Packages.props').replace('<Import Project="Packages.Extra.props" />', `<Import Project="${relative}" />`) });
            const { until, openTab, selectPackage, projectVersions } = lib;
            const manager = await L.openNuGetManager(win);
            await openTab(win, manager, 'Installed');
            await selectPackage(win, manager, 'Polly');
            ctx.record('the-manager-shows-app-v8-1', await until(win, async () => (await projectVersions(manager, ['App'])).App === 'v8.1.0', 30), JSON.stringify(await projectVersions(manager, ['App'])));
            // Another editor in front, the file edited, then the manager's tab clicked
            await L.runCommand(win, 'Go to File...');
            await win.keyboard.type('App.csproj');
            await win.waitForTimeout(1000); // deliberate: Quick Open's list follows the typing (the check's pace)
            await win.keyboard.press('Enter');
            await until(win, async () => (await L.editorTabs(win)).includes('App.csproj'), 15);
            writeFileSync(shared, readFileSync(shared, 'utf8').replace('Version="8.1.0"', 'Version="8.2.0"'));
            await win.waitForTimeout(2000); // deliberate: the edit lands while the manager is in the background (as the check)
            await win.locator('.tabs-container .tab').filter({ hasText: /NuGet/ }).first().click();
            // The webview's page is built again when its tab comes back: the frame is a new one
            await win.waitForTimeout(1500); // deliberate: the old frame goes before the new one is looked for
            const shown = await L.findFrame(win, /Browse\s+Installed\s+Updates/, 30);
            await openTab(win, shown, 'Installed');
            await selectPackage(win, shown, 'Polly');
            ctx.record('clicking-the-manager-s-tab-shows', await until(win, async () => (await projectVersions(shown, ['App'])).App === 'v8.2.0', 60), JSON.stringify(await projectVersions(shown, ['App'])));
        },
        expect: recorded(['the-manager-shows-app-v8-1', 'clicking-the-manager-s-tab-shows']),
    },
    {
        id: 'S-cpm.31', title: 'A Versions.props that defines <SerilogVersion> (Version="$(SerilogVersion)"): an edit shows in the tree and the manager', budget: 300, detour: true,
        tour: { do: 'Import Versions.props (SerilogVersion 3.1.1) and write Version="$(SerilogVersion)"; then set 4.0.0 in Versions.props.', expect: 'App shows Serilog (3.1.1), then Serilog (4.0.0); the manager App v4.0.0.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = await begin(ctx, {
                'Versions.props': '<Project>\n  <PropertyGroup>\n    <SerilogVersion>3.1.1</SerilogVersion>\n  </PropertyGroup>\n</Project>\n',
                'Directory.Packages.props': read(ctx, 'Directory.Packages.props')
                    .replace('<Import Project="Packages.Extra.props" />', '<Import Project="Packages.Extra.props" />\n  <Import Project="Versions.props" />')
                    .replace('Include="Serilog" Version="3.1.1"', 'Include="Serilog" Version="$(SerilogVersion)"'),
            });
            const { win, tree, lib, cpm, L } = s;
            const { until, expandAfter, openTab, selectPackage, projectVersions } = lib;
            await expandAfter(win, tree, ['Central', 'App', 'Dependencies', 'Packages']);
            ctx.record('app-shows-serilog-3-1-1', await until(win, async () => (await versionIn(s, 'App', 'Serilog')).startsWith('Serilog (3.1.1)'), 30), await versionIn(s, 'App', 'Serilog'));
            const manager = await L.openNuGetManager(win);
            await openTab(win, manager, 'Installed');
            await selectPackage(win, manager, 'Serilog');
            cpm.write('Versions.props', cpm.read('Versions.props').replace('3.1.1', '4.0.0'));
            ctx.record('versions-props-edited-the-tree-shows', await until(win, async () => (await versionIn(s, 'App', 'Serilog')).startsWith('Serilog (4.0.0)'), 90), await versionIn(s, 'App', 'Serilog'));
            ctx.record('and-the-manager-app-v4-0', await until(win, async () => (await projectVersions(manager, ['App'])).App === 'v4.0.0', 90), JSON.stringify(await projectVersions(manager, ['App'])));
        },
        expect: recorded(['app-shows-serilog-3-1-1', 'versions-props-edited-the-tree-shows', 'and-the-manager-app-v4-0']),
    },
];

// ---- check-review-fixes-tree.mjs, its Central Package Management part ----
// App starts with a self-closing <Target Name="X" /> before its items (it used to hide the rest of the file from the item edits) and
// links ../Shared/Shared.cs
const APP_WITH_TARGET = '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n\n  <Target Name="X" />\n\n  <ItemGroup>\n    <PackageReference Include="Newtonsoft.Json" />\n    <PackageReference Include="Serilog" />\n    <PackageReference Include="Polly" />\n    <Compile Include="..\\Shared\\Shared.cs" Link="Shared.cs" />\n  </ItemGroup>\n\n</Project>\n';
const REVIEW_TREE = [
    {
        id: 'S-cpm.32', title: 'A self-closing Target before the items: Set for This Project Only, Remove Link and a drop of Legacy onto App\'s Dependencies edit App.csproj; the Target stays', budget: 360,
        tour: { do: 'Give App a `<Target Name="X" />` before its items and a linked Shared.cs; App\'s manager: **Serilog**, **4.0.0**, **Set for This Project Only**; Shared.cs > **Remove Link**; drag **Legacy** onto App\'s **Dependencies**.', expect: 'App.csproj gets VersionOverride="4.0.0", loses the Compile item (the file stays), gets a ProjectReference to Legacy; the Target stays where it was.', doc: 'docs/solution-explorer.md' },
        run: async ctx => {
            const { win, tree, lib, cpm, L } = await begin(ctx, { 'App/App.csproj': APP_WITH_TARGET, 'Shared/Shared.cs': 'public class Shared { }\n' });
            const { until, openProjectManager, openTab, selectPackage, chooseVersion, button, closeEditors } = lib;
            await L.clearToasts(win);
            const target = '  <Target Name="X" />\n';
            // A package version edit: Set for This Project Only writes VersionOverride
            const manager = await openProjectManager(win, tree, 'App');
            await openTab(win, manager, 'Installed');
            await selectPackage(win, manager, 'Serilog');
            await chooseVersion(win, manager, '4.0.0');
            await button(manager, 'Set for This Project Only').click();
            ctx.record('set-for-this-project-only-writes', await until(win, async () => /<PackageReference Include="Serilog" VersionOverride="4\.0\.0" \/>/.test(cpm.read('App/App.csproj')), 60), cpm.read('App/App.csproj'));
            await closeEditors(win);
            // Remove Link
            await L.expandPath(win, tree, ['Central', 'App']);
            await L.settle(win, tree);
            await L.contextMenu(win, tree, 'Shared.cs', ['Remove Link']);
            ctx.record('remove-link-takes-the-linked-compile', await until(win, async () => !/Shared\.cs/.test(cpm.read('App/App.csproj')), 30), cpm.read('App/App.csproj'));
            ctx.record('the-file-stays', existsSync(ctx.at('Shared/Shared.cs')));
            // The drop of Legacy onto App's Dependencies
            await L.settle(win, tree);
            const from = L.rowByName(tree, 'Legacy');
            const to = (await L.rowsNamed(tree, 'Dependencies'))[0].locator;
            const centre = async locator => { await locator.scrollIntoViewIfNeeded(); const b = await locator.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
            const a = await centre(from);
            await win.mouse.move(a.x, a.y, { steps: 3 });
            await win.mouse.down();
            const b = await centre(to);
            await win.mouse.move(b.x, b.y - 3, { steps: 12 });
            await win.mouse.move(b.x, b.y, { steps: 4 });
            await win.waitForTimeout(300); // deliberate: the drop target is marked after the last move (the check's drag)
            await win.mouse.up();
            ctx.record('legacy-dropped-onto-app-s-dependencies', await until(win, async () => /<ProjectReference Include="\.\.[\\/]Legacy[\\/]Legacy\.csproj"/.test(cpm.read('App/App.csproj')), 30), cpm.read('App/App.csproj'));
            ctx.record('the-target-stays-where-it-was', cpm.read('App/App.csproj').includes(`</PropertyGroup>\n\n${target}`), cpm.read('App/App.csproj'));
            await L.clearToasts(win);
        },
        expect: recorded(['set-for-this-project-only-writes', 'remove-link-takes-the-linked-compile', 'the-file-stays', 'legacy-dropped-onto-app-s-dependencies', 'the-target-stays-where-it-was']),
    },
    {
        id: 'S-cpm.33', title: 'Remove of a package under Central Package Management: Serilog from App asks nothing; from OptOut, its last user, asks whether to remove its PackageVersion; Remove takes it out', budget: 300,
        tour: { do: 'App > Dependencies > Packages > **Serilog** > **Remove**; then OptOut\'s Serilog > **Remove**, **Remove**.', expect: 'App loses Serilog, no question; for OptOut "No project uses Serilog any more. Remove its version from Directory.Packages.props?"; the PackageVersion and the PackageReference go.', doc: 'docs/solution-explorer.md' },
        run: async ctx => {
            const { win, tree, lib, cpm, L } = await begin(ctx);
            const { until } = lib;
            await L.expandPath(win, tree, ['Central', 'App', 'Dependencies', 'Packages']);
            await L.settle(win, tree);
            await L.contextMenuOn(win, tree.locator('.tree-node').filter({ hasText: /^\W*Serilog\b/ }).last(), ['Remove']);
            let ask = await L.modal(win);
            if (ask) await ask.press('Remove');
            ctx.record('remove-on-serilog-in-app-optout', await until(win, async () => !/"Serilog"/.test(cpm.read('App/App.csproj')), 60), cpm.read('App/App.csproj'));
            ctx.record('no-question-about-the-packageversion-yet', !await L.modal(win, 3));
            ctx.record('directory-packages-props-keeps-serilog', /Include="Serilog"/.test(cpm.read('Directory.Packages.props')));

            await L.expandPath(win, tree, ['OptOut']);
            await L.settle(win, tree);
            const optOut = (await L.rowsNamed(tree, 'OptOut'))[0];
            // OptOut's Dependencies > Packages: the Dependencies and Packages rows right below OptOut
            const below = tree.locator('.tree-node').filter({ hasText: /^\W*Serilog\b/ });
            const deps = (await L.rowsNamed(tree, 'Dependencies')).filter(r => r.depth > optOut.depth);
            await deps.at(-1).locator.click();
            await win.keyboard.press('ArrowRight');
            await win.waitForTimeout(800); // deliberate: the Packages row comes after the expand (the check's pace)
            const packages = (await L.rowsNamed(tree, 'Packages')).at(-1);
            await packages.locator.click();
            await win.keyboard.press('ArrowRight');
            await L.settle(win, tree);
            await L.contextMenuOn(win, below.last(), ['Remove']);
            ask = await L.modal(win);
            if (ask) await ask.press('Remove');
            const question = await L.modal(win, 60);
            ctx.record('remove-on-serilog-in-optout-its', !!question && /No project uses Serilog any more\. Remove its version from Directory\.Packages\.props\?/.test(question.text), question?.text);
            if (question) await question.press('Remove');
            ctx.record('remove-takes-the-packageversion-out', await until(win, async () => !/Include="Serilog"/.test(cpm.read('Directory.Packages.props')), 30), cpm.read('Directory.Packages.props'));
            ctx.record('and-the-packagereference-out-of-optout', !/"Serilog"/.test(cpm.read('OptOut/OptOut.csproj')), cpm.read('OptOut/OptOut.csproj'));
        },
        expect: recorded(['remove-on-serilog-in-app-optout', 'no-question-about-the-packageversion-yet', 'directory-packages-props-keeps-serilog', 'remove-on-serilog-in-optout-its', 'remove-takes-the-packageversion-out', 'and-the-packagereference-out-of-optout']),
    },
    cleanUp('S-cpm.34', 'after the tree\'s edits', 'S-cpm.27'),
];

// ---- check-cpm-version-property.mjs ----
const propertyProps = withSinks => `<Project>
  <PropertyGroup>
    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>
    <SerilogVersion>3.1.1</SerilogVersion>
  </PropertyGroup>
  <Import Project="Packages.Extra.props" />
  <ItemGroup>
    <PackageVersion Include="Newtonsoft.Json" Version="13.0.1" />
    <PackageVersion Include="Serilog" Version="$(SerilogVersion)" />${withSinks ? '\n    <PackageVersion Include="Serilog.Sinks.Console" Version="$(SerilogVersion)" />' : ''}
  </ItemGroup>
  <ItemGroup>
    <GlobalPackageReference Include="Microsoft.SourceLink.GitHub" Version="8.0.0" />
  </ItemGroup>
</Project>
`;
const OVERRIDE_WITH_SINKS = `<Project Sdk="Microsoft.NET.Sdk">

  <PropertyGroup>
    <TargetFramework>net8.0</TargetFramework>
  </PropertyGroup>

  <ItemGroup>
    <PackageReference Include="Newtonsoft.Json" VersionOverride="13.0.2" />
    <PackageReference Include="Serilog.Sinks.Console" />
  </ItemGroup>

</Project>
`;
/** Ticks Serilog on the Updates tab and presses Update Selected (1) */
async function updateSerilog(win, lib, manager) {
    await lib.openTab(win, manager, 'Updates');
    await lib.until(win, async () => await lib.packageRow(manager, 'Serilog').count() > 0, 60);
    // Ticked once: a tick stays after a cancelled update
    const box = lib.packageRow(manager, 'Serilog').getByRole('checkbox');
    if (!await box.evaluate(e => e.checked)) await box.evaluate(e => e.click());
    await lib.until(win, async () => /Update Selected \(1\)/.test(await lib.text(manager)), 10);
    // The click starts the update (the button turns disabled while it runs or asks); a click the list's reload swallowed (Windows,
    // S-cpm.37 of run 52569935406: no bulkUpdatePackages reached the extension) is made again
    const update = lib.button(manager, 'Update Selected (1)');
    for (let attempt = 0; attempt < 3; attempt++) {
        await update.click();
        if (await lib.until(win, async () => await update.count() === 0 || !await update.isEnabled({ timeout: 500 }).catch(() => false), 5)) return;
    }
}
/** The solution's manager of the version-property steps, opened once (again after a reset closed it) */
async function propertyManager(ctx, s) {
    if (!ctx.state.propertyManager || !(await s.L.editorTabs(s.win)).some(t => /NuGet/.test(t))) ctx.state.propertyManager = await s.L.openNuGetManager(s.win);
    return ctx.state.propertyManager;
}
const VERSION_PROPERTY = [
    {
        id: 'S-cpm.35', title: 'A <SerilogVersion> property used by Serilog alone: Update Selected asks nothing and changes the property', budget: 300, detour: true,
        tour: { do: 'Write `<SerilogVersion>3.1.1</SerilogVersion>` and Version="$(SerilogVersion)"; the solution\'s manager > **Updates**: tick **Serilog**, **Update Selected (1)**.', expect: 'No question; the property becomes 4.0.0.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const { win, lib, cpm, L } = await begin(ctx, { 'Directory.Packages.props': propertyProps(false) });
            const manager = await L.openNuGetManager(win);
            await updateSerilog(win, lib, manager);
            const expected = propertyProps(false).replace('<SerilogVersion>3.1.1</SerilogVersion>', '<SerilogVersion>4.0.0</SerilogVersion>');
            let asked;
            const end = Date.now() + 60000;
            while (Date.now() < end && cpm.read('Directory.Packages.props') !== expected) {
                const question = await L.modal(win, 1);
                if (question) { asked = question.text; await question.press('Cancel'); break; }
            }
            ctx.record('nothing-is-asked', !asked, asked);
            ctx.record('the-property-is-4-0-0', await lib.until(win, async () => cpm.read('Directory.Packages.props') === expected, 30), cpm.read('Directory.Packages.props'));
        },
        expect: recorded(['nothing-is-asked', 'the-property-is-4-0-0']),
    },
    {
        id: 'S-cpm.36', title: 'The property used by Serilog and Serilog.Sinks.Console (Override): App shows Serilog (3.1.1), Override Serilog.Sinks.Console (3.1.1)', budget: 240,
        tour: { do: 'Use `$(SerilogVersion)` for Serilog and Serilog.Sinks.Console (in Override); expand App\'s and Override\'s **Packages**.', expect: 'Serilog (3.1.1) and Serilog.Sinks.Console (3.1.1).', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = await begin(ctx, { 'Directory.Packages.props': propertyProps(true), 'Override/Override.csproj': OVERRIDE_WITH_SINKS });
            const { win, tree, lib } = s;
            ctx.state.propertyManager = undefined;
            await lib.expandAfter(win, tree, ['Central', 'App', 'Dependencies', 'Packages']);
            await lib.expandAfter(win, tree, ['Override', 'Dependencies', 'Packages']);
            ctx.record('before-app-serilog-3-1-1', await lib.until(win, async () => (await versionIn(s, 'App', 'Serilog')).startsWith('Serilog (3.1.1)') && (await versionIn(s, 'Override', 'Serilog.Sinks.Console')).startsWith('Serilog.Sinks.Console (3.1.1)'), 30),
                `${await versionIn(s, 'App', 'Serilog')} / ${await versionIn(s, 'Override', 'Serilog.Sinks.Console')}`);
        },
        expect: recorded(['before-app-serilog-3-1-1']),
    },
    {
        id: 'S-cpm.37', title: 'Update Selected of Serilog asks: Change SerilogVersion / Set Serilog Only, naming Serilog.Sinks.Console (used by Override); Cancel changes nothing', budget: 240,
        tour: { do: 'The solution\'s manager > **Updates**: tick **Serilog**, **Update Selected (1)**, **Cancel**.', expect: 'The question names "Serilog.Sinks.Console (used by Override)"; nothing changes.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = { win: ctx.win, tree: await ctx.tree(), lib: await cpmLib(), cpm: cpmOf(ctx), L: ctx.L };
            const { win, lib, cpm, L } = s;
            const manager = await propertyManager(ctx, s);
            const before = () => [cpm.read('Directory.Packages.props'), cpm.read('App/App.csproj'), cpm.read('Override/Override.csproj')].join('\n');
            const was = before();
            await updateSerilog(win, lib, manager);
            const question = await L.modal(win, 30);
            ctx.record('the-question-offers-change-serilogversion-and', !!question && /Change SerilogVersion/.test(question.text) && /Set Serilog Only/.test(question.text), question?.text);
            ctx.record('it-names-serilog-sinks-console-and', !!question && /Serilog\.Sinks\.Console \(used by Override\)/.test(question.text), question?.text);
            await question?.press('Cancel');
            await win.waitForTimeout(3000); // deliberate: Cancel writes nothing, so there is no state to wait for; no file may change after it
            ctx.record('cancel-changes-nothing', before() === was);
            await L.clearToasts(win);
        },
        expect: recorded(['the-question-offers-change-serilogversion-and', 'it-names-serilog-sinks-console-and', 'cancel-changes-nothing']),
    },
    {
        id: 'S-cpm.38', title: 'Change SerilogVersion edits only the property; the trees show Serilog (4.0.0) in App and Serilog.Sinks.Console (4.0.0) in Override', budget: 300,
        tour: { do: 'Again **Update Selected (1)**, **Change SerilogVersion**.', expect: '`<SerilogVersion>4.0.0</SerilogVersion>`, nothing else; both packages show 4.0.0.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = { win: ctx.win, tree: await ctx.tree(), lib: await cpmLib(), cpm: cpmOf(ctx), L: ctx.L };
            const { win, tree, lib, cpm, L } = s;
            const manager = await propertyManager(ctx, s);
            await updateSerilog(win, lib, manager);
            const question = await L.modal(win, 30);
            await question?.press('Change SerilogVersion');
            const expected = propertyProps(true).replace('<SerilogVersion>3.1.1</SerilogVersion>', '<SerilogVersion>4.0.0</SerilogVersion>');
            ctx.record('the-property-is-4-0-0', await lib.until(win, async () => cpm.read('Directory.Packages.props') === expected, 60), cpm.read('Directory.Packages.props'));
            await lib.expandAfter(win, tree, ['Central', 'App', 'Dependencies', 'Packages']);
            await lib.expandAfter(win, tree, ['Override', 'Dependencies', 'Packages']);
            ctx.record('both-trees-show-the-new-version', await lib.until(win, async () => (await versionIn(s, 'App', 'Serilog')).startsWith('Serilog (4.0.0)') && (await versionIn(s, 'Override', 'Serilog.Sinks.Console')).startsWith('Serilog.Sinks.Console (4.0.0)'), 120),
                `${await versionIn(s, 'App', 'Serilog')} / ${await versionIn(s, 'Override', 'Serilog.Sinks.Console')}`);
            await win.waitForTimeout(2000); // deliberate: the restore's notification comes after the write; it is cleared with the rest
            await L.clearToasts(win);
        },
        expect: recorded(['the-property-is-4-0-0', 'both-trees-show-the-new-version']),
    },
    {
        id: 'S-cpm.39', title: 'Serilog 4.1.0 published: Updates offers v4.0.0 → v4.1.0; Set Serilog Only writes Version="4.1.0" on Serilog, the property and Serilog.Sinks.Console stay', budget: 300,
        tour: { do: 'Publish Serilog 4.1.0 on the feed; **Updates** > **Refresh**; **Update Selected (1)**, **Set Serilog Only**.', expect: 'Serilog gets Version="4.1.0"; `<SerilogVersion>4.0.0</SerilogVersion>` and Serilog.Sinks.Console stay.', doc: 'docs/nuget.md#central-package-management' },
        run: async ctx => {
            const s = { win: ctx.win, tree: await ctx.tree(), lib: await cpmLib(), cpm: cpmOf(ctx), L: ctx.L };
            const { win, lib, cpm, L } = s;
            const manager = await propertyManager(ctx, s);
            await cpm.pack('Serilog', '4.1.0');
            await lib.openTab(win, manager, 'Updates');
            await manager.locator('span[title="Refresh"] button').click();
            ctx.record('updates-offers-serilog-4-1-0', await lib.until(win, async () => /Serilog[\s\S]{0,200}v4\.0\.0 → v4\.1\.0/.test(await lib.text(manager)), 60), (await lib.text(manager)).slice(0, 800));
            await updateSerilog(win, lib, manager);
            const question = await L.modal(win, 30);
            ctx.record('asked-again', !!question && /Set Serilog Only/.test(question.text), question?.text);
            await question?.press('Set Serilog Only');
            ctx.record('serilog-gets-version-4-1-0', await lib.until(win, async () => /<PackageVersion Include="Serilog" Version="4\.1\.0" \/>/.test(cpm.read('Directory.Packages.props')), 60), cpm.read('Directory.Packages.props'));
            ctx.record('the-property-and-serilog-sinks-console', /<SerilogVersion>4\.0\.0<\/SerilogVersion>/.test(cpm.read('Directory.Packages.props')) && /<PackageVersion Include="Serilog\.Sinks\.Console" Version="\$\(SerilogVersion\)" \/>/.test(cpm.read('Directory.Packages.props')), cpm.read('Directory.Packages.props'));
        },
        expect: recorded(['updates-offers-serilog-4-1-0', 'asked-again', 'serilog-gets-version-4-1-0', 'the-property-and-serilog-sinks-console']),
    },
    cleanUp('S-cpm.40', 'after the version property', 'S-cpm.35'),
];

// ---- check-cpm-review-fixes.mjs, its third part: Open Solution of another solution (last: the Solution Explorer shows Other afterwards) ----
const OTHER = {
    'Other/Other.slnx': '<Solution>\n  <Project Path="Lib/Lib.csproj" />\n</Solution>\n',
    'Other/Lib/Lib.csproj': '<Project Sdk="Microsoft.NET.Sdk">\n\n  <PropertyGroup>\n    <TargetFramework>net8.0</TargetFramework>\n  </PropertyGroup>\n\n</Project>\n',
    // The nearest Directory.Packages.props wins: Other's projects get nothing from the first's files
    'Other/Directory.Packages.props': '<Project>\n  <PropertyGroup>\n    <ManagePackageVersionsCentrally>true</ManagePackageVersionsCentrally>\n  </PropertyGroup>\n</Project>\n',
};
const OPEN_OTHER = {
    id: 'S-cpm.41', title: 'Open Solution... of Other/Other.slnx leaves no watcher of Central.slnx: edits of its Packages.Extra.props and Directory.Packages.props evaluate none of its projects', budget: 420,
    tour: { do: 'Edit Packages.Extra.props (Central.slnx\'s projects evaluated again); **.NET: Open Solution...** > **Browse...** > Other/Other.slnx; edit Packages.Extra.props and Directory.Packages.props again.', expect: 'The extension\'s log (debug) has no evaluation and no line of Central.slnx or its projects after the edits; the Solution Explorer shows Other.', doc: 'docs/solution-explorer.md' },
    run: async ctx => {
        const { win, lib, cpm, L } = await begin(ctx, OTHER);
        const { until, extensionLog, isEvaluation, logQuiet } = lib;
        const log = () => extensionLog(ctx.ws);
        const first = ['App', 'GlobalOnly', 'Legacy', 'OptOut', 'Override'];
        const namesFirst = line => /Central\.slnx/.test(line) || first.some(name => line.includes(`${name}.csproj`));
        let tree;
        ctx.record('the-first-solution-s-projects-are', await until(win, async () => log().some(l => isEvaluation(l) && /App\.csproj/.test(l)), 60), log().slice(0, 5).join('\n'));
        // Its Packages.Extra.props is watched while it is open: an edit evaluates again
        await logQuiet(win, ctx.ws);
        let from = log().length;
        cpm.write('Packages.Extra.props', cpm.read('Packages.Extra.props').replace('Version="8.1.0"', 'Version="8.2.0"'));
        ctx.record('while-the-first-solution-is-open', await until(win, async () => log().slice(from).some(l => isEvaluation(l) && /App\.csproj/.test(l)), 60), log().slice(from).join('\n'));
        await logQuiet(win, ctx.ws);

        await L.runCommand(win, '.NET: Open Solution...');
        // Other.slnx is below the folder (the list has the solutions at the top): Browse... and the simple file dialog
        await L.pickQuick(win, /^Browse/, 20);
        await L.answerFileDialog(win, ctx.at('Other', 'Other.slnx'));
        ctx.record('open-solution-switched-to-other', await until(win, async () => { tree = await ctx.tree(); return (await L.treeRows(tree))[0]?.name === 'Other'; }, 60), JSON.stringify((await L.treeRows(await ctx.tree())).slice(0, 3).map(r => r.name)));
        tree = await ctx.tree();
        await L.settle(win, tree);
        ctx.record('other-s-project-is-evaluated', await until(win, async () => log().some(l => isEvaluation(l) && /Lib\.csproj/.test(l)), 60));
        await logQuiet(win, ctx.ws);

        from = log().length;
        const edits = from;
        cpm.write('Packages.Extra.props', cpm.read('Packages.Extra.props').replace('Version="8.2.0"', 'Version="8.0.0"'));
        await win.waitForTimeout(15000); // deliberate: no evaluation may start after the edit (one would within a few seconds); nothing to wait for
        let after = log().slice(from);
        ctx.record('an-edit-of-the-first-s', !after.some(isEvaluation), after.join('\n'));

        from = log().length;
        cpm.write('Directory.Packages.props', cpm.read('Directory.Packages.props').replace('Include="Serilog" Version="3.1.1"', 'Include="Serilog" Version="4.0.0"'));
        await win.waitForTimeout(15000); // deliberate: none of the first solution's projects may be evaluated after the edit; nothing to wait for
        await logQuiet(win, ctx.ws);
        after = log().slice(from);
        ctx.record('an-edit-of-the-first-s-2', !after.some(l => isEvaluation(l) && namesFirst(l)), after.filter(isEvaluation).join('\n'));
        const sinceEdits = log().slice(edits);
        ctx.record('no-log-line-names-the-first', !sinceEdits.some(namesFirst), sinceEdits.filter(namesFirst).join('\n'));
        ctx.record('the-solution-explorer-still-shows-other', (await L.treeRows(tree))[0]?.name === 'Other', JSON.stringify((await L.treeRows(tree)).slice(0, 3).map(r => r.name)));
    },
    expect: recorded(['the-first-solution-s-projects-are', 'while-the-first-solution-is-open', 'open-solution-switched-to-other', 'other-s-project-is-evaluated', 'an-edit-of-the-first-s', 'an-edit-of-the-first-s-2', 'no-log-line-names-the-first', 'the-solution-explorer-still-shows-other']),
};

export default {
    id: 'S-cpm', title: 'Central Package Management against a local feed', from: 'fixture:central-packages/cpm',
    fixture: {
        settings: { 'shinobi.solutionExplorer.previewSelectedItems': false },
        files: { 'nuget.config': nugetConfig([['Local', 'feed-not-started-yet']]) },
    },
    leaves: 'Other/Other.slnx open in the Solution Explorer (Central.slnx\'s files as the check left them); the feed stopped',
    // the extension's log at debug level (check-cpm-evaluations.mjs and check-cpm-review-fixes.mjs count its evaluations); the passwords
    // in a file (cpm-lib.mjs's launch: no keyring asked for)
    launch: { ownHome: true, args: ['--password-store=basic', '--log=shinobi.dotnet-studio:debug'] },
    steps: [
        {
            id: 'S-cpm.1', title: 'The local feed: one library packed under every id and version (Polly without 8.2.0 yet), its address in nuget.config; Central.slnx restored', budget: 900,
            tour: {
                do: 'Pack a library as Newtonsoft.Json 13.0.1-13.0.3, Serilog 3.1.1/4.0.0, Polly 8.0.0/8.1.0, Microsoft.SourceLink.GitHub 8.0.0, Humanizer.Core 2.14.1 and Serilog.Sinks.Console 3.1.1/4.0.0 onto a local feed; name it in **nuget.config**; `dotnet restore Central.slnx`.',
                expect: 'The solution restores from the feed.',
                doc: 'docs/nuget.md#central-package-management',
            },
            run: async ctx => {
                await ctx.tree();
                const work = workDir(ctx);
                const feedDir = join(work, 'feed');
                // the real packages of every id and version first (and what they depend on), from nuget.org into the shared packages folder
                ctx.state.prefetch = await prefetch(ctx, join(work, 'prefetch'), REAL);
                const { built, pack } = await packer(ctx, work, feedDir);
                const packed = [];
                for (const [id, versions] of Object.entries(FEED)) {
                    for (const version of versions) packed.push(`${id} ${version}: ${(await pack(id, version)).code}`);
                }
                ctx.state.pack = pack;
                ctx.state.feed?.close();
                ctx.state.feed = await ctx.L.startFeed(feedDir);
                await writeWhenFree(ctx, 'nuget.config', nugetConfig([['Local', ctx.state.feed.url]]));
                ctx.state.restored = await restore(ctx);
                ctx.state.setup = `prefetch ${JSON.stringify(ctx.state.prefetch)}; build ${built.code}; ${packed.join(', ')}`;
            },
            expect: [{
                id: 'S-cpm.1/restored',
                check: async ctx => ({
                    ok: ctx.state.restored?.code === 0 && existsSync(ctx.at('App', 'obj', 'project.assets.json')) && (ctx.state.prefetch ?? [1]).every(c => c === 0) && !/: [^0]/.test(ctx.state.setup),
                    detail: `${ctx.state.setup} | ${ctx.state.restored?.out?.slice(-800)}`,
                }),
            }],
        },
        CONSOLIDATE_FILTER,
        ...CONSOLIDATE,
        ...DISPLAY,
        ...EVALUATIONS,
        ...GLOBAL_UNINSTALL,
        ...INSTALL_UPDATE,
        ...REVIEW_FIXES,
        ...WATCHING,
        ...REVIEW_TREE,
        ...VERSION_PROPERTY,
        OPEN_OTHER,
        {
            id: 'S-cpm.42', title: 'Clean-up: the feed stopped, its folder gone', budget: 60,
            tour: { do: '(the feed stopped)', expect: 'Nothing is left beside the workspace.' },
            run: async ctx => {
                await fresh(ctx);
                ctx.state.feed?.close();
                await removeWhenFree(ctx, workDir(ctx));
            },
            expect: [{ id: 'S-cpm.42/feed-gone', check: async ctx => ({ ok: !existsSync(workDir(ctx)), detail: workDir(ctx) }) }],
        },
    ],
};
