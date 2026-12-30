// Side tour S-feeds-german (P5 of the chain migration): check-nuget-feeds.mjs's part semver, which starts VS Code in German (LANG,
// LANGUAGE, LC_ALL and DOTNET_CLI_UI_LANGUAGE: the system and the .NET CLI) at the root of a repository whose solution and nuget.config are
// in src/. A feed that behaves as nuget.org (its search hides SemVer 2 versions without semVerLevel=2.0.0, the unversioned registration
// leaves them out): Updates offers 16.0.0+build.7 over 15.2.0, nothing from 1.0.0-RC1 to 1.0.0-beta2, a four-part 4.6.0.1-ci0042 counts as
// a prerelease; descriptions with umlauts and CJK show whole.
import { existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { fresh, recorded, tfm } from '../steps-lib.mjs';
import { cpmLib, nugetConfig, packer, removeWhenFree, runWith, writeWhenFree } from '../helpers/p5.mjs';

const GERMAN = { LANG: 'de_DE.UTF-8', LANGUAGE: 'de', LC_ALL: 'de_DE.UTF-8', DOTNET_CLI_UI_LANGUAGE: 'de' };
const PACKAGES = [['Feed.Metadata', '15.2.0'], ['Feed.Prerelease', '1.0.0-RC1'], ['Feed.FourPart', '4.5.0']];
const PACKED = [['Feed.Metadata', '15.2.0'], ['Feed.Metadata', '16.0.0+build.7'], ['Feed.Prerelease', '1.0.0-RC1'], ['Feed.Prerelease', '1.0.0-beta2'],
    ['Feed.FourPart', '4.5.0'], ['Feed.FourPart', '4.6.0.1-ci0042']];
const UMLAUTS = 'Größenänderung für Übersetzungen: äöü ÄÖÜ ß. 中文说明：用于测试的软件包。日本語の説明。 ';
const workDir = ctx => ctx.at('..', 's-feeds-german');
const detailsText = async (lib, manager) => (await lib.text(manager)).split(/Package Details/).slice(1).join(' ');
const listed = async (lib, manager, id) => await lib.packageRow(manager, id).count() > 0;

export default {
    id: 'S-feeds-german', title: 'SemVer 2 versions from a nuget.org-like feed, VS Code in German at a repository root', from: 'fixture:dotnet-new',
    fixture: {
        folder: 'repo',
        files: {
            'src/Feeds.slnx': '<Solution>\n  <Project Path="App/App.csproj" />\n</Solution>\n',
            // net10.0: the copy is retargeted to the app's framework (fixtures.mjs)
            'src/App/App.csproj': `<Project Sdk="Microsoft.NET.Sdk">\n  <PropertyGroup>\n    <TargetFramework>net10.0</TargetFramework>\n  </PropertyGroup>\n  <ItemGroup>\n${PACKAGES.map(([id, v]) => `    <PackageReference Include="${id}" Version="${v}" />\n`).join('')}  </ItemGroup>\n</Project>\n`,
            'src/App/Class1.cs': 'namespace App; public class Class1 {}\n',
            // no source yet (a folder that is not there): nothing is asked before the feed runs
            'src/nuget.config': nugetConfig([['Firmenfeed', 'feed-not-started-yet']]),
        },
        rename: { 'templatecache.json': null },
    },
    leaves: 'repo with src/Feeds.slnx open; the feed stopped',
    launch: { ownHome: true, env: GERMAN },
    steps: [
        {
            id: 'S-feeds-german.1', title: 'The feed (as nuget.org: SemVer 2 versions hidden without semVerLevel=2.0.0) with Feed.Metadata, Feed.Prerelease and Feed.FourPart; src/Feeds.slnx restored from it', budget: 420,
            tour: { do: 'Pack Feed.Metadata 15.2.0/16.0.0+build.7, Feed.Prerelease 1.0.0-RC1/1.0.0-beta2 and Feed.FourPart 4.5.0/4.6.0.1-ci0042 onto a feed; name it in **src/nuget.config**; `dotnet restore`.', expect: 'The solution restores from the local feed.', doc: 'docs/nuget.md' },
            run: async ctx => {
                await ctx.tree();
                const feedDir = join(workDir(ctx), 'feed');
                const { built, pack } = await packer(ctx, workDir(ctx), feedDir, { framework: tfm() });
                const codes = [`build ${built.code}`];
                for (const [id, version] of PACKED) {
                    const plainVersion = version.replace(/\+.*$/, '');
                    codes.push((await pack(id, plainVersion)).code);
                    if (plainVersion !== version) renameSync(join(feedDir, `${id}.${plainVersion}.nupkg`), join(feedDir, `${id}.${version}.nupkg`));
                }
                ctx.state.packed = codes.join(' ');
                const description = id => id === 'Feed.Metadata' ? `${UMLAUTS.repeat(60)}Ende.` : `${id}: ${UMLAUTS}`;
                ctx.state.feed?.close();
                ctx.state.feed = await ctx.L.startFeed(feedDir, { nugetOrg: true, description });
                await writeWhenFree(ctx, 'src/nuget.config', nugetConfig([['Firmenfeed', ctx.state.feed.url]]));
                ctx.state.restored = await runWith(ctx, 'dotnet', ['restore', 'Feeds.slnx', '--disable-build-servers'], { cwd: ctx.at('src') });
            },
            expect: [{ id: 'S-feeds-german.1/the-solution-restores-from-the-local', check: async ctx => ({ ok: ctx.state.restored?.code === 0 && !/error/i.test(ctx.state.restored.out), detail: `${ctx.state.packed} | ${ctx.state.restored?.out?.slice(-800)}` }) }],
        },
        {
            id: 'S-feeds-german.2', title: 'In German, Open Solution... of src/Feeds.slnx: Updates offers Feed.Metadata 16.0.0 (build metadata) and no prerelease; Browse lists the feed; the long description with umlauts and CJK shows whole', budget: 360,
            tour: {
                do: 'Click **Open Solution...** in the empty Solution Explorer, pick **Feeds.slnx**; open the NuGet manager: **Updates**, **Installed**, **Browse** "Feed.", select **Feed.Metadata**.',
                expect: 'Updates offers Feed.Metadata 16.0.0 over 15.2.0, not Feed.Prerelease (1.0.0-RC1 to 1.0.0-beta2) nor Feed.FourPart (4.6.0.1-ci0042); the details show the description whole, without �; the feed was asked with semVerLevel=2.0.0.',
                doc: 'docs/nuget.md',
            },
            run: async ctx => {
                const { win, L } = ctx;
                const lib = await cpmLib();
                const { until, openTab, text, packageRow, search, selectPackage } = lib;
                const { feed } = ctx.state;
                await fresh(ctx);
                const tree = await ctx.tree();
                // A solution only in a subfolder is not opened by itself since #142: Open Solution... in the empty Solution Explorer, as a user does
                await tree.getByRole('button', { name: 'Open Solution...' }).click({ timeout: 60000 });
                await until(win, async () => (await L.quickItems(win)).some(item => /^Feeds\.slnx/.test(item)), 30);
                await L.pickQuick(win, /^Feeds\.slnx/);
                await until(win, async () => await tree.locator('[data-vscode-context*="solution"]').count() > 0, 60);
                await L.settle(win, tree);
                const manager = await L.openNuGetManager(win);
                await openTab(win, manager, 'Updates');
                const updates = await until(win, async () => /Feed\.Metadata/.test(await text(manager)), 60);
                const body = await text(manager);
                ctx.record('updates-offers-feed-metadata-16-0', updates && /Feed\.Metadata[\s\S]{0,160}16\.0\.0/.test(body), body.slice(0, 600));
                const left = body.split(/Select a package|Package Details/)[0];
                ctx.record('no-update-from-1-0-0', !/Feed\.Prerelease/.test(left), left.slice(0, 600));
                ctx.record('the-four-part-4-6-0', !/Feed\.FourPart/.test(left), left.slice(0, 600));
                await openTab(win, manager, 'Installed');
                await until(win, () => listed(lib, manager, 'Feed.Metadata'), 60);
                const installedRow = await packageRow(manager, 'Feed.Metadata').innerText().catch(() => '');
                ctx.record('installed-shows-16-0-0-as', /16\.0\.0/.test(installedRow), installedRow);
                await search(win, manager, 'Feed.');
                ctx.record('browse-lists-the-local-feed-s', await until(win, async () => await listed(lib, manager, 'Feed.Metadata') && await listed(lib, manager, 'Feed.FourPart'), 30), (await text(manager)).slice(0, 400));
                await selectPackage(win, manager, 'Feed.Metadata');
                const details = await detailsText(lib, manager);
                ctx.record('the-details-show-the-long-description', details.includes(UMLAUTS.trim()) && details.includes('Ende.') && !details.includes('�'), details.slice(0, 300));
                ctx.record('and-the-feed-was-asked-with', feed.requests.some(r => /semVerLevel=2\.0\.0/.test(r.path)));
            },
            expect: recorded(['updates-offers-feed-metadata-16-0', 'no-update-from-1-0-0', 'the-four-part-4-6-0', 'installed-shows-16-0-0-as', 'browse-lists-the-local-feed-s', 'the-details-show-the-long-description', 'and-the-feed-was-asked-with']),
        },
        {
            id: 'S-feeds-german.3', title: 'Clean-up: the feed stopped, its folder gone', budget: 60,
            tour: { do: '(the feed stopped)', expect: 'Nothing is left beside the workspace.' },
            run: async ctx => {
                await fresh(ctx);
                ctx.state.feed?.close();
                await removeWhenFree(ctx, workDir(ctx));
            },
            expect: [{ id: 'S-feeds-german.3/gone', check: async ctx => ({ ok: !existsSync(workDir(ctx)), detail: workDir(ctx) }) }],
        },
    ],
};
