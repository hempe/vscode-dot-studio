// Side tour S-feeds (P4 of the chain migration): NuGet against local feeds on src/__fixtures__/central-packages/cpm (Central.slnx: App and
// OptOut with central versions, Legacy without CPM, Override with a VersionOverride, GlobalOnly, Packages.Extra.props imported), whose
// packages come from a local feed (cpm-lib.mjs's FEED: Newtonsoft.Json 13.0.1-13.0.3, Serilog 3.1.1 and 4.0.0, Polly 8.0.0-8.2.0,
// Microsoft.SourceLink.GitHub 8.0.0, Humanizer.Core), moved in nearly as the checks were (ctx.record keeps each old check(...)):
// - check-nuget-in-project-files.mjs' second half (S-feeds.2-S-feeds.4): Directory.Packages.props' underline, hover and quick fix, and
//   shinobi.nuget.checkForUpdates off;
// - check-nuget-block-updates.mjs (S-feeds.5-S-feeds.11): Block Updates / Allow Updates in every place a version is written, Update
//   Selected with a blocked package and a range, a multi-target project.
// The feed's packages are fakes of real ids (one library packed under each id and version): the tour has a packages folder of its own
// (launch.env NUGET_PACKAGES below the temp folder), so no fake reaches the packages folder the chapters share with nuget.org's real ones.
// The fixture's nuget.config names no source yet (a folder that is not there: the first restore of the C# server asks nobody); S-feeds.1
// starts the feed and writes its address.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fresh, recorded, tfm } from '../steps-lib.mjs';
import { runWith, writeWhenFree } from '../helpers/p4.mjs';

/** The tour's own packages folder (fakes of real ids must not reach the shared one) */
const PACKAGES = join(tmpdir(), 'shinobi-chain-s-feeds-packages');
const ENV = { NUGET_PACKAGES: PACKAGES };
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
const wavy = ctx => ctx.win.locator('.editor-instance .view-lines span').evaluateAll(spans => spans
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
/** Opens a file of the workspace with Ctrl+P */
async function open(ctx, name) {
    const { win } = ctx;
    await win.keyboard.press('Control+p');
    await win.locator('.quick-input-widget').waitFor({ state: 'visible', timeout: 8000 });
    await win.keyboard.type(name);
    await ctx.waitFor(async () => await win.locator('.quick-input-widget .monaco-list-row').filter({ hasText: name }).count() > 0, 10, 200);
    await win.keyboard.press('Enter');
    await win.locator('.editor-instance .view-lines').first().waitFor({ timeout: 20000 });
    await ctx.waitFor(async () => (await ctx.L.editorTabs(win)).some(t => t.includes(name)), 10, 200);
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
    const span = win.locator('.editor-instance .view-lines span', { hasText: new RegExp(`^${text.replace(/\./g, '\\.')}$`) }).last();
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
    await win.locator('.editor-instance .view-lines').first().click();
    await cursorAt(ctx, text);
    await win.keyboard.press('ArrowRight');
    let shown = '';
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
/** Answers a question when one comes (a change that reaches several projects asks; one project does not) */
async function answerIfAsked(ctx, label, seconds = 5) {
    const question = await ctx.L.modal(ctx.win, seconds);
    if (question) await question.press(label);
    return question;
}
/** The end of a part: notifications and editors gone */
async function tidy(ctx) {
    await ctx.L.clearToasts(ctx.win);
    await fresh(ctx);
}

export default {
    id: 'S-feeds', title: 'NuGet against local feeds', from: 'fixture:central-packages/cpm',
    fixture: {
        settings: { 'shinobi.solutionExplorer.previewSelectedItems': false },
        files: { 'nuget.config': config('feed-not-started-yet') },
    },
    leaves: 'Central.slnx as in the fixture (the steps that change it are detours or write it back); the feed stopped',
    launch: { csharp: true, ownHome: true, env: ENV },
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
                mkdirSync(PACKAGES, { recursive: true });
                // the framework packs the SDK lacks (net8.0 of Legacy): the feed has only the fakes
                ctx.L.seedRefPacks(PACKAGES);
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
                ctx.state.setup = `build ${built.code}; ${packed.join(', ')}`;
                ctx.state.original = Object.fromEntries(['Directory.Packages.props', 'Packages.Extra.props', 'Legacy/Legacy.csproj', '.vscode/settings.json'].map(rel => [rel, read(ctx, rel)]));
            },
            expect: [{
                id: 'S-feeds.1/restored',
                check: async ctx => ({ ok: ctx.state.restore?.code === 0 && existsSync(ctx.at('App', 'obj', 'project.assets.json')), detail: `${ctx.state.setup} | ${ctx.state.restore?.out?.slice(-800)}` }),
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
                await win.locator('.editor-instance .view-lines').first().click();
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
                ctx.record('its-hover-has-no-newer-version', /Serilog/.test(shown) && !/available/.test(shown), shown);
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
                await answerIfAsked(ctx, 'Block Updates');
                ctx.record('override-csproj-versionoverride-13-0-2', await until(win, async () => /Include="Newtonsoft\.Json" VersionOverride="\[13\.0\.2\]"/.test(override()), 90), override());
                ctx.record('directory-packages-props-keeps-13-0-1', /Include="Newtonsoft\.Json" Version="13\.0\.1"/.test(read(ctx, 'Directory.Packages.props')), read(ctx, 'Directory.Packages.props'));
                ctx.record('the-row-gets-a-lock', await until(win, async () => await packageRow(manager, 'Newtonsoft.Json').locator('.codicon-lock').count() > 0, 120));
                await L.contextMenuOn(win, packageRow(manager, 'Newtonsoft.Json'), ['Allow Updates']);
                await answerIfAsked(ctx, 'Allow Updates');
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
                await answerIfAsked(ctx, 'Block Updates');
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
                await answerIfAsked(ctx, 'Update All Projects');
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
                await answerIfAsked(ctx, 'Block Updates');
                const frameworkLine = (version) => new RegExp(String.raw`'${app.replace('.', '\\.')}'">\s*<PackageReference Include="Polly" Version="${version}"`);
                ctx.record('block-updates-each-framework-exact', await until(win, async () => /'net8\.0'">\s*<PackageReference Include="Polly" Version="\[8\.0\.0\]"/.test(legacy()) && frameworkLine('\\[8\\.1\\.0\\]').test(legacy()), 90), legacy());
                ctx.record('no-error-message', !(await L.toasts(win)).some(t => /Could not change/.test(t)), JSON.stringify(await L.toasts(win)));
                ctx.record('the-row-gets-a-lock', await until(win, async () => await packageRow(manager, 'Polly').locator('.codicon-lock').count() > 0, 120));
                await L.contextMenuOn(win, packageRow(manager, 'Polly'), ['Allow Updates']);
                await answerIfAsked(ctx, 'Allow Updates');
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
    ],
};
